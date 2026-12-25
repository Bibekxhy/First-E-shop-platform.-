// Routes moved out of server.ts, unchanged (same paths, same order, same checks). See scripts/test_route_table.mjs.
import type express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import {
  trackPendingImageUpload,
  downloadProductImageToDir
} from '../../db/supabaseStorage.ts';

export interface MediaRouteDeps {
  DATA_DIR: string;
  shared: any;
  isShuttingDown: () => boolean;
  getDurableRef: () => any;
}

export function registerMediaRoutes(app: express.Express, deps: MediaRouteDeps) {
  const { DATA_DIR, shared, isShuttingDown, getDurableRef } = deps;

  // ── Photos live in their own cached files ──────────────────────────────────
  const IMG_DIR = path.join(DATA_DIR, 'img');
  const IMG_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
  const IMG_MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
  const DATA_IMG = /^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/;

  const IMG_CDN_BASE_URL = (() => {
    const raw = String(process.env.IMG_CDN_BASE_URL || '').trim().replace(/\/+$/, '');
    return /^https?:\/\/[^/\s]+/i.test(raw) ? raw : '';
  })();

  const LQIP_DIR = path.join(DATA_DIR, 'img-lqip');
  const lqipCache = new Map<string, string>();
  const pendingLqipBuilds = new Map<string, Promise<string | null>>();
  const pendingImgFetches = new Map<string, Promise<boolean>>();
  const pendingThumbBuilds = new Map<string, Promise<Buffer>>();

  const fileExistsAsync = (p: string): Promise<boolean> =>
    fs.promises.access(p, fs.constants.R_OK).then(() => true, () => false);

  const ensureLqipForImage = async (name: string, srcBuf?: Buffer): Promise<string | null> => {
    const key = `/api/img/${name}`;
    const cached = lqipCache.get(key);
    if (cached) return cached;
    const inflight = pendingLqipBuilds.get(name);
    if (inflight) return inflight;

    const task = (async () => {
      try {
        const stem = name.replace(/\.[^.]+$/, '');
        const lqipFile = path.resolve(LQIP_DIR, `${stem}.webp.b64`);
        const resolvedLqipDir = path.resolve(LQIP_DIR);
        const isSafePath = lqipFile.startsWith(resolvedLqipDir + path.sep);
        if (isSafePath && (await fileExistsAsync(lqipFile))) {
          const stored = (await fs.promises.readFile(lqipFile, 'utf8')).trim();
          if (stored.startsWith('data:image/webp;base64,')) {
            lqipCache.set(key, stored);
            return stored;
          }
        }
        const buf = srcBuf || (await fs.promises.readFile(path.join(IMG_DIR, name)));
        const tinyBuf = await sharp(buf)
          .rotate()
          .resize(20, 20, { fit: 'inside', withoutEnlargement: true })
          .blur(1.2)
          .webp({ quality: 28 })
          .toBuffer();
        const dataUri = `data:image/webp;base64,${tinyBuf.toString('base64')}`;
        lqipCache.set(key, dataUri);
        if (isSafePath) {
          try {
            await fs.promises.mkdir(LQIP_DIR, { recursive: true });
            const tmpFile = `${lqipFile}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
            await fs.promises.writeFile(tmpFile, dataUri, 'utf8');
            await fs.promises.rename(tmpFile, lqipFile);
          } catch { /* non-fatal lqip cache error */ }
        }
        return dataUri;
      } catch {
        return null;
      }
    })().finally(() => {
      pendingLqipBuilds.delete(name);
    });

    pendingLqipBuilds.set(name, task);
    return task;
  };

  const prebuildSingleImageAssets = async (name: string, srcBuf: Buffer): Promise<void> => {
    if (isShuttingDown()) return;
    const thumbDir = path.join(DATA_DIR, 'img-thumbs');
    const resolvedThumbDir = path.resolve(thumbDir);
    const stem = name.replace(/\.[^.]+$/, '');
    try {
      await fs.promises.mkdir(thumbDir, { recursive: true });
      for (const targetW of [320, 480] as const) {
        if (isShuttingDown()) return;
        const thumbFile = path.resolve(thumbDir, `${stem}-w${targetW}.webp`);
        if (!thumbFile.startsWith(resolvedThumbDir + path.sep)) continue;
        if (await fileExistsAsync(thumbFile)) continue;
        const outBuf = await sharp(srcBuf)
          .rotate()
          .resize(targetW, targetW, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 82 })
          .toBuffer();
        const tmpFile = `${thumbFile}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
        await fs.promises.writeFile(tmpFile, outBuf);
        await fs.promises.rename(tmpFile, thumbFile);
      }
      await ensureLqipForImage(name, srcBuf);
    } catch { /* non-fatal background asset generation */ }
  };

  const savePhoto = (value: string): string => {
    if (value.length < 2000) return value;
    const m = DATA_IMG.exec(value);
    if (!m) return value;
    try {
      const buf = Buffer.from(m[2], 'base64');
      if (!buf.length) return value;
      const name = `${crypto.createHash('sha1').update(buf).digest('hex')}.${IMG_EXT[m[1]]}`;
      const file = path.join(IMG_DIR, name);
      if (!fs.existsSync(file)) {
        fs.mkdirSync(IMG_DIR, { recursive: true });
        fs.writeFileSync(file + '.tmp', buf);
        fs.renameSync(file + '.tmp', file);
      }
      trackPendingImageUpload(name, buf, m[1]);
      setImmediate(() => {
        void prebuildSingleImageAssets(name, buf).catch(() => {});
      });
      return `/api/img/${name}`;
    } catch (e) {
      console.warn('Could not save photo file, keeping it inside the data:', e);
      return value;
    }
  };

  const externalizePhotos = (v: any): any => {
    if (typeof v === 'string') return v.startsWith('data:image/') ? savePhoto(v) : v;
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = externalizePhotos(v[i]); return v; }
    if (v && typeof v === 'object') { for (const k of Object.keys(v)) v[k] = externalizePhotos(v[k]); return v; }
    return v;
  };

  app.get('/api/img/:name', async (req, res) => {
    const name = String(req.params.name);
    const m = /^[a-f0-9]{40}\.(jpg|png|webp|gif)$/.exec(name);
    const file = path.join(IMG_DIR, name);
    if (!m) return res.status(404).end();
    // The photo is missing from this server's disk (for example after the host wiped it): fetch it back from Supabase/cloud once, then serve it.
    if (!(await fileExistsAsync(file))) {
      res.locals.__opsWarmup = true; // one-time cold-cache restore from cloud storage after a restart/redeploy
      let inflight = pendingImgFetches.get(name);
      if (!inflight) {
        inflight = (async () => {
          try { await downloadProductImageToDir(name, IMG_DIR); } catch { /* fallback below */ }
          if (!(await fileExistsAsync(file))) {
            try { await getDurableRef()?.fetchPhoto?.(name); } catch { /* falls through to 404 */ }
          }
          return fileExistsAsync(file);
        })().finally(() => {
          pendingImgFetches.delete(name);
        });
        pendingImgFetches.set(name, inflight);
      }
      const ok = await inflight;
      if (!ok) return res.status(404).set('Cache-Control', 'no-store').end();
    }
    const rawW = Number(req.query.w || 0);
    const targetW = rawW > 0 ? (rawW <= 360 ? 320 : rawW <= 560 ? 480 : 800) : 0;
    const wantsWebp = targetW > 0 && /\bimage\/webp\b/i.test(String(req.headers.accept || ''));
    const etag = `"img-${name}-${targetW || 'orig'}-${targetW > 0 ? (wantsWebp ? 'webp' : 'jpg') : 'raw'}"`;
    const applyImmutableImgHeaders = (contentType: string, varyAccept: boolean) => {
      res.set('Content-Type', contentType);
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
      res.set('CDN-Cache-Control', 'public, max-age=31536000, immutable');
      res.set('Cloudflare-CDN-Cache-Control', 'public, max-age=31536000, immutable');
      res.set('ETag', etag);
      res.set('Cross-Origin-Resource-Policy', 'cross-origin');
      res.set('Access-Control-Allow-Origin', '*');
      res.set('X-Content-Type-Options', 'nosniff');
      if (varyAccept) res.set('Vary', 'Accept');
    };
    if (req.headers['if-none-match'] === etag) {
      applyImmutableImgHeaders(
        targetW > 0 ? (wantsWebp ? 'image/webp' : 'image/jpeg') : IMG_MIME[m[1]],
        targetW > 0
      );
      return res.status(304).end();
    }
    if (targetW > 0) {
      try {
        const thumbDir = path.join(DATA_DIR, 'img-thumbs');
        const extOut = wantsWebp ? 'webp' : 'jpg';
        const thumbName = `${name.replace(/\.[^.]+$/, '')}-w${targetW}.${extOut}`;
        const thumbFile = path.resolve(thumbDir, thumbName);
        const isSafeThumbPath = thumbFile.startsWith(path.resolve(thumbDir) + path.sep);
        if (isSafeThumbPath && (await fileExistsAsync(thumbFile))) {
          applyImmutableImgHeaders(wantsWebp ? 'image/webp' : 'image/jpeg', true);
          return res.sendFile(thumbFile);
        }
        // Deduplicate concurrent cold-cache thumbnail builds so 100 simultaneous shoppers only invoke sharp once per image+size
        let buildPromise = pendingThumbBuilds.get(thumbName);
        if (!buildPromise) {
          buildPromise = (async () => {
            const srcBuf = await fs.promises.readFile(file);
            const pipeline = sharp(srcBuf).rotate().resize(targetW, targetW, { fit: 'inside', withoutEnlargement: true });
            const outBuf = wantsWebp
              ? await pipeline.webp({ quality: 82 }).toBuffer()
              : await pipeline.flatten({ background: '#ffffff' }).jpeg({ quality: 84, mozjpeg: true }).toBuffer();
            if (isSafeThumbPath) {
              try {
                await fs.promises.mkdir(thumbDir, { recursive: true });
                const tmpFile = `${thumbFile}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
                await fs.promises.writeFile(tmpFile, outBuf);
                await fs.promises.rename(tmpFile, thumbFile);
              } catch { /* non-fatal thumb cache error */ }
            }
            return outBuf;
          })().finally(() => {
            pendingThumbBuilds.delete(thumbName);
          });
          pendingThumbBuilds.set(thumbName, buildPromise);
        }
        const outBuf = await buildPromise;
        applyImmutableImgHeaders(wantsWebp ? 'image/webp' : 'image/jpeg', true);
        return res.send(outBuf);
      } catch { /* fall through to original file */ }
    }
    applyImmutableImgHeaders(IMG_MIME[m[1]], false);
    res.sendFile(file);
  });

  const collectCatalogLocalImageNames = (limit = 60): string[] => {
    const seen = new Set<string>();
    const addLocalImg = (url: unknown) => {
      if (typeof url !== 'string') return;
      const m = url.match(/^\/api\/img\/([a-f0-9]{16,64}\.(?:jpe?g|png|webp|gif))(?:[?#].*)?$/i);
      if (m && !seen.has(m[1])) seen.add(m[1]);
    };
    const groups = Array.isArray(shared.groups) ? shared.groups : [];
    for (const g of groups) {
      if (!g || !Array.isArray(g.items)) continue;
      for (const it of g.items) {
        if (!it || it.hidden) continue;
        addLocalImg(it.imageUrl);
        if (Array.isArray(it.images) && it.images[0]) addLocalImg(it.images[0]);
      }
    }
    const customCats = Array.isArray(shared.settings?.customCategories) ? shared.settings.customCategories : [];
    for (const cat of customCats) {
      addLocalImg(cat?.stickerUrl);
      if (Array.isArray(cat?.subcategories)) {
        for (const sub of cat.subcategories) addLocalImg(sub?.imageUrl);
      }
    }
    return Array.from(seen).slice(0, limit);
  };

  let thumbWarmupRunning = false;
  const warmCatalogThumbnails = async (): Promise<void> => {
    if (thumbWarmupRunning || isShuttingDown()) return;
    thumbWarmupRunning = true;
    try {
      const thumbDir = path.join(DATA_DIR, 'img-thumbs');
      const resolvedThumbDir = path.resolve(thumbDir);
      const targets = collectCatalogLocalImageNames(60);
      if (targets.length === 0) return;
      await fs.promises.mkdir(thumbDir, { recursive: true });

      for (const name of targets) {
        if (isShuttingDown()) break;
        const srcFile = path.join(IMG_DIR, name);
        if (!(await fileExistsAsync(srcFile))) continue;
        let srcBuf: Buffer | null = null;
        const stem = name.replace(/\.[^.]+$/, '');

        for (const targetW of [320, 480] as const) {
          if (isShuttingDown()) break;
          const thumbName = `${stem}-w${targetW}.webp`;
          const thumbFile = path.resolve(thumbDir, thumbName);
          if (!thumbFile.startsWith(resolvedThumbDir + path.sep)) continue;
          if (await fileExistsAsync(thumbFile)) continue;
          if (pendingThumbBuilds.has(thumbName)) continue;

          try {
            if (!srcBuf) srcBuf = await fs.promises.readFile(srcFile);
            const outBuf = await sharp(srcBuf)
              .rotate()
              .resize(targetW, targetW, { fit: 'inside', withoutEnlargement: true })
              .webp({ quality: 82 })
              .toBuffer();
            const tmpFile = `${thumbFile}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
            await fs.promises.writeFile(tmpFile, outBuf);
            await fs.promises.rename(tmpFile, thumbFile);
          } catch { /* non-fatal background warmup error */ }

          await new Promise((r) => setImmediate(r));
        }

        if (!isShuttingDown() && !lqipCache.has(`/api/img/${name}`)) {
          try {
            if (!srcBuf) srcBuf = await fs.promises.readFile(srcFile);
            await ensureLqipForImage(name, srcBuf);
          } catch { /* non-fatal lqip warmup error */ }
          await new Promise((r) => setImmediate(r));
        }
      }
    } finally {
      thumbWarmupRunning = false;
    }
  };

  return {
    IMG_DIR,
    IMG_EXT,
    DATA_IMG,
    IMG_CDN_BASE_URL,
    lqipCache,
    ensureLqipForImage,
    savePhoto,
    externalizePhotos,
    collectCatalogLocalImageNames,
    warmCatalogThumbnails
  };
}
