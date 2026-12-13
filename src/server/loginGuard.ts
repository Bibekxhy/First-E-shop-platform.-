/**
 * Login guard: wrong passwords (or wrong phone numbers) earn a lock-out timer on THAT specific device only.
 *
 * Shared-network isolation:
 *   - When a client sends a valid X-Device-Id, failed-attempt lockouts are scoped strictly to THAT device
 *     (`${kind}|dev|${device}`). Other phones or other customers sharing the same Wi-Fi / CGNAT IP are NEVER
 *     penalized or locked out for 1 hour because someone else mistyped a password.
 *   - Requests that omit X-Device-Id fall back to a missing-device-only bucket (`${kind}|nodev|${ip}`) so
 *     headless scripts cannot bypass throttling without ever locking legitimate phones on the same IP.
 *   - To stop automated scripts that regenerate fake X-Device-Id headers from one IP, a short 2-minute
 *     anti-rotation pause triggers only if >= 10 distinct device IDs fail on that IP within 15 minutes.
 *   - A wide per-account safety net triggers a short 15-minute pause only on multi-device attacks
 *     (>= 30 failures across >= 3 distinct devices within an hour).
 */
export type LoginKind = 'owner' | 'manager' | 'customer';

export const FAILS_BEFORE_LOCK = 5;
/** minutes of lock-out for the 1st, 2nd, 3rd ... time the limit is reached on a single device (the last one repeats) */
export const LOCK_MINUTES = [1, 5, 15, 60, 360, 1440];
const FORGET_AFTER_MS = 24 * 60 * 60 * 1000; // a quiet day wipes the device history
const ACCOUNT_NET_FAILS = 30;                // distributed failures per account per hour
const ACCOUNT_NET_MIN_DEVICES = 3;           // single-device mistakes never trigger account-wide net
const ACCOUNT_NET_LOCK_MS = 15 * 60 * 1000;
const ROTATION_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILING_DEVICES_PER_IP = 10;       // distinct device IDs failing on one IP within 15m
const IP_ROTATION_LOCK_MS = 2 * 60 * 1000;   // brief anti-script pause (never 1h+)
const MAX_KEYS = 20000;

interface Rec { fails: number; level: number; lockedUntil: number; last: number }
interface WideRec { n: number; t: number; lockedUntil: number; devs: Record<string, number> }
interface IpFloodRec { devs: Record<string, number>; lockedUntil: number }

export interface LoginGuard {
  /** seconds the caller must still wait (0 = allowed) */
  check(kind: LoginKind, ids: { ip: string; device: string; account: string }, now?: number): number;
  fail(kind: LoginKind, ids: { ip: string; device: string; account: string }, now?: number): number;
  success(kind: LoginKind, ids: { ip: string; device: string; account: string }): void;
  size(): number;
  /** what must survive a restart: only entries that still matter (a running lock, or fails inside the forget window) */
  dump(now?: number): unknown;
  load(data: unknown, now?: number): void;
}

export const cleanDeviceId = (v: unknown): string => {
  const s = String(v ?? '').trim();
  return /^[A-Za-z0-9_-]{16,64}$/.test(s) ? s : '';
};

