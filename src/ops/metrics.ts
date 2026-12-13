// Operations: light health and speed measuring (request times, error rate, memory, event-loop delay, disk use).
import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';

interface Sample { t: number; route: string; ms: number; status: number; warmup?: boolean }
const samples: Sample[] = [];
const MAX_SAMPLES = 3000;

/** Ops, backup, restore/reset, AI, payment gateway, and external SMTP routes intentionally take several seconds and should not skew shop API p95 latency. */
const isHeavyNonShopLatencyRoute = (route: string): boolean =>
  route === '/api/ops'
  || route.startsWith('/api/ops/')
  || route.startsWith('/api/owner/backup')
  || route.startsWith('/api/owner/mail/')
  || route === '/api/owner/nepal-trends'
  || route.startsWith('/api/ai-')
  || route === '/api/visual-search'
  || route === '/api/chat'
  || route.startsWith('/api/chat/health')
  || route === '/api/reset'
  || route.startsWith('/api/reset/')
  || route === '/api/restore'
  || route.startsWith('/api/restore/')
  || route === '/api/sales/reset'
  || route === '/api/pay/start'
  || route === '/api/pay/verify'
  || route.startsWith('/api/pay/return/')
  || route === '/api/auth/send-verification-code'
  || route === '/api/auth/owner-approval/resend'
  || route === '/api/customers/email-code'
  || route === '/api/customers/forgot';

/** /api/orders/ord-123 -> /api/orders/:id, so one route is measured as one route */
export const routeName = (p: string): string =>
  p.split('?')[0].split('/').map((seg) => (
    /^[a-f0-9]{40}\.(jpg|png|webp|gif)$/i.test(seg)
      ? ':name'
      : /^(\d+|[0-9a-f]{8,}|[A-Za-z0-9_-]{20,}|(ord|grp|item|single|NP)-[\w-]+)$/i.test(seg)
      ? ':id'
      : seg
  )).join('/').slice(0, 80) || '/';

// ── Security Monitoring: counts of refused requests. No IP addresses, names or tokens are kept. ──
export type SecurityKind = 'login-failed' | 'blocked-ops' | 'forbidden' | 'rate-limited';
interface SecEvent { t: number; kind: SecurityKind; route: string; status: number }
const secEvents: SecEvent[] = [];
const noteSecurity = (route: string, status: number) => {
  let kind: SecurityKind | null = null;
  if (route.startsWith('/api/auth/login') && (status === 401 || status === 403 || status === 404)) kind = 'login-failed';
  else if (status === 429) kind = 'rate-limited';
  else if (route.startsWith('/api/ops') && (status === 401 || status === 403)) kind = 'blocked-ops';
  else if (status === 403) kind = 'forbidden';
  if (!kind) return;
  secEvents.push({ t: Date.now(), kind, route, status });
  if (secEvents.length > 500) secEvents.splice(0, secEvents.length - 500);
};
export const securitySummary = () => {
  const now = Date.now();
  const within = (ms: number, k?: SecurityKind) => secEvents.filter((e) => e.t >= now - ms && (!k || e.kind === k)).length;
  const kinds: SecurityKind[] = ['login-failed', 'blocked-ops', 'forbidden', 'rate-limited'];
  const alerts: string[] = [];
  if (within(600_000, 'login-failed') >= 15) alerts.push(`${within(600_000, 'login-failed')} failed log-ins in the last 10 minutes (possible password guessing).`);
  if (within(600_000, 'blocked-ops') >= 5) alerts.push(`${within(600_000, 'blocked-ops')} refused attempts on the operations pages in the last 10 minutes.`);
  if (within(600_000, 'rate-limited') >= 30) alerts.push(`${within(600_000, 'rate-limited')} requests were rate-limited in the last 10 minutes.`);
  return {
    last10Min: Object.fromEntries(kinds.map((k) => [k, within(600_000, k)])),
    last24h: Object.fromEntries(kinds.map((k) => [k, within(86_400_000, k)])),
    alerts,
    recent: secEvents.slice(-15).reverse().map((e) => ({ at: new Date(e.t).toISOString(), kind: e.kind, route: e.route, status: e.status }))
  };
};

export const recordRequest = (path_: string, ms: number, status: number, opts?: { warmup?: boolean }) => {
  if (path_.startsWith('/api/sync/stream')) return; // the live connection stays open on purpose
  const r = routeName(path_);
  noteSecurity(r, status);
  // Check uptime at request START (not finish) so slow cold-start / boot-hydration requests that finish after 10s are still excluded,
  // while fast normal requests during startup still get measured cleanly.
  const startUptimeSec = Math.max(0, process.uptime() - ms / 1000);
  const warmup = Boolean(opts?.warmup) || (startUptimeSec < 10 && ms > 500);
  samples.push({ t: Date.now(), route: r, ms, status, warmup });
  if (samples.length > MAX_SAMPLES) samples.splice(0, samples.length - MAX_SAMPLES);
};

