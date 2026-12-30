// Which orders the server deletes by itself, and when. Only FINISHED orders go:
//   cancelled and "Not accepted" (declined) orders: 24 hours after they finished, for the customer and the manager alike.
//   completed (delivered) orders: the manager / owner stop seeing them after 24 hours, the customer keeps them for 7 days, then they are deleted.
// Never touched: new, pending, accepted / on the way, and "Stock pending" (declined for a product that is out of stock and not restocked yet).
export const ORDER_EXPIRE_MS = 24 * 60 * 60 * 1000;
export const ORDER_COMPLETED_CUSTOMER_MS = 7 * 24 * 60 * 60 * 1000;

/** The time an order's 24 hours start from, or null when the order must be kept. */
export function expiryClock(o: any): string | null {
  if (!o) return null;
  if (o.status === 'completed') return o.deliveredAt || o.createdAt || null;
  if (o.status === 'cancelled') return o.cancelledAt || o.createdAt || null;
  if (o.status === 'rejected') {
    if (o.stockHold && !o.stockHold.restockedAt) return null; // Stock pending: waits for the restock
    return o.stockHold?.restockedAt || o.rejectedAt || o.updatedAt || o.createdAt || null;
  }
  if (o.status === 'returned') return o.returnedAt || o.updatedAt || o.createdAt || null;
  return null;
}

/** Time to delete the order for good (what the customer sees ends here): completed 7 days, the others 24 hours. */
export function isExpired(o: any, now = Date.now()): boolean {
  const raw = expiryClock(o);
  if (!raw) return false;
  const ts = new Date(raw).getTime();
  if (isNaN(ts)) return false;
  return now - ts >= (o.status === 'completed' ? ORDER_COMPLETED_CUSTOMER_MS : ORDER_EXPIRE_MS);
}

/** Manager / owner: a delivered order leaves their list after 24 hours (the customer still has it; the sale is already saved in the sales record). */
export function isHiddenFromStaff(o: any, now = Date.now()): boolean {
  if (isExpired(o, now)) return true;
  if (o?.status !== 'completed') return false;
  const raw = expiryClock(o);
  const ts = raw ? new Date(raw).getTime() : NaN;
  return !isNaN(ts) && now - ts >= ORDER_EXPIRE_MS;
}
