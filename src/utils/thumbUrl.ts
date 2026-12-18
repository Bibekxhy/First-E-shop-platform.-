import { getImgCdnBase } from './bootData';

export type ThumbWidth = 320 | 480 | 800;

const LOCAL_IMG_RE = /^\/api\/img\/[a-f0-9]{16,64}\.(?:jpe?g|png|webp|gif)(?:[?#].*)?$/i;

const applyImgCdnBase = (pathUrl: string): string => {
  const base = getImgCdnBase();
  return base ? `${base}${pathUrl}` : pathUrl;
};

/**
 * Rewrites local `/api/img/<hash>.<ext>` product and category image URLs to request
 * the server's (or Edge CDN's) disk-cached WebP/JPEG thumbnail variant (`?w=320|480|800`).
 * Leaves external URLs, data/blob URIs, SVGs, static assets, and already-sized URLs untouched.
 */
export const toOptimizedImgUrl = (src: string, width?: ThumbWidth): string => {
  if (!src) return src;
  if (!src.startsWith('/api/img/')) return src;
  if (!width) return applyImgCdnBase(src);
  if (/[?&]w=\d+/i.test(src)) return applyImgCdnBase(src);
  return applyImgCdnBase(`${src}${src.includes('?') ? '&' : '?'}w=${width}`);
};

/**
 * Builds a responsive `srcSet` string (`320w`, `480w`, optionally `800w`) for local `/api/img/*`
 * photos so phones and high-DPI screens pick the sharpest right-sized WebP automatically.
 */
export const toResponsiveSrcSet = (src: string, width?: ThumbWidth): string | undefined => {
  if (!src || !width || !LOCAL_IMG_RE.test(src)) return undefined;
  const cleanPath = src.split('?')[0];
  const widths: ThumbWidth[] = width === 800 ? [320, 480, 800] : [320, 480];
  return widths.map((w) => `${applyImgCdnBase(`${cleanPath}?w=${w}`)} ${w}w`).join(', ');
};

/**
 * Default responsive `sizes` attribute paired with `toResponsiveSrcSet`.
 */
export const defaultSizesForThumb = (width?: ThumbWidth): string | undefined => {
  if (!width) return undefined;
  if (width === 320) return '(max-width: 640px) 34vw, 220px';
  if (width === 480) return '(max-width: 640px) 50vw, 340px';
  return '(max-width: 640px) 100vw, 680px';
};
