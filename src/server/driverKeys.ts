import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { NEPAL_DISTRICTS } from '../data/nepalLocations.ts';
import { syncDriverKeysInSupabase } from '../db/supabaseRepo.ts';
import { enqueueSupabaseWrite } from '../db/supabaseWriteQueue.ts';

// Driver keys: a short number a delivery boy types on the app's front screen. A driver key can see ONLY the orders of its own districts
// (step 3) and nothing else; it is not a session and no other route of the shop recognises it. Kept in its own file, never in the shop data.
//
// Safety: only an HMAC of the number is stored (with a secret that lives in a separate file), the key is tied to the first phone that uses it,
// wrong guesses lock the sender out, and a manager can cancel a key at any moment.

export const DRIVER_KEY_DIGITS = 8; // 8 digits: 100 million possibilities. Six digits would be easier to type but far too easy to guess.
export const PROVINCES = ['Koshi', 'Madhesh', 'Bagmati', 'Gandaki', 'Lumbini', 'Karnali', 'Sudurpashchim'] as const;
/** Every district of one province, in A to Z order (empty for a name that is not one of the 7 provinces). */
export const districtsOfProvince = (province: string): string[] =>
  NEPAL_DISTRICTS.filter((d) => d.province.toLowerCase() === String(province || '').trim().toLowerCase()).map((d) => d.district).sort((a, b) => a.localeCompare(b));
const canonicalProvince = (v: any): string => PROVINCES.find((p) => p.toLowerCase() === String(v ?? '').trim().toLowerCase()) || '';
export type Driver = {
  id: string; name: string; phone: string; districts: string[]; province?: string; codeMac: string; createdAt: string; createdBy: string;
  revokedAt?: string; expiresAt?: string; deviceMac?: string; deviceName?: string; lastSeenAt?: string; firstLoginAt?: string;
};
export type DriverCheck = { ok: true; driver: Driver } | { ok: false; status: number; error: string };

const clean = (v: any, max: number) => String(v ?? '').replace(/[\u0000-\u001F]/g, '').trim().slice(0, max);

/** every driver store made by this server: a restored key file is picked up by all of them */
const liveStores = new Set<() => void>();
const storeHydrators = new Set<(drivers: Driver[], secretHex?: string | null) => void>();
export const reloadDriverStores = () => liveStores.forEach((f) => f());
export const hydrateDriverStores = (drivers: Driver[], secretHex?: string | null) => {
  storeHydrators.forEach((fn) => fn(drivers, secretHex));
};

