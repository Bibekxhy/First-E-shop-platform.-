import { CustomerAvatar, StaffAvatar } from './ProfilePhoto';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Send,
  MessageSquare,
  MessageCircle,
  ArrowLeft,
  Phone,
  MapPin,
  Search,
  ShieldCheck,
  Crown,
  Loader2,
  Check,
  CheckCheck,
  Copy,
  Package,
  Zap,
  ChevronDown,
  ChevronUp
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { CustomerOrder, DirectChatChannel, DirectChatMessage, DirectChatThread } from '../types/store';
import {
  buildCustomerWhatsAppHref,
  calendarDayKey,
  formatChatDayHeading,
  formatChatFullTimestamp,
  formatChatTimestamp,
  formatOrderStatusMeta,
  formatWaitingDuration,
  getMessageGroupPosition,
  getMessageReadAt,
  isMessageReadByRecipient,
  orderPayableTotal,
  sortCustomerOrdersForChat,
  threadNeedsStaffReply,
  type OrderStatusTone
} from '../utils/directChatHelpers';
import { useSheetSwipeGesture } from '../hooks/useSheetSwipeGesture';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { SheetGrabHandle, SheetFullScreenButton } from './SheetGrabHandle';
import { copyText } from '../utils/clipboard';

const telHref = (raw?: string): string => {
  const cleaned = String(raw || '').replace(/[^+\d]/g, '');
  return cleaned ? `tel:${cleaned}` : '';
};

const CUSTOMER_STARTERS_OWNER = [
  'Custom size or bulk order inquiry',
  'Product availability question',
  'Feedback on my order'
];

const CUSTOMER_STARTERS_MANAGER = [
  'When will my order be delivered?',
  'Update my delivery landmark',
  'Check my current order status'
];

const STAFF_QUICK_REPLIES = [
  'Order accepted! We are packing it now.',
  'Rider is on the way to your location.',
  'Please share your nearby landmark for faster delivery.',
  'Thank you for shopping with us!'
];

const OWNER_QUICK_REPLIES = [
  'Thanks for reaching out! Let me check this for you right away.',
  'Yes, we can arrange custom sizing or bulk pricing — share the items and sizes.',
  'We appreciate your feedback and have noted it for our team.',
  'Thank you for supporting our store!'
];

const statusToneTextClass = (tone: OrderStatusTone): string => {
  switch (tone) {
    case 'pending':
      return 'text-amber-700 dark:text-amber-400';
    case 'active':
      return 'text-[#1d6eed] dark:text-blue-400';
    case 'done':
      return 'text-emerald-700 dark:text-emerald-400';
    default:
      return 'text-slate-500 dark:text-slate-400';
  }
};

const bubbleRadiusClass = (mine: boolean, isFirst: boolean, isLast: boolean): string => {
  if (mine) {
    if (isFirst && isLast) return 'rounded-2xl rounded-br-sm';
    if (isFirst) return 'rounded-2xl rounded-br-md';
    if (isLast) return 'rounded-2xl rounded-tr-md rounded-br-sm';
    return 'rounded-2xl rounded-r-md';
  }
  if (isFirst && isLast) return 'rounded-2xl rounded-bl-sm';
  if (isFirst) return 'rounded-2xl rounded-bl-md';
  if (isLast) return 'rounded-2xl rounded-tl-md rounded-bl-sm';
  return 'rounded-2xl rounded-l-md';
};

