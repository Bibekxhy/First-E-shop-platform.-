import { normalizeSlugSegment } from './productSlug.ts';
import type { ResolvedCategory } from '../data/categories.ts';

/**
 * Generates a clean, URL-safe, SEO-friendly category slug for `/category/:slug`.
 * Preserves readable built-in IDs (e.g. `men`, `women`, `new_arrivals` -> `new-arrivals`)
 * and slugifies custom categories cleanly from their name.
 */
export function categorySlugFor(category: Pick<ResolvedCategory, 'id' | 'name'> | { id?: string; name?: string }): string {
  const rawId = String(category?.id || '').trim().toLowerCase();
  if (rawId && !rawId.startsWith('cat_') && !rawId.startsWith('custom_')) {
    const cleanId = normalizeSlugSegment(rawId.replace(/_/g, '-'));
    if (cleanId) return cleanId;
  }
  const fromName = normalizeSlugSegment(String(category?.name || ''));
  if (fromName) return fromName;
  const fallback = normalizeSlugSegment(rawId.replace(/_/g, '-'));
  return fallback || 'collection';
}

/**
 * Canonical category storefront path (`/category/<slug>`).
 */
export function categoryPathFor(category: Pick<ResolvedCategory, 'id' | 'name'> | { id?: string; name?: string }): string {
  return `/category/${encodeURIComponent(categorySlugFor(category))}`;
}

/**
 * Extracts `<slug>` from `/category/<slug>` pathname.
 */
export function extractCategorySlugFromPathname(pathname: string): string {
  const match = /^\/category\/([^/?#]+)\/?$/i.exec(String(pathname || '').trim());
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]).trim();
  } catch {
    return match[1].trim();
  }
}

/**
 * Finds a visible category by URL slug, normalized ID, or normalized display name.
 */
export function findCategoryBySlug<T extends { id: string; name: string; hidden?: boolean; deleted?: boolean }>(
  categories: T[],
  rawSlug: string
): { category: T; canonicalSlug: string; needsRedirect: boolean } | null {
  const target = normalizeSlugSegment(String(rawSlug || '').replace(/_/g, '-'));
  if (!target) return null;

  const visible = (categories || []).filter((c) => !c.hidden && !c.deleted);
  for (const cat of visible) {
    const canonicalSlug = categorySlugFor(cat);
    if (canonicalSlug === target) {
      return {
        category: cat,
        canonicalSlug,
        needsRedirect: String(rawSlug || '').trim() !== canonicalSlug
      };
    }
  }
  for (const cat of visible) {
    const canonicalSlug = categorySlugFor(cat);
    const idNorm = normalizeSlugSegment(String(cat.id || '').replace(/_/g, '-'));
    const nameNorm = normalizeSlugSegment(String(cat.name || ''));
    if (idNorm === target || nameNorm === target) {
      return {
        category: cat,
        canonicalSlug,
        needsRedirect: true
      };
    }
  }
  return null;
}
