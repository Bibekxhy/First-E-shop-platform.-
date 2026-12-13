// Repair agents: a small team of built-in agents. Each one has ONE job: it checks something on a timer, and when it finds
// a problem it fixes it by itself using only SAFE actions (see permissions.ts). When a fix is not safe to do alone, or keeps
// failing, it stops and asks the owner ("needs you"), and says exactly what it would do.
// Everything an agent does goes to a live feed (shown in the Operations Center) and, for real changes, to the recovery history.
// None of these agents can delete shop records, change prices/orders, or run any shell command.
import { mayRunAutomatically, ACTIONS } from './permissions';
import { recordError, resolveErrors } from './errorLog';

export type RepairState = 'ok' | 'fixing' | 'problem' | 'needs-owner' | 'paused' | 'starting';

export interface Finding { problem: boolean; note: string; ownerOnly?: boolean } // ownerOnly: a diagnosis for the owner, no automatic fix is tried

export interface RepairAgentDef {
  id: string;
  name: string;
  area: string;                      // what it looks after, in plain words
  job: string;                       // one sentence
  everyMs: number;                   // how often it checks
  action: string;                    // the permission key of its fix (must exist in permissions.ts)
  detect: () => Promise<Finding> | Finding;
  fix?: () => Promise<string> | string; // returns what it did
  fix2?: () => Promise<string> | string; // a stronger second attempt, used after the first fix did not work
  fix3?: () => Promise<string> | string; // an even deeper third-tier safe recovery attempt before escalating to owner
  runbook?: string[];                // plain steps for the owner when the agent cannot fix it alone
  pausesInSafeMode?: boolean;        // background jobs (cloud sync, backups, e-mail) wait while the server is in safe mode; every other agent keeps working
  needsOwnerNote?: string;           // what the owner is asked to do when no safe fix exists
  special?: boolean;                 // 24/7 high-priority autonomous guard
}

export interface LiveEvent { seq: number; t: string; agent: string; kind: 'info' | 'check' | 'problem' | 'fixed' | 'failed' | 'owner'; text: string }

interface Runtime {
  state: RepairState; note: string; lastCheckAt: number; lastProblemAt: number; lastFixAt: number; lastFixText: string;
  checks: number; fixes: number; failures: number; consecutiveFails: number; running: boolean; nextAt: number; lastFixTry: number;
}

const MIN_FIX_GAP_MS = 60_000;   // never fix the same thing more than once a minute
const MAX_FAILS = 3;             // after 3 failed fixes in a row the agent stops and asks the owner

