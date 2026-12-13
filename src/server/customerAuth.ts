import crypto from 'node:crypto';

/**
 * Customer login password / PIN + recovery e-mail helpers (pure logic, no Express).
 * Accepts 4 to 64 printable ASCII characters: numbers, letters, and special characters (no spaces).
 * Existing numeric PINs continue to work seamlessly. Recovery codes are 6 digits, last 10 minutes, work once,
 * and allow 5 wrong tries.
 */
export const PIN_RE = /^[\x21-\x7E]{4,64}$/;

/** Accounts made before login passwords/PINs existed log in with this temporary PIN (or an empty box) once, then must set their own. It can never be chosen as a real password/PIN (checkPin refuses it). */
export const LEGACY_DEFAULT_PIN = '1234';

const COMMON_WEAK_PASSWORDS = new Set([
  '0000', '1212', '2580', '1004', '2000', '4321', '6969', '00000', '000000',
  '123123', '112233', '12345678', '123456789',
  'password', 'password1', 'password123', 'pass1234', 'qwerty', 'qwerty123',
  'admin', 'admin123', 'letmein', 'welcome', 'abc123', 'iloveyou'
]);

export function checkPin(pin: unknown): { ok: true; pin: string } | { ok: false; error: string } {
  const p = String(pin ?? '').trim();
  if (p.length < 4) {
    return { ok: false, error: 'Password / PIN must be at least 4 characters (numbers, letters, and special characters allowed).' };
  }
  if (p.length > 64) {
    return { ok: false, error: 'Password / PIN must be 64 characters or fewer.' };
  }
  if (/\s/.test(p)) {
    return { ok: false, error: 'Password / PIN cannot contain spaces.' };
  }
  if (!PIN_RE.test(p)) {
    return { ok: false, error: 'Password / PIN can use numbers, letters, and standard special characters (no spaces).' };
  }
  if (/^(.)\1+$/.test(p)) {
    return { ok: false, error: 'That password / PIN is too easy to guess (all the same character). Choose another.' };
  }
  const low = p.toLowerCase();
  const asc = '0123456789', desc = '9876543210';
  if (/^\d+$/.test(p) && (asc.includes(p) || desc.includes(p))) {
    return { ok: false, error: 'That password / PIN is too easy to guess (1234 style). Choose another.' };
  }
  const alphaAsc = 'abcdefghijklmnopqrstuvwxyz', alphaDesc = 'zyxwvutsrqponmlkjihgfedcba';
  if (/^[a-z]+$/.test(low) && (alphaAsc.includes(low) || alphaDesc.includes(low))) {
    return { ok: false, error: 'That password / PIN is too easy to guess (abcd style). Choose another.' };
  }
  if (COMMON_WEAK_PASSWORDS.has(low)) {
    return { ok: false, error: 'That password / PIN is too common. Choose another.' };
  }
  return { ok: true, pin: p };
}

const EMAIL_RE = /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,24}$/i;
export function checkEmail(v: unknown): { ok: true; email: string } | { ok: false; error: string } {
  const e = String(v ?? '').trim().toLowerCase();
  if (!EMAIL_RE.test(e) || e.length > 254 || e.includes('..')) return { ok: false, error: 'Please enter a valid e-mail address (for example name@gmail.com).' };
  return { ok: true, email: e };
}

export const maskEmail = (e: string): string => {
  const [u = '', d = ''] = String(e).split('@');
  if (!d) return '***';
  return `${u.slice(0, Math.min(2, u.length))}${'*'.repeat(Math.max(2, Math.min(6, u.length - 2)))}@${d}`;
};

export type CodePurpose = 'signup' | 'email' | 'reset';
type Entry = { hash: string; expiresAt: number; attempts: number; sentAt: number };

