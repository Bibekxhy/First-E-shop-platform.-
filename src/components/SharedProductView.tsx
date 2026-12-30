import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  Ruler,
  Share2,
  ShoppingCart,
  AlertTriangle,
  Check,
  Star,
  Truck,
  ShieldCheck,
  MapPin,
  X
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { ProductGroup, ProductItem } from '../types/store';
import { defaultSizesFor, getCategoryById, itemCategoryId } from '../data/categories';
import { isCombo } from '../utils/combo';
import { collectProductImageCandidates } from '../utils/productImage';
import {
  extractProductSlugFromPathname,
  findProductBySlugOrId,
  productPathFor
} from '../utils/productSlug';
import { categorySlugFor } from '../utils/categorySlug';
import {
  formatSharePrice,
  productShareLink,
  restoreDefaultDocumentHead,
  shareProduct,
  syncProductDocumentHead
} from '../utils/shareProduct';
import { openProductWhatsApp, prewarmProductImage, productWhatsAppLink, type ProductWhatsAppOptions } from '../utils/whatsapp';
import { WhatsAppPhotoToast, sendOrSaveProductPhoto, type WhatsAppPhotoToastState } from './WhatsAppPhotoToast';
import { pushCraftToast } from '../utils/craftMotion';
import { resolveProductSizeChart } from '../utils/sizeChart';
import { SizeChartModal } from './SizeChartModal';
import { SHOP } from '../shopConfig';

export interface PublicProductReview {
  id?: string;
  author: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface PublicProductRecord extends ProductItem {
  slug: string;
  effectivePrice: number;
  originalPrice: number;
  percentOff: number;
  onSale: boolean;
  categoryName?: string;
  categorySlug?: string;
  ratingAvg?: number;
  ratingCount?: number;
  reviews?: PublicProductReview[];
}

const toHeroImgUrl = (raw: string, w = 800): string => {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\/api\/img\/[a-f0-9]{40}\.(jpg|png|webp|gif)$/i.test(s)) {
    return `${s}?w=${w}`;
  }
  return s;
};

export const getInitialSharedProductKey = (): string => {
  if (typeof window === 'undefined') return '';
  const slugFromPath = extractProductSlugFromPathname(window.location.pathname);
  if (slugFromPath) return slugFromPath;
  try {
    const sp = new URLSearchParams(window.location.search);
    const q = (sp.get('p') || sp.get('product') || sp.get('id') || '').trim();
    if (q) return q;
  } catch {
    /* ignore */
  }
  return '';
};

export const hasSharedProductUrl = (): boolean => Boolean(getInitialSharedProductKey());

const notifyProductRouteChange = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('np-product-route-change'));
  }
};

