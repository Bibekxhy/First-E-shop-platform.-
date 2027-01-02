import type express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import net from 'node:net';
import crypto from 'node:crypto';
import { computePrice } from '../utils/pricing.ts';
import { itemCategoryId } from '../data/categories.ts';
import { SHOP } from '../shopConfig.ts';
import { collectProductImageCandidates } from '../utils/productImage.ts';
import {
  findProductBySlugOrId,
  normalizeSlugSegment,
  resolveProductSlug,
  type SlugGroupLike,
  type SlugProductLike
} from '../utils/productSlug.ts';

export interface ProductReviewSnippet {
  author: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface ProductShareMeta {
  productId: string;
  slug: string;
  title: string;
  ogTitle: string;
  productName: string;
  description: string;
  canonicalUrl: string;
  origin: string;
  imageUrl: string;
  additionalImages?: string[];
  imageWidth?: number;
  imageHeight?: number;
  imageType?: string;
  siteName: string;
  priceAmount: number;
  originalAmount: number;
  onSale: boolean;
  currency: 'NPR';
  availability: 'in stock' | 'out of stock';
  schemaAvailability: 'https://schema.org/InStock' | 'https://schema.org/OutOfStock';
  brand: string;
  category: string;
  categoryName?: string;
  categorySlug?: string;
  sizes?: string[];
  deliveryFee?: number;
  deliveryMinDays?: number;
  deliveryMaxDays?: number;
  returnDays?: number;
  ratingAvg?: number;
  ratingCount?: number;
  reviews?: ProductReviewSnippet[];
  googleSiteVerification?: string;
  bingSiteVerification?: string;
  color?: string;
}

const HOST_HEADER_RE = /^[a-zA-Z0-9._-]+(?::\d{1,5})?$/;

export const escapeHtmlAttr = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const isPrivateOrLocalHostname = (hostname: string): boolean => {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host === '::1' || host.endsWith('.localhost') || host.endsWith('.local')) {
    return true;
  }
  const ipKind = net.isIP(host);
  if (ipKind === 4) {
    const [a, b] = host.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
  if (ipKind === 6) {
    if (host === '::1' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
      return true;
    }
    return false;
  }
  return false;
};

export const sanitizeExternalImageUrl = (rawUrl: unknown): string => {
  const s = String(rawUrl ?? '').trim();
  if (!/^https:\/\//i.test(s)) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' || isPrivateOrLocalHostname(u.hostname)) return '';
    return u.toString();
  } catch {
    return '';
  }
};

const LOOPBACK_HOST_RE = /^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/i;
const TRUSTED_PLATFORM_HOST_RE =
  /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:run\.app|ai\.studio|aistudio\.google\.com|onrender\.com)(?::\d{1,5})?$/i;
const PREVIEW_PLATFORM_HOST_RE =
  /^(?:ais-(?:dev|pre)-[^.]+\..+|.+\.aistudio\.google\.com(?::\d{1,5})?)$/i;

export const isPreviewPlatformHost = (host: string): boolean => {
  const clean = String(host || '').trim().toLowerCase();
  if (!clean) return false;
  return PREVIEW_PLATFORM_HOST_RE.test(clean);
};

const parseOriginUrl = (raw: unknown): URL | null => {
  const s = String(raw ?? '').trim();
  if (!s || /example\.com/i.test(s)) return null;
  const withScheme = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    if (!HOST_HEADER_RE.test(u.host)) return null;
    return u;
  } catch {
    return null;
  }
};

const parseHostEntry = (raw: unknown): string => {
  const s = String(raw ?? '').trim();
  if (!s || /example\.com/i.test(s)) return '';
  if (HOST_HEADER_RE.test(s)) return s.toLowerCase();
  const u = parseOriginUrl(s);
  return u ? u.host.toLowerCase() : '';
};

const parseCustomDomainList = (raw: unknown): string[] => {
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
    ? raw.split(/[\s,;]+/)
    : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const h = parseHostEntry(item);
    if (!h || seen.has(h) || LOOPBACK_HOST_RE.test(h)) continue;
    seen.add(h);
    out.push(h);
  }
  return out;
};

