import path from 'node:path';
import fs from 'node:fs';
import sharp from 'sharp';
import { resolveCategories, itemCategoryId, itemMatchesCategory, type ResolvedCategory } from '../data/categories.ts';
import { computePrice } from '../utils/pricing.ts';
import { deliveryFeeOf } from '../utils/delivery.ts';
import { resolveProductSlug } from '../utils/productSlug.ts';
import { categorySlugFor } from '../utils/categorySlug.ts';
import { collectProductImageCandidates } from '../utils/productImage.ts';
import {
  defaultHomepageSeoDescription,
  defaultHomepageSeoKeywords,
  defaultHomepageSeoTitle
} from '../utils/seoAudit.ts';
import {
  escapeHtmlAttr,
  formatNprNumber,
  resolveProductOgImageSource,
  sanitizeExternalImageUrl,
  selectProductOgImageUrl,
  type ImageResolutionDeps
} from './productMeta.ts';
import type { Feedback } from './feedback.ts';
import { SHOP } from '../shopConfig.ts';
import type { StoreSeoSettings } from '../types/store.ts';

export const escapeXml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

/**
 * Accepts either a raw Google Search Console verification token OR a pasted `<meta name="google-site-verification" content="...">` tag
 * and returns a clean, safe token string (or empty string if invalid).
 */
export function extractGoogleVerificationToken(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const metaMatch = /content\s*=\s*["']([^"']+)["']/i.exec(s);
  const candidate = (metaMatch ? metaMatch[1] : s).trim();
  if (!/^[A-Za-z0-9._-]{8,128}$/.test(candidate)) return '';
  return candidate;
}

const PUBLIC_CUSTOM_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?::\d{1,5})?$/i;
const PRIVATE_OR_LOCAL_HOST_RE =
  /^(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|\[?::1\]?)(?::\d+)?$/i;

export function sanitizeCanonicalBaseUrl(raw: unknown): string {
  const text = String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim();
  if (!text) return '';
  const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    if (u.username || u.password) return '';
    const host = u.host.toLowerCase();
    if (!PUBLIC_CUSTOM_HOST_RE.test(host)) return '';
    if (PRIVATE_OR_LOCAL_HOST_RE.test(host)) return '';
    if (/(?:^|\.)example\.com(?::\d+)?$/i.test(host)) return '';
    return `${u.protocol}//${host}`;
  } catch {
    return '';
  }
}

export function sanitizeCustomDomainHost(raw: unknown): string {
  const text = String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim();
  if (!text) return '';
  const candidate = /^https?:\/\//i.test(text) ? text : `https://${text.replace(/^\/+/, '')}`;
  try {
    const u = new URL(candidate);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    if (u.username || u.password) return '';
    const host = u.host.toLowerCase();
    if (!PUBLIC_CUSTOM_HOST_RE.test(host)) return '';
    if (PRIVATE_OR_LOCAL_HOST_RE.test(host)) return '';
    if (/(?:^|\.)example\.com(?::\d+)?$/i.test(host)) return '';
    return host;
  } catch {
    return '';
  }
}

export function sanitizeCustomDomainsList(raw: unknown): string[] {
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
    ? raw.split(/[\s,;]+/)
    : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = sanitizeCustomDomainHost(item);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 12) break;
  }
  return out;
}

/**
 * Sanitizes incoming `settings.seo` before persisting to disk or cloud.
 */
export function sanitizeSeoSettings(raw: unknown): StoreSeoSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const src = raw as Record<string, unknown>;
  const cleanText = (v: unknown, max: number) =>
    String(v ?? '')
      .replace(/[\u0000-\u001F\u007F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);

  const out: StoreSeoSettings = {};
  if (src.canonicalBaseUrl !== undefined) {
    out.canonicalBaseUrl = sanitizeCanonicalBaseUrl(src.canonicalBaseUrl);
  }
  if (src.customDomains !== undefined) {
    out.customDomains = sanitizeCustomDomainsList(src.customDomains);
  }
  if (src.siteTitle !== undefined) out.siteTitle = cleanText(src.siteTitle, 110);
  if (src.metaDescription !== undefined) out.metaDescription = cleanText(src.metaDescription, 220);
  if (src.keywords !== undefined) out.keywords = cleanText(src.keywords, 320);
  if (src.titleSuffix !== undefined) out.titleSuffix = cleanText(src.titleSuffix, 60);
  if (src.googleSiteVerification !== undefined) {
    out.googleSiteVerification = extractGoogleVerificationToken(src.googleSiteVerification);
  }
  if (src.returnDays !== undefined) {
    const n = Math.round(Number(src.returnDays));
    if (Number.isFinite(n)) out.returnDays = Math.max(0, Math.min(90, n));
  }
  if (src.deliveryMinDays !== undefined) {
    const n = Math.round(Number(src.deliveryMinDays));
    if (Number.isFinite(n)) out.deliveryMinDays = Math.max(0, Math.min(30, n));
  }
  if (src.deliveryMaxDays !== undefined) {
    const n = Math.round(Number(src.deliveryMaxDays));
    if (Number.isFinite(n)) out.deliveryMaxDays = Math.max(1, Math.min(60, n));
  }
  if (
    typeof out.deliveryMinDays === 'number' &&
    typeof out.deliveryMaxDays === 'number' &&
    out.deliveryMaxDays < out.deliveryMinDays
  ) {
    out.deliveryMaxDays = out.deliveryMinDays;
  }
  if (src.launchChecklist && typeof src.launchChecklist === 'object' && !Array.isArray(src.launchChecklist)) {
    const cleanChecks: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(src.launchChecklist as Record<string, unknown>)) {
      if (/^[a-z0-9_-]{2,48}$/i.test(k)) cleanChecks[k] = Boolean(v);
    }
    out.launchChecklist = cleanChecks;
  }
  return out;
}

export function resolveGoogleSiteVerification(
  settings: any,
  env: Record<string, string | undefined> = process.env
): string {
  const fromSettings = extractGoogleVerificationToken(settings?.seo?.googleSiteVerification);
  if (fromSettings) return fromSettings;
  return extractGoogleVerificationToken(env?.GOOGLE_SITE_VERIFICATION);
}

