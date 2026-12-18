import { effectiveStockLimit } from '../utils/pricing.ts';

export interface StockMutationResult {
  changed: boolean;
  groupsChanged: boolean;
  settingsChanged: boolean;
  touchedProductIds: string[];
}

export interface StockReserveResult extends StockMutationResult {
  ok: boolean;
  error?: string;
  reserved?: Record<string, number>;
}

const cleanPositiveInt = (v: unknown, max = 999): number | null => {
  const n = Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > max) return null;
  return n;
};

const aggregateActiveItemQuantities = (items: any[] | undefined): Map<string, number> => {
  const totals = new Map<string, number>();
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || it.outOfStock) continue;
    const pid = String(it.productId || '').trim();
    if (!pid) continue;
    const qty = Math.max(1, Math.floor(Number(it.quantity) || 1));
    totals.set(pid, (totals.get(pid) || 0) + qty);
  }
  return totals;
};

const cleanupEmptyLowStockMap = (shared: any): void => {
  const map = shared?.settings?.categorySale?.lowStockMap;
  if (map && typeof map === 'object' && Object.keys(map).length === 0) {
    delete shared.settings.categorySale.lowStockMap;
  }
};

/**
 * Keeps product.stockQty synced when the owner updates settings.categorySale.lowStockMap.
 * Returns touched product IDs so callers can bump gv and sync Supabase.
 */
export function syncSaleLowStockToCatalog(
  shared: any,
  prevLowStockMap: Record<string, number> | undefined,
  nextLowStockMap: Record<string, number> | undefined,
  findProduct: (productId: string) => any | null
): string[] {
  const prev = prevLowStockMap && typeof prevLowStockMap === 'object' ? prevLowStockMap : {};
  const next = nextLowStockMap && typeof nextLowStockMap === 'object' ? nextLowStockMap : {};
  const allIds = new Set([...Object.keys(prev), ...Object.keys(next)]);
  const touched: string[] = [];

  for (const pid of allIds) {
    const product = findProduct(pid);
    if (!product) continue;
    const nextVal = cleanPositiveInt(next[pid]);
    const prevVal = cleanPositiveInt(prev[pid]);

    if (nextVal !== null) {
      if (product.stockQty !== nextVal || !product.saleStockManaged) {
        product.stockQty = nextVal;
        product.saleStockManaged = true;
        touched.push(pid);
      }
    } else if (prevVal !== null) {
      // Owner explicitly turned off limited stock for this product in Category Sale
      if (product.saleStockManaged || product.stockQty === prevVal) {
        delete product.stockQty;
        delete product.saleStockManaged;
        touched.push(pid);
      }
    }
  }

  return touched;
}

/**
 * Option B: Atomically validates and reserves limited stock when a customer places an order.
 * - Rejects with a friendly message if requested qty exceeds available stock.
 * - Decrements both settings.categorySale.lowStockMap and product.stockQty together.
 * - When remaining stock reaches 0, automatically marks product.isOutOfStock = true
 *   (and flags product.autoOutOfStock = true so cancellation/rejection can restore it,
 *   while manual owner OOS stays locked).
 */
export function validateAndReserveStockForOrder(
  shared: any,
  order: any,
  findProduct: (productId: string) => any | null,
  nowMs: number = Date.now()
): StockReserveResult {
  const requested = aggregateActiveItemQuantities(order?.items);
  if (requested.size === 0) {
    return { ok: true, changed: false, groupsChanged: false, settingsChanged: false, touchedProductIds: [] };
  }

  const sale = shared?.settings?.categorySale;
  const plan: Array<{ productId: string; product: any; avail: number; qty: number }> = [];

  // Phase 1: Validate every line before mutating anything
  for (const [productId, qty] of requested.entries()) {
    const product = findProduct(productId);
    if (!product) continue;
    if (product.isOutOfStock) {
      return {
        ok: false,
        error: `${product.name || 'This product'} is out of stock right now, so the order was not placed.`,
        changed: false,
        groupsChanged: false,
        settingsChanged: false,
        touchedProductIds: []
      };
    }
    const avail = effectiveStockLimit(product, sale, nowMs);
    if (avail === null) continue;
    if (qty > avail) {
      return {
        ok: false,
        error:
          avail <= 0
            ? `${product.name || 'This product'} is out of stock right now, so the order was not placed.`
            : `Only ${avail} left in stock for ${product.name || 'this product'}. Please lower the quantity to ${avail} or less.`,
        changed: false,
        groupsChanged: false,
        settingsChanged: false,
        touchedProductIds: []
      };
    }
    plan.push({ productId, product, avail, qty });
  }

  if (plan.length === 0) {
    return { ok: true, changed: false, groupsChanged: false, settingsChanged: false, touchedProductIds: [] };
  }

  // Phase 2: Commit reservation in memory
  const reserved: Record<string, number> = {};
  const touchedProductIds: string[] = [];
  let groupsChanged = false;
  let settingsChanged = false;

  for (const { productId, product, avail, qty } of plan) {
    const nextQty = Math.max(0, avail - qty);
    reserved[productId] = qty;
    touchedProductIds.push(productId);
    groupsChanged = true;

    product.stockQty = nextQty;
    if (sale?.lowStockMap && Object.prototype.hasOwnProperty.call(sale.lowStockMap, productId)) {
      if (nextQty > 0) {
        sale.lowStockMap[productId] = nextQty;
      } else {
        delete sale.lowStockMap[productId];
        cleanupEmptyLowStockMap(shared);
      }
      settingsChanged = true;
    }

    if (nextQty === 0) {
      if (!product.isOutOfStock) {
        product.isOutOfStock = true;
        product.autoOutOfStock = true;
        product.oosCount = (Number(product.oosCount) || 0) + 1;
      }
    }
  }

  order.stockReserved = reserved;
  order.stockReleased = false;

  return {
    ok: true,
    reserved,
    changed: groupsChanged || settingsChanged,
    groupsChanged,
    settingsChanged,
    touchedProductIds
  };
}

