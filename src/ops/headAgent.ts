/**
 * Head Agent: one button, "Fix everything".
 *
 * The owner presses it in the Operations Center. It then, step by step with a live percentage:
 *   1. looks at every part of the shop (the Operations Manager's cards),
 *   2. wakes every repair agent and makes each one check and fix NOW,
 *   3. copies everything to the cloud,
 *   4. makes a fresh safety backup,
 *   5. test-restores that backup (a drill; it never touches the live shop),
 *   6. looks at everything again and compares,
 *   7. writes a plain-language report.
 *
 * It can only use the same SAFE actions the repair agents already have. It never deletes shop records, never overwrites
 * the cloud copy, and never runs shell commands. What it cannot fix, it explains (why, and what to do), and it writes a
 * ready-to-send report for Claude with no passwords or secrets in it.
 */
import { fixGuideFor, GENERIC_STEPS } from './fixGuides.ts';

export interface HeadDeps {
  hubStatus: () => { agents: Array<{ id: string; name: string; state: string; note?: string; canFix?: boolean; special?: boolean }> };
  hubRun: (id: string, force: boolean) => Promise<void>;
  /** the Operations Manager's cards: the same list the owner sees */
  center: () => Promise<{ agents: Array<{ name: string; level: 'ok' | 'warn' | 'fail'; summary: string }>; health?: { checks: Array<{ name: string; level: string; detail: string }> } }>;
  sync: () => Promise<{ ok: boolean; wrote?: number; error?: string }>;
  backup: () => Promise<any>;
  drill: () => Promise<{ ok: boolean; note?: string }>;
  securityRecent: () => Array<{ kind: string; route: string; status: number }>;
  recentErrors: () => Array<{ at: string; source: string; message: string }>;
  history?: (action: string, detail: string, by: string) => void;
  /** called once when a run is over (any kind): used for the night mail and for remembering when it last ran */
  onFinished?: (job: HeadJob) => void;
  /** called before the final look: lets the server settle after the heavy steps (backup, copy) so speed is measured fresh */
  settle?: () => Promise<void>;
  now?: () => number;
  /** optional stronger SAFE escalation hooks wired by the server */
  clearSafeMode?: () => Promise<boolean> | boolean;
  reconcileSync?: () => Promise<{ ok: boolean; wrote?: number; error?: string; customersAdded?: number; ordersAdded?: number }>;
  healPhotos?: () => Promise<{ restored: number; stillMissing: number }>;
  retryEmails?: () => Promise<number> | number;
  flushFiles?: () => boolean;
  cleanupTemp?: () => number;
  resetAgentLockouts?: () => number;
  /** Additional autonomous multi-issue escalation hooks for full 24/7 shop recovery */
  flushDbQueue?: () => Promise<{ remaining: number }>;
  restoreKeys?: () => Promise<{ restored: string[]; backedUp: boolean }>;
  repairCatalog?: () => { fixed: number; changes: string[] } | null;
  syncTrash?: () => Promise<{ adopted: number; pushed: number; failed: number }>;
  runHygiene?: () => Promise<any>;
  reclaimMemory?: () => any;
  reclaimDisk?: () => Promise<number> | number;
  repairRealtime?: () => any;
  repairAiCache?: () => any;
  repairIntegrity?: () => any;
  reconnectCloud?: () => Promise<boolean>;
  /** longest time one step may take (ms) */
  stepTimeoutMs?: number;
}

export type StepState = 'wait' | 'run' | 'ok' | 'warn' | 'fail';
export interface HeadStep { name: string; state: StepState; note?: string }
export interface Remaining { name: string; why: string; todo: string[]; owner: boolean }
export interface HeadReport {
  headline: string;
  fixed: string[];
  stillNeeds: Remaining[];
  notes: string[];
  forClaude: string;
}
export interface HeadJob {
  id: string; state: 'running' | 'done' | 'failed'; percent: number; stage: string; by: 'owner' | 'night' | 'catchup' | 'auto';
  steps: HeadStep[]; startedAt: string; finishedAt?: string; report?: HeadReport;
}

const STEP_NAMES = [
  'Looking at every part of the shop',
  'Waking all repair agents (check and fix now)',
  'Copying everything to the cloud',
  'Making a fresh safety backup',
  'Test-restoring that backup',
  'Looking at everything again',
  'Writing the report'
];
/** percent reached when each step is finished */
const END_PCT = [10, 55, 70, 80, 90, 97, 100];

