import React, { useEffect, useState } from 'react';
import { Timer, CalendarClock, AlertCircle, Tag } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import {
  categorySaleEndingSoon,
  categorySaleLabel,
  categorySaleLive,
  categorySaleScheduled,
  formatSaleCountdown
} from '../utils/pricing';
import { saleThemeById } from '../data/saleThemes';
import { SaleBoard, SaleBoardStyles } from './SaleBoard';

export interface SaleBannerProps {
  onSaleOnly?: boolean;
  onSaleCount?: number;
  onOpenSaleFilter?: () => void;
}

/**
 * Adaptive Category Sale banner shown at the top of the storefront.
 * Supports live sales, <2h "Ending Soon" urgency state, scheduled upcoming teasers,
 * one-tap category jump buttons (single or multi-category), and an "On Sale" filter action.
 */
export const SaleBanner: React.FC<SaleBannerProps> = ({
  onSaleOnly = false,
  onSaleCount = 0,
  onOpenSaleFilter
}) => {
  const { settings, categories, selectedCategory, setSelectedCategory, setSelectedSubcategory } = useStore();
  const rootRef = React.useRef<HTMLElement>(null);
  const sale = settings.categorySale;
  const [now, setNow] = useState(() => Date.now());

  const saleLive = categorySaleLive(sale, now);
  const saleUpcoming = !saleLive && categorySaleScheduled(sale, now);
  const endingSoon = categorySaleEndingSoon(sale, now);
  const timed = Boolean((saleLive && sale?.endsAt) || (saleUpcoming && sale?.startsAt));

  useEffect(() => {
    if (!timed) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [timed]);

  let big = '';
  let small = '';
  let caption = '';
  const targetCategories =
    (saleLive || saleUpcoming) && sale && !sale.allCategories && Array.isArray(sale.categoryIds)
      ? sale.categoryIds
          .map((id) => categories.find((c) => c.id === id))
          .filter((c): c is NonNullable<typeof c> => Boolean(c))
      : [];

  if ((saleLive || saleUpcoming) && sale) {
    ({ big, small } = categorySaleLabel(sale));
    if (!sale.allCategories) {
      const names = targetCategories.map((c) => {
        const subs = sale.subcategoryMap?.[c.id];
        return subs && subs.length > 0 ? `${c.name} (${subs.join(', ')})` : c.name;
      });
      if (names.length) caption = names.join(', ');
    } else {
      caption = 'All categories';
    }
  } else if (settings.isDiscountActive && Number(settings.discountPercent ?? 0) > 0) {
    big = `${Math.floor(Number(settings.discountPercent))}%`;
    small = 'OFF';
    caption = 'Whole store';
  }
  if (!big) return null;

  const scrollToProducts = () => {
    window.setTimeout(() => {
      const grid = document.querySelector('[data-testid="customer-product-grid"]');
      if (grid) grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
      else rootRef.current?.nextElementSibling?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const openCategory = (catId: string) => {
    const subs = sale?.subcategoryMap?.[catId];
    setSelectedCategory(catId as any);
    setSelectedSubcategory(subs && subs.length === 1 ? subs[0] : 'all');
    scrollToProducts();
  };

  const handleViewAllSale = () => {
    if (onOpenSaleFilter) {
      onOpenSaleFilter();
    } else {
      setSelectedCategory('all');
      setSelectedSubcategory('all');
    }
    scrollToProducts();
  };

  const singleCat = targetCategories.length === 1 ? targetCategories[0] : undefined;
  const theme = saleThemeById(sale?.themeId);
  const leftText =
    saleUpcoming && sale?.startsAt
      ? `Starts in ${formatSaleCountdown(sale.startsAt - now)}`
      : saleLive && sale?.endsAt
      ? `Ends in ${formatSaleCountdown(sale.endsAt - now)}`
      : '';

  const isFixedPrice = Boolean((saleLive || saleUpcoming) && sale && Math.floor(Number(sale.salePrice) || 0) > 0);
  const line1 = saleUpcoming ? 'SOON' : isFixedPrice ? 'SALE' : 'UP TO';
  const headline = isFixedPrice ? `Rs. ${big} Only` : `${big} Off`;
  const kindLabel = saleUpcoming
    ? 'Upcoming Sale'
    : endingSoon
    ? 'Ending Soon'
    : saleLive
    ? 'Category Sale'
    : 'Storewide Sale';

  return (
    <section id="storefront-sale-banner" ref={rootRef} aria-label={`Sale: ${headline}`} className="w-full max-w-3xl mx-auto">
      <div
        className={`flex items-center gap-3 sm:gap-4 p-3 sm:p-4 rounded-2xl border shadow-xs transition-colors ${
          endingSoon
            ? 'bg-rose-50/95 dark:bg-rose-950/35 border-rose-300 dark:border-rose-800'
            : saleUpcoming
            ? 'bg-amber-50/85 dark:bg-amber-950/25 border-amber-200 dark:border-amber-800/80'
            : 'bg-white dark:bg-slate-900/95 border-slate-200 dark:border-slate-800'
        }`}
      >
        <div className="w-24 min-[360px]:w-28 min-[420px]:w-36 sm:w-44 md:w-48 shrink-0">
          <SaleBoard
            theme={theme}
            big={big}
            small={small}
            line1={line1}
            className={singleCat && saleLive ? 'cursor-pointer active:scale-[0.985] transition-transform' : ''}
            boardProps={
              singleCat && saleLive
                ? ({
                    role: 'button',
                    tabIndex: 0,
                    'aria-label': `Sale ${headline}: open ${singleCat.name}`,
                    onClick: () => openCategory(singleCat.id),
                    onKeyDown: (e: React.KeyboardEvent) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openCategory(singleCat.id);
                      }
                    }
                  } as any)
                : undefined
            }
          />
        </div>

        <div className="flex-1 min-w-0 flex flex-col justify-center gap-1.5">
          {/* Status + Countdown Line (clean unboxed metadata with typographic separator) */}
          <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] sm:text-xs font-semibold">
            <span
              className={`inline-flex items-center gap-1 font-bold ${
                endingSoon
                  ? 'text-rose-700 dark:text-rose-300'
                  : saleUpcoming
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-red-600 dark:text-red-400'
              }`}
            >
              {endingSoon && <AlertCircle size={12} className="shrink-0" aria-hidden="true" />}
              {saleUpcoming && <CalendarClock size={12} className="shrink-0" aria-hidden="true" />}
              {kindLabel}
            </span>
            {leftText && (
              <>
                <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                <span
                  className={`inline-flex items-center gap-1 tabular-nums font-mono font-bold ${
                    endingSoon
                      ? 'text-rose-700 dark:text-rose-300'
                      : 'text-amber-700 dark:text-amber-300'
                  }`}
                >
                  <Timer size={11} className="shrink-0" aria-hidden="true" />
                  {leftText}
                </span>
              </>
            )}
          </div>

          <h2 className="text-base min-[400px]:text-lg sm:text-xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-tight tabular-nums truncate">
            {headline}
          </h2>

          {caption && (
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-snug line-clamp-2">
              {saleUpcoming
                ? `Scheduled offer for `
                : isFixedPrice
                ? `Eligible items capped at Rs. ${big} · `
                : 'Discount applied · '}
              <span className="font-semibold text-slate-800 dark:text-slate-100">{caption}</span>
            </p>
          )}

          {/* Interactive Action Row: Single Category, Multi-Category Jump Buttons, and "On Sale" Filter */}
          {saleLive && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {singleCat ? (
                <button
                  type="button"
                  onClick={() => openCategory(singleCat.id)}
                  style={{ backgroundColor: endingSoon ? undefined : theme.ambience.accentHex }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-8 rounded-xl text-white text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 shadow-xs cursor-pointer active:scale-95 transition-opacity hover:opacity-95 ${
                    endingSoon ? 'bg-rose-600 hover:bg-rose-700' : ''
                  }`}
                >
                  <span>Shop {singleCat.name}</span>
                  <span aria-hidden="true">→</span>
                </button>
              ) : (
                <>
                  {onOpenSaleFilter && onSaleCount > 0 && (
                    <button
                      type="button"
                      onClick={handleViewAllSale}
                      style={{ backgroundColor: endingSoon ? undefined : theme.ambience.accentHex }}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-8 rounded-xl text-white text-xs font-bold whitespace-nowrap shrink-0 shadow-xs cursor-pointer active:scale-95 transition-opacity hover:opacity-95 ${
                        endingSoon ? 'bg-rose-600 hover:bg-rose-700' : ''
                      }`}
                    >
                      <Tag size={12} aria-hidden="true" />
                      <span>{onSaleOnly ? `Viewing ${onSaleCount} Sale Items` : `View All Sale Items (${onSaleCount})`}</span>
                    </button>
                  )}
                  {targetCategories.slice(0, 5).map((cat) => {
                    const isActive = selectedCategory === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => openCategory(cat.id)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 min-h-8 rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                            : 'bg-white dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
                        }`}
                      >
                        <span>{cat.name}</span>
                        <span aria-hidden="true">→</span>
                      </button>
                    );
                  })}
                </>
              )}
              {singleCat && onOpenSaleFilter && onSaleCount > 0 && (
                <button
                  type="button"
                  onClick={handleViewAllSale}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 min-h-8 rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    onSaleOnly
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                      : 'bg-white dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                  }`}
                >
                  <span>On Sale ({onSaleCount})</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <SaleBoardStyles />
    </section>
  );
};
