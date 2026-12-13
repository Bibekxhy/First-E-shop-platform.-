// Out of stock / restock rules, as plain functions over the order and catalog lists (so they can be tested without the server).

export const STOCK_OPEN = ['pending', 'accepted', 'out_for_delivery'];

export interface HeldProduct {
  id: string;
  name: string;
  code: string;
}

export interface StockDeclineResult {
  order: any;
  products: HeldProduct[];
  cascaded: boolean;
  partial: boolean;
  remainingActiveCount: number;
}

/** Orders declined for stock OR active orders holding an un-restocked out-of-stock item for this product. */
export const waitingFor = (orders: any[], productId: string): any[] =>
  (orders || []).filter((o) => {
    if (!o || o.status === 'cancelled') return false;
    if (o.status === 'rejected' && o.rejectReason === 'out_of_stock' && o.stockHold) {
      if (o.stockHold.restockedAt) return false;
      return (o.stockHold.products || []).some((p: any) => p?.id === productId);
    }
    return (o.items || []).some((it: any) => String(it?.productId) === String(productId) && Boolean(it?.outOfStock) && !it?.restockedAt);
  });

/** Product ids that still have a customer waiting for them. */
export const waitingProductIds = (orders: any[]): Set<string> => {
  const out = new Set<string>();
  for (const o of orders || []) {
    if (!o || o.status === 'cancelled') continue;
    if (o.status === 'rejected' && o.rejectReason === 'out_of_stock' && o.stockHold) {
      if (!o.stockHold.restockedAt) {
        for (const p of o.stockHold.products || []) if (p?.id) out.add(String(p.id));
      }
      continue;
    }
    for (const it of o.items || []) {
      if (it?.productId && it.outOfStock && !it.restockedAt) out.add(String(it.productId));
    }
  }
  return out;
};

/**
 * The manager marks product(s) out of stock on ONE order.
 * - If other active items remain on that order, only the unavailable line item(s) are marked `outOfStock: true`,
 *   `totalPrice` is recalculated from remaining active items, and the order stays active (`pending` / `accepted` / `out_for_delivery`).
 * - If no active items remain (single-item order or all items OOS), the order moves to `Stock pending` (`rejected` / `out_of_stock`).
 * The same rule cascades to every OTHER still-`pending` order that contains an active line for those product(s).
 * Orders already accepted / on the way / completed are left alone on cascade.
 */