const collectConfiguredOrigins = (
  envAppUrl?: string,
  settings?: any,
  env: Record<string, string | undefined> = process.env
) => {
  const ownerCanonical = parseOriginUrl(settings?.seo?.canonicalBaseUrl);
  const envPublicSite = parseOriginUrl(env?.PUBLIC_SITE_URL);
  const envApp = parseOriginUrl(envAppUrl);

  const ownerCustomHosts = parseCustomDomainList(settings?.seo?.customDomains);
  const envCustomHosts = parseCustomDomainList(env?.CUSTOM_DOMAINS);

  const customHosts = new Set<string>();
  if (ownerCanonical && !isPreviewPlatformHost(ownerCanonical.host)) {
    customHosts.add(ownerCanonical.host.toLowerCase());
  }
  if (envPublicSite && !isPreviewPlatformHost(envPublicSite.host)) {
    customHosts.add(envPublicSite.host.toLowerCase());
  }
  for (const h of ownerCustomHosts) customHosts.add(h);
  for (const h of envCustomHosts) customHosts.add(h);

  const allAllowedHosts = new Set<string>(customHosts);
  if (ownerCanonical) allAllowedHosts.add(ownerCanonical.host.toLowerCase());
  if (envPublicSite) allAllowedHosts.add(envPublicSite.host.toLowerCase());
  if (envApp) allAllowedHosts.add(envApp.host.toLowerCase());

  return {
    ownerCanonical,
    envPublicSite,
    envApp,
    ownerCustomHosts,
    envCustomHosts,
    customHosts,
    allAllowedHosts
  };
};

const resolveShopConfiguredOrigin = (): URL | null => {
  const raw = String(SHOP.siteUrl || '').trim();
  if (!raw || /example\.com/i.test(raw)) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : null;
  } catch {
    return null;
  }
};

export const isTrustedPublicHost = (
  host: string,
  configuredHost: string | Iterable<string> = ''
): boolean => {
  const clean = String(host || '').trim().toLowerCase();
  if (!clean || !HOST_HEADER_RE.test(clean)) return false;
  if (typeof configuredHost === 'string') {
    if (configuredHost && clean === configuredHost.toLowerCase()) return true;
  } else if (configuredHost) {
    for (const candidate of configuredHost) {
      if (candidate && clean === String(candidate).trim().toLowerCase()) return true;
    }
  }
  const shopOrigin = resolveShopConfiguredOrigin();
  if (shopOrigin && clean === shopOrigin.host.toLowerCase()) return true;
  if (LOOPBACK_HOST_RE.test(clean)) return true;
  if (TRUSTED_PLATFORM_HOST_RE.test(clean)) return true;
  return false;
};

/**
 * Resolves the trusted request host (`host:port`) without trusting arbitrary client-injected
 * `X-Forwarded-Host` values. Accepts `X-Forwarded-Host` only when `trust proxy` is enabled on
 * the Express app AND the forwarded host matches a configured custom domain (Owner Hub SEO or
 * hosting env `PUBLIC_SITE_URL`/`CUSTOM_DOMAINS`/`APP_URL`) or a trusted platform domain.
 */
export const resolveTrustedRequestHost = (
  req: Pick<express.Request, 'get'> & { app?: any },
  envAppUrl = process.env.APP_URL,
  settings?: any,
  env: Record<string, string | undefined> = process.env
): string => {
  const cfg = collectConfiguredOrigins(envAppUrl, settings, env);
  const preferredConfiguredHost =
    cfg.ownerCanonical?.host.toLowerCase() ||
    cfg.envPublicSite?.host.toLowerCase() ||
    cfg.ownerCustomHosts[0] ||
    cfg.envCustomHosts[0] ||
    cfg.envApp?.host.toLowerCase() ||
    '';

  const trustProxy = Boolean(req?.app?.get?.('trust proxy'));
  const xfh = String(req.get('x-forwarded-host') || '')
    .split(',')[0]
    .trim();
  const directHost = String(req.get('host') || '')
    .split(',')[0]
    .trim();

  if (trustProxy && xfh && isTrustedPublicHost(xfh, cfg.allAllowedHosts)) {
    return xfh.toLowerCase();
  }
  if (HOST_HEADER_RE.test(directHost)) {
    if (process.env.NODE_ENV === 'production' && !isTrustedPublicHost(directHost, cfg.allAllowedHosts)) {
      if (preferredConfiguredHost) return preferredConfiguredHost;
      const shopOrigin = resolveShopConfiguredOrigin();
      if (shopOrigin) return shopOrigin.host.toLowerCase();
    }
    return directHost.toLowerCase();
  }
  if (preferredConfiguredHost) return preferredConfiguredHost;
  const shopOrigin = resolveShopConfiguredOrigin();
  return shopOrigin ? shopOrigin.host.toLowerCase() : 'localhost:3000';
};

