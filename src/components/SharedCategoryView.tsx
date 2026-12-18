import React, { useEffect, useMemo, useState } from 'react';
import { SharedCollectionSkeleton } from './SkeletonLoaders';
import {
  ArrowLeft,
  Search,
  Star,
  Store,
  ShoppingBag,
  AlertTriangle,
  Sparkles,
  Tag,
  MapPin
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useLongPress } from '../hooks/useLongPress';
import { extractCategorySlugFromPathname } from '../utils/categorySlug';
import { restoreDefaultDocumentHead, syncCategoryDocumentHead } from '../utils/shareProduct';
import { prioritizePromotionalItems } from '../utils/pricing';
import { SHOP } from '../shopConfig';

const toCategoryCardImg = (raw: string): string => {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\/api\/img\/[a-f0-9]{40}\.(jpg|png|webp|gif)$/i.test(s)) {
    return `${s}?w=480`;
  }
  return s;
};

interface PublicCategoryProduct {
  id: string;
  slug: string;
  name: string;
  price: number;
  effectivePrice: number;
  originalPrice: number;
  percentOff: number;
  onSale: boolean;
  imageUrl: string;
  subcategory?: string;
  availableSizes?: string[];
  description?: string;
  isOutOfStock: boolean;
  ratingAvg?: number;
  ratingCount?: number;
}

interface PublicCategoryPayload {
  ok: boolean;
  canonicalSlug: string;
  category: {
    id: string;
    name: string;
    slug: string;
    description: string;
    subcategories: string[];
  };
  categories: Array<{ id: string; name: string; slug: string }>;
  products: PublicCategoryProduct[];
  shopName: string;
  location?: string;
  phone?: string;
  whatsapp?: string;
  deliveryFee?: number;
  deliveryMinDays?: number;
  deliveryMaxDays?: number;
}

export const getInitialCategorySlug = (): string => {
  if (typeof window === 'undefined') return '';
  return extractCategorySlugFromPathname(window.location.pathname);
};

export const hasCategoryRouteUrl = (): boolean => Boolean(getInitialCategorySlug());

