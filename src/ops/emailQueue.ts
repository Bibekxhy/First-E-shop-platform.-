// Email Delivery Specialist + Background Job Manager (e-mail part).
//   * enqueue()    background mail (e.g. the daily backup): saved to disk, retried with growing waits, survives a restart
//   * sendInline() mail a person is waiting for (verification codes): tried now (twice if the network hiccups), NEVER stored or retried later,
//                  so a secret code never sits in a file and a code is never delivered after the screen said it failed
//   * idempotency key: the same key can never be sent twice
//   * bounce tracking: a recipient the mail server refuses (5xx) is marked "bounced" and is not retried
//   * provider watch: 3 failures in a row = "down", reported once as an error (health page, Sentry); recovery is noted too
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Express, RequestHandler } from 'express';
import { recordError, resolveErrors } from './errorLog';
import { syncEmailQueueInSupabase } from '../db/supabaseRepo.ts';

export type JobStatus = 'pending' | 'sending' | 'sent' | 'failed' | 'bounced';
export interface MailMessage { to: string; subject: string; text?: string; html?: string; attachments?: Array<{ filename: string; content: string; contentType?: string }> }
export interface Transport { sendMail(m: any): Promise<any> }
export interface Job {
  id: string; key: string; kind: string; to: string; subject: string; status: JobStatus;
  attempts: number; maxAttempts: number; nextAttemptAt: number; createdAt: string; updatedAt: string;
  lastError?: string; textFile?: string; htmlFile?: string; attachFiles?: Array<{ filename: string; file: string; contentType?: string }>;
}
export type ProviderState = 'not_configured' | 'unknown' | 'ok' | 'degraded' | 'down' | 'auth_failed';

export interface TransportSnapshot {
  source: 'owner_profile' | 'secrets' | 'none';
  user: string;
  host: string;
  port: number;
  passLen: number;
  passFp: string;
  configFp: string;
  isConfigured: boolean;
}

export interface EmailTraceEntry {
  at: string;
  kind: string;
  purpose?: string;
  source: 'owner_profile' | 'secrets' | 'none';
  smtpUser: string;
  from: string;
  to: string;
  host: string;
  port: number;
  passLen: number;
  passFp: string;
  configFp: string;
  outcome: 'sent' | 'failed' | 'bounced' | 'not_configured' | 'duplicate' | 'verified';
  error?: string;
}

const BACKOFF_MS = [60_000, 120_000, 240_000, 480_000, 960_000, 1_920_000]; // 1m 2m 4m 8m 16m 32m
const KEEP_FINISHED = 200;
const KEEP_TRACES = 50;
const DAY = 86_400_000;

export const maskEmail = (e: string) => { const [u = '', d = ''] = String(e).split('@'); return d ? `${u.slice(0, 1)}***@${d}` : '***'; };
const maskFrom = (from: string | undefined) => String(from || '').replace(/[\w.+-]+@[\w.-]+/g, (m) => maskEmail(m));
const scrubErr = (e: any) => String(e?.message || e || 'unknown').replace(/[\w.+-]+@[\w.-]+/g, (m) => maskEmail(m)).replace(/\s+/g, ' ').slice(0, 160);

/** permanent = the mail server refused the address (bounce); auth = our login to the mail provider was refused; transient = try again later */
export const classify = (err: any): 'permanent' | 'auth' | 'transient' => {
  const rc = Number(err?.responseCode || 0);
  if (err?.code === 'EAUTH' || rc === 535 || rc === 534) return 'auth';
  if (rc >= 500 && rc < 600) return 'permanent';
  return 'transient';
};

