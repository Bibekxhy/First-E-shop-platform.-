import { orderValue, netOrderItems, isAfterSalesReset } from '../utils/sales.ts';

/** items is only on sales saved after Sales insights was added; older lines keep just the money. */
export interface SaleItem { pid: string; name: string; cat: string; qty: number; amount: number }
export interface SaleLine { id: string; amount: number; at: string; items?: SaleItem[] }
const MAX_LINES = 100000; // about 60 bytes each

interface LedgerIndex {
  ids: Set<string>;
  len: number;
  firstId: string;
  lastId: string;
}

const ledgerIndexCache = new WeakMap<SaleLine[], LedgerIndex>();

function getLedgerIndex(ledger: SaleLine[]): LedgerIndex {
  const len = ledger.length;
  const firstId = len > 0 ? String(ledger[0]?.id ?? '') : '';
  const lastId = len > 0 ? String(ledger[len - 1]?.id ?? '') : '';
  const cached = ledgerIndexCache.get(ledger);
  if (cached && cached.len === len && cached.firstId === firstId && cached.lastId === lastId) {
    return cached;
  }
  const ids = new Set<string>();
  for (let i = 0; i < len; i++) {
    const id = ledger[i]?.id;
    if (id !== undefined && id !== null && id !== '') ids.add(String(id));
  }
  const idx: LedgerIndex = { ids, len, firstId, lastId };
  ledgerIndexCache.set(ledger, idx);
  return idx;
}

function syncIndexMeta(ledger: SaleLine[], idx: LedgerIndex): void {
  const len = ledger.length;
  idx.len = len;
  idx.firstId = len > 0 ? String(ledger[0]?.id ?? '') : '';
  idx.lastId = len > 0 ? String(ledger[len - 1]?.id ?? '') : '';
}

/** Remembers one completed order's money (once per order, O(1) lookup) before the order itself is deleted. Returns true when a line was added. */
export function addSale(ledger: SaleLine[], o: any, categoryOf?: (pid: string) => string, resetAt?: string): boolean {
  if (!Array.isArray(ledger) || !o?.id || o.status !== 'completed') return false;
  const oid = String(o.id);
  const idx = getLedgerIndex(ledger);
  if (idx.ids.has(oid)) return false;

  const at = o.deliveredAt || o.updatedAt || o.createdAt || new Date().toISOString();
  if (!isAfterSalesReset(String(at), resetAt)) return false;

  const items: SaleItem[] = netOrderItems(o)
    .slice(0, 50)
    .map((it) => ({
      pid: it.productId,
      name: it.name.slice(0, 80),
      cat: String((categoryOf && categoryOf(it.productId)) || ''),
      qty: it.quantity,
      amount: it.amount
    }));

  ledger.push({ id: oid, amount: orderValue(o), at: String(at), ...(items.length ? { items } : {}) });
  idx.ids.add(oid);

  if (ledger.length > MAX_LINES) {
    const removed = ledger.splice(0, ledger.length - MAX_LINES);
    for (const r of removed) {
      if (r?.id) idx.ids.delete(String(r.id));
    }
  }
  syncIndexMeta(ledger, idx);
  return true;
}

/** Removes any ledger lines at or before `resetAt`. Returns true when at least one line was removed. */
export function pruneSalesLedgerBeforeReset(ledger: SaleLine[], resetAt?: string): boolean {
  if (!resetAt || !Array.isArray(ledger) || ledger.length === 0) return false;
  const resetMs = Date.parse(String(resetAt));
  if (!Number.isFinite(resetMs)) return false;
  const idx = getLedgerIndex(ledger);
  let removed = false;
  let write = 0;
  for (let i = 0; i < ledger.length; i++) {
    const line = ledger[i];
    const ms = Date.parse(String(line?.at || ''));
    if (Number.isFinite(ms) && ms > resetMs) {
      ledger[write++] = line;
    } else {
      removed = true;
      if (line?.id) idx.ids.delete(String(line.id));
    }
  }
  if (removed) {
    ledger.length = write;
    syncIndexMeta(ledger, idx);
  }
  return removed;
}

/** A delivered order that is later returned is not a sale any more: its saved line is taken out (so it cannot come back when the order is deleted). Returns true when a line was removed. */
export function dropReturnedSales(ledger: SaleLine[], orders: any[]): boolean {
  if (!Array.isArray(ledger) || ledger.length === 0) return false;
  const notSale = new Set<string>();
  for (const o of orders || []) if (o?.id && o.status !== 'completed') notSale.add(String(o.id));
  if (notSale.size === 0) return false;
  const idx = getLedgerIndex(ledger);
  let removed = false;
  let write = 0;
  for (let i = 0; i < ledger.length; i++) {
    const line = ledger[i];
    const lid = String(line?.id ?? '');
    if (notSale.has(lid)) {
      removed = true;
      idx.ids.delete(lid);
    } else {
      ledger[write++] = line;
    }
  }
  if (removed) {
    ledger.length = write;
    syncIndexMeta(ledger, idx);
  }
  return removed;
}

export function summarizeSales(ledger: SaleLine[]): { amount: number; count: number } {
  let amount = 0;
  let count = 0;
  const seen = new Set<string>();
  for (const x of ledger || []) {
    if (!x || x.id === undefined || x.id === null || x.id === '') continue;
    const lid = String(x.id);
    if (seen.has(lid)) continue;
    seen.add(lid);
    const val = Number(x.amount);
    if (Number.isFinite(val) && val > 0) amount += val;
    count++;
  }
  return { amount, count };
}