const withTimeout = <T>(p: Promise<T>, ms: number, what: string): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what} took longer than ${Math.round(ms / 1000)} seconds`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
const msg = (e: any) => String(e?.message || e || 'unknown error').replace(/\s+/g, ' ').slice(0, 160);
const clean = (s: string) => String(s || '').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/gi, '<email>').replace(/\b[a-z]{16}\b/g, '<hidden>').slice(0, 220);

/** Plain-language advice for the problems seen most often. Anything not listed gets the generic advice. */
export function adviceFor(name: string, summary: string, ctx: { refused: Array<{ route: string; status: number }>; syncError?: string; lastError?: string }): { why: string; todo: string[]; owner: boolean } {
  const s = summary.toLowerCase();
  if (/security/i.test(name) && /refused/.test(s)) {
    const st = new Set(ctx.refused.map((r) => r.status));
    const only401 = st.size > 0 && [...st].every((x) => x === 401);
    return only401
      ? { why: 'The refused requests were all "not signed in". The usual reason is that the app restarted (or a second server copy answered) and your owner sign-in was forgotten, while this screen kept asking.', todo: ['Sign out and sign in as owner again.', 'This alert is only a counter of past requests: it clears by itself 10 minutes after the last refused one.', 'If it keeps coming back every few minutes, use Copy report below and share it with support.'], owner: false }
      : { why: 'Requests to the operations pages were refused. Most are your own screen asking while the sign-in had expired.', todo: ['Sign in again.', 'It clears by itself 10 minutes after the last refused request.', 'If you did not open this page when it happened, change the owner password and share the report below with support.'], owner: true };
  }
  if (/backup and recovery|cloud/i.test(name) && /paused/.test(s)) {
    return { why: 'Cloud sync was paused because the local catalog or version looked older than the cloud copy. Head Agent attempted safe add-only reconciliation.', todo: ctx.syncError ? [`Reconciliation reported: ${ctx.syncError}`, 'Check SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (or FIREBASE_SERVICE_ACCOUNT) in Secrets or review Operations Center → Restore.'] : ['Open Operations Center → Restore to review local vs cloud items if sync stays paused.'], owner: true };
  }
  if (/backup and recovery|cloud/i.test(name) && /first copy|not finished|not yet/.test(s)) {
    return { why: 'The very first copy of the whole shop (products, photos, customers) to the cloud is still running or it has not completed once.', todo: ctx.syncError ? [`The copy reported: ${ctx.syncError}`, 'Check your Supabase or Firebase settings in your server environment, then press Fix everything again.'] : ['I pressed "copy now". Wait 2 minutes and press Fix everything again.', 'If it is still not finished after 10 minutes, use Copy report below and share it with support.'], owner: !!ctx.syncError };
  }
  if (/performance/i.test(name)) {
    if (/disk write/i.test(s) && /cannot write|different data/.test(s)) return { why: 'The server cannot write to its data folder, so new orders and products may not be saved.', todo: ['This is serious: use Copy report below and share it with your developer now.', 'Check on your host that the data folder is not full or read-only.'], owner: true };
    if (/memory/i.test(s) && /\((9\d|100)%\)|9\d%|100%/.test(s)) return { why: 'The server is using almost all of its memory.', todo: ['Restart the app (redeploy or stop and start it). This frees the memory.', 'If it fills up again within a day, use Copy report below and share it with your developer: something is leaking.'], owner: true };
    return { why: 'This is a measurement, not a broken part: the server answered slowly for a moment (a backup, a restart, or a busy host). Fix everything cannot speed the host up.', todo: ['Wait 2 minutes and press Fix everything again: the speed is measured fresh each time.', 'If it still says Problem after 3 tries, use Copy report below and share it with support (it names the exact reading).'], owner: false };
  }
  if (/api health/i.test(name)) {
    const hasServerErrors = !/\b0%\s*server errors/i.test(s) && /server errors/i.test(s);
    if (hasServerErrors) {
      return { why: `Some shop requests returned server errors (${summary.slice(0, 160)}).`, todo: ['Open "Crashes and errors" below to see which request failed.', 'Press "Fix everything" again after a minute; if server errors continue, use Copy report below and share it with your developer.'], owner: true };
    }
    return { why: `This is a response-time measurement with 0% server errors (${summary.slice(0, 160)}): a few requests paused briefly during a cold start, cloud sync, or busy host.`, todo: ['Wait 2 minutes and press "Fix everything" again: response times are measured fresh over the last 10 minutes.', 'If the same route stays slow after 3 tries, use Copy report below and share it with your developer.'], owner: false };
  }
  if (/reality checker/i.test(name)) return { why: summary.slice(0, 200) || 'A visitor-style test of the shop failed.', todo: ['Wait one minute after a restart and press Fix everything again.', 'If it stays, use Copy report below and share it with your developer: it means a visitor really cannot use that page.'], owner: true };
  if (/crash/i.test(name) && ctx.lastError && /^(Reality Checker|Login Sentinel|Problem Solver|Safe Mode Keeper|Restart Analyst|Photo Repair|Cloud Sync Repair|Backup Repair|Email Repair|Cloud Link Guard|Recycle Bin Guard|Restore Drill|Cache & Temp Cleaner|Data File Repair|Bug & Error Watcher|Memory Keeper|Disk Space Watcher):/.test(ctx.lastError)) {
    return { why: `This is not a crash. A repair agent noted a short problem ("${ctx.lastError}"), usually while the host was restarting the app after a redeploy. The agents re-test by themselves every few minutes.`, todo: ['Nothing to fix: wait a few minutes and press Fix everything again. If that agent now says OK, this is already solved.', 'Only if the same message keeps coming back with no redeploy before it, use Copy report below and share it with support.'], owner: false };
  }
  if (/crash/i.test(name)) return { why: ctx.lastError ? `The app recorded an error. The newest one: "${ctx.lastError}"` : 'The app recorded a real error or crash.', todo: ['Open "Crashes and errors" below and read the newest line.', 'Use Copy report below and share it with your developer so the cause can be fixed in the code.'], owner: true };
  if (/email/i.test(name)) { const g = fixGuideFor(summary + ' ' + (ctx.lastError || '')) || fixGuideFor('gmail login rejected'); return { why: g!.why, todo: g!.todo, owner: true }; }
  { const g = fixGuideFor(summary); if (g) return { ...g, owner: true }; }
  return { why: summary.slice(0, 200) || 'No detail was given.', todo: GENERIC_STEPS, owner: true };
}

export function createHeadAgent(d: HeadDeps) {
  const now = d.now || (() => Date.now());
  const stepMs = d.stepTimeoutMs ?? 90_000;
  const jobs: HeadJob[] = [];
  let seq = 0;
  let running: HeadJob | null = null;

  const bad = (c: { level: string }) => c.level === 'warn' || c.level === 'fail';

  async function run(job: HeadJob) {
    const S = job.steps;
    const begin = (i: number) => { S[i].state = 'run'; job.stage = STEP_NAMES[i]; job.percent = Math.max(job.percent, i === 0 ? 2 : END_PCT[i - 1]); };
    const end = (i: number, state: StepState, note?: string) => { S[i].state = state; if (note) S[i].note = note; job.percent = END_PCT[i]; };
    const notes: string[] = [];
    const directFixes: string[] = [];
    let syncError: string | undefined;
    let before: Array<{ name: string; level: string; summary: string }> = [];
    let after: Array<{ name: string; level: string; summary: string }> = [];
    try {
      // 1. look
      begin(0);
      try { const c = await withTimeout(d.center(), stepMs, 'Looking at the shop'); before = c.agents.filter(bad); end(0, 'ok', before.length ? `${before.length} need a look: ${before.map((a) => a.name).join(', ')}` : 'Everything looks fine'); }
      catch (e) { end(0, 'warn', 'Could not read all cards: ' + msg(e)); }

      // Clear any false safe mode & agent retry lockouts before the team runs so agents never stay locked out
      if (d.clearSafeMode) {
        try {
          if (await withTimeout(Promise.resolve(d.clearSafeMode()), stepMs, 'Safe mode check')) {
            directFixes.push('Safe Mode: ended false safe-mode pause so sync, backups and e-mail can run');
          }
        } catch (e) { notes.push(`Safe mode pre-check: ${msg(e)}`); }
      }
      try { d.resetAgentLockouts?.(); } catch { /* best effort */ }

      // 2. every repair agent, dependency-ordered (infra -> domain -> Problem Solver last), always forced
      begin(1);
      let list: ReturnType<HeadDeps['hubStatus']>['agents'] = [];
      try { list = d.hubStatus().agents; } catch { /* no hub */ }
      const priority = ['safemode', 'files', 'cloudlink', 'dbqueue', 'sync', 'sentinel', 'keysvault', 'photos', 'catalog', 'trash', 'email', 'hygiene', 'memory', 'disk', 'temp', 'realtime', 'aihealth', 'integrity', 'backup', 'drill', 'probe', 'restarts', 'errors'];
      const rankOf = (id: string) => { const idx = priority.indexOf(id); return idx === -1 ? 500 : idx; };
      const workers = list.filter((a) => a.id !== 'solver').sort((a, b) => rankOf(a.id) - rankOf(b.id));
      const solvers = list.filter((a) => a.id === 'solver');
      const ordered = [...workers, ...solvers];
      let n = 0, stuck = 0;
      for (const a of ordered) {
        n++;
        job.stage = `Repair agent ${n} of ${ordered.length}: ${a.name}`;
        try { await withTimeout(d.hubRun(a.id, true), stepMs, a.name); } catch (e) { notes.push(`${a.name}: ${msg(e)}`); }
        job.percent = Math.round(END_PCT[0] + ((END_PCT[1] - END_PCT[0]) * n) / Math.max(1, ordered.length));
      }

      // Escalate ALL still-unresolved agent issues using Head Agent's direct SAFE multi-issue playbook, then re-verify
      let escalated = false;
      const escalatedIds = new Set<string>();
      const escalateOne = async (agentId: string, label: string, fn: () => Promise<any> | any) => {
        try {
          job.stage = `Head Agent escalating: ${label}`;
          await withTimeout(Promise.resolve(fn()), stepMs, label);
          await withTimeout(d.hubRun(agentId, true), stepMs, label);
          escalated = true;
          escalatedIds.add(agentId);
          directFixes.push(`Escalated ${label}`);
        } catch (e) { notes.push(`Escalation (${label}): ${msg(e)}`); }
      };
      try {
        const unresolved = d.hubStatus().agents
          .filter((a) => a.id !== 'solver' && (a.state === 'needs-owner' || a.state === 'problem'))
          .sort((a, b) => rankOf(a.id) - rankOf(b.id));
        for (const u of unresolved) {
          if (u.id === 'safemode' && d.clearSafeMode) await escalateOne('safemode', 'Safe mode clear', d.clearSafeMode);
          else if (u.id === 'files' && d.flushFiles) await escalateOne('files', 'Data file rewrite', d.flushFiles);
          else if (u.id === 'cloudlink' && d.reconnectCloud) await escalateOne('cloudlink', 'Cloud safety-net reconnect', d.reconnectCloud);
          else if (u.id === 'dbqueue' && d.flushDbQueue) await escalateOne('dbqueue', 'Cloud write queue flush', d.flushDbQueue);
          else if (u.id === 'sync' && d.reconcileSync) await escalateOne('sync', 'Cloud sync reconciliation', d.reconcileSync);
          else if (u.id === 'sentinel' && d.reconcileSync && /paused/i.test(u.note || '')) await escalateOne('sentinel', 'Sentinel cloud reconcile', d.reconcileSync);
          else if (u.id === 'keysvault' && d.restoreKeys) await escalateOne('keysvault', 'Keys vault restore & backup', d.restoreKeys);
          else if ((u.id === 'photos' || u.id === 'probe') && d.healPhotos) await escalateOne(u.id, 'Cloud photo heal', d.healPhotos);
          else if (u.id === 'catalog' && d.repairCatalog) await escalateOne('catalog', 'Catalog photo repair', d.repairCatalog);
          else if (u.id === 'trash' && d.syncTrash) await escalateOne('trash', 'Recycle bin cloud sync', d.syncTrash);
          else if (u.id === 'email' && d.retryEmails) await escalateOne('email', 'Email queue retry', d.retryEmails);
          else if (u.id === 'hygiene' && d.runHygiene) await escalateOne('hygiene', 'Shop hygiene cleanup', d.runHygiene);
          else if (u.id === 'memory' && d.reclaimMemory) await escalateOne('memory', 'Memory cache reclaim', d.reclaimMemory);
          else if (u.id === 'disk' && d.reclaimDisk) await escalateOne('disk', 'Disk & backup retention cleanup', d.reclaimDisk);
          else if (u.id === 'temp' && d.cleanupTemp) await escalateOne('temp', 'Temp file cleanup', d.cleanupTemp);
          else if (u.id === 'realtime' && d.repairRealtime) await escalateOne('realtime', 'Realtime stream & latency cleanup', d.repairRealtime);
          else if (u.id === 'aihealth' && d.repairAiCache) await escalateOne('aihealth', 'AI cache prune & repair', d.repairAiCache);
          else if (u.id === 'integrity' && d.repairIntegrity) await escalateOne('integrity', 'Integrity scan & index refresh', d.repairIntegrity);
        }
        // Convergence pass: if core infra (safemode/files/sync/dbqueue) recovered, re-check dependent agents that were still failing
        if (escalated && (escalatedIds.has('safemode') || escalatedIds.has('files') || escalatedIds.has('sync') || escalatedIds.has('dbqueue'))) {
          const stillBad = d.hubStatus().agents.filter((a) => a.id !== 'solver' && !escalatedIds.has(a.id) && (a.state === 'needs-owner' || a.state === 'problem'));
          for (const sb of stillBad) {
            try { await withTimeout(d.hubRun(sb.id, true), stepMs, sb.name); } catch { /* ignore */ }
          }
        }
        if (escalated && solvers.length > 0) {
          try { await withTimeout(d.hubRun('solver', true), stepMs, solvers[0].name); } catch { /* ignore */ }
        }
      } catch { /* ignore */ }

      try { stuck = d.hubStatus().agents.filter((a) => a.state === 'needs-owner' || a.state === 'problem').length; } catch { /* ignore */ }
      end(1, stuck ? 'warn' : 'ok', stuck ? `${ordered.length} agents checked, ${stuck} still report a problem` : `${ordered.length} agents checked, all report fine`);

      // 3. cloud copy (with automatic safe reconciliation if paused)
      begin(2);
      try {
        let r = await withTimeout(d.sync(), stepMs, 'The cloud copy');
        if (!r?.ok && /paused/i.test(r?.error || '') && d.reconcileSync) {
          job.stage = 'Reconciling paused cloud copy safely…';
          const rec = await withTimeout(d.reconcileSync(), stepMs, 'Cloud sync reconciliation');
          if (rec?.ok) {
            directFixes.push('Cloud sync: reconciled paused state additively and synced cleanly');
            r = await withTimeout(d.sync(), stepMs, 'The cloud copy');
            if (list.some((a) => a.id === 'sync')) { try { await withTimeout(d.hubRun('sync', true), stepMs, 'Cloud Sync Repair'); } catch { /* ignore */ } }
          } else if (rec?.error) {
            r = rec;
          }
        }
        if (r?.ok) end(2, 'ok', `Cloud copy is up to date (${r.wrote ?? 0} item(s) written)`);
        else { syncError = r?.error || 'The cloud copy did not finish.'; end(2, 'warn', syncError); }
      } catch (e) { syncError = msg(e); end(2, 'warn', syncError); }

      // 4. backup
      begin(3);
      try { await withTimeout(d.backup(), stepMs, 'The backup'); end(3, 'ok', 'A fresh backup was made'); }
      catch (e) { end(3, 'warn', msg(e)); }

      // 5. drill
      begin(4);
      try { const r = await withTimeout(d.drill(), stepMs, 'The restore test'); end(4, r?.ok ? 'ok' : 'warn', r?.note ? r.note.slice(0, 200) : r?.ok ? 'The backup unpacks and passes all checks' : 'The restore test did not pass'); }
      catch (e) { end(4, 'warn', msg(e)); }

      // Refresh any agent whose area was repaired during Steps 3-5 (backup, drill, sync, solver)
      try {
        const refreshIds = d.hubStatus().agents.filter((a) => (a.state === 'needs-owner' || a.state === 'problem') && (a.id === 'backup' || a.id === 'drill' || a.id === 'sync' || a.id === 'solver')).map((a) => a.id);
        for (const rid of refreshIds) {
          try { await withTimeout(d.hubRun(rid, true), stepMs, rid); } catch { /* ignore */ }
        }
      } catch { /* ignore */ }

      // 6. look again (agents get a moment to settle)
      begin(5);
      await new Promise((r) => setTimeout(r, 400));
      try { await withTimeout(d.settle?.() ?? Promise.resolve(), stepMs, 'Settling'); } catch { /* best effort */ }
      try { const c = await withTimeout(d.center(), stepMs, 'Looking again'); after = c.agents.filter(bad); end(5, 'ok', after.length ? `${after.length} still need a look` : 'Everything is fine'); }
      catch (e) { end(5, 'warn', 'Could not re-check: ' + msg(e)); }

      // 7. report
      begin(6);
      const refused = d.securityRecent().filter((e) => e.kind === 'blocked-ops' || e.kind === 'forbidden');
      const afterNames = new Set(after.map((a) => a.name));
      const fixed = [...new Set([
        ...before.filter((b) => !afterNames.has(b.name)).map((b) => `${b.name}: was "${clean(b.summary)}"`),
        ...directFixes
      ])];
      const stillNeeds: Remaining[] = after.map((a) => ({ name: a.name, ...adviceFor(a.name, a.summary, { refused, syncError, lastError: (() => { try { const e = d.recentErrors()[0]; return e ? clean(e.message).slice(0, 140) : undefined; } catch { return undefined; } })() }) }));
      const repairNeeds = (() => { try { return d.hubStatus().agents.filter((a) => a.state === 'needs-owner'); } catch { return []; } })();
      for (const r of repairNeeds) {
        if (stillNeeds.some((s) => s.name === r.name)) continue;
        const g = fixGuideFor(r.note || '');
        const entry: Remaining = g ? { name: r.name, why: g.why, todo: g.todo, owner: true } : { name: r.name, why: clean(r.note || ''), todo: GENERIC_STEPS, owner: true };
        // the same problem reported by two agents (for example the Gmail login) is explained once
        const dup = stillNeeds.find((s) => s.todo[0] === entry.todo[0] && entry.todo[0] !== GENERIC_STEPS[0]);
        if (dup) { dup.name = `${dup.name} + ${r.name}`; continue; }
        stillNeeds.push(entry);
      }
      const headline = !stillNeeds.length
        ? (fixed.length ? `Fixed ${fixed.length} thing(s). Everything is fine now.` : 'Everything is fine. Nothing needed fixing.')
        : `${fixed.length ? `Fixed ${fixed.length}. ` : ''}${stillNeeds.length} thing(s) still need you. The steps to fix each one are below.`;
      const forClaude = [
        'HEAD AGENT REPORT (no passwords or secrets inside)',
        `Time: ${new Date(now()).toISOString()}`,
        `Result: ${headline}`,
        ...(stillNeeds.length ? ['', 'Still not fixed:', ...stillNeeds.map((s) => `- ${s.name}: ${clean(s.why)}`), '', 'Steps already shown to the owner:', ...stillNeeds.flatMap((s) => s.todo.slice(0, 3).map((t) => `  * ${s.name}: ${clean(t)}`))] : []),
        '', 'Steps:', ...S.map((s) => `- [${s.state}] ${s.name}${s.note ? ': ' + clean(s.note) : ''}`),
        '', 'Repair agents:', ...(() => { try { return d.hubStatus().agents.map((a) => `- ${a.name}: ${a.state}${a.note ? ' (' + clean(a.note) + ')' : ''}`); } catch { return []; } })(),
        '', 'Recent errors:', ...(d.recentErrors().slice(0, 6).map((e) => `- ${e.at} ${e.source}: ${clean(e.message)}`) || []),
        '', 'Recent refused requests:', ...(refused.slice(0, 8).map((r) => `- ${r.route} -> ${r.status}`)),
        ...(notes.length ? ['', 'Extra notes:', ...notes.slice(0, 8).map((n) => '- ' + clean(n))] : [])
      ].join('\n');
      job.report = { headline, fixed, stillNeeds, notes: notes.map(clean), forClaude };
      end(6, 'ok');
      job.state = 'done'; job.stage = 'Finished'; job.percent = 100;
      try { d.history?.('head.run', clean(headline), job.by); } catch { /* best effort */ }
    } catch (e) {
      job.state = 'failed'; job.stage = 'The Head Agent hit an unexpected problem: ' + msg(e);
      job.report = { headline: 'The Head Agent itself failed.', fixed: [], stillNeeds: [], notes: [msg(e)], forClaude: 'HEAD AGENT FAILED: ' + clean(msg(e)) };
    } finally {
      job.finishedAt = new Date(now()).toISOString(); running = null;
      try { d.onFinished?.(job); } catch { /* best effort */ }
    }
  }

  return {
    start(by: HeadJob['by'] = 'owner'): { ok: true; id: string; already: boolean } {
      if (running) return { ok: true, id: running.id, already: true };
      const job: HeadJob = { id: `h${now().toString(36)}${++seq}`, state: 'running', percent: 1, stage: 'Starting…', by, steps: STEP_NAMES.map((name) => ({ name, state: 'wait' as StepState })), startedAt: new Date(now()).toISOString() };
      jobs.unshift(job); if (jobs.length > 5) jobs.pop();
      running = job;
      void run(job);
      return { ok: true, id: job.id, already: false };
    },
    get: (id: string): HeadJob | null => jobs.find((j) => j.id === id) || null,
    latest: (): HeadJob | null => jobs[0] || null
  };
}
