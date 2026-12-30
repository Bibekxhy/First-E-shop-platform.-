import { SHOP } from '../shopConfig';
import { isCombo } from './combo';
import { sizeProfileFor } from '../data/sizes';
import { productPathFor } from './productSlug';
import { getCachedProductShareCode, prewarmProductShareCode, resolveProductShareCode } from './productShareCode';

// Direct WhatsApp chat helper for products and combos.
// Primary button always routes directly to the shop's live WhatsApp number configured in Owner Hub
// (`https://wa.me/<number>?text=...`) with a rich canonical `/product/<slug>` preview link and clipboard
// image copy, never emitting private preview URLs (ais-dev-* / ais-pre-*) that trigger a "Cookie check" card.
// Also provides an optional Web Share API Level 2 helper (`shareProductImageWithWhatsApp`) so mobile users
// can attach the actual selected image file directly to WhatsApp without taking a manual screenshot.
const CONFIG_DIGITS = SHOP.whatsapp.replace(/\D/g, '');
export const DEFAULT_SHOP_WHATSAPP =
  CONFIG_DIGITS.startsWith('977') && CONFIG_DIGITS.length > 10 ? CONFIG_DIGITS.slice(3) : CONFIG_DIGITS;

const NO_SIZE_VALUE_RE = /^(free(\s*size)?|one\s*size|no\s*size|n\/a|none)$/i;
const PRIVATE_PREVIEW_HOST_RE = /^(?:ais-(?:dev|pre)-[a-z0-9-]+\.|localhost$|127\.0\.0\.1$|0\.0\.0\.0$|::1$|10\.\d+\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/i;

// Normalizes Owner Hub's WhatsApp contact into international digits for wa.me:
// - "+91 9876543210" (explicit '+') -> "919876543210"
// - "98XXXXXXXX", "098XXXXXXXX", "+977-98XXXXXXXX", "977 98XXXXXXXX" -> "97798XXXXXXXX"
export const shopWhatsAppNumber = (settings: { whatsapp?: string; phone?: string } | undefined): string => {
  const raw = String(settings?.whatsapp || '').trim() || String(settings?.phone || '').trim();
  const digits = raw.replace(/\D/g, '');
  if (!digits) return `977${DEFAULT_SHOP_WHATSAPP}`;
  if (raw.startsWith('+')) return digits;
  if (digits.startsWith('00') && digits.length > 10) return digits.slice(2);
  if (digits.startsWith('977') && digits.length > 10) return digits;
  const local = digits.replace(/^0+/, '');
  return local ? `977${local}` : `977${DEFAULT_SHOP_WHATSAPP}`;
};

/** Plain chat with the shop's WhatsApp account: NO ready-made message (used on the home page). Product buttons use productWhatsAppLink instead. */
export const shopWhatsAppChatLink = (settings: { whatsapp?: string; phone?: string } | undefined): string =>
  `https://wa.me/${shopWhatsAppNumber(settings)}`;

export interface ProductWhatsAppOptions {
  settings: { whatsapp?: string; phone?: string; shopName?: string } | undefined;
  product: {
    id: string;
    slug?: string;
    name: string;
    code?: string;
    description?: string;
    category?: string;
    subcategory?: string;
    availableSizes?: string[];
    comboParts?: unknown[];
    isOutOfStock?: boolean;
    imageUrl?: string;
    images?: string[];
    selectedImageUrl?: string;
  };
  price: number | string;
  size?: string;
  sizeRequired?: boolean;
  customerName?: string;
  isOutOfStock?: boolean;
  selectedImageUrl?: string;
}

export const pickSelectedProductImage = (
  opts: Pick<ProductWhatsAppOptions, 'product' | 'selectedImageUrl'>
): string => {
  const raw =
    opts.selectedImageUrl ||
    opts.product.selectedImageUrl ||
    opts.product.imageUrl ||
    (Array.isArray(opts.product.images) ? opts.product.images[0] : '') ||
    '';
  return String(raw || '').trim();
};

export const isProductSizeRequired = (
  product: ProductWhatsAppOptions['product'],
  opts?: { size?: string; sizeRequired?: boolean }
): boolean => {
  if (typeof opts?.sizeRequired === 'boolean') return opts.sizeRequired;
  if (isCombo(product as any) || String(product.category || '').toLowerCase() === 'combo') return false;
  const sizes = Array.isArray(product.availableSizes)
    ? product.availableSizes.map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  if (sizes.length > 0) {
    return !sizes.every((s) => NO_SIZE_VALUE_RE.test(s));
  }
  if (product.category || product.subcategory) {
    return sizeProfileFor(product.category, product.subcategory).needed;
  }
  const picked = String(opts?.size || '').trim();
  return Boolean(picked && !NO_SIZE_VALUE_RE.test(picked));
};

export const resolveWhatsAppSizeLabel = (opts: ProductWhatsAppOptions): string => {
  if (!isProductSizeRequired(opts.product, { size: opts.size, sizeRequired: opts.sizeRequired })) {
    return 'No size required';
  }
  const picked = String(opts.size || '').trim();
  if (picked && !NO_SIZE_VALUE_RE.test(picked)) {
    return picked;
  }
  const firstReal = (opts.product.availableSizes || []).find((s) => s && !NO_SIZE_VALUE_RE.test(String(s).trim()));
  return firstReal ? String(firstReal).trim() : 'No size required';
};

/**
 * Returns a publicly reachable HTTPS image URL ONLY when it will not hit Google AI Studio's
 * "Cookie check" proxy (`ais-dev-*` / `ais-pre-*`) or localhost.
 */
export const publicProductImageUrl = (imageUrl: string): string => {
  const raw = String(imageUrl || '').trim();
  if (!raw || raw.startsWith('data:')) return '';
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      return u.protocol === 'https:' && !PRIVATE_PREVIEW_HOST_RE.test(u.hostname) ? u.toString() : '';
    } catch {
      return '';
    }
  }
  if (raw.startsWith('/') && typeof window !== 'undefined' && window.location?.origin) {
    try {
      const u = new URL(raw, window.location.origin);
      return u.protocol === 'https:' && !PRIVATE_PREVIEW_HOST_RE.test(u.hostname) ? u.toString() : '';
    } catch {
      return '';
    }
  }
  return '';
};