export const SharedCategoryView: React.FC = () => {
  const {
    settings,
    isCustomerAuthenticated,
    setActivePortal,
    setCurrentScreen,
    setSelectedCategory,
    setSelectedSubcategory,
    setIsCustomerAuthOpen
  } = useStore();

  const openProductBySlug = (productSlug: string) => {
    const path = `/product/${encodeURIComponent(productSlug)}`;
    try {
      window.history.pushState({}, '', path);
    } catch {
      /* ignore */
    }
    window.dispatchEvent(new CustomEvent('np-category-route-change'));
    window.dispatchEvent(new CustomEvent('np-product-route-change'));
  };

  const { holdingKey: holdingSlug, getHandlers: getCardLongPressHandlers } = useLongPress<string>(
    (productSlug) => {
      openProductBySlug(productSlug);
    },
    {
      delayMs: 420,
      moveTolerancePx: 10,
      feedbackDelayMs: 90,
      ignoreInteractiveChildren: false
    }
  );

  const [slug, setSlug] = useState<string>(getInitialCategorySlug);
  const [payload, setPayload] = useState<PublicCategoryPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [notFound, setNotFound] = useState<boolean>(false);
  const [filterSub, setFilterSub] = useState<string>('all');
  const [query, setQuery] = useState<string>('');

  useEffect(() => {
    const sync = () => setSlug(getInitialCategorySlug());
    window.addEventListener('popstate', sync);
    window.addEventListener('np-category-route-change', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('np-category-route-change', sync);
    };
  }, []);

  useEffect(() => {
    if (!slug) {
      setPayload(null);
      setLoading(false);
      setNotFound(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    setFilterSub('all');
    setQuery('');

    fetch(`/api/public/categories/${encodeURIComponent(slug)}`)
      .then(async (res) => {
        if (!res.ok) {
          if (!cancelled) {
            setPayload(null);
            setNotFound(true);
          }
          return;
        }
        const data = (await res.json()) as PublicCategoryPayload;
        if (!cancelled && data?.ok) {
          setPayload(data);
          const canonicalPath = `/category/${encodeURIComponent(data.canonicalSlug)}`;
          if (window.location.pathname !== canonicalPath) {
            try {
              window.history.replaceState({}, '', canonicalPath);
            } catch {
              /* ignore */
            }
          }
          const shopName = data.shopName || settings?.shopName || SHOP.shopName;
          const origin = typeof window !== 'undefined' ? window.location.origin : '';
          syncCategoryDocumentHead({
            categoryName: data.category.name,
            categoryDescription: data.category.description,
            productCount: data.products.length,
            shopName,
            canonicalUrl: `${origin}${canonicalPath}`,
            imageUrl: data.products.find((p) => Boolean(p.imageUrl))?.imageUrl
          });
        } else if (!cancelled) {
          setPayload(null);
          setNotFound(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPayload(null);
          setNotFound(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [slug, settings?.shopName]);

  const navigateHome = (openStoreCategoryId?: string) => {
    if (openStoreCategoryId) {
      setSelectedCategory(openStoreCategoryId as any);
      setSelectedSubcategory('all');
    }
    try {
      window.history.pushState({}, '', '/');
    } catch {
      /* ignore */
    }
    restoreDefaultDocumentHead(payload?.shopName || settings?.shopName);
    window.dispatchEvent(new CustomEvent('np-category-route-change'));
    window.dispatchEvent(new CustomEvent('np-product-route-change'));
    setActivePortal('customer');
    if (isCustomerAuthenticated) {
      setCurrentScreen('store');
    } else if (openStoreCategoryId) {
      setIsCustomerAuthOpen(true);
    }
  };

  const navigateToCategory = (e: React.MouseEvent, targetSlug: string) => {
    e.preventDefault();
    const path = `/category/${encodeURIComponent(targetSlug)}`;
    try {
      window.history.pushState({}, '', path);
    } catch {
      /* ignore */
    }
    setSlug(targetSlug);
    window.dispatchEvent(new CustomEvent('np-category-route-change'));
  };

  const navigateToProduct = (e: React.MouseEvent, productSlug: string) => {
    e.preventDefault();
    openProductBySlug(productSlug);
  };

  const filteredProducts = useMemo(() => {
    const list = payload?.products || [];
    const q = query.trim().toLowerCase();
    const filtered = list.filter((p) => {
      if (filterSub !== 'all' && String(p.subcategory || '').toLowerCase() !== filterSub.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        String(p.description || '').toLowerCase().includes(q) ||
        String(p.subcategory || '').toLowerCase().includes(q)
      );
    });
    return prioritizePromotionalItems(
      filtered,
      (p) => Boolean(p.onSale),
      (p) => Boolean(p.isOutOfStock)
    );
  }, [payload?.products, filterSub, query]);

  const shopName = payload?.shopName || settings?.shopName || SHOP.shopName;

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 flex flex-col">
      {/* Top Storefront Bar */}
      <header className="sticky top-0 z-30 bg-white/90 dark:bg-zinc-950/90 backdrop-blur-md border-b border-zinc-200 dark:border-zinc-800">
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-2.5 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => navigateHome()}
              className="h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
            >
              <ArrowLeft size={14} />
              <span>Shop Home</span>
            </button>
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                navigateHome();
              }}
              className="inline-flex items-center gap-2 font-display text-sm sm:text-base font-bold tracking-tight truncate"
            >
              <img
                src="/assets/brand-icon-192.png"
                alt={shopName}
                width={24}
                height={24}
                className="w-6 h-6 rounded-md object-contain bg-[#faf9f4] border border-zinc-200 dark:border-zinc-700 shrink-0"
              />
              <span className="truncate">{shopName}</span>
            </a>
          </div>

          <button
            type="button"
            onClick={() => navigateHome(payload?.category?.id)}
            className="h-9 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
          >
            <Store size={14} />
            <span>{isCustomerAuthenticated ? 'Open Full Shop' : 'Sign In to Order'}</span>
          </button>
        </div>

        {/* Category Links Strip (real <a> links for crawlers & visitors) */}
        {payload && payload.categories.length > 0 && (
          <nav
            aria-label="Shop categories"
            className="max-w-6xl mx-auto px-4 pb-2.5 flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {payload.categories.map((cat) => {
              const active = cat.slug === payload.canonicalSlug;
              return (
                <a
                  key={cat.id}
                  href={`/category/${encodeURIComponent(cat.slug)}`}
                  onClick={(e) => navigateToCategory(e, cat.slug)}
                  aria-current={active ? 'page' : undefined}
                  className={`px-3 py-1.5 rounded-lg text-xs whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 font-semibold'
                      : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 font-medium'
                  }`}
                >
                  {cat.name}
                </a>
              );
            })}
          </nav>
        )}
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-6 sm:py-8">
        {loading ? (
          <SharedCollectionSkeleton />
        ) : notFound || !payload ? (
          <div className="max-w-md mx-auto my-12 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-8 text-center space-y-4">
            <div className="w-12 h-12 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
              <AlertTriangle size={22} />
            </div>
            <div>
              <h1 className="text-lg font-bold">Collection not found</h1>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                This category may have been renamed or moved. Browse the latest collections at {shopName}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigateHome()}
              className="h-10 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
            >
              Explore All Collections
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Visible Breadcrumbs matching BreadcrumbList Schema */}
            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
              <a
                href="/"
                onClick={(e) => {
                  e.preventDefault();
                  navigateHome();
                }}
                className="hover:text-emerald-600 dark:hover:text-emerald-400 font-medium"
              >
                {shopName}
              </a>
              <span aria-hidden="true">/</span>
              <span className="text-zinc-900 dark:text-zinc-100 font-semibold">{payload.category.name}</span>
            </nav>

            {/* Collection Header */}
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-zinc-200 dark:border-zinc-800">
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                  <Sparkles size={12} />
                  <span>Nepal 77-District Delivery ({payload.deliveryMinDays ?? 1}–{payload.deliveryMaxDays ?? 4} days) · Cash on Delivery</span>
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
                  {payload.category.name}
                </h1>
                {payload.category.description && (
                  <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-400 max-w-2xl">
                    {payload.category.description}
                  </p>
                )}
              </div>

              <div className="w-full sm:w-64 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl px-3 h-10 flex items-center gap-2">
                <Search size={15} className="text-zinc-400 shrink-0" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={`Search in ${payload.category.name}...`}
                  className="w-full bg-transparent text-xs outline-none placeholder:text-zinc-400"
                />
              </div>
            </div>

            {/* Subcategory Filter Bar */}
            {payload.category.subcategories.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <button
                  type="button"
                  onClick={() => setFilterSub('all')}
                  className={`px-3 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer transition-colors ${
                    filterSub === 'all'
                      ? 'bg-emerald-600 text-white font-semibold'
                      : 'bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:border-emerald-400'
                  }`}
                >
                  All ({payload.products.length})
                </button>
                {payload.category.subcategories.map((sub) => (
                  <button
                    key={sub}
                    type="button"
                    onClick={() => setFilterSub(sub)}
                    className={`px-3 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer transition-colors ${
                      filterSub === sub
                        ? 'bg-emerald-600 text-white font-semibold'
                        : 'bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:border-emerald-400'
                    }`}
                  >
                    {sub}
                  </button>
                ))}
              </div>
            )}

            {/* Product Grid */}
            {filteredProducts.length === 0 ? (
              <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-10 text-center space-y-2">
                <ShoppingBag size={24} className="mx-auto text-zinc-400" />
                <p className="text-sm font-semibold">No matching items in {payload.category.name}</p>
                <p className="text-xs text-zinc-500">Try clearing the filter or browse another category above.</p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                {filteredProducts.map((item, idx) => {
                  const isHolding = holdingSlug === item.slug;
                  const isTopRow = idx < 4;
                  return (
                  <a
                    key={item.id}
                    href={`/product/${encodeURIComponent(item.slug)}`}
                    onClick={(e) => navigateToProduct(e, item.slug)}
                    {...getCardLongPressHandlers(item.slug)}
                    className={`group rounded-2xl border bg-white dark:bg-zinc-900 overflow-hidden transition-all duration-200 flex flex-col select-none ${
                      isHolding
                        ? 'scale-[0.98] border-emerald-500 ring-2 ring-emerald-500/40 shadow-md'
                        : 'border-zinc-200 dark:border-zinc-800 hover:border-emerald-500/60 hover:shadow-md'
                    }`}
                  >
                    <div className="relative aspect-square bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                      {item.imageUrl ? (
                        <img
                          src={toCategoryCardImg(item.imageUrl)}
                          alt={item.name}
                          width={400}
                          height={400}
                          loading={isTopRow ? 'eager' : 'lazy'}
                          decoding={isTopRow ? 'auto' : 'async'}
                          fetchPriority={isTopRow ? 'high' : 'auto'}
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            const img = e.currentTarget;
                            if (!img.dataset.fallbackApplied) {
                              img.dataset.fallbackApplied = '1';
                              img.src = '/assets/product-fallback.svg';
                            }
                          }}
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-zinc-400">
                          <ShoppingBag size={28} />
                        </div>
                      )}
                      {item.onSale && item.percentOff > 0 && (
                        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-bold inline-flex items-center gap-1">
                          <Tag size={10} />
                          {item.percentOff}% OFF
                        </span>
                      )}

                      {item.isOutOfStock && (
                        <span className="absolute inset-x-2 bottom-2 py-1 rounded-lg bg-zinc-950/80 text-white text-[10px] font-semibold text-center">
                          Out of Stock
                        </span>
                      )}
                    </div>

                    <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                      <div>
                        <h2 className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-100 line-clamp-2 leading-snug">
                          {item.name}
                        </h2>
                        {item.subcategory && (
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                            {item.subcategory}
                          </p>
                        )}
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-baseline gap-1.5 flex-wrap">
                          <span className="text-sm font-bold text-emerald-700 dark:text-emerald-400">
                            Rs. {Math.round(item.effectivePrice).toLocaleString('en-US')}
                          </span>
                          {item.onSale && item.originalPrice > item.effectivePrice && (
                            <span className="text-[11px] text-zinc-400 line-through">
                              Rs. {Math.round(item.originalPrice).toLocaleString('en-US')}
                            </span>
                          )}
                        </div>
                        {item.ratingCount && item.ratingCount > 0 && item.ratingAvg ? (
                          <div className="flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400 font-medium">
                            <Star size={11} className="fill-current" />
                            <span>{item.ratingAvg.toFixed(1)}</span>
                            <span className="text-zinc-400">({item.ratingCount})</span>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </a>
                  );
                })}
              </div>
            )}

            {/* Store Footer Info */}
            <footer className="pt-4 border-t border-zinc-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <div className="flex items-center gap-1.5 flex-wrap">
                <MapPin size={13} className="text-emerald-600 shrink-0" />
                <strong className="text-zinc-800 dark:text-zinc-200">{shopName}</strong>
                <span>· {payload.location || settings?.location || SHOP.location}</span>
                {payload.phone && <span>· {payload.phone}</span>}
              </div>
              <span>Cash on Delivery across all 77 districts of Nepal</span>
            </footer>
          </div>
        )}
      </main>
    </div>
  );
};
