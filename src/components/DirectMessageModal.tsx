import { CustomerAvatar, StaffAvatar } from './ProfilePhoto';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Send,
  MessageSquare,
  Clock,
  ArrowLeft,
  Phone,
  MapPin,
  Search,
  ShieldCheck,
  Crown,
  Loader2,
  Check,
  CheckCheck,
  Copy
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { DirectChatChannel, DirectChatMessage, DirectChatThread } from '../types/store';
import {
  calendarDayKey,
  formatChatDayHeading,
  formatChatFullTimestamp,
  formatChatTimestamp,
  getMessageReadAt,
  isMessageReadByRecipient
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

const formatCountdown = (expiresAtIso: string | undefined, nowMs: number): string => {
  if (!expiresAtIso) return '24h 00m after last message';
  const diff = new Date(expiresAtIso).getTime() - nowMs;
  if (!Number.isFinite(diff) || diff <= 0) return 'Expiring shortly';
  const totalSec = Math.floor(diff / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
};

const formatCompactRemaining = (expiresAtIso: string | undefined, nowMs: number): string => {
  if (!expiresAtIso) return '24h left';
  const diff = new Date(expiresAtIso).getTime() - nowMs;
  if (!Number.isFinite(diff) || diff <= 0) return 'Expiring';
  const mins = Math.ceil(diff / 60_000);
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m}m left` : `${h}h left`;
  }
  return `${mins}m left`;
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
      className={`inline-flex items-center gap-0.5 font-sans font-semibold ${
        isRead
          ? 'text-sky-600 dark:text-sky-400'
          : 'text-slate-500 dark:text-slate-400'
      }`}
    >
      {isRead ? <CheckCheck size={12} strokeWidth={2.4} aria-hidden="true" /> : <Check size={11} strokeWidth={2.4} aria-hidden="true" />}
      <span>{isRead ? 'Read' : 'Sent'}</span>
    </span>
  );
};

/**
 * Customer Hub temporary direct chat window:
 * Gives the customer two distinct recipient profiles — Owner and Manager.
 * - Messages sent to Owner go strictly into the Owner's Message Box.
 * - Messages sent to Manager go strictly into the Manager's Message Box.
 * Each conversation shows a live 24-hour inactivity auto-delete countdown timer.
 */
export const CustomerDirectChatModal: React.FC = () => {
  const {
    settings,
    currentCustomer,
    isCustomerAuthenticated,
    activePortal,
    currentScreen,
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
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const nearBottomRef = useRef(true);
  const lastCustomerScrollContextRef = useRef<string>('');
  const sheetSwipe = useSheetSwipeGesture({
    onClose: closeCustomerChat,
    isOpen: isCustomerChatOpen
  });
  useDialogA11y({
    isOpen: isCustomerChatOpen,
    containerRef: sheetSwipe.sheetRef,
    onClose: closeCustomerChat
  });

  const activeThread = customerChatThreadsByChannel[customerChatChannel];
  const ownerThread = customerChatThreadsByChannel.owner;
  const managerThread = customerChatThreadsByChannel.manager;

  useEffect(() => {
    if (!isCustomerChatOpen) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [isCustomerChatOpen]);

  useEffect(() => {
    if (!isCustomerChatOpen) return;
    if (activeThread && activeThread.unreadForCustomer > 0) {
      void markDirectChatRead(undefined, customerChatChannel);
    }
  }, [isCustomerChatOpen, customerChatChannel, activeThread?.unreadForCustomer, activeThread?.messages.length]);

  useEffect(() => {
    if (!isCustomerChatOpen || !scrollRef.current) {
      if (!isCustomerChatOpen) {
        lastCustomerScrollContextRef.current = '';
        nearBottomRef.current = true;
      }
      return;
    }
    const ctxKey = `${customerChatChannel}`;
    const switchedThread = lastCustomerScrollContextRef.current !== ctxKey;
    lastCustomerScrollContextRef.current = ctxKey;
    const lastMsg = activeThread?.messages?.[activeThread.messages.length - 1];
    const lastMine = lastMsg?.senderRole === 'customer';
    if (switchedThread || nearBottomRef.current || lastMine) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      nearBottomRef.current = true;
    }
  }, [isCustomerChatOpen, customerChatChannel, activeThread?.messages.length]);

  if (!isCustomerChatOpen || !currentCustomer || !isCustomerAuthenticated || currentScreen !== 'store' || activePortal !== 'customer') return null;

  const shopLabel = (settings?.shopName || 'Store').trim();
  const messages = activeThread?.messages || [];
  const isOwnerSelected = customerChatChannel === 'owner';

  const handleSelectProfile = (channel: DirectChatChannel) => {
    if (channel === customerChatChannel) return;
    setCustomerChatChannel(channel);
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
    const res = await sendDirectChatMessage(
      draft,
      undefined,
      customerChatOrderRef || undefined,
      customerChatChannel
    );
    setSending(false);
    if (!res.ok) {
      setErr(res.error || 'Could not send message.');
      return;
    }
    setDraft('');
  };

  return (
    <div
      onClick={closeCustomerChat}
      className={`fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-xs p-0 sm:p-4 animate-in fade-in duration-150 cursor-pointer ${sheetSwipe.backdropFullScreenClass}`}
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
        className={`relative w-full max-w-md h-[84vh] max-h-[670px] bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden cursor-default focus:outline-none ${sheetSwipe.dialogFullScreenClass}`}
      >
        <SheetGrabHandle
          isFullScreen={sheetSwipe.isFullScreen}
          onToggleFullScreen={sheetSwipe.toggleFullScreen}
          gestureHint={sheetSwipe.gestureHint}
          tone="dark"
        />
        {/* Header: Active Recipient Profile */}
        <div
          data-sheet-drag-zone="true"
          className="flex items-center justify-between gap-2 px-4 pt-1 pb-3 bg-slate-900 dark:bg-slate-950 border-b border-slate-800 text-white shrink-0"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                isOwnerSelected ? 'bg-amber-500 text-slate-950' : 'bg-[#1d6eed] text-white'
              }`}
            >
              {isOwnerSelected ? <Crown size={17} /> : <ShieldCheck size={17} />}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold tracking-tight truncate">
                {isOwnerSelected ? 'Store Owner' : 'Authorized Manager'}
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                {shopLabel} · {isOwnerSelected ? 'Owner Message Box' : 'Manager Message Box'}
              </p>
            </div>
          </div>
          <CustomerAvatar size={30} className="ml-auto" />
          <SheetFullScreenButton
            isFullScreen={sheetSwipe.isFullScreen}
            onToggle={sheetSwipe.toggleFullScreen}
            tone="dark"
          />
          <button
            type="button"
            onClick={closeCustomerChat}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors"
            aria-label="Close message box"
          >
            <X size={18} />
          </button>
        </div>

        {/* Two Profiles Switcher: Owner vs Manager */}
        <div
          role="tablist"
          aria-label="Choose recipient profile"
          data-testid="customer-chat-profiles"
          className="grid grid-cols-2 gap-2 px-3 py-2.5 bg-slate-100/80 dark:bg-slate-900/95 border-b border-slate-200 dark:border-slate-800 shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={isOwnerSelected}
            data-testid="customer-chat-profile-owner"
            onClick={() => handleSelectProfile('owner')}
            className={`relative flex items-center gap-2 px-2.5 py-2 rounded-xl border text-left transition-all cursor-pointer ${
              isOwnerSelected
                ? 'bg-white dark:bg-slate-800 border-amber-500 shadow-xs ring-1 ring-amber-400/50'
                : 'bg-white/60 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700/80 hover:bg-white dark:hover:bg-slate-800/80 opacity-85 hover:opacity-100'
            }`}
          >
            <span
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                isOwnerSelected
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
              }`}
            >
              <Crown size={14} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-extrabold text-slate-900 dark:text-white leading-tight truncate">
                Owner
              </span>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                {ownerThread
                  ? `${ownerThread.messages.length} msgs · ${formatChatTimestamp(ownerThread.lastMessageAt, nowMs)}`
                  : 'Shop owner'}
              </span>
            </span>
            {(ownerThread?.unreadForCustomer || 0) > 0 && (
              <span
                data-testid="customer-chat-unread-owner"
                className="min-w-[17px] h-[17px] px-1 rounded-full bg-rose-600 text-white text-[11px] leading-none font-mono font-bold flex items-center justify-center shrink-0"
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
            className={`relative flex items-center gap-2 px-2.5 py-2 rounded-xl border text-left transition-all cursor-pointer ${
              !isOwnerSelected
                ? 'bg-white dark:bg-slate-800 border-[#1d6eed] shadow-xs ring-1 ring-blue-500/40'
                : 'bg-white/60 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700/80 hover:bg-white dark:hover:bg-slate-800/80 opacity-85 hover:opacity-100'
            }`}
          >
            <span
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                !isOwnerSelected
                  ? 'bg-[#1d6eed] text-white'
                  : 'bg-blue-100 dark:bg-blue-950/60 text-[#1d6eed] dark:text-blue-300'
              }`}
            >
              <ShieldCheck size={14} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-extrabold text-slate-900 dark:text-white leading-tight truncate">
                Manager
              </span>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                {managerThread
                  ? `${managerThread.messages.length} msgs · ${formatChatTimestamp(managerThread.lastMessageAt, nowMs)}`
                  : 'Order support'}
              </span>
            </span>
            {(managerThread?.unreadForCustomer || 0) > 0 && (
              <span
                data-testid="customer-chat-unread-manager"
                className="min-w-[17px] h-[17px] px-1 rounded-full bg-rose-600 text-white text-[11px] leading-none font-mono font-bold flex items-center justify-center shrink-0"
              >
                {managerThread!.unreadForCustomer > 99 ? '99+' : managerThread!.unreadForCustomer}
              </span>
            )}
          </button>
        </div>

        {/* 24h Auto-Delete Countdown Banner */}
        <div
          data-testid="customer-chat-ttl"
          className="px-4 py-2 bg-amber-50/90 dark:bg-amber-950/35 border-b border-amber-200/80 dark:border-amber-900/60 flex items-center justify-between gap-2 text-[11px] text-amber-900 dark:text-amber-200 shrink-0"
        >
          <span className="flex items-center gap-1.5 font-semibold min-w-0">
            <Clock size={13} className="text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="truncate">
              {activeThread
                ? 'Auto-deletes after stopping chat:'
                : 'Temporary chat · deletes 24h after last reply'}
            </span>
          </span>
          {activeThread && (
            <span className="font-mono font-bold tabular-nums shrink-0 text-amber-800 dark:text-amber-300">
              {formatCountdown(activeThread.expiresAt, nowMs)}
            </span>
          )}
        </div>

        {customerChatOrderRef && (
          <div className="px-4 py-1.5 bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200/70 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 flex items-center justify-between shrink-0">
            <span>Messaging {isOwnerSelected ? 'Owner' : 'Manager'} about Order #{customerChatOrderRef}</span>
            <span className="font-mono text-slate-500 dark:text-slate-400">{currentCustomer.customerNumber}</span>
          </div>
        )}

        {/* Message List */}
        <div
          ref={scrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          }}
          className="flex-1 overflow-y-auto p-3.5 space-y-2.5 bg-slate-50/70 dark:bg-slate-950/60"
        >
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-6 space-y-2 text-slate-500 dark:text-slate-400">
              <div
                className={`w-12 h-12 rounded-2xl flex items-center justify-center ${
                  isOwnerSelected
                    ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                    : 'bg-blue-100 dark:bg-blue-950/60 text-[#1d6eed] dark:text-blue-300'
                }`}
              >
                {isOwnerSelected ? <Crown size={22} /> : <MessageSquare size={22} />}
              </div>
              <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                {isOwnerSelected ? 'Message Store Owner directly' : 'Message Authorized Manager directly'}
              </p>
              <p className="text-[11px] leading-relaxed">
                {isOwnerSelected
                  ? 'Messages sent here go straight to the Owner Message Box. Share feedback, special requests, or direct questions.'
                  : 'Messages sent here go straight to the Manager Message Box. Ask about delivery timing, address landmarks, or order updates.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-1.5 pt-2">
                {(isOwnerSelected ? CUSTOMER_STARTERS_OWNER : CUSTOMER_STARTERS_MANAGER).map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => {
                      setDraft(prompt);
                      requestAnimationFrame(() => composerRef.current?.focus());
                    }}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border transition-colors cursor-pointer active:scale-95 ${
                      isOwnerSelected
                        ? 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-950/70 border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-200'
                        : 'bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 dark:hover:bg-blue-950/70 border-blue-200 dark:border-blue-800/70 text-[#1d6eed] dark:text-blue-200'
                    }`}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m, idx) => {
              const mine = m.senderRole === 'customer';
              const dayKey = calendarDayKey(m.createdAt);
              const prevDayKey = idx > 0 ? calendarDayKey(messages[idx - 1].createdAt) : '';
              const showDayDivider = Boolean(dayKey && dayKey !== prevDayKey);
              return (
                <React.Fragment key={m.id}>
                  {showDayDivider && (
                    <div className="flex items-center gap-2 py-1" role="separator">
                      <span className="flex-1 h-px bg-slate-200/80 dark:bg-slate-800" />
                      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        {formatChatDayHeading(m.createdAt, nowMs)}
                      </span>
                      <span className="flex-1 h-px bg-slate-200/80 dark:bg-slate-800" />
                    </div>
                  )}
                  <div className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                    <div
                      className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed shadow-2xs ${
                        mine
                          ? isOwnerSelected
                            ? 'bg-slate-900 dark:bg-amber-600 text-white rounded-br-sm'
                            : 'bg-[#1d6eed] text-white rounded-br-sm'
                          : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-bl-sm'
                      }`}
                    >
                      {m.orderNumber && (
                        <div
                          className={`text-[11px] font-mono font-bold mb-0.5 ${
                            mine ? 'text-blue-100' : 'text-[#1d6eed] dark:text-blue-400'
                          }`}
                        >
                          Order #{m.orderNumber}
                        </div>
                      )}
                      <p className="whitespace-pre-wrap break-words">{m.text}</p>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 px-1 tabular-nums">
                      {mine && <CustomerAvatar size={16} />}
                      <span>{mine ? 'You' : m.senderLabel}</span>
                      <span aria-hidden="true">·</span>
                      <time
                        dateTime={m.createdAt}
                        title={formatChatFullTimestamp(m.createdAt)}
                        data-testid="chat-msg-timestamp"
                        className="font-mono"
                      >
                        {formatChatTimestamp(m.createdAt, nowMs)}
                      </time>
                      {mine && (
                        <>
                          <span aria-hidden="true">·</span>
                          <ReadReceiptIndicator thread={activeThread} message={m} />
                        </>
                      )}
                    </div>
                  </div>
                </React.Fragment>
              );
            })
          )}
        </div>

        {/* Error & Composer */}
        {err && (
          <div className="px-3.5 py-1.5 bg-rose-50 dark:bg-rose-950/50 border-t border-rose-200 dark:border-rose-900 text-[11px] font-semibold text-rose-600 dark:text-rose-300 shrink-0">
            {err}
          </div>
        )}
        <form onSubmit={handleSend} className="p-3 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-end gap-2 shrink-0">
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
            placeholder={isOwnerSelected ? 'Write a message to owner...' : 'Write a message to manager...'}
            maxLength={2000}
            data-testid="customer-chat-input"
            className="flex-1 resize-none max-h-24 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          <button
            type="submit"
            disabled={!draft.trim() || sending}
            data-testid="customer-chat-send"
            className={`h-9 px-3.5 rounded-xl disabled:opacity-40 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all shrink-0 ${
              isOwnerSelected
                ? 'bg-amber-600 hover:bg-amber-700'
                : 'bg-[#1d6eed] hover:bg-blue-700'
            }`}
          >
            {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            <span>Send</span>
          </button>
        </form>
      </div>
    </div>
  );
};