/**
 * Restores a specific delta of reserved units for one product (used by cancel/reject/edit/rollback).
 */
function restoreUnitsForProduct(
  shared: any,
  productId: string,
  deltaQty: number,
  findProduct: (productId: string) => any | null
): { groupsChanged: boolean; settingsChanged: boolean } {
  if (deltaQty <= 0) return { groupsChanged: false, settingsChanged: false };
  const product = findProduct(productId);
  if (!product) return { groupsChanged: false, settingsChanged: false };

  // Never auto-reopen a product that the owner/manager manually marked Out of Stock
  if (product.isOutOfStock && !product.autoOutOfStock) {
    return { groupsChanged: false, settingsChanged: false };
  }

  const sale = shared?.settings?.categorySale;
  const mapVal =
    !product.isOutOfStock && sale?.lowStockMap && typeof sale.lowStockMap[productId] === 'number'
      ? Math.max(0, Math.floor(sale.lowStockMap[productId]))
      : null;
  const prodVal =
    !product.isOutOfStock && typeof product.stockQty === 'number' && Number.isFinite(product.stockQty)
      ? Math.max(0, Math.floor(product.stockQty))
      : 0;
  const baseQty = mapVal !== null ? mapVal : prodVal;
  const restoredQty = Math.min(999, baseQty + deltaQty);

  product.stockQty = restoredQty;
  let settingsChanged = false;

  if (product.isOutOfStock && product.autoOutOfStock) {
    product.isOutOfStock = false;
    delete product.autoOutOfStock;
  }

  if (sale && (product.saleStockManaged || (sale.lowStockMap && Object.prototype.hasOwnProperty.call(sale.lowStockMap, productId)) || sale.active)) {
    if (!sale.lowStockMap || typeof sale.lowStockMap !== 'object') {
      sale.lowStockMap = {};
    }
    sale.lowStockMap[productId] = restoredQty;
    product.saleStockManaged = true;
    settingsChanged = true;
  }

  return { groupsChanged: true, settingsChanged };
}

/**
 * Releases all reserved stock for an order when cancelled, rejected, or rolled back.
 * Never restores if already released, already finalized (delivered), or declined for out_of_stock.
 */
export function releaseStockForOrder(
  shared: any,
  order: any,
  findProduct: (productId: string) => any | null,
  opts?: { reason?: string; force?: boolean }
): StockMutationResult {
  const reserved = order?.stockReserved;
  if (!reserved || typeof reserved !== 'object') {
    return { changed: false, groupsChanged: false, settingsChanged: false, touchedProductIds: [] };
  }
  if (!opts?.force && (order.stockReleased || order.stockFinalized)) {
    return { changed: false, groupsChanged: false, settingsChanged: false, touchedProductIds: [] };
  }
  if (opts?.reason === 'out_of_stock') {
    order.stockReleased = true;
    return { changed: false, groupsChanged: false, settingsChanged: false, touchedProductIds: [] };
  }

  let groupsChanged = false;
  let settingsChanged = false;
  const touchedProductIds: string[] = [];

  for (const [productId, rawQty] of Object.entries(reserved)) {
    const qty = Math.max(0, Math.floor(Number(rawQty) || 0));
    if (qty <= 0) continue;
    const res = restoreUnitsForProduct(shared, productId, qty, findProduct);
    if (res.groupsChanged) {
      groupsChanged = true;
      touchedProductIds.push(productId);
    }
    if (res.settingsChanged) settingsChanged = true;
  }

  order.stockReleased = true;
  return {
    changed: groupsChanged || settingsChanged,
    groupsChanged,
    settingsChanged,
    touchedProductIds
  };
}