/**
 * Resolves the canonical public origin for SSR OG/canonical URLs, sitemaps, payment callbacks,
 * and security e-mail links.
 *
 * Custom Domain Precedence (Live-Shop-First):
 * 1. Live Owner Hub `settings.seo.canonicalBaseUrl` (stored in live database, never reset by republish)
 * 2. Hosting env `PUBLIC_SITE_URL`
 * 3. Live trusted request host if it matches a configured custom domain (`settings.seo.customDomains` or `CUSTOM_DOMAINS`)
 * 4. First configured custom domain (`settings.seo.customDomains` or `CUSTOM_DOMAINS`) over AI Studio preview `APP_URL`
 * 5. Hosting env `APP_URL` (when valid and not overridden by a custom domain above)
 * 6. Trusted request host (`resolveTrustedRequestHost`, rejecting spoofed `X-Forwarded-Host`)
 */
export const resolvePublicOrigin = (
  req: Pick<express.Request, 'get' | 'protocol' | 'secure'> & { app?: any },
  envAppUrl = process.env.APP_URL,
  settings?: any,
  env: Record<string, string | undefined> = process.env
): string => {
  const cfg = collectConfiguredOrigins(envAppUrl, settings, env);

  // 1. Live Owner Hub canonical custom domain
  if (cfg.ownerCanonical && !isPreviewPlatformHost(cfg.ownerCanonical.host)) {
    return cfg.ownerCanonical.origin;
  }

  // 2. Hosting PUBLIC_SITE_URL
  if (cfg.envPublicSite && !isPreviewPlatformHost(cfg.envPublicSite.host)) {
    return cfg.envPublicSite.origin;
  }

  // 3. Active incoming request matches one of the configured custom domains
  const safeHost = resolveTrustedRequestHost(req, envAppUrl, settings, env);
  const trustProxy = Boolean(req?.app?.get?.('trust proxy'));
  const forwardedProto = trustProxy
    ? String(req.get('x-forwarded-proto') || '')
        .split(',')[0]
        .trim()
        .toLowerCase()
    : '';
  const rawProto = forwardedProto || (req.secure ? 'https' : String(req.protocol || 'http').toLowerCase());
  const safeProto =
    rawProto === 'https' || (!LOOPBACK_HOST_RE.test(safeHost) && rawProto !== 'http')
      ? 'https'
      : 'http';

  if (cfg.customHosts.has(safeHost.toLowerCase())) {
    return `${safeProto}://${safeHost}`;
  }

  // 4. Configured custom domain list beats empty or AI Studio preview APP_URL
  const firstCustomHost = cfg.ownerCustomHosts[0] || cfg.envCustomHosts[0] || '';
  if (firstCustomHost && (!cfg.envApp || isPreviewPlatformHost(cfg.envApp.host))) {
    return `https://${firstCustomHost}`;
  }

  // 5. Explicit APP_URL
  if (cfg.envApp) {
    return cfg.envApp.origin;
  }

  // 6. Trusted request host fallback
  return `${safeProto}://${safeHost}`;
};

export const formatNprNumber = (amount: number): string => {
  const clean = Math.max(0, Math.round(Number(amount) || 0));
  return clean.toLocaleString('en-US');
};

export interface ImageResolutionDeps {
  imgDir: string;
  publicDir: string;
  fetchRemoteCachePhoto?: (name: string) => Promise<void> | void;
}

const DATA_IMAGE_RE = /^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i;

/**
 * Resolves the best reachable product image buffer/URL from the candidate list,
 * prioritizing the primary/front image and skipping any missing or logo URLs.
 */
export async function resolveProductOgImageSource(
  candidates: string[],
  deps: ImageResolutionDeps
): Promise<
  | { kind: 'buffer'; buffer: Buffer; key: string }
  | { kind: 'external'; url: string }
  | null
> {
  const safeImgDir = path.resolve(deps.imgDir);
  const safeAssetsDir = path.resolve(deps.publicDir, 'assets');

  for (const raw of candidates) {
    // 1. Locally stored /api/img/<sha1>.<ext> photo
    const imgMatch = /^\/api\/img\/([a-f0-9]{40}\.(?:jpg|png|webp|gif))$/i.exec(raw);
    if (imgMatch) {
      const fileName = imgMatch[1].toLowerCase();
      const target = path.resolve(safeImgDir, fileName);
      if (target.startsWith(safeImgDir + path.sep)) {
        if (!fs.existsSync(target) && deps.fetchRemoteCachePhoto) {
          try {
            await deps.fetchRemoteCachePhoto(fileName);
          } catch {
            /* ignore fetch fallback error */
          }
        }
        if (fs.existsSync(target)) {
          try {
            const buf = fs.readFileSync(target);
            if (buf.length > 0) {
              return { kind: 'buffer', buffer: buf, key: fileName.replace(/\.[^.]+$/, '') };
            }
          } catch {
            /* try next candidate */
          }
        }
      }
      continue;
    }

    // 2. Inline data:image/... URI (still valid product image, must convert to HTTPS image endpoint for crawlers)
    const dataMatch = DATA_IMAGE_RE.exec(raw);
    if (dataMatch) {
      try {
        const buf = Buffer.from(dataMatch[2], 'base64');
        if (buf.length > 0) {
          const hash = crypto.createHash('sha1').update(buf).digest('hex');
          return { kind: 'buffer', buffer: buf, key: hash };
        }
      } catch {
        /* try next candidate */
      }
      continue;
    }

    // 3. Non-logo local /assets/... product file
    if (raw.startsWith('/assets/')) {
      const rel = raw.slice('/assets/'.length).split('?')[0];
      const target = path.resolve(safeAssetsDir, rel);
      if (target.startsWith(safeAssetsDir + path.sep) && fs.existsSync(target)) {
        try {
          const buf = fs.readFileSync(target);
          if (buf.length > 0) {
            const hash = crypto.createHash('sha1').update(buf).digest('hex');
            return { kind: 'buffer', buffer: buf, key: hash };
          }
        } catch {
          /* try next candidate */
        }
      }
      continue;
    }

    // 4. Public HTTPS product image URL (SSRF-safe)
    const externalUrl = sanitizeExternalImageUrl(raw);
    if (externalUrl) {
      return { kind: 'external', url: externalUrl };
    }
  }

  return null;
}

