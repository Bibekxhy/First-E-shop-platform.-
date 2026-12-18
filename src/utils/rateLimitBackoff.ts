// Shared client-side backoff when the upstream proxy or server answers 429 ("Rate exceeded.").
// Prevents polling, SSE reconnects, chunk retries, and background heartbeats from hammering a throttled session.

const RL_STORAGE_KEY = 'np_rl_until_v1';

const readStoredUntil = (): number => {
  try {
    if (typeof sessionStorage === 'undefined') return 0;
    const raw = Number(sessionStorage.getItem(RL_STORAGE_KEY) || '0');
    return Number.isFinite(raw) && raw > Date.now() ? raw : 0;
  } catch {
    return 0;
  }
};

const persistUntil = (until: number) => {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (until > Date.now()) sessionStorage.setItem(RL_STORAGE_KEY, String(until));
    else sessionStorage.removeItem(RL_STORAGE_KEY);
  } catch { /* ignore storage restrictions */ }
};

let blockedUntil = readStoredUntil();
let consecutive429 = 0;
let lastRateLimitAt = blockedUntil > Date.now() ? Date.now() : 0;

/** Detects AI Studio preview proxy hosts where upstream burst rate limits are strict. */
export const isPreviewProxyHost = (): boolean => {
  if (typeof window === 'undefined') return false;
  const host = String(window.location?.hostname || '').toLowerCase();
  return /^ais-(?:dev|pre)-[^.]+\.run\.app$/i.test(host);
};

export const isRateLimited = (): boolean => Date.now() < blockedUntil;

export const wasRecentlyRateLimited = (windowMs = 60_000): boolean =>
  lastRateLimitAt > 0 && Date.now() - lastRateLimitAt < windowMs;

export const rateLimitRemainingMs = (): number => Math.max(0, blockedUntil - Date.now());

export const noteRateLimit = (res?: Response | null): number => {
  if (!res || res.status !== 429) return 0;
  lastRateLimitAt = Date.now();
  consecutive429 = Math.min(consecutive429 + 1, 5);
  let waitMs = Math.min(60_000, 12_000 * Math.pow(2, consecutive429 - 1));
  try {
    const retryAfter = res.headers?.get('Retry-After');
    if (retryAfter) {
      const secs = Number(retryAfter);
      if (Number.isFinite(secs) && secs > 0) {
        waitMs = Math.max(waitMs, Math.min(120_000, Math.ceil(secs * 1000)));
      }
    }
  } catch { /* ignore header parse errors */ }
  blockedUntil = Math.max(blockedUntil, Date.now() + waitMs);
  persistUntil(blockedUntil);
  return waitMs;
};

export const noteProxyRateLimit = (minWaitMs = 15_000): number => {
  lastRateLimitAt = Date.now();
  consecutive429 = Math.min(consecutive429 + 1, 5);
  const waitMs = Math.min(60_000, Math.max(minWaitMs, 10_000 * Math.pow(2, consecutive429 - 1)));
  blockedUntil = Math.max(blockedUntil, Date.now() + waitMs);
  persistUntil(blockedUntil);
  return waitMs;
};

export const clearRateLimit = () => {
  consecutive429 = 0;
  blockedUntil = 0;
  persistUntil(0);
};