export function waitText(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  if (s < 60) return `${s} second${s === 1 ? '' : 's'}`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.ceil(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'}`;
  return `${Math.ceil(h / 24)} days`;
}

export function createLoginGuard(): LoginGuard {
  const recs = new Map<string, Rec>();
  const wide = new Map<string, WideRec>();
  const ipFlood = new Map<string, IpFloodRec>();

  /** Primary brute-force lock key: strictly device-scoped when X-Device-Id is present; IP-isolated only for missing-device requests. */
  const primaryKeyOf = (kind: LoginKind, ids: { ip: string; device: string; account: string }): string =>
    ids.device ? `${kind}|dev|${ids.device}` : `${kind}|nodev|${ids.ip}`;

  const pruneRecs = (now: number) => {
    if (recs.size < MAX_KEYS) return;
    for (const [k, r] of recs) if (now - r.last > FORGET_AFTER_MS && r.lockedUntil < now) recs.delete(k);
    if (recs.size >= MAX_KEYS) { const first = recs.keys().next().value; if (first) recs.delete(first); }
  };

  const pruneIpDevs = (devs: Record<string, number>, now: number) => {
    for (const [d, ts] of Object.entries(devs)) {
      if (now - ts > ROTATION_WINDOW_MS) delete devs[d];
    }
  };

  const pruneWideDevs = (devs: Record<string, number>, now: number) => {
    for (const [d, ts] of Object.entries(devs)) {
      if (now - ts > 60 * 60 * 1000) delete devs[d];
    }
  };

  return {
    check(kind, ids, now = Date.now()) {
      let wait = 0;
      const pk = primaryKeyOf(kind, ids);
      const r = recs.get(pk);
      if (r && r.lockedUntil > now) wait = Math.max(wait, r.lockedUntil - now);

      // Brief anti-device-rotation guard only if >= 10 distinct device IDs failed on this IP within 15 minutes
      if (ids.ip) {
        const fl = ipFlood.get(`${kind}|${ids.ip}`);
        if (fl && fl.lockedUntil > now) {
          wait = Math.max(wait, fl.lockedUntil - now);
        }
      }

      const w = wide.get(`${kind}|${String(ids.account || '').toLowerCase().slice(0, 80)}`);
      if (w && w.lockedUntil > now) wait = Math.max(wait, w.lockedUntil - now);
      return Math.ceil(wait / 1000);
    },
    fail(kind, ids, now = Date.now()) {
      pruneRecs(now);
      let wait = 0;

      const pk = primaryKeyOf(kind, ids);
      let r = recs.get(pk);
      if (!r || (now - r.last > FORGET_AFTER_MS && r.lockedUntil < now)) {
        r = { fails: 0, level: 0, lockedUntil: 0, last: now };
      }
      r.last = now;
      r.fails++;
      if (r.fails >= FAILS_BEFORE_LOCK) {
        r.fails = 0;
        r.lockedUntil = now + LOCK_MINUTES[Math.min(r.level, LOCK_MINUTES.length - 1)] * 60 * 1000;
        r.level++;
      }
      recs.set(pk, r);
      if (r.lockedUntil > now) wait = Math.max(wait, r.lockedUntil - now);

      // Track distinct failing device IDs per IP in a 15-minute window to stop device-ID rotation scripts
      if (ids.device && ids.ip) {
        const fk = `${kind}|${ids.ip}`;
        let fl = ipFlood.get(fk);
        if (!fl) fl = { devs: {}, lockedUntil: 0 };
        pruneIpDevs(fl.devs, now);
        fl.devs[ids.device] = now;
        if (Object.keys(fl.devs).length >= MAX_FAILING_DEVICES_PER_IP) {
          fl.devs = {};
          fl.lockedUntil = Math.max(fl.lockedUntil, now + IP_ROTATION_LOCK_MS);
        }
        ipFlood.set(fk, fl);
        if (fl.lockedUntil > now) wait = Math.max(wait, fl.lockedUntil - now);
        if (ipFlood.size > MAX_KEYS) {
          const first = ipFlood.keys().next().value;
          if (first) ipFlood.delete(first);
        }
      }

      // Wide per-account protection: only lock globally when multiple distinct devices/IPs attack the same account
      const wk = `${kind}|${String(ids.account || '').toLowerCase().slice(0, 80)}`;
      let w = wide.get(wk);
      if (!w || (now - w.t > 60 * 60 * 1000 && w.lockedUntil < now)) {
        w = { n: 0, t: now, lockedUntil: 0, devs: {} };
      }
      pruneWideDevs(w.devs, now);
      const wideDevKey = ids.device || (ids.ip ? `nodev:${ids.ip}` : 'unknown');
      w.devs[wideDevKey] = now;
      w.n++;
      if (w.n >= ACCOUNT_NET_FAILS && Object.keys(w.devs).length >= ACCOUNT_NET_MIN_DEVICES) {
        w.n = 0;
        w.t = now;
        w.devs = {};
        w.lockedUntil = now + ACCOUNT_NET_LOCK_MS;
      }
      wide.set(wk, w);
      if (w.lockedUntil > now) wait = Math.max(wait, w.lockedUntil - now);
      if (wide.size > MAX_KEYS) { const first = wide.keys().next().value; if (first) wide.delete(first); }

      return Math.ceil(wait / 1000);
    },
    success(kind, ids) {
      // Clear only this device's own counters cleanly
      const pk = primaryKeyOf(kind, ids);
      recs.delete(pk);
      if (ids.device && ids.ip) {
        const fl = ipFlood.get(`${kind}|${ids.ip}`);
        if (fl && fl.devs[ids.device]) {
          delete fl.devs[ids.device];
          if (Object.keys(fl.devs).length === 0 && fl.lockedUntil <= Date.now()) {
            ipFlood.delete(`${kind}|${ids.ip}`);
          }
        }
      }
    },
    size: () => recs.size,
    dump(now = Date.now()) {
      return {
        recs: [...recs].filter(([, r]) => r.lockedUntil > now || now - r.last <= FORGET_AFTER_MS).slice(-MAX_KEYS),
        wide: [...wide].filter(([, w]) => w.lockedUntil > now || now - w.t <= 60 * 60 * 1000).slice(-MAX_KEYS),
        ipFlood: [...ipFlood].filter(([, fl]) => fl.lockedUntil > now || Object.values(fl.devs).some((ts) => now - ts <= ROTATION_WINDOW_MS)).slice(-MAX_KEYS),
      };
    },
    load(data, now = Date.now()) {
      const d = data as any; if (!d || typeof d !== 'object') return;
      const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
      for (const e of Array.isArray(d.recs) ? d.recs : []) {
        const key = e?.[0];
        const r = e?.[1];
        // Skip legacy shared-IP keys (`|ip|` and `|acct|`) so upgrading immediately clears unfair network-wide locks
        if (typeof key !== 'string' || key.includes('|ip|') || key.includes('|acct|')) continue;
        if (r && num(r.fails) && num(r.level) && num(r.lockedUntil) && num(r.last) && (r.lockedUntil > now || now - r.last <= FORGET_AFTER_MS)) {
          recs.set(key, { fails: r.fails, level: r.level, lockedUntil: r.lockedUntil, last: r.last });
        }
      }
      for (const e of Array.isArray(d.wide) ? d.wide : []) {
        const w = e?.[1];
        if (typeof e?.[0] === 'string' && w && num(w.n) && num(w.t) && num(w.lockedUntil) && (w.lockedUntil > now || now - w.t <= 60 * 60 * 1000)) {
          const devs: Record<string, number> = {};
          if (w.devs && typeof w.devs === 'object') {
            for (const [dk, ts] of Object.entries(w.devs)) {
              if (num(ts) && now - ts <= 60 * 60 * 1000) devs[dk] = ts;
            }
          }
          wide.set(e[0], { n: w.n, t: w.t, lockedUntil: w.lockedUntil, devs });
        }
      }
      for (const e of Array.isArray(d.ipFlood) ? d.ipFlood : []) {
        const fl = e?.[1];
        if (typeof e?.[0] === 'string' && fl && num(fl.lockedUntil)) {
          const devs: Record<string, number> = {};
          if (fl.devs && typeof fl.devs === 'object') {
            for (const [dk, ts] of Object.entries(fl.devs)) {
              if (num(ts) && now - ts <= ROTATION_WINDOW_MS) devs[dk] = ts;
            }
          }
          if (fl.lockedUntil > now || Object.keys(devs).length > 0) {
            ipFlood.set(e[0], { devs, lockedUntil: fl.lockedUntil });
          }
        }
      }
    }
  };
}