/**
 * Returns the canonical public HTTPS `/product/<slug>` URL so WhatsApp renders the server-generated
 * Open Graph photo card preview inside the chat. Returns '' on localhost / AI Studio private previews.
 */
export const publicProductShareUrl = (
  product: Pick<ProductWhatsAppOptions['product'], 'id' | 'name' | 'slug'>,
  originOverride?: string
): string => {
  const origin =
    String(originOverride || '').trim() ||
    (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '');
  if (!origin || !product?.id) return '';
  try {
    const path = productPathFor({ id: product.id, name: product.name, slug: product.slug });
    const u = new URL(path, origin);
    return u.protocol === 'https:' && !PRIVATE_PREVIEW_HOST_RE.test(u.hostname) ? u.toString() : '';
  } catch {
    return '';
  }
};

const shortProductDescription = (raw?: string): string => {
  const cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.length > 140 ? `${cleaned.slice(0, 137).trimEnd()}...` : cleaned;
};

export const productWhatsAppText = (opts: ProductWhatsAppOptions): string => {
  const { settings, product, price, customerName } = opts;
  const isOutOfStock = Boolean(opts.isOutOfStock || product.isOutOfStock);
  const sizeLabel = resolveWhatsAppSizeLabel(opts);
  const shortDesc = shortProductDescription(product.description);
  const shareUrl = publicProductShareUrl(product);
  const publicImg = shareUrl ? '' : publicProductImageUrl(pickSelectedProductImage(opts));
  const productCode = (typeof product.code === 'string' && product.code.trim()) || getCachedProductShareCode(product);
  const senderName = String(customerName || '').trim() || 'Guest';
  const shopGreeting = String(settings?.shopName || '').trim();

  if (isOutOfStock) {
    const lines = [
      `Hi${shopGreeting ? ` ${shopGreeting}` : ''}, I am ${senderName}. 🛒 I would like to reserve or pre-order this item in advance:`,
      '',
      `• *Item:* ${product.name}`,
      productCode ? `• *Product Code:* ${productCode}` : '',
      `• *Size:* ${sizeLabel}`,
      `• *Price:* Rs. ${price}/-`,
      shortDesc ? `• *Details:* ${shortDesc}` : '',
      shareUrl ? `• *Link:* ${shareUrl}` : publicImg ? `• *Photo:* ${publicImg}` : '',
      '',
      'Please let me know when it will restock.'
    ].filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== '' && idx < arr.length - 1));
    return lines.join('\n');
  }

  const lines = [
    `Hello${shopGreeting ? ` ${shopGreeting}` : ''}, I am ${senderName}.`,
    `I am interested in: ${product.name}`,
    `Price: Rs ${price} | Size: ${sizeLabel}`,
    shortDesc ? `Details: ${shortDesc}` : '',
    shareUrl ? `Link: ${shareUrl}` : publicImg ? `Photo: ${publicImg}` : '',
    // WhatsApp has no one-tap copy for normal messages; a monospace line is the easiest to select/copy (long-press)
    productCode ? `Product code:\n\`\`\`${productCode}\`\`\`` : '',
    'Is it available?'
  ].filter(Boolean);
  return lines.join('\n');
};

