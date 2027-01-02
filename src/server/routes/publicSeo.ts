// Routes moved out of server.ts, unchanged (same paths, same order, same checks). See scripts/test_route_table.mjs.
import type express from 'express';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { SHOP } from '../../shopConfig.ts';
import { resolveCategories, itemCategoryId, itemMatchesCategory } from '../../data/categories.ts';
import { countProducts } from '../../utils/shopBackup.ts';
import { resolveProductSlug } from '../../utils/productSlug.ts';
import { categorySlugFor, findCategoryBySlug } from '../../utils/categorySlug.ts';
import { auditStoreSeo } from '../../utils/seoAudit.ts';
import { collectProductImageCandidates } from '../../utils/productImage.ts';
import { prioritizePromotionalItems } from '../../utils/pricing.ts';
import { cleanEmail } from '../../utils/email.ts';
import { deliveryFeeOf } from '../../utils/delivery.ts';
import { summarize as summarizeFeedback, publicReviews, summaryByProduct } from '../feedback.ts';
import {
  buildPublicProductPayload,
  resolveProductOgImageSource,
  resolvePublicOrigin,
  resolveSharedProductFromGroups
} from '../productMeta.ts';
import {
  buildGoogleShoppingFeedXml,
  buildLlmsTxt,
  buildRobotsTxt,
  buildSitemapXml,
  renderStorefrontOgBanner,
  resolveGoogleSiteVerification
} from '../seoEngine.ts';
import {
  downloadProductImageToDir,
  uploadOgImage,
  downloadOgImage
} from '../../db/supabaseStorage.ts';
import {
  PublicResponseCache,
  computePublicStoreVersion,
  sendCachedPublicResponse
} from '../publicResponseCache.ts';

export interface PublicSeoRouteDeps {
  shared: any;
  DATA_DIR: string;
  IMG_DIR: string;
  PUBLIC_ASSETS_ROOT: string;
  getDurableRef: () => any;
  ensureSupabaseHydrated: () => Promise<void>;
  requireRole: (...allowedRoles: Array<'owner' | 'service' | 'customer'>) => express.RequestHandler;
}

