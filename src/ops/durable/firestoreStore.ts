// The real cloud store: Firestore for records, Cloud Storage for photos and backup files.
// NOT TESTED in the build sandbox (the firebase-admin package cannot be downloaded there): it is checked on the live site by the
// Operations Center "verify" button. Loaded only when the keys are present, so the shop runs normally without it.
import { createBlobStore } from './blobStore';
import type { DurableStore, DurableDoc, BackupFileInfo } from './types';

const PREFIX = 'shop_';
const BATCH = 300;

export const loadFirebaseConfig = (): { serviceAccount: any; bucket: string } | null => {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) return null;
  try {
    const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const serviceAccount = JSON.parse(text);
    const bucket = process.env.FIREBASE_STORAGE_BUCKET || `${serviceAccount.project_id}.firebasestorage.app`;
    return { serviceAccount, bucket };
  } catch { return null; }
};

export const createFirestoreStore = async (): Promise<{ store?: DurableStore; error?: string }> => {
  const cfg = loadFirebaseConfig();
  if (!cfg) return { error: 'FIREBASE_SERVICE_ACCOUNT is not set (or is not valid JSON/base64).' };
  try {
    const appName = 'firebase-admin';
    const admin: any = (await import(/* @vite-ignore */ appName)).default || (await import(/* @vite-ignore */ appName));
    const app = admin.apps?.length ? admin.app() : admin.initializeApp({ credential: admin.credential.cert(cfg.serviceAccount), storageBucket: cfg.bucket });
    const db = admin.firestore(app);
    const bucket = admin.storage(app).bucket(cfg.bucket);

    let bucketActive: boolean | null = null;
    const isBucketAvailable = async (): Promise<boolean> => {
      if (bucketActive !== null) return bucketActive;
      try {
        const [exists] = await bucket.exists();
        bucketActive = Boolean(exists);
        if (!bucketActive) {
          console.warn(`[firestoreStore] Firebase Cloud Storage bucket "${cfg.bucket}" is not created yet. Database records (Firestore) will sync smoothly; photo and remote file backups will be skipped until Storage is enabled in Firebase Console.`);
        }
        return bucketActive;
      } catch (err: any) {
        bucketActive = false;
        console.warn(`[firestoreStore] Firebase Cloud Storage bucket check failed: ${err?.message || err}. Skipping file storage.`);
        return false;
      }
    };


    const { putBlob, getBlob, listBlobInfo, listBlobs, delBlob } = createBlobStore(db, PREFIX);

    const store: DurableStore = {
      name: 'firestore',
      async putDocs(docs) {
        for (let i = 0; i < docs.length; i += BATCH) {
          const batch = db.batch();
          for (const d of docs.slice(i, i + BATCH)) {
            batch.set(db.collection(PREFIX + d.collection).doc(encodeURIComponent(d.id)), { id: d.id, json: d.json, hash: d.hash, updatedAt: d.updatedAt }, { merge: false });
          }
          await batch.commit();
        }
      },
      async deleteDocs(collection, ids) {
        for (let i = 0; i < ids.length; i += BATCH) {
          const batch = db.batch();
          for (const id of ids.slice(i, i + BATCH)) {
            batch.delete(db.collection(PREFIX + collection).doc(encodeURIComponent(id)));
          }
          await batch.commit();
        }
      },
      async getDocs(collection) {
        const snap = await db.collection(PREFIX + collection).get();
        return snap.docs.map((x: any) => ({ collection, id: x.data().id, json: x.data().json, hash: x.data().hash, updatedAt: x.data().updatedAt }));
      },
      async getDoc(collection, id) {
        const x = await db.collection(PREFIX + collection).doc(encodeURIComponent(id)).get();
        if (!x.exists) return null;
        const v = x.data();
        return { collection, id: v.id, json: v.json, hash: v.hash, updatedAt: v.updatedAt };
      },
      async countDocs(collection) {
        const snap = await db.collection(PREFIX + collection).count().get();
        // chunk parts are separate documents; they are rare (documents over 700 KB), so a few extra would only make the number a little high
        return Number(snap.data().count || 0);
      },
      // Photos and backup files: Cloud Storage when the bucket exists; otherwise they are kept in Firestore itself
      // (split into pieces under the 1 MB document limit), so the shop's photos and logo are NEVER left without a cloud copy.
      async putFile(name, data) {
        if (await isBucketAvailable()) {
          try { await bucket.file('photos/' + name).save(data, { resumable: false }); return; } catch (e: any) { console.warn('[firestoreStore] putFile:', e?.message || e); }
        }
        await putBlob('photos', name, data);
      },
      async getFile(name) {
        if (await isBucketAvailable()) {
          try { const [b] = await bucket.file('photos/' + name).download(); if (b) return b; } catch { /* try Firestore */ }
        }
        return getBlob('photos', name);
      },
      async listFiles() {
        const out = new Set<string>(await listBlobs('photos'));
        if (await isBucketAvailable()) {
          try { const [files] = await bucket.getFiles({ prefix: 'photos/' }); for (const f of files) out.add(String(f.name).slice(7)); } catch { /* Firestore list is enough */ }
        }
        return [...out];
      },
      async deleteFile(name) {
        if (await isBucketAvailable()) {
          try { await bucket.file('photos/' + name).delete({ ignoreNotFound: true }); } catch { /* ignore */ }
        }
        try { await delBlob('photos', name); } catch { /* ignore */ }
      },
      async putBackup(name, data) {
        if (await isBucketAvailable()) {
          try { await bucket.file('backups/' + name).save(data, { resumable: false }); return; } catch (e: any) { console.warn('[firestoreStore] putBackup:', e?.message || e); }
        }
        await putBlob('backups', name, data);
      },
      async getBackup(name) {
        if (await isBucketAvailable()) {
          try { const [b] = await bucket.file('backups/' + name).download(); if (b) return b; } catch { /* try Firestore */ }
        }
        return getBlob('backups', name);
      },
      async listBackups(): Promise<BackupFileInfo[]> {
        const out = new Map<string, BackupFileInfo>();
        for (const x of await listBlobInfo('backups')) out.set(x.name, x);
        if (await isBucketAvailable()) {
          try {
            const [files] = await bucket.getFiles({ prefix: 'backups/' });
            for (const f of files) { const n = String(f.name).slice(8); if (n) out.set(n, { name: n, size: Number(f.metadata?.size || 0), updatedAt: String(f.metadata?.updated || '') }); }
          } catch { /* Firestore list is enough */ }
        }
        return [...out.values()];
      },
      async deleteBackup(name) {
        if (await isBucketAvailable()) { try { await bucket.file('backups/' + name).delete({ ignoreNotFound: true }); } catch { /* ignore */ } }
        try { await delBlob('backups', name); } catch { /* ignore */ }
      }
    };
    return { store };
  } catch (e: any) {
    return { error: 'Firebase could not start: ' + String(e?.message || e).slice(0, 160) };
  }
};