export const productWhatsAppLink = (opts: ProductWhatsAppOptions): string =>
  `https://wa.me/${shopWhatsAppNumber(opts.settings)}?text=${encodeURIComponent(productWhatsAppText(opts))}`;

const blobToPngBlob = (blob: Blob): Promise<Blob | null> =>
  new Promise((resolve) => {
    try {
      const objUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          const maxEdge = 1000;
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
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          canvas.toBlob((out) => {
            URL.revokeObjectURL(objUrl);
            resolve(out);
          }, 'image/png');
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

const fetchImageBlob = async (imageUrl: string, timeoutMs = 5000): Promise<Blob | null> => {
  if (!imageUrl || typeof fetch !== 'function') return null;
  try {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl && typeof window !== 'undefined' ? window.setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(imageUrl, {
        cache: 'force-cache',
        ...(ctrl ? { signal: ctrl.signal } : {})
      });
      if (res.ok) {
        const blob = await res.blob();
        if (blob.size > 0 && (!blob.type || blob.type.startsWith('image/'))) return blob;
      }
    } finally {
      if (timer !== null && typeof window !== 'undefined') window.clearTimeout(timer);
    }
  } catch {
    /* ignore */
  }
  return null;
};

const prewarmedImageUrls = new Set<string>();

/**
 * Lightweight cache warm-up so clicking WhatsApp or Send Photo resolves the image blob immediately
 * (prevents user-gesture expiration on mobile and improves clipboard copy reliability).
 */
export const prewarmProductImage = (
  imageUrl: string,
  product?: { id?: string; slug?: string; code?: string }
): void => {
  if (product) prewarmProductShareCode(product);
  const url = String(imageUrl || '').trim();
  if (!url || url.startsWith('data:') || prewarmedImageUrls.has(url) || typeof fetch !== 'function') return;
  prewarmedImageUrls.add(url);
  if (prewarmedImageUrls.size > 60) {
    const first = prewarmedImageUrls.values().next().value;
    if (first) prewarmedImageUrls.delete(first);
  }
  void fetchImageBlob(url, 6000);
};

const buildImageFileName = (product: ProductWhatsAppOptions['product'], mimeType: string): string => {
  const code = getCachedProductShareCode(product);
  const raw = String(code || product.slug || product.id || 'product')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'product';
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  return `${raw}.${ext}`;
};

/**
 * Returns true when the current browser supports Web Share API Level 2 file sharing.
 */
export const canShareProductImageFile = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && typeof File !== 'undefined';
};

export type WhatsAppFileShareResult = 'shared' | 'cancelled' | 'unsupported' | 'failed';

/**
 * Shares the actual selected product image file + caption through the native OS share sheet
 * (Web Share API Level 2). On Android Chrome and iOS Safari, choosing WhatsApp attaches the real
 * photo automatically with zero manual screenshots.
 */
export const shareProductImageWithWhatsApp = async (
  opts: ProductWhatsAppOptions
): Promise<WhatsAppFileShareResult> => {
  if (!canShareProductImageFile()) return 'unsupported';
  const imageUrl = pickSelectedProductImage(opts);
  if (!imageUrl) return 'unsupported';
  try {
    const [blob, resolvedCode] = await Promise.all([
      fetchImageBlob(imageUrl, 6000),
      resolveProductShareCode(opts.product, 1200)
    ]);
    if (!blob) return 'failed';
    const enrichedOpts = resolvedCode ? { ...opts, product: { ...opts.product, code: resolvedCode } } : opts;
    const mimeType = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
    const fileName = buildImageFileName(enrichedOpts.product, mimeType);
    const file = new File([blob], fileName, { type: mimeType });
    if (!navigator.canShare({ files: [file] })) return 'unsupported';
    const text = productWhatsAppText(enrichedOpts);
    const title = enrichedOpts.product.name;
    await navigator.share({ files: [file], title, text });
    return 'shared';
  } catch (e: unknown) {
    const name = e instanceof Error ? e.name : typeof e === 'object' && e !== null ? String((e as { name?: unknown }).name || '') : '';
    if (name === 'AbortError') return 'cancelled';
    return 'failed';
  }
};

/**
 * Downloads the currently selected product image locally as a zero-screenshot fallback.
 */
export const downloadSelectedProductImage = async (opts: ProductWhatsAppOptions): Promise<boolean> => {
  if (typeof document === 'undefined') return false;
  const imageUrl = pickSelectedProductImage(opts);
  if (!imageUrl) return false;
  try {
    const blob = await fetchImageBlob(imageUrl, 6000);
    if (!blob) return false;
    const mimeType = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = buildImageFileName(opts.product, mimeType);
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(objUrl), 2500);
    return true;
  } catch {
    return false;
  }
};

