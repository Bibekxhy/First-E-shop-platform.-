// One price rule used by the shop screens AND by the server (which prices every customer order).
// Store-wide discount (settings.isDiscountActive / discountPercent) applies to every product.
// Category sale (settings.categorySale) applies only to the chosen categories, can have a timer, and
// when it covers a product it REPLACES the store-wide discount for that product (the two never stack).

export type SaleTimerUnit = 'minutes' | 'hours' | 'days' | 'weeks' | 'months' | 'years';

export interface CategorySale {
  active?: boolean;
  allCategories?: boolean; // true = every category
  categoryIds?: string[]; // used when allCategories is false
  /** Optional per-category subcategory filter: { men: ['T-Shirts', 'Hoodies'] }. Empty/omitted = all subcategories in that category. */
  subcategoryMap?: Record<string, string[]>;
  /** Product IDs explicitly excluded from this sale (e.g. brand-new or high-margin items). */
  excludedProductIds?: string[];
  /** Optional quick low-stock urgency counts (1–3 pieces) per product ID shown as "Sale · Only N left". */
  lowStockMap?: Record<string, number>;
  salePrice?: number; // Rs: covered products that cost MORE than this are sold at this price; cheaper ones are untouched (0 / empty = not used)
  discountPercent?: number; // % off the (sale) price (0 / empty = not used)
  timerValue?: number; // the number the owner typed (0 / empty = no timer)
  timerUnit?: SaleTimerUnit;
  /** Optional scheduled start time (epoch ms). Before startsAt, the sale shows as upcoming and does not reduce prices yet. */
  startsAt?: number | null;
  /** Epoch ms when the current sale campaign started (used for live sale performance stats). */
  startedAt?: number | null;
  endsAt?: number | null; // when the sale stops (epoch ms), set when it is switched on
  themeId?: string; // which sale board picture is shown (see data/saleThemes.ts)
  /** Owner preference: notify push subscribers when starting the sale. */
  notifyOnStart?: boolean;
}

export const TIMER_UNIT_MS: Record<SaleTimerUnit, number> = {
  minutes: 60_000,
  hours: 3_600_000,
  days: 86_400_000,
  weeks: 7 * 86_400_000,
  months: 30 * 86_400_000,
  years: 365 * 86_400_000,
};

export const timerMs = (value?: number, unit?: SaleTimerUnit): number => {
  const v = Math.floor(Number(value) || 0);
  return v > 0 && unit && TIMER_UNIT_MS[unit] ? v * TIMER_UNIT_MS[unit] : 0;
};

/** True when a sale is enabled and scheduled to start in the future. */
export const categorySaleScheduled = (sale: CategorySale | undefined | null, now: number = Date.now()): boolean => {
  if (!sale || !sale.active) return false;
  if (!(Number(sale.salePrice) > 0 || Number(sale.discountPercent) > 0)) return false;
  if (typeof sale.startsAt !== 'number' || !Number.isFinite(sale.startsAt) || sale.startsAt <= now) return false;
  if (typeof sale.endsAt === 'number' && Number.isFinite(sale.endsAt) && sale.endsAt <= sale.startsAt) return false;
  return true;
};

/** On, has something to apply, has reached startsAt (if scheduled), and its timer (if any) has not run out. */
export const categorySaleLive = (sale: CategorySale | undefined | null, now: number = Date.now()): boolean => {
  if (!sale || !sale.active) return false;
  if (typeof sale.startsAt === 'number' && Number.isFinite(sale.startsAt) && now < sale.startsAt) return false;
  if (sale.endsAt && now >= sale.endsAt) return false;
  return Number(sale.salePrice) > 0 || Number(sale.discountPercent) > 0;
};

/** True when a live sale has an end timer with less than `thresholdMs` remaining (default: 2 hours). */
export const categorySaleEndingSoon = (
  sale: CategorySale | undefined | null,
  now: number = Date.now(),
  thresholdMs: number = 2 * 3_600_000
): boolean => {
  if (!categorySaleLive(sale, now) || !sale?.endsAt) return false;
  const left = sale.endsAt - now;
  return left > 0 && left <= thresholdMs;
};

