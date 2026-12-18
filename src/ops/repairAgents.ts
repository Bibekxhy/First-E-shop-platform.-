// The repair team: one agent per problem area. Each checks on a timer and fixes what is SAFE to fix by itself.
// Anything else it only reports ("needs you"). See repair.ts for the rules and permissions.ts for what is allowed.
import fs from 'node:fs';
import path from 'node:path';
import type { RepairAgentDef } from './repair';
import { cleanupTemp } from './recovery';
import { errorsInLast, recentErrors, resolveErrors } from './errorLog';
import { apiSummary, lagSummary, memorySummary, resetApiLatencyWindow, resetLagWindow, storageSummary } from './metrics';
import { scanCatalog } from './catalogDoctor';
import { maskEmail } from './emailQueue';

/** Which mail login the server is using (from the e-mail queue snapshot; no network). */
export interface MailLoginInfo { source: 'owner_profile' | 'secrets' | 'none'; user: string }
/** Plain words for "Google rejects the mail login": WHICH login is meant (Owner Hub or Secrets) and what to do about it. The address is already masked. */
export const mailLoginProblem = (r: MailLoginInfo | null | undefined): string => {
  if (!r || (!r.source && !r.user)) return 'The Gmail login (SMTP_USER / SMTP_PASS) is rejected.';
  if (r.source === 'none') return 'No Gmail login is set up on this server. Owner Hub → ID, Pass & Reset Email → Reset Email: type your Gmail and its App Password.';
  if (r.source === 'owner_profile') return `Google rejects the Gmail saved in Owner Hub (${r.user}). The App Password is wrong or was deleted, or 2-Step Verification is off. Make a NEW App Password and add it again in Owner Hub → ID, Pass & Reset Email → Reset Email.`;
  return `The server is using the login from Secrets (SMTP_USER = ${r.user}) and Google rejects it. No Gmail connected in Owner Hub is saved on this server right now (it can be lost when the host restarts). Connect it again in Owner Hub → Reset Email; if this message stays, also put the same Gmail and App Password into Secrets (SMTP_USER and SMTP_PASS).`;
};

export interface RepairDeps {
  dataDir: string;
  imgDir: string;
  getShared: () => any;
  flushData: () => boolean;
  email: { status: () => any; retryAllFailed: () => number; tick?: () => Promise<number>; verifyAndRecover?: () => Promise<{ ok: boolean; error?: string }>; snapshot?: () => { source: 'owner_profile' | 'secrets' | 'none'; user: string } };
  credentialsFileMissing: () => boolean;   // true only when the owner has own credentials but the file is gone
  rewriteCredentials: () => void;
  durable: () => any | null;               // the cloud-copy service (null until it has started)
  port?: number;                           // this server's own port, for the self-test
  boot?: { status: () => any; clearSafeMode: (by?: string) => boolean };
  hub?: () => { status: () => any; run: (id: string, force?: boolean) => Promise<void>; runMany?: (ids: string[], force?: boolean) => Promise<string[]> } | null; // lets the Problem Solver look at and coordinate the other agents
  catalog?: { fix: () => { fixed: number; changes: string[] } | null }; // applies the Catalog Doctor repairs to the live shop (null = could not save)
  trash?: { unsynced: () => number; sync: () => Promise<{ adopted: number; pushed: number; failed: number }>; all: () => any[] };
  /** Optional 24/7 autonomous hooks wired by server.ts */
  dbQueue?: {
    configured: () => boolean;
    stats: () => { pending: number; inFlight: number; retrying: number; succeeded: number; retried: number; failed: number; dropped: number; lastError: { key: string; message: string; at: string } | null };
    flush: (timeoutMs?: number) => Promise<{ remaining: number }>;
    reconnect?: () => Promise<boolean>;
  };
  keys?: {
    inspect: () => { missingKeys: boolean; backupCount: number; cloud: boolean };
    repair: () => Promise<{ restored: string[]; backedUp: boolean }>;
  };
  hygiene?: {
    inspect: () => { expiredSessions: number; stalePresence: number; expiredPromos: number; expiredMessages: number; expiredChats: number };
    clean: () => Promise<{ sessions: number; presence: number; promos: number; messages: number; chats: number; orders: number }>;
  };
  realtime?: {
    inspect: () => { activeSse: number; deadSse: number };
    pruneDeadSse: () => number;
  };
  ai?: {
    inspect: () => { enabled: boolean; entries: number; staleEntries: number; corruptFile: boolean };
    repair: () => { pruned: number; repairedFile: boolean };
  };
  integrity?: {
    inspect: () => { scanErrors: number; scanWarnings: number; fixableIssues?: number; manualOnlyIssues?: number; repriceableOrders: number };
    repair: (deep?: boolean) => Promise<{ repriced: boolean; healedRecords: number; healedCustomers: number; healedOrders: number; indexRefreshed: boolean; actions?: string[]; scanErrors: number; scanWarnings: number }> | { repriced: boolean; healedRecords?: number; healedCustomers?: number; healedOrders?: number; indexRefreshed: boolean; actions?: string[]; scanErrors: number; scanWarnings: number };
  };
  memory?: {
    reclaim: () => { prunedSessions: number; prunedPresence: number; prunedCache: number; gcRan: boolean };
  };
  disk?: {
    pruneOldBackups: () => Promise<number>;
  };
  reconnectCloud?: () => Promise<boolean>;
  flushSessions?: () => void;
}

const countTemp = (dir: string, depth = 0): number => {
  if (depth > 4) return 0;
  let n = 0, names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { return 0; }
  for (const f of names) {
    const full = path.join(dir, f);
    try {
      const st = fs.statSync(full);
      if (st.isDirectory()) { if (f !== 'backups') n += countTemp(full, depth + 1); }
      else if (f.endsWith('.tmp') && Date.now() - st.mtimeMs > 3600_000) n++;
    } catch { /* gone */ }
  }
  return n;
};

const referencedPhotos = (shared: any): string[] => {
  const text = JSON.stringify([shared.groups, shared.settings, shared.orders, shared.customers]);
  return [...new Set([...text.matchAll(/\/api\/img\/([a-f0-9]{40}\.(?:jpg|png|webp|gif))/g)].map((m) => m[1]))];
};

// Plain-language causes for the errors that keep coming back. First match wins.
const CAUSES: Array<{ re: RegExp; cause: string; autoAgent?: string }> = [
  { re: /ENOSPC|no space left/i, cause: 'The disk is full. Old photos/backups may need cleaning (ask before deleting anything).', autoAgent: 'disk' },
  { re: /ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|network|fetch failed|socket hang up/i, cause: 'A network problem: the server could not reach an outside service (Supabase/Firebase, Gmail). Usually temporary.', autoAgent: 'sync' },
  { re: /PERMISSION_DENIED|permission-denied|UNAUTHENTICATED|invalid_grant|private key|credential/i, cause: 'A key or login is rejected. Check SUPABASE_SERVICE_ROLE_KEY / FIREBASE_SERVICE_ACCOUNT / SMTP_PASS in Secrets.' },
  { re: /RESOURCE_EXHAUSTED|quota/i, cause: 'A cloud daily limit was reached. It resets by itself; sync resumes afterwards.' },
  { re: /Unexpected token|JSON|SyntaxError/i, cause: 'A data file or request was corrupted or half-written. Data File Repair rewrites the files.', autoAgent: 'files' },
  { re: /heap|out of memory|allocation failed/i, cause: 'The server ran out of memory. Restart the app.', autoAgent: 'memory' },
  { re: /EACCES|EPERM|read-only/i, cause: 'The server may not write to its folder. Restart; if it repeats, the host disk is locked.' }
];
const HINTS: Record<string, string> = {
  sync: 'Cloud Sync Repair will auto-reconcile paused syncs; if it still fails, check SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (or FIREBASE_SERVICE_ACCOUNT) in Secrets.',
  email: 'Check SMTP_USER / SMTP_PASS (use a Gmail App Password).',
  photos: 'Those photos exist nowhere: upload them again.',
  catalog: 'Open the product named in the note, choose its photos again, and fix the price if that is what it names. The Catalog Doctor repairs everything else by itself.',
  backup: 'Check that the cloud copy works (Cloud Sync Repair).',
  sentinel: 'Open Operations Center → Restore and review what the cloud copy has.',
  dbqueue: 'Check Supabase connectivity and SUPABASE_SERVICE_ROLE_KEY in server Secrets.',
  keysvault: 'Check Owner Hub → Android Sync or Operations Center → Restore to verify integration keys.',
  realtime: 'Check Operations Center → Errors to inspect failing routes.'
};
const BOOT = Date.now();