/**
 * Checks synchronously whether at least one candidate image is currently usable for OG tags
 * (without triggering async compression yet) so `og:image` points to a real working URL.
 */
export function selectProductOgImageUrl(
  product: any,
  canonicalSlug: string,
  origin: string,
  settings: any,
  deps: Pick<ImageResolutionDeps, 'imgDir' | 'publicDir'>
): { imageUrl: string; isOptimizedLocal: boolean } {
  const candidates = collectProductImageCandidates(product, { shopLogoUrl: settings?.logoUrl });
  const safeImgDir = path.resolve(deps.imgDir);
  const safeAssetsDir = path.resolve(deps.publicDir, 'assets');

  for (const raw of candidates) {
    const imgMatch = /^\/api\/img\/([a-f0-9]{40}\.(?:jpg|png|webp|gif))$/i.exec(raw);
    if (imgMatch) {
      const target = path.resolve(safeImgDir, imgMatch[1].toLowerCase());
      if (target.startsWith(safeImgDir + path.sep)) {
        return {
          imageUrl: `${origin}/api/og/product-image/${encodeURIComponent(canonicalSlug)}.jpg`,
          isOptimizedLocal: true
        };
      }
    }

    if (DATA_IMAGE_RE.test(raw)) {
      return {
        imageUrl: `${origin}/api/og/product-image/${encodeURIComponent(canonicalSlug)}.jpg`,
        isOptimizedLocal: true
      };
    }

    if (raw.startsWith('/assets/')) {
      const rel = raw.slice('/assets/'.length).split('?')[0];
      const target = path.resolve(safeAssetsDir, rel);
      if (target.startsWith(safeAssetsDir + path.sep) && fs.existsSync(target)) {
        return {
          imageUrl: `${origin}/api/og/product-image/${encodeURIComponent(canonicalSlug)}.jpg`,
          isOptimizedLocal: true
        };
      }
    }

    const externalUrl = sanitizeExternalImageUrl(raw);
    if (externalUrl) {
      return {
        imageUrl: externalUrl,
        isOptimizedLocal: false
      };
    }
  }

  return { imageUrl: '', isOptimizedLocal: false };
}

