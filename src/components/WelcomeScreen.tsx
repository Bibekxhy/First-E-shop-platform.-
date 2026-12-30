import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { SHOP } from '../shopConfig';
import { useStore } from '../context/StoreContext';
import { itemCategoryId } from '../data/categories';
import { Menu, LogIn, ChevronLeft, ChevronRight, ShoppingBag, ArrowRight } from 'lucide-react';
import { CatalogSkeleton } from './CatalogSkeleton';
import { LazyProductImage } from './LazyProductImage';
import { useLongPress } from '../hooks/useLongPress';
import { lazyNamed } from '../utils/lazyRetry';
import {
  HeaderDecorTrim,
  HeaderFestiveParticles,
  PageDecorAtmosphere,
} from './PageDecorAtmosphere';
import { resolvePageDecor } from '../data/pageDecorThemes';
import type { ProductItem } from '../types/store';

const ProductCatalog = lazyNamed(() => import('./ProductCatalog'), 'ProductCatalog');
const HomepageInfoDrawer = lazyNamed(() => import('./HomepageInfoDrawer'), 'HomepageInfoDrawer');
const HomepageHangingBanner = lazyNamed(() => import('./HomepageHangingBanner'), 'HomepageHangingBanner');

const FEATURED_STRIP_LIMIT = 12;

