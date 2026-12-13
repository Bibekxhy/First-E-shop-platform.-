import { orderValue, isAfterSalesReset } from '../utils/sales.ts';

/** items is only on sales saved after Sales insights was added; older lines keep just the money. */
export interface SaleItem { pid: string; name: string; cat: string; qty: number; amount: number }
export interface SaleLine { id: string; amount: number; at: string; items?: SaleItem[] }
const MAX_LINES = 100000; // about 60 bytes each

/** Remembers one completed order's money (once per order) before the order itself is deleted. Returns true when a line was added. */
export function addSale(ledger: SaleLine[], o: any, categoryOf?: (pid: string) => string, resetAt?: string): boolean {
  if (!o?.id || o.status !== 'completed' || ledger.some((x) => x.id === o.id)) return false;
  const at = o.deliveredAt || o.updatedAt || o.createdAt || new Date().toISOString();
  if (!isAfterSalesReset(String(at), resetAt)) return false;
  const items: SaleItem[] = Array.isArray(o.items)
    ? o.items.filter((it: any) => !it?.outOfStock).slice(0, 50).map((it: any) => ({ pid: String(it?.productId || ''), name: String(it?.name || 'Product').slice(0, 80), cat: String((categoryOf && categoryOf(String(it?.productId || ''))) || ''), qty: Number(it?.quantity) || 0, amount: (Number(it?.price) || 0) * (Number(it?.quantity) || 0) }))
    : [];
  ledger.push({ id: String(o.id), amount: orderValue(o), at: String(at), ...(items.length ? { items } : {}) });
  if (ledger.length > MAX_LINES) ledger.splice(0, ledger.length - MAX_LINES);
  return true;
}

/** Removes any ledger lines at or before `resetAt`. Returns true when at least one line was removed. */
export function pruneSalesLedgerBeforeReset(ledger: SaleLine[], resetAt?: string): boolean {
  if (!resetAt || !Array.isArray(ledger) || ledger.length === 0) return false;
  let removed = false;
  for (let i = ledger.length - 1; i >= 0; i--) {
    if (!isAfterSalesReset(ledger[i]?.at, resetAt)) {
      ledger.splice(i, 1);
      removed = true;
    }
  }
  return removed;
}

/** A delivered order that is later returned is not a sale any more: its saved line is taken out (so it cannot come back when the order is deleted). Returns true when a line was removed. */
export function dropReturnedSales(ledger: SaleLine[], orders: any[]): boolean {
  const notSale = new Set<string>();
  for (const o of orders || []) if (o?.id && o.status !== 'completed') notSale.add(String(o.id));
  if (notSale.size === 0) return false;
  let removed = false;
  for (let i = ledger.length - 1; i >= 0; i--) if (notSale.has(ledger[i].id)) { ledger.splice(i, 1); removed = true; }
  return removed;
}

export function summarizeSales(ledger: SaleLine[]): { amount: number; count: number } {
  return { amount: ledger.reduce((s, x) => s + (Number(x.amount) || 0), 0), count: ledger.length };
}
