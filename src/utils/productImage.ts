/**
 * Product image selection and filtering helpers shared between client and server.
 * Ensures share previews and OG cards always select the product's actual primary/front image
 * (with clean fallback to other product images) and NEVER substitute the shop logo or fallback graphic.
 */

export interface ProductImageLike {
  imageUrl?: string;
  images?: string[];
  selectedImageUrl?: string;
  backImages?: string[];
  extraAngles?: string[][];
  comboParts?: Array<{ imageUrl?: string }>;
}

const GENERIC_PLACEHOLDER_PATHS = [
  '/assets/product-fallback.svg',
  '/assets/logo-32.png',
  '/assets/logo-48.png',
  '/assets/logo-192.png',
  '/assets/logo-512.png',
  '/assets/logo-maskable-512.png',
  '/assets/apple-touch-icon.png',
  '/assets/brand-icon-32.png',
  '/assets/brand-icon-48.png',
  '/assets/brand-icon-192.png',
  '/assets/brand-icon-512.png',
  '/assets/brand-icon-maskable-512.png',
  '/assets/brand-apple-touch-icon.png',
  '/assets/notification-badge.png',
  '/favicon.ico',
  '/brand-favicon.ico',
  'product-fallback.svg'
];

const pathPartOf = (raw: string): string => {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) {
    try {
      return new URL(s).pathname.toLowerCase();
    } catch {
      return s.toLowerCase();
    }
  }
  return s.split('?')[0].split('#')[0].toLowerCase();
};

export function isGenericOrLogoImageUrl(rawUrl: unknown, shopLogoUrl?: string): boolean {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return true;
  if (/^(?:javascript|vbscript):/i.test(trimmed)) return true;

  const candidatePath = pathPartOf(trimmed);
  for (const p of GENERIC_PLACEHOLDER_PATHS) {
    if (candidatePath === p || candidatePath.endsWith(p)) return true;
  }

  const cleanLogo = String(shopLogoUrl ?? '').trim();
  if (cleanLogo) {
    if (trimmed === cleanLogo) return true;
    const logoPath = pathPartOf(cleanLogo);
    if (logoPath && candidatePath && logoPath === candidatePath) return true;
  }

  return false;
}

/**
 * Returns ordered candidate image URLs for a product, prioritizing the explicitly selected/active
 * product photo first, then primary/front image (`imageUrl` / `images[0]`), and falling back
 * gracefully through gallery, combo parts, back/angles — while excluding any shop logo or fallback graphics.
 */
export function collectProductImageCandidates(
  product: ProductImageLike | null | undefined,
  opts?: { selectedImageUrl?: string; shopLogoUrl?: string }
): string[] {
  if (!product) return [];
  const rawList: unknown[] = [
    opts?.selectedImageUrl,
    product.selectedImageUrl,
    product.imageUrl,
    ...(Array.isArray(product.images) ? product.images : []),
    ...(Array.isArray(product.comboParts) ? product.comboParts.map((p) => p?.imageUrl) : []),
    ...(Array.isArray(product.backImages) ? product.backImages : []),
    ...(Array.isArray(product.extraAngles) ? product.extraAngles.flat() : [])
  ];

  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawList) {
    const val = String(raw ?? '').trim();
    if (!val || seen.has(val)) continue;
    if (isGenericOrLogoImageUrl(val, opts?.shopLogoUrl)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

export function pickPrimaryProductImage(
  product: ProductImageLike | null | undefined,
  opts?: { selectedImageUrl?: string; shopLogoUrl?: string }
): string {
  return collectProductImageCandidates(product, opts)[0] || '';
}
