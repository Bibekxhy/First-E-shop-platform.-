import type { ProductGroup, StoreSettings } from '../types/store';

export interface StoreBootData {
  authenticated?: boolean;
  sv?: number;
  gv?: number;
  gh?: string;
  settings?: Partial<StoreSettings>;
  groups?: ProductGroup[];
  lqip?: Record<string, string>;
  imgCdnBase?: string;
}

let cachedBootData: StoreBootData | null | undefined;

export const getBootData = (): StoreBootData | null => {
  if (cachedBootData !== undefined) return cachedBootData;
  if (typeof document === 'undefined') {
    cachedBootData = null;
    return null;
  }
  try {
    const el = document.getElementById('np-boot-data');
    if (!el || !el.textContent) {
      cachedBootData = null;
      return null;
    }
    const parsed = JSON.parse(el.textContent);
    cachedBootData = parsed && typeof parsed === 'object' ? (parsed as StoreBootData) : null;
  } catch {
    cachedBootData = null;
  }
  return cachedBootData;
};

/**
 * Resolves a pre-generated tiny WebP blur-up data URI (LQIP) for any `/api/img/<hash>.<ext>` URL
 * regardless of query parameters (e.g. `?w=320`) or CDN base prefix.
 */
export const getLqipForUrl = (src: string): string | undefined => {
  if (!src) return undefined;
  const boot = getBootData();
  const map = boot?.lqip;
  if (!map) return undefined;
  const m = src.match(/(\/api\/img\/[a-f0-9]{16,64}\.(?:jpe?g|png|webp|gif))(?:[?#].*)?$/i);
  if (!m) return undefined;
  const uri = map[m[1]];
  return typeof uri === 'string' && uri.startsWith('data:image/') ? uri : undefined;
};

/**
 * Returns the configured Edge CDN origin for `/api/img/*` assets (e.g. `https://cdn.example.com`),
 * or empty string when serving directly from the application origin.
 */
export const getImgCdnBase = (): string => {
  const bootBase = getBootData()?.imgCdnBase;
  const raw = (bootBase || '').trim().replace(/\/+$/, '');
  return /^https?:\/\/[^/\s]+/i.test(raw) ? raw : '';
};