export function resolveBingSiteVerification(
  env: Record<string, string | undefined> = process.env
): string {
  const s = String(env?.BING_SITE_VERIFICATION ?? '').trim();
  if (!s) return '';
  const metaMatch = /content\s*=\s*["']([^"']+)["']/i.exec(s);
  const candidate = (metaMatch ? metaMatch[1] : s).trim();
  return /^[A-Za-z0-9._-]{8,128}$/.test(candidate) ? candidate : '';
}

/**
 * Collects all crawlable public HTTPS/origin image URLs for a product (primary optimized JPEG + additional angles).
 */
export function collectAllPublicProductImageUrls(opts: {
  product: any;
  canonicalSlug: string;
  origin: string;
  settings: any;
  imgDir: string;
  publicDir: string;
  maxImages?: number;
}): string[] {
  const { product, canonicalSlug, origin, settings, imgDir, publicDir, maxImages = 6 } = opts;
  const urls: string[] = [];
  const seen = new Set<string>();
  const push = (u: string) => {
    const clean = String(u || '').trim();
    if (!clean || seen.has(clean) || urls.length >= maxImages) return;
    seen.add(clean);
    urls.push(clean);
  };

  const primary = selectProductOgImageUrl(product, canonicalSlug, origin, settings, { imgDir, publicDir });
  if (primary.imageUrl) push(primary.imageUrl);

  const candidates = collectProductImageCandidates(product, { shopLogoUrl: settings?.logoUrl });
  const safeImgDir = path.resolve(imgDir);
  const safeAssetsDir = path.resolve(publicDir, 'assets');

  for (const raw of candidates) {
    if (urls.length >= maxImages) break;
    const imgMatch = /^\/api\/img\/([a-f0-9]{40}\.(?:jpg|png|webp|gif))$/i.exec(raw);
    if (imgMatch) {
      const target = path.resolve(safeImgDir, imgMatch[1].toLowerCase());
      if (target.startsWith(safeImgDir + path.sep)) {
        const abs = `${origin}/api/img/${imgMatch[1].toLowerCase()}`;
        // Skip duplicating the first candidate when primary is already the optimized OG version of it
        if (primary.isOptimizedLocal && candidates[0] === raw) continue;
        push(abs);
      }
      continue;
    }
    if (raw.startsWith('/assets/')) {
      const rel = raw.slice('/assets/'.length).split('?')[0];
      const target = path.resolve(safeAssetsDir, rel);
      if (target.startsWith(safeAssetsDir + path.sep) && fs.existsSync(target)) {
        if (primary.isOptimizedLocal && candidates[0] === raw) continue;
        push(`${origin}${raw}`);
      }
      continue;
    }
    const external = sanitizeExternalImageUrl(raw);
    if (external) push(external);
  }

  return urls;
}

function getVisibleCategories(settings: any): ResolvedCategory[] {
  return resolveCategories(settings || {}).filter((c) => !c.hidden && !c.deleted);
}

function flattenCatalog(groups: any[]): Array<{ product: any; group: any; slug: string }> {
  const allProducts: any[] = [];
  for (const g of groups || []) {
    if (!g || g.hidden) continue;
    for (const it of g?.items || []) {
      if (it && it.id && !it.hidden) allProducts.push(it);
    }
  }
  const out: Array<{ product: any; group: any; slug: string }> = [];
  const seenSlugs = new Set<string>();
  for (const g of groups || []) {
    if (!g || g.hidden) continue;
    for (const it of g?.items || []) {
      if (!it || !it.id || it.hidden) continue;
      const slug = resolveProductSlug(it, allProducts);
      if (!slug || seenSlugs.has(slug)) continue;
      seenSlugs.add(slug);
      out.push({ product: it, group: g, slug });
    }
  }
  return out;
}

function safeIsoDate(raw?: unknown): string {
  const s = String(raw || '').trim();
  if (s) {
    const ms = Date.parse(s);
    if (Number.isFinite(ms)) return new Date(ms).toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function mapGoogleProductCategory(catId: string, catName: string): string {
  const combined = `${catId} ${catName}`.toLowerCase();
  if (/shoe|footwear|sneaker|boot|sandal|loafer/.test(combined)) {
    return 'Apparel & Accessories > Shoes';
  }
  if (/bag|accessor|cap|hat|belt|watch|sunglass|jewel/.test(combined)) {
    return 'Apparel & Accessories > Clothing Accessories';
  }
  if (/sport|active|gym|track/.test(combined)) {
    return 'Apparel & Accessories > Clothing > Activewear';
  }
  if (/jacket|coat|hoodie|sweater|outer/.test(combined)) {
    return 'Apparel & Accessories > Clothing > Outerwear';
  }
  return 'Apparel & Accessories > Clothing';
}

function mapShoppingGender(product: any, group: any, catId: string): 'male' | 'female' | 'unisex' {
  const raw = String(product?.gender || group?.gender || catId || '').toLowerCase();
  if (raw === 'men' || raw === 'male') return 'male';
  if (raw === 'women' || raw === 'female') return 'female';
  return 'unisex';
}

function mapShoppingAgeGroup(catId: string, product: any): 'kids' | 'adult' {
  const combined = `${catId} ${product?.subcategory || ''} ${product?.name || ''}`.toLowerCase();
  return /\b(kids?|child|children|baby|toddler|boy|girl)\b/.test(combined) ? 'kids' : 'adult';
}

function sanitizePublicSocialUrl(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    } catch {
      return '';
    }
  }
  return '';
}