/**
 * Handles customer editing a pending order (cancelling it or lowering/removing item quantities).
 * Restores any freed units back into live stock and updates order.stockReserved.
 */
export function adjustStockForCustomerEdit(
  shared: any,
  curOrder: any,
  updatedOrder: any,
  cancelNow: boolean,
  findProduct: (productId: string) => any | null
): StockMutationResult {
  if (cancelNow) {
    const res = releaseStockForOrder(shared, updatedOrder, findProduct);
    return res;
  }
  const prevReserved = curOrder?.stockReserved;
  if (!prevReserved || typeof prevReserved !== 'object' || curOrder?.stockReleased || curOrder?.stockFinalized) {
    return { changed: false, groupsChanged: false, settingsChanged: false, touchedProductIds: [] };
  }

  const nextTotals = aggregateActiveItemQuantities(updatedOrder?.items);
  const nextReserved: Record<string, number> = {};
  let groupsChanged = false;
  let settingsChanged = false;
  const touchedProductIds: string[] = [];

  for (const [productId, rawPrev] of Object.entries(prevReserved)) {
    const prevQty = Math.max(0, Math.floor(Number(rawPrev) || 0));
    const nextQty = Math.min(prevQty, nextTotals.get(productId) || 0);
    const freed = prevQty - nextQty;
    if (nextQty > 0) nextReserved[productId] = nextQty;
    if (freed > 0) {
      const res = restoreUnitsForProduct(shared, productId, freed, findProduct);
      if (res.groupsChanged) {
        groupsChanged = true;
        touchedProductIds.push(productId);
      }
      if (res.settingsChanged) settingsChanged = true;
    }
  }

  updatedOrder.stockReserved = Object.keys(nextReserved).length > 0 ? nextReserved : undefined;
  return {
    changed: groupsChanged || settingsChanged,
    groupsChanged,
    settingsChanged,
    touchedProductIds
  };
}

/**
 * Locks an order's stock reservation once delivered so later returns never auto-restock
 * without manual owner inspection & restock.
 */
export function finalizeStockForDeliveredOrder(order: any): void {
  if (order && order.stockReserved && !order.stockFinalized) {
    order.stockFinalized = true;
  }
}

/**
 * Applies a manual owner/staff restock for a product, optionally setting a fresh limited count
 * (1..999) or clearing limited stock back to unlimited (restockQty = null/undefined).
 */
export function applyManualRestock(
  shared: any,
  productId: string,
  restockQty: number | null | undefined,
  findProduct: (productId: string) => any | null
): { groupsChanged: boolean; settingsChanged: boolean; appliedQty: number | null } {
  const product = findProduct(productId);
  const cleanQty = restockQty === null || restockQty === undefined ? null : cleanPositiveInt(restockQty);
  let groupsChanged = false;
  let settingsChanged = false;

  if (product) {
    if (product.isOutOfStock) {
      product.isOutOfStock = false;
      groupsChanged = true;
    }
    if (product.autoOutOfStock) {
      delete product.autoOutOfStock;
      groupsChanged = true;
    }

    if (cleanQty !== null) {
      if (product.stockQty !== cleanQty || !product.saleStockManaged) {
        product.stockQty = cleanQty;
        product.saleStockManaged = true;
        groupsChanged = true;
      }
    } else {
      if (product.stockQty !== undefined) {
        delete product.stockQty;
        groupsChanged = true;
      }
      if (product.saleStockManaged) {
        delete product.saleStockManaged;
        groupsChanged = true;
      }
    }
  }

  const sale = shared?.settings?.categorySale;
  if (sale && typeof sale === 'object') {
    if (cleanQty !== null) {
      if (!sale.lowStockMap || typeof sale.lowStockMap !== 'object') sale.lowStockMap = {};
      if (sale.lowStockMap[productId] !== cleanQty) {
        sale.lowStockMap[productId] = cleanQty;
        settingsChanged = true;
      }
    } else if (sale.lowStockMap && Object.prototype.hasOwnProperty.call(sale.lowStockMap, productId)) {
      delete sale.lowStockMap[productId];
      cleanupEmptyLowStockMap(shared);
      settingsChanged = true;
    }
  }

  return { groupsChanged, settingsChanged, appliedQty: cleanQty };
}