const useAutoResizeTextarea = (ref: React.RefObject<HTMLTextAreaElement | null>, value: string) => {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(112, Math.max(40, el.scrollHeight))}px`;
  }, [ref, value]);
};

const ReadReceiptIndicator: React.FC<{
  thread: DirectChatThread | null | undefined;
  message: DirectChatMessage;
}> = ({ thread, message }) => {
  const isRead = isMessageReadByRecipient(thread, message);
  const readAt = getMessageReadAt(thread, message);
  const readTitle = readAt ? `Read at ${formatChatFullTimestamp(readAt)}` : isRead ? 'Read' : 'Sent';

  return (
    <span
      data-testid="chat-read-receipt"
      data-receipt-status={isRead ? 'read' : 'sent'}
      title={readTitle}
      aria-label={readTitle}
      className={`inline-flex items-center ${
        isRead
          ? 'text-sky-600 dark:text-sky-400'
          : 'text-slate-400 dark:text-slate-500'
      }`}
    >
      {isRead ? (
        <CheckCheck size={13} strokeWidth={2.3} aria-hidden="true" />
      ) : (
        <Check size={12} strokeWidth={2.3} aria-hidden="true" />
      )}
    </span>
  );
};

const formatOrderAddressLine = (order: CustomerOrder): string => {
  const parts = [
    order.place?.trim(),
    order.municipality?.trim(),
    order.wardNo ? `Ward ${order.wardNo}` : '',
    order.district?.trim()
  ].filter(Boolean);
  return parts.join(', ');
};

/**
 * Customer Hub direct messenger:
 * Clean dual-channel messenger separating Owner and Manager conversations.
 */
export const CustomerDirectChatModal: React.FC = () => {
  const {
    settings,
    currentCustomer,
    isCustomerAuthenticated,
    activePortal,
    currentScreen,
    customerOrders,
    customerChatThreadsByChannel,
    customerChatChannel,
    setCustomerChatChannel,
    isCustomerChatOpen,
    customerChatOrderRef,
    closeCustomerChat,
    sendDirectChatMessage,
    markDirectChatRead
  } = useStore();

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [selectedOrderRef, setSelectedOrderRef] = useState<number | null>(null);
  const [orderPickerOpen, setOrderPickerOpen] = useState(false);
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [showJumpBtn, setShowJumpBtn] = useState(false);
  const [pendingScrollNew, setPendingScrollNew] = useState(0);
  const [unreadDividerMsgId, setUnreadDividerMsgId] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const nearBottomRef = useRef(true);
  const lastCustomerScrollContextRef = useRef<string>('');
  const lastSeenCountRef = useRef<number>(0);

  const sheetSwipe = useSheetSwipeGesture({
    onClose: closeCustomerChat,
    isOpen: isCustomerChatOpen
  });
  useDialogA11y({
    isOpen: isCustomerChatOpen,
    containerRef: sheetSwipe.sheetRef,
    onClose: closeCustomerChat
  });

  useAutoResizeTextarea(composerRef, draft);

  const activeThread = customerChatThreadsByChannel[customerChatChannel];
  const ownerThread = customerChatThreadsByChannel.owner;
  const managerThread = customerChatThreadsByChannel.manager;

  const sortedCustomerOrders = useMemo(
    () => sortCustomerOrdersForChat(customerOrders || []).slice(0, 8),
    [customerOrders]
  );

  const attachedOrder = useMemo(
    () =>
      selectedOrderRef
        ? sortedCustomerOrders.find((o) => Number(o.orderNumber) === Number(selectedOrderRef)) || null
        : null,
    [sortedCustomerOrders, selectedOrderRef]
  );

  // Sync external order ref when chat opens from an order card
  useEffect(() => {
    if (isCustomerChatOpen) {
      setSelectedOrderRef(customerChatOrderRef || null);
      setOrderPickerOpen(false);
      setPromptsOpen(false);
      setErr('');
    }
  }, [isCustomerChatOpen, customerChatOrderRef]);

  // Gentle 30-second refresh for relative timestamps (no 1-second timer)
  useEffect(() => {
    if (!isCustomerChatOpen) return;
    setNowMs(Date.now());
    const t = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, [isCustomerChatOpen]);

  // Latch first unread message ID before marking read
  useEffect(() => {
    if (!isCustomerChatOpen) {
      setUnreadDividerMsgId(null);
      return;
    }
    const unreadCount = Number(activeThread?.unreadForCustomer) || 0;
    if (unreadCount > 0 && activeThread?.messages?.length) {
      const idx = Math.max(0, activeThread.messages.length - unreadCount);
      setUnreadDividerMsgId((prev) => prev || activeThread.messages[idx]?.id || null);
      void markDirectChatRead(undefined, customerChatChannel);
    }
  }, [isCustomerChatOpen, customerChatChannel, activeThread?.unreadForCustomer, activeThread?.messages.length, markDirectChatRead]);

  // Smart auto-scroll & jump-to-latest tracking
  useEffect(() => {
    if (!isCustomerChatOpen || !scrollRef.current) {
      if (!isCustomerChatOpen) {
        lastCustomerScrollContextRef.current = '';
        nearBottomRef.current = true;
        setShowJumpBtn(false);
        setPendingScrollNew(0);
      }
      return;
    }
    const ctxKey = `${customerChatChannel}`;
    const switchedThread = lastCustomerScrollContextRef.current !== ctxKey;
    lastCustomerScrollContextRef.current = ctxKey;
    const msgCount = activeThread?.messages?.length || 0;
    const lastMsg = activeThread?.messages?.[msgCount - 1];
    const lastMine = lastMsg?.senderRole === 'customer';
    if (switchedThread || nearBottomRef.current || lastMine) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      nearBottomRef.current = true;
      setShowJumpBtn(false);
      setPendingScrollNew(0);
    } else if (msgCount > lastSeenCountRef.current) {
      setPendingScrollNew((n) => n + (msgCount - lastSeenCountRef.current));
    }
    lastSeenCountRef.current = msgCount;
  }, [isCustomerChatOpen, customerChatChannel, activeThread?.messages.length]);

  const jumpToBottom = useCallback(() => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    nearBottomRef.current = true;
    setShowJumpBtn(false);
    setPendingScrollNew(0);
  }, []);

  if (
    !isCustomerChatOpen ||
    !currentCustomer ||
    !isCustomerAuthenticated ||
    currentScreen !== 'store' ||
    activePortal !== 'customer'
  ) {
    return null;
  }

  const shopLabel = (settings?.shopName || 'Store').trim();
  const messages = activeThread?.messages || [];
  const isOwnerSelected = customerChatChannel === 'owner';
  const starterPrompts = isOwnerSelected ? CUSTOMER_STARTERS_OWNER : CUSTOMER_STARTERS_MANAGER;

  const handleSelectProfile = (channel: DirectChatChannel) => {
    if (channel === customerChatChannel) return;
    setCustomerChatChannel(channel);
    setUnreadDividerMsgId(null);
    setPromptsOpen(false);
    setOrderPickerOpen(false);
    setErr('');
    const targetThread = customerChatThreadsByChannel[channel];
    if (targetThread && targetThread.unreadForCustomer > 0) {
      void markDirectChatRead(undefined, channel);
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!draft.trim() || sending) return;
    setSending(true);
    setErr('');
    setPromptsOpen(false);
    setOrderPickerOpen(false);
    const res = await sendDirectChatMessage(
      draft,
      undefined,
      selectedOrderRef || undefined,
      customerChatChannel
    );
    setSending(false);
    if (!res.ok) {
      setErr(res.error || 'Could not send message.');
      return;
    }
    setDraft('');
    setUnreadDividerMsgId(null);
  };

  const applyStarter = (prompt: string) => {
    setDraft(prompt);
    setPromptsOpen(false);
    requestAnimationFrame(() => composerRef.current?.focus());
  };

  return (
    <div
      onClick={closeCustomerChat}
      className={`fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4 animate-in fade-in duration-150 cursor-pointer ${sheetSwipe.backdropFullScreenClass}`}
    >
      <div
        ref={sheetSwipe.sheetRef}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={isOwnerSelected ? 'Message Store Owner' : 'Message Authorized Manager'}
        data-testid="customer-direct-chat-modal"
        data-fullscreen={sheetSwipe.isFullScreen ? 'true' : undefined}
        style={sheetSwipe.sheetStyle}
        className={`relative w-full max-w-md h-[86vh] max-h-[690px] bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200/80 dark:border-slate-800 flex flex-col overflow-hidden cursor-default focus:outline-none ${sheetSwipe.dialogFullScreenClass}`}
      >
        <SheetGrabHandle
          isFullScreen={sheetSwipe.isFullScreen}
          onToggleFullScreen={sheetSwipe.toggleFullScreen}
          gestureHint={sheetSwipe.gestureHint}
        />

        {/* Clean Airy Header */}
        <div
          data-sheet-drag-zone="true"
          className="flex items-center justify-between gap-2.5 px-4 pt-1 pb-2.5 bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-slate-800 shrink-0"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                isOwnerSelected
                  ? 'bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                  : 'bg-[#1d6eed]/12 text-[#1d6eed] dark:bg-blue-500/20 dark:text-blue-300'
              }`}
            >
              {isOwnerSelected ? <Crown size={18} /> : <ShieldCheck size={18} />}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold tracking-tight text-slate-900 dark:text-white truncate">
                {isOwnerSelected ? 'Store Owner' : 'Authorized Manager'}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {shopLabel} · {isOwnerSelected ? 'Direct to Owner' : 'Order & delivery desk'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <CustomerAvatar size={28} className="mr-0.5" />
            <SheetFullScreenButton
              isFullScreen={sheetSwipe.isFullScreen}
              onToggle={sheetSwipe.toggleFullScreen}
            />
            <button
              type="button"
              onClick={closeCustomerChat}
              className="w-9 h-9 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer transition-colors"
              aria-label="Close message box"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Compact Segmented Owner / Manager Switcher */}
        <div className="px-3.5 py-2 bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-slate-800 shrink-0">
          <div
            role="tablist"
            aria-label="Choose recipient profile"
            data-testid="customer-chat-profiles"
            className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80"
          >
            <button
              type="button"
              role="tab"
              aria-selected={isOwnerSelected}
              data-testid="customer-chat-profile-owner"
              onClick={() => handleSelectProfile('owner')}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                isOwnerSelected
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Crown
                size={14}
                className={isOwnerSelected ? 'text-amber-600 dark:text-amber-400 shrink-0' : 'shrink-0'}
              />
              <span>Owner</span>
              {(ownerThread?.unreadForCustomer || 0) > 0 && (
                <span
                  data-testid="customer-chat-unread-owner"
                  className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] leading-none font-mono font-bold flex items-center justify-center tabular-nums"
                >
                  {ownerThread!.unreadForCustomer > 99 ? '99+' : ownerThread!.unreadForCustomer}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={!isOwnerSelected}
              data-testid="customer-chat-profile-manager"
              onClick={() => handleSelectProfile('manager')}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                !isOwnerSelected
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <ShieldCheck
                size={14}
                className={!isOwnerSelected ? 'text-[#1d6eed] dark:text-blue-400 shrink-0' : 'shrink-0'}
              />
              <span>Manager</span>
              {(managerThread?.unreadForCustomer || 0) > 0 && (
                <span
                  data-testid="customer-chat-unread-manager"
                  className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] leading-none font-mono font-bold flex items-center justify-center tabular-nums"
                >
                  {managerThread!.unreadForCustomer > 99 ? '99+' : managerThread!.unreadForCustomer}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Message List Canvas */}
        <div className="relative flex-1 min-h-0 flex flex-col">
          <div
            ref={scrollRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
              const near = dist < 80;
              nearBottomRef.current = near;
              setShowJumpBtn(dist > 140);
              if (near) setPendingScrollNew(0);
            }}
            className="flex-1 overflow-y-auto px-4 py-4 bg-slate-50/75 dark:bg-slate-950/60"
          >
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4 space-y-3 text-slate-500 dark:text-slate-400">
                <div
                  className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
                    isOwnerSelected
                      ? 'bg-amber-500/12 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                      : 'bg-[#1d6eed]/12 text-[#1d6eed] dark:bg-blue-500/20 dark:text-blue-300'
                  }`}
                >
                  {isOwnerSelected ? <Crown size={22} /> : <MessageSquare size={22} />}
                </div>
                <div className="space-y-1 max-w-xs">
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    {isOwnerSelected ? 'Message Store Owner' : 'Message Authorized Manager'}
                  </p>
                  <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    {isOwnerSelected
                      ? 'Reach the shop owner directly for custom sizing, bulk orders, or store feedback.'
                      : 'Reach the order desk for delivery timing, landmarks, or live order updates.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {starterPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => applyStarter(prompt)}
                      className="px-3 py-2 rounded-xl text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer active:scale-[0.98]"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div>
                {messages.map((m, idx) => {
                  const mine = m.senderRole === 'customer';
                  const dayKey = calendarDayKey(m.createdAt);
                  const prevDayKey = idx > 0 ? calendarDayKey(messages[idx - 1].createdAt) : '';
                  const showDayDivider = Boolean(dayKey && dayKey !== prevDayKey);
                  const showUnreadDivider = Boolean(unreadDividerMsgId && m.id === unreadDividerMsgId && !mine);
                  const { isFirst, isLast } = getMessageGroupPosition(messages, idx);

                  return (
                    <React.Fragment key={m.id}>
                      {showDayDivider && (
                        <div className="flex items-center gap-3 py-3" role="separator">
                          <span className="flex-1 h-px bg-slate-200/80 dark:bg-slate-800" />
                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {formatChatDayHeading(m.createdAt, nowMs)}
                          </span>
                          <span className="flex-1 h-px bg-slate-200/80 dark:bg-slate-800" />
                        </div>
                      )}
                      {showUnreadDivider && (
                        <div className="flex items-center gap-2.5 py-2" role="separator">
                          <span className="flex-1 h-px bg-rose-300/70 dark:bg-rose-800/70" />
                          <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                            New messages
                          </span>
                          <span className="flex-1 h-px bg-rose-300/70 dark:bg-rose-800/70" />
                        </div>
                      )}
                      <div
                        className={`flex flex-col ${mine ? 'items-end' : 'items-start'} ${
                          idx === 0 || showDayDivider || showUnreadDivider ? '' : isFirst ? 'mt-3' : 'mt-1'
                        }`}
                      >
                        <div
                          className={`max-w-[82%] px-3.5 py-2 text-[13px] leading-relaxed ${bubbleRadiusClass(
                            mine,
                            isFirst,
                            isLast
                          )} ${
                            mine
                              ? isOwnerSelected
                                ? 'bg-amber-600 text-white'
                                : 'bg-[#1d6eed] text-white'
                              : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700/80'
                          }`}
                        >
                          {m.orderNumber && isFirst && (
                            <div
                              className={`text-[11px] font-mono font-semibold mb-1 ${
                                mine ? 'text-white/85' : 'text-[#1d6eed] dark:text-blue-400'
                              }`}
                            >
                              Order #{m.orderNumber}
                            </div>
                          )}
                          <p className="whitespace-pre-wrap break-words">{m.text}</p>
                        </div>

                        {isLast && (
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500 mt-1 px-1 tabular-nums">
                            {!mine && <span>{m.senderLabel}</span>}
                            {!mine && <span aria-hidden="true">·</span>}
                            <time
                              dateTime={m.createdAt}
                              title={formatChatFullTimestamp(m.createdAt)}
                              data-testid="chat-msg-timestamp"
                              className="font-mono"
                            >
                              {formatChatTimestamp(m.createdAt, nowMs)}
                            </time>
                            {mine && <ReadReceiptIndicator thread={activeThread} message={m} />}
                          </div>
                        )}
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>
            )}
          </div>

          {/* Floating Jump-to-Latest Button */}
          {showJumpBtn && (
            <button
              type="button"
              onClick={jumpToBottom}
              aria-label="Jump to latest messages"
              className="absolute right-3.5 bottom-3 h-9 px-3 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-md text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-1.5 text-xs font-semibold cursor-pointer active:scale-95 transition-transform"
            >
              {pendingScrollNew > 0 && (
                <span className="font-mono text-[11px] text-[#1d6eed] dark:text-blue-400 tabular-nums">
                  {pendingScrollNew} new
                </span>
              )}
              <ChevronDown size={16} />
            </button>
          )}
        </div>

        {/* Attached Order Strip */}
        {selectedOrderRef && (
          <div className="px-4 py-2 bg-slate-50 dark:bg-slate-800/70 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 text-xs shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Package size={14} className="text-[#1d6eed] dark:text-blue-400 shrink-0" />
              <span className="font-mono font-semibold text-slate-900 dark:text-white shrink-0">
                #{selectedOrderRef}
              </span>
              {attachedOrder && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                  · {formatOrderStatusMeta(attachedOrder).label} · Rs.{' '}
                  {orderPayableTotal(attachedOrder).toLocaleString('en-US')}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSelectedOrderRef(null)}
              aria-label="Remove attached order"
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* Collapsible 1-Tap Order Picker Tray */}
        {orderPickerOpen && (
          <div
            data-testid="customer-order-picker"
            className="px-3.5 py-2.5 bg-white dark:bg-slate-900 border-t border-slate-200/80 dark:border-slate-800 space-y-1.5 max-h-44 overflow-y-auto shrink-0"
          >
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span className="font-semibold text-slate-700 dark:text-slate-200">Attach an order</span>
              <button
                type="button"
                onClick={() => setOrderPickerOpen(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                Done
              </button>
            </div>
            {sortedCustomerOrders.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-1">No orders found on your account yet.</p>
            ) : (
              <div className="space-y-1">
                {sortedCustomerOrders.map((ord) => {
                  const meta = formatOrderStatusMeta(ord);
                  const active = Number(selectedOrderRef) === Number(ord.orderNumber);
                  return (
                    <button
                      key={ord.id}
                      type="button"
                      onClick={() => {
                        setSelectedOrderRef(active ? null : ord.orderNumber);
                        setOrderPickerOpen(false);
                        requestAnimationFrame(() => composerRef.current?.focus());
                      }}
                      className={`w-full px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-950/50 text-slate-900 dark:text-white border border-blue-200 dark:border-blue-800'
                          : 'bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 border border-transparent'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0 truncate">
                        <span className="font-mono font-bold">#{ord.orderNumber}</span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                        <span className={`font-semibold ${statusToneTextClass(meta.tone)}`}>{meta.label}</span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                        <span className="text-slate-500 dark:text-slate-400 truncate">
                          {ord.items.length} {ord.items.length === 1 ? 'item' : 'items'}
                        </span>
                      </span>
                      <span className="font-mono font-semibold text-slate-700 dark:text-slate-300 tabular-nums shrink-0">
                        Rs. {orderPayableTotal(ord).toLocaleString('en-US')}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Collapsible Quick Questions Tray */}
        {promptsOpen && (
          <div className="px-3.5 py-2.5 bg-white dark:bg-slate-900 border-t border-slate-200/80 dark:border-slate-800 flex flex-wrap gap-1.5 shrink-0">
            {starterPrompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => applyStarter(prompt)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
              >
                {prompt}
              </button>
            ))}
          </div>
        )}

        {/* Error Strip */}
        {err && (
          <div className="px-4 py-1.5 bg-rose-50 dark:bg-rose-950/50 border-t border-rose-200 dark:border-rose-900 text-xs font-medium text-rose-600 dark:text-rose-300 shrink-0">
            {err}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={handleSend}
          className="px-3 py-2.5 bg-white dark:bg-slate-900 border-t border-slate-200/80 dark:border-slate-800 flex items-end gap-1.5 shrink-0"
        >
          {sortedCustomerOrders.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setOrderPickerOpen((v) => !v);
                setPromptsOpen(false);
              }}
              aria-label="Attach order"
              aria-expanded={orderPickerOpen}
              title="Attach an order"
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                orderPickerOpen || selectedOrderRef
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-[#1d6eed] dark:text-blue-400'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Package size={18} />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setPromptsOpen((v) => !v);
              setOrderPickerOpen(false);
            }}
            aria-label="Quick questions"
            aria-expanded={promptsOpen}
            title="Quick questions"
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
              promptsOpen
                ? 'bg-slate-200/80 dark:bg-slate-800 text-slate-900 dark:text-white'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Zap size={17} />
          </button>

          <textarea
            ref={composerRef}
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={isOwnerSelected ? 'Message owner...' : 'Message manager...'}
            maxLength={2000}
            data-testid="customer-chat-input"
            className="flex-1 resize-none min-h-[40px] max-h-28 px-3.5 py-2.5 rounded-xl bg-slate-100/80 dark:bg-slate-800/90 border border-transparent focus:border-slate-300 dark:focus:border-slate-600 focus:bg-white dark:focus:bg-slate-900 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none transition-colors"
          />

          <button
            type="submit"
            disabled={!draft.trim() || sending}
            data-testid="customer-chat-send"
            aria-label="Send message"
            className={`h-10 px-3.5 rounded-xl disabled:opacity-35 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all shrink-0 whitespace-nowrap ${
              isOwnerSelected
                ? 'bg-amber-600 hover:bg-amber-700'
                : 'bg-[#1d6eed] hover:bg-blue-700'
            }`}
          >
            {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
            <span className="hidden xs:inline sm:inline">Send</span>
          </button>
        </form>
      </div>
    </div>
  );
};