export function declineForStock(
  orders: any[],
  orderId: string,
  productIds: string[],
  describe: (id: string, line: any) => { name: string; code: string },
  by: string,
  nowIso: string
): StockDeclineResult[] {
  const out: StockDeclineResult[] = [];
  const ids = new Set(productIds.map((x) => String(x)));
  const apply = (order: any, mine: string[], cascaded: boolean) => {
    const mineSet = new Set(mine);
    const items = Array.isArray(order.items) ? order.items : [];
    const nextItems = items.map((it: any) =>
      mineSet.has(String(it?.productId)) && !it?.outOfStock
        ? { ...it, outOfStock: true, outOfStockAt: nowIso }
        : it
    );
    const products: HeldProduct[] = mine.map((id) => {
      const line = nextItems.find((x: any) => String(x?.productId) === id) || {};
      const d = describe(id, line);
      return { id, name: d.name, code: d.code };
    });
    const activeItems = nextItems.filter((it: any) => !it?.outOfStock);
    const activeTotal = activeItems.reduce(
      (sum: number, it: any) => sum + (Number(it?.price) || 0) * (Number(it?.quantity) || 0),
      0
    );
    const noteWhat = products.map((p) => p.code || p.name).join(', ');
    const stamp = nowIso.slice(0, 16).replace('T', ' ');

    if (activeItems.length > 0) {
      const activeTokens = new Set(activeItems.map((it: any) => String(it?.token || '').toUpperCase()).filter(Boolean));
      const nextToken = order.orderToken && activeTokens.size > 0 && !activeTokens.has(String(order.orderToken).toUpperCase())
        ? (activeItems[0]?.token || order.orderToken)
        : order.orderToken;
      // same rule as everywhere else: payable = remaining items minus the promo (never more than the items), subtotal follows the items
      const promoOff = Math.min(activeTotal, Math.max(0, Number(order.promoDiscount) || 0));
      Object.assign(order, {
        items: nextItems,
        totalPrice: Math.max(0, activeTotal - promoOff),
        ...(order.subtotalPrice !== undefined || promoOff > 0 ? { subtotalPrice: activeTotal } : {}),
        ...(promoOff !== (Number(order.promoDiscount) || 0) ? { promoDiscount: promoOff } : {}),
        ...(nextToken ? { orderToken: nextToken } : {}),
        updatedAt: nowIso,
        serviceNotes: [
          ...(Array.isArray(order.serviceNotes) ? order.serviceNotes : []),
          `Out of stock item (${noteWhat}) by ${by} on ${stamp}; ${activeItems.length} item(s) remain active${cascaded ? ' (updated together with another order)' : ''}`
        ]
      });
      out.push({ order, products, cascaded, partial: true, remainingActiveCount: activeItems.length });
      return;
    }

    // No active items remain: combine any un-restocked OOS items already on this order with the newly OOS ones for Stock pending tracking
    const heldIds: string[] = [];
    for (const it of nextItems) {
      const pid = String(it?.productId || '');
      if (pid && it?.outOfStock && !it?.restockedAt && !heldIds.includes(pid)) heldIds.push(pid);
    }
    for (const id of mine) if (!heldIds.includes(id)) heldIds.push(id);
    const heldProducts: HeldProduct[] = heldIds.map((id) => {
      const existing = products.find((p) => p.id === id);
      if (existing) return existing;
      const line = nextItems.find((x: any) => String(x?.productId) === id) || {};
      const d = describe(id, line);
      return { id, name: d.name, code: d.code };
    });

    Object.assign(order, {
      items: nextItems,
      totalPrice: 0,
      status: 'rejected',
      rejectedAt: nowIso,
      rejectReason: 'out_of_stock',
      updatedAt: nowIso,
      stockHold: { products: heldProducts, by, at: nowIso, ...(cascaded ? { withOrder: orderId } : {}) },
      serviceNotes: [
        ...(Array.isArray(order.serviceNotes) ? order.serviceNotes : []),
        `Out of stock (${noteWhat}) by ${by} on ${stamp}${cascaded ? ' (declined together with the same product on another order)' : ''}`
      ]
    });
    out.push({ order, products, cascaded, partial: false, remainingActiveCount: 0 });
  };

  const first = (orders || []).find((o) => o?.id === orderId);
  if (!first) return out;
  const firstMine = [...new Set(
    (first.items || [])
      .filter((it: any) => !it?.outOfStock && ids.has(String(it?.productId)))
      .map((it: any) => String(it?.productId))
  )] as string[];
  if (!firstMine.length) return out;
  apply(first, firstMine, false);

  for (const o of orders) {
    if (!o || o.id === orderId || o.status !== 'pending') continue;
    const mine = [...new Set(
      (o.items || [])
        .filter((it: any) => !it?.outOfStock && ids.has(String(it?.productId)))
        .map((it: any) => String(it?.productId))
    )] as string[];
    if (mine.length) apply(o, mine, true);
  }
  return out;
}

/**
 * Safety net for a catalog save: a product some customer is still waiting for stays flagged "out of stock" until it is restocked
 * through Restock (which tells those customers). Without this a catalog saved from a screen that loaded before the manager pressed
 * "Out of stock" would silently clear the flag. Changes `incoming` in place; returns the ids that were kept flagged.
 */
export function keepWaitingFlags(current: any[] | null, incoming: any[], orders: any[]): string[] {
  const waiting = waitingProductIds(orders);
  if (!waiting.size) return [];
  const wasOut = new Set<string>();
  for (const g of current || []) for (const it of g?.items || []) if (it?.isOutOfStock && waiting.has(it.id)) wasOut.add(it.id);
  const kept: string[] = [];
  for (const g of incoming || []) for (const it of g?.items || []) if (it && wasOut.has(it.id) && !it.isOutOfStock) { it.isOutOfStock = true; kept.push(it.id); }
  return kept;
}
