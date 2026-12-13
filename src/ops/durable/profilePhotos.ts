// Customer profile photos in the cloud copy. They live as files named  profile-<account>-<version>.bin  next to the product photos.
// Why: the server's own disk is wiped on every redeploy, and the photos were only ever stored there.
//  - pushOne:  a new photo goes to the cloud right after it is saved (the old version of the same account is removed)
//  - fetch:    one account's newest photo is brought back when somebody asks for it and the server does not have it
//  - heal:     after a wipe, every missing photo is brought back (runs at start and every hour)
//  - removed:  when a customer removes their photo it is removed from the cloud too, so a restore can never bring it back
import type { DurableStore } from './types';

/** the part of the local photo store this needs */
export interface LocalProfilePhotos {
  list(): Array<{ id: string; v: number; size: number }>;
  read(id: string): { bytes: Buffer; v: number } | null;
  restore(id: string, v: number, bytes: Buffer): boolean;
}

const PREFIX = 'profile-';
const nameOf = (id: string, v: number) => `${PREFIX}${id}-${v}.bin`;
/** profile-<id>-<v>.bin  →  { id, v }   (ids use letters, digits, _ and -; the version is the last number) */
export const parseName = (name: string): { id: string; v: number } | null => {
  const m = /^profile-([A-Za-z0-9_-]{1,40})-(\d{1,16})\.bin$/.exec(name);
  return m ? { id: m[1], v: Number(m[2]) } : null;
};

export const createProfilePhotoCloud = (opts: { store: DurableStore; photos: LocalProfilePhotos; log?: (m: string) => void }) => {
  const { store, photos } = opts;
  const log = opts.log || (() => {});
  const cloudNames = async (): Promise<Array<{ name: string; id: string; v: number }>> => {
    const out: Array<{ name: string; id: string; v: number }> = [];
    for (const name of await store.listFiles()) { const p = parseName(name); if (p) out.push({ name, ...p }); }
    return out;
  };

  /** copies this account's photo to the cloud (if it is not there yet) and removes its older versions there */
  const pushOne = async (id: string): Promise<{ ok: boolean; note: string }> => {
    try {
      const mine = photos.list().find((x) => x.id === id);
      if (!mine) return { ok: true, note: 'no local photo' };
      const all = await cloudNames();
      if (!all.some((x) => x.id === id && x.v === mine.v)) {
        const p = photos.read(id);
        if (!p) return { ok: false, note: 'photo not readable' };
        await store.putFile(nameOf(id, p.v), p.bytes);
      }
      for (const old of all.filter((x) => x.id === id && x.v !== mine.v)) { try { await store.deleteFile?.(old.name); } catch { /* next time */ } }
      return { ok: true, note: 'saved in the cloud' };
    } catch (e: any) { log(`[profile photos] push skipped: ${e?.message || e}`); return { ok: false, note: String(e?.message || e).slice(0, 100) }; }
  };

  /** every local photo the cloud does not have yet (used by the regular sync) */
  const pushAll = async (): Promise<number> => {
    let n = 0;
    try {
      const all = await cloudNames();
      for (const mine of photos.list()) {
        if (all.some((x) => x.id === mine.id && x.v === mine.v)) continue;
        const r = await pushOne(mine.id); if (r.ok) n++;
      }
    } catch (e: any) { log(`[profile photos] sync skipped: ${e?.message || e}`); }
    return n;
  };

  /** brings back one account's newest photo from the cloud; true when this server has a photo for it afterwards */
  const fetchOne = async (id: string): Promise<boolean> => {
    try {
      const best = (await cloudNames()).filter((x) => x.id === id).sort((a, b) => b.v - a.v)[0];
      if (!best) return false;
      const bytes = await store.getFile(best.name);
      if (!bytes) return false;
      photos.restore(id, best.v, bytes);
      return !!photos.read(id);
    } catch (e: any) { log(`[profile photos] fetch skipped: ${e?.message || e}`); return false; }
  };

  /** after a wipe: brings back every account's newest photo that this server does not have */
  const heal = async (): Promise<{ restored: number; inCloud: number }> => {
    let restored = 0, inCloud = 0;
    try {
      const newest = new Map<string, { name: string; v: number }>();
      for (const x of await cloudNames()) { const cur = newest.get(x.id); if (!cur || x.v > cur.v) newest.set(x.id, { name: x.name, v: x.v }); }
      inCloud = newest.size;
      const have = new Map(photos.list().map((x) => [x.id, x.v]));
      for (const [id, b] of newest) {
        if ((have.get(id) || 0) >= b.v) continue;
        const bytes = await store.getFile(b.name);
        if (bytes && photos.restore(id, b.v, bytes)) restored++;
      }
    } catch (e: any) { log(`[profile photos] heal skipped: ${e?.message || e}`); }
    return { restored, inCloud };
  };

  /** the customer removed their photo: remove it from the cloud too */
  const removed = async (id: string): Promise<void> => {
    try { for (const x of (await cloudNames()).filter((y) => y.id === id)) await store.deleteFile?.(x.name); } catch (e: any) { log(`[profile photos] remove skipped: ${e?.message || e}`); }
  };

  return { pushOne, pushAll, fetchOne, heal, removed };
};
export type ProfilePhotoCloud = ReturnType<typeof createProfilePhotoCloud>;
