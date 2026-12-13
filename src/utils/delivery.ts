// Delivery fee rules (pure: used by the server, the screens, the chatbot and the tests, so they can never disagree).
//
// - The owner sets ONE flat fee per order in Owner Hub (settings.deliveryFee, whole rupees, 0 = free delivery).
//   A shop that never set it uses DEFAULT_DELIVERY_FEE: the Rs. 100 the chatbot has always quoted.
// - The fee is copied onto each order when the order is created (order.deliveryCharge). Changing the setting later never changes
//   an order that already exists, and an order made before this feature has no fee (0).
// - order.totalPrice stays the PRODUCTS total only, so sales reports, repricing and the old data checks keep their meaning.
//   What the customer pays / the rider collects is orderToPay(order) = products + delivery.

export const DEFAULT_DELIVERY_FEE = 100;
export const MAX_DELIVERY_FEE = 10000;

/** A fee typed by the owner: a whole number from 0 to MAX_DELIVERY_FEE, else null (not accepted). */
export const cleanDeliveryFee = (v: unknown): number | null => {
  if (typeof v === 'string') { const t = v.trim(); if (!/^\d{1,5}$/.test(t)) return null; v = Number(t); }
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > MAX_DELIVERY_FEE) return null;
  return v;
};

/** The shop's current delivery fee (the setting, or the default when it was never set / is damaged). */
export const deliveryFeeOf = (settings: { deliveryFee?: unknown } | null | undefined): number => {
  const raw = settings?.deliveryFee;
  if (raw === undefined || raw === null || raw === '') return DEFAULT_DELIVERY_FEE;
  const c = cleanDeliveryFee(raw);
  return c === null ? DEFAULT_DELIVERY_FEE : c;
};

/** The fee saved on one order (0 for orders made before the fee existed, free-delivery promo, or damaged value). */
export const orderDeliveryCharge = (o: { deliveryCharge?: unknown; promoFreeDelivery?: unknown } | null | undefined): number => {
  if (o?.promoFreeDelivery === true) return 0;
  const n = Number(o?.deliveryCharge);
  return Number.isFinite(n) && n > 0 && n <= MAX_DELIVERY_FEE ? Math.round(n) : 0;
};

/** What the customer pays for the order: products + delivery. */
export const orderToPay = (o: { totalPrice?: unknown; deliveryCharge?: unknown; promoFreeDelivery?: unknown } | null | undefined): number =>
  Math.max(0, Number(o?.totalPrice) || 0) + orderDeliveryCharge(o);

/** One short sentence for the customer, e.g. in the chatbot and at checkout. */
export const deliveryFeeText = (fee: number): string => (fee > 0 ? `Delivery charge: Rs. ${fee} per order` : 'Free delivery');
