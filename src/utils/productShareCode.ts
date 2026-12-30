import { isValidProductCode, normalizeCodeQuery } from './productCode';

export interface CodeBearingProduct {
  id?: string;
  slug?: string;
  code?: string;
}

const resolvedCodeCache = new Map<string, string>();
const inflightCodeLookups = new Map<string, Promise<string>>();

const cleanCode = (raw?: unknown): string => {
  const s = typeof raw === 'string' ? normalizeCodeQuery(raw) : '';
  return isValidProductCode(s) ? s : typeof raw === 'string' ? raw.trim() : '';
};

const cacheKeyFor = (product: CodeBearingProduct | string | undefined): string => {
  if (!product) return '';
  if (typeof product === 'string') return product.trim();
  return String(product.id || product.slug || '').trim();
};

/**
 * Returns the product's reference code synchronously from the product object or in-memory cache.
 */
export const getCachedProductShareCode = (product: CodeBearingProduct | string | undefined): string => {
  if (!product) return '';
  if (typeof product !== 'string') {
    const direct = cleanCode(product.code);
    if (direct) return direct;
  }
  const key = cacheKeyFor(product);
  if (!key) return '';
  return resolvedCodeCache.get(key) || '';
};

export const primeProductShareCodeCache = (key: string, code: string): void => {
  const k = String(key || '').trim();
  const c = cleanCode(code);
  if (!k || !c) return;
  if (resolvedCodeCache.size > 400) {
    const first = resolvedCodeCache.keys().next().value;
    if (first) resolvedCodeCache.delete(first);
  }
  resolvedCodeCache.set(k, c);
};

/**
 * Resolves a product's reference code for WhatsApp / Share messages when a guest visitor's
 * public catalog payload intentionally omits `code`. For signed-in customers, owners, and
 * managers (who already have `product.code`), this resolves immediately with zero network calls.
 */
export const resolveProductShareCode = async (
  product: CodeBearingProduct | undefined,
  timeoutMs = 800
): Promise<string> => {
  if (!product) return '';
  const direct = getCachedProductShareCode(product);
  if (direct) return direct;

  const key = cacheKeyFor(product);
  if (!key || typeof fetch !== 'function' || typeof window === 'undefined') return '';
  const origin = window.location?.origin || '';
  if (!origin) return '';

  const existing = inflightCodeLookups.get(key);
  if (existing) return existing;

  const lookup = (async (): Promise<string> => {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl && typeof setTimeout === 'function' ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(`/api/public/product-share-code/${encodeURIComponent(key)}`, {
        cache: 'force-cache',
        ...(ctrl ? { signal: ctrl.signal } : {})
      });
      if (!res.ok || typeof res.json !== 'function') return '';
      const data = await res.json().catch(() => null);
      const code = cleanCode(data?.code);
      if (code) {
        primeProductShareCodeCache(key, code);
        if (product.id) primeProductShareCodeCache(product.id, code);
        if (product.slug) primeProductShareCodeCache(product.slug, code);
      }
      return code;
    } catch {
      return '';
    } finally {
      if (timer !== null && typeof clearTimeout === 'function') clearTimeout(timer);
      inflightCodeLookups.delete(key);
    }
  })();

  inflightCodeLookups.set(key, lookup);
  return lookup;
};

/**
 * Lightweight background warm-up so guest WhatsApp/Share buttons have the product code ready
 * synchronously before the user taps. No-op when `product.code` is already present.
 */
export const prewarmProductShareCode = (product: CodeBearingProduct | undefined): void => {
  if (!product || getCachedProductShareCode(product)) return;
  void resolveProductShareCode(product, 2000);
};