export const SharedProductView: React.FC = () => {
  const {
    groups,
    settings,
    currentCustomer,
    isCustomerAuthenticated,
    setIsCustomerAuthOpen,
    setActivePortal,
    setCurrentScreen,
    setOrderTargetItem,
    getPriceInfo
  } = useStore();

  const [routeKey, setRouteKey] = useState<string>(getInitialSharedProductKey);
  const [publicRecord, setPublicRecord] = useState<PublicProductRecord | null>(null);
  const [publicMeta, setPublicMeta] = useState<{
    shopName?: string;
    whatsapp?: string;
    phone?: string;
    email?: string;
    location?: string;
    deliveryFee?: number;
    deliveryMinDays?: number;
    deliveryMaxDays?: number;
    returnDays?: number;
    categories?: Array<{ id: string; name: string; slug: string }>;
  }>({});
  const [loading, setLoading] = useState<boolean>(() => Boolean(getInitialSharedProductKey()));
  const [notFound, setNotFound] = useState<boolean>(false);
  const [activeImageIdx, setActiveImageIdx] = useState<number>(0);
  const [selectedSize, setSelectedSize] = useState<string>('');
  const [selectedComboPartIdx, setSelectedComboPartIdx] = useState<number | null>(null);
  const [showChart, setShowChart] = useState<boolean>(false);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [pendingOrderAfterLogin, setPendingOrderAfterLogin] = useState<boolean>(false);

  // Sync on browser back/forward navigation
  useEffect(() => {
    const onPopState = () => {
      setRouteKey(getInitialSharedProductKey());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Resolve product immediately from loaded groups (when signed in) OR via lightweight single-product endpoint
  const allCatalogItems = useMemo(
    () => groups.flatMap((g) => g.items || []),
    [groups]
  );

  const liveMatch = useMemo(() => {
    if (!routeKey || !groups.length) return null;
    return findProductBySlugOrId<ProductItem, ProductGroup>(groups, routeKey);
  }, [groups, routeKey]);

  useEffect(() => {
    if (!routeKey) {
      setPublicRecord(null);
      setNotFound(false);
      setLoading(false);
      return;
    }

    if (liveMatch) {
      setLoading(false);
      setNotFound(false);
      const canonical = productPathFor(liveMatch.product, allCatalogItems);
      if (window.location.pathname !== canonical || window.location.search) {
        try {
          window.history.replaceState({}, '', canonical);
        } catch {
          /* ignore */
        }
      }
      return;
    }

    let cancelled = false;
    setLoading(true);
    setNotFound(false);
    fetch(`/api/public/products/${encodeURIComponent(routeKey)}`, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error('not-found');
        return await res.json();
      })
      .then((data) => {
        if (cancelled) return;
        if (!data?.ok || !data?.product) {
          setNotFound(true);
          setPublicRecord(null);
          return;
        }
        setPublicRecord(data.product as PublicProductRecord);
        setPublicMeta({
          shopName: data.shopName,
          whatsapp: data.whatsapp,
          phone: data.phone,
          email: data.email,
          location: data.location,
          deliveryFee: data.deliveryFee,
          deliveryMinDays: data.deliveryMinDays,
          deliveryMaxDays: data.deliveryMaxDays,
          returnDays: data.returnDays,
          categories: Array.isArray(data.categories) ? data.categories : undefined
        });
        const targetPath = `/product/${encodeURIComponent(String(data.canonicalSlug || data.product.slug || routeKey))}`;
        if (window.location.pathname !== targetPath || window.location.search) {
          try {
            window.history.replaceState({}, '', targetPath);
          } catch {
            /* ignore */
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setNotFound(true);
          setPublicRecord(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [routeKey, liveMatch, allCatalogItems]);

  const product: ProductItem | null = liveMatch?.product || publicRecord;

  const effectiveSettings = useMemo(() => ({
    ...settings,
    shopName: settings?.shopName || publicMeta.shopName || SHOP.shopName,
    whatsapp: settings?.whatsapp || publicMeta.whatsapp || '',
    phone: settings?.phone || publicMeta.phone || ''
  }), [settings, publicMeta]);

  const priceInfo = useMemo(() => {
    if (!product) return { price: 0, original: 0, percentOff: 0, onSale: false };
    if (liveMatch) {
      return getPriceInfo(product);
    }
    const rec = publicRecord;
    return {
      price: rec?.effectivePrice ?? product.price ?? 0,
      original: rec?.originalPrice ?? product.price ?? 0,
      percentOff: rec?.percentOff ?? 0,
      onSale: Boolean(rec?.onSale)
    };
  }, [product, liveMatch, publicRecord, getPriceInfo]);

  const galleryImages = useMemo(
    () => collectProductImageCandidates(product, { shopLogoUrl: effectiveSettings.logoUrl }),
    [product, effectiveSettings.logoUrl]
  );

  const availableSizes = useMemo(() => {
    if (!product) return [];
    if (Array.isArray(product.availableSizes) && product.availableSizes.length > 0) {
      return product.availableSizes;
    }
    return defaultSizesFor(itemCategoryId(product));
  }, [product]);

  useEffect(() => {
    setActiveImageIdx(0);
    setSelectedSize(availableSizes[0] || '');
    setSelectedComboPartIdx(null);
  }, [product?.id]);

  const selectedComboPart = useMemo(() => {
    if (selectedComboPartIdx === null || !product || !Array.isArray(product.comboParts)) return null;
    return product.comboParts[selectedComboPartIdx] || null;
  }, [product, selectedComboPartIdx]);

  // Keep client <head> metadata synchronized with active product
  useEffect(() => {
    if (!routeKey || !product) return;
    syncProductDocumentHead({
      product,
      price: priceInfo.price,
      shopName: effectiveSettings.shopName,
      shopLogoUrl: effectiveSettings.logoUrl,
      canonicalUrl: productShareLink(product, allCatalogItems)
    });
    return () => {
      restoreDefaultDocumentHead(effectiveSettings.shopName);
    };
  }, [routeKey, product, priceInfo.price, effectiveSettings.shopName, effectiveSettings.logoUrl, allCatalogItems]);

  const buildOrderPayload = useCallback((): ProductItem | null => {
    if (!product) return null;
    const chosenImg = galleryImages[activeImageIdx] || galleryImages[0] || product.imageUrl || '';
    if (selectedComboPart && selectedComboPartIdx !== null) {
      const partLabel = selectedComboPart.name?.trim() || `Piece ${selectedComboPartIdx + 1}`;
      const partImg = selectedComboPart.imageUrl || chosenImg || product.imageUrl;
      return {
        ...product,
        name: `${product.name} — ${partLabel}`,
        price: selectedComboPart.price,
        imageUrl: partImg,
        images: partImg ? [partImg] : product.images,
        selectedImageUrl: partImg,
        comboPartId: selectedComboPart.id,
        comboPartName: partLabel,
        ...(selectedSize ? { selectedSize } : {})
      };
    }
    return {
      ...product,
      imageUrl: chosenImg || product.imageUrl,
      selectedImageUrl: chosenImg || product.imageUrl,
      ...(selectedSize ? { selectedSize } : {})
    };
  }, [product, galleryImages, activeImageIdx, selectedComboPart, selectedComboPartIdx, selectedSize]);

  // Complete queued Order Now immediately after visitor finishes Customer sign-in
  useEffect(() => {
    if (!pendingOrderAfterLogin || !isCustomerAuthenticated || !product) return;
    setPendingOrderAfterLogin(false);
    const itemPayload = buildOrderPayload();
    if (!itemPayload) return;
    setActivePortal('customer');
    setCurrentScreen('store');
    setOrderTargetItem(itemPayload);
    try {
      window.history.replaceState({}, '', '/');
    } catch {
      /* ignore */
    }
    setRouteKey('');
    notifyProductRouteChange();
  }, [
    pendingOrderAfterLogin,
    isCustomerAuthenticated,
    product,
    buildOrderPayload,
    setActivePortal,
    setCurrentScreen,
    setOrderTargetItem
  ]);

  if (!routeKey) return null;

  const leaveToStore = () => {
    setPendingOrderAfterLogin(false);
    try {
      window.history.pushState({}, '', '/');
    } catch {
      /* ignore */
    }
    setRouteKey('');
    notifyProductRouteChange();
    restoreDefaultDocumentHead(effectiveSettings.shopName);
    if (isCustomerAuthenticated) {
      setActivePortal('customer');
      setCurrentScreen('store');
    }
  };

  const handleOrderClick = () => {
    if (!product || product.isOutOfStock) return;
    if (!isCustomerAuthenticated) {
      setPendingOrderAfterLogin(true);
      setActivePortal('customer');
      setIsCustomerAuthOpen(true);
      return;
    }
    const itemPayload = buildOrderPayload();
    if (!itemPayload) return;
    setActivePortal('customer');
    setCurrentScreen('store');
    setOrderTargetItem(itemPayload);
    try {
      window.history.replaceState({}, '', '/');
    } catch {
      /* ignore */
    }
    setRouteKey('');
    notifyProductRouteChange();
  };

  const handleShareClick = async () => {
    if (!product) return;
    const chosenImg = galleryImages[activeImageIdx] || galleryImages[0] || product.imageUrl || '';
    const res = await shareProduct(product, priceInfo.price, effectiveSettings.shopName, allCatalogItems, {
      selectedImageUrl: chosenImg,
      shopLogoUrl: effectiveSettings.logoUrl,
      customerName: isCustomerAuthenticated ? currentCustomer?.name : undefined
    });
    if (res === 'copied') setShareNote('Product link copied!');
    else if (res === 'whatsapp') setShareNote('Opening WhatsApp...');
    else if (res === 'failed') setShareNote('Could not share right now.');
    else return;
    window.setTimeout(() => setShareNote(null), 2600);
  };

  const [waPhotoToast, setWaPhotoToast] = useState<WhatsAppPhotoToastState | null>(null);
  const [sendingPhoto, setSendingPhoto] = useState(false);
  const dismissWaToast = useCallback(() => setWaPhotoToast(null), []);

  const currentImg = galleryImages[activeImageIdx] || galleryImages[0] || '';
  useEffect(() => {
    if (currentImg || product) prewarmProductImage(currentImg, product || undefined);
  }, [currentImg, product]);

  const sizeChart = product
    ? resolveProductSizeChart(product, getCategoryById(itemCategoryId(product))?.name)
    : null;
  const waOpts: ProductWhatsAppOptions | null = product
    ? {
        settings: effectiveSettings,
        product,
        price: priceInfo.price,
        size: selectedSize || undefined,
        customerName: isCustomerAuthenticated ? currentCustomer?.name : undefined,
        isOutOfStock: Boolean(product.isOutOfStock),
        selectedImageUrl: currentImg
      }
    : null;

  const handleSendPhoto = async () => {
    if (!waOpts || sendingPhoto) return;
    setSendingPhoto(true);
    try {
      const outcome = await sendOrSaveProductPhoto(waOpts);
      if (outcome === 'shared') {
        pushCraftToast({ title: 'Photo sent', message: 'Selected image attached via share sheet.', tone: 'success', durationMs: 2800 });
      } else if (outcome === 'saved') {
        pushCraftToast({ title: 'Photo saved', message: 'Attach the saved image in WhatsApp — no screenshot needed.', tone: 'success', durationMs: 3600 });
      } else if (outcome === 'failed') {
        pushCraftToast({ title: 'Could not save photo', message: 'Please try again.', tone: 'error', durationMs: 3000 });
      }
    } finally {
      setSendingPhoto(false);
    }
  };

  return (
    <div
      data-testid="shared-product-view"
      className="min-h-screen bg-[#f8fafc] dark:bg-[#0b101b] text-slate-900 dark:text-slate-100 flex flex-col"
    >
      {/* Clean Top Bar */}
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#0f172a]/95 backdrop-blur border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-5xl mx-auto px-3 sm:px-6 py-2.5 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={leaveToStore}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          >
            <ArrowLeft size={15} />
            <span>{isCustomerAuthenticated ? 'Back to Shop' : 'Visit Store'}</span>
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <img
              src="/assets/brand-icon-192.png"
              alt={effectiveSettings.shopName}
              width={24}
              height={24}
              className="w-6 h-6 rounded-md object-contain bg-[#faf9f4] border border-slate-200 dark:border-slate-700 shrink-0"
            />
            <span className="text-xs sm:text-sm font-extrabold tracking-tight truncate">
              {effectiveSettings.shopName}
            </span>
          </div>

          {product && (
            <button
              type="button"
              onClick={handleShareClick}
              aria-label="Share product"
              data-testid="shared-product-share-btn"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-200 text-white dark:text-slate-900 text-xs font-bold transition-colors cursor-pointer shrink-0"
            >
              <Share2 size={14} />
              <span>Share</span>
            </button>
          )}
        </div>
      </header>

      {shareNote &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="status"
            aria-live="polite"
            className={`fixed left-1/2 -translate-x-1/2 ${
              waPhotoToast ? 'bottom-24 sm:bottom-24' : 'bottom-6'
            } z-[96] max-w-[calc(100vw-1.5rem)] px-3 py-2 rounded-2xl bg-white/95 dark:bg-slate-900/95 text-slate-900 dark:text-slate-100 border border-slate-200/90 dark:border-slate-700/80 shadow-[0_14px_34px_-10px_rgba(15,23,42,0.24)] dark:shadow-[0_18px_40px_-10px_rgba(0,0,0,0.65)] backdrop-blur-md flex items-center gap-2.5 animate-in fade-in slide-in-from-bottom-2 duration-150`}
          >
            <span
              aria-hidden="true"
              className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0"
            >
              <Check size={14} strokeWidth={2.4} />
            </span>
            <span className="text-xs font-semibold leading-tight truncate">{shareNote}</span>
            <button
              type="button"
              onClick={() => setShareNote(null)}
              aria-label="Dismiss notification"
              className="min-w-7 min-h-7 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            >
              <X size={13} />
            </button>
          </div>,
          document.body
        )}

      <main className="flex-1 max-w-5xl w-full mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-5">
        {product && (() => {
          const catObj = getCategoryById(itemCategoryId(product));
          const catSlug = publicRecord?.categorySlug || (catObj ? categorySlugFor(catObj) : '');
          const catName = publicRecord?.categoryName || catObj?.name || '';
          return (
            <nav aria-label="Breadcrumb" className="flex items-center flex-wrap gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <a
                href="/"
                onClick={(e) => {
                  e.preventDefault();
                  leaveToStore();
                }}
                className="hover:text-emerald-600 dark:hover:text-emerald-400 font-medium"
              >
                {effectiveSettings.shopName}
              </a>
              {catSlug && catName && (
                <>
                  <span aria-hidden="true">/</span>
                  <a
                    href={`/category/${encodeURIComponent(catSlug)}`}
                    onClick={(e) => {
                      e.preventDefault();
                      try {
                        window.history.pushState({}, '', `/category/${encodeURIComponent(catSlug)}`);
                      } catch { /* ignore */ }
                      setRouteKey('');
                      notifyProductRouteChange();
                      window.dispatchEvent(new CustomEvent('np-category-route-change'));
                    }}
                    className="hover:text-emerald-600 dark:hover:text-emerald-400 font-medium"
                  >
                    {catName}
                  </a>
                </>
              )}
              <span aria-hidden="true">/</span>
              <span className="text-slate-800 dark:text-slate-200 font-semibold truncate max-w-[220px] sm:max-w-sm">
                {product.name}
              </span>
            </nav>
          );
        })()}

        {loading ? (
          <div
            role="status"
            aria-busy="true"
            aria-label="Loading product"
            className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm grid grid-cols-1 md:grid-cols-2 gap-6 sm:gap-8"
          >
            <div aria-hidden="true" className="aspect-square rounded-2xl np-skeleton" />
            <div aria-hidden="true" className="space-y-4 py-2">
              <div className="h-5 w-24 rounded-full np-skeleton" />
              <div className="h-8 w-3/4 rounded-xl np-skeleton" />
              <div className="h-7 w-1/3 rounded-xl np-skeleton" />
              <div className="h-20 w-full rounded-xl np-skeleton" />
              <div className="h-12 w-full rounded-xl np-skeleton" />
            </div>
          </div>
        ) : notFound || !product ? (
          <div className="max-w-md mx-auto my-12 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-8 text-center shadow-sm space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
              <AlertTriangle size={24} />
            </div>
            <h1 className="text-lg font-extrabold text-slate-900 dark:text-white">
              Product Not Available
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              This item may have been removed or updated. Browse our latest collection in the shop.
            </p>
            <button
              type="button"
              onClick={leaveToStore}
              className="w-full py-3 px-4 rounded-xl bg-[#1d6eed] hover:bg-[#1558c7] text-white text-sm font-bold cursor-pointer transition-colors"
            >
              Browse Shop
            </button>
          </div>
        ) : (
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-4 sm:p-8 shadow-sm grid grid-cols-1 md:grid-cols-2 gap-6 sm:gap-8">
            {/* Primary / Multi-Image Gallery */}
            <div className="space-y-3">
              <div className="relative aspect-square rounded-2xl overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80">
                {currentImg ? (
                  <img
                    src={toHeroImgUrl(currentImg, 800)}
                    alt={product.name}
                    width={800}
                    height={800}
                    fetchPriority="high"
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-xs font-semibold text-slate-400">
                    No product photo
                  </div>
                )}
                {priceInfo.onSale && priceInfo.percentOff > 0 && (
                  <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-rose-600 text-white text-xs font-extrabold shadow">
                    {priceInfo.percentOff}% OFF
                  </span>
                )}
                {product.isOutOfStock && (
                  <div className="absolute inset-0 bg-slate-900/45 flex items-center justify-center">
                    <span className="px-4 py-1.5 rounded-full bg-rose-600 text-white text-xs font-extrabold tracking-wide shadow-lg">
                      OUT OF STOCK
                    </span>
                  </div>
                )}
                {galleryImages.length > 1 && (
                  <>
                    <button
                      type="button"
                      aria-label="Previous image"
                      onClick={() => setActiveImageIdx((i) => (i - 1 + galleryImages.length) % galleryImages.length)}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 dark:bg-slate-900/90 text-slate-800 dark:text-white shadow flex items-center justify-center cursor-pointer"
                    >
                      <ChevronLeft size={18} />
                    </button>
                    <button
                      type="button"
                      aria-label="Next image"
                      onClick={() => setActiveImageIdx((i) => (i + 1) % galleryImages.length)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 dark:bg-slate-900/90 text-slate-800 dark:text-white shadow flex items-center justify-center cursor-pointer"
                    >
                      <ChevronRight size={18} />
                    </button>
                  </>
                )}
              </div>

              {galleryImages.length > 1 && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {galleryImages.map((img, i) => (
                    <button
                      key={`${img}-${i}`}
                      type="button"
                      onClick={() => setActiveImageIdx(i)}
                      aria-label={`View image ${i + 1}`}
                      className={`w-16 h-16 rounded-xl overflow-hidden shrink-0 border-2 transition-all cursor-pointer ${
                        i === activeImageIdx
                          ? 'border-[#1d6eed] ring-2 ring-[#1d6eed]/25'
                          : 'border-slate-200 dark:border-slate-700 opacity-75 hover:opacity-100'
                      }`}
                    >
                      <img
                        src={toHeroImgUrl(img, 320)}
                        alt={`${product.name} — view ${i + 1}`}
                        width={64}
                        height={64}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Product Identity & Actions */}
            <div className="flex flex-col justify-between gap-6">
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  {(product.subcategory || product.category) && (
                    <span className="px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-bold uppercase tracking-wide">
                      {product.subcategory || product.category}
                    </span>
                  )}
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                      product.isOutOfStock
                        ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                        : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                    }`}
                  >
                    {product.isOutOfStock ? 'Out of Stock' : 'In Stock'}
                  </span>
                </div>

                <h1 data-testid="shared-product-title" className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white leading-tight break-words">
                  {product.name}
                </h1>

                <div className="flex items-baseline gap-3">
                  <span data-testid="shared-product-price" className="text-2xl sm:text-3xl font-mono font-extrabold text-[#009b86] dark:text-[#00c4aa]">
                    Rs. {formatSharePrice(priceInfo.price)}
                  </span>
                  {priceInfo.onSale && priceInfo.original > priceInfo.price && (
                    <span className="text-sm sm:text-base font-mono line-through text-slate-400">
                      Rs. {formatSharePrice(priceInfo.original)}
                    </span>
                  )}
                </div>

                {product.description && (
                  <p data-testid="shared-product-description" className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                    {product.description}
                  </p>
                )}

                {availableSizes.length > 0 && !isCombo(product) && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Select Size
                      </span>
                      {sizeChart && (
                        <button
                          type="button"
                          onClick={() => setShowChart(true)}
                          className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                        >
                          <Ruler size={13} />
                          <span>Size & Fit Guide</span>
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {availableSizes.map((sz) => {
                        const active = selectedSize === sz;
                        return (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => setSelectedSize(sz)}
                            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                              active
                                ? 'bg-[#1d6eed] text-white border-[#1d6eed] shadow-xs'
                                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {sz}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {Array.isArray(product.comboParts) && product.comboParts.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Includes {product.comboParts.length} Items · Tap a piece to order separately
                      </span>
                      {selectedComboPartIdx !== null && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedComboPartIdx(null);
                            setActiveImageIdx(0);
                          }}
                          className="text-[11px] font-bold text-[#1d6eed] hover:underline cursor-pointer shrink-0"
                        >
                          Order Full Set
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {product.comboParts.map((cp, idx) => {
                        const isPicked = selectedComboPartIdx === idx;
                        return (
                          <button
                            key={cp.id || idx}
                            type="button"
                            aria-pressed={isPicked}
                            onClick={() => {
                              const nextIdx = isPicked ? null : idx;
                              setSelectedComboPartIdx(nextIdx);
                              if (nextIdx !== null && cp.imageUrl) {
                                const imgMatch = galleryImages.findIndex((u) => u === cp.imageUrl);
                                if (imgMatch >= 0) setActiveImageIdx(imgMatch);
                              } else if (nextIdx === null) {
                                setActiveImageIdx(0);
                              }
                            }}
                            className={`flex items-center gap-2 p-2 rounded-xl border text-left transition-all cursor-pointer ${
                              isPicked
                                ? 'border-[#1d6eed] bg-blue-50/80 dark:bg-blue-950/40 ring-1 ring-[#1d6eed]'
                                : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 hover:border-slate-300 dark:hover:border-slate-700'
                            }`}
                          >
                            {cp.imageUrl && (
                              <img src={cp.imageUrl} alt={cp.name || 'Item'} className="w-10 h-10 rounded-lg object-cover shrink-0" />
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold truncate text-slate-900 dark:text-white">{cp.name || `Piece ${idx + 1}`}</p>
                              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">Rs. {formatSharePrice(cp.price)}</p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                {!product.isOutOfStock && (
                  <button
                    type="button"
                    onClick={handleOrderClick}
                    data-testid="shared-product-order-btn"
                    className="w-full py-3.5 px-5 rounded-2xl bg-[#1d6eed] hover:bg-[#1558c7] active:scale-[0.99] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer"
                  >
                    <ShoppingCart size={17} />
                    <span>
                      {selectedComboPart
                        ? isCustomerAuthenticated
                          ? `Order ${selectedComboPart.name || 'Piece'} · Rs. ${formatSharePrice(selectedComboPart.price)}`
                          : `Sign in to Order ${selectedComboPart.name || 'Piece'}`
                        : isCustomerAuthenticated
                        ? isCombo(product)
                          ? 'Order Full Set'
                          : 'Order Now'
                        : 'Sign in to Order'}
                    </span>
                  </button>
                )}

                {waOpts && (
                  <div className="flex items-center gap-2">
                    <a
                      href={productWhatsAppLink(waOpts)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={async (e) => {
                        e.preventDefault();
                        const res = await openProductWhatsApp(waOpts);
                        setWaPhotoToast({ result: res, waOpts, id: Date.now() });
                      }}
                      className="flex-1 py-3 px-4 rounded-2xl bg-[#25D366] hover:bg-[#1ebe5a] active:scale-[0.99] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-xs transition-all cursor-pointer"
                    >
                      <MessageCircle size={17} />
                      <span>{product.isOutOfStock ? 'Ask on WhatsApp' : 'Chat on WhatsApp'}</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleSendPhoto()}
                      disabled={sendingPhoto}
                      data-testid="shared-product-send-photo-btn"
                      title="Send or save the selected product photo (no screenshot needed)"
                      aria-label="Send selected product photo"
                      className="shrink-0 py-3 px-3.5 rounded-2xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-extrabold text-xs flex items-center justify-center gap-1.5 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-60"
                    >
                      <Share2 size={15} />
                      <span>{sendingPhoto ? 'Sending…' : 'Send Photo'}</span>
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleShareClick}
                  className="w-full py-2.5 px-5 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-bold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Share2 size={15} />
                  <span>Share This Product</span>
                </button>

                {/* Visible Delivery & Return Policy (matches Product Offer schema) */}
                <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 p-3.5 space-y-2 text-xs text-slate-600 dark:text-slate-300">
                  <div className="flex items-start gap-2">
                    <Truck size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <p>
                      <strong className="text-slate-900 dark:text-white">Nepal Delivery &amp; COD:</strong> Ships across all 77 districts in {publicMeta.deliveryMinDays ?? settings?.seo?.deliveryMinDays ?? 1}–{publicMeta.deliveryMaxDays ?? settings?.seo?.deliveryMaxDays ?? 4} days (Rs. {Math.round(publicMeta.deliveryFee ?? settings?.deliveryFee ?? 100)} delivery fee). Cash on Delivery available.
                    </p>
                  </div>
                  <div className="flex items-start gap-2">
                    <ShieldCheck size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <p>
                      <strong className="text-slate-900 dark:text-white">Return Policy:</strong>{' '}
                      {(publicMeta.returnDays ?? settings?.seo?.returnDays ?? 7) > 0
                        ? `${publicMeta.returnDays ?? settings?.seo?.returnDays ?? 7}-day easy return window from ${publicMeta.location || settings?.location || SHOP.location}.`
                        : `Contact ${effectiveSettings.shopName} support for sizing assistance.`}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Visible Customer Reviews & Aggregate Rating (matches Schema.org Review + AggregateRating) */}
        {product && publicRecord?.ratingCount && publicRecord.ratingCount > 0 ? (
          <section
            aria-label="Customer Reviews"
            className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-sm space-y-4"
          >
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                Customer Reviews
              </h2>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 text-xs font-bold border border-amber-200/70 dark:border-amber-800/50">
                <Star size={14} className="fill-current" />
                <span>{Number(publicRecord.ratingAvg || 5).toFixed(1)} / 5</span>
                <span className="opacity-75">({publicRecord.ratingCount} review{publicRecord.ratingCount === 1 ? '' : 's'})</span>
              </div>
            </div>
            {Array.isArray(publicRecord.reviews) && publicRecord.reviews.length > 0 && (
              <div className="grid sm:grid-cols-2 gap-3">
                {publicRecord.reviews.map((rev, idx) => (
                  <article
                    key={rev.id || idx}
                    className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">{rev.author || 'Verified Customer'}</span>
                      <span className="inline-flex items-center gap-0.5 text-amber-500 text-xs font-bold">
                        <Star size={12} className="fill-current" />
                        {rev.rating}
                      </span>
                    </div>
                    {rev.comment && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{rev.comment}</p>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
        ) : null}

        {/* Store Identity & Category Links Footer */}
        <footer className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-1.5 flex-wrap">
            <MapPin size={13} className="text-emerald-600 shrink-0" />
            <strong className="text-slate-700 dark:text-slate-200">{effectiveSettings.shopName}</strong>
            <span>· {publicMeta.location || settings?.location || SHOP.location}</span>
            {(publicMeta.phone || effectiveSettings.phone) && (
              <span>· {publicMeta.phone || effectiveSettings.phone}</span>
            )}
          </div>
          {publicMeta.categories && publicMeta.categories.length > 0 && (
            <nav aria-label="Shop categories" className="flex flex-wrap gap-3">
              {publicMeta.categories.slice(0, 6).map((c) => (
                <a
                  key={c.id}
                  href={`/category/${encodeURIComponent(c.slug)}`}
                  onClick={(e) => {
                    e.preventDefault();
                    try {
                      window.history.pushState({}, '', `/category/${encodeURIComponent(c.slug)}`);
                    } catch { /* ignore */ }
                    setRouteKey('');
                    notifyProductRouteChange();
                    window.dispatchEvent(new CustomEvent('np-category-route-change'));
                  }}
                  className="hover:text-emerald-600 dark:hover:text-emerald-400 font-medium"
                >
                  {c.name}
                </a>
              ))}
            </nav>
          )}
        </footer>
      </main>

      {showChart && product && sizeChart && (
        <SizeChartModal
          title={product.name}
          chart={sizeChart.chart}
          audience={sizeChart.audience}
          audienceLabel={sizeChart.audienceLabel}
          garmentType={sizeChart.garmentType}
          garmentLabel={sizeChart.garmentLabel}
          isAuto={sizeChart.isAuto}
          availableSizes={product.availableSizes}
          onClose={() => setShowChart(false)}
        />
      )}
      <WhatsAppPhotoToast toast={waPhotoToast} onDismiss={dismissWaToast} bottomClassName="bottom-6" zIndexClassName="z-[95]" />
    </div>
  );
};