export const formatSaleCountdown = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${sec}s`;
  return `${m}m ${sec}s`;
};

export interface SaleProductScope {
  productId?: string;
  subcategory?: string;
}

export const categorySaleCovers = (
  sale: CategorySale | undefined | null,
  categoryId: string,
  opts?: SaleProductScope
): boolean => {
  if (!sale) return false;
  if (opts?.productId && Array.isArray(sale.excludedProductIds) && sale.excludedProductIds.includes(String(opts.productId))) {
    return false;
  }
  const catMatched =
    Boolean(sale.allCategories) ||
    (Array.isArray(sale.categoryIds) && sale.categoryIds.includes(categoryId));
  if (!catMatched) return false;

  const subList = sale.subcategoryMap && Array.isArray(sale.subcategoryMap[categoryId]) ? sale.subcategoryMap[categoryId] : [];
  if (subList.length > 0 && opts && opts.subcategory !== undefined) {
    const cleanSub = String(opts.subcategory || '').trim().toLowerCase();
    if (!cleanSub) return false;
    return subList.some((s) => String(s || '').trim().toLowerCase() === cleanSub);
  }
  return true;
};

export interface PriceInfo {
  price: number; // what the customer pays
  original: number; // the normal price
  savings: number; // original - price (>= 0)
  percentOff: number; // 0 when there is no reduction
  onSale: boolean; // price < original
  fromCategorySale: boolean;
}

export const computePrice = (
  original: number,
  categoryId: string | undefined,
  settings: { isDiscountActive?: boolean; discountPercent?: number; categorySale?: CategorySale } | undefined,
  now: number = Date.now(),
  opts?: SaleProductScope
): PriceInfo => {
  const base = Number(original) || 0;
  const sale = settings?.categorySale;
  let price = base;
  let fromCategorySale = false;
  // A fixed sale price only lowers products that cost MORE than it; cheaper (or equal) products stay as they were.
  const fixedSale = Math.floor(Number(sale?.salePrice) || 0);
  const priceQualifies = fixedSale <= 0 || base > fixedSale;
  if (categoryId && priceQualifies && categorySaleLive(sale, now) && categorySaleCovers(sale, categoryId, opts)) {
    fromCategorySale = true;
    const fixed = Math.floor(Number(sale!.salePrice) || 0);
    if (fixed > 0) price = fixed;
    const pct = Math.min(90, Math.max(0, Number(sale!.discountPercent) || 0));
    if (pct > 0) price = Math.max(0, Math.round(price * (1 - pct / 100)));
  } else {
    const pct = Number(settings?.discountPercent ?? 0);
    if (Boolean(settings?.isDiscountActive) && pct > 0) price = Math.max(0, Math.round(base * (1 - pct / 100)));
  }
  const onSale = price < base;
  const savings = onSale ? Math.max(0, base - price) : 0;
  return { price, original: base, savings, percentOff: onSale && base > 0 ? Math.round((1 - price / base) * 100) : 0, onSale, fromCategorySale };
};

/** Live remaining stock limit for a product (0 = out of stock, null = unlimited).
 *  When a category sale ends, items that still had >0 sale stock return to unlimited normal stock,
 *  while items that already reached 0 (isOutOfStock) stay out of stock until manually restocked. */
export const effectiveStockLimit = (
  product: { id?: string; stockQty?: number; isOutOfStock?: boolean; saleStockManaged?: boolean } | undefined | null,
  sale?: CategorySale | null,
  now: number = Date.now()
): number | null => {
  if (!product) return null;
  if (product.isOutOfStock) return 0;
  const saleLive = categorySaleLive(sale, now);
  const fromMap =
    product.id && sale?.lowStockMap && typeof sale.lowStockMap[product.id] === 'number' && Number.isFinite(sale.lowStockMap[product.id])
      ? Math.floor(sale.lowStockMap[product.id])
      : null;
  const fromProd =
    typeof product.stockQty === 'number' && Number.isFinite(product.stockQty)
      ? Math.floor(product.stockQty)
      : null;

  if (saleLive) {
    if (fromMap !== null && fromMap > 0) return fromMap;
    if (fromProd !== null && fromProd > 0) return fromProd;
    return null;
  }

  // Sale is not live: if stock was only a sale limit, treat as normal unlimited stock
  if (fromMap !== null || product.saleStockManaged) return null;
  return fromProd !== null && fromProd > 0 ? fromProd : null;
};

/** Effective pieces remaining for low-stock urgency display (1..10 left). */
export const effectiveLowStockCount = (
  product: { id?: string; stockQty?: number; isOutOfStock?: boolean; saleStockManaged?: boolean } | undefined | null,
  sale?: CategorySale | null,
  now: number = Date.now()
): number | null => {
  const limit = effectiveStockLimit(product, sale, now);
  return limit !== null && limit >= 1 && limit <= 10 ? limit : null;
};

/** The two lines shown on the sale tag / floating chips: "999" + "ONLY" (fixed price) or "70%" + "OFF" (discount). */
export const categorySaleLabel = (sale: CategorySale | undefined | null): { big: string; small: string } => {
  const price = Math.floor(Number(sale?.salePrice) || 0);
  if (price > 0) return { big: String(price), small: 'ONLY' };
  return { big: `${Math.min(90, Math.floor(Number(sale?.discountPercent) || 0))}%`, small: 'OFF' };
};

/** Orders products so promotional (on-sale) items appear at the top ahead of non-sale items, keeping relative order within each group. */
export const prioritizePromotionalItems = <T>(
  items: readonly T[],
  isPromotional: (entry: T) => boolean,
  isOutOfStock?: (entry: T) => boolean
): T[] => {
  const availablePromo: T[] = [];
  const oosPromo: T[] = [];
  const regular: T[] = [];
  for (const entry of items) {
    if (isPromotional(entry)) {
      if (isOutOfStock?.(entry)) oosPromo.push(entry);
      else availablePromo.push(entry);
    } else {
      regular.push(entry);
    }
  }
  return [...availablePromo, ...oosPromo, ...regular];
};

