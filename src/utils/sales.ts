import type { CustomerOrder } from '../types/store';

export type SalesRange = 'today' | 'month' | 'all';

const safeMoney = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

const safeQty = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/** Net line-item breakdown for an order (excludes out-of-stock items and allocates promoDiscount proportionally so item sums equal orderValue). */
export interface NetOrderItem {
  productId: string;
  name: string;
  quantity: number;
  amount: number;
}

export const netOrderItems = (o: Pick<CustomerOrder, 'items' | 'promoDiscount'>): NetOrderItem[] => {
  if (!Array.isArray(o?.items) || o.items.length === 0) return [];
  const active: Array<{ productId: string; name: string; quantity: number; gross: number }> = [];
  let grossTotal = 0;
  for (const it of o.items) {
    if (!it || it.outOfStock) continue;
    const quantity = safeQty(it.quantity);
    const gross = safeMoney(it.price) * quantity;
    grossTotal += gross;
    active.push({
      productId: String(it.productId || ''),
      name: String(it.name || 'Product'),
      quantity,
      gross
    });
  }
  if (active.length === 0) return [];
  const disc = Math.min(grossTotal, safeMoney(o.promoDiscount));
  if (disc <= 0 || grossTotal <= 0) {
    return active.map((a) => ({ productId: a.productId, name: a.name, quantity: a.quantity, amount: a.gross }));
  }

  // Proportionally allocate promo discount with exact largest-remainder rounding so sum(item.amount) === Math.max(0, grossTotal - disc)
  const netTarget = Math.max(0, grossTotal - disc);
  const ratio = netTarget / grossTotal;
  const rawShares = active.map((a) => a.gross * ratio);
  const floored = rawShares.map((v) => Math.floor(v));
  let remainder = Math.round(netTarget - floored.reduce((s, v) => s + v, 0));
  if (remainder > 0) {
    const order = rawShares
      .map((v, i) => ({ i, frac: v - floored[i] }))
      .sort((a, b) => b.frac - a.frac);
    for (let k = 0; k < remainder && k < order.length; k++) {
      floored[order[k].i] += 1;
    }
  }
  return active.map((a, idx) => ({
    productId: a.productId,
    name: a.name,
    quantity: a.quantity,
    amount: Math.max(0, floored[idx])
  }));
};

/** Money of one order from the prices saved on it (locked when the manager accepted it), net of any promo discount. */
export const orderValue = (o: Pick<CustomerOrder, 'items' | 'totalPrice' | 'promoDiscount'>): number => {
  if (!o) return 0;
  if (Array.isArray(o.items) && o.items.length) {
    let gross = 0;
    for (const it of o.items) {
      if (!it || it.outOfStock) continue;
      gross += safeMoney(it.price) * safeQty(it.quantity);
    }
    const disc = Math.min(gross, safeMoney(o.promoDiscount));
    return Math.max(0, gross - disc);
  }
  return safeMoney(o.totalPrice);
};

/** The day an order counts for: when it was completed (falls back to the last change, then the order date). */
const countedAtMs = (o: CustomerOrder): number => Date.parse(String(o.deliveredAt || o.updatedAt || o.createdAt || ''));

/**
 * "Today" and "This month" follow the SHOP's clock (Nepal Time, fixed UTC+05:45 with no DST), not the device's:
 * the owner's phone, the cloud server (UTC) and the Android app all cut the day at the exact same Nepal midnight.
 */
export const SHOP_TIME_ZONE = 'Asia/Kathmandu';
const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60 * 1000;

const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n));

/** Fast fixed-offset Nepal calendar day ("2026-11-14") from epoch ms, or '' when invalid. */
export const shopDayFromMs = (ms: number): string => {
  if (!Number.isFinite(ms)) return '';
  const npt = new Date(ms + NEPAL_OFFSET_MS);
  return `${npt.getUTCFullYear()}-${pad2(npt.getUTCMonth() + 1)}-${pad2(npt.getUTCDate())}`;
};

/** "2026-11-14" for the shop's calendar day of that moment, or '' when the date is not valid. */
export const shopDay = (d: Date): string => (d instanceof Date ? shopDayFromMs(d.getTime()) : '');

/** True when the moment is inside the chosen period (today / this month / all time), counted on the shop's calendar. */
export const inSalesRange = (when: Date, range: SalesRange, now: Date = new Date()): boolean => {
  if (range === 'all') return true;
  const day = shopDay(when);
  if (!day) return false;
  const today = shopDay(now);
  return range === 'today' ? day === today : day.slice(0, 7) === today.slice(0, 7);
};