// Registers the clipboard write synchronously inside the click gesture while the document
// still has focus (using Promise-backed ClipboardItem), so window.open does not steal focus first.
const copySelectedImageSyncStart = (imageUrl: string): Promise<boolean> => {
  if (
    !imageUrl ||
    typeof navigator === 'undefined' ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === 'undefined'
  ) {
    return Promise.resolve(false);
  }
  try {
    const pngPromise = fetchImageBlob(imageUrl).then(async (blob) => {
      if (!blob) throw new Error('missing-image');
      const pngBlob = blob.type === 'image/png' ? blob : await blobToPngBlob(blob);
      if (!pngBlob) throw new Error('png-encode-failed');
      return pngBlob;
    });
    return navigator.clipboard
      .write([new ClipboardItem({ 'image/png': pngPromise })])
      .then(() => true)
      .catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
};

export type WhatsAppOpenResult = 'opened_with_copied_image' | 'opened_text' | 'shared_image';

/**
 * Opens WhatsApp directly to the Owner Hub's configured WhatsApp number (`wa.me/<ownerNumber>?text=...`)
 * with product code, selected size (or "No size required"), canonical `/product/<slug>` preview link,
 * and short product details — never a private preview URL that causes a "Cookie check" card.
 * Also copies the selected product image to the clipboard so the customer can paste it right into chat.
 */
export const openProductWhatsApp = async (opts: ProductWhatsAppOptions): Promise<WhatsAppOpenResult> => {
  const imageUrl = pickSelectedProductImage(opts);

  // Start clipboard copy synchronously while document is focused
  const copyPromise = copySelectedImageSyncStart(imageUrl);

  // Resolve product code if missing (guest mode) so WhatsApp inquiry always includes it
  const resolvedCode = getCachedProductShareCode(opts.product) || (await resolveProductShareCode(opts.product, 600));
  const enrichedOpts = resolvedCode ? { ...opts, product: { ...opts.product, code: resolvedCode } } : opts;
  const waUrl = productWhatsAppLink(enrichedOpts);

  if (typeof window !== 'undefined') {
    const opened = window.open(waUrl, '_blank', 'noopener,noreferrer');
    if (!opened) window.location.href = waUrl;
  }

  const copied = await copyPromise;
  return copied ? 'opened_with_copied_image' : 'opened_text';
};