function stripBaseHeadSeo(templateHtml: string): string {
  return String(templateHtml || '')
    .replace(/<title>[\s\S]*?<\/title>\s*/i, '')
    .replace(/<link\b[^>]*rel=["']canonical["'][^>]*>\s*/gi, '')
    .replace(/<meta\b[^>]*name=["'](?:description|keywords|robots|google-site-verification)["'][^>]*>\s*/gi, '')
    .replace(/<meta\b[^>]*property=["'](?:og|product):[^"']+["'][^>]*>\s*/gi, '')
    .replace(/<meta\b[^>]*name=["']twitter:[^"']+["'][^>]*>\s*/gi, '')
    .replace(/<meta\b[^>]*name=["']np-product-(?:id|slug)["'][^>]*>\s*/gi, '')
    .replace(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>\s*/gi, '');
}

function injectHeadAndNoscript(templateHtml: string, headTags: string[], noscriptHtml?: string): string {
  let html = stripBaseHeadSeo(templateHtml);
  const headBlock = `    ${headTags.join('\n    ')}\n`;
  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head([^>]*)>/i, `<head$1>\n${headBlock}`);
  } else {
    html = `${headBlock}${html}`;
  }
  if (noscriptHtml) {
    const block = `\n    <noscript>${noscriptHtml}</noscript>\n`;
    if (/<\/body>/i.test(html)) {
      html = html.replace(/<\/body>/i, `${block}  </body>`);
    } else {
      html += block;
    }
  }
  return html;
}

/**
 * Generates `/robots.txt` welcoming Google, Bing, ChatGPT (OAI-SearchBot), Gemini (Google-Extended),
 * Claude, Perplexity, Applebot, and other search/AI crawlers while keeping private staff/ops endpoints disallowed.
 */
export function buildRobotsTxt(origin: string): string {
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const sharedRules = [
    'Allow: /',
    'Allow: /category/',
    'Allow: /product/',
    'Allow: /api/og/',
    'Allow: /api/img/',
    'Allow: /llms.txt',
    'Allow: /feeds/google-shopping.xml',
    'Disallow: /api/ops/',
    'Disallow: /api/owner/',
    'Disallow: /api/auth/',
    'Disallow: /api/orders',
    'Disallow: /api/customers',
    'Disallow: /api/service/',
    'Disallow: /api/v1/integration/',
    'Disallow: /api/messages',
    'Disallow: /api/direct-chat',
    'Disallow: /api/backup',
    'Disallow: /api/reset',
    'Disallow: /owner-approve'
  ];

  const userAgents = [
    'Googlebot',
    'Googlebot-Image',
    'Google-Extended',
    'Bingbot',
    'msnbot',
    'OAI-SearchBot',
    'ChatGPT-User',
    'GPTBot',
    'PerplexityBot',
    'Perplexity-User',
    'ClaudeBot',
    'Claude-SearchBot',
    'Claude-User',
    'Applebot',
    'Applebot-Extended',
    'DuckDuckBot',
    'meta-externalagent',
    'Amazonbot',
    '*'
  ];

  const blocks = userAgents.map((ua) => [`User-agent: ${ua}`, ...sharedRules].join('\n'));

  return [
    ...blocks,
    '',
    `Sitemap: ${cleanOrigin}/sitemap.xml`,
    ''
  ].join('\n\n');
}

/**
 * Generates `/llms.txt` (standard machine-readable Markdown catalog & business overview for
 * ChatGPT, Gemini, Claude, Perplexity, and other AI search/answer engines).
 * Strictly public catalog/contact data only — never exposes internal product codes or customer records.
 */
export function buildLlmsTxt(opts: {
  origin: string;
  groups: any[];
  settings: any;
  feedback?: Feedback[];
}): string {
  const { origin, groups, settings, feedback = [] } = opts;
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const shopName = String(settings?.shopName || SHOP.shopName).trim() || SHOP.shopName;
  const location = String(settings?.location || SHOP.location || 'Kathmandu, Nepal').trim();
  const description = defaultHomepageSeoDescription(settings);
  const deliveryFee = deliveryFeeOf(settings);
  const minDays = typeof settings?.seo?.deliveryMinDays === 'number' ? settings.seo.deliveryMinDays : 1;
  const maxDays = typeof settings?.seo?.deliveryMaxDays === 'number' ? settings.seo.deliveryMaxDays : 4;
  const returnDays = typeof settings?.seo?.returnDays === 'number' ? settings.seo.returnDays : 7;
  const categories = getVisibleCategories(settings);
  const items = flattenCatalog(groups);

  const ratingBuckets = new Map<string, { sum: number; count: number }>();
  for (const r of feedback) {
    if (!r || r.hidden) continue;
    const pid = String((r as any).productId || '');
    const rating = Number((r as any).rating) || 0;
    if (!pid || rating <= 0) continue;
    const cur = ratingBuckets.get(pid) || { sum: 0, count: 0 };
    cur.sum += rating;
    cur.count += 1;
    ratingBuckets.set(pid, cur);
  }

  const lines: string[] = [
    `# ${shopName}`,
    '',
    `> ${description}`,
    '',
    '## Store Overview',
    `- **Store Name**: ${shopName}`,
    `- **Location**: ${location}`,
    `- **Service Area**: All 77 districts across Nepal`,
    `- **Currency**: Nepalese Rupee (NPR / Rs.)`,
    `- **Payment**: Cash on Delivery (COD) supported`,
    `- **Shipping**: Rs. ${formatNprNumber(deliveryFee)} standard delivery (${minDays}-${maxDays} days across Nepal)`,
    `- **Returns**: ${returnDays > 0 ? `${returnDays}-day return policy` : 'Contact store for exchange policy'}`
  ];

  if (settings?.phone) lines.push(`- **Phone**: ${String(settings.phone).trim()}`);
  if (settings?.whatsapp) lines.push(`- **WhatsApp**: ${String(settings.whatsapp).trim()}`);
  if (settings?.email) lines.push(`- **Email**: ${String(settings.email).trim()}`);
  const socialLinks = [
    sanitizePublicSocialUrl(settings?.facebookUrl),
    sanitizePublicSocialUrl(settings?.instagramUrl),
    sanitizePublicSocialUrl(settings?.tiktokUrl)
  ].filter(Boolean);
  if (socialLinks.length > 0) lines.push(`- **Social Profiles**: ${socialLinks.join(', ')}`);

  lines.push(
    '',
    '## Categories',
    ...categories.map((cat) => {
      const slug = categorySlugFor(cat);
      const count =
        cat.id === 'new_arrivals'
          ? items.length
          : items.filter(({ product, group }) => itemMatchesCategory(product, group, cat.id)).length;
      const catDesc = String(cat.description || '').trim();
      return `- [${cat.name}](${cleanOrigin}/category/${encodeURIComponent(slug)}): ${catDesc ? `${catDesc} ` : ''}(${count} products)`;
    }),
    '',
    `## Products (${items.length})`
  );

  for (const { product, group, slug } of items.slice(0, 500)) {
    const catId = itemCategoryId(product, group);
    const priceInfo = computePrice(Number(product?.price) || 0, catId, settings);
    const stockLabel = product?.isOutOfStock ? 'Out of stock' : 'In stock';
    const sizes = Array.isArray(product?.availableSizes)
      ? product.availableSizes.map((s: any) => String(s || '').trim()).filter(Boolean)
      : [];
    const sizeText = sizes.length > 0 ? ` | Sizes: ${sizes.join(', ')}` : '';
    const saleText = priceInfo.onSale && priceInfo.percentOff > 0 ? ` (${priceInfo.percentOff}% OFF from Rs. ${formatNprNumber(priceInfo.original)})` : '';
    const rb = ratingBuckets.get(String(product?.id || ''));
    const ratingText = rb && rb.count > 0 ? ` | Rating: ${(rb.sum / rb.count).toFixed(1)}/5 (${rb.count} reviews)` : '';
    const rawDesc = String(product?.description || '').replace(/\s+/g, ' ').trim();
    const descText = rawDesc ? ` — ${rawDesc.slice(0, 220)}` : '';
    lines.push(
      `- [${String(product?.name || 'Product').trim()}](${cleanOrigin}/product/${encodeURIComponent(slug)}) — Rs. ${formatNprNumber(priceInfo.price)}${saleText} | ${stockLabel}${sizeText}${ratingText}${descText}`
    );
  }

  lines.push(
    '',
    '## Frequently Asked Questions',
    `- **Where does ${shopName} deliver?** Across all 77 districts of Nepal (from ${location}) within ${minDays}-${maxDays} days.`,
    `- **How much is delivery and is Cash on Delivery available?** Standard delivery is Rs. ${formatNprNumber(deliveryFee)}, and Cash on Delivery is accepted nationwide.`,
    `- **What is the return window?** ${returnDays > 0 ? `Eligible items can be returned within ${returnDays} days.` : 'Please contact support on WhatsApp or phone for sizing and exchange assistance.'}`,
    '',
    '## Discovery & Machine-Readable Feeds',
    `- [XML Sitemap](${cleanOrigin}/sitemap.xml)`,
    `- [Google Merchant Shopping Feed (NPR)](${cleanOrigin}/feeds/google-shopping.xml)`,
    ''
  );

  return lines.join('\n');
}

/**
 * Generates live XML sitemap (`/sitemap.xml`) with Google Image Sitemap tags for homepage, active categories, and all products.
 */
export function buildSitemapXml(opts: {
  origin: string;
  groups: any[];
  settings: any;
  imgDir: string;
  publicDir: string;
}): string {
  const { origin, groups, settings, imgDir, publicDir } = opts;
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const today = new Date().toISOString().slice(0, 10);
  const categories = getVisibleCategories(settings);
  const items = flattenCatalog(groups);

  const latestCatalogDate = items.reduce((best, { product }) => {
    const d = safeIsoDate(product?.updatedAt || product?.createdAt);
    return !best || d > best ? d : best;
  }, '') || today;

  const urls: string[] = [];

  // 1. Homepage
  urls.push(
    [
      '  <url>',
      `    <loc>${escapeXml(`${cleanOrigin}/`)}</loc>`,
      `    <lastmod>${latestCatalogDate}</lastmod>`,
      '    <changefreq>daily</changefreq>',
      '    <priority>1.0</priority>',
      '  </url>'
    ].join('\n')
  );

  // 2. Category landing pages
  for (const cat of categories) {
    const slug = categorySlugFor(cat);
    const catLastMod = items
      .filter(({ product, group }) => cat.id === 'new_arrivals' || itemMatchesCategory(product, group, cat.id))
      .reduce((best, { product }) => {
        const d = safeIsoDate(product?.updatedAt || product?.createdAt);
        return !best || d > best ? d : best;
      }, '') || latestCatalogDate;

    urls.push(
      [
        '  <url>',
        `    <loc>${escapeXml(`${cleanOrigin}/category/${encodeURIComponent(slug)}`)}</loc>`,
        `    <lastmod>${catLastMod}</lastmod>`,
        '    <changefreq>daily</changefreq>',
        '    <priority>0.85</priority>',
        '  </url>'
      ].join('\n')
    );
  }

  // 3. Product detail pages + Google Image Sitemap tags
  for (const { product, slug } of items) {
    const productUrl = `${cleanOrigin}/product/${encodeURIComponent(slug)}`;
    const lastmod = safeIsoDate(product?.updatedAt || product?.createdAt);
    const images = collectAllPublicProductImageUrls({
      product,
      canonicalSlug: slug,
      origin: cleanOrigin,
      settings,
      imgDir,
      publicDir,
      maxImages: 5
    });
    const imageXml = images
      .map((imgUrl) =>
        [
          '    <image:image>',
          `      <image:loc>${escapeXml(imgUrl)}</image:loc>`,
          `      <image:title>${escapeXml(String(product?.name || 'Product'))}</image:title>`,
          '    </image:image>'
        ].join('\n')
      )
      .join('\n');

    urls.push(
      [
        '  <url>',
        `    <loc>${escapeXml(productUrl)}</loc>`,
        `    <lastmod>${lastmod}</lastmod>`,
        '    <changefreq>weekly</changefreq>',
        '    <priority>0.9</priority>',
        ...(imageXml ? [imageXml] : []),
        '  </url>'
      ].join('\n')
    );
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">',
    ...urls,
    '</urlset>',
    ''
  ].join('\n');
}

/**
 * Generates Google Merchant Center RSS 2.0 XML product feed (`/feeds/google-shopping.xml`)
 * for Free Product Listings & Google Shopping in Nepal (NPR).
 */
export function buildGoogleShoppingFeedXml(opts: {
  origin: string;
  groups: any[];
  settings: any;
  imgDir: string;
  publicDir: string;
}): string {
  const { origin, groups, settings, imgDir, publicDir } = opts;
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const shopName = String(settings?.shopName || SHOP.shopName).trim() || SHOP.shopName;
  const feedDesc = defaultHomepageSeoDescription(settings);
  const categories = getVisibleCategories(settings);
  const catNameById = new Map<string, string>(categories.map((c) => [c.id, c.name]));
  const deliveryFee = deliveryFeeOf(settings);
  const items = flattenCatalog(groups);

  const itemBlocks: string[] = [];

  for (const { product, group, slug } of items) {
    const images = collectAllPublicProductImageUrls({
      product,
      canonicalSlug: slug,
      origin: cleanOrigin,
      settings,
      imgDir,
      publicDir,
      maxImages: 5
    });
    // Google Merchant Center requires at least one product image
    if (images.length === 0) continue;

    const catId = itemCategoryId(product, group);
    const catName = catNameById.get(catId) || catId || 'Clothing';
    const subName = String(product?.subcategory || '').trim();
    const productType = subName ? `${catName} > ${subName}` : catName;
    const priceInfo = computePrice(Number(product?.price) || 0, catId, settings);
    if (priceInfo.original <= 0) continue;

    const title = String(product?.name || 'Product').replace(/\s+/g, ' ').trim().slice(0, 150);
    const rawDesc = String(product?.description || '').replace(/\s+/g, ' ').trim();
    const description = (
      rawDesc ||
      `${title} — ${productType} available online at ${shopName} with fast delivery across all 77 districts of Nepal and Cash on Delivery.`
    ).slice(0, 5000);
    const link = `${cleanOrigin}/product/${encodeURIComponent(slug)}`;
    const availability = product?.isOutOfStock ? 'out_of_stock' : 'in_stock';
    const gender = mapShoppingGender(product, group, catId);
    const ageGroup = mapShoppingAgeGroup(catId, product);
    const googleCategory = mapGoogleProductCategory(catId, catName);
    const sizes = Array.isArray(product?.availableSizes)
      ? product.availableSizes.map((s: any) => String(s || '').trim()).filter(Boolean)
      : [];

    const lines: string[] = [
      '    <item>',
      `      <g:id>${escapeXml(String(product.id || slug).slice(0, 50))}</g:id>`,
      `      <g:title>${escapeXml(title)}</g:title>`,
      `      <g:description>${escapeXml(description)}</g:description>`,
      `      <g:link>${escapeXml(link)}</g:link>`,
      `      <g:image_link>${escapeXml(images[0])}</g:image_link>`
    ];
    for (const extraImg of images.slice(1, 5)) {
      lines.push(`      <g:additional_image_link>${escapeXml(extraImg)}</g:additional_image_link>`);
    }
    lines.push(
      `      <g:availability>${availability}</g:availability>`,
      `      <g:price>${priceInfo.original.toFixed(2)} NPR</g:price>`
    );
    if (priceInfo.onSale && priceInfo.price > 0 && priceInfo.price < priceInfo.original) {
      lines.push(`      <g:sale_price>${priceInfo.price.toFixed(2)} NPR</g:sale_price>`);
    }
    lines.push(
      `      <g:brand>${escapeXml(shopName)}</g:brand>`,
      '      <g:condition>new</g:condition>',
      ...(product?.gtin ? [`      <g:gtin>${escapeXml(String(product.gtin))}</g:gtin>`] : []),
      ...(product?.mpn ? [`      <g:mpn>${escapeXml(String(product.mpn))}</g:mpn>`] : []),
      ...(!product?.gtin && !product?.mpn ? ['      <g:identifier_exists>false</g:identifier_exists>'] : []),
      `      <g:product_type>${escapeXml(productType)}</g:product_type>`,
      `      <g:google_product_category>${escapeXml(googleCategory)}</g:google_product_category>`,
      `      <g:gender>${gender}</g:gender>`,
      `      <g:age_group>${ageGroup}</g:age_group>`
    );
    if (product?.color) {
      lines.push(`      <g:color>${escapeXml(String(product.color).trim())}</g:color>`);
    }
    if (sizes.length > 0) {
      lines.push(`      <g:size>${escapeXml(sizes.slice(0, 8).join('/'))}</g:size>`);
    }
    lines.push(
      '      <g:shipping>',
      '        <g:country>NP</g:country>',
      '        <g:service>Nepal 77-District Delivery</g:service>',
      `        <g:price>${deliveryFee.toFixed(2)} NPR</g:price>`,
      '      </g:shipping>',
      '    </item>'
    );

    itemBlocks.push(lines.join('\n'));
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">',
    '  <channel>',
    `    <title>${escapeXml(shopName)}</title>`,
    `    <link>${escapeXml(`${cleanOrigin}/`)}</link>`,
    `    <description>${escapeXml(feedDesc)}</description>`,
    ...itemBlocks,
    '  </channel>',
    '</rss>',
    ''
  ].join('\n');
}

/**
 * Injects full homepage SEO, OpenGraph, Twitter, GSC verification, Schema.org (@graph: ClothingStore, WebSite/SearchAction, ItemList),
 * and first-wave `<noscript>` crawlable category & product links.
 */
export function injectHomepageSeoIntoHtml(opts: {
  templateHtml: string;
  origin: string;
  settings: any;
  groups: any[];
  feedback?: Feedback[];
  env?: Record<string, string | undefined>;
}): string {
  const { templateHtml, origin, settings, groups, env } = opts;
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const shopName = String(settings?.shopName || SHOP.shopName).trim() || SHOP.shopName;
  const title = defaultHomepageSeoTitle(settings);
  const description = defaultHomepageSeoDescription(settings);
  const keywords = defaultHomepageSeoKeywords(settings);
  const canonicalUrl = `${cleanOrigin}/`;
  const ogImageUrl = `${cleanOrigin}/api/og/storefront.jpg?v=4`;
  const gscToken = resolveGoogleSiteVerification(settings, env);
  const bingToken = resolveBingSiteVerification(env);
  const categories = getVisibleCategories(settings);
  const items = flattenCatalog(groups);
  const deliveryFee = deliveryFeeOf(settings);
  const minDays = typeof settings?.seo?.deliveryMinDays === 'number' ? settings.seo.deliveryMinDays : 1;
  const maxDays = typeof settings?.seo?.deliveryMaxDays === 'number' ? settings.seo.deliveryMaxDays : 4;
  const returnDays = typeof settings?.seo?.returnDays === 'number' ? settings.seo.returnDays : 7;

  const sameAs = [
    sanitizePublicSocialUrl(settings?.facebookUrl),
    sanitizePublicSocialUrl(settings?.instagramUrl),
    sanitizePublicSocialUrl(settings?.tiktokUrl)
  ].filter(Boolean);

  const storeNode: Record<string, unknown> = {
    '@type': 'ClothingStore',
    '@id': `${cleanOrigin}/#store`,
    name: shopName,
    url: canonicalUrl,
    description,
    image: ogImageUrl,
    logo: {
      '@type': 'ImageObject',
      url: `${cleanOrigin}/assets/brand-icon-512.png`
    },
    priceRange: 'NPR',
    currenciesAccepted: 'NPR',
    paymentAccepted: 'Cash on Delivery',
    areaServed: {
      '@type': 'Country',
      name: 'Nepal'
    },
    address: {
      '@type': 'PostalAddress',
      addressLocality: String(settings?.location || 'Kathmandu').trim() || 'Kathmandu',
      addressCountry: 'NP'
    }
  };
  if (settings?.phone) storeNode.telephone = String(settings.phone).trim();
  if (settings?.email) storeNode.email = String(settings.email).trim();
  if (sameAs.length > 0) storeNode.sameAs = sameAs;

  const websiteNode: Record<string, unknown> = {
    '@type': 'WebSite',
    '@id': `${cleanOrigin}/#website`,
    url: canonicalUrl,
    name: shopName,
    description,
    publisher: { '@id': `${cleanOrigin}/#store` },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${cleanOrigin}/?q={search_term_string}`
      },
      'query-input': 'required name=search_term_string'
    }
  };

  const faqNode: Record<string, unknown> = {
    '@type': 'FAQPage',
    mainEntity: [
      {
        '@type': 'Question',
        name: `Does ${shopName} deliver across Nepal and offer Cash on Delivery?`,
        acceptedAnswer: {
          '@type': 'Answer',
          text: `Yes, ${shopName} delivers across all 77 districts of Nepal in ${minDays} to ${maxDays} days with Cash on Delivery (delivery charge Rs. ${formatNprNumber(deliveryFee)}).`
        }
      },
      {
        '@type': 'Question',
        name: `What is the return policy at ${shopName}?`,
        acceptedAnswer: {
          '@type': 'Answer',
          text: returnDays > 0
            ? `${shopName} offers a ${returnDays}-day return window on eligible apparel items.`
            : `Please contact ${shopName} directly for exchange and sizing support.`
        }
      }
    ]
  };

  const graph: Record<string, unknown>[] = [storeNode, websiteNode, faqNode];

  if (items.length > 0) {
    graph.push({
      '@type': 'ItemList',
      name: `${shopName} Featured Collection`,
      numberOfItems: Math.min(items.length, 24),
      itemListElement: items.slice(0, 24).map(({ product, slug }, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        url: `${cleanOrigin}/product/${encodeURIComponent(slug)}`,
        name: String(product?.name || 'Product')
      }))
    });
  }

  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': graph
  }).replace(/</g, '\\u003c');

  const tags: string[] = [
    `<title>${escapeHtmlAttr(title)}</title>`,
    `<meta name="description" content="${escapeHtmlAttr(description)}" />`,
    `<meta name="keywords" content="${escapeHtmlAttr(keywords)}" />`,
    `<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />`,
    `<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}" />`,
    `<meta property="og:site_name" content="${escapeHtmlAttr(shopName)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:locale" content="en_NP" />`,
    `<meta property="og:title" content="${escapeHtmlAttr(title)}" />`,
    `<meta property="og:description" content="${escapeHtmlAttr(description)}" />`,
    `<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}" />`,
    `<meta property="og:image" content="${escapeHtmlAttr(ogImageUrl)}" />`,
    `<meta property="og:image:type" content="image/jpeg" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${escapeHtmlAttr(title)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtmlAttr(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtmlAttr(description)}" />`,
    `<meta name="twitter:image" content="${escapeHtmlAttr(ogImageUrl)}" />`,
    ...(gscToken ? [`<meta name="google-site-verification" content="${escapeHtmlAttr(gscToken)}" />`] : []),
    ...(bingToken ? [`<meta name="msvalidate.01" content="${escapeHtmlAttr(bingToken)}" />`] : []),
    `<script type="application/ld+json">${jsonLd}</script>`
  ];

  // Crawlable first-pass semantic navigation for search engines
  const catLinks = categories
    .map(
      (c) =>
        `<li><a href="/category/${encodeURIComponent(categorySlugFor(c))}">${escapeHtmlAttr(c.name)}</a></li>`
    )
    .join('');
  const prodLinks = items
    .slice(0, 40)
    .map(({ product, group, slug }) => {
      const catId = itemCategoryId(product, group);
      const p = computePrice(Number(product?.price) || 0, catId, settings);
      return `<li><a href="/product/${encodeURIComponent(slug)}">${escapeHtmlAttr(product.name)} — Rs. ${formatNprNumber(p.price)}</a></li>`;
    })
    .join('');

  const noscriptHtml = [
    `<main style="max-width:960px;margin:24px auto;padding:16px;font-family:sans-serif">`,
    `<h1>${escapeHtmlAttr(title)}</h1>`,
    `<p>${escapeHtmlAttr(description)}</p>`,
    catLinks ? `<nav aria-label="Shop categories"><h2>Categories</h2><ul>${catLinks}</ul></nav>` : '',
    prodLinks ? `<section><h2>Products</h2><ul>${prodLinks}</ul></section>` : '',
    `</main>`
  ].join('');

  return injectHeadAndNoscript(templateHtml, tags, noscriptHtml);
}

/**
 * Injects category landing page SEO (`/category/:slug`) with CollectionPage, BreadcrumbList, and ItemList JSON-LD
 * plus crawlable product links.
 */
export function injectCategorySeoIntoHtml(opts: {
  templateHtml: string;
  origin: string;
  category: ResolvedCategory;
  canonicalSlug: string;
  groups: any[];
  settings: any;
  env?: Record<string, string | undefined>;
}): string {
  const { templateHtml, origin, category, canonicalSlug, groups, settings, env } = opts;
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const shopName = String(settings?.shopName || SHOP.shopName).trim() || SHOP.shopName;
  const titleSuffix = String(settings?.seo?.titleSuffix || shopName).trim() || shopName;
  const canonicalUrl = `${cleanOrigin}/category/${encodeURIComponent(canonicalSlug)}`;
  const ogImageUrl = `${cleanOrigin}/api/og/category-image/${encodeURIComponent(canonicalSlug)}.jpg`;
  const gscToken = resolveGoogleSiteVerification(settings, env);
  const bingToken = resolveBingSiteVerification(env);

  const allItems = flattenCatalog(groups);
  const categoryItems =
    category.id === 'new_arrivals'
      ? [...allItems]
          .sort((a, b) => Date.parse(String(b.product?.createdAt || 0)) - Date.parse(String(a.product?.createdAt || 0)))
          .slice(0, 40)
      : allItems.filter(({ product, group }) => itemMatchesCategory(product, group, category.id));

  const title = `${category.name} Online in Nepal | ${titleSuffix}`;
  const rawCatDesc = String(category.description || '').trim();
  const countSnippet = categoryItems.length > 0 ? ` Browse ${categoryItems.length} styles.` : '';
  let description = rawCatDesc
    ? `Shop ${category.name} online in Nepal at ${shopName}. ${rawCatDesc}.${countSnippet} Cash on Delivery & 77-district shipping.`
    : `Shop ${category.name} online in Nepal at ${shopName}.${countSnippet} Fast 77-district delivery and Cash on Delivery.`;
  if (description.length > 160) {
    description = `${description.slice(0, 157).trimEnd()}...`;
  }

  const graph: Record<string, unknown>[] = [
    {
      '@type': 'CollectionPage',
      '@id': `${canonicalUrl}#webpage`,
      url: canonicalUrl,
      name: title,
      description,
      isPartOf: { '@id': `${cleanOrigin}/#website` },
      about: { '@id': `${cleanOrigin}/#store` }
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: shopName,
          item: `${cleanOrigin}/`
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: category.name,
          item: canonicalUrl
        }
      ]
    }
  ];

  if (categoryItems.length > 0) {
    graph.push({
      '@type': 'ItemList',
      name: `${category.name} at ${shopName}`,
      numberOfItems: Math.min(categoryItems.length, 36),
      itemListElement: categoryItems.slice(0, 36).map(({ product, slug }, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        url: `${cleanOrigin}/product/${encodeURIComponent(slug)}`,
        name: String(product?.name || 'Product')
      }))
    });
  }

  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': graph
  }).replace(/</g, '\\u003c');

  const tags: string[] = [
    `<title>${escapeHtmlAttr(title)}</title>`,
    `<meta name="description" content="${escapeHtmlAttr(description)}" />`,
    `<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />`,
    `<link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}" />`,
    `<meta property="og:site_name" content="${escapeHtmlAttr(shopName)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:locale" content="en_NP" />`,
    `<meta property="og:title" content="${escapeHtmlAttr(title)}" />`,
    `<meta property="og:description" content="${escapeHtmlAttr(description)}" />`,
    `<meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}" />`,
    `<meta property="og:image" content="${escapeHtmlAttr(ogImageUrl)}" />`,
    `<meta property="og:image:alt" content="${escapeHtmlAttr(category.name)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtmlAttr(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtmlAttr(description)}" />`,
    `<meta name="twitter:image" content="${escapeHtmlAttr(ogImageUrl)}" />`,
    ...(gscToken ? [`<meta name="google-site-verification" content="${escapeHtmlAttr(gscToken)}" />`] : []),
    ...(bingToken ? [`<meta name="msvalidate.01" content="${escapeHtmlAttr(bingToken)}" />`] : []),
    `<script type="application/ld+json">${jsonLd}</script>`
  ];

  const prodLinks = categoryItems
    .slice(0, 50)
    .map(({ product, group, slug }) => {
      const catId = itemCategoryId(product, group);
      const p = computePrice(Number(product?.price) || 0, catId, settings);
      return `<li><a href="/product/${encodeURIComponent(slug)}">${escapeHtmlAttr(product.name)} — Rs. ${formatNprNumber(p.price)}</a></li>`;
    })
    .join('');

  const noscriptHtml = [
    `<main style="max-width:960px;margin:24px auto;padding:16px;font-family:sans-serif">`,
    `<p><a href="/">← Back to ${escapeHtmlAttr(shopName)}</a></p>`,
    `<h1>${escapeHtmlAttr(category.name)}</h1>`,
    `<p>${escapeHtmlAttr(description)}</p>`,
    prodLinks ? `<ul>${prodLinks}</ul>` : `<p>Explore our latest ${escapeHtmlAttr(category.name)} collection.</p>`,
    `</main>`
  ].join('');

  return injectHeadAndNoscript(templateHtml, tags, noscriptHtml);
}

