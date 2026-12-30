import type { CustomerOrder, ProductGroup, ProductItem } from '../types/store';
import type { SalesRange, SaleLine } from './sales';
import { orderValue, netOrderItems, shopDay, shopDayFromMs } from './sales';

export interface Insights {
  bestSellers: Array<{ key: string; name: string; qty: number; amount: number }>;
  byCategory: Array<{ category: string; qty: number; amount: number }>;
  outOfStock: Array<{ id: string; name: string; code?: string; times: number; outNow: boolean }>;
  /** money from sales saved before product details were kept (they cannot be split by product/category) */
  untrackedAmount: number;
  totalAmount: number;
}

/** Best sellers, sales by category and out-of-stock history from completed orders (live + the saved sales ledger). */
export const salesInsights = (orders: CustomerOrder[], ledger: SaleLine[], groups: ProductGroup[], range: SalesRange, now: Date = new Date(), resetAt?: string): Insights => {
  const parsedReset = resetAt ? Date.parse(String(resetAt)) : NaN;
  const resetMs = Number.isFinite(parsedReset) ? parsedReset : null;
  const hasReset = resetMs !== null;
  const todayKey = range === 'all' ? '' : shopDay(now);
  const monthKey = range === 'month' ? todayKey.slice(0, 7) : '';

  const matchesTime = (ms: number): boolean => {
    if (resetMs !== null && (!Number.isFinite(ms) || ms <= resetMs)) return false;
    if (range === 'all') return true;
    const day = shopDayFromMs(ms);
    if (!day) return false;
    return range === 'today' ? day === todayKey : day.slice(0, 7) === monthKey;
  };

  const catOf = new Map<string, string>();
  const products: Array<{ id: string; name: string; code?: string; times: number; outNow: boolean }> = [];
  for (const g of groups || []) for (const it of g?.items || []) {
    const itemMeta = it as ProductItem & { oosCount?: number };
    catOf.set(it.id, String(g.category || ''));
    const times = Number(itemMeta.oosCount) || 0;
    if (times > 0 || (!hasReset && it.isOutOfStock)) {
      products.push({ id: it.id, name: it.name || g.name || 'Product', code: it.code, times: Math.max(times, it.isOutOfStock ? 1 : 0), outNow: Boolean(it.isOutOfStock) });
    }
  }

  const best = new Map<string, { key: string; name: string; qty: number; amount: number }>();
  const cats = new Map<string, { category: string; qty: number; amount: number }>();
  let untracked = 0, total = 0;

  const add = (pid: string, name: string, cat: string, qty: number, amount: number) => {
    const safeQ = Number.isFinite(qty) && qty > 0 ? qty : 0;
    const safeA = Number.isFinite(amount) && amount > 0 ? amount : 0;
    const key = pid || name;
    const b = best.get(key) || { key, name, qty: 0, amount: 0 };
    b.qty += safeQ;
    b.amount += safeA;
    best.set(key, b);
    const c = cat || 'other';
    const x = cats.get(c) || { category: c, qty: 0, amount: 0 };
    x.qty += safeQ;
    x.amount += safeA;
    cats.set(c, x);
  };

  const live = new Set<string>();
  const seenLiveCompleted = new Set<string>();
  for (const o of orders || []) {
    if (!o || o.id === undefined || o.id === null || o.id === '') continue;
    const oid = String(o.id);
    live.add(oid);
    if (o.status !== 'completed' || seenLiveCompleted.has(oid)) continue;
    seenLiveCompleted.add(oid);
    const ms = Date.parse(String(o.deliveredAt || o.updatedAt || o.createdAt || ''));
    if (!matchesTime(ms)) continue;
    const val = orderValue(o);
    total += val;
    const items = netOrderItems(o);
    if (items.length === 0) {
      if (val > 0) untracked += val;
      continue;
    }
    for (const it of items) {
      add(it.productId, it.name || 'Product', catOf.get(it.productId) || '', it.quantity, it.amount);
    }
  }

  const counted = new Set<string>();
  for (const l of ledger || []) {
    if (!l || l.id === undefined || l.id === null || l.id === '') continue;
    const lid = String(l.id);
    if (live.has(lid) || counted.has(lid)) continue;
    counted.add(lid);
    if (!matchesTime(Date.parse(String(l.at || '')))) continue;
    const lineVal = Number.isFinite(Number(l.amount)) && Number(l.amount) > 0 ? Number(l.amount) : 0;
    total += lineVal;
    if (!l.items?.length) {
      untracked += lineVal;
      continue;
    }
    // If legacy ledger item sums exceed promo-netted lineVal, scale item amounts proportionally so categories reconcile with Total Revenue
    const rawItemsSum = l.items.reduce((s, it) => s + (Number.isFinite(Number(it.amount)) && Number(it.amount) > 0 ? Number(it.amount) : 0), 0);
    const scale = rawItemsSum > 0 && lineVal < rawItemsSum ? lineVal / rawItemsSum : 1;
    for (const it of l.items) {
      const itemAmt = (Number.isFinite(Number(it.amount)) && Number(it.amount) > 0 ? Number(it.amount) : 0) * scale;
      add(it.pid, it.name, catOf.get(it.pid) || it.cat || '', Number(it.qty) || 0, itemAmt);
    }
  }

  return {
    bestSellers: [...best.values()].sort((a, b) => b.qty - a.qty || b.amount - a.amount).slice(0, 8),
    byCategory: [...cats.values()].sort((a, b) => b.amount - a.amount),
    outOfStock: products.sort((a, b) => b.times - a.times || Number(b.outNow) - Number(a.outNow)).slice(0, 8),
    untrackedAmount: untracked,
    totalAmount: total
  };
};
