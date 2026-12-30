import crypto from 'node:crypto';
import type { DirectChatChannel, DirectChatMessage, DirectChatThread } from '../types/store';

export const DIRECT_CHAT_TTL_MS = 24 * 60 * 60 * 1000; // Auto-delete 24h after conversation stops
export const DIRECT_CHAT_MAX_TEXT = 2000;

export const CHAT_ELIGIBLE_STATUSES = new Set(['accepted', 'out_for_delivery', 'completed']);

export const normalizeDirectChatChannel = (raw: unknown): DirectChatChannel =>
  raw === 'owner' ? 'owner' : 'manager';

export const cleanDirectChatText = (raw: unknown): string =>
  String(raw ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, DIRECT_CHAT_MAX_TEXT);

/** Clamp persisted unread counters to actual unread messages so empty or read threads can never show phantom mail badges. */
export const reconcileThreadUnread = (t: DirectChatThread): DirectChatThread => {
  const msgs = Array.isArray(t.messages) ? t.messages : [];
  if (msgs.length === 0) {
    if (t.unreadForCustomer === 0 && t.unreadForManager === 0) return t;
    return { ...t, unreadForCustomer: 0, unreadForManager: 0 };
  }
  let actualUnreadForMgr = 0;
  let actualUnreadForCust = 0;
  for (const m of msgs) {
    if (!m || m.readAt) continue;
    if (m.senderRole === 'customer') actualUnreadForMgr++;
    else if (m.senderRole === 'manager' || m.senderRole === 'owner') actualUnreadForCust++;
  }
  const safeMgr = Math.min(Math.max(0, Number(t.unreadForManager) || 0), actualUnreadForMgr);
  const safeCust = Math.min(Math.max(0, Number(t.unreadForCustomer) || 0), actualUnreadForCust);
  if (safeMgr === t.unreadForManager && safeCust === t.unreadForCustomer) return t;
  return { ...t, unreadForManager: safeMgr, unreadForCustomer: safeCust };
};

export const pruneExpiredDirectChats = (
  threads: DirectChatThread[] | undefined | null,
  nowMs = Date.now()
): { threads: DirectChatThread[]; removed: number } => {
  const list = Array.isArray(threads) ? threads : [];
  const kept: DirectChatThread[] = [];
  let removed = 0;
  for (const t of list) {
    if (!t || !t.customerNumber) {
      removed++;
      continue;
    }
    const exp = new Date(t.expiresAt).getTime();
    if (!Number.isFinite(exp) || exp <= nowMs) {
      removed++;
      continue;
    }
    kept.push(reconcileThreadUnread({ ...t, channel: normalizeDirectChatChannel(t.channel) }));
  }
  kept.sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime());
  return { threads: kept, removed };
};

export const findThreadForCustomer = (
  threads: DirectChatThread[] | undefined | null,
  customerNumber: string,
  nowMs = Date.now(),
  channel?: DirectChatChannel
): DirectChatThread | null => {
  const { threads: active } = pruneExpiredDirectChats(threads, nowMs);
  if (channel) {
    return (
      active.find(
        (t) => t.customerNumber === customerNumber && normalizeDirectChatChannel(t.channel) === channel
      ) || null
    );
  }
  return active.find((t) => t.customerNumber === customerNumber) || null;
};

export const findCustomerThreads = (
  threads: DirectChatThread[] | undefined | null,
  customerNumber: string,
  nowMs = Date.now()
): DirectChatThread[] => {
  if (!customerNumber) return [];
  const { threads: active } = pruneExpiredDirectChats(threads, nowMs);
  return active.filter((t) => t.customerNumber === customerNumber);
};

export const filterThreadsByChannel = (
  threads: DirectChatThread[] | undefined | null,
  channel: DirectChatChannel,
  nowMs = Date.now()
): DirectChatThread[] => {
  const target = normalizeDirectChatChannel(channel);
  const { threads: active } = pruneExpiredDirectChats(threads, nowMs);
  return active.filter((t) => normalizeDirectChatChannel(t.channel) === target);
};

export const customerHasAcceptedOrder = (
  orders: any[] | undefined | null,
  customerNumber: string
): boolean => {
  if (!customerNumber) return false;
  return (orders || []).some(
    (o) => o && o.customerNumber === customerNumber && CHAT_ELIGIBLE_STATUSES.has(String(o.status || ''))
  );
};

