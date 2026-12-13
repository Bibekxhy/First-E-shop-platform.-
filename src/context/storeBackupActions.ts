// Client-side shop backup export, chunked server restore, and photo optimization helpers extracted from StoreContext.tsx.

import type { CustomerOrder, CustomerProfile, ProductGroup, ProductItem, StoreSettings } from '../types/store';
import { shrinkDataUrl } from '../utils/image';
import {
  BACKUP_FORMAT_VERSION,
  buildBackupBlob,
  catalogChecksum,
  countProducts,
  parseBackupText,
  splitIntoPieces,
  type BackupStats
} from '../utils/shopBackup';
import { STORAGE_KEYS, sanitizeProductGroups } from './storeSanitizers';

export async function photoLinkToDataUrl(link: string): Promise<string | null> {
  // Retry transient network failures before counting a photo as missing
  let resp: Response | null = null;
  for (let attempt = 0; attempt < 3 && !resp; attempt++) {
    try {
      const r = await fetch(link);
      if (r.ok) resp = r;
      else if (r.status === 404) return null;
    } catch { /* retry */ }
    if (!resp) await new Promise((res) => setTimeout(res, 500 * (attempt + 1)));
  }
  if (!resp) return null;
  const blob = await resp.blob();
  return new Promise<string>((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result));
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(blob);
  });
}

export async function runExportShopDataBackup(params: {
  groups: ProductGroup[];
  orders: CustomerOrder[];
  currentCustomer: CustomerProfile | null;
  savedCustomers: CustomerProfile[];
  settings: StoreSettings;
  onProgress?: (done: number, total: number) => void;
}): Promise<(BackupStats & { url?: string; fileName?: string }) | null> {
  const { groups, orders, currentCustomer, savedCustomers, settings, onProgress } = params;
  try {
    const { blob, stats } = await buildBackupBlob({
      groups,
      header: {
        app: 'Nepali Clothing Shop',
        formatVersion: BACKUP_FORMAT_VERSION,
        exportedAt: new Date().toISOString(),
        shopName: settings.shopName,
        metadata: {
          productGroupsCount: groups.length,
          productItemsCount: countProducts(groups),
          ordersCount: orders.length,
          savedCustomersCount: savedCustomers.length
        }
      },
      extras: { orders, currentCustomer, savedCustomers, settings },
      photoToDataUrl: photoLinkToDataUrl,
      onProgress
    });

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const fileName = `nepal_shop_backup_${new Date().toISOString().slice(0, 10)}_${Date.now()}.json`;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15 * 60_000);
    return { ...stats, url, fileName };
  } catch (err) {
    console.error('Failed to export shop data backup:', err);
    return null;
  }
}