export function buildProductShareMeta(opts: {
  product: any;
  group: any;
  canonicalSlug: string;
  settings: any;
  origin: string;
  imgDir: string;
  publicDir: string;
  categoryName?: string;
  categorySlug?: string;
  additionalImages?: string[];
  deliveryFee?: number;
  ratingAvg?: number;
  ratingCount?: number;
  reviews?: ProductReviewSnippet[];
  googleSiteVerification?: string;
  bingSiteVerification?: string;
}): ProductShareMeta {
  const {
    product,
    group,
    canonicalSlug,
    settings,
    origin,
    imgDir,
    publicDir,
    categoryName,
    categorySlug,
    additionalImages,
    deliveryFee,
    ratingAvg,
    ratingCount,
    reviews,
    googleSiteVerification,
    bingSiteVerification
  } = opts;
  const shopName = String(settings?.shopName || SHOP.shopName).trim() || SHOP.shopName;
  const titleSuffix = String(settings?.seo?.titleSuffix || shopName).trim() || shopName;
  const productName = String(product?.name || 'Product').trim();
  const catId = itemCategoryId(product, group);
  const priceInfo = computePrice(Number(product?.price) || 0, catId, settings);
  const formattedPrice = formatNprNumber(priceInfo.price);

  const rawDesc = String(product?.description || '').replace(/\s+/g, ' ').trim();
  const saleTag = priceInfo.onSale && priceInfo.percentOff > 0 ? ` (${priceInfo.percentOff}% OFF)` : '';
  const stockTag = product?.isOutOfStock ? 'Currently out of stock.' : 'Available for fast delivery across Nepal.';
  const sizeList = Array.isArray(product?.availableSizes)
    ? product.availableSizes.map((s: any) => String(s || '').trim()).filter(Boolean)
    : [];
  const sizeSnippet = sizeList.length > 0 && !/^(free(\s*size)?|one\s*size|no\s*size|n\/a|none)$/i.test(sizeList[0])
    ? ` Sizes: ${sizeList.slice(0, 6).join(', ')}.`
    : '';

  let description = rawDesc
    ? `${rawDesc} — Rs. ${formattedPrice}${saleTag} at ${shopName}.`
    : `${productName} — Rs. ${formattedPrice}${saleTag}.${sizeSnippet} ${stockTag} Shop at ${shopName}.`;
  if (description.length > 160) {
    description = `${description.slice(0, 157).trimEnd()}...`;
  }

  const ogTitle = `${productName} — Rs. ${formattedPrice}`;
  const pageTitle = `${productName} — Rs. ${formattedPrice} | ${titleSuffix}`;
  const canonicalUrl = `${origin}/product/${encodeURIComponent(canonicalSlug)}`;
  const { imageUrl, isOptimizedLocal } = selectProductOgImageUrl(product, canonicalSlug, origin, settings, {
    imgDir,
    publicDir
  });

  return {
    productId: String(product?.id || ''),
    slug: canonicalSlug,
    title: pageTitle,
    ogTitle,
    productName,
    description,
    canonicalUrl,
    origin,
    imageUrl,
    ...(additionalImages && additionalImages.length > 0 ? { additionalImages } : {}),
    ...(isOptimizedLocal ? { imageWidth: 800, imageHeight: 800, imageType: 'image/jpeg' } : {}),
    siteName: shopName,
    priceAmount: priceInfo.price,
    originalAmount: priceInfo.original,
    onSale: priceInfo.onSale,
    currency: 'NPR',
    availability: product?.isOutOfStock ? 'out of stock' : 'in stock',
    schemaAvailability: product?.isOutOfStock ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
    brand: shopName,
    category: String(product?.subcategory || categoryName || catId || '').trim(),
    ...(categoryName ? { categoryName } : {}),
    ...(categorySlug ? { categorySlug } : {}),
    ...(sizeList.length > 0 ? { sizes: sizeList } : {}),
    deliveryFee: typeof deliveryFee === 'number' ? deliveryFee : (typeof settings?.deliveryFee === 'number' ? settings.deliveryFee : 100),
    deliveryMinDays: typeof settings?.seo?.deliveryMinDays === 'number' ? settings.seo.deliveryMinDays : 1,
    deliveryMaxDays: typeof settings?.seo?.deliveryMaxDays === 'number' ? settings.seo.deliveryMaxDays : 4,
    returnDays: typeof settings?.seo?.returnDays === 'number' ? settings.seo.returnDays : 7,
    ...(typeof ratingAvg === 'number' && typeof ratingCount === 'number' && ratingCount > 0
      ? { ratingAvg, ratingCount }
      : {}),
    ...(reviews && reviews.length > 0 ? { reviews } : {}),
    ...(googleSiteVerification ? { googleSiteVerification } : {}),
    ...(bingSiteVerification ? { bingSiteVerification } : {}),
    ...(product?.color ? { color: String(product.color).trim() } : {})
  };
}

/**
 * Strips generic homepage SEO/OG tags and injects exact product metadata + Schema.org Product + BreadcrumbList JSON-LD
 * plus first-pass `<noscript>` semantic product summary.
 * Safe against XSS: escapes all HTML attributes and neutralizes `</script>` inside JSON-LD.
 */
