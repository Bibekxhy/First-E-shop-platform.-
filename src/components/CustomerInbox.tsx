import { createPortal } from 'react-dom';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, type InboxMessage } from '../context/StoreContext';
import { queuePendingFeedbackOpen } from '../utils/authSessionToken';
import type { ProductItem } from '../types/store';
import { getNotifiedMap, markOrdersNotified } from '../utils/orderNotifications';
import { Bell, X, Truck, CheckCircle2, AlertTriangle, RotateCcw, Star, Clock } from 'lucide-react';
import { useHeaderToastOffset, useTopBannerBusy } from '../hooks/useHeaderToastOffset';
import { useSheetSwipeGesture } from '../hooks/useSheetSwipeGesture';
import { SheetGrabHandle, SheetFullScreenButton } from './SheetGrabHandle';

// The customer's messages live on the server against the account, so they show on any device. Only the signed-in customer sees them.
const LEGACY_SHOWN_KEY = 'np_inbox_shown_v1';
const INBOX_SHOWN_PREFIX = 'np_inbox_shown_v2:';
const REFUSED_SHOWN_PREFIX = 'np_refused_shown_v1:';

const customerKeyOf = (customerNumber?: string | null): string =>
  (customerNumber && customerNumber.trim()) ? customerNumber.trim() : 'guest';

const readSetFromKeys = (keys: string[]): Set<string> => {
  const out = new Set<string>();
  for (const key of keys) {
    try {
      const localRaw = localStorage.getItem(key);
      if (localRaw) {
        const parsed = JSON.parse(localRaw);
        if (Array.isArray(parsed)) parsed.forEach((id) => id && out.add(String(id)));
      }
    } catch { /* ignore */ }
    try {
      const sessRaw = sessionStorage.getItem(key);
      if (sessRaw) {
        const parsed = JSON.parse(sessRaw);
        if (Array.isArray(parsed)) parsed.forEach((id) => id && out.add(String(id)));
      }
    } catch { /* ignore */ }
  }
  return out;
};

const writeSetToKey = (key: string, s: Set<string>) => {
  const list = [...s].slice(-400);
  try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* ignore */ }
  try { sessionStorage.setItem(key, JSON.stringify(list)); } catch { /* ignore */ }
};

const inboxShownKey = (customerKey: string) => `${INBOX_SHOWN_PREFIX}${customerKey}`;
const refusedShownKey = (customerKey: string) => `${REFUSED_SHOWN_PREFIX}${customerKey}`;

const readInboxShown = (customerKey: string): Set<string> =>
  readSetFromKeys([inboxShownKey(customerKey), LEGACY_SHOWN_KEY]);

const writeInboxShown = (customerKey: string, s: Set<string>) =>
  writeSetToKey(inboxShownKey(customerKey), s);

const readRefusedShown = (customerKey: string): Set<string> =>
  readSetFromKeys([refusedShownKey(customerKey)]);

const writeRefusedShown = (customerKey: string, s: Set<string>) =>
  writeSetToKey(refusedShownKey(customerKey), s);

const messageFingerprint = (m: InboxMessage): string => {
  const ids = Array.isArray(m.orderIds) ? [...m.orderIds].filter(Boolean).sort().join(',') : '';
  return `fp::${m.kind}::${ids}::${(m.title || '').trim()}::${(m.text || '').trim()}`;
};