const parseResetMs = (resetAt?: string): number | null => {
  if (!resetAt) return null;
  const ms = Date.parse(String(resetAt));
  return Number.isFinite(ms) ? ms : null;
};

/** Returns true when `when` happened strictly after `resetAt` (or when no valid reset timestamp is set). */
export const isAfterSalesReset = (when: Date | string | undefined, resetAt?: string): boolean => {
  const resetMs = parseResetMs(resetAt);
  if (resetMs === null) return true;
  const itemMs = when instanceof Date ? when.getTime() : Date.parse(String(when || ''));
  return Number.isFinite(itemMs) && itemMs > resetMs;
};

/** Total Sales = completed orders only (pending, rejected, cancelled and returned never count). */
export interface SaleLine { id: string; amount: number; at: string; items?: Array<{ pid: string; name: string; cat: string; qty: number; amount: number }> }

/** Total Sales = completed orders still in the list + the saved lines of completed orders already deleted by the 24 hour rule. */
export const totalSales = (orders: CustomerOrder[], range: SalesRange = 'all', now: Date = new Date(), ledger: SaleLine[] = [], resetAt?: string): { amount: number; count: number } => {
  let amount = 0, count = 0;
  const resetMs = parseResetMs(resetAt);
  const todayKey = range === 'all' ? '' : shopDay(now);
  const monthKey = range === 'month' ? todayKey.slice(0, 7) : '';

  const matchesTime = (ms: number): boolean => {
    if (resetMs !== null && (!Number.isFinite(ms) || ms <= resetMs)) return false;
    if (range === 'all') return true;
    const day = shopDayFromMs(ms);
    if (!day) return false;
    return range === 'today' ? day === todayKey : day.slice(0, 7) === monthKey;
  };

  // Normalize all order IDs as strings and deduplicate live orders first so a duplicate live order or
  // string/number ID mismatch between live orders and ledger lines can NEVER double-count revenue.
  const liveIds = new Set<string>();
  const seenLiveCompleted = new Set<string>();
  for (const o of orders || []) {
    if (!o || o.id === undefined || o.id === null || o.id === '') continue;
    const oid = String(o.id);
    liveIds.add(oid);
    if (o.status !== 'completed' || seenLiveCompleted.has(oid)) continue;
    seenLiveCompleted.add(oid);
    if (!matchesTime(countedAtMs(o))) continue;
    amount += orderValue(o);
    count++;
  }

  const countedLedger = new Set<string>();
  for (const l of ledger || []) {
    if (!l || l.id === undefined || l.id === null || l.id === '') continue;
    const lid = String(l.id);
    if (liveIds.has(lid) || countedLedger.has(lid)) continue;
    countedLedger.add(lid);
    if (!matchesTime(Date.parse(String(l.at || '')))) continue;
    amount += safeMoney(l.amount);
    count++;
  }
  return { amount, count };
};

/**
 * Sales lines for completed orders that were in the list a moment ago and are gone now (the 24 hour rule removed them).
 * The server has saved them in its ledger already, but until the screen has fetched that ledger again the total would dip;
 * these lines bridge the gap. `seen` is the screen's memory of completed orders; it is updated here.
 */
export const vanishedSales = (seen: Map<string, SaleLine>, orders: CustomerOrder[], resetAt?: string): SaleLine[] => {
  const live = new Set<string>();
  const resetMs = parseResetMs(resetAt);
  const afterReset = (ms: number) => resetMs === null || (Number.isFinite(ms) && ms > resetMs);

  for (const o of orders || []) {
    if (!o || o.id === undefined || o.id === null || o.id === '') continue;
    const oid = String(o.id);
    live.add(oid);
    const at = String(o.deliveredAt || o.updatedAt || o.createdAt || '');
    if (o.status === 'completed' && afterReset(Date.parse(at))) {
      const items = netOrderItems(o).slice(0, 50).map((it) => ({
        pid: it.productId,
        name: it.name.slice(0, 80),
        cat: '',
        qty: it.quantity,
        amount: it.amount
      }));
      seen.set(oid, { id: oid, amount: orderValue(o), at, ...(items.length ? { items } : {}) });
    } else {
      seen.delete(oid); // returned / changed / before reset: no longer a sale
    }
  }
  const gone: SaleLine[] = [];
  for (const [id, line] of seen) {
    if (!live.has(id) && afterReset(Date.parse(line.at))) gone.push(line);
  }
  return gone;
};
