import { productPathFor, resolveProductSlug, type SlugProductLike } from './productSlug';
import { pickPrimaryProductImage } from './productImage';
import { SHOP } from '../shopConfig';

export interface ShareableProduct extends SlugProductLike {
  id: string;
  name: string;
  description?: string;
  imageUrl?: string;
  images?: string[];
  selectedImageUrl?: string;
  backImages?: string[];
  extraAngles?: string[][];
  comboParts?: Array<{ imageUrl?: string }>;
}

const getOrigin = (): string => {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return '';
};

/**
 * Generates the canonical, clean, human-readable product URL:
 * e.g. https://shop.example/product/red-full-combo
 */
export const productShareLink = (
  productOrId: string | ShareableProduct,
  allProducts?: SlugProductLike[]
): string => {
  const origin = getOrigin();
  if (typeof productOrId === 'string') {
    const clean = String(productOrId || '').trim();
    return `${origin}/product/${encodeURIComponent(clean)}`;
  }
  const path = productPathFor(productOrId, allProducts);
  return `${origin}${path}`;
};

export const formatSharePrice = (price: number | string): string => {
  const s = String(price ?? '').trim();
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const num = Math.round(Number(s));
    if (Number.isFinite(num)) return num.toLocaleString('en-US');
  }
  return s || '0';
};

const shortProductSummary = (raw?: string): string => {
  const cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.length > 96 ? `${cleaned.slice(0, 93).trimEnd()}...` : cleaned;
};

export const buildProductSharePayload = (
  product: ShareableProduct,
  price: number | string,
  shopName?: string,
  allProducts?: SlugProductLike[]
): { title: string; text: string; url: string; copyText: string; slug: string } => {
  const slug = resolveProductSlug(product, allProducts);
  const url = productShareLink({ ...product, slug }, allProducts);
  const formattedPrice = formatSharePrice(price);
  const summary = shortProductSummary(product.description);
  const headline = `${product.name} — Rs. ${formattedPrice}`;
  const text = summary ? `${headline}\n${summary}` : headline;
  const copyText = `${text}\nCheck it out: ${url}`;
  const title = shopName ? `${product.name} | ${shopName}` : product.name;
  return { title, text, url, copyText, slug };
};

export type ShareResult = 'shared' | 'whatsapp' | 'copied' | 'cancelled' | 'failed';

/**
 * Shares a product using a single reusable flow:
 * - Native Web Share API (`navigator.share({ title, text, url })`) so the OS share sheet
 *   receives the clean canonical product URL and concise product details immediately.
 * - Receiving platforms (WhatsApp, Messenger, Facebook, X, Gmail, etc.) crawl `/product/<slug>`
 *   for server-rendered product-specific Open Graph / Twitter Card image & metadata.
 * - Falls back cleanly to Clipboard copy or WhatsApp deep link when Web Share is unavailable.
 */
export const shareProduct = async (
  product: ShareableProduct,
  price: number | string,
  shopName?: string,
  allProducts?: SlugProductLike[]
): Promise<ShareResult> => {
  const { title, text, url, copyText } = buildProductSharePayload(product, price, shopName, allProducts);
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    if (nav && typeof nav.share === 'function') {
      try {
        await nav.share({ title, text, url });
        return 'shared';
      } catch (e: unknown) {
        if ((e instanceof Error && e.name === 'AbortError') || (typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'AbortError')) {
          return 'cancelled';
        }
        /* fall through cleanly to clipboard / WhatsApp when OS/browser refuses Web Share */
      }
    }
    try {
      if (nav?.clipboard?.writeText) {
        await nav.clipboard.writeText(copyText);
        return 'copied';
      }
    } catch {
      /* try legacy textarea copy fallback */
    }
    if (typeof document !== 'undefined') {
      const ta = document.createElement('textarea');
      ta.value = copyText;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        /* ignore */
      }
      document.body.removeChild(ta);
      if (ok) return 'copied';
    }
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(`https://wa.me/?text=${encodeURIComponent(copyText)}`, '_blank', 'noopener,noreferrer');
      return 'whatsapp';
    }
    return 'failed';
  } catch {
    return 'failed';
  }
};

const setMetaTag = (attr: 'name' | 'property', key: string, content: string) => {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!content) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
};

const setCanonicalLink = (href: string) => {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!href) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
};

/**
 * Keeps browser `<head>` SEO/OG/canonical tags synchronized when viewing a product route on the client.
 */