export interface CodeBook {
  /** a fresh code, or why not */
  issue(purpose: CodePurpose, subject: string, now?: number): { ok: true; code: string } | { ok: false; error: string; waitSeconds?: number };
  verify(purpose: CodePurpose, subject: string, code: unknown, now?: number): 'ok' | 'wrong' | 'expired' | 'locked';
  /** remember that the mail could not be sent, so signup may continue unverified for a short while */
  markSendFailed(purpose: CodePurpose, subject: string, now?: number): void;
  sendFailedRecently(purpose: CodePurpose, subject: string, now?: number): boolean;
  forget(purpose: CodePurpose, subject: string): void;
  /** what must survive a restart (only hashes of codes, never a code itself) */
  dump(now?: number): unknown;
  load(data: unknown, now?: number): void;
}

export function createCodeBook(): CodeBook {
  const codes = new Map<string, Entry>();
  const sends = new Map<string, number[]>();
  const failed = new Map<string, number>();
  const k = (p: CodePurpose, s: string) => `${p}|${String(s).toLowerCase()}`;
  const prune = (now: number) => { if (codes.size > 5000) for (const [key, e] of codes) if (e.expiresAt < now) codes.delete(key); };
  return {
    issue(purpose, subject, now = Date.now()) {
      prune(now);
      const key = k(purpose, subject);
      const prev = codes.get(key);
      if (prev && now - prev.sentAt < 30_000) return { ok: false, error: 'Please wait 30 seconds before asking for another code.', waitSeconds: Math.ceil((30_000 - (now - prev.sentAt)) / 1000) };
      const recent = (sends.get(key) || []).filter((t) => now - t < 3_600_000);
      if (recent.length >= 5) return { ok: false, error: 'Too many codes were requested. Please try again in an hour.' };
      recent.push(now); sends.set(key, recent);
      const code = crypto.randomInt(100000, 1000000).toString();
      codes.set(key, { hash: crypto.createHash('sha256').update(code).digest('hex'), expiresAt: now + 10 * 60_000, attempts: 0, sentAt: now });
      return { ok: true, code };
    },
    verify(purpose, subject, code, now = Date.now()) {
      const key = k(purpose, subject);
      const e = codes.get(key);
      if (!e || now > e.expiresAt) { codes.delete(key); return 'expired'; }
      if (e.attempts >= 5) { codes.delete(key); return 'locked'; }
      const given = crypto.createHash('sha256').update(String(code ?? '').trim()).digest('hex');
      const same = given.length === e.hash.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(e.hash));
      if (!same) { e.attempts++; return e.attempts >= 5 ? 'locked' : 'wrong'; }
      codes.delete(key); // works once
      return 'ok';
    },
    markSendFailed(purpose, subject, now = Date.now()) { failed.set(k(purpose, subject), now); },
    sendFailedRecently(purpose, subject, now = Date.now()) { const t = failed.get(k(purpose, subject)); return !!t && now - t < 15 * 60_000; },
    forget(purpose, subject) { codes.delete(k(purpose, subject)); },
    dump(now = Date.now()) {
      return {
        codes: [...codes].filter(([, e]) => e.expiresAt > now),
        sends: [...sends].map(([key, a]) => [key, a.filter((t) => now - t < 3_600_000)] as const).filter(([, a]) => a.length),
        failed: [...failed].filter(([, t]) => now - t < 15 * 60_000),
      };
    },
    load(data, now = Date.now()) {
      const d = data as any; if (!d || typeof d !== 'object') return;
      for (const e of Array.isArray(d.codes) ? d.codes : []) {
        const v = e?.[1];
        if (typeof e?.[0] === 'string' && v && typeof v.hash === 'string' && v.hash.length === 64 && Number.isFinite(v.expiresAt) && v.expiresAt > now && Number.isFinite(v.attempts) && Number.isFinite(v.sentAt)) codes.set(e[0], { hash: v.hash, expiresAt: v.expiresAt, attempts: v.attempts, sentAt: v.sentAt });
      }
      for (const e of Array.isArray(d.sends) ? d.sends : []) if (typeof e?.[0] === 'string' && Array.isArray(e[1])) { const a = e[1].filter((t: unknown) => typeof t === 'number' && now - t < 3_600_000); if (a.length) sends.set(e[0], a); }
      for (const e of Array.isArray(d.failed) ? d.failed : []) if (typeof e?.[0] === 'string' && Number.isFinite(e[1]) && now - e[1] < 15 * 60_000) failed.set(e[0], e[1]);
    },
  };
}

