// Shared client-side backoff when the upstream proxy or server answers 429 ("Rate exceeded.").
// Prevents polling, SSE reconnects, and background heartbeats from hammering a throttled session.

let blockedUntil = 0;
let consecutive429 = 0;

export const isRateLimited = (): boolean => Date.now() < blockedUntil;

export const rateLimitRemainingMs = (): number => Math.max(0, blockedUntil - Date.now());

export const noteRateLimit = (res?: Response | null): number => {
  if (!res || res.status !== 429) return 0;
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
  return waitMs;
};

export const clearRateLimit = () => {
  consecutive429 = 0;
  blockedUntil = 0;
};
