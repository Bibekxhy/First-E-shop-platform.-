// A daily copy of the files that hold the login keys: manager/app keys (fingerprints only), driver keys and the driver secret.
// The big shop backup does not carry these, so a wiped disk used to mean every key had to be made again.
// Saved on the shop disk and, when the cloud copy is set up, there too. Only the newest 14 are kept. A restore only fills
// in what is MISSING: a key file that has real content is never replaced.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { DurableStore } from './types';

export const KEYS_PREFIX = 'keys-backup-';
export const KEY_FILES = ['integration_tokens.json', 'driver_keys.json', 'driver_secret.key', 'owner_backup_codes.json'] as const;
const KEEP = 14;

const nameFor = (d = new Date()) => `${KEYS_PREFIX}${d.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')}.json.gz`;

type Packed = { kind: 'keys-backup'; createdAt: string; files: Record<string, string>; sha256: string };

export const packKeyFiles = (files: Record<string, Buffer>): { name: string; data: Buffer; sha256: string } => {
  const enc: Record<string, string> = {};
  for (const k of Object.keys(files).sort()) enc[k] = files[k].toString('base64');
  const sha256 = crypto.createHash('sha256').update(JSON.stringify(enc)).digest('hex');
  const body: Packed = { kind: 'keys-backup', createdAt: new Date().toISOString(), files: enc, sha256 };
  return { name: nameFor(), data: zlib.gzipSync(JSON.stringify(body)), sha256 };
};

export const unpackKeyFiles = (data: Buffer): { ok: true; files: Record<string, Buffer>; createdAt: string } | { ok: false; error: string } => {
  try {
    const b = JSON.parse(zlib.gunzipSync(data).toString('utf8')) as Packed;
    if (b?.kind !== 'keys-backup' || typeof b.files !== 'object') return { ok: false, error: 'not a keys backup' };
    if (crypto.createHash('sha256').update(JSON.stringify(b.files)).digest('hex') !== b.sha256) return { ok: false, error: 'checksum mismatch (file is damaged)' };
    const files: Record<string, Buffer> = {};
    for (const k of KEY_FILES) if (typeof b.files[k] === 'string') files[k] = Buffer.from(b.files[k], 'base64');
    return { ok: true, files, createdAt: b.createdAt };
  } catch (e: any) { return { ok: false, error: 'unreadable: ' + String(e?.message || e).slice(0, 80) }; }
};

export interface KeysBackupDeps {
  dataDir: string;
  store?: DurableStore | null;
  /** called after a file was put back, so the running server reads it (no restart needed) */
  reload?: () => void;
  history?: (action: string, detail: string, by?: string) => void;
}

