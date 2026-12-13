// Operations: the health checks. "Shallow" is cheap and public (used by hosting); "deep" is for the owner only.
import fs from 'node:fs';
import path from 'node:path';
import { memorySummary, lagSummary, storageSummary, securitySummary } from './metrics';
import { errorsInLast } from './errorLog';
import { sentryStatus } from './sentry';

export type Level = 'ok' | 'warn' | 'fail';
export interface Check { name: string; level: Level; detail: string }

export interface HealthDeps {
  dataDir: string;
  counts: () => { customers: number; orders: number; groups: number };
  /** optional active SMTP check (includes Owner Hub connected Gmail as well as Secrets) */
  emailConfigured?: () => boolean;
  /** checks supplied by the other operations modules (cloud copy, backups, e-mail, crash loop) */
  extraChecks?: () => Check[];
  /** returns true once SIGTERM/SIGINT graceful shutdown draining has started */
  isDraining?: () => boolean;
}

const diskProbe = (dataDir: string): Check => {
  try {
    const dir = path.join(dataDir, 'ops');
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, '.probe');
    const stamp = String(Date.now());
    const t0 = Date.now();
    fs.writeFileSync(f, stamp);
    const back = fs.readFileSync(f, 'utf8');
    fs.unlinkSync(f);
    if (back !== stamp) return { name: 'Disk write', level: 'fail', detail: 'Wrote a test file but read back different data.' };
    const ms = Date.now() - t0;
    return { name: 'Disk write', level: ms > 500 ? 'warn' : 'ok', detail: `Writing and reading a test file took ${ms} ms.` };
  } catch (e: any) {
    return { name: 'Disk write', level: 'fail', detail: 'The server cannot write to its data folder: ' + (e?.code || e?.message) };
  }
};

export const shallowHealth = (draining = false) => ({
  status: (draining ? 'draining' : 'ok') as 'ok' | 'draining',
  time: new Date().toISOString(),
  uptimeSeconds: Math.round(process.uptime())
});

export const deepHealth = (deps: HealthDeps) => {
  const checks: Check[] = [];
  const mem = memorySummary();
  checks.push({
    name: 'Memory',
    level: mem.heapPercent >= 90 ? 'fail' : mem.heapPercent >= 75 ? 'warn' : 'ok',
    detail: `${mem.heapUsedMB} MB used of ${mem.heapLimitMB} MB allowed (${mem.heapPercent}%). Process total ${mem.rssMB} MB.`
  });
  const lag = lagSummary();
  checks.push({
    name: 'Server speed (event loop)',
    level: lag.p95Ms >= 500 ? 'fail' : lag.p95Ms >= 150 ? 'warn' : 'ok',
    detail: `Delay p95 ${lag.p95Ms} ms, worst in the last minute ${lag.maxMsLastMinute} ms.`
  });
  checks.push(diskProbe(deps.dataDir));
  const c = deps.counts();
  checks.push({ name: 'Shop data loaded', level: 'ok', detail: `${c.customers} customers, ${c.orders} orders, ${c.groups} product groups in memory.` });
  const store = storageSummary(deps.dataDir);
  checks.push({ name: 'Data folder size', level: store.bytes > 800 * 1048576 ? 'warn' : 'ok', detail: `${(store.bytes / 1048576).toFixed(1)} MB in ${store.files} files.` });
  const smtp = Boolean(
    deps.emailConfigured?.() ||
    ((process.env.SMTP_USER || process.env.SMTP_USERNAME || process.env.SMTP_USER_NAME || process.env.SMTP_EMAIL || process.env.GMAIL_USER || process.env.EMAIL_USER) &&
    (process.env.SMTP_PASS || process.env.SMTP_PASSWORD || process.env.SMTP_SECRET || process.env.GMAIL_APP_PASSWORD || process.env.EMAIL_PASS))
  );
  checks.push({ name: 'E-mail sending', level: smtp ? 'ok' : 'warn', detail: smtp ? 'SMTP login is set (delivery itself is checked in Stage 4).' : 'Not set up: SMTP_USER and SMTP_PASS are missing, so no e-mails can be sent.' });
  const hasVapid = fs.existsSync(path.join(deps.dataDir, 'vapid.json')) || Boolean(process.env.VAPID_PUBLIC_KEY);
  checks.push({ name: 'Push notifications', level: hasVapid ? 'ok' : 'warn', detail: hasVapid ? 'Push keys exist.' : 'No push keys found yet.' });
  const sn = sentryStatus();
  checks.push({ name: 'Error tracking (Sentry)', level: sn.enabled ? 'ok' : 'warn', detail: sn.enabled ? 'Sending errors to Sentry.' : 'Off: ' + sn.reason + '. Errors are still recorded locally.' });
  const recentCrash = errorsInLast(10 * 60 * 1000, 'process');
  checks.push({ name: 'Crashes (last 10 min)', level: recentCrash >= 5 ? 'fail' : recentCrash >= 1 ? 'warn' : 'ok', detail: recentCrash ? `${recentCrash} unexpected process error(s).` : 'None.' });
  const sec = securitySummary();
  checks.push(sec.alerts.length
    ? { name: 'Security', level: 'warn', detail: sec.alerts.join(' ') }
    : { name: 'Security', level: 'ok', detail: `No alerts. Last 24 h: ${sec.last24h['login-failed']} failed log-ins, ${sec.last24h['blocked-ops']} refused ops requests.` });
  try { checks.push(...(deps.extraChecks?.() || [])); } catch (e: any) { checks.push({ name: 'Operations checks', level: 'warn', detail: 'Some checks could not run: ' + String(e?.message || e).slice(0, 100) }); }
  const level: Level = checks.some((x) => x.level === 'fail') ? 'fail' : checks.some((x) => x.level === 'warn') ? 'warn' : 'ok';
  return { level, checkedAt: new Date().toISOString(), checks };
};
