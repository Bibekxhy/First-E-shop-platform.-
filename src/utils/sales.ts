import type { CustomerOrder } from '../types/store';

export type SalesRange = 'today' | 'month' | 'all';

/** Money of one order from the prices saved on it (locked when the manager accepted it), net of any promo discount. */
export const orderValue = (o: Pick<CustomerOrder, 'items' | 'totalPrice' | 'promoDiscount'>): number => {
  if (Array.isArray(o.items) && o.items.length) {
    const gross = o.items.reduce((s, it) => (it?.outOfStock ? s : s + (Number(it.price) || 0) * (Number(it.quantity) || 0)), 0);
    const disc = Math.min(gross, Math.max(0, Number(o.promoDiscount) || 0));
    return Math.max(0, gross - disc);
  }
  return Math.max(0, Number(o.totalPrice) || 0);
};

/** The day an order counts for: when it was completed (falls back to the last change, then the order date). */
const countedAt = (o: CustomerOrder): Date => new Date(o.deliveredAt || o.updatedAt || o.createdAt);

/**
 * "Today" and "This month" follow the SHOP's clock, not the computer's: the owner's phone, the cloud server (UTC) and the
 * Android app must all cut the day at the same midnight, otherwise the same sale is "today" on one screen and "yesterday" on another.
 */
export const SHOP_TIME_ZONE = 'Asia/Kathmandu';
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: SHOP_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
/** "2026-11-14" for the shop's calendar day of that moment, or '' when the date is not valid. */
export const shopDay = (d: Date): string => (isNaN(d.getTime()) ? '' : dayFmt.format(d));

/** True when the moment is inside the chosen period (today / this month / all time), counted on the shop's calendar. */
export const inSalesRange = (when: Date, range: SalesRange, now: Date = new Date()): boolean => {
  if (range === 'all') return true;
  const day = shopDay(when);
  if (!day) return false;
  const today = shopDay(now);
  return range === 'today' ? day === today : day.slice(0, 7) === today.slice(0, 7);
};

/** Returns true when `when` happened strictly after `resetAt` (or when no valid reset timestamp is set). */
export const isAfterSalesReset = (when: Date | string | undefined, resetAt?: string): boolean => {
  if (!resetAt) return true;
  const resetMs = Date.parse(String(resetAt));
  if (!Number.isFinite(resetMs)) return true;
  const itemMs = when instanceof Date ? when.getTime() : Date.parse(String(when || ''));
  return Number.isFinite(itemMs) && itemMs > resetMs;
};

/** Total Sales = completed orders only (pending, rejected, cancelled and returned never count). */
export interface SaleLine { id: string; amount: number; at: string; items?: Array<{ pid: string; name: string; cat: string; qty: number; amount: number }> }

/** Total Sales = completed orders still in the list + the saved lines of completed orders already deleted by the 24 hour rule. */
export const totalSales = (orders: CustomerOrder[], range: SalesRange = 'all', now: Date = new Date(), ledger: SaleLine[] = [], resetAt?: string): { amount: number; count: number } => {
  let amount = 0, count = 0;
  const live = new Set((orders || []).map((o) => o?.id));
  const counted = new Set<string>();
  for (const l of ledger || []) {
    if (!l || live.has(l.id) || counted.has(l.id)) continue; // never count one order twice (not in the list AND the ledger, nor twice in the ledger)
    counted.add(l.id);
    if (!isAfterSalesReset(l.at, resetAt)) continue;
    if (!inSalesRange(new Date(l.at), range, now)) continue;
    amount += Number(l.amount) || 0; count++;
  }
  for (const o of orders || []) {
    if (o?.status !== 'completed') continue;
    const at = countedAt(o);
    if (!isAfterSalesReset(at, resetAt)) continue;
    if (!inSalesRange(at, range, now)) continue;
    amount += orderValue(o);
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
  for (const o of orders || []) {
    if (!o?.id) continue;
    live.add(o.id);
    const at = String(o.deliveredAt || o.updatedAt || o.createdAt);
    if (o.status === 'completed' && isAfterSalesReset(at, resetAt)) seen.set(o.id, { id: o.id, amount: orderValue(o), at });
    else seen.delete(o.id); // returned / changed / before reset: no longer a sale
  }
  const gone: SaleLine[] = [];
  for (const [id, line] of seen) {
    if (!live.has(id) && isAfterSalesReset(line.at, resetAt)) gone.push(line);
  }
  return gone;
};
