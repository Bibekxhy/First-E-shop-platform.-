import fs from 'node:fs';
import path from 'node:path';
import { requireSupabaseAdmin, isSupabaseConfigured, sanitizeErr } from './supabaseAdmin.ts';

export const PRODUCT_IMAGES_BUCKET = 'product-images';
export const OG_CACHE_BUCKET = 'og-cache';
export const PROFILE_PHOTOS_BUCKET = 'profile-photos';
export const OPS_BACKUPS_BUCKET = 'ops-backups';

const SAFE_IMG_NAME_RE = /^[a-f0-9]{40}\.(jpg|png|webp|gif)$/i;
const SAFE_OG_NAME_RE = /^[A-Za-z0-9._-]{1,120}\.(jpg|jpeg|png|webp)$/i;
const SAFE_CUST_NUM_RE = /^[A-Za-z0-9_-]{3,40}$/;

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif'
};

export function isValidProductImageName(name: string): boolean {
  return SAFE_IMG_NAME_RE.test(String(name || ''));
}

export function isValidOgImageName(name: string): boolean {
  const s = String(name || '');
  return SAFE_OG_NAME_RE.test(s) && !s.includes('..');
}

export function isValidCustomerNumber(num: string): boolean {
  return SAFE_CUST_NUM_RE.test(String(num || ''));
}

/** Ensures a file path stays strictly inside `baseDir`. Returns null on invalid or escaping paths. */
export function resolveWithinDir(baseDir: string, fileName: string): string | null {
  if (!baseDir || !fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) {
    return null;
  }
  const base = path.resolve(baseDir);
  const target = path.resolve(base, fileName);
  if (target === base || !target.startsWith(base + path.sep)) return null;
  return target;
}

function mimeForFileName(name: string, fallback = 'application/octet-stream'): string {
  const m = /\.([a-z0-9]+)$/i.exec(name);
  if (!m) return fallback;
  return MIME_BY_EXT[m[1].toLowerCase()] || fallback;
}

function writeAtomicWithinDir(dir: string, name: string, bytes: Buffer): boolean {
  const target = resolveWithinDir(dir, name);
  if (!target) return false;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, bytes);
  fs.renameSync(tmp, target);
  return true;
}

// ---------------------------------------------------------------------------
// Pending background image uploads registered from synchronous savePhoto()
// ---------------------------------------------------------------------------
const inFlightImgUploads = new Map<string, Promise<void>>();
const recentImgErrors: string[] = [];

async function uploadToBucket(
  bucket: string,
  objectName: string,
  buf: Buffer,
  contentType: string,
  opts: { cacheControl?: string; upsert?: boolean } = {}
): Promise<boolean> {
  if (!isSupabaseConfigured()) return true;
  const sb = requireSupabaseAdmin();
  const { error } = await sb.storage.from(bucket).upload(objectName, buf, {
    contentType,
    cacheControl: opts.cacheControl || '3600',
    upsert: Boolean(opts.upsert)
  });
  if (error) {
    const msg = error.message || '';
    if (!opts.upsert && /already exists|duplicate|409/i.test(msg)) {
      return true;
    }
    throw new Error(`storage upload(${bucket}/${objectName}): ${sanitizeErr(error)}`);
  }
  return true;
}

async function downloadFromBucket(bucket: string, objectName: string): Promise<Buffer | null> {
  if (!isSupabaseConfigured()) return null;
  const sb = requireSupabaseAdmin();
  const { data, error } = await sb.storage.from(bucket).download(objectName);
  if (error || !data) return null;
  const ab = await data.arrayBuffer();
  const buf = Buffer.from(ab);
  return buf.length > 0 ? buf : null;
}

export function trackPendingImageUpload(name: string, buf: Buffer, mimeType?: string): void {
  if (!isSupabaseConfigured() || !isValidProductImageName(name)) return;
  if (inFlightImgUploads.has(name)) return;
  const contentType = mimeType && mimeType.startsWith('image/') ? mimeType : mimeForFileName(name, 'image/jpeg');
  const copy = Buffer.from(buf);
  const task = uploadToBucket(PRODUCT_IMAGES_BUCKET, name, copy, contentType, {
    cacheControl: '31536000',
    upsert: false
  })
    .then(() => undefined)
    .catch((err) => {
      const msg = sanitizeErr(err);
      recentImgErrors.push(msg);
      if (recentImgErrors.length > 20) recentImgErrors.shift();
      console.warn('[supabase-storage] pending image upload failed:', msg);
    })
    .finally(() => {
      inFlightImgUploads.delete(name);
    });
  inFlightImgUploads.set(name, task);
}