export const createEmailQueue = (opts: {
  dataDir: string;
  getTransport: () => Transport | null;
  from: () => string | undefined;
  configFingerprint?: () => string;
  describeTransport?: () => TransportSnapshot;
  verifyTransport?: (t: Transport) => Promise<void>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (m: string) => void;
}) => {
  const now = opts.now || Date.now;
  const sleep = opts.sleep || ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = opts.log || (() => {});
  const dir = path.join(opts.dataDir, 'ops');
  const filesDir = path.join(dir, 'email-files');
  const file = path.join(dir, 'email-queue.json');
  fs.mkdirSync(filesDir, { recursive: true });

  const inlineSeen = new Map<string, number>();
  let jobs: Job[] = [];
  let traces: EmailTraceEntry[] = [];
  let log24: Array<{ t: number; ok: boolean; kind: string; status: string }> = []; // in-memory results incl. inline mail (no addresses, no bodies)
  let provider = { state: 'unknown' as ProviderState, consecutiveFailures: 0, lastSuccessAt: null as string | null, lastErrorAt: null as string | null, lastError: null as string | null, configFp: '' as string };
  const bounced = new Map<string, { at: string; reason: string }>();

  const takeSnapshot = (): TransportSnapshot => {
    if (opts.describeTransport) {
      try { return opts.describeTransport(); } catch { /* fallback below */ }
    }
    return { source: 'none', user: '', host: '', port: 0, passLen: 0, passFp: '', configFp: currentConfigFp() || 'unset', isConfigured: Boolean(opts.getTransport()) };
  };

  const recordTrace = (kind: string, purpose: string | undefined, to: string, fromAddr: string | undefined, snap: TransportSnapshot, outcome: EmailTraceEntry['outcome'], errMsg?: string) => {
    const entry: EmailTraceEntry = {
      at: new Date(now()).toISOString(),
      kind,
      ...(purpose ? { purpose } : {}),
      source: snap.source,
      smtpUser: snap.user ? maskEmail(snap.user) : '(unset)',
      from: fromAddr ? maskFrom(fromAddr) : '(unset)',
      to: to ? maskEmail(to) : '(none)',
      host: snap.host || '(unset)',
      port: snap.port || 0,
      passLen: snap.passLen || 0,
      passFp: snap.passFp || '',
      configFp: snap.configFp || 'unset',
      outcome,
      ...(errMsg ? { error: errMsg } : {})
    };
    traces.push(entry);
    if (traces.length > KEEP_TRACES) traces.splice(0, traces.length - KEEP_TRACES);
    log(`[email:trace] kind=${entry.kind}${entry.purpose ? ` purpose=${entry.purpose}` : ''} source=${entry.source} smtpUser=${entry.smtpUser} host=${entry.host}:${entry.port} passLen=${entry.passLen} passFp=${entry.passFp || '-'} from="${entry.from}" to=${entry.to} outcome=${entry.outcome}${entry.error ? ` err="${entry.error}"` : ''}`);
    return entry;
  };

  const currentConfigFp = () => {
    try { return opts.configFingerprint ? String(opts.configFingerprint() || '') : ''; } catch { return ''; }
  };

  const syncConfigChange = () => {
    const fp = currentConfigFp();
    if (!fp) return false;
    if (provider.configFp && provider.configFp !== fp && (provider.state === 'auth_failed' || provider.state === 'not_configured' || provider.state === 'down')) {
      provider = { state: 'unknown', consecutiveFailures: 0, lastSuccessAt: provider.lastSuccessAt, lastErrorAt: null, lastError: null, configFp: fp };
      for (const j of jobs) {
        if (j.status === 'pending' || j.status === 'failed') {
          j.status = 'pending';
          j.nextAttemptAt = now();
        }
      }
      try { resolveErrors('email-provider', 'E-mail provider'); resolveErrors('repair-agent', 'Email Repair:'); } catch { /* best effort */ }
      save();
      return true;
    }
    if (!provider.configFp) provider.configFp = fp;
    return false;
  };

  const readFile = (f?: string) => { try { return f ? fs.readFileSync(path.join(filesDir, f), 'utf8') : undefined; } catch { return undefined; } };
  const writeFile = (id: string, suffix: string, content: string) => { const f = `${id}.${suffix}`; fs.writeFileSync(path.join(filesDir, f), content); return f; };

  let localDirty = false;
  let localTraceTimer: NodeJS.Timeout | null = null;
  let sbSyncTimer: NodeJS.Timeout | null = null;
  let sbSyncPending = false;
  let sbSyncInFlight = false;

  const writeLocal = () => {
    localDirty = false;
    if (localTraceTimer) {
      clearTimeout(localTraceTimer);
      localTraceTimer = null;
    }
    try {
      const fp = currentConfigFp();
      if (fp) provider.configFp = fp;
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ jobs, bounced: [...bounced.entries()], provider, traces }));
      fs.renameSync(tmp, file);
    } catch (e) { log('[email] could not save queue: ' + e); }
  };

  const runSbSync = async () => {
    if (sbSyncInFlight) { sbSyncPending = true; return; }
    sbSyncInFlight = true;
    try {
      do {
        sbSyncPending = false;
        await syncEmailQueueInSupabase({
          jobs,
          bounced: [...bounced.entries()],
          traces,
          provider,
          readBody: readFile
        });
      } while (sbSyncPending);
    } catch {
      /* best effort */
    } finally {
      sbSyncInFlight = false;
    }
  };

  const scheduleSupabaseSync = () => {
    sbSyncPending = true;
    if (sbSyncTimer) return;
    sbSyncTimer = setTimeout(() => {
      sbSyncTimer = null;
      void runSbSync();
    }, 1500);
    sbSyncTimer.unref?.();
  };

  const save = (tracesOnly = false) => {
    if (tracesOnly) {
      localDirty = true;
      if (!localTraceTimer) {
        localTraceTimer = setTimeout(() => {
          localTraceTimer = null;
          if (localDirty) writeLocal();
        }, 500);
        localTraceTimer.unref?.();
      }
    } else {
      writeLocal();
    }
    scheduleSupabaseSync();
  };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    jobs = Array.isArray(raw.jobs) ? raw.jobs : [];
    traces = Array.isArray(raw.traces) ? raw.traces.slice(-KEEP_TRACES) : [];
    for (const [k, v] of raw.bounced || []) bounced.set(k, v);
    if (raw.provider) provider = { ...provider, ...raw.provider };
    // a job that was mid-send when the server stopped goes back to pending (it may rarely be sent twice: at-least-once)
    for (const j of jobs) if (j.status === 'sending') j.status = 'pending';
    syncConfigChange();
  } catch { /* first start */ }

  const dropFiles = (j: Job) => {
    for (const f of [j.textFile, j.htmlFile, ...(j.attachFiles || []).map((a) => a.file)]) if (f) { try { fs.unlinkSync(path.join(filesDir, f)); } catch { /* already gone */ } }
    j.textFile = j.htmlFile = undefined; j.attachFiles = undefined;
  };

  const noteResult = (ok: boolean, kind: string, err?: any, level: 'permanent' | 'auth' | 'transient' | null = null) => {
    log24.push({ t: now(), ok, kind, status: ok ? 'sent' : level || 'transient' });
    log24 = log24.filter((x) => x.t > now() - DAY);
    const iso = new Date(now()).toISOString();
    const fp = currentConfigFp();
    if (ok) {
      const wasBad = provider.state === 'down' || provider.state === 'auth_failed' || provider.state === 'degraded';
      provider = { state: 'ok', consecutiveFailures: 0, lastSuccessAt: iso, lastErrorAt: provider.lastErrorAt, lastError: null, configFp: fp || provider.configFp };
      if (wasBad) { log('[email] provider recovered'); }
      try { resolveErrors('email-provider', 'E-mail provider'); resolveErrors('repair-agent', 'Email Repair:'); } catch { /* best effort */ }
      return;
    }
    if (level === 'permanent') return; // a refused address says nothing about the provider
    provider.consecutiveFailures++;
    provider.lastErrorAt = iso; provider.lastError = scrubErr(err);
    if (fp) provider.configFp = fp;
    const before = provider.state;
    provider.state = level === 'auth' ? 'auth_failed' : provider.consecutiveFailures >= 3 ? 'down' : 'degraded';
    if (provider.state !== before && (provider.state === 'down' || provider.state === 'auth_failed')) {
      recordError('job', new Error(provider.state === 'auth_failed' ? 'E-mail provider refused our login (check SMTP_USER / SMTP_PASS)' : `E-mail provider is down (${provider.consecutiveFailures} failures in a row): ${provider.lastError}`), 'email-provider');
    }
  };

  const message = (j: Job): any => ({
    from: opts.from(), to: j.to, subject: j.subject,
    text: readFile(j.textFile), html: readFile(j.htmlFile),
    attachments: (j.attachFiles || []).map((a) => ({ filename: a.filename, content: readFile(a.file) ?? '', contentType: a.contentType }))
  });

  /** One delivery attempt for a stored job. Updates its status. */
  const attempt = async (j: Job): Promise<Job> => {
    const t = opts.getTransport();
    if (!t) { provider.state = 'not_configured'; j.lastError = 'e-mail sending is not set up (SMTP_USER / SMTP_PASS)'; j.status = 'pending'; j.nextAttemptAt = now() + 10 * 60_000; j.updatedAt = new Date(now()).toISOString(); save(); return j; }
    if (provider.state === 'not_configured') provider.state = 'unknown';
    if (bounced.has(j.to.toLowerCase())) { j.status = 'bounced'; j.lastError = 'address refused earlier: ' + bounced.get(j.to.toLowerCase())!.reason; dropFiles(j); save(); return j; }
    j.status = 'sending'; j.attempts++; save();
    try {
      const info = await t.sendMail(message(j));
      if (Array.isArray(info?.rejected) && info.rejected.length) { const e: any = new Error('recipient rejected'); e.responseCode = 550; throw e; }
      j.status = 'sent'; j.lastError = undefined; dropFiles(j); noteResult(true, j.kind);
    } catch (e: any) {
      const level = classify(e);
      j.lastError = scrubErr(e);
      if (level === 'permanent') { j.status = 'bounced'; bounced.set(j.to.toLowerCase(), { at: new Date(now()).toISOString(), reason: j.lastError }); dropFiles(j); }
      else if (j.attempts >= j.maxAttempts) { j.status = 'failed'; }
      else { j.status = 'pending'; j.nextAttemptAt = now() + BACKOFF_MS[Math.min(j.attempts - 1, BACKOFF_MS.length - 1)]; }
      noteResult(false, j.kind, e, level);
    }
    j.updatedAt = new Date(now()).toISOString();
    save();
    return j;
  };

  const prune = () => {
    const fin = jobs.filter((j) => j.status === 'sent' || j.status === 'bounced');
    if (fin.length > KEEP_FINISHED) { const drop = new Set(fin.slice(0, fin.length - KEEP_FINISHED).map((j) => j.id)); jobs = jobs.filter((j) => !drop.has(j.id)); }
  };

  return {
    hydrate(data: { jobs?: Array<any & { bodyText?: string; bodyHtml?: string | null }>; bounced?: Array<[string, { at: string; reason: string }]>; traces?: any[]; provider?: any }) {
      if (Array.isArray(data?.jobs)) {
        jobs = data.jobs.map((raw) => {
          const j: Job = {
            id: String(raw.id),
            key: String(raw.key || raw.id),
            kind: String(raw.kind || 'general'),
            to: String(raw.to || ''),
            subject: String(raw.subject || ''),
            status: raw.status === 'sending' ? 'pending' : (raw.status || 'pending'),
            attempts: Number(raw.attempts) || 0,
            maxAttempts: Number(raw.maxAttempts) || 6,
            nextAttemptAt: Number(raw.nextAttemptAt) || now(),
            createdAt: String(raw.createdAt || new Date(now()).toISOString()),
            updatedAt: String(raw.updatedAt || raw.createdAt || new Date(now()).toISOString()),
            ...(raw.lastError ? { lastError: raw.lastError } : {}),
            textFile: raw.textFile,
            htmlFile: raw.htmlFile,
            attachFiles: raw.attachFiles
          };
          if (!j.textFile && raw.bodyText) {
            try { j.textFile = writeFile(j.id, 'txt', String(raw.bodyText)); } catch { /* best effort */ }
          }
          if (!j.htmlFile && raw.bodyHtml) {
            try { j.htmlFile = writeFile(j.id, 'html', String(raw.bodyHtml)); } catch { /* best effort */ }
          }
          return j;
        });
      }
      if (Array.isArray(data?.bounced)) {
        bounced.clear();
        for (const [k, v] of data.bounced) if (k && v) bounced.set(String(k).toLowerCase(), v);
      }
      if (Array.isArray(data?.traces) && data.traces.length > 0 && traces.length === 0) {
        traces = data.traces.slice(-KEEP_TRACES);
      }
      if (data?.provider && typeof data.provider === 'object') {
        const remote = data.provider;
        const localOk = provider.state === 'ok' && provider.lastSuccessAt;
        const remoteBad = remote.state === 'auth_failed' || remote.state === 'down' || remote.state === 'degraded';
        const remoteErrMs = Date.parse(String(remote.lastErrorAt || '')) || 0;
        const localOkMs = Date.parse(String(provider.lastSuccessAt || '')) || 0;
        if (!(localOk && remoteBad && localOkMs >= remoteErrMs)) {
          provider = { ...provider, ...remote };
        }
      }
      syncConfigChange();
      writeLocal();
    },
    /** Queue a background mail. The same key within 24 h returns the existing job and sends nothing new. */
    enqueue(o: MessageWithMeta): { id: string; duplicate: boolean; status: JobStatus } {
      const existing = jobs.find((j) => j.key === o.key && now() - Date.parse(j.createdAt) < DAY && j.status !== 'failed');
      if (existing) return { id: existing.id, duplicate: true, status: existing.status };
      const id = crypto.randomBytes(8).toString('hex');
      const j: Job = {
        id, key: o.key, kind: o.kind, to: o.to, subject: o.subject, status: 'pending', attempts: 0, maxAttempts: o.maxAttempts ?? 6,
        nextAttemptAt: now(), createdAt: new Date(now()).toISOString(), updatedAt: new Date(now()).toISOString(),
        textFile: o.text ? writeFile(id, 'txt', o.text) : undefined, htmlFile: o.html ? writeFile(id, 'html', o.html) : undefined,
        attachFiles: (o.attachments || []).map((a, i) => ({ filename: a.filename, contentType: a.contentType, file: writeFile(id, `a${i}`, a.content) }))
      };
      jobs.push(j); prune(); save();
      return { id, duplicate: false, status: 'pending' };
    },
    /** Tries one queued job right now (used by the "send backup now" button). */
    async attemptNow(id: string): Promise<Job | null> { const j = jobs.find((x) => x.id === id); return j ? attempt(j) : null; },
    /** Mail a person is waiting for. Not stored, not retried later. Two tries at most, only for network-type errors. */
    async sendInline(o: MessageWithMeta): Promise<{
      sent: boolean;
      reason?: 'not_configured' | 'bounced' | 'failed' | 'duplicate';
      rawError?: { code?: string; responseCode?: number; response?: string; message: string };
      trace?: EmailTraceEntry;
    }> {
      const snap = takeSnapshot();
      const fromAddr = opts.from();
      const t = opts.getTransport();
      if (!t) {
        provider.state = 'not_configured';
        const trace = recordTrace(o.kind, o.purpose, o.to, fromAddr, snap, 'not_configured');
        save(true);
        return { sent: false, reason: 'not_configured', rawError: { message: 'not_configured' }, trace };
      }
      if (provider.state === 'not_configured') provider.state = 'unknown';
      if (bounced.has(o.to.toLowerCase())) {
        const prevReason = bounced.get(o.to.toLowerCase())?.reason || 'address marked bounced';
        const trace = recordTrace(o.kind, o.purpose, o.to, fromAddr, snap, 'bounced', prevReason);
        save(true);
        return { sent: false, reason: 'bounced', rawError: { responseCode: 550, message: prevReason }, trace };
      }
      if (inlineSeen.has(o.key)) {
        const trace = recordTrace(o.kind, o.purpose, o.to, fromAddr, snap, 'duplicate');
        return { sent: false, reason: 'duplicate', trace };
      }
      inlineSeen.set(o.key, now());
      for (const [k, v] of inlineSeen) if (now() - v > DAY) inlineSeen.delete(k);
      for (let i = 0; i < 2; i++) {
        try {
          const info = await t.sendMail({ from: fromAddr, to: o.to, subject: o.subject, text: o.text, html: o.html });
          if (Array.isArray(info?.rejected) && info.rejected.length) { const e: any = new Error('recipient rejected'); e.responseCode = 550; throw e; }
          noteResult(true, o.kind);
          const trace = recordTrace(o.kind, o.purpose, o.to, fromAddr, snap, 'sent');
          save(true);
          return { sent: true, trace };
        } catch (e: any) {
          const level = classify(e);
          const errStr = scrubErr(e);
          const rawError = {
            ...(e?.code ? { code: String(e.code) } : {}),
            ...(e?.responseCode ? { responseCode: Number(e.responseCode) } : {}),
            ...(e?.response ? { response: scrubErr(e.response) } : {}),
            message: errStr
          };
          noteResult(false, o.kind, e, level);
          if (level === 'permanent') {
            bounced.set(o.to.toLowerCase(), { at: new Date(now()).toISOString(), reason: errStr });
            const trace = recordTrace(o.kind, o.purpose, o.to, fromAddr, snap, 'bounced', errStr);
            save();
            return { sent: false, reason: 'bounced', rawError, trace };
          }
          if (level === 'auth' || i === 1) {
            const trace = recordTrace(o.kind, o.purpose, o.to, fromAddr, snap, 'failed', errStr);
            save();
            return { sent: false, reason: 'failed', rawError, trace };
          }
          await sleep(1500);
        }
      }
      return { sent: false, reason: 'failed' };
    },
    /** One worker pass: sends due jobs (at most 10, one at a time). Called every 15 seconds. */
    async tick(): Promise<number> {
      let n = 0;
      for (const j of jobs.filter((x) => x.status === 'pending' && x.nextAttemptAt <= now()).slice(0, 10)) { await attempt(j); n++; }
      return n;
    },
    /** SAFE action: put a failed job back in the queue. */
    retry(id: string): boolean {
      const j = jobs.find((x) => x.id === id);
      if (!j || j.status !== 'failed') return false;
      j.status = 'pending'; j.attempts = 0; j.nextAttemptAt = now(); j.updatedAt = new Date(now()).toISOString(); save(); return true;
    },
    retryAllFailed(): number { return jobs.filter((j) => this.retry(j.id)).length; },
    forgetBounce(address: string) { const r = bounced.delete(address.toLowerCase()); save(); return r; },
    /** Owner changed the reset e-mail: waiting mail for the old address goes to the new one, and the old address is forgotten (no bounce mark left). */
    retarget(oldAddress: string, newAddress: string): number {
      const o = String(oldAddress || '').trim().toLowerCase(); const n = String(newAddress || '').trim();
      if (!o || !n || o === n.toLowerCase()) return 0;
      let moved = 0;
      for (const j of jobs) if (j.to.toLowerCase() === o && (j.status === 'pending' || j.status === 'failed' || j.status === 'bounced')) {
        j.to = n; j.updatedAt = new Date(now()).toISOString(); moved++;
        if (j.status !== 'pending') { j.status = 'pending'; j.attempts = 0; j.nextAttemptAt = now(); }
      }
      bounced.delete(o);
      // finished jobs keep no trace of the old address
      for (const j of jobs) if (j.to.toLowerCase() === o) j.to = n;
      save();
      return moved;
    },
    /** Shop name changed: mail still waiting gets the new name in its subject. */
    rewritePendingSubjects(fn: (subject: string) => string): number {
      let n = 0;
      for (const j of jobs) if (j.status === 'pending') { const s2 = fn(j.subject); if (s2 !== j.subject) { j.subject = s2; n++; } }
      if (n) save();
      return n;
    },
    /** Probes the live SMTP transport right now (clearing stale auth_failed if credentials now succeed) and unlocks pending jobs. */
    async verifyAndRecover(): Promise<{ ok: boolean; error?: string; trace?: EmailTraceEntry }> {
      syncConfigChange();
      const snap = takeSnapshot();
      const fromAddr = opts.from();
      const t = opts.getTransport();
      if (!t) {
        provider.state = 'not_configured';
        const trace = recordTrace('smtp-verify', 'diagnostic_probe', snap.user, fromAddr, snap, 'not_configured');
        save();
        return { ok: false, error: 'not_configured', trace };
      }
      try {
        if (opts.verifyTransport) await opts.verifyTransport(t);
        else if (typeof (t as any).verify === 'function') await (t as any).verify();
        noteResult(true, 'verify');
        for (const j of jobs) {
          if (j.status === 'pending' || j.status === 'failed') {
            j.status = 'pending';
            j.nextAttemptAt = now();
          }
        }
        const trace = recordTrace('smtp-verify', 'diagnostic_probe', snap.user, fromAddr, snap, 'verified');
        save();
        return { ok: true, trace };
      } catch (e: any) {
        const level = classify(e);
        const errStr = scrubErr(e);
        noteResult(false, 'verify', e, level);
        const trace = recordTrace('smtp-verify', 'diagnostic_probe', snap.user, fromAddr, snap, 'failed', errStr);
        save();
        return { ok: false, error: errStr, trace };
      }
    },
    traces(): EmailTraceEntry[] {
      return [...traces].reverse();
    },
    snapshot(): TransportSnapshot {
      return takeSnapshot();
    },
    status() {
      syncConfigChange();
      const last24 = log24.filter((x) => x.t > now() - DAY);
      return {
        provider: { ...provider, configured: !!opts.getTransport() },
        counts: { pending: jobs.filter((j) => j.status === 'pending' || j.status === 'sending').length, failed: jobs.filter((j) => j.status === 'failed').length, bounced: jobs.filter((j) => j.status === 'bounced').length, sent24h: last24.filter((x) => x.ok).length, errors24h: last24.filter((x) => !x.ok).length },
        recent: jobs.slice(-20).reverse().map((j) => ({ id: j.id, kind: j.kind, to: maskEmail(j.to), status: j.status, attempts: j.attempts, nextAttemptAt: j.status === 'pending' ? new Date(j.nextAttemptAt).toISOString() : null, lastError: j.lastError, updatedAt: j.updatedAt })),
        bouncedAddresses: [...bounced.entries()].map(([a, v]) => ({ address: maskEmail(a), ...v }))
      };
    },
    flush() {
      if (localTraceTimer) {
        clearTimeout(localTraceTimer);
        localTraceTimer = null;
      }
      if (localDirty) writeLocal();
      if (sbSyncTimer) {
        clearTimeout(sbSyncTimer);
        sbSyncTimer = null;
      }
      if (sbSyncPending) void runSbSync();
    }
  };
};
type MessageWithMeta = MailMessage & { key: string; kind: string; purpose?: string; maxAttempts?: number };
export type EmailQueue = ReturnType<typeof createEmailQueue>;