const KIND: Record<InboxMessage['kind'], { icon: React.ReactNode; tile: string; ring: string }> = {
  accepted: { icon: <Truck size={20} />, tile: 'bg-sky-100 text-sky-600 dark:bg-sky-950 dark:text-sky-300', ring: 'border-sky-300 dark:border-sky-800' },
  delivered: { icon: <CheckCircle2 size={20} />, tile: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-300', ring: 'border-emerald-300 dark:border-emerald-800' },
  out_of_stock: { icon: <AlertTriangle size={20} />, tile: 'bg-amber-100 text-amber-600 dark:bg-amber-950 dark:text-amber-300', ring: 'border-amber-300 dark:border-amber-800' },
  rate: { icon: <Star size={20} />, tile: 'bg-amber-100 text-amber-600 dark:bg-amber-950 dark:text-amber-300', ring: 'border-amber-300 dark:border-amber-800' },
  restocked: { icon: <RotateCcw size={20} />, tile: 'bg-violet-100 text-violet-600 dark:bg-violet-950 dark:text-violet-300', ring: 'border-violet-300 dark:border-violet-800' }
};

/** Opens the reviews box for a product in a 'rate' message (the shop screen listens for this). */
const openRateFeedback = (id: string) => {
  if (!id) return;
  queuePendingFeedbackOpen(id, true);
  window.dispatchEvent(new CustomEvent('np-open-feedback', { detail: { productId: id, write: true } }));
};
const RateButton: React.FC<{ m: InboxMessage; after: () => void }> = ({ m, after }) => {
  const { groups, setCurrentScreen } = useStore();
  if (m.kind !== 'rate' || !m.productIds?.length) return null;
  const nameOf = (id: string): string => {
    for (const g of groups || []) {
      const hit = (g.items || []).find((it) => it.id === id);
      if (hit?.name) return hit.name;
    }
    return '';
  };
  if (m.productIds.length === 1) {
    const id = m.productIds[0];
    return (
      <button type="button" data-testid="rate-now" onClick={() => { setCurrentScreen('store'); openRateFeedback(id); after(); }} className="mt-2 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-black cursor-pointer">
        Rate now
      </button>
    );
  }
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {m.productIds.map((id, idx) => {
        const label = nameOf(id);
        return (
          <button
            key={id}
            type="button"
            data-testid={idx === 0 ? 'rate-now' : `rate-now-${idx}`}
            onClick={() => { setCurrentScreen('store'); openRateFeedback(id); after(); }}
            className="px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-black cursor-pointer max-w-[200px] truncate"
          >
            {label ? `Rate ${label}` : `Rate item ${idx + 1}`}
          </button>
        );
      })}
    </div>
  );
};

/** A restock message shows the product itself (photo, name, price). Tapping it opens the order screen for that product, so the customer can order again from here. */
const RestockProduct: React.FC<{ m: InboxMessage; after: () => void }> = ({ m, after }) => {
  const { groups, getEffectivePrice } = useStore();
  if (m.kind !== 'restocked' || !m.productIds?.length) return null;
  const find = (id: string): ProductItem | null => { for (const g of groups || []) { const hit = (g.items || []).find((it) => it.id === id); if (hit) return hit; } return null; };
  return (
    <div className="mt-2 space-y-1.5" data-testid="restock-products">
      {m.productIds.slice(0, 3).map((id) => {
        const it = find(id);
        if (!it) return <p key={id} className="text-[11px] font-bold text-slate-500 dark:text-slate-400">This product is no longer in the shop.</p>;
        const img = (it.imageUrl && it.imageUrl.trim()) || (Array.isArray(it.images) && it.images[0]) || '';
        const out = Boolean(it.isOutOfStock);
        return (
          <button key={id} type="button" disabled={out} data-testid="restock-product"
            onClick={() => { window.dispatchEvent(new CustomEvent('np-order-product', { detail: { productId: id } })); after(); }}
            className={`w-full flex items-center gap-3 p-2 rounded-xl border text-left ${out ? 'opacity-60 border-slate-200 dark:border-slate-700' : 'border-violet-300 dark:border-violet-800 bg-violet-50 dark:bg-violet-950/30 hover:bg-violet-100 dark:hover:bg-violet-950/50 cursor-pointer active:scale-[0.99]'}`}>
            {img ? <img loading="lazy" decoding="async" src={img} alt="" className="w-14 h-14 rounded-lg object-cover shrink-0 bg-slate-100" /> : <span className="w-14 h-14 rounded-lg bg-slate-100 dark:bg-slate-800 shrink-0" />}
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-black text-slate-900 dark:text-white truncate">{it.name}</span>
              <span className="block text-xs font-mono font-bold text-[#1d6eed] dark:text-blue-400">RS: {getEffectivePrice(it.price, it)}/-</span>
              <span className="block text-[11px] font-bold text-violet-700 dark:text-violet-300">{out ? 'Out of stock again' : 'Back in stock · Tap to order now'}</span>
            </span>
            {!out && <span className="shrink-0 px-2.5 py-1.5 rounded-lg bg-violet-600 text-white text-[11px] font-black">Order now</span>}
          </button>
        );
      })}
    </div>
  );
};