export const WelcomeScreen: React.FC = () => {
  const {
    settings,
    groups,
    allCategories,
    catalogLoading,
    getPriceInfo,
    setIsCustomerAuthOpen
  } = useStore();

  const [isInfoOpen, setIsInfoOpen] = useState(false);
  const [mountDrawer, setMountDrawer] = useState(false);
  const [mountHangingBanner, setMountHangingBanner] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const stripRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Defer mounting non-LCP homepage overlays until after initial paint settles
  useEffect(() => {
    const drawerTimer = window.setTimeout(() => setMountDrawer(true), 1200);
    const bannerTimer = window.setTimeout(() => setMountHangingBanner(true), 3500);
    return () => {
      window.clearTimeout(drawerTimer);
      window.clearTimeout(bannerTimer);
    };
  }, []);

  const decor = useMemo(() => resolvePageDecor(settings, now), [settings, now]);
  const isSiteDark = settings.theme === 'dark';
  const effectiveDark = decor.forceDark || isSiteDark;

  const rawName = (settings.shopName || SHOP.fallbackShopName).trim();
  const nameParts = rawName.split(/\s+/).filter(Boolean);
  const firstName = nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : rawName;
  const lastName = nameParts.length > 1 ? nameParts[nameParts.length - 1] : '';
  const hasCustomColor = Boolean(
    settings.shopNameColor && settings.shopNameColor.toLowerCase() !== '#ffffff'
  );

  // Exclude categories hidden/deleted by the store so only visible available products show
  const hiddenCategoryIds = useMemo(
    () => new Set<string>(allCategories.filter((c) => c.hidden || c.deleted).map((c) => String(c.id))),
    [allCategories]
  );

  // All available (in-stock) products, with on-sale items surfaced first in the top showcase
  const { availableProducts, featuredStripProducts } = useMemo(() => {
    const out: ProductItem[] = [];
    const onSale: ProductItem[] = [];
    const regular: ProductItem[] = [];
    const seen = new Set<string>();
    for (const group of groups) {
      for (const item of group.items || []) {
        if (!item || !item.id || seen.has(item.id)) continue;
        if (item.isOutOfStock) continue;
        const catId = String(itemCategoryId(item, group));
        if (hiddenCategoryIds.has(catId)) continue;
        seen.add(item.id);
        out.push(item);
        const info = getPriceInfo(item);
        if (info.onSale && info.percentOff > 0) {
          onSale.push(item);
        } else {
          regular.push(item);
        }
      }
    }
    const ordered = [...onSale, ...regular];
    return {
      availableProducts: out,
      featuredStripProducts: ordered.slice(0, FEATURED_STRIP_LIMIT)
    };
  }, [groups, hiddenCategoryIds, getPriceInfo]);

  const openSignIn = () => {
    setIsCustomerAuthOpen(true);
  };

  const scrollToCatalog = (activateSale = false) => {
    if (activateSale) {
      window.dispatchEvent(new CustomEvent('np-homepage-jump-sale'));
    }
    const target = document.getElementById('homepage-catalog-section');
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Instant product detail open (zero artificial click delay)
  const openHorizontalProduct = (item: ProductItem) => {
    window.dispatchEvent(
      new CustomEvent('np-open-full-view', {
        detail: {
          productId: item.id,
          initialImageIndex: 0,
          skipDelay: true
        }
      })
    );
  };

  const {
    holdingKey: holdingStripId,
    getHandlers: getStripLongPressHandlers,
    cancel: cancelStripLongPress
  } = useLongPress<string>(
    (productId) => {
      window.dispatchEvent(
        new CustomEvent('np-open-full-view', {
          detail: {
            productId,
            initialImageIndex: 0,
            skipDelay: true
          }
        })
      );
    },
    {
      delayMs: 380,
      moveTolerancePx: 10,
      ignoreInteractiveChildren: true
    }
  );

  const scrollStrip = (dir: -1 | 1) => {
    const el = stripRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(260, el.clientWidth * 0.72), behavior: 'smooth' });
  };

  const pageBackgroundStyle = decor.active
    ? {
        backgroundImage: effectiveDark ? decor.theme.pageBgDark : decor.theme.pageBgLight,
      }
    : undefined;

  return (
    <div
      className={`relative w-full min-h-screen flex flex-col font-sans transition-colors ${
        decor.forceDark
          ? 'dark bg-[#09090f] text-slate-100'
          : 'bg-[#f8fafc] dark:bg-[#111827] text-slate-900 dark:text-slate-100'
      }`}
      style={pageBackgroundStyle}
    >
      {/* Festive ambient corner glow & gentle particles (non-blocking) */}
      <PageDecorAtmosphere
        theme={decor.theme}
        active={decor.active}
        effectLevel={decor.effectLevel}
        variant="fixed"
      />

      {/* =========================================================================
          FIXED, IMMOVABLE HOMEPAGE HEADER
          Left: Info Slider Trigger | Center: Shop Name | Right: Sign In
          ========================================================================= */}
      <header
        className={`fixed top-0 inset-x-0 z-40 h-14 sm:h-16 overflow-hidden backdrop-blur-md border-b shadow-2xs transition-colors ${
          decor.hasHeaderBg
            ? ''
            : 'bg-white/95 dark:bg-[#14171f]/95 border-slate-200/90 dark:border-slate-800'
        }`}
        style={
          decor.hasHeaderBg
            ? {
                background: decor.theme.headerBg,
                borderColor: decor.theme.headerBorder,
                color: decor.theme.headerText,
              }
            : undefined
        }
      >
        {/* Moving festival / promotional offer particles inside the Homepage Header */}
        <HeaderFestiveParticles
          theme={decor.theme}
          active={decor.active}
          isDiscountLive={decor.isDiscountLive}
          effectLevel={decor.effectLevel}
        />

        <div className="relative z-10 h-full max-w-7xl mx-auto px-3 sm:px-5 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          {/* Left: Info Slider Button */}
          <div className="flex items-center justify-start">
            <button
              type="button"
              onClick={() => {
                setMountDrawer(true);
                setIsInfoOpen(true);
              }}
              aria-label="Open store information"
              aria-expanded={isInfoOpen}
              className={`min-w-11 min-h-11 -ml-1.5 rounded-xl flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
                decor.hasHeaderBg
                  ? decor.headerIsLight
                    ? 'bg-white/55 hover:bg-white/80 border border-black/10 shadow-2xs'
                    : 'bg-black/20 hover:bg-white/15 border border-white/15'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              style={decor.hasHeaderBg ? { color: decor.theme.headerText } : undefined}
            >
              <Menu size={22} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>

          {/* Center: Shop Name */}
          <div className="min-w-0 max-w-[54vw] sm:max-w-md text-center">
            <h1 className="flex items-baseline justify-center gap-x-1.5 truncate">
              <span
                className={`text-base sm:text-xl md:text-2xl font-luxury font-extrabold tracking-[0.06em] uppercase whitespace-nowrap truncate ${
                  decor.hasHeaderBg
                    ? ''
                    : hasCustomColor
                    ? ''
                    : 'text-slate-900 dark:text-white'
                }`}
                style={
                  decor.hasHeaderBg
                    ? {
                        color: decor.theme.headerText,
                        textShadow: decor.headerIsLight
                          ? '0 1px 10px rgba(255,255,255,0.85), 0 1px 2px rgba(255,255,255,0.9)'
                          : '0 1px 8px rgba(0,0,0,0.48)',
                      }
                    : hasCustomColor
                    ? { color: settings.shopNameColor }
                    : undefined
                }
              >
                {firstName}
              </span>
              {lastName && (
                <span
                  className={`text-base sm:text-xl md:text-2xl font-luxury font-extrabold tracking-[0.06em] uppercase whitespace-nowrap shrink-0 ${
                    decor.hasHeaderBg ? '' : 'text-transparent bg-clip-text np-gold-text'
                  }`}
                  style={
                    decor.hasHeaderBg
                      ? {
                          color: decor.theme.headerAccentText,
                          textShadow: decor.headerIsLight
                            ? '0 1px 10px rgba(255,255,255,0.85), 0 1px 2px rgba(255,255,255,0.9)'
                            : '0 1px 8px rgba(0,0,0,0.52)',
                        }
                      : undefined
                  }
                >
                  {lastName}
                </span>
              )}
            </h1>
          </div>

          {/* Right: Sign In Option */}
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={openSignIn}
              className={`h-9 sm:h-10 px-3 sm:px-4 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 shadow-xs active:scale-95 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                decor.hasHeaderBg
                  ? decor.headerIsLight
                    ? 'border border-black/15 hover:brightness-105'
                    : 'border border-white/25 hover:brightness-110'
                  : 'bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900'
              }`}
              style={
                decor.hasHeaderBg
                  ? {
                      backgroundColor: decor.theme.accentBg,
                      color: decor.theme.accentText,
                    }
                  : undefined
              }
            >
              <LogIn size={15} className="shrink-0" aria-hidden="true" />
              <span>Sign In</span>
            </button>
          </div>
        </div>

        {/* Festive decorative trim flush along header bottom */}
        <HeaderDecorTrim theme={decor.theme} active={decor.hasHeaderBg} className="absolute inset-x-0 bottom-0 z-10" />
      </header>

      {/* Deferred Homepage Hanging Banner (loads lazily after initial paint, appears only after dwell) */}
      {mountHangingBanner && (
        <Suspense fallback={null}>
          <HomepageHangingBanner
            onSignIn={openSignIn}
            onExploreOffer={() => scrollToCatalog(true)}
          />
        </Suspense>
      )}

      {/* Lazy-Loaded Left-Side Store Information Slider (Contact Details & Social Media) */}
      {(mountDrawer || isInfoOpen) && (
        <Suspense fallback={null}>
          <HomepageInfoDrawer
            open={isInfoOpen}
            onOpen={() => setIsInfoOpen(true)}
            onClose={() => setIsInfoOpen(false)}
            onSignIn={openSignIn}
          />
        </Suspense>
      )}

      {/* Main Content Offset Below Fixed Header */}
      <main className="relative z-10 flex-1 pt-14 sm:pt-16">
        {/* =========================================================================
            CURATED HORIZONTAL AVAILABLE PRODUCTS SHOWCASE
            ========================================================================= */}
        <section
          aria-label="Available Products"
          className={`w-full border-b transition-colors ${
            decor.active
              ? effectiveDark
                ? 'bg-slate-950/65 backdrop-blur-xs'
                : 'bg-white/75 dark:bg-[#14171f]/80 backdrop-blur-xs'
              : 'border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-[#14171f]'
          }`}
          style={
            decor.active
              ? {
                  borderColor: effectiveDark
                    ? decor.theme.surfaceBorderDark
                    : decor.theme.surfaceBorderLight,
                }
              : undefined
          }
        >
          <div className="w-full max-w-2xl sm:max-w-3xl lg:max-w-5xl xl:max-w-6xl 2xl:max-w-7xl mx-auto px-3 sm:px-4 py-3.5 sm:py-4">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div className="flex items-baseline gap-2 min-w-0">
                <h2 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white truncate">
                  Available Now
                </h2>
                {!catalogLoading && (
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    ({availableProducts.length})
                  </span>
                )}
              </div>

              {featuredStripProducts.length > 3 && (
                <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => scrollStrip(-1)}
                    aria-label="Scroll products left"
                    className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollStrip(1)}
                    aria-label="Scroll products right"
                    className="w-8 h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              )}
            </div>

            {catalogLoading && featuredStripProducts.length === 0 ? (
              <div className="flex flex-nowrap gap-3 overflow-hidden" role="status" aria-busy="true" aria-label="Loading available products">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    aria-hidden="true"
                    className="w-32 sm:w-40 md:w-44 shrink-0 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 space-y-2"
                  >
                    <div className="aspect-square rounded-lg np-skeleton" />
                    <div className="h-3 w-3/4 rounded np-skeleton" />
                    <div className="h-3 w-1/2 rounded np-skeleton" />
                  </div>
                ))}
              </div>
            ) : featuredStripProducts.length > 0 ? (
              <div
                ref={stripRef}
                onScroll={() => {
                  cancelStripLongPress();
                }}
                data-testid="homepage-horizontal-products"
                className="flex flex-nowrap items-stretch gap-2.5 sm:gap-3 overflow-x-auto pb-1.5 snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden touch-pan-x touch-pan-y overscroll-x-contain"
              >
                {featuredStripProducts.map((item, idx) => {
                  const thumb =
                    (Array.isArray(item.images) && item.images.find(Boolean)) ||
                    item.imageUrl ||
                    '';
                  const priceInfo = getPriceInfo(item);
                  const isHoldingStrip = holdingStripId === item.id;
                  const stripLongPressHandlers = getStripLongPressHandlers(item.id);

                  return (
                    <button
                      key={`horiz-${item.id}`}
                      type="button"
                      data-long-press-card="true"
                      data-allow-long-press="true"
                      {...stripLongPressHandlers}
                      onClick={() => openHorizontalProduct(item)}
                      className={`group w-32 sm:w-40 md:w-44 shrink-0 snap-start text-left bg-white dark:bg-slate-900 rounded-xl border p-2 transition-all duration-150 flex flex-col cursor-pointer active:scale-[0.98] ${
                        isHoldingStrip
                          ? 'scale-[0.98] border-[#1d6eed] ring-2 ring-[#1d6eed]/40 shadow-md'
                          : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-md'
                      }`}
                    >
                      <div className="relative w-full aspect-square rounded-lg bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        {thumb ? (
                          <LazyProductImage
                            src={thumb}
                            alt={item.name}
                            thumbWidth={320}
                            eager={idx < 4}
                            fetchPriority={idx < 4 ? 'high' : 'auto'}
                            wrapperClassName="w-full h-full"
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-slate-400">
                            <ShoppingBag size={24} />
                          </div>
                        )}
                        {priceInfo.onSale && priceInfo.percentOff > 0 && (
                          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-black font-mono tabular-nums leading-none">
                            {priceInfo.percentOff}% OFF
                          </span>
                        )}
                      </div>

                      <div className="mt-2 flex-1 flex flex-col justify-between gap-1 min-w-0">
                        <p className="text-xs sm:text-[13px] font-bold text-slate-900 dark:text-white line-clamp-1 leading-snug group-hover:text-[#1d6eed] dark:group-hover:text-blue-400 transition-colors">
                          {item.name}
                        </p>
                        <div className="flex items-baseline gap-1.5 flex-wrap">
                          <span
                            className={`text-xs sm:text-sm font-mono font-extrabold tabular-nums whitespace-nowrap ${
                              priceInfo.onSale
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-[#1d6eed] dark:text-blue-400'
                            }`}
                          >
                            RS: {priceInfo.price}/-
                          </span>
                          {priceInfo.onSale && item.price > priceInfo.price && (
                            <span className="text-[10px] font-mono tabular-nums line-through text-slate-400 dark:text-slate-500 whitespace-nowrap">
                              RS: {item.price}/-
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}

                {availableProducts.length > FEATURED_STRIP_LIMIT && (
                  <button
                    type="button"
                    onClick={() => scrollToCatalog(false)}
                    className="w-32 sm:w-40 md:w-44 shrink-0 snap-start rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-900/60 hover:border-[#1d6eed] dark:hover:border-blue-400 hover:bg-blue-50/40 dark:hover:bg-slate-800/80 p-3 flex flex-col items-center justify-center gap-2 text-center transition-colors cursor-pointer"
                  >
                    <span className="w-9 h-9 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-[#1d6eed] dark:text-blue-400 shadow-2xs">
                      <ArrowRight size={17} aria-hidden="true" />
                    </span>
                    <span className="text-xs font-extrabold text-slate-900 dark:text-white leading-tight">
                      Browse All
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {availableProducts.length} in stock
                    </span>
                  </button>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 pt-10 pb-4 text-center">
                No available products at the moment.
              </p>
            )}
          </div>
        </section>

        {/* =========================================================================
            VERTICAL PRODUCT CARDS, CATEGORIES & FILTERS (BANNER-FREE DIRECT PRICING)
            ========================================================================= */}
        <section id="homepage-catalog-section" aria-label="Product Catalog" className="w-full scroll-mt-16 sm:scroll-mt-20">
          <Suspense fallback={<CatalogSkeleton columns={2} />}>
            <ProductCatalog guestMode />
          </Suspense>
        </section>
      </main>
    </div>
  );
};