/**
 * Staff Message Box Modal (Owner Inbox or Manager Inbox):
 * Server-isolated by role:
 * - Owner sees ONLY messages customers addressed to the Owner profile.
 * - Manager sees ONLY messages customers addressed to the Manager profile.
 * Click any customer profile to view & reply immediately. Threads auto-delete 24h after idle.
 */
export const ManagerMessageBoxModal: React.FC = () => {
  const {
    isOwnerLoggedIn,
    isServiceLoggedIn,
    activePortal,
    currentScreen,
    directChatThreads,
    isManagerChatOpen,
    setIsManagerChatOpen,
    sendDirectChatMessage,
    markDirectChatRead
  } = useStore();

  const [selectedCustNum, setSelectedCustNum] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState('');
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

  const isOwnerBox = currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn;
  const isServiceBox = currentScreen === 'store' && activePortal === 'service' && isServiceLoggedIn;

  useEffect(() => {
    if (!isManagerChatOpen) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [isManagerChatOpen]);

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return directChatThreads.filter((t) => {
      if (unreadOnly && (Number(t.unreadForManager) || 0) <= 0) return false;
      if (!q) return true;
      return [t.customerName, t.customerNumber, t.customerPhone, t.district, ...t.orderNumbers.map((n) => `#${n}`)]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [directChatThreads, search, unreadOnly]);

  const activeThread: DirectChatThread | null = useMemo(
    () => (selectedCustNum ? directChatThreads.find((t) => t.customerNumber === selectedCustNum) || null : null),
    [directChatThreads, selectedCustNum]
  );

  // Auto-select first thread on desktop when opening, or clear if expired/gone
  useEffect(() => {
    if (!isManagerChatOpen) return;
    if (selectedCustNum && !directChatThreads.some((t) => t.customerNumber === selectedCustNum)) {
      setSelectedCustNum(null);
    } else if (!selectedCustNum && directChatThreads.length > 0 && typeof window !== 'undefined' && window.innerWidth >= 768) {
      setSelectedCustNum(directChatThreads[0].customerNumber);
    }
  }, [isManagerChatOpen, directChatThreads, selectedCustNum]);

  useEffect(() => {
    if (!isManagerChatOpen || !activeThread) return;
    if (activeThread.unreadForManager > 0) {
      void markDirectChatRead(activeThread.customerNumber);
    }
  }, [isManagerChatOpen, activeThread?.customerNumber, activeThread?.unreadForManager, activeThread?.messages.length]);

  useEffect(() => {
    if (!isManagerChatOpen || !activeThread || !scrollRef.current) {
      if (!isManagerChatOpen || !activeThread) {
        lastStaffScrollContextRef.current = '';
        nearBottomRef.current = true;
      }
      return;
    }
    const ctxKey = activeThread.customerNumber;
    const switchedThread = lastStaffScrollContextRef.current !== ctxKey;
    lastStaffScrollContextRef.current = ctxKey;
    const lastMsg = activeThread.messages?.[activeThread.messages.length - 1];
    const lastMine = lastMsg?.senderRole === 'manager' || lastMsg?.senderRole === 'owner';
    if (switchedThread || nearBottomRef.current || lastMine) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      nearBottomRef.current = true;
    }
  }, [isManagerChatOpen, activeThread?.customerNumber, activeThread?.messages.length]);

  if (!isManagerChatOpen || (!isOwnerBox && !isServiceBox)) return null;

  const totalUnread = directChatThreads.reduce((s, t) => s + (Number(t.unreadForManager) || 0), 0);

  const handleReply = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeThread || !draft.trim() || sending) return;
    setSending(true);
    setErr('');
    const res = await sendDirectChatMessage(draft, activeThread.customerNumber);
    setSending(false);
    if (!res.ok) {
      setErr(res.error || 'Could not send reply.');
      return;
    }
    setDraft('');
  };

  return (
    <div
      onClick={() => setIsManagerChatOpen(false)}
      className={`fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-xs p-0 sm:p-5 animate-in fade-in duration-150 cursor-pointer ${sheetSwipe.backdropFullScreenClass}`}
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
        className={`relative w-full max-w-4xl h-[86vh] max-h-[680px] bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden cursor-default focus:outline-none ${sheetSwipe.dialogFullScreenClass}`}
      >
        <SheetGrabHandle
          isFullScreen={sheetSwipe.isFullScreen}
          onToggleFullScreen={sheetSwipe.toggleFullScreen}
          gestureHint={sheetSwipe.gestureHint}
          tone="dark"
        />
        {/* Top Modal Header */}
        <div
          data-sheet-drag-zone="true"
          className="flex items-center justify-between gap-3 px-4 pt-1 pb-3 bg-slate-900 dark:bg-slate-950 border-b border-slate-800 text-white shrink-0"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                isOwnerBox ? 'bg-amber-500 text-slate-950' : 'bg-[#1d6eed] text-white'
              }`}
            >
              {isOwnerBox ? <Crown size={16} /> : <MessageSquare size={16} />}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold tracking-tight flex items-center gap-2">
                <span>{isOwnerBox ? 'Owner Message Box' : 'Manager Message Box'}</span>
                {totalUnread > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[11px] font-bold tabular-nums">
                    {totalUnread} unread
                  </span>
                )}
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                {directChatThreads.length} active customer {directChatThreads.length === 1 ? 'conversation' : 'conversations'} · {isOwnerBox ? 'Messages for Store Owner' : 'Messages for Authorized Manager'} · Auto-deletes 24h after idle
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <SheetFullScreenButton
              isFullScreen={sheetSwipe.isFullScreen}
              onToggle={sheetSwipe.toggleFullScreen}
              tone="dark"
            />
            <button
              type="button"
              onClick={() => setIsManagerChatOpen(false)}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors shrink-0"
              aria-label="Close Message Box"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Two-Pane Body */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left Pane: Customer Profiles List */}
          <div
            className={`${
              activeThread ? 'hidden md:flex' : 'flex'
            } w-full md:w-80 shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40`}
          >
            <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 shrink-0 flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Search size={14} className="text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search customer, NP-#, phone..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>
              {(totalUnread > 0 || unreadOnly) && (
                <button
                  type="button"
                  onClick={() => setUnreadOnly((v) => !v)}
                  aria-pressed={unreadOnly}
                  className={`px-2.5 py-2 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer shrink-0 tabular-nums ${
                    unreadOnly
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  Unread{totalUnread > 0 ? ` (${totalUnread})` : ''}
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800/80">
              {filteredThreads.length === 0 ? (
                <div className="p-6 text-center text-slate-500 dark:text-slate-400 space-y-2 mt-6">
                  <MessageSquare size={26} className="mx-auto text-slate-300 dark:text-slate-700" />
                  <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    {directChatThreads.length === 0
                      ? 'No customer messages yet'
                      : unreadOnly
                      ? 'All caught up — no unread threads'
                      : 'No matching customer'}
                  </p>
                  <p className="text-[11px] leading-relaxed">
                    {unreadOnly
                      ? 'Switch back to all conversations to review earlier customer messages.'
                      : isOwnerBox
                      ? 'When a customer selects Owner in their message box and sends a message, their profile appears here.'
                      : 'When a customer selects Manager in their message box and sends a message, their profile appears here.'}
                  </p>
                  {unreadOnly && (
                    <button
                      type="button"
                      onClick={() => setUnreadOnly(false)}
                      className="inline-flex items-center px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-bold cursor-pointer"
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
                      className={`w-full text-left p-3 transition-colors cursor-pointer flex items-start gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 ${
                        selected
                          ? isOwnerBox
                            ? 'bg-amber-50 dark:bg-amber-950/35'
                            : 'bg-blue-50 dark:bg-blue-950/40'
                          : 'hover:bg-white dark:hover:bg-slate-900/70'
                      }`}
                    >
                      <StaffAvatar
                        customerNumber={t.customerNumber}
                        name={t.customerName}
                        size={38}
                        previewable
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {t.customerName}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {lastMsg && (
                              <time
                                dateTime={lastMsg.createdAt}
                                title={formatChatFullTimestamp(lastMsg.createdAt)}
                                className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums"
                              >
                                {formatChatTimestamp(lastMsg.createdAt, nowMs)}
                              </time>
                            )}
                            {t.unreadForManager > 0 && (
                              <span className="px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[11px] font-black tabular-nums shrink-0">
                                {t.unreadForManager}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {t.customerNumber}{t.district ? ` · ${t.district}` : ''}
                        </div>
                        {lastMsg && (
                          <div className="flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300 mt-1 min-w-0">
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
                                  <CheckCheck size={12} strokeWidth={2.4} />
                                ) : (
                                  <Check size={11} strokeWidth={2.4} />
                                )}
                              </span>
                            )}
                            <p className="truncate">
                              {lastFromStaff ? 'You: ' : ''}{lastMsg.text}
                            </p>
                          </div>
                        )}
                        <div className="text-[11px] font-mono text-amber-700 dark:text-amber-400 mt-1 tabular-nums">
                          {formatCompactRemaining(t.expiresAt, nowMs)}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Pane: Selected Customer Profile + Conversation */}
          <div className={`${activeThread ? 'flex' : 'hidden md:flex'} flex-1 flex-col min-w-0 bg-white dark:bg-slate-900`}>
            {!activeThread ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-8 text-slate-500 dark:text-slate-400 space-y-2">
                <MessageSquare size={32} className="text-slate-300 dark:text-slate-700" />
                <p className="text-sm font-bold text-slate-700 dark:text-slate-300">Select a customer conversation</p>
                <p className="text-xs max-w-xs leading-relaxed">
                  Click any customer profile on the left to read their messages and reply directly. Conversations clear automatically 24 hours after stopping.
                </p>
              </div>
            ) : (
              <>
                {/* Customer Profile Subheader */}
                <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 flex items-center justify-between gap-3 shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => setSelectedCustNum(null)}
                      className="md:hidden p-1.5 rounded-lg bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer shrink-0"
                      aria-label="Back to customer list"
                    >
                      <ArrowLeft size={16} />
                    </button>
                    <StaffAvatar
                      customerNumber={activeThread.customerNumber}
                      name={activeThread.customerName}
                      size={36}
                      previewable
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-xs sm:text-sm font-black text-slate-900 dark:text-white truncate">
                          {activeThread.customerName}
                        </h4>
                        <span className="text-[11px] font-mono font-semibold text-[#1d6eed] dark:text-blue-400">
                          {activeThread.customerNumber}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 flex-wrap mt-0.5">
                        {activeThread.customerPhone && (
                          <span className="inline-flex items-center gap-1 font-mono">
                            {telHref(activeThread.customerPhone) ? (
                              <a
                                href={telHref(activeThread.customerPhone)}
                                className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline font-semibold"
                                title={`Call ${activeThread.customerPhone}`}
                              >
                                <Phone size={11} />
                                {activeThread.customerPhone}
                              </a>
                            ) : (
                              <>
                                <Phone size={11} />
                                {activeThread.customerPhone}
                              </>
                            )}
                            <button
                              type="button"
                              onClick={async () => {
                                await copyText(activeThread.customerPhone);
                                setCopiedPhone(true);
                                window.setTimeout(() => setCopiedPhone(false), 1600);
                              }}
                              className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-pointer"
                              aria-label="Copy customer phone number"
                              title={copiedPhone ? 'Copied!' : 'Copy phone number'}
                            >
                              {copiedPhone ? <Check size={11} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={11} />}
                            </button>
                          </span>
                        )}
                        {activeThread.district && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin size={11} />
                            {activeThread.district}
                          </span>
                        )}
                        {activeThread.orderNumbers.length > 0 && (
                          <span className="font-mono text-slate-600 dark:text-slate-300">
                            Orders: {activeThread.orderNumbers.slice(0, 4).map((n) => `#${n}`).join(', ')}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div
                    data-testid="mgr-chat-ttl"
                    className="text-right shrink-0"
                    title="Auto-deletes 24 hours after the last message"
                  >
                    <span className="text-[11px] text-slate-400 block">Auto-deletes in</span>
                    <span className="text-[11px] font-mono font-bold tabular-nums text-amber-700 dark:text-amber-300">
                      {formatCountdown(activeThread.expiresAt, nowMs)}
                    </span>
                  </div>
                </div>

                {/* Conversation History */}
                <div
                  ref={scrollRef}
                  onScroll={(e) => {
                    const el = e.currentTarget;
                    nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
                  }}
                  className="flex-1 overflow-y-auto p-4 space-y-2.5 bg-slate-50/50 dark:bg-slate-950/50"
                >
                  {activeThread.messages.map((m, idx) => {
                    const isStaffMsg = m.senderRole === 'manager' || m.senderRole === 'owner';
                    const dayKey = calendarDayKey(m.createdAt);
                    const prevDayKey = idx > 0 ? calendarDayKey(activeThread.messages[idx - 1].createdAt) : '';
                    const showDayDivider = Boolean(dayKey && dayKey !== prevDayKey);
                    return (
                      <React.Fragment key={m.id}>
                        {showDayDivider && (
                          <div className="flex items-center gap-2 py-1" role="separator">
                            <span className="flex-1 h-px bg-slate-200/80 dark:bg-slate-800" />
                            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              {formatChatDayHeading(m.createdAt, nowMs)}
                            </span>
                            <span className="flex-1 h-px bg-slate-200/80 dark:bg-slate-800" />
                          </div>
                        )}
                        <div className={`flex flex-col ${isStaffMsg ? 'items-end' : 'items-start'}`}>
                          <div
                            className={`max-w-[78%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed shadow-2xs ${
                              isStaffMsg
                                ? isOwnerBox
                                  ? 'bg-amber-600 text-white rounded-br-sm'
                                  : 'bg-[#1d6eed] text-white rounded-br-sm'
                                : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-bl-sm'
                            }`}
                          >
                            {m.orderNumber && (
                              <div className={`text-[11px] font-mono font-bold mb-0.5 ${isStaffMsg ? 'text-blue-100' : 'text-[#1d6eed] dark:text-blue-400'}`}>
                                Order #{m.orderNumber}
                              </div>
                            )}
                            <p className="whitespace-pre-wrap break-words">{m.text}</p>
                          </div>
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 px-1 tabular-nums">
                            {!isStaffMsg && (
                              <StaffAvatar
                                customerNumber={activeThread.customerNumber}
                                name={activeThread.customerName}
                                size={16}
                              />
                            )}
                            <span>{isStaffMsg ? m.senderLabel : activeThread.customerName}</span>
                            <span aria-hidden="true">·</span>
                            <time
                              dateTime={m.createdAt}
                              title={formatChatFullTimestamp(m.createdAt)}
                              data-testid="mgr-chat-msg-timestamp"
                              className="font-mono"
                            >
                              {formatChatTimestamp(m.createdAt, nowMs)}
                            </time>
                            {isStaffMsg && (
                              <>
                                <span aria-hidden="true">·</span>
                                <ReadReceiptIndicator thread={activeThread} message={m} />
                              </>
                            )}
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })}
                </div>

                {err && (
                  <div className="px-4 py-1.5 bg-rose-50 dark:bg-rose-950/50 border-t border-rose-200 dark:border-rose-900 text-[11px] font-semibold text-rose-600 dark:text-rose-300 shrink-0">
                    {err}
                  </div>
                )}

                <div
                  className="px-3 pt-2 pb-1 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto shrink-0"
                  style={{ scrollbarWidth: 'none' }}
                  aria-label="Quick reply templates"
                >
                  {STAFF_QUICK_REPLIES.map((tpl) => (
                    <button
                      key={tpl}
                      type="button"
                      onClick={() => {
                        setDraft((cur) => (cur.trim() ? `${cur.trim()} ${tpl}` : tpl));
                        requestAnimationFrame(() => replyInputRef.current?.focus());
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                    >
                      {tpl}
                    </button>
                  ))}
                </div>

                <form onSubmit={handleReply} className="px-3 pb-3 pt-1.5 bg-white dark:bg-slate-900 flex items-end gap-2 shrink-0">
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
                    className="flex-1 resize-none max-h-24 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={!draft.trim() || sending}
                    data-testid="mgr-chat-send"
                    className={`h-9 px-3.5 rounded-xl disabled:opacity-40 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all shrink-0 ${
                      isOwnerBox
                        ? 'bg-amber-600 hover:bg-amber-700'
                        : 'bg-[#1d6eed] hover:bg-blue-700'
                    }`}
                  >
                    {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                    <span>Reply</span>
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