export function injectProductMetaIntoHtml(templateHtml: string, meta: ProductShareMeta): string {
  let html = String(templateHtml || '');

  // Remove static generic metadata that will be replaced with product-specific tags
  html = html
    .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
    .replace(/<link\b[^>]*rel=["']canonical["'][^>]*>\s*/gi, '')
    .replace(/<meta\b[^>]*name=["'](?:description|keywords|robots|google-site-verification)["'][^>]*>\s*/gi, '')
    .replace(/<meta\b[^>]*property=["']og:[^"']+["'][^>]*>\s*/gi, '')
    .replace(/<meta\b[^>]*property=["']product:[^"']+["'][^>]*>\s*/gi, '')
    .replace(/<meta\b[^>]*name=["']twitter:[^"']+["'][^>]*>\s*/gi, '')
    .replace(/<meta\b[^>]*name=["']np-product-(?:id|slug)["'][^>]*>\s*/gi, '')
    .replace(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>\s*/gi, '');

  const allImages = Array.from(
    new Set([meta.imageUrl, ...(meta.additionalImages || [])].filter(Boolean))
  );
  const priceValidUntil = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const deliveryFee = Math.max(0, Math.round(Number(meta.deliveryFee ?? 100)));
  const minDays = Math.max(0, Math.round(Number(meta.deliveryMinDays ?? 1)));
  const maxDays = Math.max(minDays, Math.round(Number(meta.deliveryMaxDays ?? 4)));
  const returnDays = Math.max(0, Math.round(Number(meta.returnDays ?? 7)));

  const offerNode: Record<string, unknown> = {
    '@type': 'Offer',
    url: meta.canonicalUrl,
    priceCurrency: meta.currency,
    price: String(meta.priceAmount),
    priceValidUntil,
    availability: meta.schemaAvailability,
    itemCondition: 'https://schema.org/NewCondition',
    seller: {
      '@type': 'Organization',
      name: meta.siteName
    },
    shippingDetails: {
      '@type': 'OfferShippingDetails',
      shippingRate: {
        '@type': 'MonetaryAmount',
        value: String(deliveryFee),
        currency: 'NPR'
      },
      shippingDestination: {
        '@type': 'DefinedRegion',
        addressCountry: 'NP'
      },
      deliveryTime: {
        '@type': 'ShippingDeliveryTime',
        handlingTime: {
          '@type': 'QuantitativeValue',
          minValue: 0,
          maxValue: 1,
          unitCode: 'DAY'
        },
        transitTime: {
          '@type': 'QuantitativeValue',
          minValue: minDays,
          maxValue: maxDays,
          unitCode: 'DAY'
        }
      }
    },
    hasMerchantReturnPolicy: returnDays > 0
      ? {
          '@type': 'MerchantReturnPolicy',
          applicableCountry: 'NP',
          returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
          merchantReturnDays: returnDays,
          returnMethod: 'https://schema.org/ReturnByMail',
          returnFees: 'https://schema.org/FreeReturn'
        }
      : {
          '@type': 'MerchantReturnPolicy',
          applicableCountry: 'NP',
          returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted'
        }
  };

  if (meta.onSale && meta.originalAmount > meta.priceAmount) {
    offerNode.priceSpecification = [
      {
        '@type': 'UnitPriceSpecification',
        priceType: 'https://schema.org/SalePrice',
        price: String(meta.priceAmount),
        priceCurrency: meta.currency
      },
      {
        '@type': 'UnitPriceSpecification',
        priceType: 'https://schema.org/ListPrice',
        price: String(meta.originalAmount),
        priceCurrency: meta.currency
      }
    ];
  }

  const originClean = String(meta.origin || '').replace(/\/+$/, '');
  const cleanSizes = (meta.sizes || []).filter(
    (s) => s && !/^(free(\s*size)?|one\s*size|no\s*size|n\/a|none)$/i.test(s)
  );

  const productNode: Record<string, unknown> = {
    '@type': 'Product',
    '@id': `${meta.canonicalUrl}#product`,
    name: meta.productName || meta.ogTitle.replace(/\s+—\s+Rs\..*$/, ''),
    description: meta.description,
    sku: meta.slug || meta.productId,
    url: meta.canonicalUrl,
    ...(allImages.length > 0 ? { image: allImages } : {}),
    ...(meta.category ? { category: meta.category } : {}),
    ...(meta.color ? { color: meta.color } : {}),
    ...(cleanSizes.length === 1 ? { size: cleanSizes[0] } : cleanSizes.length > 1 ? { size: cleanSizes.slice(0, 12) } : {}),
    additionalProperty: [
      { '@type': 'PropertyValue', name: 'Delivery Area', value: 'All 77 Districts of Nepal' },
      { '@type': 'PropertyValue', name: 'Payment Method', value: 'Cash on Delivery (COD)' }
    ],
    brand: {
      '@type': 'Brand',
      name: meta.brand
    },
    offers: {
      ...offerNode,
      seller: {
        '@type': 'ClothingStore',
        '@id': `${originClean}/#store`,
        name: meta.siteName
      }
    }
  };

  if (meta.ratingCount && meta.ratingCount > 0 && meta.ratingAvg && meta.ratingAvg > 0) {
    productNode.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: String(meta.ratingAvg),
      reviewCount: String(meta.ratingCount),
      bestRating: '5',
      worstRating: '1'
    };
  }

  if (meta.reviews && meta.reviews.length > 0) {
    productNode.review = meta.reviews.slice(0, 5).map((r) => ({
      '@type': 'Review',
      author: {
        '@type': 'Person',
        name: r.author || 'Verified Customer'
      },
      datePublished: String(r.createdAt || '').slice(0, 10) || undefined,
      reviewBody: r.comment || undefined,
      reviewRating: {
        '@type': 'Rating',
        ratingValue: String(r.rating),
        bestRating: '5',
        worstRating: '1'
      }
    }));
  }

  const breadcrumbItems: Array<Record<string, unknown>> = [
    {
      '@type': 'ListItem',
      position: 1,
      name: meta.siteName,
      item: `${originClean}/`
    }
  ];
  if (meta.categorySlug && meta.categoryName) {
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: 2,
      name: meta.categoryName,
      item: `${originClean}/category/${encodeURIComponent(meta.categorySlug)}`
    });
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: 3,
      name: meta.productName || meta.ogTitle,
      item: meta.canonicalUrl
    });
  } else {
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: 2,
      name: meta.productName || meta.ogTitle,
      item: meta.canonicalUrl
    });
  }

  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      productNode,
      {
        '@type': 'BreadcrumbList',
        itemListElement: breadcrumbItems
      }
    ]
  }).replace(/</g, '\\u003c');

  const tags: string[] = [
    `<title>${escapeHtmlAttr(meta.title)}</title>`,
    `<meta name="description" content="${escapeHtmlAttr(meta.description)}" />`,
    `<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />`,
    `<link rel="canonical" href="${escapeHtmlAttr(meta.canonicalUrl)}" />`,
    `<meta property="og:site_name" content="${escapeHtmlAttr(meta.siteName)}" />`,
    `<meta property="og:type" content="product" />`,
    `<meta property="og:locale" content="en_NP" />`,
    `<meta property="og:title" content="${escapeHtmlAttr(meta.ogTitle)}" />`,
    `<meta property="og:description" content="${escapeHtmlAttr(meta.description)}" />`,
    `<meta property="og:url" content="${escapeHtmlAttr(meta.canonicalUrl)}" />`,
    `<meta property="product:price:amount" content="${escapeHtmlAttr(meta.priceAmount)}" />`,
    `<meta property="product:price:currency" content="${escapeHtmlAttr(meta.currency)}" />`,
    `<meta property="product:availability" content="${escapeHtmlAttr(meta.availability)}" />`,
    `<meta name="twitter:card" content="${meta.imageUrl ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="twitter:title" content="${escapeHtmlAttr(meta.ogTitle)}" />`,
    `<meta name="twitter:description" content="${escapeHtmlAttr(meta.description)}" />`,
    `<meta name="np-product-id" content="${escapeHtmlAttr(meta.productId)}" />`,
    `<meta name="np-product-slug" content="${escapeHtmlAttr(meta.slug)}" />`,
    ...(meta.googleSiteVerification
      ? [`<meta name="google-site-verification" content="${escapeHtmlAttr(meta.googleSiteVerification)}" />`]
      : []),
    ...(meta.bingSiteVerification
      ? [`<meta name="msvalidate.01" content="${escapeHtmlAttr(meta.bingSiteVerification)}" />`]
      : []),
    `<script type="application/ld+json">${jsonLd}</script>`
  ];

  if (meta.imageUrl) {
    tags.push(`<meta property="og:image" content="${escapeHtmlAttr(meta.imageUrl)}" />`);
    if (meta.imageUrl.startsWith('https://')) {
      tags.push(`<meta property="og:image:secure_url" content="${escapeHtmlAttr(meta.imageUrl)}" />`);
    }
    if (meta.imageType) {
      tags.push(`<meta property="og:image:type" content="${escapeHtmlAttr(meta.imageType)}" />`);
    }
    if (meta.imageWidth && meta.imageHeight) {
      tags.push(`<meta property="og:image:width" content="${meta.imageWidth}" />`);
      tags.push(`<meta property="og:image:height" content="${meta.imageHeight}" />`);
    }
    tags.push(`<meta property="og:image:alt" content="${escapeHtmlAttr(meta.ogTitle)}" />`);
    tags.push(`<meta name="twitter:image" content="${escapeHtmlAttr(meta.imageUrl)}" />`);
    tags.push(`<meta name="twitter:image:alt" content="${escapeHtmlAttr(meta.ogTitle)}" />`);
  }

  const headBlock = `    ${tags.join('\n    ')}\n`;
  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, `<head$1>\n${headBlock}`);
  } else {
    html = `${headBlock}${html}`;
  }

  // First-pass semantic HTML fallback for crawlers
  const noscriptParts = [
    `<main style="max-width:760px;margin:24px auto;padding:16px;font-family:sans-serif">`,
    `<nav><a href="/">Home</a>${meta.categorySlug && meta.categoryName ? ` / <a href="/category/${encodeURIComponent(meta.categorySlug)}">${escapeHtmlAttr(meta.categoryName)}</a>` : ''}</nav>`,
    `<h1>${escapeHtmlAttr(meta.productName)}</h1>`,
    meta.imageUrl ? `<img src="${escapeHtmlAttr(meta.imageUrl)}" alt="${escapeHtmlAttr(meta.productName)}" width="400" />` : '',
    `<p><strong>Rs. ${formatNprNumber(meta.priceAmount)}</strong> (${escapeHtmlAttr(meta.availability)})</p>`,
    meta.sizes && meta.sizes.length > 0 ? `<p>Available Sizes: ${escapeHtmlAttr(meta.sizes.join(', '))}</p>` : '',
    `<p>${escapeHtmlAttr(meta.description)}</p>`,
    `</main>`
  ].join('');

  if (/<\/body>/i.test(html)) {
    html = html.replace(/<\/body>/i, `\n    <noscript>${noscriptParts}</noscript>\n  </body>`);
  }
  return html;
}