export async function flushPendingImageUploads(timeoutMs = 15000): Promise<{ waited: number; failed: number }> {
  const pending = [...inFlightImgUploads.values()];
  if (pending.length === 0) return { waited: 0, failed: 0 };
  let failed = 0;
  const wrapped = pending.map((p) => p.catch(() => { failed++; }));
  const timer = new Promise<void>((resolve) => {
    const t = setTimeout(resolve, timeoutMs);
    t.unref?.();
  });
  await Promise.race([Promise.allSettled(wrapped), timer]);
  return { waited: pending.length, failed };
}

export async function uploadProductImageNow(name: string, buf: Buffer, mimeType?: string): Promise<boolean> {
  if (!isValidProductImageName(name)) return false;
  if (!isSupabaseConfigured()) return true;
  const contentType = mimeType && mimeType.startsWith('image/') ? mimeType : mimeForFileName(name, 'image/jpeg');
  return uploadToBucket(PRODUCT_IMAGES_BUCKET, name, buf, contentType, {
    cacheControl: '31536000',
    upsert: false
  });
}

export async function downloadProductImageToDir(name: string, imgDir?: string): Promise<Buffer | null> {
  if (!isValidProductImageName(name)) return null;
  if (imgDir) {
    const local = resolveWithinDir(imgDir, name);
    if (local && fs.existsSync(local)) {
      try {
        const b = fs.readFileSync(local);
        if (b.length > 0) return b;
      } catch { /* fallback to bucket */ }
    }
  }
  const buf = await downloadFromBucket(PRODUCT_IMAGES_BUCKET, name);
  if (!buf) return null;
  if (imgDir) {
    try {
      writeAtomicWithinDir(imgDir, name, buf);
    } catch { /* non-fatal local cache failure */ }
  }
  return buf;
}

export async function deleteProductImages(names: string[]): Promise<number> {
  const valid = names.filter((n) => isValidProductImageName(n));
  if (!valid.length || !isSupabaseConfigured()) return 0;
  const sb = requireSupabaseAdmin();
  let deleted = 0;
  for (let i = 0; i < valid.length; i += 100) {
    const chunk = valid.slice(i, i + 100);
    const { data, error } = await sb.storage.from(PRODUCT_IMAGES_BUCKET).remove(chunk);
    if (!error && Array.isArray(data)) deleted += data.length;
  }
  return deleted;
}

// ---------------------------------------------------------------------------
// OG Cache Bucket
// ---------------------------------------------------------------------------
export async function uploadOgImage(name: string, buf: Buffer, mimeType = 'image/jpeg'): Promise<boolean> {
  if (!isValidOgImageName(name)) return false;
  if (!isSupabaseConfigured()) return true;
  return uploadToBucket(OG_CACHE_BUCKET, name, buf, mimeType, {
    cacheControl: '86400',
    upsert: true
  });
}

export async function downloadOgImage(name: string, cacheDir?: string): Promise<Buffer | null> {
  if (!isValidOgImageName(name)) return null;
  if (cacheDir) {
    const local = resolveWithinDir(cacheDir, name);
    if (local && fs.existsSync(local)) {
      try {
        const b = fs.readFileSync(local);
        if (b.length > 0) return b;
      } catch { /* fallback to bucket */ }
    }
  }
  const buf = await downloadFromBucket(OG_CACHE_BUCKET, name);
  if (!buf) return null;
  if (cacheDir) {
    try {
      writeAtomicWithinDir(cacheDir, name, buf);
    } catch { /* best effort */ }
  }
  return buf;
}

// ---------------------------------------------------------------------------
// Profile Photos Bucket (<customerNumber>.bin)
// ---------------------------------------------------------------------------
export async function uploadProfilePhotoToStorage(customerNumber: string, buf: Buffer, mimeType: string): Promise<boolean> {
  if (!isValidCustomerNumber(customerNumber)) return false;
  if (!isSupabaseConfigured()) return true;
  return uploadToBucket(PROFILE_PHOTOS_BUCKET, `${customerNumber}.bin`, buf, mimeType || 'image/jpeg', {
    cacheControl: '3600',
    upsert: true
  });
}

export async function downloadProfilePhotoFromStorage(customerNumber: string): Promise<Buffer | null> {
  if (!isValidCustomerNumber(customerNumber)) return null;
  return downloadFromBucket(PROFILE_PHOTOS_BUCKET, `${customerNumber}.bin`);
}

export async function deleteProfilePhotoFromStorage(customerNumber: string): Promise<boolean> {
  if (!isValidCustomerNumber(customerNumber)) return false;
  if (!isSupabaseConfigured()) return true;
  const sb = requireSupabaseAdmin();
  const { error } = await sb.storage.from(PROFILE_PHOTOS_BUCKET).remove([`${customerNumber}.bin`]);
  if (error) {
    console.warn('[supabase-storage] profile photo delete failed:', sanitizeErr(error));
    return false;
  }
  return true;
}

export function getRecentStorageErrors(): string[] {
  return [...recentImgErrors];
}