export function registerPublicSeoRoutes(app: express.Express, deps: PublicSeoRouteDeps) {
  const {
    shared,
    DATA_DIR,
    IMG_DIR,
    PUBLIC_ASSETS_ROOT,
    getDurableRef,
    ensureSupabaseHydrated,
    requireRole
  } = deps;

  const OG_CACHE_DIR = path.join(DATA_DIR, 'og-cache');
  const productPublicCache = new PublicResponseCache(256);
  const catalogPublicCache = new PublicResponseCache(64);
  const categoryPublicCache = new PublicResponseCache(64);
  const seoDocPublicCache = new PublicResponseCache(24);

  // Public optimized OpenGraph / social preview image for any shared product (no auth required, never falls back to shop logo)
  app.get('/api/og/product-image/:key', async (req, res) => {
    const rawKey = String(req.params.key || '').replace(/\.(?:jpe?g|png|webp)$/i, '');
    const hit = resolveSharedProductFromGroups(shared.groups as any[], rawKey);
    if (!hit) return res.status(404).set('Cache-Control', 'no-store').end();

    const candidates = collectProductImageCandidates(hit.product as any, { shopLogoUrl: shared.settings?.logoUrl });
    const source = await resolveProductOgImageSource(candidates, {
      imgDir: IMG_DIR,
      publicDir: PUBLIC_ASSETS_ROOT,
      fetchRemoteCachePhoto: async (name) => {
        const ok = await downloadProductImageToDir(name, IMG_DIR);
        if (!ok) await getDurableRef()?.fetchPhoto?.(name);
      }
    });
    if (!source) return res.status(404).set('Cache-Control', 'no-store').end();

    if (source.kind === 'external') {
      if (!/^https:\/\//i.test(source.url)) return res.status(404).set('Cache-Control', 'no-store').end();
      res.set('Cache-Control', 'public, max-age=3600');
      return res.redirect(302, source.url);
    }

    try {
      const safeCacheDir = path.resolve(OG_CACHE_DIR);
      const cachedName = `${source.key.replace(/[^a-f0-9]/gi, '').slice(0, 40) || 'img'}-800.jpg`;
      const cachedFile = path.resolve(safeCacheDir, cachedName);
      let outBuf: Buffer | null = null;
      if (cachedFile.startsWith(safeCacheDir + path.sep) && fs.existsSync(cachedFile)) {
        outBuf = await fs.promises.readFile(cachedFile);
      } else {
        outBuf = await downloadOgImage(cachedName, safeCacheDir);
      }
      if (!outBuf) {
        outBuf = await sharp(source.buffer)
          .rotate()
          .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
          .flatten({ background: '#ffffff' })
          .jpeg({ quality: 84, mozjpeg: true })
          .toBuffer();
        try {
          await fs.promises.mkdir(safeCacheDir, { recursive: true });
          if (cachedFile.startsWith(safeCacheDir + path.sep)) {
            await fs.promises.writeFile(cachedFile + '.tmp', outBuf);
            await fs.promises.rename(cachedFile + '.tmp', cachedFile);
          }
        } catch {
          /* non-fatal cache write */
        }
        void uploadOgImage(cachedName, outBuf, 'image/jpeg').catch(() => {});
      }
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(outBuf);
    } catch (err) {
      console.warn('[og-image] failed to optimize product preview image:', err);
      return res.status(404).set('Cache-Control', 'no-store').end();
    }
  });

  // Lightweight single-product reference code lookup for guest WhatsApp/Share messages.
  // Strictly limited to visible (non-hidden) products and never exposes owner secrets (costPrice/supplierNotes/internalCode).
  app.get('/api/public/product-share-code/:key', async (req, res) => {
    await ensureSupabaseHydrated();
    const rawKey = String(req.params.key || '').trim();
    if (!rawKey) {
      return res.status(404).set('Cache-Control', 'no-store').json({ ok: false });
    }
    const hit = resolveSharedProductFromGroups(shared.groups as any[], rawKey);
    if (!hit) {
      return res.status(404).set('Cache-Control', 'no-store').json({ ok: false });
    }
    const code = typeof (hit.product as any)?.code === 'string' ? String((hit.product as any).code).trim() : '';
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json({ ok: true, code });
  });

  // Public single-product lookup by clean slug, historical slug, or legacy ID (no auth required, excludes internal codes)
  app.get('/api/public/products/:key', async (req, res) => {
    await ensureSupabaseHydrated();
    const rawKey = String(req.params.key || '').trim();
    const cacheKey = rawKey.toLowerCase().slice(0, 160);
    const ver = computePublicStoreVersion(shared);
    if (cacheKey) {
      const cached = productPublicCache.get(ver, cacheKey);
      if (cached) {
        return sendCachedPublicResponse({
          req,
          res,
          cache: productPublicCache,
          payload: cached,
          isHit: true,
          browserMaxAgeSec: 30,
          cdnMaxAgeSec: 120,
          staleWhileRevalidateSec: 300
        });
      }
    }

    const hit = resolveSharedProductFromGroups(shared.groups as any[], rawKey);
    if (!hit) {
      return res.status(404).set('Cache-Control', 'no-store').json({ ok: false, error: 'Product not found' });
    }
    const pub = buildPublicProductPayload({
      product: hit.product,
      group: hit.group,
      canonicalSlug: hit.canonicalSlug,
      settings: shared.settings
    });
    const catId = itemCategoryId(hit.product as any, hit.group as any);
    const resolvedCats = resolveCategories(shared.settings || {});
    const catObj = resolvedCats.find((c) => c.id === catId && !c.hidden && !c.deleted);
    const ratingSummary = summarizeFeedback(shared.feedback || [], String(hit.product.id));
    const reviewList = publicReviews(shared.feedback || [], String(hit.product.id), undefined, 6).map((r) => ({
      id: r.id,
      author: r.name,
      rating: r.rating,
      comment: r.comment,
      createdAt: r.updatedAt || r.createdAt
    }));
    const body = JSON.stringify({
      ok: true,
      canonicalSlug: hit.canonicalSlug,
      redirected: hit.needsRedirect,
      product: {
        ...pub,
        ...(catObj ? { categoryName: catObj.name, categorySlug: categorySlugFor(catObj) } : {}),
        ...(ratingSummary.count > 0 ? { ratingAvg: ratingSummary.avg, ratingCount: ratingSummary.count } : {}),
        reviews: reviewList
      },
      categories: resolvedCats
        .filter((c) => !c.hidden && !c.deleted)
        .map((c) => ({ id: c.id, name: c.name, slug: categorySlugFor(c) })),
      shopName: String(shared.settings?.shopName || SHOP.shopName),
      location: String(shared.settings?.location || SHOP.location || ''),
      whatsapp: String(shared.settings?.whatsapp || ''),
      phone: String(shared.settings?.phone || ''),
      email: cleanEmail(shared.settings?.email || ''),
      facebookUrl: String(shared.settings?.facebookUrl || ''),
      instagramUrl: String(shared.settings?.instagramUrl || ''),
      tiktokUrl: String(shared.settings?.tiktokUrl || ''),
      deliveryFee: deliveryFeeOf(shared.settings),
      deliveryMinDays: typeof shared.settings?.seo?.deliveryMinDays === 'number' ? shared.settings.seo.deliveryMinDays : 1,
      deliveryMaxDays: typeof shared.settings?.seo?.deliveryMaxDays === 'number' ? shared.settings.seo.deliveryMaxDays : 4,
      returnDays: typeof shared.settings?.seo?.returnDays === 'number' ? shared.settings.seo.returnDays : 7
    });
    const payload = productPublicCache.set(
      ver,
      cacheKey || hit.canonicalSlug.toLowerCase(),
      body,
      'application/json; charset=utf-8'
    );
    return sendCachedPublicResponse({
      req,
      res,
      cache: productPublicCache,
      payload,
      isHit: false,
      browserMaxAgeSec: 30,
      cdnMaxAgeSec: 120,
      staleWhileRevalidateSec: 300
    });
  });

  // Public homepage/search catalog summary (no auth required, excludes internal codes & customer data)
  app.get('/api/public/catalog', async (req, res) => {
    await ensureSupabaseHydrated();
    const qRaw = String(req.query.q || '').trim().slice(0, 80);
    const qLower = qRaw.toLowerCase();
    const ver = computePublicStoreVersion(shared);
    const cacheKey = `q:${qLower}`;
    const cached = catalogPublicCache.get(ver, cacheKey);
    if (cached) {
      return sendCachedPublicResponse({
        req,
        res,
        cache: catalogPublicCache,
        payload: cached,
        isHit: true,
        browserMaxAgeSec: 30,
        cdnMaxAgeSec: 120,
        staleWhileRevalidateSec: 300
      });
    }

    const resolvedCats = resolveCategories(shared.settings || {}).filter((c) => !c.hidden && !c.deleted);
    const visiblePublicGroups = ((shared.groups as any[]) || []).filter((g) => g && !g.hidden && Array.isArray(g.items));
    const allProducts = visiblePublicGroups.flatMap((g) => g.items.filter((it: any) => it && !it.hidden));
    const ratings = summaryByProduct(shared.feedback || []);

    const entries: Array<{ product: any; group: any; slug: string }> = [];
    const seenSlugs = new Set<string>();
    for (const g of visiblePublicGroups) {
      for (const it of g.items || []) {
        if (!it || !it.id || it.hidden) continue;
        const slug = resolveProductSlug(it, allProducts);
        if (!slug || seenSlugs.has(slug)) continue;
        seenSlugs.add(slug);
        entries.push({ product: it, group: g, slug });
      }
    }

    const categories = resolvedCats.map((cat) => {
      const count =
        cat.id === 'new_arrivals'
          ? entries.length
          : entries.filter(({ product, group }) => itemMatchesCategory(product, group, cat.id)).length;
      return {
        id: cat.id,
        name: cat.name,
        slug: categorySlugFor(cat),
        description: cat.description || '',
        count
      };
    });

    const filtered = qLower
      ? entries.filter(({ product, group }) => {
          const hay = `${product.name || ''} ${product.description || ''} ${product.subcategory || ''} ${group?.name || ''}`.toLowerCase();
          return hay.includes(qLower);
        })
      : [...entries].sort((a, b) => {
          const stockA = a.product?.isOutOfStock ? 1 : 0;
          const stockB = b.product?.isOutOfStock ? 1 : 0;
          if (stockA !== stockB) return stockA - stockB;
          return Date.parse(String(b.product?.createdAt || 0)) - Date.parse(String(a.product?.createdAt || 0));
        });

    const products = filtered.slice(0, qLower ? 48 : 24).map(({ product, group, slug }) => {
      const pub = buildPublicProductPayload({
        product,
        group,
        canonicalSlug: slug,
        settings: shared.settings
      });
      const rating = ratings[String(product.id)];
      return {
        ...pub,
        ...(rating ? { ratingAvg: rating.avg, ratingCount: rating.count } : {})
      };
    });

    const body = JSON.stringify({
      ok: true,
      query: qRaw,
      totalProducts: entries.length,
      matchedCount: filtered.length,
      categories,
      products,
      shopName: String(shared.settings?.shopName || SHOP.shopName),
      location: String(shared.settings?.location || SHOP.location || ''),
      whatsapp: String(shared.settings?.whatsapp || ''),
      phone: String(shared.settings?.phone || ''),
      email: cleanEmail(shared.settings?.email || ''),
      deliveryFee: deliveryFeeOf(shared.settings),
      deliveryMinDays: typeof shared.settings?.seo?.deliveryMinDays === 'number' ? shared.settings.seo.deliveryMinDays : 1,
      deliveryMaxDays: typeof shared.settings?.seo?.deliveryMaxDays === 'number' ? shared.settings.seo.deliveryMaxDays : 4,
      returnDays: typeof shared.settings?.seo?.returnDays === 'number' ? shared.settings.seo.returnDays : 7
    });
    const payload = catalogPublicCache.set(ver, cacheKey, body, 'application/json; charset=utf-8');
    return sendCachedPublicResponse({
      req,
      res,
      cache: catalogPublicCache,
      payload,
      isHit: false,
      browserMaxAgeSec: 30,
      cdnMaxAgeSec: 120,
      staleWhileRevalidateSec: 300
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // Google Search, Bing, AI Search (/llms.txt), Sitemap, Robots, Shopping Feed & Category Public SEO Routes
  // ─────────────────────────────────────────────────────────────────────────────
  app.get('/robots.txt', async (req, res) => {
    await ensureSupabaseHydrated();
    const origin = resolvePublicOrigin(req, process.env.APP_URL, shared.settings);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600');
    return res.send(buildRobotsTxt(origin));
  });

  app.get('/llms.txt', async (req, res) => {
    await ensureSupabaseHydrated();
    const origin = resolvePublicOrigin(req, process.env.APP_URL, shared.settings);
    const ver = computePublicStoreVersion(shared);
    const cacheKey = `llms:${origin}`;
    const cached = seoDocPublicCache.get(ver, cacheKey);
    if (cached) {
      return sendCachedPublicResponse({
        req,
        res,
        cache: seoDocPublicCache,
        payload: cached,
        isHit: true,
        browserMaxAgeSec: 300,
        cdnMaxAgeSec: 600,
        staleWhileRevalidateSec: 1800
      });
    }
    const md = buildLlmsTxt({
      origin,
      groups: (shared.groups as any[]) || [],
      settings: shared.settings,
      feedback: shared.feedback || []
    });
    const payload = seoDocPublicCache.set(ver, cacheKey, md, 'text/markdown; charset=utf-8');
    return sendCachedPublicResponse({
      req,
      res,
      cache: seoDocPublicCache,
      payload,
      isHit: false,
      browserMaxAgeSec: 300,
      cdnMaxAgeSec: 600,
      staleWhileRevalidateSec: 1800
    });
  });

  app.get('/sitemap.xml', async (req, res) => {
    await ensureSupabaseHydrated();
    const origin = resolvePublicOrigin(req, process.env.APP_URL, shared.settings);
    const ver = computePublicStoreVersion(shared);
    const cacheKey = `sitemap:${origin}`;
    const cached = seoDocPublicCache.get(ver, cacheKey);
    if (cached) {
      return sendCachedPublicResponse({
        req,
        res,
        cache: seoDocPublicCache,
        payload: cached,
        isHit: true,
        browserMaxAgeSec: 300,
        cdnMaxAgeSec: 600,
        staleWhileRevalidateSec: 1800
      });
    }
    const xml = buildSitemapXml({
      origin,
      groups: (shared.groups as any[]) || [],
      settings: shared.settings,
      imgDir: IMG_DIR,
      publicDir: PUBLIC_ASSETS_ROOT
    });
    const payload = seoDocPublicCache.set(ver, cacheKey, xml, 'application/xml; charset=utf-8');
    return sendCachedPublicResponse({
      req,
      res,
      cache: seoDocPublicCache,
      payload,
      isHit: false,
      browserMaxAgeSec: 300,
      cdnMaxAgeSec: 600,
      staleWhileRevalidateSec: 1800
    });
  });

  app.get('/feeds/google-shopping.xml', async (req, res) => {
    await ensureSupabaseHydrated();
    const origin = resolvePublicOrigin(req, process.env.APP_URL, shared.settings);
    const ver = computePublicStoreVersion(shared);
    const cacheKey = `shopping:${origin}`;
    const cached = seoDocPublicCache.get(ver, cacheKey);
    if (cached) {
      return sendCachedPublicResponse({
        req,
        res,
        cache: seoDocPublicCache,
        payload: cached,
        isHit: true,
        browserMaxAgeSec: 300,
        cdnMaxAgeSec: 600,
        staleWhileRevalidateSec: 1800
      });
    }
    const xml = buildGoogleShoppingFeedXml({
      origin,
      groups: (shared.groups as any[]) || [],
      settings: shared.settings,
      imgDir: IMG_DIR,
      publicDir: PUBLIC_ASSETS_ROOT
    });
    const payload = seoDocPublicCache.set(ver, cacheKey, xml, 'application/xml; charset=utf-8');
    return sendCachedPublicResponse({
      req,
      res,
      cache: seoDocPublicCache,
      payload,
      isHit: false,
      browserMaxAgeSec: 300,
      cdnMaxAgeSec: 600,
      staleWhileRevalidateSec: 1800
    });
  });

  let cachedStorefrontBanner: { key: string; buffer: Buffer } | null = null;
  app.get('/api/og/storefront.jpg', async (_req, res) => {
    await ensureSupabaseHydrated();
    const productsCount = countProducts(shared.groups as any[]);
    const cacheKey = `logo-v4:${shared.sv}:${productsCount}:${String(shared.settings?.shopName || '')}:${String(shared.settings?.homeBannerUrl || '')}`;
    try {
      if (!cachedStorefrontBanner || cachedStorefrontBanner.key !== cacheKey) {
        const buf = await renderStorefrontOgBanner({
          settings: shared.settings,
          productsCount,
          deps: {
            imgDir: IMG_DIR,
            publicDir: PUBLIC_ASSETS_ROOT,
            fetchRemoteCachePhoto: async (name) => {
              const ok = await downloadProductImageToDir(name, IMG_DIR);
              if (!ok) await getDurableRef()?.fetchPhoto?.(name);
            }
          }
        });
        cachedStorefrontBanner = { key: cacheKey, buffer: buf };
      }
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=1800');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(cachedStorefrontBanner.buffer);
    } catch (err) {
      console.warn('[og-storefront] banner render failed:', err);
      return res.status(404).set('Cache-Control', 'no-store').end();
    }
  });

  app.get('/api/og/category-image/:slug', async (req, res) => {
    await ensureSupabaseHydrated();
    const rawSlug = String(req.params.slug || '').replace(/\.(?:jpe?g|png|webp)$/i, '');
    const categories = resolveCategories(shared.settings || {});
    const catHit = findCategoryBySlug(categories, rawSlug);
    if (catHit) {
      const visibleGroups = ((shared.groups as any[]) || []).filter((g) => g && !g.hidden && Array.isArray(g.items));
      const allItems = visibleGroups.flatMap((g) => g.items.filter((it: any) => it && !it.hidden));
      for (const g of visibleGroups) {
        for (const it of g.items || []) {
          if (!it || !it.id || it.hidden) continue;
          if (catHit.category.id !== 'new_arrivals' && !itemMatchesCategory(it, g, catHit.category.id)) continue;
          const candidates = collectProductImageCandidates(it, { shopLogoUrl: shared.settings?.logoUrl });
          if (candidates.length > 0) {
            const prodSlug = resolveProductSlug(it, allItems);
            if (prodSlug) {
              res.set('Cache-Control', 'public, max-age=1800');
              return res.redirect(302, `/api/og/product-image/${encodeURIComponent(prodSlug)}.jpg`);
            }
          }
        }
      }
    }
    res.set('Cache-Control', 'public, max-age=1800');
    return res.redirect(302, '/api/og/storefront.jpg?v=4');
  });

  // Public category catalog payload for `/category/:slug` landing pages (no auth required, excludes internal codes)
  app.get('/api/public/categories/:slug', async (req, res) => {
    await ensureSupabaseHydrated();
    const rawSlug = String(req.params.slug || '').trim();
    const cacheKey = rawSlug.toLowerCase().slice(0, 120);
    const ver = computePublicStoreVersion(shared);
    if (cacheKey) {
      const cached = categoryPublicCache.get(ver, cacheKey);
      if (cached) {
        return sendCachedPublicResponse({
          req,
          res,
          cache: categoryPublicCache,
          payload: cached,
          isHit: true,
          browserMaxAgeSec: 30,
          cdnMaxAgeSec: 120,
          staleWhileRevalidateSec: 300
        });
      }
    }

    const categories = resolveCategories(shared.settings || {});
    const hit = findCategoryBySlug(categories, rawSlug);
    if (!hit) {
      return res.status(404).set('Cache-Control', 'no-store').json({ ok: false, error: 'Category not found' });
    }
    const visibleGroups = ((shared.groups as any[]) || []).filter((g) => g && !g.hidden && Array.isArray(g.items));
    const allProducts = visibleGroups.flatMap((g) => g.items.filter((it: any) => it && !it.hidden));
    const ratings = summaryByProduct(shared.feedback || []);
    const matched: Array<{ product: any; group: any; slug: string }> = [];
    for (const g of visibleGroups) {
      for (const it of g.items || []) {
        if (!it || !it.id || it.hidden) continue;
        if (hit.category.id !== 'new_arrivals' && !itemMatchesCategory(it, g, hit.category.id)) continue;
        matched.push({ product: it, group: g, slug: resolveProductSlug(it, allProducts) });
      }
    }
    const ordered =
      hit.category.id === 'new_arrivals'
        ? matched.sort((a, b) => Date.parse(String(b.product?.createdAt || 0)) - Date.parse(String(a.product?.createdAt || 0))).slice(0, 48)
        : matched;

    const products = prioritizePromotionalItems(
      ordered.map(({ product, group, slug }) => {
        const pub = buildPublicProductPayload({
          product,
          group,
          canonicalSlug: slug,
          settings: shared.settings
        });
        const rating = ratings[String(product.id)];
        return {
          ...pub,
          ...(rating ? { ratingAvg: rating.avg, ratingCount: rating.count } : {})
        };
      }),
      (p) => Boolean(p.onSale),
      (p) => Boolean(p.isOutOfStock)
    );

    const body = JSON.stringify({
      ok: true,
      canonicalSlug: hit.canonicalSlug,
      redirected: hit.needsRedirect,
      category: {
        id: hit.category.id,
        name: hit.category.name,
        slug: hit.canonicalSlug,
        description: hit.category.description || '',
        subcategories: hit.category.subcategories || []
      },
      categories: categories
        .filter((c) => !c.hidden && !c.deleted)
        .map((c) => ({ id: c.id, name: c.name, slug: categorySlugFor(c) })),
      products,
      shopName: String(shared.settings?.shopName || SHOP.shopName),
      location: String(shared.settings?.location || ''),
      whatsapp: String(shared.settings?.whatsapp || ''),
      phone: String(shared.settings?.phone || ''),
      email: cleanEmail(shared.settings?.email || ''),
      deliveryFee: deliveryFeeOf(shared.settings),
      deliveryMinDays: typeof shared.settings?.seo?.deliveryMinDays === 'number' ? shared.settings.seo.deliveryMinDays : 1,
      deliveryMaxDays: typeof shared.settings?.seo?.deliveryMaxDays === 'number' ? shared.settings.seo.deliveryMaxDays : 4,
      returnDays: typeof shared.settings?.seo?.returnDays === 'number' ? shared.settings.seo.returnDays : 7
    });
    const payload = categoryPublicCache.set(
      ver,
      cacheKey || hit.canonicalSlug.toLowerCase(),
      body,
      'application/json; charset=utf-8'
    );
    return sendCachedPublicResponse({
      req,
      res,
      cache: categoryPublicCache,
      payload,
      isHit: false,
      browserMaxAgeSec: 30,
      cdnMaxAgeSec: 120,
      staleWhileRevalidateSec: 300
    });
  });

  // Owner Only: Live SEO Readiness & Catalog Audit endpoint
  app.get('/api/owner/seo/audit', requireRole('owner'), async (req, res) => {
    await ensureSupabaseHydrated();
    const origin = resolvePublicOrigin(req, process.env.APP_URL, shared.settings);
    const appUrl = String(process.env.APP_URL || '').trim();
    const reviewCountsByProduct = summaryByProduct(shared.feedback || []);
    const report = auditStoreSeo({
      groups: (shared.groups as any[]) || [],
      settings: shared.settings,
      origin,
      appUrl,
      reviewCountsByProduct
    });
    const categoriesCount = resolveCategories(shared.settings || {}).filter((c) => !c.hidden && !c.deleted).length;
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true,
      origin,
      appUrl,
      gscVerified: Boolean(resolveGoogleSiteVerification(shared.settings)),
      categoriesCount,
      endpoints: {
        robots: `${origin}/robots.txt`,
        llmsTxt: `${origin}/llms.txt`,
        sitemap: `${origin}/sitemap.xml`,
        shoppingFeed: `${origin}/feeds/google-shopping.xml`,
        storefrontOg: `${origin}/api/og/storefront.jpg?v=4`
      },
      report
    });
  });
}