export const createRepairHub = (opts: {
  agents: RepairAgentDef[];
  jobsOk: () => boolean;
  history?: (action: string, detail: string, by: string) => void;
  now?: () => number;
  /** Optional hook notified whenever an agent escalates to needs-owner (e.g., to wake the 24/7 autonomous Head Agent watchdog). */
  onNeedsOwner?: (info: { id: string; name: string; note: string; ownerOnly: boolean }) => void;
}) => {
  const now = opts.now || Date.now;
  const rt = new Map<string, Runtime>();
  const defs = new Map<string, RepairAgentDef>();
  const feed: LiveEvent[] = [];
  let seq = 0;
  for (const a of opts.agents) {
    if (!ACTIONS[a.action]) throw new Error(`repair agent "${a.id}" uses an action that is not in permissions.ts: ${a.action}`);
    defs.set(a.id, a);
    rt.set(a.id, { state: 'starting', note: 'Starting…', lastCheckAt: 0, lastProblemAt: 0, lastFixAt: 0, lastFixText: '', checks: 0, fixes: 0, failures: 0, consecutiveFails: 0, running: false, nextAt: now() + 5_000 + defs.size * 700, lastFixTry: 0 });
  }

  const emit = (agent: string, kind: LiveEvent['kind'], text: string) => {
    feed.push({ seq: ++seq, t: new Date(now()).toISOString(), agent, kind, text: String(text).slice(0, 300) });
    if (feed.length > 300) feed.splice(0, feed.length - 300);
  };

  /** One check (and, if needed, one repair) of one agent. Never throws. */
  // Incident log: every problem an agent meets is written up (what, when, what was tried, how it ended).
  interface Incident { id: string; agent: string; area: string; startedAt: string; endedAt?: string; durationSec?: number; problem: string; steps: string[]; escalated: boolean; outcome?: string }
  const open = new Map<string, Incident>(); const closed: Incident[] = []; let incSeq = 0;
  const openInc = (a: RepairAgentDef, problem: string) => { if (!open.has(a.id)) open.set(a.id, { id: `I${Date.now().toString(36)}${++incSeq}`, agent: a.name, area: a.area, startedAt: new Date(now()).toISOString(), problem, steps: [], escalated: false }); };
  const stepInc = (a: RepairAgentDef, text: string) => { const i = open.get(a.id); if (i && i.steps.length < 12) i.steps.push(`${new Date(now()).toLocaleTimeString('en-GB')} ${text}`); };
  const closeInc = (a: RepairAgentDef, fixedByAgent: boolean) => {
    const i = open.get(a.id); if (!i) return; open.delete(a.id);
    i.endedAt = new Date(now()).toISOString(); i.durationSec = Math.max(0, Math.round((now() - Date.parse(i.startedAt)) / 1000));
    i.outcome = fixedByAgent ? 'Fixed automatically' : i.escalated ? 'Resolved after it was reported to the owner' : 'Cleared by itself';
    closed.unshift(i); if (closed.length > 60) closed.pop();
    try { opts.history?.('incident', `${i.agent}: ${i.problem} -> ${i.outcome} in ${i.durationSec}s${i.steps.length ? ' | ' + i.steps.join(' ; ') : ''}`.slice(0, 600), a.name); } catch { /* best effort */ }
  };

  const run = async (id: string, force = false): Promise<void> => {
    const a = defs.get(id); const r = rt.get(id);
    if (!a || !r || r.running) return;
    r.running = true;
    try {
      if (!opts.jobsOk() && !force && a.pausesInSafeMode) { if (r.state !== 'paused') emit(a.name, 'info', 'Paused: the shop is in safe mode.'); r.state = 'paused'; r.note = 'Paused (safe mode)'; return; }
      let f: Finding;
      try { f = await a.detect(); } catch (e: any) { f = { problem: true, note: 'The check itself failed: ' + String(e?.message || e).slice(0, 120) }; }
      r.checks++; r.lastCheckAt = now();
      const was = r.state;
      if (!f.problem) {
        r.state = 'ok'; r.note = f.note; r.consecutiveFails = 0;
        closeInc(a, false);
        if (was === 'problem' || was === 'needs-owner' || was === 'fixing') { try { resolveErrors('repair-agent', a.name + ':'); } catch { /* best effort */ } } // its own error note is solved: stop showing it
        emit(a.name, 'check', (was === 'problem' || was === 'needs-owner' || was === 'fixing' ? 'Back to normal. ' : 'Checked: ') + f.note);
        return;
      }
      r.lastProblemAt = now(); r.note = f.note; openInc(a, f.note);
      if (was !== 'problem' && was !== 'needs-owner' && was !== 'fixing') emit(a.name, 'problem', f.note);
      if (force && r.consecutiveFails >= MAX_FAILS) r.consecutiveFails = Math.max(1, MAX_FAILS - 1); // Head Agent / forced retry bypasses lockout and triggers stronger fix2
      if (r.consecutiveFails >= MAX_FAILS && now() - r.lastFixTry > 10 * 60_000) r.consecutiveFails = MAX_FAILS - 1; // never give up for good: one more try every 10 minutes
      const canFix = !f.ownerOnly && !!a.fix && mayRunAutomatically(a.action) && r.consecutiveFails < MAX_FAILS;
      if (!canFix) {
        const msg = f.ownerOnly ? f.note : a.fix && r.consecutiveFails >= MAX_FAILS ? `I tried ${MAX_FAILS} times and could not fix it. ${f.note}` : (a.needsOwnerNote || f.note);
        const changedEscalation = r.state !== 'needs-owner' || r.note !== msg;
        if (changedEscalation) {
          emit(a.name, 'owner', msg);
          const oi = open.get(a.id);
          if (oi) { oi.escalated = true; stepInc(a, 'Reported to the owner: ' + msg.slice(0, 140)); }
          if (a.fix && a.id !== 'solver') { try { recordError('job', new Error(`${a.name}: ${msg}`), 'repair-agent'); } catch { /* best effort */ } }
        }
        r.state = 'needs-owner'; r.note = msg;
        if (changedEscalation) {
          try { opts.onNeedsOwner?.({ id: a.id, name: a.name, note: msg, ownerOnly: Boolean(f.ownerOnly) }); } catch { /* best effort */ }
        }
        return;
      }
      if (now() - r.lastFixTry < MIN_FIX_GAP_MS && !force) { r.state = 'problem'; return; }
      const useFix3 = r.consecutiveFails >= 2 && Boolean(a.fix3);
      const useFix2 = !useFix3 && r.consecutiveFails >= 1 && Boolean(a.fix2);
      const tierLabel = useFix3 ? 'Trying deep recovery (tier 3): ' : useFix2 ? 'Trying a stronger fix: ' : 'Fixing: ';
      const stepLabel = useFix3 ? 'Deep recovery (tier 3) started' : useFix2 ? 'Stronger fix started' : 'Fix started';
      r.state = 'fixing'; r.lastFixTry = now(); emit(a.name, 'info', tierLabel + f.note); stepInc(a, stepLabel);
      let did = '';
      try {
        did = await (useFix3 ? a.fix3!() : useFix2 ? a.fix2!() : a.fix!());
      } catch (e: any) { did = ''; r.failures++; r.consecutiveFails++; r.state = 'problem'; stepInc(a, 'The fix itself failed'); emit(a.name, 'failed', `The fix failed: ${String(e?.message || e).slice(0, 160)}`); return; }
      // verify: did it really get better?
      let after: Finding;
      try { after = await a.detect(); } catch { after = { problem: true, note: 'could not re-check' }; }
      r.checks++; r.lastCheckAt = now();
      if (!after.problem) {
        r.state = 'ok'; r.note = after.note; r.fixes++; r.consecutiveFails = 0; r.lastFixAt = now(); r.lastFixText = did || 'fixed';
        try { resolveErrors('repair-agent', a.name + ':'); } catch { /* best effort */ }
        emit(a.name, 'fixed', did || 'Fixed.'); stepInc(a, 'Fixed: ' + (did || 'ok')); closeInc(a, true);
        try { opts.history?.('repair.' + a.id, did || 'fixed', a.name); } catch { /* best effort */ }
      } else {
        r.failures++; r.consecutiveFails++; r.state = 'problem'; r.note = after.note;
        emit(a.name, 'failed', `Tried: ${did || 'a fix'}, but the problem is still there: ${after.note}`); stepInc(a, `Tried ${did || 'a fix'}; still there`);
      }
    } finally { r.running = false; r.nextAt = now() + (r.state === 'ok' || r.state === 'paused' ? a.everyMs : Math.min(a.everyMs, 30_000)); }
  };

  let timer: NodeJS.Timeout | null = null;
  const tick = () => { for (const a of defs.values()) { const r = rt.get(a.id)!; if (!r.running && now() >= r.nextAt) void run(a.id); } };
  const start = () => { if (timer) return; timer = setInterval(tick, 5_000); timer.unref(); emit('System', 'info', `${defs.size} repair agents are on duty.`); };
  const stop = () => { if (timer) clearInterval(timer); timer = null; };

  const resetLockouts = () => {
    let cleared = 0;
    for (const r of rt.values()) {
      if (r.consecutiveFails >= MAX_FAILS) { r.consecutiveFails = Math.max(1, MAX_FAILS - 1); cleared++; }
    }
    return cleared;
  };

  const status = () => ({
    agents: [...defs.values()].map((a) => { const r = rt.get(a.id)!; return {
      id: a.id, name: a.name, area: a.area, job: a.job, special: !!a.special, canFix: !!a.fix, everyMinutes: Math.max(0.1, Math.round((a.everyMs / 60000) * 10) / 10),
      runbook: a.runbook || [], state: r.state, working: r.running, nextCheckAt: new Date(r.nextAt).toISOString(), note: r.note, checks: r.checks, fixes: r.fixes, failures: r.failures, consecutiveFails: r.consecutiveFails,
      lastCheckAt: r.lastCheckAt ? new Date(r.lastCheckAt).toISOString() : null, lastFixAt: r.lastFixAt ? new Date(r.lastFixAt).toISOString() : null, lastFix: r.lastFixText || null
    }; }),
    totals: { fixes: [...rt.values()].reduce((n, r) => n + r.fixes, 0), needOwner: [...rt.values()].filter((r) => r.state === 'needs-owner').length, problems: [...rt.values()].filter((r) => r.state === 'problem' || r.state === 'fixing').length }
  });
  const events = (since = 0, limit = 80) => ({ now: new Date(now()).toISOString(), lastSeq: seq, events: feed.filter((e) => e.seq > since).slice(-limit) });

  const runMany = async (ids: string[], force = false): Promise<string[]> => {
    const ran: string[] = [];
    for (const id of ids) {
      if (!defs.has(id)) continue;
      await run(id, force);
      ran.push(id);
    }
    return ran;
  };

  const autoHealAll = async (force = true): Promise<string[]> => {
    const workers = [...defs.keys()].filter((id) => id !== 'solver');
    const order = defs.has('solver') ? [...workers, 'solver'] : workers;
    return runMany(order, force);
  };

  const incidents = () => ({ open: [...open.values()], recent: closed.slice(0, 30) });
  return { start, stop, run, runMany, autoHealAll, tick, status, events, emit, incidents, resetLockouts };
};
export type RepairHub = ReturnType<typeof createRepairHub>;
