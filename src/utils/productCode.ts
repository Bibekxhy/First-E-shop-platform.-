/**
 * Product code: a short unique code for every product, like 104A, 202A, 8188B.
 * Used to find one exact item (owner, manager and customer search) and sent in the WhatsApp share message.
 * Only the OWNER hub shows the code (product card 3-dot menu -> Details). Customers and managers never see it.
 *
 * Rules: 3-4 digits + 1 capital letter. Unique across the whole shop. A product keeps its code forever.
 */
export const PRODUCT_CODE_RE = /^[1-9]\d{2,3}[A-Z]$/;

export const isValidProductCode = (v: unknown): v is string => typeof v === 'string' && PRODUCT_CODE_RE.test(v);

/** Case/space-insensitive form used for matching ("104 a" -> "104A"). */
export const normalizeCodeQuery = (v: string): string => String(v || '').replace(/[\s-]+/g, '').toUpperCase();

export function generateProductCode(taken: Set<string>, rng: () => number = Math.random): string {
  // 3 digits first (900 x 26 = 23,400 codes); when those run low, 4 digits (9,000 x 26 = 234,000)
  for (const digits of [3, 4]) {
    const lo = digits === 3 ? 100 : 1000;
    const span = digits === 3 ? 900 : 9000;
    for (let i = 0; i < 400; i++) {
      const code = `${lo + Math.floor(rng() * span)}${String.fromCharCode(65 + Math.floor(rng() * 26))}`;
      if (!taken.has(code)) return code;
    }
  }
  // practically unreachable: walk the 4-digit space
  for (let n = 1000; n <= 9999; n++) for (let c = 65; c <= 90; c++) { const code = `${n}${String.fromCharCode(c)}`; if (!taken.has(code)) return code; }
  return `${Date.now()}`.slice(-4) + 'Z';
}

interface Group { items?: Array<{ id: string; code?: string }> }

/**
 * Gives every product without a (valid, unique) code a new one. Existing codes are never changed;
 * if two products share a code, the later one gets a new code. Returns the SAME array when nothing changed.
 */
export function assignProductCodes<G extends Group>(groups: G[], rng: () => number = Math.random): { groups: G[]; changed: number } {
  const taken = new Set<string>();
  let changed = 0;
  const firstPass = groups.map((g) => ({
    g,
    items: (g.items || []).map((it) => {
      const normalized = typeof it.code === 'string' ? normalizeCodeQuery(it.code) : '';
      if (isValidProductCode(normalized) && !taken.has(normalized)) {
        taken.add(normalized);
        if (normalized !== it.code) {
          changed++;
          return { it: { ...it, code: normalized }, need: false };
        }
        return { it, need: false };
      }
      return { it, need: true };
    })
  }));
  const out = firstPass.map(({ g, items }) => {
    if (!items.some((x) => x.need) && changed === 0) return g;
    return {
      ...g,
      items: items.map(({ it, need }) => {
        if (!need) return it;
        const code = generateProductCode(taken, rng);
        taken.add(code);
        changed++;
        return { ...it, code };
      })
    } as G;
  });
  return changed === 0 ? { groups, changed: 0 } : { groups: out, changed };
}

/** Exact match of what a person typed against a product's code ("104a" matches 104A). */
export const matchesProductCode = (query: string, code?: string): boolean => {
  const q = normalizeCodeQuery(query);
  return Boolean(code) && PRODUCT_CODE_RE.test(q) && q === code;
};

/** The ONE product whose code equals what was typed (exact, case/space-insensitive), or undefined. */
export function findProductByCode<T extends { code?: string }>(groups: Array<{ items?: T[] }>, query: string): T | undefined {
  const q = normalizeCodeQuery(query);
  if (!PRODUCT_CODE_RE.test(q)) return undefined;
  for (const g of groups || []) for (const it of g.items || []) if (it.code === q) return it;
  return undefined;
}
