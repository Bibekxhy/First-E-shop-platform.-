// Customer profile photos. The picture is kept exactly as it was sent (no resizing, no re-compression), one file per customer.
// The picture itself is never put in the shared shop data: only a small version number says "has a photo" (and changes when it does).
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export const PHOTO_MAX_BYTES = 10 * 1024 * 1024; // 10 MB: a normal phone photo fits, nobody can fill the disk

export type PhotoKind = 'jpeg' | 'png' | 'webp' | 'gif';
/** Looks at the first bytes (never trusts the label the sender gave). Returns null when it is not a picture we serve. */
export function sniffPhoto(buf: Buffer): PhotoKind | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (buf.subarray(0, 4).toString('latin1') === 'GIF8') return 'gif';
  return null;
}
export const MIME_OF: Record<PhotoKind, string> = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

/** Total space all profile photos may use on this server (the host's disk can be small, or even live in memory). 0 = no limit. */
export const PROFILE_PHOTO_TOTAL_BYTES = (() => { const mb = Number(process.env.PROFILE_PHOTO_TOTAL_MB); return Number.isFinite(mb) && mb >= 0 && process.env.PROFILE_PHOTO_TOTAL_MB !== undefined ? mb * 1024 * 1024 : 300 * 1024 * 1024; })();

export function createProfilePhotoStore(dataDir: string, opts: { maxTotalBytes?: number } = {}) {
  const maxTotal = opts.maxTotalBytes ?? PROFILE_PHOTO_TOTAL_BYTES;
  const dir = path.resolve(dataDir, 'profile_photos');
  const SAFE_ID_RE = /^(?=.*[A-Za-z0-9])[A-Za-z0-9_-]{1,40}$/;
  const safe = (n: string) => {
    const raw = String(n || '').trim();
    if (!SAFE_ID_RE.test(raw)) return '';
    return raw;
  };
  const resolveWithin = (filename: string): string => {
    const target = path.resolve(dir, filename);
    if (!target.startsWith(dir + path.sep)) throw new Error('Invalid profile photo path');
    return target;
  };
  const fileOf = (n: string) => resolveWithin(safe(n) + '.bin');
  const metaOf = (n: string) => resolveWithin(safe(n) + '.json');
  const read = (n: string): { kind: PhotoKind; v: number; bytes: Buffer } | null => {
    const id = safe(n);
    if (!id) return null;
    try {
      const meta = JSON.parse(fs.readFileSync(metaOf(id), 'utf8'));
      const bytes = fs.readFileSync(fileOf(id));
      const kind = sniffPhoto(bytes);
      return kind ? { kind, v: Number(meta.v) || 1, bytes } : null;
    } catch { return null; }
  };
  return {
    /** the version number of this customer's photo, 0 when there is none */
    version(n: string): number {
      const id = safe(n);
      if (!id) return 0;
      try { return fs.existsSync(fileOf(id)) ? Number(JSON.parse(fs.readFileSync(metaOf(id), 'utf8')).v) || 1 : 0; } catch { return 0; }
    },
    read,
    /** every customer who has a photo: account id, version, size */
    list(): Array<{ id: string; v: number; size: number }> {
      const out: Array<{ id: string; v: number; size: number }> = [];
      try {
        for (const f of fs.readdirSync(dir)) {
          if (!f.endsWith('.bin')) continue;
          const id = f.slice(0, -4);
          try { out.push({ id, v: Number(JSON.parse(fs.readFileSync(metaOf(id), 'utf8')).v) || 1, size: fs.statSync(fileOf(id)).size }); } catch { /* half-written: skipped */ }
        }
      } catch { /* no folder yet */ }
      return out;
    },
    /** all photos together, in bytes */
    totalBytes(): number { return this.list().reduce((a, x) => a + x.size, 0); },
    /** puts a photo back exactly as it was (from the cloud copy), keeping its version; never replaces a newer local one */
    restore(n: string, v: number, bytes: Buffer): boolean {
      const id = safe(n);
      if (!id || !Number.isFinite(v) || v <= 0 || !sniffPhoto(bytes) || bytes.length > PHOTO_MAX_BYTES) return false;
      try {
        if (this.version(id) >= v) return false;
        fs.mkdirSync(dir, { recursive: true });
        const tmp = fileOf(id) + '.' + crypto.randomBytes(3).toString('hex') + '.tmp';
        fs.writeFileSync(tmp, bytes);
        fs.renameSync(tmp, fileOf(id));
        fs.writeFileSync(metaOf(id), JSON.stringify({ v, at: new Date().toISOString(), size: bytes.length, restored: true }));
        return true;
      } catch { return false; }
    },
    save(n: string, bytes: Buffer): { ok: true; v: number } | { ok: false; error: string; full?: boolean } {
      const id = safe(n);
      if (!id) return { ok: false, error: 'Unknown account.' };
      if (!bytes.length || bytes.length > PHOTO_MAX_BYTES) return { ok: false, error: 'The photo must be smaller than 10 MB.' };
      if (!sniffPhoto(bytes)) return { ok: false, error: 'Please choose a JPG, PNG, WebP or GIF picture.' };
      if (maxTotal > 0) {
        const mine = this.list().find((x) => x.id === id)?.size || 0; // replacing your own photo frees its old space
        if (this.totalBytes() - mine + bytes.length > maxTotal) return { ok: false, full: true, error: 'The shop cannot take more profile photos right now. Please try again later.' };
      }
      try {
        fs.mkdirSync(dir, { recursive: true });
        const v = Date.now();
        const tmp = fileOf(id) + '.' + crypto.randomBytes(3).toString('hex') + '.tmp';
        fs.writeFileSync(tmp, bytes);
        fs.renameSync(tmp, fileOf(id));
        fs.writeFileSync(metaOf(id), JSON.stringify({ v, at: new Date().toISOString(), size: bytes.length }));
        return { ok: true, v };
      } catch { return { ok: false, error: 'The shop could not save the photo. Please try again.' }; }
    },
    remove(n: string): void {
      const id = safe(n);
      if (!id) return;
      for (const f of [fileOf(id), metaOf(id)]) { try { fs.rmSync(f, { force: true }); } catch { /* nothing to remove */ } }
    }
  };
}
export type ProfilePhotoStore = ReturnType<typeof createProfilePhotoStore>;

/** the Ops-center line about photo space: warns from 80 % full (a warning only, never a failure: a full shop still shrinks new photos) */
export function photoSpaceCheck(store: { totalBytes(): number; list(): Array<unknown> }, max: number = PROFILE_PHOTO_TOTAL_BYTES): { name: string; level: 'ok' | 'warn'; detail: string } {
  const mb = (n: number) => Math.round(n / 1024 / 1024 * 10) / 10;
  try {
    const used = store.totalBytes(), n = store.list().length;
    if (!max) return { name: 'Profile photo space', level: 'ok', detail: `${n} photos use ${mb(used)} MB (no limit set).` };
    const pct = Math.round(used / max * 100);
    const level = pct >= 80 ? 'warn' : 'ok';
    return { name: 'Profile photo space', level, detail: `${n} photos use ${mb(used)} MB of ${mb(max)} MB (${pct}%).` + (level === 'warn' ? ' Getting full: raise PROFILE_PHOTO_TOTAL_MB if the server has room, or move photos to a storage bucket.' : '') };
  } catch (e: any) { return { name: 'Profile photo space', level: 'warn', detail: 'Could not measure: ' + String(e?.message || e).slice(0, 80) }; }
}