/** Exclude pre-settle latency spikes from p95 after a heavy ops run (backup/drill), while keeping request counts & 5xx error rates intact. */
export const resetApiLatencyWindow = () => {
  for (const s of samples) {
    s.warmup = true;
  }
};

const pct = (sorted: number[], p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0);

export const apiSummary = (windowMs = 10 * 60 * 1000) => {
  const from = Date.now() - windowMs;
  const rows = samples.filter((s) => s.t >= from && s.route.startsWith('/api'));
  const latencyRows = rows.filter((r) => !r.warmup && !isHeavyNonShopLatencyRoute(r.route));
  const times = latencyRows.map((r) => r.ms).sort((a, b) => a - b);
  const errors5xx = rows.filter((r) => r.status >= 500).length;
  const errors4xx = rows.filter((r) => r.status >= 400 && r.status < 500).length;
  const byRoute = new Map<string, { n: number; total: number; max: number; errors: number }>();
  for (const r of latencyRows) {
    const x = byRoute.get(r.route) || { n: 0, total: 0, max: 0, errors: 0 };
    x.n++; x.total += r.ms; x.max = Math.max(x.max, r.ms); if (r.status >= 500) x.errors++;
    byRoute.set(r.route, x);
  }
  const slowest = [...byRoute.entries()]
    .map(([route, x]) => ({ route, requests: x.n, avgMs: Math.round(x.total / x.n), maxMs: Math.round(x.max), serverErrors: x.errors }))
    .sort((a, b) => b.avgMs - a.avgMs).slice(0, 8);
  return {
    windowMinutes: Math.round(windowMs / 60000),
    requests: rows.length,
    latencyRequests: latencyRows.length,
    serverErrors: errors5xx,
    clientErrors: errors4xx,
    errorRatePercent: rows.length ? Math.round((errors5xx / rows.length) * 1000) / 10 : 0,
    p50Ms: Math.round(pct(times, 0.5)),
    p95Ms: Math.round(pct(times, 0.95)),
    slowest
  };
};

// ── event loop delay: if this grows, the server is overloaded or stuck ──
let lagMax = 0;
const lagRecent: number[] = [];
let lagTimer: NodeJS.Timeout | null = null;
let lagWarmup: NodeJS.Timeout | null = null;
export const startLagProbe = (warmupMs = 5000) => {
  if (lagTimer || lagWarmup) return;
  const begin = () => {
    lagWarmup = null;
    if (lagTimer) return;
    let last = Date.now();
    lagTimer = setInterval(() => {
      const now = Date.now();
      const lag = Math.max(0, now - last - 1000);
      last = now;
      lagRecent.push(lag); if (lagRecent.length > 60) lagRecent.shift();
      lagMax = Math.max(lagMax, lag);
    }, 1000);
    lagTimer.unref();
  };
  if (warmupMs > 0) {
    lagWarmup = setTimeout(begin, warmupMs);
    lagWarmup.unref();
  } else {
    begin();
  }
};
/** Forget the recent delay samples (used after a heavy job so the re-check measures the server as it is NOW, not our own backup). */
export const resetLagWindow = () => { lagRecent.length = 0; };
export const lagSummary = () => {
  const s = [...lagRecent].sort((a, b) => a - b);
  return { p95Ms: Math.round(pct(s, 0.95)), maxMsLastMinute: Math.round(s[s.length - 1] || 0), maxMsSinceStart: Math.round(lagMax) };
};

export const memorySummary = () => {
  const m = process.memoryUsage();
  const heapLimit = v8.getHeapStatistics().heap_size_limit;
  return {
    rssMB: Math.round(m.rss / 1048576),
    heapUsedMB: Math.round(m.heapUsed / 1048576),
    heapLimitMB: Math.round(heapLimit / 1048576),
    heapPercent: Math.round((m.heapUsed / heapLimit) * 100)
  };
};

// ── how much space the shop data uses (computed at most every 5 minutes) ──
let sizeCache: { at: number; bytes: number; files: number; byFolder: Record<string, number> } | null = null;
export const storageSummary = (dataDir: string) => {
  if (sizeCache && Date.now() - sizeCache.at < 5 * 60 * 1000) return sizeCache;
  let bytes = 0, files = 0;
  const byFolder: Record<string, number> = {};
  const walk = (dir: string, top: string, depth: number) => {
    if (depth > 4) return;
    let names: string[] = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    for (const n of names) {
      const full = path.join(dir, n);
      try {
        const st = fs.statSync(full);
        if (st.isDirectory()) walk(full, top || n, depth + 1);
        else { bytes += st.size; files++; const key = top || '(main files)'; byFolder[key] = (byFolder[key] || 0) + st.size; }
      } catch { /* a file vanished while counting */ }
    }
  };
  walk(dataDir, '', 0);
  sizeCache = { at: Date.now(), bytes, files, byFolder };
  return sizeCache;
};
