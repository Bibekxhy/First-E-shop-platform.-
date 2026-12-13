// Order price rules (pure, so they can be tested without the server).
// - A pending order follows the shop's current price, but only DOWN (a sale started after the customer ordered).
// - The first acceptance locks the prices (acceptedAt). A locked order is never repriced again.
export type PriceLookup = (productId: any, comboPartId?: any) => number | null;

export const repriceOrderLower = (order: any, lookup: PriceLookup): boolean => {
  let changed = false;
  const items = (order.items || []).map((it: any) => {
    if (it?.outOfStock) return it;
    const now = lookup(it?.productId, it?.comboPartId);
    if (now === null || !(now < Number(it.price))) return it;
    changed = true;
    return { ...it, price: now };
  });
  if (!changed) return false;
  order.items = items;
  const subtotal = items.reduce((sum: number, it: any) => (it?.outOfStock ? sum : sum + (Number(it.price) || 0) * (Number(it.quantity) || 0)), 0);
  if (order.subtotalPrice !== undefined || Number(order.promoDiscount) > 0) {
    order.subtotalPrice = subtotal;
  }
  const disc = Math.min(subtotal, Math.max(0, Number(order.promoDiscount) || 0));
  order.totalPrice = Math.max(0, subtotal - disc);
  return true;
};

export const ACCEPTING = ['accepted', 'out_for_delivery', 'completed'];

/** May staff move an order from its current state to `next`? */
export const staffMoveAllowed = (prev: { status: string; acceptedAt?: string }, next: string): boolean => {
  if (next === prev.status) return true;
  if (next === 'pending' && prev.acceptedAt) return false;
  // the customer's own cancellation and a finished return are final; a delivered order is only ever "returned", never un-delivered
  if (prev.status === 'cancelled' || prev.status === 'returned') return false;
  if (prev.status === 'completed' && next !== 'returned') return false;
  if (next === 'rejected' && prev.status !== 'pending') return false;
  if (next === 'returned' && prev.status !== 'completed') return false;
  return true;
};

const FLOW = ['pending', 'accepted', 'out_for_delivery', 'completed'];
/**
 * Many managers work at once, and a phone can be a few seconds behind. A manager can only move an order FORWARD
 * (pending > accepted > out for delivery > completed); a stale tap must never undo what another manager already did.
 * Cancelled, rejected and returned orders are final for managers. Same status again is harmless.
 */
export const serviceMoveAllowed = (prev: { status: string }, next: string): boolean => {
  if (next === prev.status) return true;
  if (['cancelled', 'rejected', 'returned'].includes(prev.status)) return false;
  const a = FLOW.indexOf(prev.status), b = FLOW.indexOf(next);
  if (a === -1 || b === -1) return next === 'rejected' ? prev.status === 'pending' : next === 'returned' ? prev.status === 'completed' : false;
  return b > a;
};

/** Merge a staff status change into an order; locks the price on the first acceptance. */
export const applyStaffStatus = (prev: any, merged: any, lookup: PriceLookup, nowIso: string): any => {
  if (!prev.acceptedAt && prev.status === 'pending' && ACCEPTING.includes(merged.status)) {
    repriceOrderLower(merged, lookup);
    merged.acceptedAt = nowIso;
  }
  // the time of each step of the journey, stamped once by the shop (never by a phone)
  if (merged.status === 'out_for_delivery' && prev.status !== 'out_for_delivery' && !merged.dispatchedAt) merged.dispatchedAt = nowIso;
  if (merged.status === 'completed' && prev.status !== 'completed' && !merged.completedAt) merged.completedAt = nowIso;
  if (merged.status === 'rejected' && prev.status !== 'rejected') merged.rejectedAt = nowIso;
  if (merged.status === 'returned' && prev.status !== 'returned') merged.returnedAt = nowIso;
  return merged;
};

/** What staff are told when a status tap is refused (their phone was behind, or the order is final). */
export const staffRefusalMessage = (prev: { status: string }): string => {
  const names: Record<string, string> = { pending: 'waiting', accepted: 'accepted', out_for_delivery: 'out for delivery', completed: 'delivered', cancelled: 'cancelled by the customer', rejected: 'rejected', returned: 'returned' };
  return `This order is already ${names[prev.status] || prev.status}, so that change was not made. The list has been refreshed.`;
};