/**
 * Builds a strictly sanitized single-product payload for public /product/:slug rendering.
 * Never includes owner-only `code` or unrelated catalog products.
 */
export function buildPublicProductPayload(opts: {
  product: any;
  group: any;
  canonicalSlug: string;
  settings: any;
}) {
  const { product, group, canonicalSlug, settings } = opts;
  const catId = itemCategoryId(product, group);
  const priceInfo = computePrice(Number(product?.price) || 0, catId, settings, undefined, {
    productId: String(product.id),
    subcategory: product.subcategory ? String(product.subcategory) : undefined
  });
  const candidates = collectProductImageCandidates(product, { shopLogoUrl: settings?.logoUrl });
  const frontImages = (Array.isArray(product?.images) ? product.images : [])
    .map((x: any) => String(x || '').trim())
    .filter((x: string) => x && candidates.includes(x));
  const primaryImg = candidates[0] || '';

  return {
    id: String(product.id),
    groupId: String(product.groupId || group?.id || ''),
    slug: canonicalSlug,
    name: String(product.name || ''),
    price: priceInfo.original,
    effectivePrice: priceInfo.price,
    originalPrice: priceInfo.original,
    percentOff: priceInfo.percentOff,
    onSale: priceInfo.onSale,
    imageUrl: primaryImg,
    images: frontImages.length > 0 ? frontImages : primaryImg ? [primaryImg] : [],
    backImages: Array.isArray(product.backImages) ? product.backImages : [],
    extraAngles: Array.isArray(product.extraAngles) ? product.extraAngles : [],
    comboParts: Array.isArray(product.comboParts)
      ? product.comboParts.map((cp: any) => ({
          id: String(cp?.id || ''),
          name: cp?.name ? String(cp.name) : undefined,
          price: Number(cp?.price) || 0,
          imageUrl: String(cp?.imageUrl || '')
        }))
      : undefined,
    category: String(product.category || catId || ''),
    subcategory: product.subcategory ? String(product.subcategory) : undefined,
    gender: product.gender || group?.gender || 'unisex',
    availableSizes: Array.isArray(product.availableSizes) ? product.availableSizes : undefined,
    description: product.description ? String(product.description) : undefined,
    sizeChart: product.sizeChart ? String(product.sizeChart) : undefined,
    isOutOfStock: Boolean(product.isOutOfStock),
    createdAt: String(product.createdAt || '')
  };
}

export function resolveSharedProductFromGroups<
  T extends SlugProductLike & { hidden?: boolean },
  G extends SlugGroupLike<T> & { hidden?: boolean }
>(
  groups: G[] | null | undefined,
  rawKey: string,
  opts?: { includeHidden?: boolean }
) {
  const sourceGroups =
    opts?.includeHidden || !Array.isArray(groups)
      ? groups
      : groups
          .filter((g) => Boolean(g && !g.hidden && Array.isArray(g.items)))
          .map((g) => ({
            ...g,
            items: (g.items || []).filter((it) => Boolean(it && !it.hidden))
          }));
  const hit = findProductBySlugOrId(sourceGroups, rawKey);
  if (!hit) return null;
  const canonicalSlug = hit.canonicalSlug || resolveProductSlug(hit.product);
  const requestedNorm = normalizeSlugSegment(rawKey);
  const needsRedirect = hit.matchedVia !== 'slug' || (Boolean(requestedNorm) && requestedNorm !== canonicalSlug);
  return {
    ...hit,
    canonicalSlug,
    needsRedirect
  };
}
