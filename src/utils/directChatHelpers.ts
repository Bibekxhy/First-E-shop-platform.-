import type { DirectChatMessage, DirectChatThread } from '../types/store';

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
