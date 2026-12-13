/**
 * Nightly Head Agent. If the owner does not press "Fix everything", the shop does it by itself once a night
 * (default 02:00 to 05:00 shop time). It also catches up: if the app was asleep all night (or restarted) and the last
 * full run is older than 30 hours, it runs a few minutes after the app wakes up.
 * The time of the last run is kept in the cloud copy, so a restart that wipes the server disk does not repeat the run.
 */
export const localHour = (ms: number, tz: string): number => {
  try {
    const h = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date(ms));
    return Number(h) % 24;
  } catch { return new Date(ms).getUTCHours(); }
};

export interface DueInput { nowMs: number; lastRunMs: number | null; tz: string; startHour?: number; endHour?: number; uptimeMs: number }

/** 'night' = inside the night window and nothing ran for 20 h; 'catchup' = last run is older than 30 h (or never) and the app has been up for 3 min. */
export function dueNow(o: DueInput): 'night' | 'catchup' | null {
  const start = o.startHour ?? 2, end = o.endHour ?? 5;
  const age = o.lastRunMs === null ? Infinity : o.nowMs - o.lastRunMs;
  if (age < 20 * 3600_000) return null;
  const h = localHour(o.nowMs, o.tz);
  if (h >= start && h < end) return 'night';
  if (age > 30 * 3600_000 && o.uptimeMs > 3 * 60_000) return 'catchup';
  return null;
}

export interface NightlyOpts {
  tz: string; startHour?: number; endHour?: number;
  now?: () => number; uptimeMs: () => number;
  readLast: () => Promise<number | null>;
  writeLast: (ms: number) => Promise<void>;
  run: (why: 'night' | 'catchup') => void | Promise<unknown>;
  everyMs?: number;
  log?: (m: string) => void;
}

export function createNightly(o: NightlyOpts) {
  const now = o.now || (() => Date.now());
  let timer: NodeJS.Timeout | null = null;
  let busy = false;
  let lastSeen: number | null = null;
  const tick = async (): Promise<'night' | 'catchup' | null> => {
    if (busy) return null;
    busy = true;
    try {
      let last: number | null = null;
      try { last = await o.readLast(); } catch { last = null; }
      if (last === null) last = lastSeen;             // the cloud could not be read: use what this process knows
      else lastSeen = Math.max(lastSeen ?? 0, last);
      const due = dueNow({ nowMs: now(), lastRunMs: last, tz: o.tz, startHour: o.startHour, endHour: o.endHour, uptimeMs: o.uptimeMs() });
      if (!due) return null;
      lastSeen = now();
      try { await o.writeLast(lastSeen); } catch { /* the run still happens; the in-memory mark prevents repeats */ }
      o.log?.(`[head-agent] ${due === 'night' ? 'nightly' : 'catch-up'} run started`);
      void o.run(due);
      return due;
    } finally { busy = false; }
  };
  return {
    tick,
    mark: (ms: number) => { lastSeen = Math.max(lastSeen ?? 0, ms); },
    start() { if (timer) return; timer = setInterval(() => { void tick(); }, o.everyMs ?? 10 * 60_000); timer.unref(); },
    stop() { if (timer) clearInterval(timer); timer = null; }
  };
}

export interface WatchdogAgentState {
  id: string;
  name: string;
  state: string;
  canFix?: boolean;
  consecutiveFails?: number;
}

export interface AutonomousWatchdogOpts {
  now?: () => number;
  uptimeMs: () => number;
  getAgents: () => WatchdogAgentState[];
  isHeadRunning: () => boolean;
  triggerHead: (reason: string) => void | Promise<unknown>;
  everyMs?: number;
  cooldownMs?: number;
  minUptimeMs?: number;
  maxPerDay?: number;
  log?: (m: string) => void;
}

const CRITICAL_AGENT_IDS = new Set(['safemode', 'files', 'dbqueue', 'sync', 'sentinel', 'keysvault', 'probe']);

