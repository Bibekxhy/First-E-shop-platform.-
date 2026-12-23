import type { CustomerOrder, DirectChatMessage, DirectChatThread } from '../types/store';

export const calendarDayKey = (iso: string): string => {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const formatChatDayHeading = (iso: string, nowMs = Date.now()): string => {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const todayKey = calendarDayKey(new Date(nowMs).toISOString());
  const yestKey = calendarDayKey(new Date(nowMs - 86_400_000).toISOString());
  const key = calendarDayKey(iso);
  if (key === todayKey) return 'Today';
  if (key === yestKey) return 'Yesterday';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

export const formatChatTimestamp = (iso: string, nowMs = Date.now()): string => {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const key = calendarDayKey(iso);
  const todayKey = calendarDayKey(new Date(nowMs).toISOString());
  if (!key || key === todayKey) return time;
  const yestKey = calendarDayKey(new Date(nowMs - 86_400_000).toISOString());
  if (key === yestKey) return `Yesterday, ${time}`;
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
};

export const formatChatFullTimestamp = (iso: string): string => {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
};

export const isMessageReadByRecipient = (
  thread: DirectChatThread | null | undefined,
  msg: DirectChatMessage
): boolean => {
  if (!msg) return false;
  if (msg.readAt) return true;
  if (!thread) return false;

  const msgMs = new Date(msg.createdAt).getTime();
  if (msg.senderRole === 'customer') {
    if (thread.staffLastReadAt) {
      const readMs = new Date(thread.staffLastReadAt).getTime();
      return Number.isFinite(readMs) && Number.isFinite(msgMs) ? msgMs <= readMs : false;
    }
    return (Number(thread.unreadForManager) || 0) === 0;
  }

  if (thread.customerLastReadAt) {
    const readMs = new Date(thread.customerLastReadAt).getTime();
    return Number.isFinite(readMs) && Number.isFinite(msgMs) ? msgMs <= readMs : false;
  }
  return (Number(thread.unreadForCustomer) || 0) === 0;
};

export const getMessageReadAt = (
  thread: DirectChatThread | null | undefined,
  msg: DirectChatMessage
): string | undefined => {
  if (msg.readAt) return msg.readAt;
  if (!isMessageReadByRecipient(thread, msg)) return undefined;
  if (!thread) return undefined;
  return msg.senderRole === 'customer' ? thread.staffLastReadAt : thread.customerLastReadAt;
};

const MESSAGE_GROUP_WINDOW_MS = 2 * 60_000;

export const isSameMessageGroup = (
  prev: DirectChatMessage | undefined,
  curr: DirectChatMessage | undefined
): boolean => {
  if (!prev || !curr) return false;
  if (prev.senderRole !== curr.senderRole) return false;
  if (calendarDayKey(prev.createdAt) !== calendarDayKey(curr.createdAt)) return false;
  if ((prev.orderNumber || null) !== (curr.orderNumber || null)) return false;
  const prevMs = new Date(prev.createdAt).getTime();
  const currMs = new Date(curr.createdAt).getTime();
  if (!Number.isFinite(prevMs) || !Number.isFinite(currMs)) return false;
  return currMs - prevMs >= 0 && currMs - prevMs <= MESSAGE_GROUP_WINDOW_MS;
};

export const getMessageGroupPosition = (
  messages: readonly DirectChatMessage[],
  idx: number
): { isFirst: boolean; isLast: boolean } => {
  const prev = idx > 0 ? messages[idx - 1] : undefined;
  const curr = messages[idx];
  const next = idx < messages.length - 1 ? messages[idx + 1] : undefined;
  return {
    isFirst: !isSameMessageGroup(prev, curr),
    isLast: !isSameMessageGroup(curr, next)
  };
};

export const threadNeedsStaffReply = (thread: DirectChatThread | null | undefined): boolean => {
  if (!thread || !Array.isArray(thread.messages) || thread.messages.length === 0) return false;
  const last = thread.messages[thread.messages.length - 1];
  return last?.senderRole === 'customer';
};

export const formatWaitingDuration = (iso: string | undefined, nowMs = Date.now()): string => {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.max(0, Math.floor((nowMs - ts) / 60_000));
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
};

export type OrderStatusTone = 'pending' | 'active' | 'done' | 'muted';

export const formatOrderStatusMeta = (
  order: Pick<CustomerOrder, 'status' | 'packingAt'>
): { label: string; tone: OrderStatusTone } => {
  switch (order.status) {
    case 'pending':
      return { label: 'Pending', tone: 'pending' };
    case 'accepted':
      return order.packingAt
        ? { label: 'Packing', tone: 'active' }
        : { label: 'Accepted', tone: 'active' };
    case 'out_for_delivery':
      return { label: 'Out for delivery', tone: 'active' };
    case 'completed':
      return { label: 'Delivered', tone: 'done' };
    case 'returned':
      return { label: 'Returned', tone: 'muted' };
    case 'rejected':
      return { label: 'Declined', tone: 'muted' };
    case 'cancelled':
      return { label: 'Cancelled', tone: 'muted' };
    default:
      return { label: String(order.status || 'Order'), tone: 'muted' };
  }
};

export const sortCustomerOrdersForChat = (orders: readonly CustomerOrder[]): CustomerOrder[] => {
  const rank = (status: CustomerOrder['status']): number => {
    if (status === 'out_for_delivery') return 0;
    if (status === 'accepted') return 1;
    if (status === 'pending') return 2;
    if (status === 'completed') return 3;
    return 4;
  };
  return [...orders].sort((a, b) => {
    const rDiff = rank(a.status) - rank(b.status);
    if (rDiff !== 0) return rDiff;
    const aMs = new Date(a.createdAt || 0).getTime() || 0;
    const bMs = new Date(b.createdAt || 0).getTime() || 0;
    return bMs - aMs;
  });
};

export const orderPayableTotal = (order: Pick<CustomerOrder, 'totalPrice' | 'deliveryCharge'>): number => {
  const prod = Math.max(0, Math.round(Number(order.totalPrice) || 0));
  const del = Math.max(0, Math.round(Number(order.deliveryCharge) || 0));
  return prod + del;
};

export const buildCustomerWhatsAppHref = (rawPhone?: string, prefill?: string): string => {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.length < 7) return '';
  const normalized = digits.length === 10 && /^(97|98)/.test(digits) ? `977${digits}` : digits;
  const query = prefill?.trim() ? `?text=${encodeURIComponent(prefill.trim())}` : '';
  return `https://wa.me/${normalized}${query}`;
};