export function createDriverStore(dataDir: string) {
  const FILE = path.join(dataDir, 'driver_keys.json');
  const SECRET_FILE = path.join(dataDir, 'driver_secret.key');
  let secret: Buffer | null = null;
  let list: Driver[] | null = null;

  const getSecret = () => {
    if (secret) return secret;
    try { const b = Buffer.from(fs.readFileSync(SECRET_FILE, 'utf8').trim(), 'hex'); if (b.length >= 32) return (secret = b); } catch { /* make one */ }
    secret = crypto.randomBytes(32);
    try { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(SECRET_FILE, secret.toString('hex'), { mode: 0o600 }); } catch { /* memory only until the disk works */ }
    return secret;
  };
  const mac = (kind: string, v: string) => crypto.createHmac('sha256', getSecret()).update(kind + ':' + v).digest('hex');
  const load = (): Driver[] => {
    if (list) return list;
    try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); list = Array.isArray(j) ? j.filter((d: any) => d && typeof d.id === 'string' && typeof d.codeMac === 'string') : []; } catch { list = []; }
    return list!;
  };
  const safeHexEqual = (a: string, b: string): boolean => {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length === 0 || a.length !== b.length || a.length % 2 !== 0) return false;
    if (!/^[0-9a-f]+$/i.test(a) || !/^[0-9a-f]+$/i.test(b)) return false;
    const ba = Buffer.from(a, 'hex');
    const bb = Buffer.from(b, 'hex');
    return ba.length > 0 && ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
  };
  const writeDisk = () => {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(FILE + '.tmp', JSON.stringify(load()), { mode: 0o600 });
      fs.renameSync(FILE + '.tmp', FILE);
      try { fs.chmodSync(FILE, 0o600); } catch { /* best effort */ }
    } catch { /* kept in memory */ }
  };
  const save = () => {
    writeDisk();
    const snap = [...load()];
    const secHex = getSecret().toString('hex');
    enqueueSupabaseWrite('driver_keys', () => syncDriverKeysInSupabase(snap, secHex), { label: 'syncDriverKeys' });
  };

  // ---- wrong-guess limits: per sender, and for the whole shop (slows a guesser who changes address) ----
  const fails = new Map<string, { n: number; t: number }>();
  let globalFails: number[] = [];
  const WINDOW = 15 * 60 * 1000;
  const lockedFor = (ip: string): number => {
    const now = Date.now();
    globalFails = globalFails.filter((t) => now - t < WINDOW);
    const f = fails.get(ip);
    if (f && now - f.t > WINDOW) fails.delete(ip);
    const mine = fails.get(ip);
    if (mine && mine.n >= 5) return Math.ceil((WINDOW - (now - mine.t)) / 1000);
    if (globalFails.length >= 60) return Math.ceil((WINDOW - (now - globalFails[0])) / 1000);
    return 0;
  };
  const fail = (ip: string) => {
    const now = Date.now();
    const f = fails.get(ip);
    if (!f || now - f.t > WINDOW) fails.set(ip, { n: 1, t: now });
    else f.n++;
    if (fails.size > 5_000) {
      for (const [k, v] of fails) if (now - v.t > WINDOW) fails.delete(k);
      if (fails.size > 5_000) {
        for (const k of fails.keys()) {
          fails.delete(k);
          if (fails.size <= 4_000) break;
        }
      }
    }
    globalFails.push(now);
  };

  const normalCode = (v: any) => String(v ?? '').replace(/[\s-]/g, '');
  const makeCode = () => { for (;;) { const c = String(crypto.randomInt(0, 10 ** DRIVER_KEY_DIGITS)).padStart(DRIVER_KEY_DIGITS, '0'); if (!load().some((d) => d.codeMac === mac('code', c))) return c; } };
  const cleanDistricts = (v: any): string[] | null => {
    if (!Array.isArray(v)) return null;
    const out: string[] = [];
    for (const x of v) { const d = clean(x, 60); if (d && !out.some((y) => y.toLowerCase() === d.toLowerCase())) out.push(d); }
    return out.length >= 1 && out.length <= 77 ? out : null;
  };
  const cleanPhone = (v: any) => { const p = String(v ?? '').replace(/[\s()-]/g, ''); return /^\+?\d{7,15}$/.test(p) ? p : ''; };
  const pub = (d: Driver) => ({
    id: d.id, name: d.name, phone: d.phone, districts: d.districts, province: d.province || '', createdAt: d.createdAt, expiresAt: d.expiresAt || '', revoked: Boolean(d.revokedAt),
    lastSeenAt: d.lastSeenAt || '', phoneBound: Boolean(d.deviceMac), deviceName: d.deviceName || '',
  });
  liveStores.add(() => { list = null; secret = null; }); // read the files again next time
  storeHydrators.add((drivers, secretHex) => {
    if (secretHex && /^[0-9a-f]{64,}$/i.test(secretHex)) {
      secret = Buffer.from(secretHex, 'hex');
      try { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(SECRET_FILE, secret.toString('hex'), { mode: 0o600 }); } catch { /* best effort */ }
    }
    if (Array.isArray(drivers)) {
      list = drivers.filter((d: any) => d && typeof d.id === 'string' && typeof d.codeMac === 'string');
      writeDisk();
    }
  });
  const expired = (d: Driver) => Boolean(d.expiresAt && Date.parse(d.expiresAt) < Date.now());

  return {
    list: () => load().map(pub),
    byId: (id: string) => load().find((d) => d.id === id && !d.revokedAt),
    byPhone: (phone: string) => { const p = String(phone || '').replace(/\D/g, '').slice(-10); return p.length >= 7 ? load().find((d) => !d.revokedAt && d.phone.replace(/\D/g, '').slice(-10) === p) : undefined; },
    pub,
    create(body: any, by: string): { ok: true; driver: ReturnType<typeof pub>; code: string } | { ok: false; error: string } {
      const name = clean(body?.name, 40);
      if (!name) return { ok: false, error: 'Give the driver a name of 1 to 40 letters.' };
      const phone = cleanPhone(body?.phone);
      if (!phone) return { ok: false, error: "Type the driver's phone number (7 to 15 digits)." };
      const wantsProvince = String(body?.province ?? '').trim() !== '' && String(body?.province).trim().toLowerCase() !== 'none';
      const province = wantsProvince ? canonicalProvince(body?.province) : '';
      if (wantsProvince && !province) return { ok: false, error: 'That is not one of the 7 provinces.' };
      // With a province, its districts are included automatically (the districts the manager picked are ignored).
      const districts = province ? districtsOfProvince(province) : cleanDistricts(body?.districts);
      if (!districts) return { ok: false, error: 'Choose a province, or at least one district.' };
      if (load().filter((d) => !d.revokedAt).length >= 60) return { ok: false, error: 'You have 60 active drivers. Cancel one before adding another.' };
      const days = Math.floor(Number(body?.days));
      const code = makeCode();
      const d: Driver = { id: 'drv_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'), name, phone, districts, ...(province ? { province } : {}), codeMac: mac('code', code), createdAt: new Date().toISOString(), createdBy: clean(by, 40) || 'manager' };
      if (days > 0) d.expiresAt = new Date(Date.now() + Math.min(365, days) * 86_400_000).toISOString();
      load().push(d); save();
      return { ok: true, driver: pub(d), code };
    },
    update(id: string, body: any): { ok: true; driver: ReturnType<typeof pub> } | { ok: false; status: number; error: string } {
      const d = load().find((x) => x.id === id);
      if (!d) return { ok: false, status: 404, error: 'That driver was not found.' };
      if (d.revokedAt) return { ok: false, status: 409, error: 'That key was cancelled. Make a new one.' };
      if (body?.name !== undefined) { const n = clean(body.name, 40); if (!n) return { ok: false, status: 400, error: 'The name cannot be empty.' }; d.name = n; }
      if (body?.phone !== undefined) { const p = cleanPhone(body.phone); if (!p) return { ok: false, status: 400, error: 'That is not a real phone number.' }; d.phone = p; }
      if (body?.province !== undefined) {
        const raw = String(body.province ?? '').trim();
        if (raw === '' || raw.toLowerCase() === 'none') {
          d.province = undefined;
          if (body?.districts === undefined && !d.districts.length) return { ok: false, status: 400, error: 'Choose at least one district.' };
        } else {
          const pr = canonicalProvince(raw);
          if (!pr) return { ok: false, status: 400, error: 'That is not one of the 7 provinces.' };
          d.province = pr; d.districts = districtsOfProvince(pr);
        }
      }
      if (body?.districts !== undefined) {
        if (d.province) return { ok: false, status: 400, error: 'This driver covers a whole province. Choose "None" as the province to pick single districts.' };
        const ds = cleanDistricts(body.districts); if (!ds) return { ok: false, status: 400, error: 'Choose at least one district.' }; d.districts = ds;
      }
      if (body?.resetPhone === true) { d.deviceMac = undefined; d.deviceName = undefined; }
      save();
      return { ok: true, driver: pub(d) };
    },
    /** A new number for the same driver (the old one stops working at once, and the phone binding is cleared). */
    resetCode(id: string): { ok: true; driver: ReturnType<typeof pub>; code: string } | { ok: false; status: number; error: string } {
      const d = load().find((x) => x.id === id);
      if (!d) return { ok: false, status: 404, error: 'That driver was not found.' };
      if (d.revokedAt) return { ok: false, status: 409, error: 'That key was cancelled. Make a new one.' };
      const code = makeCode();
      d.codeMac = mac('code', code); d.deviceMac = undefined; d.deviceName = undefined; save();
      return { ok: true, driver: pub(d), code };
    },
    revoke(id: string): boolean {
      const d = load().find((x) => x.id === id);
      if (!d) return false;
      if (!d.revokedAt) { d.revokedAt = new Date().toISOString(); save(); }
      return true;
    },
    /** Checks a number and the phone it comes from. Wrong guesses are counted and lock the sender out. */
    check(ip: string, codeRaw: any, deviceRaw: any, deviceName?: any): DriverCheck {
      const wait = lockedFor(ip);
      if (wait > 0) return { ok: false, status: 429, error: `Too many wrong tries. Try again in ${Math.ceil(wait / 60)} minute(s).` };
      const code = normalCode(codeRaw);
      const device = clean(deviceRaw, 80);
      if (!new RegExp(`^\\d{${DRIVER_KEY_DIGITS}}$`).test(code) || device.length < 8) { fail(ip); return { ok: false, status: 401, error: 'That key is not right. Check the number and try again.' }; }
      const m = mac('code', code);
      let found: Driver | undefined;
      for (const d of load()) if (safeHexEqual(d.codeMac, m)) found = d;
      if (!found || found.revokedAt || expired(found)) { fail(ip); return { ok: false, status: 401, error: found && found.revokedAt ? 'This key was cancelled. Ask your manager.' : found ? 'This key has expired. Ask your manager.' : 'That key is not right. Check the number and try again.' }; }
      const dm = mac('device', device);
      if (found.deviceMac && !safeHexEqual(found.deviceMac, dm)) return { ok: false, status: 403, error: 'This key is already used on another phone. Ask your manager to reset it.' };
      const now = Date.now();
      let dirty = false;
      if (!found.deviceMac) { found.deviceMac = dm; found.deviceName = clean(deviceName, 40); found.firstLoginAt = new Date(now).toISOString(); dirty = true; }
      if (!found.lastSeenAt || now - Date.parse(found.lastSeenAt) > 30_000) { found.lastSeenAt = new Date(now).toISOString(); dirty = true; }
      fails.delete(ip);
      if (dirty) save();
      return { ok: true, driver: found };
    },
  };
}