/**
 * Clean HTTP 404 SEO head (prevents Google Search Console soft-404 errors).
 */
export function injectNotFoundSeoIntoHtml(opts: { templateHtml: string; settings: any; title?: string }): string {
  const shopName = String(opts.settings?.shopName || SHOP.shopName).trim() || SHOP.shopName;
  const pageTitle = opts.title || `Page Not Found | ${shopName}`;
  const tags = [
    `<title>${escapeHtmlAttr(pageTitle)}</title>`,
    `<meta name="robots" content="noindex, follow" />`
  ];
  return injectHeadAndNoscript(opts.templateHtml, tags);
}

/**
 * Resolves the store's new brand logo PNG buffer from disk for compositing into OpenGraph share cards.
 */
function loadBrandLogoBuffer(publicDir?: string): Buffer | null {
  const candidates = [
    publicDir ? path.join(publicDir, 'assets', 'brand-icon-512.png') : '',
    path.resolve(process.cwd(), 'public', 'assets', 'brand-icon-512.png'),
    path.resolve(process.cwd(), 'dist', 'assets', 'brand-icon-512.png')
  ].filter(Boolean);
  for (const p of candidates) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) {
        return fs.readFileSync(p);
      }
    } catch {
      /* try next candidate */
    }
  }
  return null;
}

