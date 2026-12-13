/**
 * Clean, deterministic, collision-safe product URL slug helpers.
 * Shared cleanly across browser React components and Express SSR/API routes.
 */

export interface SlugProductLike {
  id: string;
  name?: string;
  slug?: string;
  slugSourceName?: string;
  slugHistory?: string[];
  createdAt?: string;
}

export interface SlugGroupLike<T extends SlugProductLike = SlugProductLike> {
  id?: string;
  items?: T[];
}

const MAX_SLUG_LENGTH = 80;
const MAX_SLUG_HISTORY = 12;

/**
 * Converts any product name into a clean, lowercase, hyphen-separated, URL-safe slug.
 * Preserves non-English Unicode letters/numbers safely, removes apostrophes cleanly
 * ("Premium Men's Jacket" -> "premium-mens-jacket"), avoids duplicate hyphens, and
 * falls back to "product" when a name contains only symbols.
 */
export function slugifyProductName(rawName: unknown): string {
  const input = String(rawName ?? '')
    .normalize('NFKD')
    // Remove combining diacritical marks (e.g. café -> cafe) while keeping base Unicode letters
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    // Join apostrophe contractions cleanly ("Men's" -> "mens", "T'Shirt" -> "tshirt")
    .replace(/['’\u2018\u2019`]/g, '');

  // Keep Unicode letters/numbers separated by single hyphens
  let slug = input
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');

  if (slug.length > MAX_SLUG_LENGTH) {
    const cut = slug.slice(0, MAX_SLUG_LENGTH);
    const lastDash = cut.lastIndexOf('-');
    slug = (lastDash >= Math.floor(MAX_SLUG_LENGTH * 0.5) ? cut.slice(0, lastDash) : cut).replace(/-+$/g, '');
  }

  return slug || 'product';
}

export function normalizeSlugSegment(rawSlug: unknown): string {
  let decoded = String(rawSlug ?? '').trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    /* keep raw if malformed percent-encoding */
  }
  const cleaned = decoded
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’\u2018\u2019`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned;
}

const nextAvailableSlug = (base: string, taken: Set<string>): string => {
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
};

/**
 * Ensures every product across all groups has a deterministic, unique `slug` and preserves
 * previous slugs inside `slugHistory` whenever a product's name changes so old shared links
 * continue to resolve and redirect to the canonical URL.
 */
export function assignProductSlugs<G extends SlugGroupLike>(groups: G[]): { groups: G[]; changed: number } {
  if (!Array.isArray(groups) || groups.length === 0) return { groups, changed: 0 };

  const taken = new Set<string>();
  let changed = 0;

  // First pass: claim valid, non-renamed existing slugs so existing URLs never shift arbitrarily
  const records = groups.map((g) => {
    const items = Array.isArray(g?.items) ? g.items : [];
    return {
      group: g,
      entries: items.map((it) => {
        const currentName = String(it?.name ?? '').trim();
        const rawSlug = typeof it?.slug === 'string' ? normalizeSlugSegment(it.slug) : '';
        const sourceName = typeof it?.slugSourceName === 'string' ? it.slugSourceName.trim() : '';
        const renamed = Boolean(rawSlug && sourceName && currentName && sourceName !== currentName && slugifyProductName(sourceName) !== slugifyProductName(currentName));

        if (rawSlug && !renamed && !taken.has(rawSlug)) {
          taken.add(rawSlug);
          const needSourcePatch = !sourceName && Boolean(currentName);
          const needNormPatch = rawSlug !== it.slug;
          if (needSourcePatch || needNormPatch) changed++;
          return {
            item: it,
            keep: true,
            assignedSlug: rawSlug,
            oldSlugToArchive: '' as string,
            currentName,
            needsUpdate: needSourcePatch || needNormPatch
          };
        }

        return {
          item: it,
          keep: false,
          assignedSlug: '',
          oldSlugToArchive: renamed ? rawSlug : '',
          currentName,
          needsUpdate: true
        };
      })
    };
  });

  // Sort items needing assignment deterministically (oldest createdAt first, then id) so duplicate names always resolve identically
  const pending: Array<{ recIdx: number; itemIdx: number; createdAt: string; id: string }> = [];
  records.forEach((rec, recIdx) => {
    rec.entries.forEach((entry, itemIdx) => {
      if (!entry.keep) {
        pending.push({
          recIdx,
          itemIdx,
          createdAt: String(entry.item?.createdAt || ''),
          id: String(entry.item?.id || '')
        });
      }
    });
  });

  if (pending.length > 0) {
    pending.sort((a, b) => {
      if (a.createdAt && b.createdAt && a.createdAt !== b.createdAt) {
        return a.createdAt < b.createdAt ? -1 : 1;
      }
      return a.id.localeCompare(b.id);
    });
    for (const p of pending) {
      const entry = records[p.recIdx].entries[p.itemIdx];
      const base = slugifyProductName(entry.currentName || entry.item?.id);
      const unique = nextAvailableSlug(base, taken);
      taken.add(unique);
      entry.assignedSlug = unique;
      changed++;
    }
  }

  if (changed === 0) return { groups, changed: 0 };

  const outGroups = records.map(({ group, entries }) => {
    if (!entries.some((e) => e.needsUpdate)) return group;
    return {
      ...group,
      items: entries.map((e) => {
        if (!e.needsUpdate) return e.item;
        const prevHistory = Array.isArray(e.item.slugHistory)
          ? e.item.slugHistory.map((h) => normalizeSlugSegment(h)).filter(Boolean)
          : [];
        const nextHistory = [...prevHistory];
        if (e.oldSlugToArchive && e.oldSlugToArchive !== e.assignedSlug && !nextHistory.includes(e.oldSlugToArchive)) {
          nextHistory.unshift(e.oldSlugToArchive);
        }
        const cleanedHistory = nextHistory.filter((h) => h !== e.assignedSlug).slice(0, MAX_SLUG_HISTORY);
        return {
          ...e.item,
          slug: e.assignedSlug,
          slugSourceName: e.currentName || e.item.slugSourceName || '',
          ...(cleanedHistory.length > 0 ? { slugHistory: cleanedHistory } : {})
        };
      })
    } as G;
  });

  return { groups: outGroups, changed };
}

/**
 * Resolves a product's canonical slug dynamically, even on objects not yet persisted through assignProductSlugs.
 */
export function resolveProductSlug(
  product: SlugProductLike,
  allProducts?: SlugProductLike[]
): string {
  const existing = typeof product?.slug === 'string' ? normalizeSlugSegment(product.slug) : '';
  const sourceName = typeof product?.slugSourceName === 'string' ? product.slugSourceName.trim() : '';
  const currentName = String(product?.name ?? '').trim();
  const renamed = Boolean(existing && sourceName && currentName && sourceName !== currentName && slugifyProductName(sourceName) !== slugifyProductName(currentName));

  if (existing && !renamed) return existing;

  const base = slugifyProductName(currentName || product?.id);
  if (!Array.isArray(allProducts) || allProducts.length <= 1) {
    return base;
  }

  // Deterministic collision resolution across provided catalog list
  const taken = new Set<string>();
  const sorted = [...allProducts].sort((a, b) => {
    const ca = String(a?.createdAt || '');
    const cb = String(b?.createdAt || '');
    if (ca && cb && ca !== cb) return ca < cb ? -1 : 1;
    return String(a?.id || '').localeCompare(String(b?.id || ''));
  });

  for (const item of sorted) {
    if (!item) continue;
    const itemSlug = typeof item.slug === 'string' ? normalizeSlugSegment(item.slug) : '';
    const candidate = itemSlug && item.id !== product.id ? itemSlug : nextAvailableSlug(slugifyProductName(item.name || item.id), taken);
    if (item.id === product.id) {
      return candidate;
    }
    taken.add(candidate);
  }

  return nextAvailableSlug(base, taken);
}

/**
 * Returns the canonical product URL path (`/product/<slug>`).
 */
export function productPathFor(
  product: SlugProductLike,
  allProducts?: SlugProductLike[]
): string {
  const slug = resolveProductSlug(product, allProducts);
  return `/product/${encodeURIComponent(slug)}`;
}

export interface ProductSlugMatch<T extends SlugProductLike = SlugProductLike, G extends SlugGroupLike<T> = SlugGroupLike<T>> {
  product: T;
  group: G;
  canonicalSlug: string;
  matchedVia: 'slug' | 'history' | 'id';
}

/**
 * Looks up a product reliably across groups by canonical slug, dynamic name slug,
 * past rename history, or legacy product ID.
 */
export function findProductBySlugOrId<T extends SlugProductLike, G extends SlugGroupLike<T>>(
  groups: G[] | null | undefined,
  rawKey: string
): ProductSlugMatch<T, G> | null {
  if (!Array.isArray(groups) || groups.length === 0) return null;
  let decoded = String(rawKey || '').trim();
  if (!decoded) return null;
  try {
    decoded = decodeURIComponent(decoded).trim();
  } catch {
    /* keep raw */
  }
  const normalized = normalizeSlugSegment(decoded);
  const allItems: T[] = [];
  for (const g of groups) {
    if (Array.isArray(g?.items)) {
      for (const it of g.items) {
        if (it) allItems.push(it);
      }
    }
  }

  // 1. Exact canonical slug match (stored or deterministic)
  if (normalized) {
    for (const g of groups) {
      for (const it of g?.items || []) {
        if (!it) continue;
        const canonical = resolveProductSlug(it, allItems);
        if (canonical === normalized || normalizeSlugSegment(it.slug) === normalized) {
          return { product: it, group: g, canonicalSlug: canonical, matchedVia: 'slug' };
        }
      }
    }
  }

  // 2. Match against slugHistory (when a product was renamed after being shared)
  if (normalized) {
    for (const g of groups) {
      for (const it of g?.items || []) {
        if (!it || !Array.isArray(it.slugHistory)) continue;
        if (it.slugHistory.some((h) => normalizeSlugSegment(h) === normalized)) {
          return {
            product: it,
            group: g,
            canonicalSlug: resolveProductSlug(it, allItems),
            matchedVia: 'history'
          };
        }
      }
    }
  }

  // 3. Fallback match by legacy product ID (e.g. /product/<id> or /?p=<id>)
  for (const g of groups) {
    for (const it of g?.items || []) {
      if (!it) continue;
      if (String(it.id).trim() === decoded) {
        return {
          product: it,
          group: g,
          canonicalSlug: resolveProductSlug(it, allItems),
          matchedVia: 'id'
        };
      }
    }
  }

  return null;
}

/**
 * Extracts `/product/:slug` from a URL pathname, returning the raw decoded slug or empty string.
 */
export function extractProductSlugFromPathname(pathname: string): string {
  const clean = String(pathname || '').split('?')[0].split('#')[0];
  const m = /^\/product\/([^/]+)\/?$/i.exec(clean);
  if (!m) return '';
  try {
    return decodeURIComponent(m[1]).trim();
  } catch {
    return m[1].trim();
  }
}