const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
};

/** Bell in the shop header with the number of unread messages; opens the list. */
export const InboxBell: React.FC = () => {
  const { currentCustomer, inboxMessages, markInboxRead } = useStore();
  const [open, setOpen] = useState(false);
  const unread = useMemo(() => inboxMessages.filter((m) => !m.readAt), [inboxMessages]);

  const close = () => {
    setOpen(false);
    if (unread.length) markInboxRead(unread.map((m) => m.id));
  };

  const sheetSwipe = useSheetSwipeGesture({
    onClose: close,
    isOpen: open
  });

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        if (unread.length) markInboxRead(unread.map((m) => m.id));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, unread, markInboxRead]);

  if (!currentCustomer?.customerNumber) return null;

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={`Messages${unread.length ? `, ${unread.length} new` : ''}`} title="My messages"
        className="relative w-8 h-8 sm:w-9 sm:h-9 before:content-[''] before:absolute before:-inset-1.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg flex items-center justify-center cursor-pointer shadow-2xs active:scale-95 transition shrink-0">
        <Bell size={15} strokeWidth={2.1} />
        {unread.length > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[15px] h-[15px] px-1 bg-rose-600 text-white text-[11px] leading-none font-mono font-bold rounded-full flex items-center justify-center ring-2 ring-white dark:ring-[#0f172a]">{unread.length > 9 ? '9+' : unread.length}</span>
        )}
      </button>
      {open && createPortal(
        <div className={`fixed inset-0 z-[120] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4 ${sheetSwipe.backdropFullScreenClass}`} onClick={close} role="dialog" aria-modal="true" aria-label="My messages">
          <div
            ref={sheetSwipe.sheetRef}
            data-fullscreen={sheetSwipe.isFullScreen ? 'true' : undefined}
            style={sheetSwipe.sheetStyle}
            className={`w-full sm:max-w-md max-h-[85vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden ${sheetSwipe.dialogFullScreenClass}`}
            onClick={(e) => e.stopPropagation()}
          >
            <SheetGrabHandle
              isFullScreen={sheetSwipe.isFullScreen}
              onToggleFullScreen={sheetSwipe.toggleFullScreen}
              gestureHint={sheetSwipe.gestureHint}
            />
            <div data-sheet-drag-zone="true" className="shrink-0 flex items-center gap-3 px-4 pt-1 pb-3.5 border-b border-slate-100 dark:border-slate-800">
              <span className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950 text-amber-600 dark:text-amber-300 flex items-center justify-center"><Bell size={20} /></span>
              <div className="flex-1 min-w-0">
                <h3 className="text-base font-black text-slate-900 dark:text-white leading-tight">My messages</h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">From the shop, about your orders</p>
              </div>
              <SheetFullScreenButton
                isFullScreen={sheetSwipe.isFullScreen}
                onToggle={sheetSwipe.toggleFullScreen}
                className="w-9 h-9 rounded-full"
              />
              <button type="button" onClick={close} aria-label="Close" className="w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center cursor-pointer"><X size={16} /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-2.5">
              {inboxMessages.length === 0 && <p className="text-center text-sm text-slate-500 dark:text-slate-400 py-10">No messages yet. We will tell you here when something happens with your order.</p>}
              {inboxMessages.map((m) => {
                const k = KIND[m.kind] || KIND.accepted;
                return (
                  <div key={m.id} className={`rounded-2xl border p-3 flex gap-3 ${m.readAt ? 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900' : `${k.ring} bg-slate-50 dark:bg-slate-800/60`}`}>
                    <span className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center ${k.tile}`}>{k.icon}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-2">
                        <p className="text-sm font-black text-slate-900 dark:text-white leading-snug flex-1 min-w-0">{m.title}</p>
                        {!m.readAt && <span className="mt-1 w-2 h-2 rounded-full bg-red-500 shrink-0" aria-label="new" />}
                      </div>
                      <p className="mt-0.5 text-[13px] text-slate-700 dark:text-slate-200 leading-snug whitespace-pre-line break-words">{m.text}</p>
                      <RateButton m={m} after={close} />
                      <RestockProduct m={m} after={close} />
                      <p className="mt-1 text-[11px] font-bold text-slate-400">{ago(m.createdAt)}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      , document.body)}
    </>
  );
};

/** Pop-up for a message the customer has not seen yet (also after clearing the site or signing in on another device). */
export const InboxToaster: React.FC = () => {
  const { currentCustomer, inboxMessages, markInboxRead } = useStore();
  const [queue, setQueue] = useState<InboxMessage[]>([]);
  const activeCustomerKey = customerKeyOf(currentCustomer?.customerNumber);
  const shown = useRef<Set<string>>(readInboxShown(activeCustomerKey));
  const shownForKeyRef = useRef<string>(activeCustomerKey);

  useEffect(() => {
    const key = inboxShownKey(activeCustomerKey);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== key && e.key !== LEGACY_SHOWN_KEY) return;
      const latest = readInboxShown(activeCustomerKey);
      latest.forEach((id) => shown.current.add(id));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [activeCustomerKey]);

  useEffect(() => {
    if (!currentCustomer?.customerNumber) {
      setQueue([]);
      shownForKeyRef.current = 'guest';
      shown.current = new Set();
      return;
    }
    const custKey = customerKeyOf(currentCustomer.customerNumber);
    if (shownForKeyRef.current !== custKey) {
      shownForKeyRef.current = custKey;
      shown.current = readInboxShown(custKey);
      setQueue([]);
    } else {
      // Merge latest persisted IDs across tabs/reloads before deciding what is new
      readInboxShown(custKey).forEach((id) => shown.current.add(id));
    }
    const notified = getNotifiedMap();
    const fresh: InboxMessage[] = [];
    const silent: string[] = [];
    const seenInBatch = new Set<string>();
    for (const m of inboxMessages) {
      const fp = messageFingerprint(m);
      if (m.readAt || shown.current.has(m.id) || shown.current.has(fp) || seenInBatch.has(fp) || m.kind === 'rate') continue; // 'rate' messages wait quietly in the bell (no second pop-up after 'delivered')
      const ids = Array.isArray(m.orderIds) ? m.orderIds.filter(Boolean) : [];
      // accepted / delivered that this browser already announced live: no second pop-up
      if (ids.length > 0 && (
        (m.kind === 'accepted' && ids.every((id) => notified[id]?.dispatched)) ||
        (m.kind === 'delivered' && ids.every((id) => notified[id]?.completed))
      )) {
        silent.push(m.id);
        shown.current.add(m.id);
        shown.current.add(fp);
        continue;
      }
      if (m.kind === 'accepted' || m.kind === 'delivered') {
        markOrdersNotified(ids, m.kind);
      }
      fresh.push(m);
      seenInBatch.add(fp);
      shown.current.add(m.id);
      shown.current.add(fp);
    }
    if (silent.length) markInboxRead(silent);
    if (fresh.length) {
      writeInboxShown(custKey, shown.current);
      setQueue((q) => {
        const existingIds = new Set(q.map((x) => x.id));
        const existingFps = new Set(q.map((x) => messageFingerprint(x)));
        const toAdd = fresh.filter((m) => !existingIds.has(m.id) && !existingFps.has(messageFingerprint(m)));
        return toAdd.length ? [...q, ...toAdd] : q;
      });
    } else if (silent.length) {
      writeInboxShown(custKey, shown.current);
    }
  }, [inboxMessages, currentCustomer?.customerNumber]);

  // while the AI chat or order banner is open the pop-up waits (it would cover them) and shows afterwards
  const [chatOpen, setChatOpen] = useState(false);
  const [bannerOpen, setBannerOpen] = useState(false);
  useEffect(() => {
    const onChat = (e: Event) => setChatOpen(Boolean((e as CustomEvent).detail));
    const onBanner = (e: Event) => setBannerOpen(Boolean((e as CustomEvent).detail));
    window.addEventListener('np-chat-open', onChat);
    window.addEventListener('np-order-banner-open', onBanner);
    return () => {
      window.removeEventListener('np-chat-open', onChat);
      window.removeEventListener('np-order-banner-open', onBanner);
    };
  }, []);

  const current = queue[0];
  const isToastVisible = Boolean(current && !chatOpen && !bannerOpen);
  const headerTopPx = useHeaderToastOffset(isToastVisible);

  useEffect(() => {
    try { window.dispatchEvent(new CustomEvent('np-inbox-toast-open', { detail: isToastVisible })); } catch { /* ignore */ }
    return () => {
      try { window.dispatchEvent(new CustomEvent('np-inbox-toast-open', { detail: false })); } catch { /* ignore */ }
    };
  }, [isToastVisible]);

  useEffect(() => {
    if (!current || chatOpen || bannerOpen) return;
    const t = setTimeout(() => setQueue((q) => q.filter((x) => x.id !== current.id)), 14000); // stays unread in the bell
    return () => clearTimeout(t);
  }, [current?.id, chatOpen, bannerOpen]);

  if (!isToastVisible || !current || typeof document === 'undefined') return null;
  const k = KIND[current.kind] || KIND.accepted;
  const dismiss = () => {
    markInboxRead([current.id]);
    setQueue((q) => q.filter((x) => x.id !== current.id));
  };
  return createPortal(
    <div
      style={{ top: `${headerTopPx}px` }}
      className="fixed inset-x-3 sm:inset-x-0 z-[105] flex justify-center pointer-events-none sm:px-3"
    >
      <div
        role="alert"
        aria-live="assertive"
        className="pointer-events-auto max-w-md w-full bg-white/95 dark:bg-slate-900/95 text-slate-900 dark:text-slate-100 backdrop-blur-md rounded-2xl shadow-[0_14px_34px_-10px_rgba(15,23,42,0.24)] dark:shadow-[0_18px_40px_-10px_rgba(0,0,0,0.65)] border border-slate-200/90 dark:border-slate-700/80 p-3.5 flex items-start gap-3 animate-in slide-in-from-top-2 fade-in duration-150"
      >
        <span aria-hidden="true" className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center ${k.tile}`}>
          {k.icon}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-900 dark:text-white leading-snug">{current.title}</p>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 leading-snug break-words">{current.text}</p>
          <RateButton m={current} after={dismiss} />
          <RestockProduct m={current} after={dismiss} />
          {queue.length > 1 && (
            <p className="mt-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              +{queue.length - 1} more in Messages
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss"
          className="self-start min-w-8 min-h-8 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
        >
          <X size={15} />
        </button>
      </div>
    </div>,
    document.body
  );
};


/** Tells the customer, in words, when the shop could not change an order (for example cancelling one that was already accepted). */
export const OrderRefusedToast: React.FC = () => {
  const { currentCustomer } = useStore();
  const [msg, setMsg] = useState<string | null>(null);
  const topBusy = useTopBannerBusy();
  const headerTopPx = useHeaderToastOffset(Boolean(msg));
  const activeCustomerKeyRef = useRef<string>(customerKeyOf(currentCustomer?.customerNumber));
  activeCustomerKeyRef.current = customerKeyOf(currentCustomer?.customerNumber);
  const shownRefusedRef = useRef<Set<string>>(readRefusedShown(activeCustomerKeyRef.current));
  const shownRefusedKeyRef = useRef<string>(activeCustomerKeyRef.current);

  useEffect(() => {
    const custKey = customerKeyOf(currentCustomer?.customerNumber);
    if (shownRefusedKeyRef.current !== custKey) {
      shownRefusedKeyRef.current = custKey;
      shownRefusedRef.current = readRefusedShown(custKey);
    }
    const storageKey = refusedShownKey(custKey);
    const onStorage = (e: StorageEvent) => {
      if (e.key !== storageKey) return;
      readRefusedShown(custKey).forEach((k) => shownRefusedRef.current.add(k));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [currentCustomer?.customerNumber]);

  useEffect(() => {
    let t: number | undefined;
    let tick: number | undefined;
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      const until = Number(d.until) || 0;
      if (until > Date.now()) {
        // waiting between two orders: a live countdown (5 second left, 4 second left ...)
        window.clearTimeout(t);
        window.clearInterval(tick);
        const show = () => {
          const left = Math.ceil((until - Date.now()) / 1000);
          if (left <= 0) { window.clearInterval(tick); setMsg(null); return; }
          setMsg(`Next order in: ${left} second${left === 1 ? '' : 's'} left`);
        };
        show();
        tick = window.setInterval(show, 250);
        return;
      }

      const nextMsg = String(d.message || 'The shop could not change this order.').trim();
      const eventCustKey = customerKeyOf(
        typeof d.customerKey === 'string' && d.customerKey.trim()
          ? d.customerKey
          : activeCustomerKeyRef.current
      );
      const dedupeKey = `${eventCustKey}::${d.id ? String(d.id).trim() : 'msg'}::${nextMsg}`;
      const persisted = eventCustKey === shownRefusedKeyRef.current
        ? shownRefusedRef.current
        : readRefusedShown(eventCustKey);
      readRefusedShown(eventCustKey).forEach((k) => persisted.add(k));

      // Strict once-per-customer rule: ignore duplicates completely so the toast never repeats or extends its timer
      if (persisted.has(dedupeKey)) return;
      persisted.add(dedupeKey);
      writeRefusedShown(eventCustKey, persisted);
      if (eventCustKey === shownRefusedKeyRef.current) {
        shownRefusedRef.current = persisted;
      }

      window.clearTimeout(t);
      window.clearInterval(tick);
      setMsg(nextMsg);
      t = window.setTimeout(() => setMsg(null), 6000);
    };
    window.addEventListener('np-order-refused', on);
    return () => { window.removeEventListener('np-order-refused', on); window.clearTimeout(t); window.clearInterval(tick); };
  }, []);

  if (!msg || typeof document === 'undefined') return null;
  const isCooldown = msg.startsWith('Next order');
  return createPortal(
    <div
      role="alert"
      style={{ top: `${topBusy ? headerTopPx + 104 : headerTopPx}px` }}
      className="fixed inset-x-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-sm z-[320] rounded-2xl bg-white/95 dark:bg-slate-900/95 text-slate-900 dark:text-slate-100 border border-slate-200/90 dark:border-slate-700/80 shadow-[0_14px_34px_-10px_rgba(15,23,42,0.24)] dark:shadow-[0_18px_40px_-10px_rgba(0,0,0,0.65)] backdrop-blur-md px-3.5 py-2.5 flex items-center gap-3 cursor-pointer animate-in slide-in-from-top-2 fade-in duration-150"
      onClick={() => setMsg(null)}
    >
      <div
        aria-hidden="true"
        className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
          isCooldown
            ? 'bg-sky-50 dark:bg-sky-950/70 text-sky-600 dark:text-sky-400'
            : 'bg-amber-50 dark:bg-amber-950/70 text-amber-600 dark:text-amber-400'
        }`}
      >
        {isCooldown ? <Clock size={16} strokeWidth={2.2} /> : <AlertTriangle size={16} strokeWidth={2.2} />}
      </div>
      <span className="flex-1 min-w-0 text-xs font-semibold leading-snug tabular-nums">{msg}</span>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={(e) => { e.stopPropagation(); setMsg(null); }}
        className="min-w-8 min-h-8 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
      >
        <X size={14} />
      </button>
    </div>,
    document.body
  );
};