/**
 * Renders a 1200x630 OpenGraph storefront cover JPEG using `sharp`.
 * Always brands the share preview with the new shop logo emblem.
 */
export async function renderStorefrontOgBanner(opts: {
  settings: any;
  productsCount: number;
  deps: ImageResolutionDeps;
}): Promise<Buffer> {
  const { settings, productsCount, deps } = opts;
  const logoBuf = loadBrandLogoBuffer(deps.publicDir);

  const bannerCandidate = String(settings?.homeBannerUrl || '').trim();
  if (bannerCandidate) {
    const src = await resolveProductOgImageSource([bannerCandidate], deps);
    if (src && src.kind === 'buffer') {
      try {
        let pipeline = sharp(src.buffer)
          .rotate()
          .resize(1200, 630, { fit: 'cover', position: 'centre' })
          .flatten({ background: '#0f172a' });
        if (logoBuf) {
          const badgeLogo = await sharp(logoBuf)
            .resize(112, 112, { fit: 'contain', background: '#faf9f4' })
            .png()
            .toBuffer();
          const badgeFrame = Buffer.from(
            `<svg width="136" height="136" viewBox="0 0 136 136" xmlns="http://www.w3.org/2000/svg"><rect x="2" y="2" width="132" height="132" rx="28" fill="#faf9f4" stroke="rgba(15,23,42,0.18)" stroke-width="3"/></svg>`
          );
          pipeline = pipeline.composite([
            { input: badgeFrame, top: 32, left: 1032 },
            { input: badgeLogo, top: 44, left: 1044 }
          ]);
        }
        return await pipeline.jpeg({ quality: 86, mozjpeg: true }).toBuffer();
      } catch {
        /* fall through to studio SVG card */
      }
    }
  }

  const shopName = String(settings?.shopName || SHOP.shopName).trim() || SHOP.shopName;
  const location = String(settings?.location || 'All 77 Districts of Nepal').trim();
  const tagline = defaultHomepageSeoDescription(settings).slice(0, 108);
  const badgeText =
    productsCount > 0
      ? `${productsCount}+ Styles Ready to Ship · Cash on Delivery`
      : 'Nepal 77-District Delivery · Cash on Delivery';

  const hasLogo = Boolean(logoBuf);
  const titleSize = shopName.length > 18 ? 58 : 68;
  const line1 = tagline.slice(0, hasLogo ? 46 : 62);
  const line2 = tagline.length > (hasLogo ? 46 : 62) ? tagline.slice(hasLogo ? 46 : 62, hasLogo ? 92 : 124) : '';

  const svg = `<svg width="1200" height="630" viewBox="0 0 1200 630" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#090d16"/>
        <stop offset="55%" stop-color="#0f1f24"/>
        <stop offset="100%" stop-color="#0d3b38"/>
      </linearGradient>
    </defs>
    <rect width="1200" height="630" fill="url(#bg)"/>
    <rect x="48" y="48" width="1104" height="534" rx="28" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="2"/>
    ${hasLogo ? `<rect x="782" y="143" width="320" height="320" rx="44" fill="#faf9f4" stroke="rgba(94,234,212,0.35)" stroke-width="3"/>` : ''}
    <text x="96" y="160" fill="#5eead4" font-family="sans-serif" font-size="21" font-weight="700" letter-spacing="3">${escapeXml(location.toUpperCase().slice(0, 34))}</text>
    <text x="96" y="258" fill="#ffffff" font-family="serif" font-size="${titleSize}" font-weight="700">${escapeXml(shopName.slice(0, 24))}</text>
    <text x="96" y="330" fill="#cbd5e1" font-family="sans-serif" font-size="26">${escapeXml(line1)}</text>
    ${line2 ? `<text x="96" y="370" fill="#cbd5e1" font-family="sans-serif" font-size="26">${escapeXml(line2)}</text>` : ''}
    <rect x="96" y="446" width="632" height="56" rx="14" fill="rgba(20,184,166,0.18)" stroke="rgba(94,234,212,0.45)" stroke-width="1.5"/>
    <text x="124" y="482" fill="#99f6e4" font-family="sans-serif" font-size="21" font-weight="600">${escapeXml(badgeText)}</text>
  </svg>`;

  if (logoBuf) {
    try {
      const renderedLogo = await sharp(logoBuf)
        .resize(272, 272, { fit: 'contain', background: '#faf9f4' })
        .png()
        .toBuffer();
      return await sharp(Buffer.from(svg))
        .composite([{ input: renderedLogo, left: 806, top: 167 }])
        .jpeg({ quality: 88, mozjpeg: true })
        .toBuffer();
    } catch {
      /* fall through to plain SVG render */
    }
  }

  return await sharp(Buffer.from(svg)).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
}