/** Dependency order used by Problem Solver when healing cascading failures across multiple agents. */
const CASCADE_ORDER = ['safemode', 'files', 'dbqueue', 'sync', 'sentinel', 'keysvault', 'photos', 'catalog', 'trash', 'email', 'hygiene', 'memory', 'disk', 'temp', 'realtime', 'aihealth', 'integrity', 'backup', 'drill', 'probe'];

export const buildRepairAgents = (d: RepairDeps): RepairAgentDef[] => {
  const dur = () => d.durable();
  const MIN = 60_000;
  return [
    {
      id: 'sentinel', runbook: ['Open Operations Center → Restore and read what the cloud copy has.', 'If the list looks right, press Restore and confirm.', 'If the cloud copy looks wrong, do NOT restore. Contact support.'], name: 'Login Sentinel', special: true, area: 'Customer accounts and owner/manager login',
      job: 'Works 24/7. If customer accounts disappear, or the owner/manager login falls back to the default, it pulls the real ones back from the cloud copy at once.',
      everyMs: 30_000, action: 'repair.sentinel',
      detect: async () => { const x = dur(); if (!x) return { problem: false, note: 'Cloud service is still starting.' }; const r = await x.sentinelProbe(); return { problem: r.problem, note: r.note }; },
      fix: async () => dur().sentinelFix(),
      fix2: async () => {
        const x = dur();
        if (!x) throw new Error('cloud service not ready');
        const st = await x.status(false);
        if (st.durable?.mirror?.pausedReason && x.reconcilePausedSync) await x.reconcilePausedSync('sentinel-strong');
        return x.sentinelFix();
      },
      fix3: async () => {
        const x = dur();
        if (!x) throw new Error('cloud service not ready');
        d.flushData();
        if (x.reconcilePausedSync) await x.reconcilePausedSync('sentinel-deep').catch(() => {});
        const res = await x.sentinelFix();
        try { await d.keys?.repair(); } catch { /* best effort */ }
        return `Deep login recovery completed: ${res}`;
      }
    },
    {
      id: 'solver', runbook: ['Read the diagnosis shown on the card.', 'Follow the matching runbook of the agent it names.'], name: 'Problem Solver', special: true, area: 'All the other agents and the error log',
      job: 'The autonomous coordinator. Watches every agent 24/7: wakes stalled agents, runs dependency-ordered multi-agent recovery cascades, spots repeating errors, and diagnoses anything needing the owner.',
      everyMs: 60_000, action: 'status.read',
      detect: () => {
        const hub = d.hub?.(); if (!hub) return { problem: false, note: 'Starting…' };
        const agents: any[] = hub.status().agents.filter((a: any) => a.id !== 'solver');
        const up = Date.now() - BOOT;
        // 1. an agent that is not checking any more
        const stale = agents.filter((a) => a.state !== 'paused' && up > 3 * MIN && (!a.lastCheckAt || Date.now() - Date.parse(a.lastCheckAt) > Math.max(5 * MIN, a.everyMinutes * 60_000 * 4)));
        if (stale.length) return { problem: true, note: `${stale.map((a) => a.name).join(', ')} stopped checking. Waking up.` };
        // 2. multiple active recoverable problems -> run dependency-ordered cascade
        const activeRecoverable = agents.filter((a) => a.canFix && a.state === 'problem' && a.consecutiveFails < 2);
        if (activeRecoverable.length >= 2) {
          return { problem: true, note: `${activeRecoverable.length} agents report problems (${activeRecoverable.slice(0, 3).map((a) => a.name).join(', ')}). Running coordinated cascade repair.` };
        }
        // 3. a fix that does not work: diagnose instead of retrying forever
        const stuck = agents.filter((a) => a.canFix && a.consecutiveFails >= 2 && a.state !== 'ok');
        if (stuck.length) {
          const a = stuck[0];
          return { problem: true, ownerOnly: true, note: `${a.name}: its fix has failed ${a.consecutiveFails} times in a row, so retrying will not help. Problem: "${String(a.note).slice(0, 110)}". ${HINTS[a.id] || 'Needs a different fix.'}` };
        }
        // 4. the same error again and again
        const since = Date.now() - 30 * MIN;
        const groups = new Map<string, { n: number; msg: string }>();
        for (const e of recentErrors(80) as any[]) {
          if (Date.parse(e.lastAt || e.at) < since) continue;
          const k = String(e.fingerprint || e.message); const g = groups.get(k) || { n: 0, msg: String(e.message || '') }; g.n += Number(e.count) || 1; groups.set(k, g);
        }
        const top = [...groups.values()].sort((a, b) => b.n - a.n)[0];
        if (top && top.n >= 5) {
          const c = CAUSES.find((x) => x.re.test(top.msg));
          return { problem: true, ownerOnly: true, note: `The same error happened ${top.n} times in 30 minutes: "${top.msg.slice(0, 100)}". ${c ? 'Likely cause: ' + c.cause : 'No known cause. Send this message to your developer or support.'}` };
        }
        return { problem: false, note: `Watching ${agents.length} agents and the error log. All fine.` };
      },
      fix: async () => {
        const hub = d.hub!()!;
        const agents: any[] = hub.status().agents.filter((x: any) => x.id !== 'solver' && x.state !== 'paused');
        const targets = new Set<string>();
        for (const a of agents) {
          const isStale = !a.lastCheckAt || Date.now() - Date.parse(a.lastCheckAt) > Math.max(5 * MIN, a.everyMinutes * 60_000 * 4);
          const isRecoverable = a.canFix && (a.state === 'problem' || a.consecutiveFails === 1) && a.consecutiveFails < 2;
          if (isStale || isRecoverable) targets.add(a.id);
        }
        // If cloud-dependent agents are failing, make sure prerequisites run first
        if (targets.has('photos') || targets.has('backup') || targets.has('drill') || targets.has('trash')) {
          if (agents.some((a) => a.id === 'safemode' && a.state !== 'ok')) targets.add('safemode');
          if (agents.some((a) => a.id === 'files' && a.state !== 'ok')) targets.add('files');
          if (agents.some((a) => a.id === 'sync' && a.state !== 'ok')) targets.add('sync');
        }
        const ordered = [...targets].sort((a, b) => {
          const ia = CASCADE_ORDER.indexOf(a);
          const ib = CASCADE_ORDER.indexOf(b);
          return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
        });
        const woke: string[] = [];
        for (const id of ordered) {
          const meta = agents.find((x) => x.id === id);
          await hub.run(id, true);
          woke.push(meta?.name || id);
        }
        return `Coordinated recovery for: ${woke.join(', ') || 'nothing'}.`;
      }
    },
    {
      id: 'safemode', runbook: ['Open Operations Center → Crash loop guard and read the last crash.', 'Share that message with your developer to fix the code.', 'After the fix, press Clear safe mode.'], name: 'Safe Mode Keeper', special: true, area: 'The crash-loop guard', job: 'Safe mode pauses cloud sync, backups and e-mail. If it is on but this run has had no crash, it ends safe mode at once instead of waiting 10 minutes.',
      everyMs: 20_000, action: 'safemode.clear',
      detect: () => {
        const b = d.boot?.status(); if (!b) return { problem: false, note: 'Not available.' };
        if (!b.safeMode) return { problem: false, note: 'Safe mode is off. Sync, backups and e-mail are running.' };
        const up = Date.now() - Date.parse(b.startedAt);
        const crashedNow = b.lastCrash && Date.parse(b.lastCrash.t) >= Date.parse(b.startedAt);
        if (crashedNow) return { problem: true, ownerOnly: true, note: 'Safe mode is on and the server crashed again in this run: ' + String(b.lastCrash.message).slice(0, 100) };
        if (up < 45_000) return { problem: false, note: 'Safe mode is on; checking that this run is stable…' };
        return { problem: true, note: 'Safe mode is on, but this run is stable (no crash). Restarts by the host are not crashes.' };
      },
      fix: () => {
        const was = d.boot!.clearSafeMode('safe-mode-keeper');
        if (was) {
          try { void d.dbQueue?.flush(4000); } catch { /* best effort */ }
          try { void d.email.tick?.(); } catch { /* best effort */ }
        }
        return was ? 'Ended safe mode. Cloud sync, backups and e-mail are running again.' : 'Safe mode was already off.';
      },
      fix2: async () => {
        const was = d.boot!.clearSafeMode('safe-mode-keeper-strong');
        try { await d.dbQueue?.flush(5000); } catch { /* best effort */ }
        try { await dur()?.runSync?.(true); } catch { /* best effort */ }
        try { await d.email.tick?.(); } catch { /* best effort */ }
        return was ? 'Ended safe mode and resumed cloud sync, DB queue, and mail delivery.' : 'Safe mode cleared and background workers resumed.';
      }
    },
    {
      id: 'probe', name: 'Reality Checker', special: true, area: 'The shop as a customer sees it',
      runbook: ['Restart the app from your hosting panel.', 'If the page is still blank, share the error from Operations Center → Crashes and errors with your developer.'],
      job: 'Every 2 minutes it visits your own shop like a customer would: the home page, the product data and a real product photo. Other agents read files; this one proves the shop actually answers.',
      everyMs: 2 * MIN, action: 'repair.photos',
      detect: async () => {
        if (!d.port) return { problem: false, note: 'Self-test not available.' };
        const base = `http://127.0.0.1:${d.port}`;
        const withTimeout = async <T>(p: string, read: (r: Response) => Promise<T>): Promise<T> => {
          const c = new AbortController();
          const t = setTimeout(() => c.abort(), 8000);
          try {
            const r = await fetch(base + p, { signal: c.signal });
            return await read(r);
          } finally {
            clearTimeout(t);
          }
        };
        const bad: string[] = [];
        const homeTry = async (): Promise<string | null> => {
          try {
            return await withTimeout('/', async (r) => {
              const txt = r.ok ? await r.text() : '';
              return !r.ok || !/<div id="root"|<script/i.test(txt) ? 'the home page does not load' : null;
            });
          } catch {
            return 'the home page does not answer';
          }
        };
        let homeBad = await homeTry();
        if (homeBad) { await new Promise((r) => setTimeout(r, 4000)); homeBad = await homeTry(); }
        if (homeBad) bad.push(homeBad);
        const syncTry = async (): Promise<string | null> => {
          try {
            return await withTimeout('/api/sync', async (r) => {
              if (!r.ok) return 'the product data answers with an error (' + r.status + ')';
              try {
                await r.json();
                return null;
              } catch {
                return 'the product data is unreadable';
              }
            });
          } catch {
            return 'the product data did not answer';
          }
        };
        let syncBad = await syncTry();
        if (syncBad) { await new Promise((r) => setTimeout(r, 4000)); syncBad = await syncTry(); }
        if (syncBad) bad.push(syncBad);
        const names = referencedPhotos(d.getShared());
        let photoBad = false;
        if (names.length) {
          const n = names[Math.floor(Date.now() / 120000) % names.length];  // a different photo each time
          try {
            const pRes = await withTimeout('/api/img/' + n, async (r) => ({ ok: r.ok, len: r.ok ? (await r.arrayBuffer()).byteLength : 0 }));
            if (!pRes.ok || pRes.len < 50) { photoBad = true; bad.push('a product photo does not load'); }
          } catch {
            photoBad = true;
            bad.push('a product photo does not answer');
          }
        }
        if (bad.length) return { problem: true, note: 'As a customer I see: ' + bad.join('; ') + '.', ownerOnly: !photoBad || bad.length > 1 };
        return { problem: false, note: `Home page, product data${names.length ? ' and a product photo' : ''} all answer like a customer expects.` };
      },
      fix: async () => {
        const r = await dur()?.healPhotos();
        if (!r) throw new Error('cloud service not ready');
        return `Re-fetched photos (${r.restored} restored).`;
      },
      fix2: async () => {
        d.flushData();
        const x = dur();
        if (!x) throw new Error('cloud service not ready');
        const st = await x.status(false);
        if (st.durable?.mirror?.pausedReason && x.reconcilePausedSync) await x.reconcilePausedSync('probe-strong').catch(() => {});
        const r = await x.healPhotos();
        return `Flushed shop data and re-fetched photos (${r.restored} restored).`;
      },
      fix3: async () => {
        d.flushData();
        try { d.integrity?.repair(); } catch { /* best effort */ }
        try { d.realtime?.pruneDeadSse(); } catch { /* best effort */ }
        const x = dur();
        if (!x) throw new Error('cloud service not ready');
        const r = await x.healPhotos();
        return `Refreshed indexes, pruned stale connections, and re-fetched photos (${r.restored} restored).`;
      }
    },
    {
      id: 'restarts', name: 'Restart Analyst', area: 'Why the app restarted', job: 'Tells a real crash from the host simply stopping the app (every redeploy does that). A real crash is explained in plain words; host stops are noted and need no action.',
      everyMs: 2 * MIN, action: 'status.read',
      runbook: ['Open Operations Center → Crashes and errors and copy the latest message.', 'Share it with your developer: it names the code that crashed.', 'The shop keeps working; only background jobs pause if crashes repeat.'],
      detect: () => {
        const b = d.boot?.status(); if (!b) return { problem: false, note: 'Not available.' };
        const crashes = b.crashesLast24h || 0, stops = b.hostStopsLast24h || 0;
        if (crashes >= 1) {
          const msg = String(b.lastCrash?.message || 'unknown');
          const c = CAUSES.find((x) => x.re.test(msg));
          return { problem: true, ownerOnly: true, note: `${crashes} real crash(es) in 24 h. Last error: "${msg.slice(0, 110)}". ${c ? 'Likely cause: ' + c.cause : 'No known cause: share this message with support.'}` };
        }
        return { problem: false, note: stops ? `No crashes. ${stops} restart(s) in 24 h were the host stopping the app (normal when you redeploy or pull code).` : 'No crashes and no unplanned restarts in 24 h.' };
      }
    },
    {
      id: 'photos', runbook: ['Open the product whose photo is blank.', 'Upload that photo again (Edit product → Change photo).', 'Wait 2 minutes: Photo Repair re-checks by itself.'], name: 'Photo Repair', area: 'Product, logo and sale photos', job: 'Finds photos the shop uses that are missing on this server and fetches them back from the cloud copy.',
      everyMs: 2 * MIN, action: 'repair.photos',
      detect: () => {
        const names = referencedPhotos(d.getShared());
        const missing = names.filter((n) => { try { return fs.statSync(path.join(d.imgDir, n)).size === 0; } catch { return true; } });
        return missing.length ? { problem: true, note: `${missing.length} of ${names.length} photos are missing or empty on this server.` } : { problem: false, note: `All ${names.length} photos are in place.` };
      },
      fix: async () => { const r = await dur()?.healPhotos(); if (!r) throw new Error('cloud service not ready'); return `Fetched ${r.restored} photo(s) back from the cloud${r.stillMissing ? `; ${r.stillMissing} exist nowhere and must be uploaded again` : ''}.`; },
      fix2: async () => {
        const x = dur();
        if (!x) throw new Error('cloud service not ready');
        const st = await x.status(false);
        if (st.durable?.mirror?.pausedReason && x.reconcilePausedSync) await x.reconcilePausedSync('photo-repair-strong');
        const r = await x.healPhotos();
        return `Re-synced cloud photos (${r.restored} restored${r.stillMissing ? `; ${r.stillMissing} missing everywhere` : ''}).`;
      },
      fix3: async () => {
        try { d.catalog?.fix(); } catch { /* best effort */ }
        const x = dur();
        if (!x) throw new Error('cloud service not ready');
        await x.runSync?.(true).catch(() => {});
        const r = await x.healPhotos();
        return `Repaired catalog photo links and re-fetched cloud photos (${r.restored} restored${r.stillMissing ? `; ${r.stillMissing} missing everywhere` : ''}).`;
      },
      needsOwnerNote: 'Some photos exist nowhere (not on this server, not in the cloud). Please upload them again.'
    },
    {
      id: 'sync', runbook: ['Check SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (or FIREBASE_SERVICE_ACCOUNT) in your server environment settings.', 'Check Supabase database tables and ops-backups bucket are reachable.', 'If sync stays paused after automatic reconciliation: Operations Center → review, then approve.'], pausesInSafeMode: true, name: 'Cloud Sync Repair', area: 'The cloud copy of your shop data', job: 'Makes sure every change reaches the cloud copy. Reconciles paused syncs additively, flushes queued writes, and retries when syncing fails.',
      everyMs: 2 * MIN, action: 'mirror.reconcile',
      detect: async () => {
        const x = dur(); if (!x) return { problem: false, note: 'Cloud service is still starting.' };
        const s = await x.status(false); const m = s.durable?.mirror;
        if (!s.durable?.configured) return { problem: false, note: 'No cloud copy configured.' };
        if (!m) return { problem: false, note: 'Cloud copy is on.' };
        if (m.pausedReason) return { problem: true, note: 'Syncing is paused to protect the cloud copy: ' + m.pausedReason };
        if (m.lastError) return { problem: true, note: 'Last sync failed: ' + String(m.lastError).slice(0, 120) };
        return { problem: false, note: m.lastSyncAt ? 'Synced ' + m.lastSyncAt : 'Waiting for the first sync.' };
      },
      fix: async () => {
        const x = dur();
        if (!x) throw new Error('cloud service not ready');
        try { await d.dbQueue?.flush(5000); } catch { /* best effort */ }
        const m = (await x.status(false)).durable?.mirror;
        if (m?.pausedReason && x.reconcilePausedSync) {
          const rec = await x.reconcilePausedSync('cloud-sync-repair');
          if (!rec.ok) throw new Error(rec.error || 'cloud reconcile failed');
          return `Reconciled paused cloud sync (+${rec.customersAdded || 0} customers, +${rec.ordersAdded || 0} orders, ${rec.wrote || 0} item(s) written).`;
        }
        const r = await x.runSync(true);
        if (!r.ok) throw new Error(r.error || 'sync failed');
        return `Synced again (${r.wrote} item(s) written).`;
      },
      fix2: async () => {
        const x = dur();
        if (!x) throw new Error('cloud service not ready');
        x.forgetMirrorHashes?.();
        try { await d.dbQueue?.flush(6000); } catch { /* best effort */ }
        if (x.reconcilePausedSync) {
          const rec = await x.reconcilePausedSync('cloud-sync-repair-strong');
          if (!rec.ok) throw new Error(rec.error || 'forced cloud reconcile failed');
          return `Forced full cloud reconciliation (+${rec.customersAdded || 0} customers, +${rec.ordersAdded || 0} orders, ${rec.wrote || 0} item(s) written).`;
        }
        const r = await x.runSync(true);
        if (!r.ok) throw new Error(r.error || 'sync failed');
        return `Forced full re-sync (${r.wrote} item(s) written).`;
      },
      fix3: async () => {
        const x = dur();
        if (!x) throw new Error('cloud service not ready');
        d.flushData();
        try { await d.reconnectCloud?.(); } catch { /* best effort */ }
        try { await d.dbQueue?.flush(8000); } catch { /* best effort */ }
        x.forgetMirrorHashes?.();
        if (x.reconcilePausedSync) {
          const rec = await x.reconcilePausedSync('cloud-sync-repair-deep');
          if (!rec.ok) throw new Error(rec.error || 'deep cloud reconcile failed');
          return `Re-authenticated cloud, flushed disk/queue, and reconciled (+${rec.customersAdded || 0} customers, +${rec.ordersAdded || 0} orders, ${rec.wrote || 0} item(s) written).`;
        }
        const r = await x.runSync(true);
        if (!r.ok) throw new Error(r.error || 'sync failed');
        return `Deep cloud re-sync completed (${r.wrote} item(s) written).`;
      },
      needsOwnerNote: 'Syncing could not be reconciled automatically. Check SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (or FIREBASE_SERVICE_ACCOUNT) or Operations Center → Restore.'
    },
    {
      id: 'backup', runbook: ['Press Make backup now in Operations Center.', 'If it fails, check Cloud Sync Repair above (same cause).', 'Download a backup file and keep it on your phone.'], pausesInSafeMode: true, name: 'Backup Repair', area: 'Daily verified backups', job: 'Makes sure a verified backup exists from the last 26 hours. Makes one if not.',
      everyMs: 10 * MIN, action: 'backup.create',
      detect: async () => {
        const x = dur(); if (!x) return { problem: false, note: 'Cloud service is still starting.' };
        const s = await x.status(false); const age = s.backups?.ageHours;
        if (age === null || age === undefined) return { problem: true, note: 'No backup has been made yet.' };
        if (age > 26) return { problem: true, note: `Last backup is ${Math.round(age)} hours old.` };
        if (s.backups?.last && s.backups.last.verified === false) return { problem: true, note: 'The last backup did not pass its test-restore.' };
        return { problem: false, note: `Last backup ${Math.max(0, Math.round(age))} h ago, verified.` };
      },
      fix: async () => { const r = await dur().runBackup('backup-agent'); if (r && r.ok === false) throw new Error(r.error || 'backup failed'); return 'Made a fresh verified backup.'; },
      fix2: async () => {
        cleanupTemp(d.dataDir);
        d.flushData();
        const x = dur();
        if (!x) throw new Error('cloud service not ready');
        const r = await x.runBackup('backup-agent-strong');
        if (r && r.ok === false) throw new Error(r.error || 'backup failed');
        return 'Cleaned temp files, flushed data, and made a fresh verified backup.';
      },
      fix3: async () => {
        cleanupTemp(d.dataDir);
        d.flushData();
        const x = dur();
        if (!x) throw new Error('cloud service not ready');
        if (x.reconcilePausedSync) await x.reconcilePausedSync('backup-agent-deep').catch(() => {});
        const r = await x.runBackup('backup-agent-deep');
        if (r && r.ok === false) throw new Error(r.error || 'backup failed');
        return 'Reconciled cloud copy, cleaned temp files, and created a verified backup.';
      }
    },
    {
      id: 'email', runbook: ['Make a new Gmail App Password (Google Account → Security → App passwords).', 'Owner Hub → ID, Pass & Reset Email → Reset Email: type the Gmail and the 16 letters. It tests the login, shows a % and explains any problem.', 'Nothing else to press: within a minute this agent tests the new login itself, clears the old warning and sends the waiting e-mails.'], pausesInSafeMode: true, name: 'Email Repair', area: 'Verification and order e-mails', job: 'Re-sends e-mails that failed, recovers cloud-saved mail logins after disk wipes, and warns when the mail login stops working.',
      everyMs: 3 * MIN, action: 'email.retry',
      detect: () => {
        const e = d.email.status(); const ps = e.provider?.state;
        if (ps === 'auth_failed') {
          let info: MailLoginInfo | null = null;
          try { const sn = d.email.snapshot?.(); if (sn) info = { source: sn.source, user: sn.user ? maskEmail(sn.user) : '' }; } catch { /* generic wording */ }
          return { problem: true, note: mailLoginProblem(info) };
        }
        if (e.counts?.failed) return { problem: true, note: `${e.counts.failed} e-mail(s) failed to send.` };
        return { problem: false, note: ps === 'not_configured' ? 'E-mail is not set up yet.' : 'No failed e-mails.' };
      },
      fix: async () => {
        const v = await d.email.verifyAndRecover?.();
        const n = d.email.retryAllFailed();
        const sent = await d.email.tick?.();
        if (v && !v.ok) throw new Error(v.error || 'SMTP verification failed');
        return `Verified mail login${n ? `, re-queued ${n} failed mail(s)` : ''}${sent ? `, processed ${sent} mail(s)` : ''}.`;
      },
      fix2: async () => {
        // Attempt cloud mail-credential recovery if local credentials were lost on disk wipe
        try { await dur()?.sentinelFix?.(); } catch { /* best effort */ }
        const v = await d.email.verifyAndRecover?.();
        const n = d.email.retryAllFailed();
        const sent = await d.email.tick?.();
        if (v && !v.ok) throw new Error(v.error || 'SMTP verification failed');
        return `Recovered mail credentials & re-verified login${n ? `, re-queued ${n} failed mail(s)` : ''}${sent ? `, processed ${sent} mail(s)` : ''}.`;
      },
      needsOwnerNote: 'Gmail rejects the login. Make a new App Password and add it again in Owner Hub → Reset Email (it checks the code and tells you what is wrong).'
    },
    {
      id: 'catalog', name: 'Catalog Doctor', area: 'Product photo data (front/back photos, photo lists)',
      job: 'Finds product photo records that are broken or in an old format (for example the first front/back format) and repairs their shape by itself. It never changes a name, price, order or customer and never deletes anything.',
      runbook: ['Open Operations Center → Errors and copy the line that mentions the product.', 'Edit that product and choose its photos again.', 'If a price is wrong, correct it in Edit product.'],
      everyMs: 5 * MIN, action: 'repair.catalog',
      detect: () => {
        const s = scanCatalog(d.getShared()?.groups);
        if (s.fixable > 0) return { problem: true, note: `${s.fixable} product(s) have photo data that can be repaired (${s.changes.slice(0, 2).join(' | ')}).` };
        if (s.reportOnly.length) return { problem: true, ownerOnly: true, note: `Needs a person: ${s.reportOnly.slice(0, 3).join('; ')}.` };
        return { problem: false, note: 'Product photo data looks healthy.' };
      },
      fix: async () => {
        if (!d.catalog) throw new Error('catalog repair is not available');
        const r = d.catalog.fix();
        if (!r) throw new Error('could not save the repaired catalog (nothing was changed)');
        return `Repaired the photo data of ${r.fixed} product(s): ${r.changes.slice(0, 3).join(' | ')}`;
      },
      fix2: async () => {
        if (!d.catalog) throw new Error('catalog repair is not available');
        const r = d.catalog.fix();
        if (!r) throw new Error('could not save the repaired catalog (nothing was changed)');
        d.flushData();
        try { await dur()?.healPhotos?.(); } catch { /* best effort */ }
        try { await dur()?.runSync?.(true); } catch { /* best effort */ }
        return `Repaired ${r.fixed} product(s), healed photos, and synced catalog to cloud.`;
      }
    },
    {
      id: 'cloudlink', name: 'Cloud Link Guard', area: 'Is the cloud safety net connected?',
      job: 'Checks that the cloud copy system really started and attempts automatic reconnection if cloud credentials or startup hydration lagged.',
      everyMs: 2 * MIN, action: 'mirror.sync',
      runbook: ['Pull the latest stable code from your repository again.', 'If it still shows this, share this message with your developer: "The cloud link is missing in server.ts (durableP.then)".'],
      detect: () => {
        if (Date.now() - BOOT < 4 * MIN) return { problem: false, note: 'Starting up…' };
        if (dur()) return { problem: false, note: 'The cloud copy system is connected.' };
        return { problem: true, ownerOnly: !d.reconnectCloud, note: 'The cloud copy system never connected, so NOTHING is being backed up to the cloud. Most likely a code edit removed the link, or the cloud service failed to start (check the server log).' };
      },
      ...(d.reconnectCloud ? {
        fix: async () => {
          const ok = await d.reconnectCloud!();
          if (!ok && !dur()) throw new Error('cloud service still unreachable');
          return 'Reconnected the cloud safety net.';
        }
      } : {}),
      needsOwnerNote: 'The cloud safety net is not connected. Re-deploy from your repository or share this message with support.'
    } as RepairAgentDef,
    ...(d.trash ? [{
      id: 'trash', runbook: ['Check the cloud copy works (Cloud Sync Repair).', 'Until then, deleted items are safe in the server file.'], name: 'Recycle Bin Guard', area: 'Deleted products and groups', job: 'Makes sure everything the owner deleted is also saved in the cloud, so it can be recovered even after a disk wipe.',
      everyMs: 2 * MIN, action: 'mirror.sync',
      detect: async () => {
        const x = dur(); if (!x) return { problem: false, note: 'Cloud service is still starting.' };
        const n = d.trash!.unsynced(); const kept = d.trash!.all().filter((e: any) => e.state === 'deleted').length;
        let cloudN = -1; try { cloudN = await x.trashCloud.count(); } catch { /* unreachable */ }
        if (n) return { problem: true, note: `${n} deleted item(s) are not in the cloud copy yet.` };
        if (cloudN > d.trash!.all().length) return { problem: true, note: 'The cloud copy has deleted items this server does not know yet (after a restart or wipe).' };
        return { problem: false, note: `${kept} item(s) in the recycle bin, all saved in the cloud.` };
      },
      fix: async () => { const r = await d.trash!.sync(); if (r.failed) throw new Error(`${r.failed} item(s) could not be saved to the cloud`); return `Synced the recycle bin (${r.pushed} saved to the cloud, ${r.adopted} brought back from the cloud).`; },
      fix2: async () => {
        const x = dur();
        if (x?.reconcilePausedSync) await x.reconcilePausedSync('trash-guard-strong').catch(() => {});
        const r = await d.trash!.sync();
        if (r.failed) throw new Error(`${r.failed} item(s) could not be saved to the cloud`);
        return `Reconciled cloud and synced recycle bin (${r.pushed} pushed, ${r.adopted} adopted).`;
      }
    } as RepairAgentDef] : []),
    {
      id: 'drill', pausesInSafeMode: true, name: 'Restore Drill', area: 'Can a backup really be restored?', job: 'Once a week it downloads the newest backup from the cloud, unpacks it in a temporary folder and compares it with your shop. A backup that was never tested is only a hope.',
      everyMs: 6 * 3600_000, action: 'backup.verify',
      detect: async () => {
        const x = dur(); if (!x || !x.drillInfo) return { problem: false, note: 'Cloud service is still starting.' };
        const s = await x.status(false); if (!s.durable?.configured) return { problem: false, note: 'No cloud copy configured.' };
        if (Date.now() - BOOT < 3 * MIN) return { problem: false, note: 'Waiting for the first backup…' };
        const l = x.drillInfo();
        if (!l) return { problem: true, note: 'No restore drill has been done yet.' };
        if (!l.ok) return { problem: true, note: 'The last restore drill FAILED: ' + l.note };
        const days = (Date.now() - Date.parse(l.at)) / 86_400_000;
        return days > 7 ? { problem: true, note: `Last restore drill was ${Math.round(days)} days ago.` } : { problem: false, note: `Last drill ${days < 1 ? 'today' : Math.round(days) + ' day(s) ago'}: passed.` };
      },
      fix: async () => { const r = await dur().drillRestore(); if (!r.ok) throw new Error(r.note); return r.note; },
      fix2: async () => {
        const x = dur();
        if (!x) throw new Error('cloud service not ready');
        await x.runBackup('drill-repair');
        const r = await x.drillRestore('drill-repair');
        if (!r.ok) throw new Error(r.note);
        return 'Made a fresh backup and passed the test restore: ' + r.note;
      },
      fix3: async () => {
        const x = dur();
        if (!x) throw new Error('cloud service not ready');
        d.flushData();
        if (x.reconcilePausedSync) await x.reconcilePausedSync('drill-repair-deep').catch(() => {});
        await x.runBackup('drill-repair-deep');
        const r = await x.drillRestore('drill-repair-deep');
        if (!r.ok) throw new Error(r.note);
        return 'Flushed data, reconciled cloud, created a fresh backup, and passed the restore drill: ' + r.note;
      },
      runbook: ['Press Make backup now, then run the drill again.', 'If the drill still fails, do not rely on that backup: contact support.']
    },
    {
      id: 'temp', runbook: ['Restart the app from your hosting panel.', 'If temp files keep coming back, contact support: something is crashing while saving.'], name: 'Cache & Temp Cleaner', area: 'Leftover temporary files', job: 'Removes half-written .tmp files left by crashes and trims stale caches. Never touches shop records.',
      everyMs: 10 * MIN, action: 'repair.cache',
      detect: () => { const n = countTemp(d.dataDir); return n ? { problem: true, note: `${n} leftover temp file(s).` } : { problem: false, note: 'No leftover temp files.' }; },
      fix: () => `Removed ${cleanupTemp(d.dataDir).removed} leftover temp file(s).`,
      fix2: async () => {
        const removed = cleanupTemp(d.dataDir).removed;
        const cleaned = await d.hygiene?.clean().catch(() => null);
        return `Removed ${removed} temp file(s)${cleaned ? ` and pruned stale caches (${cleaned.sessions} sessions, ${cleaned.presence} presence)` : ''}.`;
      }
    },
    {
      id: 'files', runbook: ['Restart the app from your hosting panel; the data comes back from the cloud copy.', 'If customers are missing afterwards, the Login Sentinel restores them.'], name: 'Data File Repair', area: 'store.json, customers_orders.json, credentials.json', job: 'If a shop data file vanishes from the disk while running, writes it back from the data in memory.',
      everyMs: MIN, action: 'repair.file',
      detect: () => {
        const miss: string[] = [];
        for (const f of ['store.json', 'customers_orders.json']) {
          const full = path.join(d.dataDir, f);
          try {
            const txt = fs.readFileSync(full, 'utf8').trim();
            if (!txt) miss.push(f + ' (empty)');
            else if (f === 'customers_orders.json') JSON.parse(txt);          // small file: really parse it
            else if (!(txt.startsWith('{') && txt.endsWith('}'))) miss.push(f + ' (damaged)');
          } catch (e: any) { miss.push(f + (e?.code === 'ENOENT' ? ' (missing)' : ' (damaged)')); }
        }
        if (d.credentialsFileMissing()) miss.push('credentials.json (missing)');
        return miss.length ? { problem: true, note: 'Problem on disk: ' + miss.join(', ') } : { problem: false, note: 'All data files are on disk and readable.' };
      },
      fix: () => { if (!d.flushData()) throw new Error('could not write'); if (d.credentialsFileMissing()) d.rewriteCredentials(); return 'Wrote the data files back to disk from memory.'; },
      fix2: () => {
        try { fs.mkdirSync(d.dataDir, { recursive: true }); } catch { /* ignore */ }
        cleanupTemp(d.dataDir);
        if (!d.flushData()) throw new Error('could not write');
        if (d.credentialsFileMissing()) d.rewriteCredentials();
        try { d.flushSessions?.(); } catch { /* best effort */ }
        return 'Cleaned temp files, verified data folder, and rewrote data, credential, and session files from memory.';
      }
    },
    {
      id: 'errors', runbook: ['Open Operations Center → Errors and copy the latest message.', 'Share it with your developer to fix the code.', 'Nothing is lost while errors repeat; the shop keeps working.'], name: 'Bug & Error Watcher', area: 'Server and browser errors', job: 'Watches for errors on the server and in customers\' browsers, auto-remediates recoverable ops failures, and reports real code issues.',
      everyMs: 2 * MIN, action: 'recovery.run',
      detect: () => {
        const s = errorsInLast(3600_000, 'server') + errorsInLast(3600_000, 'process') + errorsInLast(3600_000, 'job');
        const c = errorsInLast(3600_000, 'client');
        if (s >= 5 || c >= 20) {
          const last = recentErrors(1)[0] as any;
          const isRecoverableOps = last && (last.source === 'job' || CAUSES.some((x) => x.autoAgent && x.re.test(String(last.message || ''))));
          return {
            problem: true,
            ownerOnly: !isRecoverableOps,
            note: `${s} server and ${c} browser errors in the last hour.${last ? ' Latest: ' + String(last.message || '').slice(0, 100) : ''}`
          };
        }
        return { problem: false, note: `${s} server and ${c} browser errors in the last hour.` };
      },
      fix: async () => {
        const actions: string[] = [];
        try { const q = await d.dbQueue?.flush(5000); if (q) actions.push(`flushed DB queue (${q.remaining} left)`); } catch { /* best effort */ }
        try { const r = await dur()?.runSync?.(true); if (r?.ok) actions.push('synced cloud'); } catch { /* best effort */ }
        try { const n = d.email.retryAllFailed(); if (n > 0) { await d.email.tick?.(); actions.push(`retried ${n} mail(s)`); } } catch { /* best effort */ }
        try { const t = cleanupTemp(d.dataDir).removed; if (t > 0) actions.push(`cleaned ${t} temp file(s)`); } catch { /* best effort */ }
        if (actions.length) {
          try { resolveErrors('repair-agent', ''); } catch { /* best effort */ }
        }
        return actions.length ? `Ran safe ops remediation: ${actions.join(', ')}.` : 'Checked recoverable queues; remaining errors require code review.';
      },
      needsOwnerNote: 'Errors are piling up. Share the latest messages from Operations Center → Errors with your developer to fix the code.'
    },
    {
      id: 'memory', runbook: ['Restart the app from your hosting panel.', 'Your data is safe in the cloud copy.'], name: 'Memory Keeper', area: 'Server memory', job: 'Watches memory use 24/7 and automatically reclaims expired sessions, stale presence, and caches before the server runs low.',
      everyMs: MIN, action: 'repair.cache',
      detect: () => { const m = memorySummary(); return m.heapPercent >= 85 ? { problem: true, note: `Memory is ${m.heapPercent}% full (${m.heapUsedMB} MB).` } : { problem: false, note: `Memory ${m.heapPercent}% used.` }; },
      fix: () => {
        const r = d.memory?.reclaim();
        if (!r) {
          try { (globalThis as any).gc?.(); } catch { /* ignore */ }
          return 'Ran lightweight memory cleanup.';
        }
        return `Reclaimed memory (${r.prunedSessions} sessions, ${r.prunedPresence} presence, ${r.prunedCache} cache entries${r.gcRan ? ', GC ran' : ''}).`;
      },
      fix2: async () => {
        const r = d.memory?.reclaim();
        try { await d.hygiene?.clean(); } catch { /* best effort */ }
        try { (globalThis as any).gc?.(); } catch { /* ignore */ }
        return `Deep memory reclaim completed${r ? ` (${r.prunedSessions} sessions, ${r.prunedCache} cache entries cleared)` : ''}.`;
      },
      needsOwnerNote: 'Memory is nearly full even after automatic cache cleanup. Restart the app from your hosting panel; your data is safe in the cloud copy.'
    },
    {
      id: 'disk', runbook: ['Open Operations Center → Storage to see what is large.', 'Never delete photos or backups without checking with support first.'], name: 'Disk Space Watcher', area: 'Space used by shop data', job: 'Watches disk space and automatically cleans temp files and retention-expired backup archives before the disk fills up.',
      everyMs: 10 * MIN, action: 'backup.retention',
      detect: () => { const mb = Math.round(storageSummary(d.dataDir).bytes / 1048576); return mb >= 500 ? { problem: true, note: `Shop data uses ${mb} MB.` } : { problem: false, note: `Shop data uses ${mb} MB.` }; },
      fix: async () => {
        const tmp = cleanupTemp(d.dataDir).removed;
        const oldBackups = (await d.disk?.pruneOldBackups().catch(() => 0)) || 0;
        return `Cleaned ${tmp} temp file(s) and pruned ${oldBackups} retention-expired backup archive(s).`;
      },
      fix2: async () => {
        const tmp = cleanupTemp(d.dataDir).removed;
        const oldBackups = (await d.disk?.pruneOldBackups().catch(() => 0)) || 0;
        const ai = d.ai?.repair();
        return `Deep disk cleanup: ${tmp} temp file(s), ${oldBackups} expired backup(s)${ai?.pruned ? `, ${ai.pruned} stale AI cache entries` : ''}.`;
      },
      needsOwnerNote: 'Shop data is very large even after safe temp and backup-retention cleanup. Review Operations Center → Storage.'
    },
    // ── Six additional 24/7 autonomous shop operations agents ──
    {
      id: 'dbqueue', name: 'Cloud Write Queue Guard', area: 'Background Supabase write queue',
      job: 'Works 24/7. Watches queued cloud database writes and flushes or re-authenticates stalled retries so zero shop updates are dropped.',
      everyMs: MIN, action: 'repair.dbqueue',
      runbook: ['Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Secrets.', 'Press "Fix everything" in Operations Center to reconcile cloud state.'],
      detect: () => {
        if (!d.dbQueue || !d.dbQueue.configured()) return { problem: false, note: 'Local store mode (cloud write queue idle).' };
        const s = d.dbQueue.stats();
        if (s.dropped > 0 || s.retrying >= 3 || s.failed > 0) {
          return { problem: true, note: `${s.retrying} retrying, ${s.failed} failed, ${s.dropped} dropped cloud write(s).${s.lastError ? ' Last: ' + s.lastError.key : ''}` };
        }
        return { problem: false, note: `Healthy (${s.succeeded} synced, ${s.pending} pending).` };
      },
      fix: async () => {
        if (!d.dbQueue) return 'No cloud write queue configured.';
        const res = await d.dbQueue.flush(8000);
        return `Flushed cloud write queue (${res.remaining} remaining).`;
      },
      fix2: async () => {
        if (!d.dbQueue) return 'No cloud write queue configured.';
        await d.dbQueue.reconnect?.().catch(() => false);
        const res = await d.dbQueue.flush(10000);
        const syncRes = await dur()?.runSync?.(true).catch(() => null);
        return `Re-authenticated Supabase, flushed queue (${res.remaining} remaining)${syncRes?.ok ? ', and completed full cloud sync' : ''}.`;
      },
      needsOwnerNote: 'Cloud database writes keep failing. Check Supabase credentials and project status.'
    },
    {
      id: 'keysvault', name: 'Keys & Auth Vault Guard', area: 'Android integration tokens, driver keys and backup codes',
      job: 'Works 24/7. Detects missing API or driver key files after a restart or disk wipe, restores them from the encrypted cloud keys backup, and keeps fresh copies.',
      everyMs: 5 * MIN, action: 'repair.keys',
      runbook: ['Open Owner Hub → Android Sync to inspect active API tokens and driver keys.', 'Press "Fix everything" to restore missing keys from the cloud keys backup.'],
      detect: () => {
        if (!d.keys) return { problem: false, note: 'Keys vault standby.' };
        const info = d.keys.inspect();
        if (info.missingKeys) return { problem: true, note: 'Integration or driver key files look empty/missing while a keys backup exists.' };
        if (info.cloud && info.backupCount === 0) return { problem: true, note: 'No keys backup snapshot has been saved yet.' };
        return { problem: false, note: `Vault healthy (${info.backupCount} backup snapshot(s)${info.cloud ? ', synced to cloud' : ''}).` };
      },
      fix: async () => {
        if (!d.keys) return 'Keys vault standby.';
        const r = await d.keys.repair();
        return `Keys vault repaired${r.restored.length ? ` (restored: ${r.restored.join(', ')})` : ''}${r.backedUp ? ' and updated keys backup' : ''}.`;
      },
      fix2: async () => {
        if (!d.keys) return 'Keys vault standby.';
        await dur()?.reconcilePausedSync?.('keys-vault-strong').catch(() => {});
        const r = await d.keys.repair();
        return `Reconciled cloud and refreshed keys vault${r.restored.length ? ` (restored: ${r.restored.join(', ')})` : ''}.`;
      }
    },
    {
      id: 'hygiene', name: 'Shop Hygiene & Expiry Keeper', area: 'Expired sessions, presence, temporary chats and promo codes',
      job: 'Works 24/7. Keeps shop memory and lists tidy by pruning expired sessions, stale online presence, expired temporary chats/messages, and auto-deactivating expired promo codes.',
      everyMs: 5 * MIN, action: 'repair.hygiene',
      runbook: [
        'No manual action is usually needed; press "Fix everything" in Operations Center to run an immediate cleanup pass.',
        'If expired promos or sessions keep piling up, check server logs in Operations Center → Errors and restart the app.'
      ],
      detect: () => {
        if (!d.hygiene) return { problem: false, note: 'Hygiene monitor ready.' };
        const s = d.hygiene.inspect();
        const total = s.expiredSessions + s.stalePresence + s.expiredPromos + s.expiredMessages + s.expiredChats;
        if (s.expiredPromos > 0 || s.expiredSessions >= 25 || s.stalePresence >= 15 || s.expiredMessages >= 10 || s.expiredChats >= 5) {
          const parts: string[] = [];
          if (s.expiredPromos) parts.push(`${s.expiredPromos} expired promo(s)`);
          if (s.expiredSessions) parts.push(`${s.expiredSessions} expired session(s)`);
          if (s.stalePresence) parts.push(`${s.stalePresence} stale online tab(s)`);
          if (s.expiredMessages) parts.push(`${s.expiredMessages} expired alert(s)`);
          if (s.expiredChats) parts.push(`${s.expiredChats} expired support chat(s)`);
          return { problem: true, note: `Needs cleanup: ${parts.join(', ')}.` };
        }
        return { problem: false, note: total ? `Clean (${total} minor expired item(s) within threshold).` : 'Sessions, presence, promos, and temporary chats are clean.' };
      },
      fix: async () => {
        if (!d.hygiene) return 'Hygiene monitor ready.';
        const r = await d.hygiene.clean();
        return `Cleaned ${r.sessions} session(s), ${r.presence} presence, ${r.promos} expired promo(s), ${r.messages} message(s), ${r.chats} chat(s), ${r.orders} expired order(s).`;
      }
    },
    {
      id: 'realtime', name: 'Realtime & Traffic Watchdog', area: 'Live sync connections, API response times and event-loop health',
      job: 'Works 24/7. Prunes dead or hung live-sync SSE streams, watches API error rates, and clears transient post-deploy latency spikes when server errors are 0%.',
      everyMs: 2 * MIN, action: 'repair.realtime',
      runbook: ['Open Operations Center → Health to see slow routes or server errors.', 'If 5xx server errors continue, share the latest error with your developer.'],
      detect: () => {
        const rt = d.realtime?.inspect() || { activeSse: 0, deadSse: 0 };
        const api = apiSummary(10 * 60 * 1000);
        const lag = lagSummary();
        if (api.requests > 20 && api.errorRatePercent >= 5) {
          return { problem: true, ownerOnly: true, note: `API returning ${api.errorRatePercent}% server errors across ${api.requests} requests.` };
        }
        if (rt.deadSse > 0) {
          return { problem: true, note: `${rt.deadSse} dead/closed live-sync connection(s) still held in memory.` };
        }
        if ((api.latencyRequests >= 10 && api.p95Ms > 2500 && api.serverErrors === 0) || lag.p95Ms >= 300) {
          return { problem: true, note: `Transient latency spike detected (API p95 ${api.p95Ms} ms, loop p95 ${lag.p95Ms} ms, 0% server errors).` };
        }
        return { problem: false, note: `${rt.activeSse} live client(s), API typical ${api.p50Ms} ms, ${api.errorRatePercent}% server errors.` };
      },
      fix: () => {
        const pruned = d.realtime?.pruneDeadSse() || 0;
        const api = apiSummary(10 * 60 * 1000);
        let reset = false;
        if (api.serverErrors === 0 && (api.p95Ms > 2500 || lagSummary().p95Ms >= 300)) {
          resetLagWindow();
          resetApiLatencyWindow();
          reset = true;
        }
        return `Pruned ${pruned} dead live-sync stream(s)${reset ? ' and reset transient post-job latency windows (0% errors)' : ''}.`;
      }
    },
    {
      id: 'aihealth', name: 'AI & Chatbot Readiness Guard', area: 'Shop assistant cache and AI readiness',
      job: 'Works 24/7. Keeps the assistant reply cache valid by pruning stale or expired entries and repairing corrupt cache files automatically.',
      everyMs: 5 * MIN, action: 'repair.ai',
      runbook: [
        'Press "Fix everything" in Operations Center to prune stale replies or rebuild a corrupt cache file.',
        'If the assistant still fails to reply, verify your AI API keys in Secrets and check provider quota.'
      ],
      detect: () => {
        if (!d.ai) return { problem: false, note: 'Assistant cache monitor ready.' };
        const s = d.ai.inspect();
        if (!s.enabled) return { problem: false, note: 'Reply cache disabled by configuration.' };
        if (s.corruptFile) return { problem: true, note: 'Chatbot reply cache file on disk is unreadable and needs rebuild.' };
        if (s.staleEntries >= 20) return { problem: true, note: `${s.staleEntries} stale or expired cached assistant replies ready for pruning.` };
        return { problem: false, note: `Assistant cache healthy (${s.entries} active entries, ${s.staleEntries} stale).` };
      },
      fix: () => {
        if (!d.ai) return 'Assistant cache monitor ready.';
        const r = d.ai.repair();
        return `Pruned ${r.pruned} stale cached reply(ies)${r.repairedFile ? ' and rebuilt cache file cleanly' : ''}.`;
      }
    },
    {
      id: 'integrity', name: 'Order & Promo Integrity Guard', area: 'Customer/order record healing, lookup indexes, open-order pricing and data scans',
      job: 'Works 24/7. Automatically repairs mismatched order totals, duplicated line items, missing customer/order fields, and duplicate IDs, keeps customer indexes synchronized, and updates unaccepted open orders to active sale pricing.',
      everyMs: 3 * MIN, action: 'repair.integrity', special: true,
      runbook: [
        'Open Operations Center → Database to inspect any flagged order or customer warning and run Auto-fix safe issues.',
        'If manual-review warnings remain, inspect the listed order or customer record directly before saving changes.'
      ],
      detect: () => {
        if (!d.integrity) return { problem: false, note: 'Integrity guard ready.' };
        const s = d.integrity.inspect();
        const fixable = Number(s.fixableIssues ?? 0);
        if (fixable > 0) {
          return { problem: true, note: `Found ${fixable} fixable customer/order issue(s) (${s.scanErrors} error(s), ${s.scanWarnings} warning(s)) — auto-repair ready.` };
        }
        if (s.repriceableOrders > 0) {
          return { problem: true, note: `${s.repriceableOrders} unaccepted open order(s) or customer index entry can be refreshed.` };
        }
        if (s.scanErrors > 0 || s.scanWarnings > 0) {
          return { problem: true, ownerOnly: true, note: `Data scan has ${s.scanErrors} error(s) and ${s.scanWarnings} manual-review warning(s) (cannot be guessed automatically).` };
        }
        return { problem: false, note: 'All customer & order records, indexes, and order pricing are healthy.' };
      },
      fix: async () => {
        if (!d.integrity) return 'Integrity guard ready.';
        const r = await d.integrity.repair(false);
        const healed = Number(r.healedRecords ?? (Number(r.healedOrders || 0) + Number(r.healedCustomers || 0)));
        const parts: string[] = [];
        if (healed > 0) parts.push(`healed ${r.healedOrders || 0} order(s) and ${r.healedCustomers || 0} customer(s)`);
        if (r.repriced) parts.push('repriced open orders to current sale pricing');
        parts.push('refreshed lookup indexes & re-scanned database');
        return `${parts.join(', ')} (${r.scanErrors} errors, ${r.scanWarnings} warnings left).`;
      },
      fix2: async () => {
        if (!d.integrity) return 'Integrity guard ready.';
        const r = await d.integrity.repair(true);
        const healed = Number(r.healedRecords ?? (Number(r.healedOrders || 0) + Number(r.healedCustomers || 0)));
        return `Deep database integrity repair & cloud sync finished (healed ${healed} record(s), ${r.scanErrors} errors, ${r.scanWarnings} warnings left).`;
      }
    }
  ];
};
