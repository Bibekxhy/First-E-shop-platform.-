import { productPathFor, resolveProductSlug, type SlugProductLike } from './productSlug';
import { pickPrimaryProductImage } from './productImage';
import { getCachedProductShareCode, resolveProductShareCode } from './productShareCode';
import { SHOP } from '../shopConfig';

export interface ShareableProduct extends SlugProductLike {
  id: string;
  name: string;
  code?: string;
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
  allProducts?: SlugProductLike[],
  customerName?: string
): { title: string; text: string; url: string; copyText: string; slug: string } => {
  const slug = resolveProductSlug(product, allProducts);
  const url = productShareLink({ ...product, slug }, allProducts);
  const formattedPrice = formatSharePrice(price);
  const summary = shortProductSummary(product.description);
  const code = getCachedProductShareCode(product);
  const senderName = String(customerName || '').trim() || 'Guest';
  const headline = `${product.name} — Rs. ${formattedPrice}`;
  const textLines = [`I am ${senderName}`, headline];
  if (code) textLines.push(`Product Code: ${code}`);
  if (summary) textLines.push(summary);
  const text = textLines.join('\n');
  const copyText = `${text}\nCheck it out: ${url}`;
  const title = shopName ? `${product.name} | ${shopName}` : product.name;
  return { title, text, url, copyText, slug };
};

export type ShareResult = 'shared' | 'whatsapp' | 'copied' | 'cancelled' | 'failed';

export interface ShareProductOptions {
  selectedImageUrl?: string;
  shopLogoUrl?: string;
  customerName?: string;
}

const isAbortError = (e: unknown): boolean =>
  (e instanceof Error && e.name === 'AbortError') ||
  (typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'AbortError');

const decodeDataImageBlob = (dataUrl: string): Blob | null => {
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx <= 0) return null;
    const header = dataUrl.slice(0, commaIdx);
    const mimeMatch = /^data:(image\/[a-z0-9.+-]+);base64$/i.exec(header);
    if (!mimeMatch || typeof atob !== 'function') return null;
    const binary = atob(dataUrl.slice(commaIdx + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mimeMatch[1].toLowerCase() });
  } catch {
    return null;
  }
};

const convertImageBlobToJpeg = (blob: Blob): Promise<Blob | null> =>
  new Promise((resolve) => {
    if (typeof document === 'undefined' || typeof Image === 'undefined' || typeof URL === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const objUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          const maxEdge = 1200;
          const w = img.naturalWidth || 800;
          const h = img.naturalHeight || 800;
          const scale = Math.min(1, maxEdge / Math.max(w, h));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            URL.revokeObjectURL(objUrl);
            resolve(null);
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(
            (out) => {
              URL.revokeObjectURL(objUrl);
              resolve(out);
            },
            'image/jpeg',
            0.9
          );
        } catch {
          URL.revokeObjectURL(objUrl);
          resolve(null);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        resolve(null);
      };
      img.src = objUrl;
    } catch {
      resolve(null);
    }
  });

const fetchShareableProductImageFile = async (
  imageUrl: string,
  slug: string,
  timeoutMs = 2500
): Promise<File | null> => {
  const cleanUrl = String(imageUrl || '').trim();
  if (!cleanUrl || typeof File === 'undefined') return null;
  let blob: Blob | null = null;
  if (cleanUrl.startsWith('data:image/')) {
    blob = decodeDataImageBlob(cleanUrl);
  } else if (typeof fetch === 'function') {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl && typeof setTimeout === 'function' ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(cleanUrl, {
        cache: 'force-cache',
        ...(ctrl ? { signal: ctrl.signal } : {})
      });
      if (res.ok) {
        const fetched = await res.blob();
        if (fetched.size > 0 && (!fetched.type || fetched.type.startsWith('image/'))) {
          blob = fetched;
        }
      }
    } catch {
      /* ignore and fall back cleanly */
    } finally {
      if (timer !== null && typeof clearTimeout === 'function') clearTimeout(timer);
    }
  }
  if (!blob || blob.size === 0) return null;

  let mimeType = (blob.type || 'image/jpeg').toLowerCase();
  if (mimeType !== 'image/jpeg' && mimeType !== 'image/png') {
    const jpegBlob = await convertImageBlobToJpeg(blob);
    if (jpegBlob && jpegBlob.size > 0) {
      blob = jpegBlob;
      mimeType = 'image/jpeg';
    } else if (!mimeType.startsWith('image/')) {
      mimeType = 'image/jpeg';
    }
  }

  const safeBase =
    String(slug || 'product')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'product';
  const ext = mimeType === 'image/png' ? 'png' : 'jpg';
  return new File([blob], `${safeBase}.${ext}`, { type: mimeType });
};

/**
 * Shares a product using a single reusable flow:
 * - Automatically designates the selected/primary product image (never a site logo) and attaches it
 *   directly via Web Share API Level 2 (`navigator.share({ files: [productImage], title, text })`)
 *   so mobile share sheets preview and send the real product photo alongside name, price & link.
 * - Falls back cleanly to URL Web Share (`navigator.share({ title, text, url })`), Clipboard copy,
 *   or WhatsApp deep link when file-sharing is unavailable.
 */
export const shareProduct = async (
  product: ShareableProduct,
  price: number | string,
  shopName?: string,
  allProducts?: SlugProductLike[],
  options?: ShareProductOptions
): Promise<ShareResult> => {
  const resolvedCode = getCachedProductShareCode(product) || (await resolveProductShareCode(product));
  const productWithCode = resolvedCode ? { ...product, code: resolvedCode } : product;
  const { title, text, url, copyText, slug } = buildProductSharePayload(
    productWithCode,
    price,
    shopName,
    allProducts,
    options?.customerName
  );
  const selectedImg = pickPrimaryProductImage(productWithCode, {
    selectedImageUrl: options?.selectedImageUrl,
    shopLogoUrl: options?.shopLogoUrl
  });

  // Keep page OG/Twitter image tags synchronized with the selected product photo (never a stale site logo)
  if (selectedImg && typeof document !== 'undefined') {
    const origin = getOrigin();
    const absImg = selectedImg.startsWith('http')
      ? selectedImg
      : selectedImg.startsWith('/') && origin
      ? `${origin}${selectedImg}`
      : '';
    if (absImg) {
      setMetaTag('property', 'og:image', absImg);
      setMetaTag('name', 'twitter:image', absImg);
    }
  }

  try {
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    if (nav && typeof nav.share === 'function') {
      // 1) Web Share API Level 2: attach the actual selected product image file
      if (selectedImg && typeof nav.canShare === 'function' && typeof File !== 'undefined') {
        const productFile = await fetchShareableProductImageFile(selectedImg, slug);
        if (productFile) {
          const shareWithFilePayload: ShareData = {
            files: [productFile],
            title,
            text: copyText
          };
          let canShareFile = false;
          try {
            canShareFile = nav.canShare(shareWithFilePayload);
          } catch {
            try {
              canShareFile = nav.canShare({ files: [productFile] });
            } catch {
              canShareFile = false;
            }
          }
          if (canShareFile) {
            try {
              await nav.share(shareWithFilePayload);
              return 'shared';
            } catch (e: unknown) {
              if (isAbortError(e)) return 'cancelled';
              /* fall through to URL share below if OS/browser refused file share */
            }
          }
        }
      }

      // 2) Standard Web Share API fallback (desktop / browsers without file share)
      try {
        await nav.share({ title, text, url });
        return 'shared';
      } catch (e: unknown) {
        if (isAbortError(e)) {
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