/**
 * 24/7 Autonomous Head Agent Watchdog.
 * Continuously inspects the repair fleet and automatically launches a full Head Agent self-healing run
 * whenever an agent escalates to needs-owner, multiple agents hit problems together, or a critical
 * 24/7 subsystem stays degraded — guarded by cooldown and daily caps to prevent runaway loops.
 */
export function createAutonomousWatchdog(o: AutonomousWatchdogOpts) {
  const now = o.now || (() => Date.now());
  const cooldownMs = o.cooldownMs ?? 15 * 60_000;
  const minUptimeMs = o.minUptimeMs ?? 90_000;
  const maxPerDay = o.maxPerDay ?? 12;
  let timer: NodeJS.Timeout | null = null;
  let enabled = true;
  let lastTriggerAt: number | null = null;
  let lastReason: string | null = null;
  let totalTriggers = 0;
  const recentTriggers: number[] = [];

  const pruneDay = (t: number) => {
    const cutoff = t - 86_400_000;
    while (recentTriggers.length && recentTriggers[0] < cutoff) recentTriggers.shift();
  };

  const evaluate = (hintReason?: string): string | null => {
    if (!enabled) return null;
    const t = now();
    if (o.uptimeMs() < minUptimeMs) return null;
    if (o.isHeadRunning()) return null;
    if (lastTriggerAt !== null && t - lastTriggerAt < cooldownMs) return null;
    pruneDay(t);
    if (recentTriggers.length >= maxPerDay) return null;

    if (hintReason) return hintReason;

    const agents = o.getAgents() || [];
    const needOwner = agents.filter((a) => a.id !== 'solver' && a.state === 'needs-owner');
    if (needOwner.length > 0) {
      return `${needOwner.length} agent(s) escalated (${needOwner.slice(0, 3).map((a) => a.name).join(', ')})`;
    }
    const problems = agents.filter((a) => a.id !== 'solver' && a.state === 'problem');
    if (problems.length >= 2) {
      return `${problems.length} agents reporting simultaneous issues (${problems.slice(0, 3).map((a) => a.name).join(', ')})`;
    }
    const critical = problems.find((a) => CRITICAL_AGENT_IDS.has(a.id) && (a.consecutiveFails ?? 0) >= 1);
    if (critical) {
      return `Critical 24/7 agent needs coordinated recovery (${critical.name})`;
    }
    return null;
  };

  const fire = (reason: string): boolean => {
    const t = now();
    lastTriggerAt = t;
    lastReason = reason;
    totalTriggers++;
    recentTriggers.push(t);
    pruneDay(t);
    o.log?.(`[head-agent] 24/7 autonomous watchdog triggered: ${reason}`);
    try { void o.triggerHead(reason); } catch { /* never throw */ }
    return true;
  };

  const tick = (): boolean => {
    const reason = evaluate();
    if (!reason) return false;
    return fire(reason);
  };

  const notify = (reason: string): boolean => {
    const checked = evaluate(reason);
    if (!checked) return false;
    return fire(checked);
  };

  const status = () => {
    const t = now();
    pruneDay(t);
    const nextAllowedAt = lastTriggerAt !== null && t - lastTriggerAt < cooldownMs
      ? new Date(lastTriggerAt + cooldownMs).toISOString()
      : null;
    return {
      enabled,
      active: Boolean(timer),
      totalTriggers,
      triggersLast24h: recentTriggers.length,
      maxPerDay,
      cooldownMinutes: Math.round(cooldownMs / 60_000),
      lastTriggerAt: lastTriggerAt ? new Date(lastTriggerAt).toISOString() : null,
      lastReason,
      nextAllowedAt
    };
  };

  return {
    tick,
    notify,
    status,
    setEnabled(v: boolean) { enabled = Boolean(v); },
    start() {
      if (timer) return;
      timer = setInterval(() => { tick(); }, o.everyMs ?? 2 * 60_000);
      timer.unref();
    },
    stop() { if (timer) clearInterval(timer); timer = null; }
  };
}