type StaffInboxFilter = 'all' | 'needs_reply' | 'unread';

/**
 * Staff Message Box Modal (Owner Inbox or Manager Inbox):
 * Server-isolated by role:
 * - Owner sees ONLY messages customers addressed to the Owner profile.
 * - Manager sees ONLY messages customers addressed to the Manager profile.
 */
export const ManagerMessageBoxModal: React.FC = () => {
  const {
    isOwnerLoggedIn,
    isServiceLoggedIn,
    activePortal,
    currentScreen,
    orders,
    directChatThreads,
    isManagerChatOpen,
    setIsManagerChatOpen,
    sendDirectChatMessage,
    markDirectChatRead
  } = useStore();

  const [selectedCustNum, setSelectedCustNum] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [inboxFilter, setInboxFilter] = useState<StaffInboxFilter>('all');
  const unreadOnly = inboxFilter === 'unread';
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');
  const [quickRepliesOpen, setQuickRepliesOpen] = useState(false);
  const [orderPanelOpen, setOrderPanelOpen] = useState(false);
  const [inspectedOrderIdx, setInspectedOrderIdx] = useState(0);
  const [showJumpBtn, setShowJumpBtn] = useState(false);
  const [pendingScrollNew, setPendingScrollNew] = useState(0);
  const [unreadDividerMsgId, setUnreadDividerMsgId] = useState<string | null>(null);

  const sheetSwipe = useSheetSwipeGesture({
    onClose: () => setIsManagerChatOpen(false),
    isOpen: isManagerChatOpen
  });
  useDialogA11y({
    isOpen: isManagerChatOpen,
    containerRef: sheetSwipe.sheetRef,
    onClose: () => setIsManagerChatOpen(false)
  });

  const [nowMs, setNowMs] = useState(() => Date.now());
  const scrollRef = useRef<HTMLDivElement>(null);
  const replyInputRef = useRef<HTMLTextAreaElement>(null);
  const nearBottomRef = useRef(true);
  const lastStaffScrollContextRef = useRef<string>('');
  const lastSeenCountRef = useRef<number>(0);

  useAutoResizeTextarea(replyInputRef, draft);

  const isOwnerBox = currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn;
  const isServiceBox = currentScreen === 'store' && activePortal === 'service' && isServiceLoggedIn;

  // Gentle 30-second refresh for waiting durations & day headings
  useEffect(() => {
    if (!isManagerChatOpen) return;
    setNowMs(Date.now());
    const t = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, [isManagerChatOpen]);

  const totalUnread = useMemo(
    () => directChatThreads.reduce((s, t) => s + (Number(t.unreadForManager) || 0), 0),
    [directChatThreads]
  );

  const needsReplyCount = useMemo(
    () => directChatThreads.filter((t) => threadNeedsStaffReply(t)).length,
    [directChatThreads]
  );

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return directChatThreads.filter((t) => {
      if (unreadOnly && (Number(t.unreadForManager) || 0) <= 0) return false;
      if (inboxFilter === 'needs_reply' && !threadNeedsStaffReply(t)) return false;
      if (!q) return true;
      return [t.customerName, t.customerNumber, t.customerPhone, t.district, ...t.orderNumbers.map((n) => `#${n}`)]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [directChatThreads, search, unreadOnly, inboxFilter]);

  const activeThread: DirectChatThread | null = useMemo(
    () => (selectedCustNum ? directChatThreads.find((t) => t.customerNumber === selectedCustNum) || null : null),
    [directChatThreads, selectedCustNum]
  );

  // Live customer orders for active thread
  const activeCustomerOrders = useMemo(() => {
    if (!activeThread) return [];
    const custOrders = (orders || []).filter(
      (o) => String(o.customerNumber || '').trim() === String(activeThread.customerNumber || '').trim()
    );
    return sortCustomerOrdersForChat(custOrders).slice(0, 6);
  }, [orders, activeThread]);

  const inspectedOrder = activeCustomerOrders[inspectedOrderIdx] || activeCustomerOrders[0] || null;

  // Reset per-thread transient UI when switching customer
  useEffect(() => {
    setOrderPanelOpen(false);
    setInspectedOrderIdx(0);
    setQuickRepliesOpen(false);
    setUnreadDividerMsgId(null);
    setCopiedPhone(false);
  }, [selectedCustNum]);

  // Auto-select first thread on desktop when opening, or clear if gone
  useEffect(() => {
    if (!isManagerChatOpen) return;
    if (selectedCustNum && !directChatThreads.some((t) => t.customerNumber === selectedCustNum)) {
      setSelectedCustNum(null);
    } else if (!selectedCustNum && directChatThreads.length > 0 && typeof window !== 'undefined' && window.innerWidth >= 768) {
      setSelectedCustNum(directChatThreads[0].customerNumber);
    }
  }, [isManagerChatOpen, directChatThreads, selectedCustNum]);

  // Latch unread divider & mark read
  useEffect(() => {
    if (!isManagerChatOpen || !activeThread) return;
    const unreadCount = Number(activeThread.unreadForManager) || 0;
    if (unreadCount > 0) {
      const idx = Math.max(0, activeThread.messages.length - unreadCount);
      setUnreadDividerMsgId((prev) => prev || activeThread.messages[idx]?.id || null);
      void markDirectChatRead(activeThread.customerNumber);
    }
  }, [isManagerChatOpen, activeThread?.customerNumber, activeThread?.unreadForManager, activeThread?.messages.length, markDirectChatRead]);

  // Smart auto-scroll & jump-to-latest
  useEffect(() => {
    if (!isManagerChatOpen || !activeThread || !scrollRef.current) {
      if (!isManagerChatOpen || !activeThread) {
        lastStaffScrollContextRef.current = '';
        nearBottomRef.current = true;
        setShowJumpBtn(false);
        setPendingScrollNew(0);
      }
      return;
    }
    const ctxKey = activeThread.customerNumber;
    const switchedThread = lastStaffScrollContextRef.current !== ctxKey;
    lastStaffScrollContextRef.current = ctxKey;
    const msgCount = activeThread.messages.length;
    const lastMsg = activeThread.messages[msgCount - 1];
    const lastMine = lastMsg?.senderRole === 'manager' || lastMsg?.senderRole === 'owner';
    if (switchedThread || nearBottomRef.current || lastMine) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      nearBottomRef.current = true;
      setShowJumpBtn(false);
      setPendingScrollNew(0);
    } else if (msgCount > lastSeenCountRef.current) {
      setPendingScrollNew((n) => n + (msgCount - lastSeenCountRef.current));
    }
    lastSeenCountRef.current = msgCount;
  }, [isManagerChatOpen, activeThread?.customerNumber, activeThread?.messages.length]);

  const jumpToBottom = useCallback(() => {
    if (!scrollRef.current) return;
    scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    nearBottomRef.current = true;
    setShowJumpBtn(false);
    setPendingScrollNew(0);
  }, []);

  if (!isManagerChatOpen || (!isOwnerBox && !isServiceBox)) return null;

  const quickReplies = isOwnerBox ? OWNER_QUICK_REPLIES : STAFF_QUICK_REPLIES;
  const activeWaHref = activeThread
    ? buildCustomerWhatsAppHref(
        activeThread.customerPhone,
        `Hello ${activeThread.customerName}, regarding your message to our store:`
      )
    : '';

  const handleReply = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeThread || !draft.trim() || sending) return;
    setSending(true);
    setErr('');
    setQuickRepliesOpen(false);
    const res = await sendDirectChatMessage(draft, activeThread.customerNumber);
    setSending(false);
    if (!res.ok) {
      setErr(res.error || 'Could not send reply.');
      return;
    }
    setDraft('');
    setUnreadDividerMsgId(null);
  };

  const insertQuickReply = (tpl: string) => {
    setDraft((cur) => (cur.trim() ? `${cur.trim()} ${tpl}` : tpl));
    setQuickRepliesOpen(false);
    requestAnimationFrame(() => replyInputRef.current?.focus());
  };

  return (
    <div
      onClick={() => setIsManagerChatOpen(false)}
      className={`fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-5 animate-in fade-in duration-150 cursor-pointer ${sheetSwipe.backdropFullScreenClass}`}
    >
      <div
        ref={sheetSwipe.sheetRef}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={isOwnerBox ? 'Owner Message Box' : 'Manager Message Box'}
        data-testid="manager-message-box-modal"
        data-fullscreen={sheetSwipe.isFullScreen ? 'true' : undefined}
        style={sheetSwipe.sheetStyle}
        className={`relative w-full max-w-4xl h-[88vh] max-h-[700px] bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200/80 dark:border-slate-800 flex flex-col overflow-hidden cursor-default focus:outline-none ${sheetSwipe.dialogFullScreenClass}`}
      >
        <SheetGrabHandle
          isFullScreen={sheetSwipe.isFullScreen}
          onToggleFullScreen={sheetSwipe.toggleFullScreen}
          gestureHint={sheetSwipe.gestureHint}
        />

        {/* Clean Airy Modal Header */}
        <div
          data-sheet-drag-zone="true"
          className="flex items-center justify-between gap-3 px-4 pt-1 pb-2.5 bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-slate-800 shrink-0"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                isOwnerBox
                  ? 'bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                  : 'bg-[#1d6eed]/12 text-[#1d6eed] dark:bg-blue-500/20 dark:text-blue-300'
              }`}
            >
              {isOwnerBox ? <Crown size={18} /> : <MessageSquare size={18} />}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold tracking-tight text-slate-900 dark:text-white truncate">
                {isOwnerBox ? 'Owner Message Box' : 'Manager Message Box'}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                {directChatThreads.length} {directChatThreads.length === 1 ? 'conversation' : 'conversations'}
                {needsReplyCount > 0 ? ` · ${needsReplyCount} waiting for reply` : ''}
                {totalUnread > 0 ? ` · ${totalUnread} unread` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <SheetFullScreenButton
              isFullScreen={sheetSwipe.isFullScreen}
              onToggle={sheetSwipe.toggleFullScreen}
            />
            <button
              type="button"
              onClick={() => setIsManagerChatOpen(false)}
              className="w-9 h-9 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer transition-colors"
              aria-label="Close Message Box"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Two-Pane Body */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left Pane: Customer Conversations List */}
          <div
            className={`${
              activeThread ? 'hidden md:flex' : 'flex'
            } w-full md:w-80 shrink-0 flex-col border-r border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40`}
          >
            {/* Search & 3-Mode Triage Filter */}
            <div className="p-3 border-b border-slate-200/80 dark:border-slate-800 space-y-2 shrink-0 bg-white/70 dark:bg-slate-900/60">
              <div className="relative">
                <Search
                  size={14}
                  className="text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, NP-#, phone, order..."
                  className="w-full pl-8 pr-8 py-2 rounded-xl bg-slate-100/80 dark:bg-slate-800/80 border border-transparent focus:border-slate-300 dark:focus:border-slate-600 focus:bg-white dark:focus:bg-slate-900 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none transition-colors"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              <div
                role="tablist"
                aria-label="Filter conversations"
                className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={inboxFilter === 'all'}
                  onClick={() => setInboxFilter('all')}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap tabular-nums ${
                    inboxFilter === 'all'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  All ({directChatThreads.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={inboxFilter === 'needs_reply'}
                  onClick={() => setInboxFilter('needs_reply')}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap tabular-nums ${
                    inboxFilter === 'needs_reply'
                      ? 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Needs Reply{needsReplyCount > 0 ? ` (${needsReplyCount})` : ''}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={unreadOnly}
                  onClick={() => setInboxFilter('unread')}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap tabular-nums ${
                    unreadOnly
                      ? 'bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Unread{totalUnread > 0 ? ` (${totalUnread})` : ''}
                </button>
              </div>
            </div>

            {/* Thread List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-200/60 dark:divide-slate-800/70">
              {filteredThreads.length === 0 ? (
                <div className="p-6 text-center text-slate-500 dark:text-slate-400 space-y-2 mt-6">
                  <MessageSquare size={26} className="mx-auto text-slate-300 dark:text-slate-700" />
                  <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    {directChatThreads.length === 0
                      ? 'No customer messages yet'
                      : unreadOnly
                      ? 'All caught up — no unread messages'
                      : inboxFilter === 'needs_reply'
                      ? 'Everyone has been replied to'
                      : 'No matching customer'}
                  </p>
                  <p className="text-[11px] leading-relaxed">
                    {inboxFilter !== 'all'
                      ? 'Switch back to All to browse recent customer conversations.'
                      : isOwnerBox
                      ? 'Messages customers send to Owner will appear right here.'
                      : 'Messages customers send to Manager will appear right here.'}
                  </p>
                  {inboxFilter !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setInboxFilter('all')}
                      className="inline-flex items-center px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold cursor-pointer"
                    >
                      Show all conversations
                    </button>
                  )}
                </div>
              ) : (
                filteredThreads.map((t) => {
                  const selected = activeThread?.customerNumber === t.customerNumber;
                  const lastMsg = t.messages[t.messages.length - 1];
                  const lastFromStaff = lastMsg && (lastMsg.senderRole === 'manager' || lastMsg.senderRole === 'owner');
                  const waiting = threadNeedsStaffReply(t);
                  const waitingStr = waiting ? formatWaitingDuration(t.lastMessageAt, nowMs) : '';

                  return (
                    <div
                      key={t.customerNumber}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setSelectedCustNum(t.customerNumber);
                        setErr('');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedCustNum(t.customerNumber);
                          setErr('');
                        }
                      }}
                      data-testid={`mgr-chat-thread-${t.customerNumber}`}
                      className={`w-full text-left px-3.5 py-3 transition-colors cursor-pointer flex items-start gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 ${
                        selected
                          ? isOwnerBox
                            ? 'bg-amber-50/90 dark:bg-amber-950/30'
                            : 'bg-blue-50/90 dark:bg-blue-950/35'
                          : 'hover:bg-white dark:hover:bg-slate-900/70'
                      }`}
                    >
                      <StaffAvatar
                        customerNumber={t.customerNumber}
                        name={t.customerName}
                        size={40}
                        previewable
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-xs truncate ${
                              t.unreadForManager > 0
                                ? 'font-extrabold text-slate-900 dark:text-white'
                                : 'font-semibold text-slate-800 dark:text-slate-100'
                            }`}
                          >
                            {t.customerName}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {lastMsg && (
                              <time
                                dateTime={lastMsg.createdAt}
                                title={formatChatFullTimestamp(lastMsg.createdAt)}
                                className="text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums"
                              >
                                {formatChatTimestamp(lastMsg.createdAt, nowMs)}
                              </time>
                            )}
                            {t.unreadForManager > 0 && (
                              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] leading-none font-mono font-bold flex items-center justify-center tabular-nums">
                                {t.unreadForManager > 99 ? '99+' : t.unreadForManager}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                          <span className="font-mono">{t.customerNumber}</span>
                          {t.district ? ` · ${t.district}` : ''}
                          {waitingStr ? (
                            <span className="text-amber-700 dark:text-amber-400 font-medium">
                              {' '}· Waiting {waitingStr}
                            </span>
                          ) : null}
                        </div>

                        {lastMsg && (
                          <div className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 mt-1 min-w-0">
                            {lastFromStaff && (
                              <span
                                className={`inline-flex shrink-0 ${
                                  isMessageReadByRecipient(t, lastMsg)
                                    ? 'text-sky-600 dark:text-sky-400'
                                    : 'text-slate-400 dark:text-slate-500'
                                }`}
                                title={isMessageReadByRecipient(t, lastMsg) ? 'Read by customer' : 'Sent'}
                                aria-label={isMessageReadByRecipient(t, lastMsg) ? 'Read' : 'Sent'}
                              >
                                {isMessageReadByRecipient(t, lastMsg) ? (
                                  <CheckCheck size={13} strokeWidth={2.3} />
                                ) : (
                                  <Check size={12} strokeWidth={2.3} />
                                )}
                              </span>
                            )}
                            <p
                              className={`truncate ${
                                t.unreadForManager > 0 ? 'font-semibold text-slate-800 dark:text-slate-100' : ''
                              }`}
                            >
                              {lastFromStaff ? 'You: ' : ''}
                              {lastMsg.text}
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Pane: Selected Customer Conversation */}
          <div className={`${activeThread ? 'flex' : 'hidden md:flex'} flex-1 flex-col min-w-0 bg-white dark:bg-slate-900`}>
            {!activeThread ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-slate-500 dark:text-slate-400 space-y-2">
                <MessageSquare size={32} className="text-slate-300 dark:text-slate-700" />
                <p className="text-sm font-bold text-slate-700 dark:text-slate-300">Select a conversation</p>
                <p className="text-xs max-w-xs leading-relaxed">
                  Choose any customer from the left to view their messages, check their active orders, and reply right away.
                </p>
              </div>
            ) : (
              <>
                {/* Customer Profile Subheader + 1-Tap Actions */}
                <div className="px-3.5 py-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => setSelectedCustNum(null)}
                      className="md:hidden w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer shrink-0"
                      aria-label="Back to customer list"
                    >
                      <ArrowLeft size={17} />
                    </button>
                    <StaffAvatar
                      customerNumber={activeThread.customerNumber}
                      name={activeThread.customerName}
                      size={38}
                      previewable
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <h4 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {activeThread.customerName}
                        </h4>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                          {activeThread.customerNumber}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                        {activeThread.customerPhone && (
                          <span className="font-mono truncate">{activeThread.customerPhone}</span>
                        )}
                        {activeThread.district && (
                          <span className="inline-flex items-center gap-0.5 truncate">
                            {activeThread.customerPhone && <span aria-hidden="true">·</span>}
                            <MapPin size={11} className="shrink-0" />
                            <span>{activeThread.district}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 1-Tap Call / Copy / WhatsApp Action Buttons */}
                  <div className="flex items-center gap-1 shrink-0">
                    {activeThread.customerPhone && telHref(activeThread.customerPhone) && (
                      <a
                        href={telHref(activeThread.customerPhone)}
                        title={`Call ${activeThread.customerPhone}`}
                        aria-label={`Call ${activeThread.customerName}`}
                        className="w-9 h-9 rounded-xl text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 flex items-center justify-center transition-colors"
                      >
                        <Phone size={16} />
                      </a>
                    )}
                    {activeThread.customerPhone && (
                      <button
                        type="button"
                        onClick={async () => {
                          await copyText(activeThread.customerPhone);
                          setCopiedPhone(true);
                          window.setTimeout(() => setCopiedPhone(false), 1600);
                        }}
                        aria-label="Copy customer phone number"
                        title={copiedPhone ? 'Copied!' : 'Copy phone number'}
                        className="w-9 h-9 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer transition-colors"
                      >
                        {copiedPhone ? (
                          <Check size={16} className="text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy size={15} />
                        )}
                      </button>
                    )}
                    {activeWaHref && (
                      <a
                        href={activeWaHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open WhatsApp"
                        aria-label={`WhatsApp ${activeThread.customerName}`}
                        className="w-9 h-9 rounded-xl text-[#15803d] dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 flex items-center justify-center transition-colors"
                      >
                        <MessageCircle size={16} />
                      </a>
                    )}
                  </div>
                </div>

                {/* Live Customer Order Context Bar (Expandable) */}
                {inspectedOrder && (
                  <div className="border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/40 shrink-0">
                    <button
                      type="button"
                      onClick={() => setOrderPanelOpen((v) => !v)}
                      aria-expanded={orderPanelOpen}
                      data-testid="mgr-chat-order-context"
                      className="w-full px-4 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0 text-xs tabular-nums">
                        <Package size={14} className="text-[#1d6eed] dark:text-blue-400 shrink-0" />
                        <span className="font-mono font-bold text-slate-900 dark:text-white shrink-0">
                          #{inspectedOrder.orderNumber}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                        <span className={`font-semibold shrink-0 ${statusToneTextClass(formatOrderStatusMeta(inspectedOrder).tone)}`}>
                          {formatOrderStatusMeta(inspectedOrder).label}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">·</span>
                        <span className="font-mono font-semibold text-slate-700 dark:text-slate-200 shrink-0">
                          Rs. {orderPayableTotal(inspectedOrder).toLocaleString('en-US')}
                        </span>
                        {activeCustomerOrders.length > 1 && (
                          <span className="text-[11px] text-slate-400 dark:text-slate-500 truncate hidden sm:inline">
                            +{activeCustomerOrders.length - 1} more
                          </span>
                        )}
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                        <span>{orderPanelOpen ? 'Hide' : 'Details'}</span>
                        {orderPanelOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </span>
                    </button>

                    {orderPanelOpen && (
                      <div className="px-4 pb-3 pt-1 space-y-2 text-xs border-t border-slate-200/60 dark:border-slate-800">
                        {activeCustomerOrders.length > 1 && (
                          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                            {activeCustomerOrders.map((ord, i) => {
                              const meta = formatOrderStatusMeta(ord);
                              const active = i === inspectedOrderIdx;
                              return (
                                <button
                                  key={ord.id}
                                  type="button"
                                  onClick={() => setInspectedOrderIdx(i)}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                                    active
                                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                                  }`}
                                >
                                  #{ord.orderNumber} · {meta.label}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        <div className="space-y-1">
                          {inspectedOrder.items.slice(0, 4).map((it, i) => (
                            <div
                              key={`${it.productId}-${i}`}
                              className="flex items-center justify-between gap-2 text-slate-700 dark:text-slate-200"
                            >
                              <span className="truncate">
                                {it.quantity}× {it.name}
                                {it.selectedSize ? ` (${it.selectedSize})` : ''}
                              </span>
                              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                                Rs. {(Number(it.price) * Math.max(1, Number(it.quantity) || 1)).toLocaleString('en-US')}
                              </span>
                            </div>
                          ))}
                          {inspectedOrder.items.length > 4 && (
                            <p className="text-[11px] text-slate-400">
                              +{inspectedOrder.items.length - 4} more items
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="truncate">{formatOrderAddressLine(inspectedOrder) || activeThread.district}</span>
                          <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums shrink-0">
                            Total Rs. {orderPayableTotal(inspectedOrder).toLocaleString('en-US')}
                            {inspectedOrder.promoCode ? ` (${inspectedOrder.promoCode})` : ''}
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Conversation History Canvas */}
                <div className="relative flex-1 min-h-0 flex flex-col">
                  <div
                    ref={scrollRef}
                    onScroll={(e) => {
                      const el = e.currentTarget;
                      const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
                      const near = dist < 80;
                      nearBottomRef.current = near;
                      setShowJumpBtn(dist > 140);
                      if (near) setPendingScrollNew(0);
                    }}
                    className="flex-1 overflow-y-auto px-4 py-4 bg-slate-50/70 dark:bg-slate-950/55"
                  >
                    {activeThread.messages.map((m, idx) => {
                      const isStaffMsg = m.senderRole === 'manager' || m.senderRole === 'owner';
                      const dayKey = calendarDayKey(m.createdAt);
                      const prevDayKey = idx > 0 ? calendarDayKey(activeThread.messages[idx - 1].createdAt) : '';
                      const showDayDivider = Boolean(dayKey && dayKey !== prevDayKey);
                      const showUnreadDivider = Boolean(unreadDividerMsgId && m.id === unreadDividerMsgId && !isStaffMsg);
                      const { isFirst, isLast } = getMessageGroupPosition(activeThread.messages, idx);

                      return (
                        <React.Fragment key={m.id}>
                          {showDayDivider && (
                            <div className="flex items-center gap-3 py-3" role="separator">
                              <span className="flex-1 h-px bg-slate-200/80 dark:bg-slate-800" />
                              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                {formatChatDayHeading(m.createdAt, nowMs)}
                              </span>
                              <span className="flex-1 h-px bg-slate-200/80 dark:bg-slate-800" />
                            </div>
                          )}
                          {showUnreadDivider && (
                            <div className="flex items-center gap-2.5 py-2" role="separator">
                              <span className="flex-1 h-px bg-rose-300/70 dark:bg-rose-800/70" />
                              <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                                New messages
                              </span>
                              <span className="flex-1 h-px bg-rose-300/70 dark:bg-rose-800/70" />
                            </div>
                          )}
                          <div
                            className={`flex flex-col ${isStaffMsg ? 'items-end' : 'items-start'} ${
                              idx === 0 || showDayDivider || showUnreadDivider ? '' : isFirst ? 'mt-3' : 'mt-1'
                            }`}
                          >
                            <div
                              className={`max-w-[78%] px-3.5 py-2 text-[13px] leading-relaxed ${bubbleRadiusClass(
                                isStaffMsg,
                                isFirst,
                                isLast
                              )} ${
                                isStaffMsg
                                  ? isOwnerBox
                                    ? 'bg-amber-600 text-white'
                                    : 'bg-[#1d6eed] text-white'
                                  : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700/80'
                              }`}
                            >
                              {m.orderNumber && isFirst && (
                                <div
                                  className={`text-[11px] font-mono font-semibold mb-1 ${
                                    isStaffMsg ? 'text-white/85' : 'text-[#1d6eed] dark:text-blue-400'
                                  }`}
                                >
                                  Order #{m.orderNumber}
                                </div>
                              )}
                              <p className="whitespace-pre-wrap break-words">{m.text}</p>
                            </div>

                            {isLast && (
                              <div className="flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500 mt-1 px-1 tabular-nums">
                                {!isStaffMsg && <span>{activeThread.customerName}</span>}
                                {!isStaffMsg && <span aria-hidden="true">·</span>}
                                <time
                                  dateTime={m.createdAt}
                                  title={formatChatFullTimestamp(m.createdAt)}
                                  data-testid="mgr-chat-msg-timestamp"
                                  className="font-mono"
                                >
                                  {formatChatTimestamp(m.createdAt, nowMs)}
                                </time>
                                {isStaffMsg && <ReadReceiptIndicator thread={activeThread} message={m} />}
                              </div>
                            )}
                          </div>
                        </React.Fragment>
                      );
                    })}
                  </div>

                  {/* Floating Jump-to-Latest Button */}
                  {showJumpBtn && (
                    <button
                      type="button"
                      onClick={jumpToBottom}
                      aria-label="Jump to latest messages"
                      className="absolute right-4 bottom-3 h-9 px-3 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-md text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-1.5 text-xs font-semibold cursor-pointer active:scale-95 transition-transform"
                    >
                      {pendingScrollNew > 0 && (
                        <span className="font-mono text-[11px] text-[#1d6eed] dark:text-blue-400 tabular-nums">
                          {pendingScrollNew} new
                        </span>
                      )}
                      <ChevronDown size={16} />
                    </button>
                  )}
                </div>

                {err && (
                  <div className="px-4 py-1.5 bg-rose-50 dark:bg-rose-950/50 border-t border-rose-200 dark:border-rose-900 text-xs font-medium text-rose-600 dark:text-rose-300 shrink-0">
                    {err}
                  </div>
                )}

                {/* Collapsible Role-Tailored Quick Replies Tray */}
                {quickRepliesOpen && (
                  <div
                    className="px-3.5 py-2.5 bg-white dark:bg-slate-900 border-t border-slate-200/80 dark:border-slate-800 flex flex-wrap gap-1.5 shrink-0"
                    aria-label="Quick reply templates"
                  >
                    {quickReplies.map((tpl) => (
                      <button
                        key={tpl}
                        type="button"
                        onClick={() => insertQuickReply(tpl)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 text-left cursor-pointer transition-colors"
                      >
                        {tpl}
                      </button>
                    ))}
                  </div>
                )}

                {/* Reply Composer */}
                <form
                  onSubmit={handleReply}
                  className="px-3 py-2.5 bg-white dark:bg-slate-900 border-t border-slate-200/80 dark:border-slate-800 flex items-end gap-1.5 shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => setQuickRepliesOpen((v) => !v)}
                    aria-label="Quick replies"
                    aria-expanded={quickRepliesOpen}
                    title="Quick reply templates"
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                      quickRepliesOpen
                        ? isOwnerBox
                          ? 'bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                          : 'bg-[#1d6eed]/12 text-[#1d6eed] dark:bg-blue-500/20 dark:text-blue-300'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Zap size={17} />
                  </button>

                  <textarea
                    ref={replyInputRef}
                    rows={1}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleReply();
                      }
                    }}
                    placeholder={`Reply to ${activeThread.customerName}...`}
                    maxLength={2000}
                    data-testid="mgr-chat-input"
                    className="flex-1 resize-none min-h-[40px] max-h-28 px-3.5 py-2.5 rounded-xl bg-slate-100/80 dark:bg-slate-800/90 border border-transparent focus:border-slate-300 dark:focus:border-slate-600 focus:bg-white dark:focus:bg-slate-900 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none transition-colors"
                  />

                  <button
                    type="submit"
                    disabled={!draft.trim() || sending}
                    data-testid="mgr-chat-send"
                    aria-label="Send reply"
                    className={`h-10 px-3.5 rounded-xl disabled:opacity-35 text-white font-semibold text-xs flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all shrink-0 whitespace-nowrap ${
                      isOwnerBox
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-[#1d6eed] hover:bg-blue-700'
                    }`}
                  >
                    {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                    <span className="hidden xs:inline sm:inline">Reply</span>
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
