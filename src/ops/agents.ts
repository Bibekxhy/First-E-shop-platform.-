// The Operations Center: one read-only snapshot of everything, plus the 12 specialist roles and the Operations Manager.
// A "specialist" is a built-in watcher with a fixed job and a permission level (see permissions.ts). It reads the checks that belong to
// its job, reports OK / WARNING / PROBLEM, and says what it last did. None of them can delete data or change credentials.
import type { Express, RequestHandler } from 'express';
import { deepHealth, type Check, type HealthDeps } from './health';
import { apiSummary, lagSummary, memorySummary, storageSummary, securitySummary } from './metrics';
import { errorsInLast, recentErrors } from './errorLog';
import { sentryStatus } from './sentry';
import { ACTIONS } from './permissions';
import type { EmailQueue } from './emailQueue';
import type { BootGuard } from './bootGuard';

type Level = 'ok' | 'warn' | 'fail';
export interface AgentCard { id: number; name: string; job: string; level: Level; summary: string; lastAction: string | null; can: 'READ' | 'READ + SAFE actions' }

const worst = (cs: Array<Check | undefined>): Level => {
  const l = cs.filter(Boolean) as Check[];
  return l.some((c) => c.level === 'fail') ? 'fail' : l.some((c) => c.level === 'warn') ? 'warn' : 'ok';
};
const ago = (iso?: string | null) => {
  if (!iso) return null;
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

export interface CenterDeps extends HealthDeps {
  dataDir: string;
  email: EmailQueue;
  boot: BootGuard;
  durableStatus: () => Promise<any>;
}

export const buildCenter = async (deps: CenterDeps) => {
  const health = deepHealth(deps);
  const checks = health.checks;
  const by = (n: string) => checks.find((c) => c.name === n);
  const d = await deps.durableStatus();
  const email = deps.email.status();
  const boot = deps.boot.status();
  const sec = securitySummary();
  const api = apiSummary(10 * 60 * 1000);
  const st = storageSummary(deps.dataDir);
  const mem = memorySummary();
  const loop = lagSummary();
  const counts = deps.counts();
  const history: Array<{ t: string; action: string; detail: string; by: string }> = d.recovery || [];
  const lastOf = (...prefixes: string[]) => { const h = history.find((x) => prefixes.some((p) => x.action.startsWith(p))); return h ? `${h.action.replace('.', ': ')} (${ago(h.t)})` : null; };
  const scan = d.dataChecks;
  const orderIssues = scan ? scan.issues.filter((i: any) => i.kind.startsWith('order.') && i.severity !== 'info').length : 0;
  const clientErr24 = errorsInLast(24 * 3600_000, 'client');
  const apiLevel: Level = api.requests > 20 && api.errorRatePercent >= 10
    ? 'fail'
    : (api.requests > 20 && api.errorRatePercent >= 3) || (api.latencyRequests >= 10 && api.p95Ms > 2500)
    ? 'warn'
    : 'ok';
  const lastBackup = d.backups?.last;
  // read straight from the queue, so this specialist can never look green while the provider is down
  const ps = email.provider.state;
  const emailLevel: Level = ps === 'down' || ps === 'auth_failed' ? 'fail' : ps === 'degraded' || ps === 'not_configured' || email.counts.failed || email.counts.bounced ? 'warn' : 'ok';

  const agents: AgentCard[] = [
    { id: 1, name: 'Database Guardian', job: 'Watches customers and orders for duplicates, missing fields and possible data loss.', level: worst([by('Data checks'), by('Possible data loss'), by('Shop data loaded')]),
      summary: scan ? `${scan.counts.error} errors, ${scan.counts.warn} warnings in ${scan.customers} customers / ${scan.orders} orders.` : 'First check has not run yet.', lastAction: scan ? `Scanned data ${ago(scan.scannedAt)}` : null, can: 'READ + SAFE actions' },
    { id: 2, name: 'Backup and Recovery Specialist', job: 'Makes a verified backup every day and test-restores it. Keeps the cloud copy up to date.', level: worst([by('Backup'), by('Cloud copy')]),
      summary: lastBackup ? `Last backup ${ago(lastBackup.at)}${lastBackup.verified ? ', restore-tested' : ''}. Cloud copy: ${d.durable.configured ? (d.durable.mirror?.lastSyncAt ? 'synced ' + ago(d.durable.mirror.lastSyncAt) : 'starting') : 'not set up'}.` : 'No backup yet.', lastAction: lastOf('backup.') , can: 'READ + SAFE actions' },
    { id: 3, name: 'Email Delivery Specialist', job: 'Sends mail through a queue, retries failures, tracks refused addresses, warns when the mail provider is down.', level: emailLevel,
      summary: `Provider: ${email.provider.state.replace('_', ' ')}. Waiting ${email.counts.pending}, failed ${email.counts.failed}, refused ${email.counts.bounced}, sent in 24 h ${email.counts.sent24h}.`, lastAction: email.recent[0] ? `${email.recent[0].kind} mail: ${email.recent[0].status} (${ago(email.recent[0].updatedAt)})` : null, can: 'READ + SAFE actions' },
    { id: 4, name: 'Crash and Error Detection Specialist', job: 'Records every server error, spots crash loops and keeps the shop serving in safe mode.', level: boot.safeMode ? 'fail' : worst([by('Crashes (last 10 min)'), by('Restarts after a bad end (24 h)')]),
      summary: boot.safeMode ? 'SAFE MODE: repeated crashes, background jobs paused.' : `${errorsInLast(24 * 3600_000)} errors in 24 h. ${boot.crashesLast24h} real crash(es), ${boot.hostStopsLast24h} restart(s) where the host stopped the app (normal on redeploy).`, lastAction: boot.lastCrash ? `Last crash: ${boot.lastCrash.message.slice(0, 60)} (${ago(boot.lastCrash.t)})` : null, can: 'READ + SAFE actions' },
    { id: 5, name: 'Performance Monitoring Specialist', job: 'Measures memory, server speed and disk speed.', level: worst([by('Memory'), by('Server speed (event loop)'), by('Disk write')]),
      summary: `Memory ${mem.heapUsedMB} MB used of ${mem.heapLimitMB} MB. Event-loop delay ${loop.maxMsLastMinute} ms.` + (() => { const bad = [by('Memory'), by('Server speed (event loop)'), by('Disk write')].filter((c) => c && c.level !== 'ok') as Array<{ name: string; detail: string }>; return bad.length ? ' Reading that is not OK: ' + bad.map((c) => `${c.name}: ${c.detail}`).join(' ') : ''; })(), lastAction: null, can: 'READ' },
    { id: 6, name: 'Security Monitoring Specialist', job: 'Counts failed log-ins and refused requests. Raises an alert for password guessing.', level: worst([by('Security')]),
      summary: sec.alerts[0] || `No alerts. 24 h: ${sec.last24h['login-failed']} failed log-ins, ${sec.last24h['blocked-ops']} refused ops requests.`, lastAction: sec.recent[0] ? `${sec.recent[0].kind} (${ago(sec.recent[0].at)})` : null, can: 'READ' },
    { id: 7, name: 'API Health Specialist', job: 'Measures how fast and how reliably the shop answers (last 10 minutes).', level: apiLevel,
      summary: api.requests
        ? `${api.requests} requests, typical ${api.p50Ms} ms, slow ones ${api.p95Ms} ms, ${api.errorRatePercent}% server errors.` + (apiLevel !== 'ok' && api.p95Ms > 2500 && api.slowest[0] ? ` Slowest: ${api.slowest[0].route} (${api.slowest[0].maxMs} ms max).` : '')
        : 'No traffic in the last 10 minutes.', lastAction: null, can: 'READ' },
    { id: 8, name: 'Order and Inventory Integrity Specialist', job: 'Checks orders and automatically heals safe mismatches (totals, duplicated items, missing fields, duplicate IDs) without deleting records.', level: orderIssues ? 'warn' : 'ok',
      summary: scan ? (orderIssues ? `${orderIssues} order problem(s) need attention — see Operations Center → Database.` : `${scan.orders} orders checked, no problems.`) : 'First check has not run yet.', lastAction: lastOf('repair.integrity') || (scan ? `Checked ${ago(scan.scannedAt)}` : null), can: 'READ + SAFE actions' },
    { id: 9, name: 'File Storage Manager', job: 'Watches disk use and growth, and keeps product photos copied to the cloud.', level: worst([by('Data folder size'), by('Photos'), d.storageGrowthAlert ? { name: 'g', level: 'warn', detail: '' } : undefined]),
      summary: `${(st.bytes / 1048576).toFixed(1)} MB in ${st.files} files.${d.storageGrowthAlert ? ' ' + d.storageGrowthAlert : ''}${by('Photos')?.level === 'fail' ? ' ' + by('Photos')!.detail : ''} Photos copied to cloud this run: ${d.durable.mirror?.photosUploaded ?? 0}.`, lastAction: null, can: 'READ' },
    { id: 10, name: 'Frontend Error Monitoring Specialist', job: 'Collects errors that happen in customers\' browsers (details removed).', level: clientErr24 >= 50 ? 'warn' : 'ok',
      summary: `${clientErr24} browser error(s) in 24 h.`, lastAction: null, can: 'READ' },
    { id: 11, name: 'Background Job and Queue Manager', job: 'Runs the background jobs (cloud sync, backups, mail worker) and pauses them in safe mode.', level: boot.safeMode ? 'fail' : email.counts.failed ? 'warn' : 'ok',
      summary: boot.safeMode ? 'Jobs are PAUSED (safe mode).' : `Jobs running. Mail waiting ${email.counts.pending}, failed ${email.counts.failed}.`, lastAction: null, can: 'READ + SAFE actions' },
    { id: 12, name: 'Incident Recovery Coordinator', job: 'Prepares restores and runs the safe recovery steps. A restore always needs the owner\'s typed approval.', level: worst([by('Possible data loss'), by('Cloud copy')]),
      summary: d.dataLossCheck?.suspected ? d.dataLossCheck.note : history.length ? `${history.length} recovery event(s) recorded.` : 'No incidents recorded.', lastAction: history[0] ? `${history[0].action} (${ago(history[0].t)})` : null, can: 'READ + SAFE actions' }
  ];
  const mgrLevel = worst(agents.map((a) => ({ name: a.name, level: a.level, detail: '' })));
  const problems = agents.filter((a) => a.level === 'fail').map((a) => a.name);
  const warns = agents.filter((a) => a.level === 'warn').map((a) => a.name);

  return {
    generatedAt: new Date().toISOString(),
    manager: {
      name: 'Operations Manager', level: mgrLevel,
      summary: mgrLevel === 'ok' ? 'All 12 specialists report OK.' : `${problems.length} specialist(s) report a problem, ${warns.length} a warning.`,
      needsAttention: [...problems, ...warns].slice(0, 6),
      approvalNeeded: Object.entries(ACTIONS).filter(([, v]) => v.level === 'APPROVAL').map(([k, v]) => ({ action: k, what: v.what })),
      pendingApprovals: d.dataLossCheck?.suspected ? ['A restore is available: the shop has no customers or orders but the cloud copy does.'] : []
    },
    agents,
    health: { level: health.level, checks },
    system: { uptimeSeconds: Math.round(process.uptime()), memory: mem, eventLoop: loop, boot, sentry: sentryStatus() },
    database: { counts, dataChecks: scan, loss: d.dataLossCheck, cloud: d.durable },
    storage: { megabytes: Math.round(st.bytes / 104857.6) / 10, files: st.files, byFolderMB: Object.fromEntries(Object.entries(st.byFolder).map(([k, v]) => [k, Math.round((v / 1048576) * 100) / 100])), growthAlert: d.storageGrowthAlert },
    backup: { last: lastBackup, ageHours: d.backups?.ageHours ?? null, files: d.backups?.local || [], cloudConfigured: d.durable.configured },
    email,
    jobs: { safeMode: boot.safeMode, failedMail: email.counts.failed, pendingMail: email.counts.pending, cloudSyncFailures: d.durable.mirror?.failures ?? 0, cloudSyncError: d.durable.mirror?.lastError ?? null, cloudPaused: d.durable.mirror?.pausedReason ?? null },
    api,
    crashes: { last24h: errorsInLast(24 * 3600_000, 'process'), recent: recentErrors(40).filter((e) => e.source === 'process' || e.source === 'job').slice(0, 8).map((e) => ({ at: e.lastAt, source: e.source, where: e.where, message: e.message.slice(0, 160), count: e.count })), lastCrash: boot.lastCrash },
    errors: { lastHour: errorsInLast(3600_000), lastDay: errorsInLast(24 * 3600_000), browser24h: clientErr24, recent: recentErrors(8).map((e) => ({ at: e.lastAt, source: e.source, where: e.where, message: e.message.slice(0, 160), count: e.count })) },
    security: sec,
    recovery: history
  };
};

export const registerCenterRoute = (app: Express, requireOwner: RequestHandler, deps: () => CenterDeps | Promise<CenterDeps>) => {
  app.get('/api/ops/center', requireOwner, async (_req, res, next) => {
    try { res.set('Cache-Control', 'no-store'); res.json({ ok: true, ...(await buildCenter(await deps())) }); } catch (e) { next(e); }
  });
};
