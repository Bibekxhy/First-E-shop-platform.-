// Operations: Sentry error tracking. Fully optional: with no SENTRY_DSN, or no @sentry/node installed, the shop runs exactly as before.
import { createRequire } from 'node:module';
import { scrub } from './errorLog';

const require = createRequire(import.meta.url);
const PLACEHOLDER_DSN_RE = /publickey@o123456\.ingest\.sentry\.io|example|placeholder/i;

let sentry: any = null;
let status: { enabled: boolean; reason: string } = { enabled: false, reason: 'SENTRY_DSN is not set' };

export const initSentry = async () => {
  const dsn = String(process.env.SENTRY_DSN || '').trim();
  if (!dsn || PLACEHOLDER_DSN_RE.test(dsn)) {
    status = { enabled: false, reason: 'SENTRY_DSN is not set' };
    return status;
  }
  const pkgName = '@sentry/node';
  try {
    require.resolve(pkgName);
  } catch {
    status = { enabled: false, reason: 'optional package not bundled' };
    return status;
  }
  try {
    // a variable name keeps the build from failing when the package is not installed
    const mod: any = await import(/* @vite-ignore */ pkgName);
    mod.init({
      dsn,
      environment: process.env.SENTRY_ENV || process.env.NODE_ENV || 'production',
      release: process.env.APP_VERSION || undefined,
      tracesSampleRate: 0,          // errors only: no performance tracing, keeps it light and cheap
      sendDefaultPii: false,        // never send IP addresses, cookies or request bodies
      beforeSend(event: any) {
        if (event.request) { delete event.request.cookies; delete event.request.headers; delete event.request.data; delete event.request.query_string; }
        if (event.user) delete event.user;
        if (event.message) event.message = scrub(event.message);
        return event;
      }
    });
    sentry = mod;
    status = { enabled: true, reason: 'running' };
  } catch (e: any) {
    const msg = String(e?.message || '');
    status = {
      enabled: false,
      reason: /cannot find (package|module)/i.test(msg)
        ? 'optional package not bundled'
        : 'failed to start: ' + scrub(msg, 120)
    };
  }
  return status;
};

export const sentryStatus = () => status;

export const sentryCapture = (err: unknown, tags?: Record<string, string>) => {
  if (!sentry) return;
  try {
    sentry.withScope((scope: any) => {
      for (const [k, v] of Object.entries(tags || {})) scope.setTag(k, v);
      sentry.captureException(err instanceof Error ? err : new Error(String((err as any)?.message || err)));
    });
  } catch { /* reporting must never break the shop */ }
};

export const sentryFlush = async () => { try { await sentry?.flush?.(2000); } catch { /* ignore */ } };
