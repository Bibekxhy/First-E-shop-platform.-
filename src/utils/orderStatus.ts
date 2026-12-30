import type { OrderStatus } from '../types/store';

/**
 * ONE place that says how every order status is written on screen.
 * An order that is NOT waiting for a decision must never be shown as "Pending":
 * the old status badges ended with "everything else = Pending", so a status they forgot
 * (like "accepted") silently looked like a new order.
 */
export type StatusTone = 'wait' | 'good' | 'info' | 'bad' | 'neutral';

export const ORDER_STATUS_INFO: Record<OrderStatus, { label: string; short: string; tone: StatusTone }> = {
  pending: { label: 'Pending', short: 'Pending', tone: 'wait' },
  accepted: { label: 'Accepted', short: 'Accepted', tone: 'good' },
  out_for_delivery: { label: 'Out for delivery', short: 'On the way', tone: 'info' },
  completed: { label: 'Completed', short: 'Done', tone: 'good' },
  cancelled: { label: 'Cancelled', short: 'Cancelled', tone: 'bad' },
  rejected: { label: 'Not accepted', short: 'Not accepted', tone: 'bad' },
  returned: { label: 'Returned', short: 'Returned', tone: 'neutral' }
};

export const isKnownOrderStatus = (s: unknown): s is OrderStatus =>
  typeof s === 'string' && Object.prototype.hasOwnProperty.call(ORDER_STATUS_INFO, s);

/** Only orders actively awaiting fulfillment (placed, accepted/packing, or on the way). Closed, rejected, cancelled, and returned orders are never open. */
export const OPEN_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'pending',
  'accepted',
  'out_for_delivery'
]);

export const isOpenOrderStatus = (s: unknown): boolean =>
  typeof s === 'string' && OPEN_ORDER_STATUSES.has(s as OrderStatus);

/** Label for any status. A missing status is a brand new order (Pending); an unrecognised one shows its own name, never "Pending". */
export const orderStatusInfo = (s: unknown): { label: string; short: string; tone: StatusTone } => {
  if (isKnownOrderStatus(s)) return ORDER_STATUS_INFO[s];
  if (s === undefined || s === null || s === '') return ORDER_STATUS_INFO.pending;
  const text = String(s).replace(/_/g, ' ').slice(0, 30);
  return { label: text, short: text, tone: 'neutral' };
};

/** Tailwind classes for the small status pill, by tone. */
export const TONE_PILL: Record<StatusTone, string> = {
  wait: 'bg-amber-100 text-amber-800',
  good: 'bg-[#d7f7eb] text-emerald-700',
  info: 'bg-[#e8f4f8] text-sky-800',
  bad: 'bg-[#fdeeed] text-rose-700',
  neutral: 'bg-slate-100 text-slate-700'
};