export const customerOrderNumbers = (
  orders: any[] | undefined | null,
  customerNumber: string
): number[] => {
  const nums: number[] = [];
  for (const o of orders || []) {
    if (!o || o.customerNumber !== customerNumber) continue;
    if (!CHAT_ELIGIBLE_STATUSES.has(String(o.status || ''))) continue;
    const n = Number(o.orderNumber);
    if (Number.isFinite(n) && n > 0 && !nums.includes(n)) nums.push(n);
  }
  return nums.sort((a, b) => b - a).slice(0, 20);
};

export const customerCanDirectChat = (
  _orders: any[] | undefined | null,
  _threads: DirectChatThread[] | undefined | null,
  customerNumber: string,
  _nowMs = Date.now()
): boolean => Boolean(String(customerNumber || '').trim());

export interface AppendChatInput {
  channel?: DirectChatChannel;
  customerNumber: string;
  customerName: string;
  customerPhone: string;
  district: string;
  orderNumbers?: number[];
  senderRole: 'customer' | 'manager' | 'owner';
  senderLabel: string;
  text: string;
  orderNumber?: number;
  nowMs?: number;
}

export const appendDirectChatMessage = (
  threads: DirectChatThread[] | undefined | null,
  input: AppendChatInput
): { threads: DirectChatThread[]; thread: DirectChatThread; message: DirectChatMessage } | null => {
  const clean = cleanDirectChatText(input.text);
  if (!clean || !input.customerNumber) return null;

  const channel: DirectChatChannel = normalizeDirectChatChannel(
    input.channel ?? (input.senderRole === 'owner' ? 'owner' : 'manager')
  );
  const nowMs = input.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + DIRECT_CHAT_TTL_MS).toISOString();
  const { threads: active } = pruneExpiredDirectChats(threads, nowMs);

  const defaultLabel =
    input.senderRole === 'owner'
      ? 'Store Owner'
      : input.senderRole === 'manager'
      ? 'Store Manager'
      : 'Customer';

  const msg: DirectChatMessage = {
    id: `dcm-${nowMs}-${crypto.randomBytes(3).toString('hex')}`,
    senderRole: input.senderRole,
    senderLabel: String(input.senderLabel || defaultLabel).slice(0, 80),
    text: clean,
    ...(Number.isFinite(Number(input.orderNumber)) && Number(input.orderNumber) > 0
      ? { orderNumber: Number(input.orderNumber) }
      : {}),
    createdAt: nowIso
  };

  const existingIdx = active.findIndex(
    (t) => t.customerNumber === input.customerNumber && normalizeDirectChatChannel(t.channel) === channel
  );
  const existing = existingIdx !== -1 ? active[existingIdx] : null;

  const mergedNums = new Set<number>([
    ...(existing?.orderNumbers || []),
    ...(Array.isArray(input.orderNumbers) ? input.orderNumbers : []),
    ...(msg.orderNumber ? [msg.orderNumber] : [])
  ]);

  const isFromStaff = input.senderRole === 'manager' || input.senderRole === 'owner';

  const priorMessages = (existing?.messages || []).map((m) => {
    if (m.readAt) return m;
    if (isFromStaff && m.senderRole === 'customer') {
      return { ...m, readAt: nowIso };
    }
    if (!isFromStaff && (m.senderRole === 'manager' || m.senderRole === 'owner')) {
      return { ...m, readAt: nowIso };
    }
    return m;
  });

  const DIRECT_CHAT_MAX_MESSAGES_PER_THREAD = 200;
  const nextMessages = [...priorMessages, msg];
  const boundedMessages =
    nextMessages.length > DIRECT_CHAT_MAX_MESSAGES_PER_THREAD
      ? nextMessages.slice(-DIRECT_CHAT_MAX_MESSAGES_PER_THREAD)
      : nextMessages;

  const updated: DirectChatThread = {
    channel,
    customerNumber: input.customerNumber,
    customerName: input.customerName || existing?.customerName || input.customerNumber,
    customerPhone: input.customerPhone || existing?.customerPhone || '',
    district: input.district || existing?.district || '',
    orderNumbers: [...mergedNums].filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => b - a).slice(0, 20),
    lastMessageAt: nowIso,
    expiresAt,
    lastSender: input.senderRole,
    unreadForCustomer: isFromStaff ? (existing?.unreadForCustomer || 0) + 1 : 0,
    unreadForManager: input.senderRole === 'customer' ? (existing?.unreadForManager || 0) + 1 : 0,
    customerLastReadAt: !isFromStaff ? nowIso : existing?.customerLastReadAt,
    staffLastReadAt: isFromStaff ? nowIso : existing?.staffLastReadAt,
    messages: boundedMessages
  };

  const nextThreads =
    existingIdx !== -1
      ? active.map((t, i) => (i === existingIdx ? updated : t))
      : [updated, ...active];
  nextThreads.sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime());

  return { threads: nextThreads, thread: updated, message: msg };
};