export const syncProductDocumentHead = (opts: {
  product: ShareableProduct;
  price: number | string;
  shopName?: string;
  shopLogoUrl?: string;
  canonicalUrl: string;
}) => {
  if (typeof document === 'undefined') return;
  const shop = String(opts.shopName || SHOP.appName).trim() || SHOP.appName;
  const formattedPrice = formatSharePrice(opts.price);
  const desc = shortProductSummary(opts.product.description) || `${opts.product.name} — Rs. ${formattedPrice}. Shop now at ${shop}.`;
  const primaryImg = pickPrimaryProductImage(opts.product, { shopLogoUrl: opts.shopLogoUrl });
  const absImg =
    primaryImg && typeof window !== 'undefined'
      ? primaryImg.startsWith('http')
        ? primaryImg
        : primaryImg.startsWith('/')
        ? `${window.location.origin}${primaryImg}`
        : ''
      : '';

  document.title = `${opts.product.name} — Rs. ${formattedPrice} | ${shop}`;
  setCanonicalLink(opts.canonicalUrl);
  setMetaTag('name', 'description', desc);
  setMetaTag('property', 'og:type', 'product');
  setMetaTag('property', 'og:title', `${opts.product.name} — Rs. ${formattedPrice}`);
  setMetaTag('property', 'og:description', desc);
  setMetaTag('property', 'og:url', opts.canonicalUrl);
  setMetaTag('name', 'twitter:title', `${opts.product.name} — Rs. ${formattedPrice}`);
  setMetaTag('name', 'twitter:description', desc);
  if (absImg) {
    setMetaTag('property', 'og:image', absImg);
    setMetaTag('name', 'twitter:image', absImg);
    setMetaTag('name', 'twitter:card', 'summary_large_image');
  } else {
    setMetaTag('property', 'og:image', '');
    setMetaTag('name', 'twitter:image', '');
    setMetaTag('name', 'twitter:card', 'summary');
  }
};

export const syncCategoryDocumentHead = (opts: {
  categoryName: string;
  categoryDescription?: string;
  productCount?: number;
  shopName?: string;
  canonicalUrl: string;
  imageUrl?: string;
}) => {
  if (typeof document === 'undefined') return;
  const shop = String(opts.shopName || SHOP.appName).trim() || SHOP.appName;
  const title = `${opts.categoryName} Online in Nepal | ${shop}`;
  const raw = String(opts.categoryDescription || '').trim();
  const countTxt = opts.productCount && opts.productCount > 0 ? ` Browse ${opts.productCount} styles.` : '';
  let desc = raw
    ? `Shop ${opts.categoryName} online in Nepal at ${shop}. ${raw}.${countTxt} Cash on Delivery & 77-district shipping.`
    : `Shop ${opts.categoryName} online in Nepal at ${shop}.${countTxt} Fast 77-district delivery and Cash on Delivery.`;
  if (desc.length > 160) desc = `${desc.slice(0, 157).trimEnd()}...`;
  const origin = getOrigin();
  const rawImg = String(opts.imageUrl || '').trim();
  const absImg = rawImg
    ? rawImg.startsWith('http')
      ? rawImg
      : rawImg.startsWith('/') && origin
      ? `${origin}${rawImg}`
      : ''
    : origin
    ? `${origin}/api/og/storefront.jpg?v=4`
    : '';
  document.title = title;
  setCanonicalLink(opts.canonicalUrl);
  setMetaTag('name', 'description', desc);
  setMetaTag('property', 'og:site_name', shop);
  setMetaTag('property', 'og:type', 'website');
  setMetaTag('property', 'og:title', title);
  setMetaTag('property', 'og:description', desc);
  setMetaTag('property', 'og:url', opts.canonicalUrl);
  setMetaTag('name', 'twitter:title', title);
  setMetaTag('name', 'twitter:description', desc);
  if (absImg) {
    setMetaTag('property', 'og:image', absImg);
    setMetaTag('name', 'twitter:image', absImg);
    setMetaTag('name', 'twitter:card', 'summary_large_image');
  }
};

export const restoreDefaultDocumentHead = (shopName?: string) => {
  if (typeof document === 'undefined') return;
  const shop = String(shopName || SHOP.appName).trim() || SHOP.appName;
  const fullTitle = `${shop} — Online Clothing & Fashion Store in Nepal`;
  const defaultDesc = `Shop men's, women's, and kids' clothing, footwear, and trending fashion online at ${shop}. Cash on Delivery & fast delivery across all 77 districts of Nepal.`;
  const origin = getOrigin();
  const homeUrl = origin ? `${origin}/` : '/';
  document.title = fullTitle;
  setCanonicalLink(homeUrl);
  setMetaTag('name', 'description', defaultDesc);
  setMetaTag('property', 'og:type', 'website');
  setMetaTag('property', 'og:title', fullTitle);
  setMetaTag('property', 'og:description', defaultDesc);
  setMetaTag('property', 'og:url', homeUrl);
  setMetaTag('name', 'twitter:title', fullTitle);
  setMetaTag('name', 'twitter:description', defaultDesc);
  if (origin) {
    setMetaTag('property', 'og:image', `${origin}/api/og/storefront.jpg?v=4`);
    setMetaTag('name', 'twitter:image', `${origin}/api/og/storefront.jpg?v=4`);
  }
};
