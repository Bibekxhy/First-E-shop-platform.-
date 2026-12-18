import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Owner Hub: a sign-in from a device the shop has not seen before is NOT let in by the password alone.
 *  1. the password is right  -> a "pending" request is saved (it gives no access) and an e-mail with a confirm link goes to the owner
 *  2. the owner opens the link on any device and taps "Yes, it is me" (a button that POSTs: mail scanners that pre-open links cannot approve)
 *  3. the device that asked keeps asking "is it approved yet?" with its own secret; only then does it get its session
 * The e-mail link alone never signs anybody in, and it only works once, for about 15 minutes.
 * Only hashes of the secrets are kept (in a small file), so a copy of the file is no use to anybody.
 */
const sha = (s: string) => crypto.createHash('sha256').update(String(s)).digest('hex');
const rand = (bytes = 32) => crypto.randomBytes(bytes).toString('hex');
const safeEq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

export const APPROVAL_TTL_MS = 15 * 60 * 1000;
export const RESEND_AFTER_MS = 60 * 1000;
export const MAX_SENDS_PER_REQUEST = 3;
export const MAX_REQUESTS_PER_HOUR = 6;

export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'used';
export interface ApprovalRow {
  id: string;
  pollHash: string;      // hash of the secret only the asking device knows
  tokenHash: string;     // hash of the secret in the e-mail link
  deviceKey: string;     // the asking device (must be the same one that polls)
  label: string;         // "Samsung Galaxy (SM-A546E) (Android 14), Chrome"
  ip: string;
  location?: string;     // "Kathmandu, Bagmati, Nepal (WorldLink Communications)"
  createdAt: number;
  expiresAt: number;
  status: ApprovalStatus;
  sends: number;
  lastSentAt: number;
}
export interface ApprovalInfo { deviceKey: string; label: string; ip: string; location?: string }

export function createOwnerApprovals(file: string, clock: () => number = Date.now) {
  let rows: ApprovalRow[] = [];
  try {
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(raw)) rows = raw.filter((r: any) => r && typeof r.id === 'string' && typeof r.tokenHash === 'string');
    }
  } catch { /* unreadable: starts empty, any waiting request just has to be asked again */ }
  const save = () => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(rows), { mode: 0o600 });
      fs.renameSync(tmp, file);
      try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }
    } catch { /* best effort */ }
  };
  const sweep = () => {
    const t = clock();
    const before = rows.length;
    rows = rows.filter((r) => r.expiresAt > t - 3600_000); // keep an hour after expiry so "expired" can be told apart from "unknown"
    if (rows.length !== before) save();
  };
  const find = (id: string) => rows.find((r) => r.id === id);
  const byToken = (token: string) => { const h = sha(token); return rows.find((r) => safeEq(r.tokenHash, h)); };

  return {
    /** null = too many requests this hour (nobody can flood the owner's inbox) */
    request(info: ApprovalInfo): { id: string; pollKey: string; token: string; expiresAt: number } | null {
      sweep();
      const t = clock();
      if (rows.filter((r) => t - r.createdAt < 3600_000).length >= MAX_REQUESTS_PER_HOUR) return null;
      // the same device asking again replaces its own earlier request
      rows = rows.filter((r) => !(r.deviceKey === info.deviceKey && r.status === 'pending'));
      const pollKey = rand(24), token = rand(32);
      const row: ApprovalRow = {
        id: rand(8), pollHash: sha(pollKey), tokenHash: sha(token), deviceKey: info.deviceKey, label: info.label, ip: info.ip,
        ...(info.location ? { location: info.location } : {}),
        createdAt: t, expiresAt: t + APPROVAL_TTL_MS, status: 'pending', sends: 1, lastSentAt: t
      };
      rows.push(row); save();
      return { id: row.id, pollKey, token, expiresAt: row.expiresAt };
    },
    setLocation(id: string, location: string): void {
      const r = find(String(id));
      if (r && location) {
        r.location = location;
        save();
      }
    },
    /** what the confirm page shows: null = unknown, expired or already answered */
    view(token: string): { label: string; ip: string; location?: string; createdAt: number } | null {
      const r = byToken(token);
      if (!r || r.status !== 'pending' || r.expiresAt <= clock()) return null;
      return { label: r.label, ip: r.ip, ...(r.location ? { location: r.location } : {}), createdAt: r.createdAt };
    },
    decide(token: string, answer: 'approve' | 'deny'): 'ok' | 'gone' {
      const r = byToken(token);
      if (!r || r.status !== 'pending' || r.expiresAt <= clock()) return 'gone';
      r.status = answer === 'approve' ? 'approved' : 'denied';
      save();
      return 'ok';
    },
    /** the asking device checks; 'approved' is reported once (the caller then signs it in) */
    poll(id: string, pollKey: string, deviceKey: string): 'pending' | 'approved' | 'denied' | 'expired' | 'gone' {
      const r = find(String(id));
      if (!r || !safeEq(r.pollHash, sha(pollKey)) || r.deviceKey !== deviceKey) return 'gone';
      if (r.status === 'used') return 'gone';
      if (r.status === 'denied') return 'denied';
      if (r.expiresAt <= clock()) return 'expired';
      if (r.status === 'approved') { r.status = 'used'; save(); return 'approved'; }
      return 'pending';
    },
    /** a new link for the same request (the old link stops working); null = too soon / too many */
    resend(id: string, pollKey: string, deviceKey: string): { token: string; label: string; location?: string; waitSeconds?: number } | { error: 'gone' | 'soon' | 'limit'; waitSeconds?: number } {
      const r = find(String(id));
      const t = clock();
      if (!r || !safeEq(r.pollHash, sha(pollKey)) || r.deviceKey !== deviceKey || r.status !== 'pending' || r.expiresAt <= t) return { error: 'gone' };
      if (r.sends >= MAX_SENDS_PER_REQUEST) return { error: 'limit' };
      if (t - r.lastSentAt < RESEND_AFTER_MS) return { error: 'soon', waitSeconds: Math.ceil((RESEND_AFTER_MS - (t - r.lastSentAt)) / 1000) };
      const token = rand(32);
      r.tokenHash = sha(token); r.sends += 1; r.lastSentAt = t; r.expiresAt = t + APPROVAL_TTL_MS;
      save();
      return { token, label: r.label, ...(r.location ? { location: r.location } : {}) };
    }
  };
}

