// Delivery fee rules (pure: used by the server, the screens, the chatbot and the tests, so they can never disagree).
//
// - The owner sets ONE flat fee per order in Owner Hub (settings.deliveryFee, whole rupees, 0 = free delivery).
//   A shop that never set it uses DEFAULT_DELIVERY_FEE: the Rs. 100 the chatbot has always quoted.
// - The fee is copied onto each order when the order is created (order.deliveryCharge). Changing the setting later never changes
//   an order that already exists, and an order made before this feature has no fee (0).
// - order.totalPrice stays the PRODUCTS total only, so sales reports, repricing and the old data checks keep their meaning.
//   What the customer pays / the rider collects is orderToPay(order) = products + delivery.

import { getProvinceForDistrict, NEPAL_DISTRICTS } from '../data/nepalLocations';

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

export interface DeliveryEstimate {
  district: string;
  province: string;
  minDays: number;
  maxDays: number;
  daysLabel: string;
  dateRangeLabel: string;
  zoneLabel: string;
  isExpress: boolean;
  startDate: Date;
  endDate: Date;
}

const VALLEY_EXPRESS_DISTRICTS = new Set([
  'kathmandu',
  'lalitpur',
  'bhaktapur'
]);

const MAJOR_HUB_DISTRICTS = new Set([
  'kavrepalanchok',
  'dhading',
  'nuwakot',
  'makwanpur',
  'chitwan',
  'sindhupalchok',
  'sindhuli',
  'kaski',
  'tanahun',
  'nawalpur (nawalparasi east)',
  'parasi (nawalparasi west)',
  'rupandehi',
  'dang',
  'banke',
  'morang',
  'sunsari',
  'jhapa',
  'parsa',
  'bara',
  'dhanusha',
  'kailali',
  'surkhet'
]);

const REMOTE_MOUNTAIN_DISTRICTS = new Set([
  'dolpa',
  'humla',
  'mugu',
  'jumla',
  'kalikot',
  'manang',
  'mustang',
  'solukhumbu',
  'taplejung',
  'sankhuwasabha',
  'bajura',
  'bajhang',
  'darchula',
  'rasuwa',
  'rukum east',
  'jajarkot'
]);

const CANONICAL_DISTRICT_BY_KEY = new Map<string, string>(
  NEPAL_DISTRICTS.map((d) => [d.district.toLowerCase(), d.district])
);

/** Adds delivery business days in Nepal (skips Saturday, Nepal's weekly off day). */
function addNepalDeliveryDays(base: Date, days: number): Date {
  const result = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  let remaining = Math.max(0, Math.round(days));
  while (remaining > 0) {
    result.setDate(result.getDate() + 1);
    if (result.getDay() !== 6) {
      remaining -= 1;
    }
  }
  return result;
}

function formatShortDate(d: Date): string {
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatDeliveryRange(start: Date, end: Date): string {
  const sameYear = start.getFullYear() === end.getFullYear();
  const sameMonth = sameYear && start.getMonth() === end.getMonth();
  if (sameMonth && start.getDate() === end.getDate()) {
    return formatShortDate(start);
  }
  if (sameMonth) {
    const month = start.toLocaleDateString('en-US', { month: 'short' });
    return `${month} ${start.getDate()} – ${end.getDate()}`;
  }
  return `${formatShortDate(start)} – ${formatShortDate(end)}`;
}

/**
 * Calculates an estimated delivery date range for any of Nepal's 77 districts
 * dispatching from Kathmandu (skipping Saturday courier off-days).
 */
export function estimateDeliveryForDistrict(
  rawDistrict: string | null | undefined,
  now: Date = new Date()
): DeliveryEstimate | null {
  const trimmed = (rawDistrict || '').trim();
  if (!trimmed) return null;

  const key = trimmed.toLowerCase();
  const district = CANONICAL_DISTRICT_BY_KEY.get(key) || trimmed;
  const province = getProvinceForDistrict(district);

  let minDays = 3;
  let maxDays = 5;
  let zoneLabel = 'Nationwide Courier';
  let isExpress = false;

  if (VALLEY_EXPRESS_DISTRICTS.has(key)) {
    minDays = 1;
    maxDays = 2;
    zoneLabel = 'Kathmandu Valley Express';
    isExpress = true;
  } else if (MAJOR_HUB_DISTRICTS.has(key)) {
    minDays = 2;
    maxDays = 4;
    zoneLabel = 'Major City Courier';
  } else if (REMOTE_MOUNTAIN_DISTRICTS.has(key)) {
    minDays = 5;
    maxDays = 8;
    zoneLabel = 'Mountain & Remote Courier';
  }

  const startDate = addNepalDeliveryDays(now, minDays);
  const endDate = addNepalDeliveryDays(now, maxDays);

  return {
    district,
    province,
    minDays,
    maxDays,
    daysLabel: `${minDays}–${maxDays} days`,
    dateRangeLabel: formatDeliveryRange(startDate, endDate),
    zoneLabel,
    isExpress,
    startDate,
    endDate
  };
}

