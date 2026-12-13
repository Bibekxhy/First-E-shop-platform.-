/**
 * New Arrivals rule (one place, used by the customer shop AND the owner hub):
 * the latest NEW_ARRIVALS_PER_CATEGORY products of EACH main category.
 * So every category is represented, and the total grows by 10 for every category added
 * and shrinks by 10 for every category removed (6 categories = 60, 7 = 70 ...).
 * `order` breaks ties between products added at the same time (later in the list = newer).
 */
export const NEW_ARRIVALS_PER_CATEGORY = 10;

export interface ArrivalCandidate { id: string; category: string; createdAt?: string }

/** Map of product id -> rank (0 = newest overall) for every product that counts as a new arrival. */
export function computeNewArrivalRanks(items: ArrivalCandidate[], perCategory = NEW_ARRIVALS_PER_CATEGORY): Map<string, number> {
  const time = (c: ArrivalCandidate) => { const t = c.createdAt ? new Date(c.createdAt).getTime() : 0; return isNaN(t) ? 0 : t; };
  const sorted = items.map((c, order) => ({ c, order })).sort((x, y) => time(y.c) - time(x.c) || y.order - x.order);
  const taken = new Map<string, number>();
  const ranks = new Map<string, number>();
  for (const { c } of sorted) {
    const n = taken.get(c.category) || 0;
    if (n >= perCategory) continue;
    taken.set(c.category, n + 1);
    ranks.set(c.id, ranks.size);
  }
  return ranks;
}
