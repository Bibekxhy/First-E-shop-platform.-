// Customer profile photo: the customer adds / removes their own; the owner and managers (and the manager app) can see it.
import { MIME_OF, PHOTO_MAX_BYTES, sniffPhoto } from '../profilePhotos.ts';
import { shrinkPhoto, SHRINK_ALWAYS } from '../profilePhotoShrink.ts';
import { PROFILE_PHOTOS_ENABLED } from '../profilePhotoFlag.ts';
import { isSupabaseConfigured, sanitizeErr } from '../../db/supabaseAdmin.ts';
import { updateCustomerProfilePhotoMetaInSupabase } from '../../db/supabaseRepo.ts';
import { deleteProfilePhotoFromStorage, downloadProfilePhotoFromStorage, uploadProfilePhotoToStorage } from '../../db/supabaseStorage.ts';
import { enqueueSupabaseWrite } from '../../db/supabaseWriteQueue.ts';

export function registerProfilePhotoRoutes(app: any, deps: Record<string, any>): void {
  const { getSessionFromRequest, photoStore, profilePhotoVersionMap, shared, broadcastRealtimeSync } = deps;
  // the cloud copy of the photos (null when there is none); looked up when a request arrives, because it starts after the routes
  const cloud = (): any => deps.cloudPhotos?.() || null;
  // how often one customer may change their photo (a photo can be up to 10 MB): at most one every 10 seconds and 20 a day
  const changes = new Map<string, number[]>();
  const recent = (id: string): number[] => { const now = Date.now(); return (changes.get(id) || []).filter((t) => now - t < 86_400_000); };
  const mayChange = (id: string): boolean => { const list = recent(id); return !(list.length >= 20 || (list.length && Date.now() - list[list.length - 1] < 10_000)); };
  const undoChange = (id: string): void => { const l = changes.get(id); if (l?.length) l.pop(); };
  const noteChange = (id: string): void => { // only a photo that was really saved counts (a refused file does not use up the customer's turn)
    const list = recent(id); list.push(Date.now()); changes.set(id, list);
    if (changes.size > 5000) { const now = Date.now(); for (const [k, v] of changes) if (!v.some((t) => now - t < 86_400_000)) changes.delete(k); }
  };
  const SAFE_NUM_RE = /^(?=.*[A-Za-z0-9])[A-Za-z0-9_-]{1,40}$/;
  const customerPinMissing = (custNum: string): boolean => {
    const list = Array.isArray(shared?.customers) ? shared.customers : null;
    if (!list) return false;
    const acct = list.find((c: any) => c && c.customerNumber === custNum);
    return Boolean(acct && !acct.loginPinHash);
  };
  const numberFor = (req: any, sess: any): string | null => {
    const want = String(req.params.num || '').trim();
    if (!sess) return null;
    if (sess.role === 'customer') {
      const custNum = String(sess.customerNumber || '').trim();
      if (!SAFE_NUM_RE.test(custNum) || customerPinMissing(custNum)) return null;
      return want === 'me' || want === custNum ? custNum : null; // a customer only ever sees their own
    }
    if ((sess.role === 'owner' || sess.role === 'service') && want !== 'me' && SAFE_NUM_RE.test(want)) return want;
    return null;
  };

  app.get('/api/customers/:num/photo', async (req: any, res: any) => {
    if (deps.rejectIfBlacklistedSession?.(req, res)) return;
    if (!PROFILE_PHOTOS_ENABLED) return res.status(404).end(); // feature off: everyone shows the default avatar
    const n = numberFor(req, getSessionFromRequest(req));
    if (!n) return res.status(404).end();
    let p = photoStore.read(n);
    if (!p && isSupabaseConfigured()) {
      try {
        const buf = await downloadProfilePhotoFromStorage(n);
        if (buf) {
          const kind = sniffPhoto(buf);
          if (kind) {
            try { photoStore.save(n, buf); } catch { /* cache on disk best-effort */ }
            p = { kind, bytes: buf };
          }
        }
      } catch { /* fall back */ }
    }
    if (!p) { try { if (await cloud()?.fetchOne(n)) p = photoStore.read(n); } catch { /* none */ } } // after a wipe: fetched from the cloud copy on first use
    if (!p) return res.status(404).end();
    res.setHeader('Content-Type', MIME_OF[p.kind as keyof typeof MIME_OF]);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable'); // the address carries ?v= so a new photo is a new address
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.end(p.bytes);
  });

  app.get('/api/customers/me/photo-info', async (req: any, res: any) => {
    if (deps.rejectIfBlacklistedSession?.(req, res)) return;
    const sess = getSessionFromRequest(req);
    if (!sess || sess.role !== 'customer' || !sess.customerNumber) return res.status(401).json({ ok: false });
    if (customerPinMissing(String(sess.customerNumber))) return res.status(403).json({ ok: false, error: 'Please set your login password / PIN first.' });
    res.setHeader('Cache-Control', 'no-store');
    if (!PROFILE_PHOTOS_ENABLED) return res.json({ ok: true, v: 0, enabled: false }); // the page hides the photo card
    const cNum = String(sess.customerNumber);
    let v = photoStore.version(cNum);
    if (!v && profilePhotoVersionMap instanceof Map) {
      v = Number(profilePhotoVersionMap.get(cNum)) || 0;
    }
    if (!v && isSupabaseConfigured()) {
      try {
        const buf = await downloadProfilePhotoFromStorage(cNum);
        if (buf && sniffPhoto(buf)) {
          const saved = photoStore.save(cNum, buf);
          if (saved?.ok) v = saved.v;
          else v = 1;
          if (profilePhotoVersionMap instanceof Map) profilePhotoVersionMap.set(cNum, v);
        }
      } catch { /* none */ }
    }
    if (!v) { try { if (await cloud()?.fetchOne(cNum)) v = photoStore.version(cNum); } catch { /* none */ } }
    return res.json({ ok: true, v, enabled: true });
  });

  // body: { data: "<base64 of the original file>" } : the bytes are stored as they arrive
  app.put('/api/customers/me/photo', async (req: any, res: any) => {
    if (deps.rejectIfBlacklistedSession?.(req, res)) return;
    const sess = getSessionFromRequest(req);
    if (!sess || sess.role !== 'customer' || !sess.customerNumber) return res.status(401).json({ ok: false, error: 'Please sign in first.' });
    if (customerPinMissing(String(sess.customerNumber))) return res.status(403).json({ ok: false, error: 'Please set your login password / PIN first.' });
    if (!PROFILE_PHOTOS_ENABLED) return res.status(403).json({ ok: false, error: 'Profile photos are turned off.' });
    const raw = String(req.body?.data || '');
    if (!raw || raw.length > Math.ceil(PHOTO_MAX_BYTES * 1.4)) return res.status(400).json({ ok: false, error: 'The photo must be smaller than 10 MB.' });
    const bytes = Buffer.from(raw.replace(/^data:[^,]*,/, ''), 'base64');
    if (!sniffPhoto(bytes)) return res.status(400).json({ ok: false, error: 'Please choose a JPG, PNG, WebP or GIF picture.' });
    const cNum = String(sess.customerNumber);
    if (!mayChange(cNum)) return res.status(429).json({ ok: false, error: 'You are changing your photo too often. Please wait a little and try again.' }); // after the file checks, so a wrong file is answered as a wrong file
    noteChange(cNum); // the turn is taken now (two uploads at once must not both pass); given back below if nothing was saved
    // New photos are shrunk to 640 px by default (PROFILE_PHOTO_SHRINK=0 keeps originals as sent). Even then, a photo that would not
    // fit in the space left is shrunk instead of refused.
    let toSave: Buffer = bytes;
    if (SHRINK_ALWAYS) { const s = await shrinkPhoto(bytes); if (s) toSave = s; }
    let r = photoStore.save(cNum, toSave);
    if (!r.ok && r.full && toSave === bytes) { const s = await shrinkPhoto(bytes); if (s) { toSave = s; r = photoStore.save(cNum, toSave); } }
    if (!r.ok) { undoChange(cNum); return res.status(r.full ? 507 : 400).json({ ok: false, error: r.error }); }
    if (isSupabaseConfigured()) {
      try {
        const mime = MIME_OF[sniffPhoto(toSave) || 'jpeg'] || 'image/jpeg';
        const uploaded = await uploadProfilePhotoToStorage(cNum, toSave, mime);
        if (!uploaded) throw new Error('Storage upload failed');
        await updateCustomerProfilePhotoMetaInSupabase(cNum, r.v, `${cNum}.bin`);
      } catch (e) {
        console.error('[supabase] profile photo save failed:', sanitizeErr(e));
        undoChange(cNum);
        return res.status(500).json({ ok: false, error: 'Could not save your photo to the cloud right now. Please try again.' });
      }
    }
    if (profilePhotoVersionMap instanceof Map) profilePhotoVersionMap.set(cNum, r.v);
    void cloud()?.pushOne(cNum); // to the cloud copy now (a restart must not lose it); a failure is retried by the regular sync
    try { broadcastRealtimeSync?.({ type: 'profile_photo', customerNumber: cNum, v: r.v, targetCustomerNumbers: [cNum] }); } catch { /* best effort */ }
    return res.json({ ok: true, v: r.v });
  });

  app.delete('/api/customers/me/photo', async (req: any, res: any) => {
    if (deps.rejectIfBlacklistedSession?.(req, res)) return;
    const sess = getSessionFromRequest(req);
    if (!sess || sess.role !== 'customer' || !sess.customerNumber) return res.status(401).json({ ok: false, error: 'Please sign in first.' });
    if (customerPinMissing(String(sess.customerNumber))) return res.status(403).json({ ok: false, error: 'Please set your login password / PIN first.' });
    const cNum = String(sess.customerNumber);
    const hadLocal = Boolean(photoStore.version(cNum));
    const hadMap = Boolean(profilePhotoVersionMap instanceof Map && Number(profilePhotoVersionMap.get(cNum)) > 0);
    if (!hadLocal && !hadMap) {
      return res.json({ ok: true, v: 0 });
    }
    photoStore.remove(cNum);
    if (profilePhotoVersionMap instanceof Map) profilePhotoVersionMap.delete(cNum);
    if (isSupabaseConfigured()) {
      enqueueSupabaseWrite(
        `photo:delete:${cNum}`,
        async () => {
          await deleteProfilePhotoFromStorage(cNum);
          await updateCustomerProfilePhotoMetaInSupabase(cNum, 0, null);
        },
        { label: `delete profile photo ${cNum}` }
      );
    }
    void cloud()?.removed(cNum); // gone from the cloud copy too, so a restore cannot bring it back
    try { broadcastRealtimeSync?.({ type: 'profile_photo', customerNumber: cNum, v: 0, targetCustomerNumbers: [cNum] }); } catch { /* best effort */ }
    return res.json({ ok: true, v: 0 });
  });
  void shared;
}

