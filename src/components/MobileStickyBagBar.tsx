import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ShoppingBag } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { resolveBagEntries, useShoppingBag } from '../utils/shoppingBag';
import { BAG_LANDED_EVENT } from '../utils/flyToBag';
import {
  isWorldBlastRunningFast,
  subscribeWorldBlastRunning
} from '../utils/worldFxBridge';
import { RollingNumber } from './CraftMotionPrimitives';

interface MobileStickyBagBarProps {
  /** Hide whenever a modal or drawer is covering the screen */
  hidden?: boolean;
}

/**
 * Slim thumb-zone floating Shopping Bag bar shown strictly when a signed-in
 * customer has 1+ in-stock items in their bag. Keeps sticky height compact
 * (~54px) and hides automatically during modals or Grid 4 blast transitions.
 */
export const MobileStickyBagBar: React.FC<MobileStickyBagBarProps> = ({
  hidden = false
}) => {
  const {
    groups,
    settings,
    currentScreen,
    activePortal,
    isCustomerAuthenticated,
    getPriceInfo,
    setIsCustomerOrdersOpen
  } = useStore();

  const rawEntries = useShoppingBag();
  const [blastRunning, setBlastRunning] = useState<boolean>(() => isWorldBlastRunningFast());
  const [fullViewOpen, setFullViewOpen] = useState<boolean>(false);
  const [pulseTick, setPulseTick] = useState<number>(0);
  const prevUnitsRef = useRef<number>(0);

  useEffect(() => {
    const unsub = subscribeWorldBlastRunning((running) => {
      setBlastRunning(running);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined' || !document.body) return;
    const sync = () => {
      setFullViewOpen(document.body.dataset.npFullViewOpen === 'true');
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ['data-np-full-view-open']
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onLanded = () => setPulseTick((n) => n + 1);
    window.addEventListener(BAG_LANDED_EVENT, onLanded);
    return () => window.removeEventListener(BAG_LANDED_EVENT, onLanded);
  }, []);

  const isCustomerStore =
    currentScreen === 'store' &&
    activePortal === 'customer' &&
    isCustomerAuthenticated;

  const resolvedEntries = useMemo(
    () =>
      isCustomerStore && rawEntries.length > 0
        ? resolveBagEntries(rawEntries, groups, getPriceInfo, settings?.categorySale)
        : [],
    [isCustomerStore, rawEntries, groups, getPriceInfo, settings?.categorySale]
  );

  const summary = useMemo(() => {
    let totalUnits = 0;
    let subtotal = 0;
    let savings = 0;
    for (const entry of resolvedEntries) {
      if (entry.isOutOfStock) continue;
      const qty =
        entry.availableStock !== null && entry.availableStock > 0
          ? Math.min(entry.quantity, entry.availableStock)
          : entry.quantity;
      totalUnits += qty;
      subtotal += entry.lineTotal;
      if (entry.onSale && entry.liveOriginalPrice > entry.liveUnitPrice) {
        savings += (entry.liveOriginalPrice - entry.liveUnitPrice) * qty;
      }
    }
    return { totalUnits, subtotal, savings };
  }, [resolvedEntries]);

  useEffect(() => {
    if (summary.totalUnits > prevUnitsRef.current) {
      setPulseTick((n) => n + 1);
    }
    prevUnitsRef.current = summary.totalUnits;
  }, [summary.totalUnits]);

  const isBarVisible = Boolean(
    isCustomerStore && summary.totalUnits > 0 && !hidden && !blastRunning && !fullViewOpen
  );

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    document.body.dataset.npStickyBagVisible = isBarVisible ? 'true' : 'false';
    try {
      window.dispatchEvent(new CustomEvent('np-sticky-bag-visible', { detail: isBarVisible }));
    } catch { /* ignore */ }
    return () => {
      document.body.dataset.npStickyBagVisible = 'false';
      try {
        window.dispatchEvent(new CustomEvent('np-sticky-bag-visible', { detail: false }));
      } catch { /* ignore */ }
    };
  }, [isBarVisible]);

  if (!isBarVisible) {
    return null;
  }

  return (
    <div
      data-testid="mobile-sticky-bag-bar"
      className="fixed bottom-3 inset-x-3 sm:left-auto sm:right-5 sm:bottom-5 sm:w-auto sm:min-w-[330px] sm:max-w-[400px] z-[38] pointer-events-none"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div
        key={`sticky-bag-pulse-${pulseTick}`}
        className={`pointer-events-auto flex items-center justify-between gap-3 h-[54px] pl-3.5 pr-2 rounded-2xl bg-slate-900/95 dark:bg-slate-900/95 text-white border border-white/15 shadow-xl shadow-slate-950/35 backdrop-blur-md transition-transform ${
          pulseTick > 0 ? 'animate-in zoom-in-95 duration-200' : 'animate-in slide-in-from-bottom-4 duration-200'
        }`}
      >
        <button
          type="button"
          onClick={() => setIsCustomerOrdersOpen(true)}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left py-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 rounded-xl"
          aria-label={`Open shopping bag with ${summary.totalUnits} ${summary.totalUnits === 1 ? 'item' : 'items'}, subtotal Rs. ${summary.subtotal.toLocaleString()}`}
        >
          <span className="w-9 h-9 rounded-xl bg-white/12 flex items-center justify-center shrink-0">
            <ShoppingBag size={17} className="text-white" aria-hidden="true" />
          </span>

          <div className="min-w-0 flex flex-col leading-tight">
            <div className="flex items-center gap-1.5 text-[13px] font-bold tabular-nums text-white truncate">
              <span>
                {summary.totalUnits} {summary.totalUnits === 1 ? 'item' : 'items'}
              </span>
              <span aria-hidden="true" className="text-white/45">
                ·
              </span>
              <span>
                Rs. <RollingNumber value={summary.subtotal} />
              </span>
            </div>
            <span className="text-[11px] text-slate-300 truncate tabular-nums">
              {summary.savings > 0
                ? `Saving Rs. ${summary.savings.toLocaleString()}`
                : 'Ready to checkout'}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setIsCustomerOrdersOpen(true)}
          data-testid="mobile-sticky-bag-checkout-btn"
          className="min-h-[40px] px-4 rounded-xl bg-[#1d6eed] hover:bg-[#1558c7] text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap shadow-xs transition-all cursor-pointer active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <span>Checkout</span>
          <ArrowRight size={15} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};