export const createKeysBackup = (deps: KeysBackupDeps) => {
  const dir = path.join(deps.dataDir, 'backups', 'keys');
  const note = (a: string, d: string, by = 'system') => { try { deps.history?.(a, d, by); } catch { /* history is best effort */ } };
  let last: { name: string; at: string; files: string[]; cloud: boolean; unchanged?: boolean } | null = null;

  const readLive = (): Record<string, Buffer> => {
    const out: Record<string, Buffer> = {};
    for (const k of KEY_FILES) { try { const b = fs.readFileSync(path.join(deps.dataDir, k)); if (b.length) out[k] = b; } catch { /* not there */ } }
    return out;
  };

  const retention = async () => {
    try {
      const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.startsWith(KEYS_PREFIX)).sort().reverse() : [];
      for (const n of names.slice(KEEP)) { try { fs.unlinkSync(path.join(dir, n)); } catch { /* leave it */ } }
      if (deps.store) {
        const cloud = (await deps.store.listBackups()).map((b) => b.name).filter((n) => n.startsWith(KEYS_PREFIX)).sort().reverse();
        for (const n of cloud.slice(KEEP)) await deps.store.deleteBackup(n);
      }
    } catch { /* retention is best effort */ }
  };

  const run = async (by = 'system') => {
    const live = readLive();
    if (!Object.keys(live).length) return { ok: false as const, error: 'There are no key files to copy yet.' };
    const packed = packKeyFiles(live);
    // nothing changed since the newest copy: keep that one (the copy is still counted as today's)
    let newestSha = '';
    try {
      const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.startsWith(KEYS_PREFIX)).sort().reverse() : [];
      if (names[0]) { const u = unpackKeyFiles(fs.readFileSync(path.join(dir, names[0]))); if (u.ok) newestSha = packKeyFiles(u.files).sha256; }
    } catch { /* take a new copy */ }
    if (newestSha && newestSha === packed.sha256) {
      last = { name: '(same as the newest copy)', at: new Date().toISOString(), files: Object.keys(live), cloud: Boolean(deps.store), unchanged: true };
      return { ok: true as const, unchanged: true, files: Object.keys(live) };
    }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, packed.name), packed.data, { mode: 0o600 });
    let cloud = false;
    if (deps.store) { try { await deps.store.putBackup(packed.name, packed.data); cloud = true; } catch (e: any) { note('keys-backup.cloud-failed', String(e?.message || e).slice(0, 120), by); } }
    last = { name: packed.name, at: new Date().toISOString(), files: Object.keys(live), cloud };
    note('keys-backup.create', `${packed.name} files=${Object.keys(live).join(',')} cloud=${cloud}`, by);
    await retention();
    return { ok: true as const, name: packed.name, files: Object.keys(live), savedToCloud: cloud };
  };

  /** the newest copy that reads and checks out: the cloud one first (the disk may have been wiped), then the local one */
  const newest = async (): Promise<{ files: Record<string, Buffer>; from: string } | null> => {
    if (deps.store) {
      try {
        const list = (await deps.store.listBackups()).filter((b) => b.name.startsWith(KEYS_PREFIX)).sort((a, b) => b.name.localeCompare(a.name));
        for (const b of list) { const d = await deps.store.getBackup(b.name); const u = d ? unpackKeyFiles(d) : null; if (u && u.ok) return { files: u.files, from: 'cloud ' + b.name }; }
      } catch { /* try the local ones */ }
    }
    try {
      const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.startsWith(KEYS_PREFIX)).sort().reverse() : [];
      for (const n of names) { const u = unpackKeyFiles(fs.readFileSync(path.join(dir, n))); if (u.ok) return { files: u.files, from: 'disk ' + n }; }
    } catch { /* none */ }
    return null;
  };

  // a manager-key file that only holds the key the shop makes by itself on a brand new shop counts as empty
  const tokensAreFresh = (): boolean => {
    try { const j = JSON.parse(fs.readFileSync(path.join(deps.dataDir, 'integration_tokens.json'), 'utf8')); return !Array.isArray(j) || j.length === 0 || (j.length === 1 && j[0]?.id === 'tok-bootstrap-master'); } catch { return true; }
  };
  const driversAreEmpty = (): boolean => {
    try { const j = JSON.parse(fs.readFileSync(path.join(deps.dataDir, 'driver_keys.json'), 'utf8')); return !Array.isArray(j) || j.length === 0; } catch { return true; }
  };

  /** puts back ONLY what is missing. Returns what was restored. */
  const restoreIfMissing = async (by = 'system'): Promise<{ restored: string[]; from?: string }> => {
    const needTokens = tokensAreFresh();
    const needDrivers = driversAreEmpty();
    if (!needTokens && !needDrivers) return { restored: [] };
    const found = await newest();
    if (!found) return { restored: [] };
    const restored: string[] = [];
    const put = (k: string) => { const b = found.files[k]; if (!b || !b.length) return; fs.mkdirSync(deps.dataDir, { recursive: true }); fs.writeFileSync(path.join(deps.dataDir, k + '.tmp'), b, { mode: 0o600 }); fs.renameSync(path.join(deps.dataDir, k + '.tmp'), path.join(deps.dataDir, k)); restored.push(k); };
    if (needTokens && found.files['integration_tokens.json']) {
      let backupHasKeys = false;
      try { const j = JSON.parse(found.files['integration_tokens.json'].toString('utf8')); backupHasKeys = Array.isArray(j) && j.some((t: any) => t?.id !== 'tok-bootstrap-master'); } catch { /* damaged: skip */ }
      if (backupHasKeys) put('integration_tokens.json');
    }
    // the driver keys only work with the secret they were made with: both come back together, and never over a secret that has driver keys
    if (needDrivers && found.files['driver_keys.json'] && found.files['driver_secret.key']) { put('driver_secret.key'); put('driver_keys.json'); }
    if (restored.length) { try { deps.reload?.(); } catch { /* the next start reads them */ } note('keys-backup.restore', `${restored.join(', ')} from ${found.from}`, by); }
    return { restored, from: found.from };
  };

  const info = () => {
    let local: string[] = [];
    try { local = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.startsWith(KEYS_PREFIX)).sort().reverse() : []; } catch { /* none */ }
    return { last, localCopies: local.length, newestLocal: local[0] || null, cloud: Boolean(deps.store), files: [...KEY_FILES] };
  };

  return { run, restoreIfMissing, info };
};
export type KeysBackup = ReturnType<typeof createKeysBackup>;
