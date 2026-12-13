// A durable store that is just a FOLDER (OPS_DURABLE_DIR). Same contract as the Firestore store.
// Only as durable as the disk the folder is on: point it at a persistent volume, never at the app's own (wiped) data folder.
// Used for end-to-end rehearsals of "wipe the shop, then restore", and for hosts that have a persistent disk.
import fs from 'node:fs';
import path from 'node:path';
import type { DurableStore, DurableDoc, BackupFileInfo } from './types';

const SAFE = (n: string) => path.basename(String(n)).replace(/[^\w.\-~%]/g, '_');
const atomic = (file: string, data: string | Buffer) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.tmp', data); fs.renameSync(file + '.tmp', file); };

export const createFileStore = (dir: string): DurableStore => {
  const docDir = (c: string) => path.join(dir, 'docs', SAFE(c));
  const docFile = (c: string, id: string) => path.join(docDir(c), encodeURIComponent(id) + '.json');
  const list = (c: string): DurableDoc[] => {
    try { return fs.readdirSync(docDir(c)).filter((n) => n.endsWith('.json')).map((n) => JSON.parse(fs.readFileSync(path.join(docDir(c), n), 'utf8'))); } catch { return []; }
  };
  return {
    name: 'folder',
    async putDocs(docs) { for (const d of docs) atomic(docFile(d.collection, d.id), JSON.stringify(d)); },
    async deleteDocs(collection, ids) { for (const id of ids) { try { fs.unlinkSync(docFile(collection, id)); } catch { /* already gone */ } } },
    async getDocs(collection) { return list(collection); },
    async getDoc(collection, id) { try { return JSON.parse(fs.readFileSync(docFile(collection, id), 'utf8')); } catch { return null; } },
    async countDocs(collection) { return list(collection).filter((d) => !/~part\d+$/.test(d.id)).length; },
    async putFile(name, data) { atomic(path.join(dir, 'photos', SAFE(name)), data); },
    async getFile(name) { try { return fs.readFileSync(path.join(dir, 'photos', SAFE(name))); } catch { return null; } },
    async listFiles() { try { return fs.readdirSync(path.join(dir, 'photos')).filter((n) => !n.endsWith('.tmp')); } catch { return []; } },
    async deleteFile(name) { try { fs.unlinkSync(path.join(dir, 'photos', SAFE(name))); } catch { /* already gone */ } },
    async putBackup(name, data) { atomic(path.join(dir, 'backups', SAFE(name)), data); },
    async getBackup(name) { try { return fs.readFileSync(path.join(dir, 'backups', SAFE(name))); } catch { return null; } },
    async listBackups(): Promise<BackupFileInfo[]> {
      try { return fs.readdirSync(path.join(dir, 'backups')).filter((n) => !n.endsWith('.tmp')).map((n) => { const st = fs.statSync(path.join(dir, 'backups', n)); return { name: n, size: st.size, updatedAt: st.mtime.toISOString() }; }); } catch { return []; }
    },
    async deleteBackup(name) { try { fs.unlinkSync(path.join(dir, 'backups', SAFE(name))); } catch { /* already gone */ } }
  };
};
