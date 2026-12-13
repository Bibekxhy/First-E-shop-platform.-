import type { CustomerOrder, ProductGroup, ProductItem } from '../types/store';
import type { SalesRange, SaleLine } from './sales';
import { orderValue, inSalesRange, isAfterSalesReset } from './sales';

export interface Insights {
  bestSellers: Array<{ key: string; name: string; qty: number; amount: number }>;
  byCategory: Array<{ category: string; qty: number; amount: number }>;
  outOfStock: Array<{ id: string; name: string; code?: string; times: number; outNow: boolean }>;
  /** money from sales saved before product details were kept (they cannot be split by product/category) */
  untrackedAmount: number;
  totalAmount: number;
}

const inRange = (iso: string, range: SalesRange, now: Date): boolean => inSalesRange(new Date(iso), range, now);

/** Best sellers, sales by category and out-of-stock history from completed orders (live + the saved sales ledger). */
export const salesInsights = (orders: CustomerOrder[], ledger: SaleLine[], groups: ProductGroup[], range: SalesRange, now: Date = new Date(), resetAt?: string): Insights => {
  const hasReset = Boolean(resetAt && Number.isFinite(Date.parse(String(resetAt))));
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
    const key = pid || name;
    const b = best.get(key) || { key, name, qty: 0, amount: 0 }; b.qty += qty; b.amount += amount; best.set(key, b);
    const c = cat || 'other'; const x = cats.get(c) || { category: c, qty: 0, amount: 0 }; x.qty += qty; x.amount += amount; cats.set(c, x);
  };
  const live = new Set<string>();
  for (const o of orders || []) {
    if (!o?.id) continue;
    live.add(o.id);
    if (o.status !== 'completed') continue;
    const at = o.deliveredAt || o.updatedAt || o.createdAt;
    if (!isAfterSalesReset(at, resetAt)) continue;
    if (!inRange(at, range, now)) continue;
    total += orderValue(o);
    for (const it of o.items || []) if (!it.outOfStock) add(it.productId, it.name || 'Product', catOf.get(it.productId) || '', Number(it.quantity) || 0, (Number(it.price) || 0) * (Number(it.quantity) || 0));
  }
  const counted = new Set<string>();
  for (const l of ledger || []) {
    if (!l || live.has(l.id) || counted.has(l.id)) continue;
    counted.add(l.id);
    if (!isAfterSalesReset(l.at, resetAt)) continue;
    if (!inRange(l.at, range, now)) continue;
    total += Number(l.amount) || 0;
    if (!l.items?.length) { untracked += Number(l.amount) || 0; continue; }
    for (const it of l.items) add(it.pid, it.name, catOf.get(it.pid) || it.cat || '', it.qty, it.amount);
  }
  return {
    bestSellers: [...best.values()].sort((a, b) => b.qty - a.qty || b.amount - a.amount).slice(0, 8),
    byCategory: [...cats.values()].sort((a, b) => b.amount - a.amount),
    outOfStock: products.sort((a, b) => b.times - a.times || Number(b.outNow) - Number(a.outNow)).slice(0, 8),
    untrackedAmount: untracked,
    totalAmount: total
  };
};
