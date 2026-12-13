// Operations: wires the monitoring into the shop server. Nothing here changes how the shop behaves.
import type express from 'express';
import { initErrorLog, recordError, recentErrors, errorsInLast, scrub } from './errorLog';
import { recordRequest, apiSummary, startLagProbe, memorySummary, lagSummary, storageSummary } from './metrics';
import { initSentry, sentryCapture, sentryStatus, sentryFlush } from './sentry';
import { deepHealth, shallowHealth, type HealthDeps } from './health';
import type { BootGuard } from './bootGuard';

export interface OpsDeps extends HealthDeps {
  requireOwner: express.RequestHandler;
  flushData: () => boolean;
  bootGuard?: BootGuard;
}

const CRASH_LIMIT = 5;                 // this many unexpected crashes ...
const CRASH_WINDOW_MS = 10 * 60 * 1000; // ... within 10 minutes = leave the process for the host to restart it cleanly
const crashTimes: number[] = [];

/** Called first: measures every request. */
export const opsRequestTimer: express.RequestHandler = (req, res, next) => {
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    recordRequest(req.path, ms, res.statusCode, { warmup: Boolean(res.locals?.__opsWarmup) });
  });
  next();
};

export const initOps = async (deps: OpsDeps) => {
  initErrorLog(deps.dataDir);
  startLagProbe();
  const sn = await initSentry();
  console.log(`[ops] monitoring on. Sentry: ${sn.enabled ? 'on' : 'off (' + sn.reason + ')'}`);

  process.on('unhandledRejection', (reason) => {
    recordError('process', reason, 'unhandledRejection');
    sentryCapture(reason, { kind: 'unhandledRejection' });
    console.error('[ops] unhandled promise rejection:', (reason as any)?.message || reason);
  });

  process.on('uncaughtException', (err) => {
    recordError('process', err, 'uncaughtException');
    try { deps.bootGuard?.noteCrash(err); } catch { /* best effort */ }
    sentryCapture(err, { kind: 'uncaughtException' });
    console.error('[ops] uncaught exception:', err?.message || err);
    try { deps.flushData(); } catch { /* best effort */ }
    const now = Date.now();
    crashTimes.push(now);
    while (crashTimes.length && now - crashTimes[0] > CRASH_WINDOW_MS) crashTimes.shift();
    if (crashTimes.length >= CRASH_LIMIT) {
      // too many in a row: the process may be in a bad state, so hand over to the host for a clean start (once, never a loop here)
      console.error(`[ops] ${CRASH_LIMIT} crashes in 10 minutes. Data saved. Exiting for a clean restart.`);
      void sentryFlush().finally(() => process.exit(1));
    }
  });
};

export const registerOpsRoutes = (app: express.Express, deps: OpsDeps) => {
  // public, cheap: what a hosting platform calls (returns 503 while draining on SIGTERM/SIGINT)
  const serveShallowHealth: express.RequestHandler = (_req, res) => {
    const draining = Boolean(deps.isDraining?.());
    res.setHeader('Cache-Control', 'no-store');
    res.status(draining ? 503 : 200).json(shallowHealth(draining));
  };
  app.get('/api/health', serveShallowHealth);
  app.get('/health', serveShallowHealth);
  app.get('/healthz', serveShallowHealth);

  // owner only
  app.get('/api/ops/boot', deps.requireOwner, (_req, res) => res.json({ ok: true, ...(deps.bootGuard?.status() || {}) }));                                       // READ
  app.post('/api/ops/safe-mode/clear', deps.requireOwner, (_req, res) => res.json({ ok: true, wasOn: deps.bootGuard?.clearSafeMode('owner') ?? false }));        // SAFE
  app.get('/api/ops/health', deps.requireOwner, (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ ok: true, ...deepHealth(deps) }); });

  app.get('/api/ops/summary', deps.requireOwner, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const st = storageSummary(deps.dataDir);
    res.json({
      ok: true,
      health: deepHealth(deps),
      api: apiSummary(10 * 60 * 1000),
      memory: memorySummary(),
      eventLoop: lagSummary(),
      storage: { megabytes: Math.round((st.bytes / 1048576) * 10) / 10, files: st.files, byFolderMB: Object.fromEntries(Object.entries(st.byFolder).map(([k, v]) => [k, Math.round((v / 1048576) * 100) / 100])) },
      errors: {
        lastHour: errorsInLast(60 * 60 * 1000),
        lastDay: errorsInLast(24 * 60 * 60 * 1000),
        browser24h: errorsInLast(24 * 60 * 60 * 1000, 'client'),
        recent: recentErrors(20)
      },
      sentry: sentryStatus()
    });
  });

  // browsers report their errors here (the browser never talks to Sentry directly: no keys in the website code)
  const hits = new Map<string, { n: number; reset: number }>();
  let globalCount = 0, globalReset = 0;
  app.post('/api/ops/client-error', (req, res) => {
    const now = Date.now();
    const ip = String(req.ip || 'x');
    const h = hits.get(ip);
    if (!h || h.reset < now) hits.set(ip, { n: 1, reset: now + 60_000 });
    else if (++h.n > 10) return res.status(429).json({ ok: false });
    if (globalReset < now) { globalCount = 0; globalReset = now + 10 * 60_000; }
    if (++globalCount > 300) return res.status(429).json({ ok: false });
    if (hits.size > 2000) hits.clear();

    const b = (req.body && typeof req.body === 'object') ? req.body : {};
    const message = scrub(b.message, 300);
    if (!message) return res.status(400).json({ ok: false });
    if (/ResizeObserver loop|WebSocket closed without opened|failed to connect to websocket|vite.*websocket/i.test(message)) {
      return res.json({ ok: true, ignored: true });
    }
    const e = new Error(message);
    e.stack = scrub(b.stack, 1500);
    const where = typeof b.page === 'string' ? b.page.slice(0, 100) : undefined;
    recordError('client', e, where);
    sentryCapture(e, { kind: 'browser', page: String(where || '') });
    res.json({ ok: true });
  });
};

/** Replaces the plain 500 handler: records the problem, then answers exactly as before. */
export const opsErrorHandler = (err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const status4xx = Number(err?.status) >= 400 && Number(err?.status) < 500; // e.g. a visitor sent broken data: not a fault of the shop
  if (!status4xx) {
    recordError('server', err, `${req.method} ${req.path}`);
    sentryCapture(err, { route: req.path });
  }
  if (!status4xx) console.error('Unhandled server error:', err?.message || err);
  if (res.headersSent) return;
  // A visitor's own mistake (body too large, broken JSON) is answered as such (413 / 400), not as a fault of the shop (500).
  if (status4xx) return res.status(Number(err.status)).json({ ok: false, error: Number(err.status) === 413 ? 'That request is too large.' : 'The request could not be read.' });
  res.status(500).json({ ok: false, error: 'Internal server error.' });
};
