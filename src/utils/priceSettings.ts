// Server-side check of the two price settings an owner screen can save: the store-wide discount and the Category Sale.
// The screens already limit what can be typed; this makes the server refuse anything else (an old phone, a typo in an import,
// a hand-made request) instead of pricing every new order from it. Pure, so it is tested without a server.
import { TIMER_UNIT_MS, type CategorySale } from './pricing.ts';

export const MAX_DISCOUNT_PERCENT = 90;
const MAX_SALE_PRICE = 10_000_000;

type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

const wholeIn = (v: unknown, min: number, max: number): number | null => {
  if (v === '' || v === null || v === undefined) return 0;
  const n = Number(v);
  return Number.isFinite(n) && Number.isInteger(n) && n >= min && n <= max ? n : null;
};

/** Store-wide discount: a whole number from 0 to 90. */
export const checkDiscountPercent = (v: unknown): Checked<number> => {
  const n = wholeIn(v, 0, MAX_DISCOUNT_PERCENT);
  return n === null ? { ok: false, error: `The discount must be a whole number from 0 to ${MAX_DISCOUNT_PERCENT} percent.` } : { ok: true, value: n };
};

/** Category Sale: only the known fields are kept, each checked. Empty / null clears the sale. */
export const checkCategorySale = (raw: unknown): Checked<CategorySale | undefined> => {
  if (raw === null || raw === undefined || raw === '') return { ok: true, value: undefined };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'The sale settings are not valid.' };
  const r = raw as Record<string, unknown>;
  const price = wholeIn(r.salePrice, 0, MAX_SALE_PRICE);
  if (price === null) return { ok: false, error: `The sale price must be a whole number from 0 to ${MAX_SALE_PRICE}.` };
  const pct = wholeIn(r.discountPercent, 0, MAX_DISCOUNT_PERCENT);
  if (pct === null) return { ok: false, error: `The sale discount must be a whole number from 0 to ${MAX_DISCOUNT_PERCENT} percent.` };
  const timer = wholeIn(r.timerValue, 0, 100_000);
  if (timer === null) return { ok: false, error: 'The sale timer is not valid.' };
  if (r.timerUnit !== undefined && r.timerUnit !== '' && !(typeof r.timerUnit === 'string' && r.timerUnit in TIMER_UNIT_MS)) return { ok: false, error: 'The sale timer unit is not valid.' };
  if (r.startsAt !== undefined && r.startsAt !== null && !(typeof r.startsAt === 'number' && Number.isFinite(r.startsAt) && r.startsAt >= 0)) return { ok: false, error: 'The sale start time is not valid.' };
  if (r.startedAt !== undefined && r.startedAt !== null && !(typeof r.startedAt === 'number' && Number.isFinite(r.startedAt) && r.startedAt >= 0)) return { ok: false, error: 'The sale start timestamp is not valid.' };
  if (r.endsAt !== undefined && r.endsAt !== null && !(typeof r.endsAt === 'number' && Number.isFinite(r.endsAt) && r.endsAt >= 0)) return { ok: false, error: 'The sale end time is not valid.' };
  const startsAt = typeof r.startsAt === 'number' && r.startsAt > 0 ? Math.round(r.startsAt) : null;
  const endsAt = typeof r.endsAt === 'number' && r.endsAt > 0 ? Math.round(r.endsAt) : null;
  if (startsAt && endsAt && endsAt <= startsAt) {
    return { ok: false, error: 'The sale end time must be after the scheduled start time.' };
  }
  if (r.categoryIds !== undefined && !Array.isArray(r.categoryIds)) return { ok: false, error: 'The sale categories are not valid.' };
  const ids = (Array.isArray(r.categoryIds) ? r.categoryIds : []).filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 80).slice(0, 300);

  let subcategoryMap: Record<string, string[]> | undefined;
  if (r.subcategoryMap && typeof r.subcategoryMap === 'object' && !Array.isArray(r.subcategoryMap)) {
    const cleaned: Record<string, string[]> = {};
    for (const [catId, subs] of Object.entries(r.subcategoryMap as Record<string, unknown>)) {
      if (!catId || catId.length > 80 || !Array.isArray(subs)) continue;
      const validSubs = subs
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0 && s.trim().length <= 80)
        .map((s) => s.trim())
        .slice(0, 100);
      if (validSubs.length > 0) cleaned[catId] = Array.from(new Set(validSubs));
    }
    if (Object.keys(cleaned).length > 0) subcategoryMap = cleaned;
  }

  let excludedProductIds: string[] | undefined;
  if (Array.isArray(r.excludedProductIds)) {
    const cleaned = Array.from(
      new Set(
        r.excludedProductIds
          .filter((x): x is string => typeof x === 'string' && x.trim().length > 0 && x.trim().length <= 120)
          .map((x) => x.trim())
      )
    ).slice(0, 500);
    if (cleaned.length > 0) excludedProductIds = cleaned;
  }

  let lowStockMap: Record<string, number> | undefined;
  if (r.lowStockMap && typeof r.lowStockMap === 'object' && !Array.isArray(r.lowStockMap)) {
    const cleaned: Record<string, number> = {};
    let count = 0;
    for (const [pid, qty] of Object.entries(r.lowStockMap as Record<string, unknown>)) {
      if (count >= 500) break;
      if (!pid || pid.length > 120) continue;
      const n = Number(qty);
      if (Number.isFinite(n) && Number.isInteger(n) && n >= 1 && n <= 999) {
        cleaned[pid] = n;
        count++;
      }
    }
    if (Object.keys(cleaned).length > 0) lowStockMap = cleaned;
  }

  const out: CategorySale = {
    active: Boolean(r.active),
    allCategories: Boolean(r.allCategories),
    categoryIds: ids,
    ...(subcategoryMap ? { subcategoryMap } : {}),
    ...(excludedProductIds ? { excludedProductIds } : {}),
    ...(lowStockMap ? { lowStockMap } : {}),
    salePrice: price,
    discountPercent: pct,
    timerValue: timer,
    ...(typeof r.timerUnit === 'string' && r.timerUnit in TIMER_UNIT_MS ? { timerUnit: r.timerUnit as CategorySale['timerUnit'] } : {}),
    startsAt,
    startedAt: typeof r.startedAt === 'number' && r.startedAt > 0 ? Math.round(r.startedAt) : null,
    endsAt,
    ...(typeof r.themeId === 'string' && r.themeId.length <= 60 ? { themeId: r.themeId } : {}),
    ...(r.notifyOnStart !== undefined ? { notifyOnStart: Boolean(r.notifyOnStart) } : {})
  };
  return { ok: true, value: out };
};
