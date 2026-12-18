import React, { useEffect, useState } from 'react';
import { Timer, CalendarClock, AlertCircle, Tag, ArrowRight, Sparkles } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import {
  categorySaleEndingSoon,
  categorySaleLabel,
  categorySaleLive,
  categorySaleScheduled,
  formatSaleCountdown
} from '../utils/pricing';
import { saleThemeById } from '../data/saleThemes';
import { resolvePageDecor } from '../data/pageDecorThemes';
import { HeaderDecorTrim } from './PageDecorAtmosphere';
import { SaleBoard, SaleBoardStyles } from './SaleBoard';

export interface SaleBannerProps {
  onSaleOnly?: boolean;
  onSaleCount?: number;
  onOpenSaleFilter?: () => void;
}

/**
 * Full-width adaptive Category Sale & Storewide Sale banner shown at the top of the storefront.
 * Aligned flush with the catalog search bar and product grid across mobile, tablet, and desktop.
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
  const storewideActive = !saleLive && !saleUpcoming && Boolean(settings.isDiscountActive && Number(settings.discountPercent ?? 0) > 0);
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
  } else if (storewideActive) {
    big = `${Math.floor(Number(settings.discountPercent))}%`;
    small = 'OFF';
    caption = 'All categories';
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
  const decor = resolvePageDecor(settings, now);
  const decorActive = Boolean(decor.active && decor.barTitle);
  const leftText =
    saleUpcoming && sale?.startsAt
      ? `Starts in ${formatSaleCountdown(sale.startsAt - now)}`
      : saleLive && sale?.endsAt
      ? `Ends in ${formatSaleCountdown(sale.endsAt - now)}`
      : '';

  const isFixedPrice = Boolean((saleLive || saleUpcoming) && sale && Math.floor(Number(sale.salePrice) || 0) > 0);
  const line1 = saleUpcoming ? 'SOON' : isFixedPrice ? 'SALE' : 'UP TO';
  const headline = isFixedPrice
    ? `Rs. ${big} Flat Price`
    : storewideActive
    ? `${big} Off Storewide`
    : `${big} Off Sale`;

  const kindLabel = saleUpcoming
    ? 'Upcoming Sale'
    : endingSoon
    ? 'Ending Soon'
    : saleLive
    ? 'Category Sale'
    : 'Storewide Sale';

  const canShopNow = saleLive || storewideActive;
  const showCategoryStrip = saleLive && !singleCat && targetCategories.length > 1;
  const ctaStyle: React.CSSProperties | undefined = endingSoon
    ? undefined
    : decorActive
    ? { backgroundColor: decor.theme.accentBg, color: decor.theme.accentText }
    : { backgroundColor: theme.ambience.accentHex, color: '#ffffff' };

  const primaryCta = (() => {
    if (!canShopNow) return null;
    if (singleCat) {
      return (
        <button
          type="button"
          onClick={() => openCategory(singleCat.id)}
          style={ctaStyle}
          className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-10 rounded-xl text-white text-xs sm:text-[13px] font-semibold whitespace-nowrap shrink-0 cursor-pointer active:scale-[0.98] transition-opacity hover:opacity-95 ${
            endingSoon ? 'bg-rose-600 hover:bg-rose-700' : ''
          }`}
        >
          <span>Shop {singleCat.name}</span>
          <ArrowRight size={14} aria-hidden="true" />
        </button>
      );
    }
    if (onOpenSaleFilter && onSaleCount > 0) {
      return (
        <button
          type="button"
          onClick={handleViewAllSale}
          style={ctaStyle}
          className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-10 rounded-xl text-white text-xs sm:text-[13px] font-semibold whitespace-nowrap shrink-0 cursor-pointer active:scale-[0.98] transition-opacity hover:opacity-95 ${
            endingSoon ? 'bg-rose-600 hover:bg-rose-700' : ''
          }`}
        >
          <Tag size={13} aria-hidden="true" />
          <span>{onSaleOnly ? `Viewing Sale (${onSaleCount})` : `Shop Sale Items (${onSaleCount})`}</span>
        </button>
      );
    }
    return null;
  })();

  const secondaryAllSaleBtn =
    singleCat && canShopNow && onOpenSaleFilter && onSaleCount > 0 ? (
      <button
        type="button"
        onClick={handleViewAllSale}
        className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-10 rounded-xl text-xs sm:text-[13px] font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
          onSaleOnly
            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
        }`}
      >
        <span>All Sale ({onSaleCount})</span>
      </button>
    ) : null;

  const isDarkTheme = Boolean(decor.forceDark || settings.theme === 'dark');

  return (
    <section id="storefront-sale-banner" ref={rootRef} aria-label={`Sale: ${headline}`} className="w-full">
      <div
        style={
          decorActive && !endingSoon && !saleUpcoming
            ? {
                borderColor: isDarkTheme
                  ? decor.theme.surfaceBorderDark
                  : decor.theme.surfaceBorderLight,
              }
            : undefined
        }
        className={`rounded-2xl border overflow-hidden transition-colors ${
          endingSoon
            ? 'bg-rose-50/90 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/80'
            : saleUpcoming
            ? 'bg-amber-50/80 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900/70'
            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
        }`}
      >
        {decorActive && <HeaderDecorTrim theme={decor.theme} active heightClass="h-[3px]" />}
        <div className="p-3.5 sm:p-4 lg:px-5 lg:py-4 flex flex-col gap-3">
          {/* Primary Row: Visual Board + Copy + Desktop CTA */}
          <div className="flex items-center gap-3.5 sm:gap-4 lg:gap-5">
            <div className="w-24 min-[400px]:w-28 sm:w-36 md:w-40 shrink-0">
              <SaleBoard
                theme={theme}
                big={big}
                small={small}
                line1={line1}
                decorate={true}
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

            <div className="flex-1 min-w-0 flex flex-col justify-center gap-1">
              {/* Unboxed Metadata Line */}
              <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] sm:text-xs font-medium">
                {decorActive && (
                  <>
                    <span
                      className="inline-flex items-center gap-1 font-bold"
                      style={{ color: isDarkTheme ? decor.theme.headerAccentText : decor.theme.accentBg }}
                    >
                      <Sparkles size={11} className="shrink-0" aria-hidden="true" />
                      {decor.barTitle}
                    </span>
                    <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                  </>
                )}
                <span
                  className={`inline-flex items-center gap-1 font-semibold ${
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
                      className={`inline-flex items-center gap-1 tabular-nums font-mono font-semibold ${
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

                {canShopNow && onSaleCount > 0 && (
                  <>
                    <span className="text-slate-300 dark:text-slate-600 hidden sm:inline" aria-hidden="true">·</span>
                    <span className="hidden sm:inline text-slate-500 dark:text-slate-400 tabular-nums">
                      {onSaleCount} {onSaleCount === 1 ? 'item' : 'items'}
                    </span>
                  </>
                )}
              </div>

              <h2 className="text-base sm:text-lg lg:text-xl font-bold tracking-tight text-slate-900 dark:text-white leading-snug tabular-nums truncate">
                {headline}
              </h2>

              {caption && (
                <p className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-300 leading-snug line-clamp-2">
                  {saleUpcoming
                    ? 'Scheduled for '
                    : isFixedPrice
                    ? `Eligible items capped at Rs. ${big} · `
                    : 'Applies to '}
                  <span className="font-semibold text-slate-800 dark:text-slate-100">{caption}</span>
                </p>
              )}
            </div>

            {/* Desktop Right-Aligned Action Cluster */}
            {(primaryCta || secondaryAllSaleBtn) && (
              <div className="hidden md:flex items-center gap-2 shrink-0">
                {secondaryAllSaleBtn}
                {primaryCta}
              </div>
            )}
          </div>

          {/* Mobile / Tablet Actions + Single-Row Scrollable Category Jump Strip */}
          {((primaryCta || secondaryAllSaleBtn) || showCategoryStrip) && (
            <div
              className={`flex flex-col md:flex-row md:items-center gap-2.5 pt-2.5 border-t border-slate-200/75 dark:border-slate-800/80 ${
                !showCategoryStrip ? 'md:hidden' : ''
              }`}
            >
              {(primaryCta || secondaryAllSaleBtn) && (
                <div className="flex md:hidden items-center gap-2">
                  <div className="flex-1 flex">{primaryCta}</div>
                  {secondaryAllSaleBtn}
                </div>
              )}

              {showCategoryStrip && (
                <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0 pr-1">
                    Jump to:
                  </span>
                  {targetCategories.map((cat) => {
                    const isActive = selectedCategory === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => openCategory(cat.id)}
                        className={`inline-flex items-center gap-1 px-3 py-1.5 min-h-8 rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                            : 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
                        }`}
                      >
                        <span>{cat.name}</span>
                        <ArrowRight size={11} className="opacity-70" aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <SaleBoardStyles />
    </section>
  );
};