export const markDirectChatRead = (
  threads: DirectChatThread[] | undefined | null,
  customerNumber: string,
  readerRole: 'customer' | 'manager' | 'owner',
  nowMsOrChannel: number | DirectChatChannel = Date.now(),
  maybeNowMs?: number
): { threads: DirectChatThread[]; changed: boolean; thread: DirectChatThread | null } => {
  const channel: DirectChatChannel =
    typeof nowMsOrChannel === 'string'
      ? normalizeDirectChatChannel(nowMsOrChannel)
      : readerRole === 'owner'
      ? 'owner'
      : 'manager';
  const nowMs = typeof nowMsOrChannel === 'number' ? nowMsOrChannel : (maybeNowMs ?? Date.now());
  const nowIso = new Date(nowMs).toISOString();

  const { threads: active, removed } = pruneExpiredDirectChats(threads, nowMs);
  let changed = removed > 0;
  let found: DirectChatThread | null = null;
  const isStaffReader = readerRole === 'manager' || readerRole === 'owner';

  const next = active.map((t) => {
    if (t.customerNumber !== customerNumber || normalizeDirectChatChannel(t.channel) !== channel) {
      return t;
    }
    const nextUnreadCust = readerRole === 'customer' ? 0 : t.unreadForCustomer;
    const nextUnreadMgr = isStaffReader ? 0 : t.unreadForManager;

    let messagesChanged = false;
    let latestCounterpartyMs = 0;
    const nextMessages = (t.messages || []).map((m) => {
      const fromCounterparty = isStaffReader
        ? m.senderRole === 'customer'
        : m.senderRole === 'manager' || m.senderRole === 'owner';
      if (!fromCounterparty) return m;
      const ms = new Date(m.createdAt).getTime();
      if (Number.isFinite(ms) && ms > latestCounterpartyMs) latestCounterpartyMs = ms;
      if (!m.readAt) {
        messagesChanged = true;
        return { ...m, readAt: nowIso };
      }
      return m;
    });

    const prevWatermark = isStaffReader ? t.staffLastReadAt : t.customerLastReadAt;
    const prevWatermarkMs = prevWatermark ? new Date(prevWatermark).getTime() : 0;
    const needsWatermark =
      latestCounterpartyMs > 0 && (!Number.isFinite(prevWatermarkMs) || prevWatermarkMs < latestCounterpartyMs);

    if (
      nextUnreadCust !== t.unreadForCustomer ||
      nextUnreadMgr !== t.unreadForManager ||
      messagesChanged ||
      needsWatermark
    ) {
      changed = true;
      found = {
        ...t,
        unreadForCustomer: nextUnreadCust,
        unreadForManager: nextUnreadMgr,
        ...(readerRole === 'customer' ? { customerLastReadAt: nowIso } : {}),
        ...(isStaffReader ? { staffLastReadAt: nowIso } : {}),
        ...(messagesChanged ? { messages: nextMessages } : {})
      };
      return found;
    }
    found = t;
    return t;
  });
  return { threads: next, changed, thread: found };
};

export const managerTotalChatUnread = (
  threads: DirectChatThread[] | undefined | null,
  nowMsOrChannel: number | DirectChatChannel = Date.now(),
  maybeNowMs?: number
): number => {
  const channelFilter = typeof nowMsOrChannel === 'string' ? normalizeDirectChatChannel(nowMsOrChannel) : null;
  const nowMs = typeof nowMsOrChannel === 'number' ? nowMsOrChannel : (maybeNowMs ?? Date.now());
  const { threads: active } = pruneExpiredDirectChats(threads, nowMs);
  return active
    .filter((t) => !channelFilter || normalizeDirectChatChannel(t.channel) === channelFilter)
    .reduce((sum, t) => sum + (Number(t.unreadForManager) || 0), 0);
};
