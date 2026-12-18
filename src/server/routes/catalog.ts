// Routes moved out of server.ts, unchanged (same paths, same order, same checks). See scripts/test_route_table.mjs.
import { trashPhotoNames, catalogEntry, diffDeleted } from '../../ops/trash.ts';
import type { ServerSession } from '../sessionTypes.ts';
import { assignProductCodes } from '../../utils/productCode.ts';
import { assignProductSlugs } from '../../utils/productSlug.ts';
import { RESET_COUNTDOWN_SECONDS, countProducts, mergePieces, catalogChecksum } from '../../utils/shopBackup';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { isSupabaseConfigured, sanitizeErr } from '../../db/supabaseAdmin.ts';
import { flushPendingImageUploads, deleteProductImages } from '../../db/supabaseStorage.ts';
import { syncCatalogToSupabase } from '../../db/supabaseRepo.ts';

import type { CatalogResetRoutesDeps } from '../routeTypes.ts';
export type { CatalogResetRoutesDeps };

export function registerCatalogResetRoutes(app: any, deps: CatalogResetRoutesDeps): void {
  const { requireRole, shared, trash, flushShared, flushSharedAsync, IMG_DIR, broadcastRealtimeSync, externalizePhotos } = deps;
  const saveDiskAsync = async (): Promise<boolean> =>
    typeof flushSharedAsync === 'function' ? await flushSharedAsync() : Boolean(flushShared());
  // ─────────────────────────────────────────────────────────────────────────────
  // Delete ALL products (Owner Only)
  // Removes every product and its photo files for good. Orders, customers and store
  // settings are not touched. The server itself enforces the 60-second wait, so the
  // button cannot be skipped by calling the API directly.
  // ─────────────────────────────────────────────────────────────────────────────
  const RESET_ARM_MAX_AGE_MS = 15 * 60 * 1000; // an armed delete expires after 15 minutes
  const resetArmed = new Map<string, number>(); // owner session token -> time the countdown started

  app.post('/api/reset/start', requireRole('owner'), (req: any, res: any) => {
    const now = Date.now();
    for (const [tok, ts] of resetArmed) {
      if (now - ts > RESET_ARM_MAX_AGE_MS) resetArmed.delete(tok);
    }
    const session = (req as any).session as ServerSession;
    resetArmed.set(session.token, now);
    res.json({ ok: true, requiredSeconds: RESET_COUNTDOWN_SECONDS });
  });

  app.post('/api/reset/cancel', requireRole('owner'), (req: any, res: any) => {
    resetArmed.delete(((req as any).session as ServerSession).token);
    res.json({ ok: true });
  });

  // Photo files still needed by something that is NOT being deleted (store logo / banner, order history)
  const photosStillInUse = (): Set<string> => {
    const keep = new Set<string>();
    const text = JSON.stringify([shared.settings || {}, shared.orders || []]);
    for (const m of text.matchAll(/\/api\/img\/([a-f0-9]{40}\.(?:jpg|png|webp|gif))/g)) keep.add(m[1]);
    for (const n of trashPhotoNames(trash.all())) keep.add(n); // photos of things in the recycle bin stay until they are deleted forever
    return keep;
  };

  app.post('/api/reset', requireRole('owner'), async (req: any, res: any) => {
    const session = (req as any).session as ServerSession;
    const startedAt = resetArmed.get(session.token);
    const now = Date.now();
    if (!startedAt) {
      return res.status(403).json({ ok: false, error: 'Start the 60-second delete timer first.' });
    }
    const elapsedMs = now - startedAt;
    if (elapsedMs > RESET_ARM_MAX_AGE_MS) {
      resetArmed.delete(session.token);
      return res.status(403).json({ ok: false, error: 'The delete timer expired. Please start it again.' });
    }
    if (elapsedMs < RESET_COUNTDOWN_SECONDS * 1000) {
      const left = Math.ceil((RESET_COUNTDOWN_SECONDS * 1000 - elapsedMs) / 1000);
      return res.status(403).json({ ok: false, error: `Please wait ${left} more seconds before deleting.` });
    }
    resetArmed.delete(session.token);

    const before = Array.isArray(shared.groups) ? shared.groups : [];
    const prevGv = shared.gv;
    const productsDeleted = countProducts(before as any);
    const groupsDeleted = before.length;

    const trashEntry = catalogEntry(before as any, 'owner');
    shared.groups = [];
    shared.gv++;
    // Save the empty catalog to disk BEFORE removing photo files, so a crash can never leave
    // products on disk whose photos are already gone.
    if (!(await saveDiskAsync())) {
      shared.groups = before;
      shared.gv = prevGv;
      return res.status(500).json({ ok: false, error: 'Could not save the empty catalog to disk. Nothing was deleted.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await syncCatalogToSupabase([], shared.gv);
      } catch (err) {
        console.warn('[supabase] /api/reset syncCatalogToSupabase failed:', sanitizeErr(err));
        shared.groups = before;
        shared.gv = prevGv;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not clear the catalog right now. Nothing was deleted.' });
      }
    }
    if (trashEntry) void trash.add([trashEntry]); // the whole catalog goes to the recycle bin first

    let photosDeleted = 0;
    let photosKept = 0;
    const toDeleteFromStorage: string[] = [];
    try {
      const keep = photosStillInUse();
      for (const name of fs.existsSync(IMG_DIR) ? fs.readdirSync(IMG_DIR) : []) {
        if (keep.has(name)) { photosKept++; continue; }
        toDeleteFromStorage.push(name);
        try { fs.unlinkSync(path.join(IMG_DIR, name)); photosDeleted++; } catch { /* already gone */ }
      }
    } catch (e) {
      console.warn('Could not clean up photo files:', e);
    }
    if (isSupabaseConfigured() && toDeleteFromStorage.length > 0) {
      void deleteProductImages(toDeleteFromStorage).catch(() => {});
    }

    broadcastRealtimeSync({ gv: shared.gv, type: 'reset' });
    res.json({
      ok: true,
      gv: shared.gv,
      deleted: { products: productsDeleted, groups: groupsDeleted, photos: photosDeleted },
      photosKept,
      message: 'All products were removed from the shop. They are in the Recycle bin (Operations Center) and can be recovered.'
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Restore catalog from a backup file (Owner Only), uploaded in pieces
  // begin -> chunk (many) -> commit. Nothing changes until commit, and commit refuses to
  // apply anything that does not match the product count and checksum the browser expects.
  // ─────────────────────────────────────────────────────────────────────────────
  interface PendingRestore { token: string; groups: any[]; startedAt: number; products: number; seen: Set<number> }
  const pendingRestores = new Map<string, PendingRestore>();
  const RESTORE_MAX_AGE_MS = 30 * 60 * 1000;

  const purgeOldRestores = () => {
    const now = Date.now();
    for (const [id, r] of pendingRestores) if (now - r.startedAt > RESTORE_MAX_AGE_MS) pendingRestores.delete(id);
  };

  app.post('/api/restore/begin', requireRole('owner'), (req: any, res: any) => {
    purgeOldRestores();
    const session = (req as any).session as ServerSession;
    const id = crypto.randomBytes(12).toString('hex');
    pendingRestores.set(id, { token: session.token, groups: [], startedAt: Date.now(), products: 0, seen: new Set<number>() });
    res.json({ ok: true, id });
  });

  app.post('/api/restore/chunk', requireRole('owner'), (req: any, res: any) => {
    const session = (req as any).session as ServerSession;
    const r = pendingRestores.get(String(req.body?.id || ''));
    if (!r || r.token !== session.token) {
      return res.status(404).json({ ok: false, error: 'Restore session not found. Please start the restore again.' });
    }
    const pieces = req.body?.groups;
    if (!Array.isArray(pieces)) return res.status(400).json({ ok: false, error: 'groups must be an array' });
    // The phone may send the same piece again after a bad connection: a piece number already received is ignored
    const seq = Number.isInteger(req.body?.seq) ? Number(req.body.seq) : null;
    if (seq !== null) {
      if (r.seen.has(seq)) return res.json({ ok: true, products: r.products, duplicate: true });
      r.seen.add(seq);
    }
    // Photos inside the backup become normal photo files here, so nothing big is kept in memory or in the data file
    mergePieces(r.groups, externalizePhotos(pieces));
    r.products = countProducts(r.groups);
    res.json({ ok: true, products: r.products });
  });

  app.post('/api/restore/commit', requireRole('owner'), async (req: any, res: any) => {
    const session = (req as any).session as ServerSession;
    const id = String(req.body?.id || '');
    const r = pendingRestores.get(id);
    if (!r || r.token !== session.token) {
      return res.status(404).json({ ok: false, error: 'Restore session not found. Please start the restore again.' });
    }
    const expected = String(req.body?.checksum || '');
    const actual = catalogChecksum(r.groups);
    if (!expected || expected !== actual) {
      pendingRestores.delete(id);
      return res.status(409).json({
        ok: false,
        error: 'The uploaded data did not match the backup (some products were lost on the way). Nothing was changed. Please try again.'
      });
    }
    const previous = shared.groups;
    const prevGv = shared.gv;
    shared.groups = assignProductSlugs(assignProductCodes(r.groups as any).groups as any).groups;
    shared.gv++;
    if (!(await saveDiskAsync())) {
      shared.groups = previous;
      shared.gv = prevGv;
      pendingRestores.delete(id);
      return res.status(500).json({ ok: false, error: 'Could not save the restored products to disk. Nothing was changed.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await flushPendingImageUploads(15000);
        await syncCatalogToSupabase(shared.groups as any[], shared.gv);
      } catch (err) {
        console.warn('[supabase] /api/restore/commit syncCatalogToSupabase failed:', sanitizeErr(err));
        shared.groups = previous;
        shared.gv = prevGv;
        await saveDiskAsync();
        pendingRestores.delete(id);
        return res.status(500).json({ ok: false, error: 'Could not save the restored products right now. Nothing was changed.' });
      }
    }
    void trash.add(diffDeleted(previous as any, r.groups as any, 'owner'));
    pendingRestores.delete(id);
    broadcastRealtimeSync({ gv: shared.gv, type: 'groups' });
    res.json({ ok: true, gv: shared.gv, groups: r.groups.length, products: countProducts(r.groups), checksum: actual });
  });

}