/** Backup codes: written on paper, each works once instead of the e-mail approval. Only hashes are kept. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L: easy to read from paper
export const normalizeBackupCode = (s: string) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function createOwnerBackupCodes(file: string, clock: () => number = Date.now) {
  let db: { createdAt: number; hashes: string[] } = { createdAt: 0, hashes: [] };
  try {
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (raw && Array.isArray(raw.hashes)) db = { createdAt: Number(raw.createdAt) || 0, hashes: raw.hashes.filter((h: any) => typeof h === 'string') };
    }
  } catch { /* unreadable: no codes yet */ }
  const save = () => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db), { mode: 0o600 });
      fs.renameSync(tmp, file);
      try { fs.chmodSync(file, 0o600); } catch { /* best effort */ }
    } catch { /* best effort */ }
  };
  const hashOf = (code: string) => sha('owner-backup:' + normalizeBackupCode(code));
  const makeOne = () => {
    const b = crypto.randomBytes(10);
    let s = '';
    for (let i = 0; i < 8; i++) s += ALPHABET[b[i] % ALPHABET.length];
    return s.slice(0, 4) + '-' + s.slice(4);
  };
  return {
    /** replaces every earlier code; the readable codes are returned ONCE */
    generate(count = 8): string[] {
      const codes = Array.from({ length: count }, makeOne);
      db = { createdAt: clock(), hashes: codes.map(hashOf) };
      save();
      return codes;
    },
    /** true = the code was right (and is now used up) */
    consume(code: string): boolean {
      if (normalizeBackupCode(code).length !== 8) return false;
      const h = hashOf(code);
      const i = db.hashes.findIndex((x) => safeEq(x, h));
      if (i < 0) return false;
      db.hashes.splice(i, 1); save();
      return true;
    },
    remaining: () => db.hashes.length,
    createdAt: () => db.createdAt
  };
}

/** "b***@gmail.com": enough to recognise the mailbox, not enough to learn it */
export const maskEmail = (e: string): string => {
  const [u = '', d = ''] = String(e || '').split('@');
  if (!d) return '';
  return (u.slice(0, 1) || '?') + '***@' + d;
};
