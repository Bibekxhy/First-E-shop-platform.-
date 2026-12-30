import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Timer, X, AlertCircle, Tag } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import {
  categorySaleEndingSoon,
  categorySaleLabel,
  categorySaleLive,
  formatSaleCountdown
} from '../utils/pricing';
import { saleThemeById } from '../data/saleThemes';

export interface StickySaleBarProps {
  onSaleOnly: boolean;
  onSaleCount: number;
  onOpenSaleFilter: () => void;
}

const DISMISSED_SALE_KEY = 'np_sticky_sale_dismissed_v1';
const readDismissedSaleKey = (): string => {
  try {
    return localStorage.getItem(DISMISSED_SALE_KEY) || sessionStorage.getItem(DISMISSED_SALE_KEY) || '';
  } catch {
    return '';
  }
};
const writeDismissedSaleKey = (key: string) => {
  try { localStorage.setItem(DISMISSED_SALE_KEY, key); } catch { /* ignore */ }
  try { sessionStorage.setItem(DISMISSED_SALE_KEY, key); } catch { /* ignore */ }
};

/**
 * Slim (36px), dismissible top countdown strip rendered out of document flow (position: fixed)
 * so showing/hiding it never shifts page layout or triggers scroll-jitter oscillation loops.
 */
export const StickySaleBar: React.FC<StickySaleBarProps> = ({
  onSaleOnly,
  onSaleCount,
  onOpenSaleFilter
}) => {
  const { settings } = useStore();
  const sale = settings.categorySale;
  const [now, setNow] = useState(() => Date.now());
  const [scrolledPast, setScrolledPast] = useState(false);
  const [topOffset, setTopOffset] = useState(56);
  const [dismissedKey, setDismissedKey] = useState<string>(() => readDismissedSaleKey());

  const saleLive = categorySaleLive(sale, now);
  const storeDiscountActive = !saleLive && Boolean(settings.isDiscountActive && Number(settings.discountPercent ?? 0) > 0);
  const active = saleLive || storeDiscountActive;
  const endingSoon = categorySaleEndingSoon(sale, now);
  const campaignKey = saleLive
    ? `${sale?.startedAt || 0}:${sale?.endsAt || 0}:${sale?.salePrice || 0}:${sale?.discountPercent || 0}`
    : `store:${settings.discountPercent || 0}`;

  const dismissSaleBar = () => {
    setDismissedKey(campaignKey);
    writeDismissedSaleKey(campaignKey);
  };

  useEffect(() => {
    if (!saleLive || !sale?.endsAt) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [saleLive, sale?.endsAt]);

  useEffect(() => {
    if (!active) {
      setScrolledPast(false);
      return;
    }

    let rafId = 0;
    const evaluate = () => {
      rafId = 0;
      const header = document.querySelector('header');
      const headerBottom = header ? Math.max(44, Math.min(110, Math.round(header.getBoundingClientRect().bottom))) : 56;
      setTopOffset((prev) => (Math.abs(prev - headerBottom) > 1 ? headerBottom : prev));

      const banner = document.getElementById('storefront-sale-banner');
      if (banner) {
        const rect = banner.getBoundingClientRect();
        // Hysteresis thresholds prevent any rapid show/hide oscillation near the boundary
        setScrolledPast((prev) => {
          if (!prev) return rect.bottom < headerBottom - 16;
          return rect.bottom < headerBottom + 24;
        });
      } else {
        setScrolledPast((prev) => {
          if (!prev) return window.scrollY > 220;
          return window.scrollY > 170;
        });
      }
    };

    const schedule = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(evaluate);
    };

    evaluate();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [active]);

  if (!active || !scrolledPast || dismissedKey === campaignKey) return null;

  const theme = saleThemeById(sale?.themeId);
  let headline = '';
  if (saleLive && sale) {
    const { big, small } = categorySaleLabel(sale);
    headline = small === 'ONLY' ? `Rs. ${big} Only` : `${big} Off`;
  } else {
    headline = `${Math.floor(Number(settings.discountPercent || 0))}% Off Storewide`;
  }
  const timeLeft = saleLive && sale?.endsAt ? formatSaleCountdown(sale.endsAt - now) : '';

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="region"
      aria-label="Active sale countdown bar"
      data-testid="sticky-sale-bar"
      style={{
        top: `${topOffset}px`,
        backgroundColor: endingSoon ? undefined : theme.ambience.accentHex
      }}
      className={`fixed inset-x-0 z-40 h-9 text-white shadow-md ${
        endingSoon ? 'bg-rose-700' : ''
      }`}
    >
      <div className="w-full max-w-2xl sm:max-w-3xl lg:max-w-5xl xl:max-w-6xl 2xl:max-w-7xl mx-auto px-3 sm:px-4 h-full flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 text-xs font-semibold">
          <span className="inline-flex items-center gap-1 font-bold whitespace-nowrap shrink-0">
            {endingSoon ? <AlertCircle size={13} aria-hidden="true" /> : <Tag size={12} aria-hidden="true" />}
            <span>{endingSoon ? 'Ending Soon' : 'Sale Live'}</span>
          </span>
          <span className="opacity-60" aria-hidden="true">·</span>
          <span className="font-extrabold tabular-nums truncate">{headline}</span>
          {timeLeft && (
            <>
              <span className="opacity-60 hidden min-[380px]:inline" aria-hidden="true">·</span>
              <span className="hidden min-[380px]:inline-flex items-center gap-1 font-mono font-bold tabular-nums whitespace-nowrap shrink-0 text-amber-200">
                <Timer size={11} aria-hidden="true" />
                {timeLeft}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onSaleCount > 0 && !onSaleOnly && (
            <button
              type="button"
              onClick={onOpenSaleFilter}
              className="px-2.5 py-1 rounded-md bg-white/20 hover:bg-white/30 text-white text-[11px] font-bold whitespace-nowrap cursor-pointer transition-colors"
            >
              On Sale ({onSaleCount})
            </button>
          )}
          <button
            type="button"
            onClick={dismissSaleBar}
            aria-label="Dismiss sale bar"
            className="p-1 rounded-md hover:bg-white/20 text-white/90 hover:text-white cursor-pointer transition-colors"
          >
            <X size={14} />
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