export const emailHealthChecks = (q: EmailQueue): Array<{ name: string; level: 'ok' | 'warn' | 'fail'; detail: string }> => {
  const st = q.status();
  const p = st.provider;
  const out: Array<{ name: string; level: 'ok' | 'warn' | 'fail'; detail: string }> = [];
  out.push(
    p.state === 'down' ? { name: 'E-mail provider', level: 'fail', detail: `Down: ${p.consecutiveFailures} failures in a row. Last: ${p.lastError}. Waiting mail is retried automatically.` }
    : p.state === 'auth_failed' ? { name: 'E-mail provider', level: 'fail', detail: 'The mail server refused the login. Check SMTP_USER and SMTP_PASS (Gmail needs an App Password).' }
    : p.state === 'degraded' ? { name: 'E-mail provider', level: 'warn', detail: `Some recent sends failed (${p.consecutiveFailures} in a row). Last: ${p.lastError}.` }
    : p.state === 'not_configured' ? { name: 'E-mail provider', level: 'warn', detail: 'Not set up (SMTP_USER / SMTP_PASS).' }
    : { name: 'E-mail provider', level: 'ok', detail: p.lastSuccessAt ? `Working. Last mail sent ${p.lastSuccessAt}.` : 'No problems seen (nothing sent since the last start).' }
  );
  out.push(st.counts.failed || st.counts.bounced
    ? { name: 'E-mail queue', level: 'warn', detail: `${st.counts.failed} mail(s) gave up after all retries, ${st.counts.bounced} to refused addresses, ${st.counts.pending} waiting.` }
    : { name: 'E-mail queue', level: 'ok', detail: `${st.counts.pending} waiting, nothing failed.` });
  return out;
};

export const registerEmailRoutes = (app: Express, q: EmailQueue, requireOwner: RequestHandler) => {
  app.get('/api/ops/email', requireOwner, (_req, res) => { res.set('Cache-Control', 'no-store'); res.json(q.status()); });                                  // READ
  app.post('/api/ops/email/retry', requireOwner, (req, res) => res.json({ ok: q.retry(String(req.body?.id || '')) }));                                         // SAFE
  app.post('/api/ops/email/retry-failed', requireOwner, (_req, res) => res.json({ ok: true, requeued: q.retryAllFailed() }));                                  // SAFE
  app.post('/api/ops/email/forget-bounce', requireOwner, (req, res) => res.json({ ok: q.forgetBounce(String(req.body?.address || '')) }));                     // SAFE (owner fixed the address)
};