export async function runShrinkExistingPhotos(params: {
  groups: ProductGroup[];
  settings: StoreSettings;
  updateAuthoritativeGroups: (next: ProductGroup[]) => void;
  updateSettings: (partial: Partial<StoreSettings>) => void;
}): Promise<{ count: number; beforeKB: number; afterKB: number }> {
  const { groups, settings, updateAuthoritativeGroups, updateSettings } = params;
  let before = 0;
  let after = 0;
  let count = 0;
  const cache = new Map<string, string>();
  const shrink = async (url: string | undefined, opts?: { maxDim?: number; keepPng?: boolean }) => {
    if (!url) return url;
    const isLink = url.startsWith('/api/img/');
    if (!isLink && (!url.startsWith('data:image/') || url.length < 200 * 1024)) return url;
    const key = `${opts?.maxDim || 900}|${url}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    let src = url;
    if (isLink) {
      try {
        const blob = await (await fetch(url)).blob();
        if (blob.size < 150 * 1024) { cache.set(key, url); return url; }
        src = await new Promise<string>((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => res(String(fr.result));
          fr.onerror = () => rej(fr.error);
          fr.readAsDataURL(blob);
        });
      } catch { return url; }
    }
    const out = await shrinkDataUrl(src, opts);
    if (out !== src) { before += src.length; after += out.length; count++; }
    const result = out === src ? url : out;
    cache.set(key, result);
    return result;
  };

  const nextGroups: ProductGroup[] = [];
  for (const g of groups) {
    const items: ProductItem[] = [];
    for (const it of g.items || []) {
      const imageUrl = (await shrink(it.imageUrl)) || it.imageUrl;
      const images = Array.isArray(it.images) ? await Promise.all(it.images.map(async (u) => (await shrink(u)) || u)) : it.images;
      items.push({ ...it, imageUrl, images });
    }
    nextGroups.push({ ...g, items });
  }
  if (count > 0) updateAuthoritativeGroups(nextGroups);

  const logoUrl = await shrink(settings.logoUrl, { maxDim: 512, keepPng: true });
  const homeBannerUrl = await shrink(settings.homeBannerUrl, { maxDim: 1400 });
  if (logoUrl !== settings.logoUrl || homeBannerUrl !== settings.homeBannerUrl) {
    updateSettings({ logoUrl, homeBannerUrl });
  }
  return { count, beforeKB: Math.round((before * 0.75) / 1024), afterKB: Math.round((after * 0.75) / 1024) };
}

export async function runRestoreShopDataBackup(params: {
  jsonText: string;
  onProgress?: (done: number, total: number) => void;
  options?: { ignoreChecksumMismatch?: boolean; onStage?: (label: string, percent: number) => void };
  syncHeaders: () => Record<string, string>;
  updateAuthoritativeGroups: (next: ProductGroup[]) => void;
  getSyncState: () => { groupsTimer: ReturnType<typeof setTimeout> | null; gv: number; polling: boolean; groupsJson: string };
  syncPoll: () => Promise<void>;
}) {
  const { jsonText, onProgress, options, syncHeaders, updateAuthoritativeGroups, getSyncState, syncPoll } = params;
  const stage = (label: string, percent: number) => { try { options?.onStage?.(label, percent); } catch { /* display only */ } };
  stage('Reading the backup file', 5);
  const parsed = parseBackupText(jsonText);
  if (!parsed) {
    return { success: false, error: 'This file is not a shop backup. Please choose a file made with "Download Backup".' };
  }
  try {
    const restoredGroups = sanitizeProductGroups(parsed.groups);
    const checksum = catalogChecksum(restoredGroups);
    const total = countProducts(restoredGroups);
    const counts = { products: total, groups: restoredGroups.length };

    if (parsed.recordedChecksum && parsed.recordedChecksum !== catalogChecksum(parsed.groups) && !options?.ignoreChecksumMismatch) {
      return {
        success: false,
        needsConfirm: true,
        error: 'This backup file was changed or damaged after it was downloaded, so the products may not match the original.'
      };
    }

    const applyLocally = () => {
      try { localStorage.setItem(STORAGE_KEYS.CLEARED_FLAG, 'true'); } catch { /* ignore */ }
      updateAuthoritativeGroups(restoredGroups);
    };

    const callServer = async (url: string, payload: unknown) => {
      let last: { ok: boolean; status: number; body: any } = { ok: false, status: 0, body: {} };
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const r = await fetch(url, { method: 'POST', headers: syncHeaders(), body: JSON.stringify(payload) });
          const body = await r.json().catch(() => ({} as any));
          last = { ok: r.ok && body?.ok !== false, status: r.status, body };
          if (last.ok || [400, 401, 403, 404, 409, 413].includes(r.status)) return last;
        } catch {
          last = { ok: false, status: 0, body: {} };
        }
        await new Promise((res) => setTimeout(res, 700 * (attempt + 1)));
      }
      return last;
    };
    const whyFailed = (r: { status: number; body: any }) =>
      r.body?.error
        ? String(r.body.error)
        : r.status === 404 || r.status === 405
        ? 'The shop server is still running an OLD version without the restore feature. Please stop and run the app again (restart the server), then try again.'
        : r.status === 0
        ? 'No internet connection to the shop server.'
        : r.status === 413
        ? 'The file part was too large for the server.'
        : `Server answered with error ${r.status}.`;

    stage('Connecting to the shop server', 10);
    const begin = await callServer('/api/restore/begin', {});
    if (begin.status === 0) {
      applyLocally();
      return { success: true, counts, verified: true, localOnly: true, photosMissing: parsed.photosMissing };
    }
    if (begin.status === 401 || begin.status === 403) {
      return { success: false, error: 'Please sign in as the owner to restore a backup.' };
    }
    if (!begin.ok) return { success: false, error: `The server could not start the restore. Nothing was changed. ${whyFailed(begin)}` };
    const id = begin.body.id;

    const batches = splitIntoPieces(restoredGroups, 3_000_000);
    let sent = 0;
    stage(`Sending products to the shop (0 of ${total})`, 15);
    for (let seq = 0; seq < batches.length; seq++) {
      const batch = batches[seq];
      const r = await callServer('/api/restore/chunk', { id, seq, groups: batch });
      if (!r.ok) {
        return { success: false, error: `Uploading the products failed part-way (${sent} of ${total} sent). Nothing was changed - please try again. ${whyFailed(r)}` };
      }
      sent += batch.reduce((n, g) => n + g.items.length, 0);
      onProgress?.(Math.min(sent, total), total);
      stage(`Sending products to the shop (${Math.min(sent, total)} of ${total})`, 15 + Math.round((Math.min(sent, total) / Math.max(total, 1)) * 60));
    }

    stage('Switching the new products on', 80);
    const commit = await callServer('/api/restore/commit', { id, checksum });
    if (!commit.ok) {
      return { success: false, error: `The server did not accept the restore. Nothing was changed. ${whyFailed(commit)}` };
    }

    try { localStorage.setItem(STORAGE_KEYS.CLEARED_FLAG, 'true'); } catch { /* ignore */ }
    stage('Loading the restored products', 90);
    const s = getSyncState();
    if (s.groupsTimer) { clearTimeout(s.groupsTimer); s.groupsTimer = null; }
    s.gv = -1;
    s.polling = false;
    await syncPoll();

    stage('Checking every name and price', 96);
    let verified = false;
    try {
      verified = catalogChecksum(JSON.parse(getSyncState().groupsJson || '[]')) === checksum;
    } catch { /* leave unverified */ }
    return { success: true, counts, verified, photosMissing: parsed.photosMissing };
  } catch (err) {
    console.error('Failed to restore shop data backup:', err);
    return { success: false, error: 'The restore failed. Nothing was changed. Please try again.' };
  }
}
