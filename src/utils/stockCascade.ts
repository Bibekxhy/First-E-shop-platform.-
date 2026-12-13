// Which OTHER orders are declined too when a product is marked "out of stock" on one order.
// The manager screen shows this list before the manager confirms; the server (src/server/stockHold.ts, declineForStock)
// applies the same rule. scripts/test_stock_cascade.ts proves the two agree.
export interface StockCascadeItem {
  productId?: string | number;
  outOfStock?: boolean;
}

export interface StockCascadeOrder {
  id?: string;
  status?: string;
  items?: StockCascadeItem[];
}

export const ordersAlsoDeclined = <T extends StockCascadeOrder>(
  orders: T[] | undefined | null,
  orderId: string,
  productId: string
): T[] =>
  (orders || []).filter(
    (o) =>
      o &&
      o.id !== orderId &&
      o.status === 'pending' &&
      (o.items || []).some((l) => String(l?.productId) === String(productId) && !l?.outOfStock)
  );
