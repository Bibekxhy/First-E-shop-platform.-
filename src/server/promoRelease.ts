// Gives a promo code its use back when the order that used it will never be delivered
// (cancelled, rejected, or declined because a product ran out of stock). Safe to call twice for one order.
import { customerAccountKeysFor, normalizePromoCode } from '../utils/promos.ts';

const accountKeysForOrder = (shared: any, customerNumber: string, fallbackPhone?: string): string[] => {
  const num = String(customerNumber || '').trim();
  const acct = num && Array.isArray(shared.customers)
    ? shared.customers.find((c: any) => c && String(c.customerNumber || '').trim() === num)
    : null;
  return customerAccountKeysFor(num, acct || (fallbackPhone ? { phone: fallbackPhone } : null));
};

export function releasePromoUsage(shared: any, order: any): void {
  if (!order || !order.promoCode || order.promoUsageReleased) return;
  const code = normalizePromoCode(order.promoCode);
  const promo = (Array.isArray(shared.promos) ? shared.promos : []).find((p: any) => normalizePromoCode(p?.code) === code);
  if (promo) {
    promo.usedCount = Math.max(0, (Number(promo.usedCount) || 0) - 1);
    if (Array.isArray(promo.redemptions)) {
      promo.redemptions = promo.redemptions.filter(
        (rec: any) =>
          rec &&
          String(rec.orderId || '') !== String(order.id || '') &&
          !(
            !rec.orderId &&
            order.customerNumber &&
            String(rec.customerNumber || '') === String(order.customerNumber)
          )
      );
    }
    if (order.customerNumber && Array.isArray(promo.usedByCustomers)) {
      const stillInRedemptions =
        Array.isArray(promo.redemptions) &&
        promo.redemptions.some((r: any) => String(r?.customerNumber || '') === String(order.customerNumber));
      if (!stillInRedemptions) {
        const idxCust = promo.usedByCustomers.indexOf(String(order.customerNumber));
        if (idxCust !== -1) promo.usedByCustomers.splice(idxCust, 1);
      }
    }
    if (Array.isArray(promo.usedByAccounts)) {
      const keys = new Set(accountKeysForOrder(shared, String(order.customerNumber || ''), String(order.phone || '')));
      const activeKeys = new Set<string>();
      if (Array.isArray(promo.redemptions)) {
        for (const rec of promo.redemptions) {
          for (const ak of Array.isArray(rec?.accountKeys) ? rec.accountKeys : []) activeKeys.add(String(ak));
        }
      }
      promo.usedByAccounts = promo.usedByAccounts.filter((k: string) => !keys.has(k) || activeKeys.has(k));
    }
    promo.updatedAt = new Date().toISOString();
    shared.pv = (Number(shared.pv) || 0) + 1;
  }
  order.promoUsageReleased = true;
}
