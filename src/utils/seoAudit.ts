import type { ProductGroup, ProductItem, StoreSettings } from '../types/store';
import { collectProductImageCandidates } from './productImage.ts';
import { resolveProductSlug } from './productSlug.ts';
import { itemCategoryId } from '../data/categories.ts';
import { SHOP } from '../shopConfig.ts';

export type SeoCheckStatus = 'pass' | 'warn' | 'fail';

export interface SeoHealthCheck {
  id: string;
  label: string;
  status: SeoCheckStatus;
  detail: string;
  tip?: string;
}

export interface ProductSeoIssueItem {
  productId: string;
  groupId: string;
  name: string;
  slug: string;
  category: string;
  price: number;
  isOutOfStock: boolean;
  issues: string[];
  score: number;
}

export interface CatalogSeoAuditReport {
  score: number;
  grade: 'Excellent' | 'Good' | 'Needs Work' | 'Action Required';
  summary: {
    totalProducts: number;
    inStockProducts: number;
    withDescription: number;
    withGoodDescription: number;
    withPhoto: number;
    withReviews: number;
    duplicateTitles: number;
    shortTitles: number;
    flaggedCount: number;
  };
  checks: SeoHealthCheck[];
  flaggedProducts: ProductSeoIssueItem[];
}

export function isCustomHttpsDomain(url: string): boolean {
  const raw = String(url || '').trim();
  if (!/^https:\/\//i.test(raw)) return false;
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    if (!host || host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local')) return false;
    if (/^ais-(dev|pre)-/i.test(host) || host.endsWith('.aistudio.google.com') || host.endsWith('.run.app')) return false;
    if (/example\.com$/i.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

export function defaultHomepageSeoTitle(settings?: Partial<StoreSettings>): string {
  const custom = String(settings?.seo?.siteTitle || '').trim();
  if (custom) return custom;
  const shopName = String(settings?.shopName || SHOP.shopName).trim() || SHOP.shopName;
  return `${shopName} — Online Clothing & Fashion Store in Nepal`;
}

export function defaultHomepageSeoDescription(settings?: Partial<StoreSettings>): string {
  const custom = String(settings?.seo?.metaDescription || '').trim();
  if (custom) return custom;
  const shopName = String(settings?.shopName || SHOP.shopName).trim() || SHOP.shopName;
  const fee = typeof settings?.deliveryFee === 'number' && settings.deliveryFee === 0
    ? 'free nationwide delivery'
    : 'fast delivery across all 77 districts of Nepal';
  return `Shop men's, women's, and kids' clothing, footwear, and trending fashion online at ${shopName}. Cash on Delivery & ${fee}.`;
}

export function defaultHomepageSeoKeywords(settings?: Partial<StoreSettings>): string {
  const custom = String(settings?.seo?.keywords || '').trim();
  if (custom) return custom;
  const shopName = String(settings?.shopName || SHOP.shopName).trim() || SHOP.shopName;
  return `${shopName}, online clothing store Nepal, fashion shopping Nepal, Kathmandu clothing shop, men fashion Nepal, women clothing Nepal, cash on delivery Nepal`;
}

export function auditStoreSeo(opts: {
  groups: ProductGroup[];
  settings?: Partial<StoreSettings>;
  origin?: string;
  appUrl?: string;
  reviewCountsByProduct?: Record<string, { avg: number; count: number }>;
}): CatalogSeoAuditReport {
  const { groups, settings, origin = '', appUrl = '', reviewCountsByProduct = {} } = opts;
  const allItems: Array<{ item: ProductItem; group: ProductGroup }> = [];
  const rawItems: ProductItem[] = [];
  for (const g of groups || []) {
    for (const item of g?.items || []) {
      if (!item || !item.id) continue;
      allItems.push({ item, group: g });
      rawItems.push(item);
    }
  }

  const titleCounts = new Map<string, number>();
  for (const { item } of allItems) {
    const key = String(item.name || '').trim().toLowerCase();
    if (key) titleCounts.set(key, (titleCounts.get(key) || 0) + 1);
  }

  let inStockProducts = 0;
  let withDescription = 0;
  let withGoodDescription = 0;
  let withPhoto = 0;
  let withReviews = 0;
  let duplicateTitles = 0;
  let shortTitles = 0;
  const flaggedProducts: ProductSeoIssueItem[] = [];

  for (const { item, group } of allItems) {
    const issues: string[] = [];
    const name = String(item.name || '').trim();
    const desc = String(item.description || '').replace(/\s+/g, ' ').trim();
    const candidates = collectProductImageCandidates(item as any, { shopLogoUrl: settings?.logoUrl });
    const hasPhoto = candidates.length > 0;
    const rev = reviewCountsByProduct[String(item.id)];
    const hasReview = Boolean(rev && rev.count > 0);
    const titleKey = name.toLowerCase();
    const isDup = Boolean(titleKey && (titleCounts.get(titleKey) || 0) > 1);

    if (!item.isOutOfStock) inStockProducts++;
    if (desc.length > 0) withDescription++;
    if (desc.length >= 40) withGoodDescription++;
    if (hasPhoto) withPhoto++;
    if (hasReview) withReviews++;
    if (isDup) duplicateTitles++;
    if (name.length < 10) shortTitles++;

    if (!hasPhoto) issues.push('Missing product photo (excluded from Google Shopping)');
    if (!desc) issues.push('Missing product description');
    else if (desc.length < 40) issues.push('Description is too short (aim for 40+ characters with fabric/fit)');
    if (name.length < 10) issues.push('Title is very short — include clothing type, color, or style');
    if (isDup) issues.push('Duplicate product title — make each title unique for Google');
    if (item.isOutOfStock) issues.push('Marked out of stock');

    const prodScore = Math.max(
      0,
      100 -
        (!hasPhoto ? 40 : 0) -
        (!desc ? 30 : desc.length < 40 ? 15 : 0) -
        (name.length < 10 ? 15 : 0) -
        (isDup ? 15 : 0)
    );

    if (issues.length > 0) {
      flaggedProducts.push({
        productId: String(item.id),
        groupId: String(group.id || item.groupId || ''),
        name: name || 'Untitled Product',
        slug: resolveProductSlug(item as any, rawItems as any),
        category: itemCategoryId(item as any, group as any),
        price: Number(item.price) || 0,
        isOutOfStock: Boolean(item.isOutOfStock),
        issues,
        score: prodScore
      });
    }
  }

  flaggedProducts.sort((a, b) => a.score - b.score || b.issues.length - a.issues.length);

  const effectiveDomain = appUrl || origin;
  const customDomainOk = isCustomHttpsDomain(effectiveDomain);
  const gscCode = String(settings?.seo?.googleSiteVerification || '').trim();
  const seoTitle = defaultHomepageSeoTitle(settings);
  const seoDesc = defaultHomepageSeoDescription(settings);
  const hasSocial = Boolean(
    String(settings?.facebookUrl || '').trim() ||
    String(settings?.instagramUrl || '').trim() ||
    String(settings?.tiktokUrl || '').trim()
  );
  const hasContact = Boolean(String(settings?.phone || settings?.whatsapp || '').trim());
  const totalProducts = allItems.length;

  const checks: SeoHealthCheck[] = [
    {
      id: 'domain',
      label: 'Custom HTTPS Domain (APP_URL)',
      status: customDomainOk ? 'pass' : 'warn',
      detail: customDomainOk
        ? `Canonical URLs point to ${effectiveDomain}`
        : effectiveDomain
          ? `Currently using temporary/preview URL (${effectiveDomain})`
          : 'No custom HTTPS domain configured yet',
      tip: customDomainOk
        ? undefined
        : 'Set APP_URL=https://yourdomain.com.np when deploying so Google indexes your custom domain.'
    },
    {
      id: 'gsc',
      label: 'Google Search Console Verification',
      status: gscCode ? 'pass' : 'warn',
      detail: gscCode
        ? 'HTML verification meta tag is active on every page'
        : 'Verification token not entered yet',
      tip: gscCode
        ? undefined
        : 'Add your custom domain in Google Search Console, choose HTML Tag, and paste the code below.'
    },
    {
      id: 'homepage_meta',
      label: 'Homepage Title & Meta Description',
      status:
        seoTitle.length >= 25 && seoTitle.length <= 65 && seoDesc.length >= 100 && seoDesc.length <= 165
          ? 'pass'
          : 'warn',
      detail: `Title: ${seoTitle.length} chars · Description: ${seoDesc.length} chars`,
      tip:
        seoTitle.length >= 25 && seoTitle.length <= 65 && seoDesc.length >= 100 && seoDesc.length <= 165
          ? undefined
          : 'Aim for a 30–60 character title and 120–160 character description mentioning Nepal fashion & delivery.'
    },
    {
      id: 'catalog_photos',
      label: 'Product Images for Google Shopping',
      status: totalProducts === 0 ? 'warn' : withPhoto === totalProducts ? 'pass' : 'fail',
      detail:
        totalProducts === 0
          ? 'Add products to appear in Google Product Search'
          : `${withPhoto} of ${totalProducts} products have valid photos`,
      tip:
        totalProducts > 0 && withPhoto < totalProducts
          ? 'Google Merchant Center rejects products without a clear photo.'
          : undefined
    },
    {
      id: 'catalog_descriptions',
      label: 'Rich Product Descriptions',
      status:
        totalProducts === 0
          ? 'warn'
          : withGoodDescription >= Math.ceil(totalProducts * 0.8)
            ? 'pass'
            : withDescription > 0
              ? 'warn'
              : 'fail',
      detail:
        totalProducts === 0
          ? 'No products to audit yet'
          : `${withGoodDescription} of ${totalProducts} products have 40+ character descriptions`,
      tip:
        totalProducts > 0 && withGoodDescription < totalProducts
          ? 'Add fabric, fit, color, and Nepal styling keywords to product descriptions so customers find them on Google.'
          : undefined
    },
    {
      id: 'brand_trust',
      label: 'Store Contact & Social Profiles (Schema.org)',
      status: hasContact && hasSocial ? 'pass' : hasContact ? 'warn' : 'fail',
      detail:
        hasContact && hasSocial
          ? 'Phone/WhatsApp and social profiles linked in Store structured data'
          : hasContact
            ? 'Contact info set — add Facebook, Instagram, or TikTok links to strengthen brand authority'
            : 'Add store phone/WhatsApp and social links in Owner Profile',
      tip: hasSocial ? undefined : 'Social links populate Schema.org sameAs signals for Google brand recognition.'
    },
    {
      id: 'reviews',
      label: 'Customer Star Ratings (Rich Snippets)',
      status: withReviews > 0 ? 'pass' : 'warn',
      detail:
        withReviews > 0
          ? `${withReviews} product(s) have customer reviews wired into Google star ratings`
          : 'No product reviews yet — stars will appear in Google automatically once buyers rate products',
      tip: withReviews > 0 ? undefined : 'Encourage delivered customers to leave 1–5 star ratings to boost Google click-through rates.'
    }
  ];

  // Weighted score (100 points)
  let score = 0;
  // Built-in technical foundation is always active: robots.txt, sitemap.xml, Shopping feed, JSON-LD, clean slugs = 30 pts
  score += 30;
  // Domain & GSC = 20 pts
  if (customDomainOk) score += 10;
  if (gscCode) score += 10;
  // Meta tags & brand trust = 15 pts
  if (checks.find((c) => c.id === 'homepage_meta')?.status === 'pass') score += 8;
  else score += 4;
  if (hasContact) score += 4;
  if (hasSocial) score += 3;
  // Catalog quality = 35 pts
  if (totalProducts > 0) {
    const photoRatio = withPhoto / totalProducts;
    const descRatio = withGoodDescription / totalProducts;
    const titleRatio = Math.max(0, (totalProducts - duplicateTitles - shortTitles) / totalProducts);
    score += Math.round(photoRatio * 14 + descRatio * 13 + titleRatio * 8);
  } else {
    score += 10; // Empty catalog still has technical readiness
  }

  score = Math.max(0, Math.min(100, score));
  const grade: CatalogSeoAuditReport['grade'] =
    score >= 88 ? 'Excellent' : score >= 70 ? 'Good' : score >= 50 ? 'Needs Work' : 'Action Required';

  return {
    score,
    grade,
    summary: {
      totalProducts,
      inStockProducts,
      withDescription,
      withGoodDescription,
      withPhoto,
      withReviews,
      duplicateTitles,
      shortTitles,
      flaggedCount: flaggedProducts.length
    },
    checks,
    flaggedProducts
  };
}
