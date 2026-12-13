// Files (photos, backup files) kept INSIDE Firestore, split into pieces under the 1 MB document limit.
// Used when the Cloud Storage bucket does not exist (it needs the paid Blaze plan), so photos and the shop logo are never left without a cloud copy.
import type { BackupFileInfo } from './types';

export const FILE_PART = 600_000; // raw bytes per document: base64 makes it ~800 KB

export const createBlobStore = (db: any, prefix: string) => {
  const fcol = (kind: string) => db.collection(prefix + '_files_' + kind);
  const fid = (name: string, i: number) => encodeURIComponent(name) + '~' + i;

  const putBlob = async (kind: string, name: string, data: Buffer) => {
    const n = Math.max(1, Math.ceil(data.length / FILE_PART));
    // later pieces first, the "head" piece (0) last: a half-written file never looks complete
    for (let i = n - 1; i >= 0; i--) {
      await fcol(kind).doc(fid(name, i)).set({ name, i, n, size: data.length, updatedAt: new Date().toISOString(), b64: data.subarray(i * FILE_PART, (i + 1) * FILE_PART).toString('base64') });
    }
  };
  const getBlob = async (kind: string, name: string): Promise<Buffer | null> => {
    try {
      const head = await fcol(kind).doc(fid(name, 0)).get();
      if (!head.exists) return null;
      const h = head.data();
      const parts: Buffer[] = [Buffer.from(String(h.b64 || ''), 'base64')];
      for (let i = 1; i < Number(h.n || 1); i++) {
        const x = await fcol(kind).doc(fid(name, i)).get();
        if (!x.exists) return null;
        parts.push(Buffer.from(String(x.data().b64 || ''), 'base64'));
      }
      const buf = Buffer.concat(parts);
      return buf.length === Number(h.size) ? buf : null; // a wrong size means a damaged copy: treat it as missing
    } catch { return null; }
  };
  const listBlobInfo = async (kind: string): Promise<BackupFileInfo[]> => {
    try {
      const snap = await fcol(kind).where('i', '==', 0).select('name', 'size', 'updatedAt').get();
      return snap.docs.map((x: any) => ({ name: String(x.data().name), size: Number(x.data().size || 0), updatedAt: String(x.data().updatedAt || '') }));
    } catch { return []; }
  };
  const listBlobs = async (kind: string): Promise<string[]> => (await listBlobInfo(kind)).map((x) => x.name);
  const delBlob = async (kind: string, name: string) => {
    const head = await fcol(kind).doc(fid(name, 0)).get();
    const n = head.exists ? Number(head.data().n || 1) : 1;
    for (let i = 0; i < n; i++) await fcol(kind).doc(fid(name, i)).delete();
  };
  return { putBlob, getBlob, listBlobInfo, listBlobs, delBlob };
};