/**
 * Wrong-PIN limit per ACCOUNT for distributed/multi-device guessing:
 *   - Single-device mistakes are already handled per device by loginGuard (`1m -> 5m -> 15m -> 60m`) so other phones are unaffected.
 *   - Only when >= 3 distinct devices/IPs fail PIN checks on the same account (>= 15 failures in 1 hour), or >= 20 failures without
 *     device tracking, does the account pause PIN login briefly (15m -> 30m -> 60m max). "Forgot PIN" via email always remains open.
 */
export function createAccountPinGuard() {
  const m = new Map<string, { n: number; t: number; level: number; lockedUntil: number; devs: Record<string, number> }>();
  const resolveArgs = (deviceOrNow?: string | number, maybeNow?: number) => {
    if (typeof deviceOrNow === 'number') return { deviceKey: '', now: deviceOrNow };
    return { deviceKey: String(deviceOrNow || '').trim().slice(0, 80), now: maybeNow ?? Date.now() };
  };
  const pruneDevs = (devs: Record<string, number>, now: number) => {
    for (const [dk, ts] of Object.entries(devs)) {
      if (now - ts > 3_600_000) delete devs[dk];
    }
  };
  return {
    check(acct: string, deviceOrNow?: string | number, maybeNow?: number): number {
      const { now } = resolveArgs(deviceOrNow, maybeNow);
      const r = m.get(acct);
      return r && r.lockedUntil > now ? Math.ceil((r.lockedUntil - now) / 1000) : 0;
    },
    fail(acct: string, deviceOrNow?: string | number, maybeNow?: number): number {
      const { deviceKey, now } = resolveArgs(deviceOrNow, maybeNow);
      let r = m.get(acct);
      if (!r || (now - r.t > 3_600_000 && r.lockedUntil < now)) {
        r = { n: 0, t: now, level: r?.level ?? 0, lockedUntil: 0, devs: {} };
      }
      pruneDevs(r.devs, now);
      if (deviceKey) r.devs[deviceKey] = now;
      r.n++;
      const distinctDevices = Object.keys(r.devs).length;
      const shouldLock = distinctDevices > 0
        ? (distinctDevices >= 3 && r.n >= 15)
        : (r.n >= 20);
      if (shouldLock) {
        r.n = 0;
        r.t = now;
        r.devs = {};
        r.lockedUntil = now + [15, 30, 60][Math.min(r.level, 2)] * 60_000;
        r.level++;
      }
      m.set(acct, r);
      if (m.size > 20000) { const first = m.keys().next().value; if (first) m.delete(first); }
      return r.lockedUntil > now ? Math.ceil((r.lockedUntil - now) / 1000) : 0;
    },
    clear(acct: string) { m.delete(acct); },
    dump(now = Date.now()) {
      return [...m].filter(([, r]) => r.lockedUntil > now || now - r.t < 3_600_000 || (r.level > 0 && now - r.t < 7 * 86_400_000));
    },
    load(data: unknown, now = Date.now()) {
      if (!Array.isArray(data)) return;
      for (const e of data) {
        const r = e?.[1];
        if (typeof e?.[0] === 'string' && r && [r.n, r.t, r.level, r.lockedUntil].every((x: unknown) => typeof x === 'number' && Number.isFinite(x)) && (r.lockedUntil > now || now - r.t < 3_600_000 || (r.level > 0 && now - r.t < 7 * 86_400_000))) {
          const devs: Record<string, number> = {};
          if (r.devs && typeof r.devs === 'object') {
            for (const [dk, ts] of Object.entries(r.devs)) {
              if (typeof ts === 'number' && Number.isFinite(ts) && now - ts <= 3_600_000) devs[dk] = ts;
            }
          }
          // Skip stale legacy 1-device multi-hour global lockouts that lacked multi-device tracking
          if (!r.devs && r.lockedUntil - now > 15 * 60_000) continue;
          m.set(e[0], { n: r.n, t: r.t, level: r.level, lockedUntil: r.lockedUntil, devs });
        }
      }
    }
  };
}

