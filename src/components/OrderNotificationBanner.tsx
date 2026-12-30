import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from '../context/StoreContext';
import {
  InAppNotification,
  subscribeInAppNotification,
  getNotificationPermission,
  requestNotificationPermission,
  isNotificationSupported,
  syncPushSubscription,
  registerNotificationWorker,
  isInsideFrame
} from '../utils/orderNotifications';
import { useHeaderToastOffset } from '../hooks/useHeaderToastOffset';
import { Truck, CheckCircle2, Bell, X, ChevronRight, AlertTriangle } from 'lucide-react';

// We ask only ONCE per device/session. After the shopper has answered (or closed our question) we never show it again.
const ASKED_KEY = 'np_notif_asked_v1';
let sessionAskedFallback = false;
const hasAsked = (): boolean => {
  if (sessionAskedFallback) return true;
  try {
    if (localStorage.getItem(ASKED_KEY) === '1') return true;
    if (sessionStorage.getItem(ASKED_KEY) === '1') return true;
  } catch { /* ignore */ }
  return false;
};
const markAsked = () => {
  sessionAskedFallback = true;
  try { localStorage.setItem(ASKED_KEY, '1'); } catch { /* ignore */ }
  try { sessionStorage.setItem(ASKED_KEY, '1'); } catch { /* ignore */ }
};

