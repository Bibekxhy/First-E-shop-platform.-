import React, { useEffect, useRef, useState } from 'react';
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
import { Truck, CheckCircle2, Bell, X, ChevronRight } from 'lucide-react';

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

  return (
    <div className="fixed top-3 inset-x-0 z-[100] flex flex-col items-center pointer-events-none px-3 gap-2">
      {/* 1. Live Order Lifecycle Toast (Dispatch or Completed) */}
      {notification && (
        <div
          role="alert"
          aria-live="assertive"
          className="pointer-events-auto max-w-md w-full bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border-2 border-emerald-500/80 dark:border-emerald-500/60 p-3.5 sm:p-4 animate-in slide-in-from-top-4 fade-in duration-300 flex items-start justify-between gap-3"
        >
          {/* Left Icon Badge */}
          <div
            className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 shadow-sm ${
              notification.type === 'dispatch'
                ? 'bg-sky-100 dark:bg-sky-950/80 text-sky-600 dark:text-sky-300'
                : 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-600 dark:text-emerald-300'
            }`}
          >
            {notification.type === 'dispatch' ? (
              <Truck className="w-6 h-6" />
            ) : (
              <CheckCircle2 className="w-6 h-6" />
            )}
          </div>

          {/* Center Message */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <h4 className="text-sm font-black text-slate-900 dark:text-white tracking-tight">
                {notification.title}
              </h4>
              <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 uppercase">
                Live Update
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">
              {notification.body}
            </p>
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setNotification(null);
                  setIsCustomerOrdersOpen(true);
                }}
                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-colors flex items-center gap-1 cursor-pointer shadow-xs active:scale-95"
              >
                <span>View Orders</span>
                <ChevronRight size={13} />
              </button>
              <button
                type="button"
                onClick={() => setNotification(null)}
                className="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer px-1 py-0.5"
              >
                Dismiss
              </button>
            </div>
          </div>

          {/* Close × */}
          <button
            type="button"
            onClick={() => setNotification(null)}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-md cursor-pointer"
            aria-label="Close notification"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {askNote && !notification && (
        <div role="alert" className="pointer-events-auto max-w-md w-full bg-amber-50 text-amber-900 border border-amber-300 rounded-2xl shadow-lg p-3 text-[11px] font-semibold leading-snug flex items-start gap-2">
          <span className="flex-1">{askNote}</span>
          <button
            type="button"
            onClick={() => {
              if (askNoteTimerRef.current) { clearTimeout(askNoteTimerRef.current); askNoteTimerRef.current = null; }
              setAskNote('');
            }}
            className="text-amber-700 hover:text-amber-950 p-0.5 rounded cursor-pointer shrink-0"
            aria-label="Dismiss notification note"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* 2. Site Notification Permission Request Banner (Allow only) */}
      {showPromptBanner && !notification && (
        <div
          role="status"
          className="pointer-events-auto max-w-md w-full bg-slate-900/95 dark:bg-slate-950/95 text-white backdrop-blur-md rounded-2xl shadow-xl border border-slate-700/80 p-3 sm:p-3.5 animate-in slide-in-from-top-2 fade-in duration-200 flex items-center justify-between gap-3"
        >
          <div className="w-9 h-9 rounded-xl bg-rose-500/20 text-rose-400 flex items-center justify-center shrink-0">
            <Bell className="w-5 h-5" />
          </div>

          <div className="flex-1 min-w-0">
            <p className="text-xs font-bold text-white tracking-tight">
              Allow notifications?
            </p>
            <p className="text-[11px] text-slate-300 leading-tight">
              We will tell you when your order is accepted and when it is completed.
            </p>
            {isIOS && !isStandalone && (
              <p className="text-[11px] text-amber-300 mt-1 font-medium leading-tight">
                To get notifications on iPhone, add this shop to your Home Screen
              </p>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleRequestPermission}
              className="px-3 py-1.5 bg-rose-500 hover:bg-rose-600 text-white rounded-xl text-xs font-extrabold cursor-pointer transition-all shadow-xs active:scale-95"
            >
              Allow
            </button>
            <button
              type="button"
              onClick={() => { markAsked(); setShowPromptBanner(false); }}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg cursor-pointer"
              aria-label="Not now"
              title="Not now"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