export const OrderNotificationBanner: React.FC = () => {
  const { setIsCustomerOrdersOpen, currentCustomer, activePortal } = useStore();
  const [notification, setNotification] = useState<InAppNotification | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() => getNotificationPermission());
  const [showPromptBanner, setShowPromptBanner] = useState(false);
  const [askNote, setAskNote] = useState('');
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const askNoteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isIOS = typeof window !== 'undefined' && /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as any).MSStream;
  const isStandalone = typeof window !== 'undefined' && (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as any).standalone === true
  );

  useEffect(() => {
    setPermission(getNotificationPermission());
    void registerNotificationWorker();

    // If notifications get allowed/blocked somewhere else (browser settings, another tab), follow it - never ask again
    let permStatus: PermissionStatus | null = null;
    const onPermChange = () => setPermission(getNotificationPermission());
    try {
      navigator.permissions?.query({ name: 'notifications' as PermissionName }).then((st) => {
        permStatus = st; st.addEventListener('change', onPermChange);
      }).catch(() => { /* not supported: we simply re-read on next load */ });
    } catch { /* ignore */ }

    const unsubscribe = subscribeInAppNotification((notif) => {
      if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
      setNotification(notif);
      // Auto dismiss after 7.5 seconds
      dismissTimerRef.current = setTimeout(() => {
        dismissTimerRef.current = null;
        setNotification((curr) => (curr?.id === notif.id ? null : curr));
      }, 7500);
    });

    return () => {
      unsubscribe();
      if (dismissTimerRef.current) { clearTimeout(dismissTimerRef.current); dismissTimerRef.current = null; }
      if (askNoteTimerRef.current) { clearTimeout(askNoteTimerRef.current); askNoteTimerRef.current = null; }
      permStatus?.removeEventListener('change', onPermChange);
    };
  }, []);

  // Re-sync push subscription on sign-in if permission is already granted
  useEffect(() => {
    if (currentCustomer && isNotificationSupported() && getNotificationPermission() === 'granted') {
      syncPushSubscription();
    }
  }, [currentCustomer]);

  // Coordinate top-of-screen space so InboxToaster/OrderRefusedToast never stack directly over this banner
  useEffect(() => {
    const active = Boolean(notification || askNote || showPromptBanner);
    try {
      window.dispatchEvent(new CustomEvent('np-order-banner-open', { detail: active }));
    } catch { /* ignore */ }
    return () => {
      try {
        window.dispatchEvent(new CustomEvent('np-order-banner-open', { detail: false }));
      } catch { /* ignore */ }
    };
  }, [notification, askNote, showPromptBanner]);

  // Ask once per device when notifications can actually be requested (never nag inside embedded preview iframes)
  useEffect(() => {
    setShowPromptBanner(
      !isInsideFrame() &&
      isNotificationSupported() &&
      permission === 'default' &&
      !hasAsked() &&
      activePortal !== 'owner' &&
      activePortal !== 'service'
    );
  }, [permission, activePortal]);

  const handleRequestPermission = async () => {
    const res = await requestNotificationPermission();
    setPermission(res);
    markAsked();
    setShowPromptBanner(false);
    if (res === 'granted') { setAskNote(''); void syncPushSubscription(); return; }
    // the browser did not turn it on: tell the customer why instead of silently staying "off"
    setAskNote(
      res === 'denied'
        ? 'Notifications are blocked for this site. Tap the lock icon next to the web address, open Site settings and set Notifications to Allow.'
        : isInsideFrame()
          ? 'The browser will not ask inside this preview window. Open the shop link in its own browser tab and tap Allow again.'
          : 'The browser did not turn notifications on. Tap Allow again and choose Allow in the browser question.'
    );
    if (askNoteTimerRef.current) clearTimeout(askNoteTimerRef.current);
    askNoteTimerRef.current = setTimeout(() => {
      askNoteTimerRef.current = null;
      setAskNote('');
    }, 9000);
  };

  const hasAnyBanner = Boolean(notification || askNote || showPromptBanner);
  const headerTopPx = useHeaderToastOffset(hasAnyBanner);

  if (!hasAnyBanner || typeof document === 'undefined') return null;

  return createPortal(
    <div
      style={{ top: `${headerTopPx}px` }}
      className="fixed inset-x-3 sm:inset-x-0 z-[100] flex flex-col items-center pointer-events-none sm:px-3 gap-2"
    >
      {/* 1. Live Order Lifecycle Toast (Dispatch or Completed) */}
      {notification && (
        <div
          role="alert"
          aria-live="assertive"
          className="pointer-events-auto max-w-md w-full bg-white/95 dark:bg-slate-900/95 text-slate-900 dark:text-slate-100 rounded-2xl shadow-[0_14px_34px_-10px_rgba(15,23,42,0.24)] dark:shadow-[0_18px_40px_-10px_rgba(0,0,0,0.65)] border border-slate-200/90 dark:border-slate-700/80 backdrop-blur-md p-3.5 animate-in slide-in-from-top-2 fade-in duration-150 flex items-start gap-3"
        >
          {/* Left Icon Tile */}
          <div
            aria-hidden="true"
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              notification.type === 'dispatch'
                ? 'bg-sky-50 dark:bg-sky-950/70 text-sky-600 dark:text-sky-400'
                : 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {notification.type === 'dispatch' ? (
              <Truck className="w-5 h-5" strokeWidth={2.1} />
            ) : (
              <CheckCircle2 className="w-5 h-5" strokeWidth={2.1} />
            )}
          </div>

          {/* Center Message */}
          <div className="flex-1 min-w-0">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-white leading-snug">
              {notification.title}
            </h4>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">
              {notification.body}
            </p>
            <div className="mt-2.5 flex items-center">
              <button
                type="button"
                onClick={() => {
                  setNotification(null);
                  setIsCustomerOrdersOpen(true);
                }}
                className="min-h-8 px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold transition-all inline-flex items-center gap-1 cursor-pointer active:scale-[0.98] whitespace-nowrap"
              >
                <span>View Orders</span>
                <ChevronRight size={13} />
              </button>
            </div>
          </div>

          {/* Close × */}
          <button
            type="button"
            onClick={() => setNotification(null)}
            className="min-w-8 min-h-8 inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer shrink-0 transition-colors"
            aria-label="Close notification"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* 2. Permission Blocked / Browser Hint Note */}
      {askNote && !notification && (
        <div
          role="alert"
          className="pointer-events-auto max-w-md w-full bg-amber-50/98 dark:bg-amber-950/95 text-amber-900 dark:text-amber-100 border border-amber-200 dark:border-amber-800/80 backdrop-blur-md rounded-2xl shadow-[0_14px_34px_-10px_rgba(15,23,42,0.2)] p-3 text-xs font-medium leading-snug flex items-start gap-2.5 animate-in slide-in-from-top-2 fade-in duration-150"
        >
          <div
            aria-hidden="true"
            className="w-8 h-8 rounded-xl bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0"
          >
            <AlertTriangle size={15} strokeWidth={2.2} />
          </div>
          <span className="flex-1 min-w-0 pt-0.5">{askNote}</span>
          <button
            type="button"
            onClick={() => {
              if (askNoteTimerRef.current) { clearTimeout(askNoteTimerRef.current); askNoteTimerRef.current = null; }
              setAskNote('');
            }}
            className="min-w-8 min-h-8 inline-flex items-center justify-center text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/60 rounded-lg cursor-pointer shrink-0 transition-colors"
            aria-label="Dismiss notification note"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* 3. Site Notification Permission Request Banner */}
      {showPromptBanner && !notification && (
        <div
          role="status"
          className="pointer-events-auto max-w-md w-full bg-white/95 dark:bg-slate-900/95 text-slate-900 dark:text-slate-100 backdrop-blur-md rounded-2xl shadow-[0_14px_34px_-10px_rgba(15,23,42,0.24)] dark:shadow-[0_18px_40px_-10px_rgba(0,0,0,0.65)] border border-slate-200/90 dark:border-slate-700/80 px-3.5 py-2.5 animate-in slide-in-from-top-2 fade-in duration-150 flex items-center gap-3"
        >
          <div
            aria-hidden="true"
            className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/70 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0"
          >
            <Bell className="w-4 h-4" strokeWidth={2.2} />
          </div>

          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-slate-900 dark:text-white leading-tight">
              Order alerts
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-tight mt-0.5">
              Get notified when your order is accepted or delivered.
            </p>
            {isIOS && !isStandalone && (
              <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1 font-medium leading-tight">
                On iPhone, add this shop to your Home Screen first.
              </p>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleRequestPermission}
              className="min-h-9 px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-semibold cursor-pointer transition-all active:scale-[0.98] whitespace-nowrap"
            >
              Allow
            </button>
            <button
              type="button"
              onClick={() => { markAsked(); setShowPromptBanner(false); }}
              className="min-w-8 min-h-8 inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer transition-colors"
              aria-label="Not now"
              title="Not now"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}
    </div>,
    document.body
  );
};
