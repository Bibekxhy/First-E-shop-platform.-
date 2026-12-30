import { usePersistedState, savePendingGuestOrder, consumePendingGuestOrder } from '../utils/viewState';
import { SaleBanner } from './SaleBanner';
import { SaleAmbience } from './SaleAmbience';
import { StickySaleBar } from './StickySaleBar';
import { resolvePageDecor } from '../data/pageDecorThemes';
import { effectiveLowStockCount, prioritizePromotionalItems } from '../utils/pricing';
import React, { Suspense, useEffect, useLayoutEffect, useState, useRef, useMemo, useCallback, startTransition } from 'react';
import { createPortal } from 'react-dom';
import { lazyNamed } from '../utils/lazyRetry';
import { ModalLoadingSkeleton } from './SkeletonLoaders';
import { useSwipeNav } from '../hooks/useSwipeNav';
import { useCenteredCategoryNav } from '../hooks/useCenteredCategoryNav';
import { useGalleryPinchGrid, type GalleryPinchCommitMeta } from '../hooks/useGalleryPinchGrid';
import {
  computeFocalAnchor,
  computePinchScrollTarget,
  findBestFocalCandidate,
  type FocalCardCandidate,
  type PinchFocalPoint
} from '../utils/galleryPinchMath';
import { computeNewArrivalRanks } from '../utils/newArrivals';
import { SwipeHint } from './SwipeHint';
import { getCustomGridPackById, type GridColumnSlot } from '../data/customGridPacks';
const CustomerGridPopupHud = lazyNamed(() => import('./CustomerGridPopupHud'), 'CustomerGridPopupHud');
import { useStore } from '../context/StoreContext';
import { consumePendingFeedbackOpen } from '../utils/authSessionToken';
import {
  Search,
  ShoppingBag,
  ShoppingCart,
  LayoutGrid,
  Copy,
  Plus,
  Mic,
  MicOff,
  SlidersHorizontal,
  Check,
  X,
  Clock,
  Trash2,
  MessageCircle,
  MoreVertical,
  Heart,
  AlertTriangle,
  Share2,
  Ruler,
  Tag,
  Layers
} from 'lucide-react';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';
import { useFavourites } from '../hooks/useFavourites';
import { useLongPress } from '../hooks/useLongPress';
import { ApparelCategory, GenderMode, ProductGroup, ProductItem } from '../types/store';
import { itemCategoryId, itemMatchesCategory, itemMatchesSubcategory, defaultSizesFor, defaultSubId, getCategoryById } from '../data/categories';
import { CategoryArt } from './CategoryArt';
import { matchesSearch } from '../utils/search';
import { productWhatsAppLink, openProductWhatsApp, prewarmProductImage, type ProductWhatsAppOptions } from '../utils/whatsapp';
import { WhatsAppPhotoToast, sendOrSaveProductPhoto, type WhatsAppPhotoToastState } from './WhatsAppPhotoToast';
import { shareProduct } from '../utils/shareProduct';
import { resolveProductSizeChart } from '../utils/sizeChart';
import { matchesProductCode } from '../utils/productCode';
import { isCombo } from '../utils/combo';
import { isAnimationRemoved, isAnimationClassDisabled } from '../utils/animations';
import { FeedbackModal, ProductRatingLine, useFeedbackSummary, useMyProductRatings } from './ProductFeedback';
import { HeartBurst } from './HeartBurst';
import { ProductCardImageGallery } from './ProductCardImageGallery';
import { ComboCardMedia } from './ComboCardShowcase';
import { LazyProductImage } from './LazyProductImage';
import { toOptimizedImgUrl } from '../utils/thumbUrl';
import { CatalogSkeleton } from './CatalogSkeleton';
import { CatalogFilterSidebar, type AvailabilityFilter } from './CatalogFilterSidebar';
import { recordModalOrigin, prefersReducedMotionNow, pushCraftToast } from '../utils/craftMotion';
import {
  smoothScrollTo,
  type SmoothScrollHandle
} from '../utils/smoothScroll';

const SizeChartModal = lazyNamed(() => import('./SizeChartModal'), 'SizeChartModal');
const AddTileModal = lazyNamed(() => import('./AddTileModal'), 'AddTileModal');
const ProductFullViewModal = lazyNamed(() => import('./ProductFullViewModal'), 'ProductFullViewModal');
import {
  normalizeGender,
  getGenderCollectionTitle,
  getGenderIcon,
  getGenderLabel
} from '../utils/gender';

const SEARCH_HISTORY_KEY = 'np_search_history_v1';

const STANDARD_SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL', 'Free Size'];
const sortCatalogSizes = (sizes: Iterable<string>): string[] => {
  return Array.from(new Set(Array.from(sizes).map((s) => s.trim()).filter(Boolean))).sort((a, b) => {
    const idxA = STANDARD_SIZE_ORDER.findIndex((s) => s.toLowerCase() === a.toLowerCase());
    const idxB = STANDARD_SIZE_ORDER.findIndex((s) => s.toLowerCase() === b.toLowerCase());
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    const numA = Number(a);
    const numB = Number(b);
    if (!Number.isNaN(numA) && !Number.isNaN(numB)) return numA - numB;
    return a.localeCompare(b);
  });
};

// New Arrivals is automatic: it always holds the latest products added (newest first), up to this many

export const ProductCatalog: React.FC<{ guestMode?: boolean }> = ({ guestMode = false }) => {
  const {
    groups,
    gender,
    setGender,
    selectedCategory,
    setSelectedCategory,
    selectedSubcategory,
    setSelectedSubcategory,
    searchQuery: storeSearchQuery,
    setSearchQuery: setStoreSearchQuery,
    setZoomedImage,
    setOrderTargetItem,
    setFloatingGroup,
    settings,
    currentCustomer,
    customerOrders,
    isCustomerAuthenticated,
    isOwnerLoggedIn,
    isServiceLoggedIn,
    activePortal,
    currentScreen,
    setIsCustomerAuthOpen,
    catalogLoading,
    getEffectivePrice,
    getPriceInfo,
    setIsManageTitlesOpen,
    categories,
    allCategories,
    productGridColumns,
    setProductGridColumns
  } = useStore();

  // Homepage (guestMode) search is strictly ephemeral: never reads or writes customer search state
  const [guestSearchQuery, setGuestSearchQuery] = useState('');
  const searchQuery = guestMode ? guestSearchQuery : storeSearchQuery;
  const setSearchQuery = guestMode ? setGuestSearchQuery : setStoreSearchQuery;

  const { isFavourite, toggleFavourite } = useFavourites();
  const [favBurst, setFavBurst] = useState<{ id: string; key: number } | null>(null);
  const favBurstTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (favBurstTimerRef.current !== null) window.clearTimeout(favBurstTimerRef.current);
    };
  }, []);
  const triggerFavBurst = useCallback((id: string) => {
    if (favBurstTimerRef.current !== null) window.clearTimeout(favBurstTimerRef.current);
    setFavBurst({ id, key: Date.now() });
    favBurstTimerRef.current = window.setTimeout(() => {
      setFavBurst(null);
      favBurstTimerRef.current = null;
    }, 700);
  }, []);
  // 3-dot menu on a product card (fixed-positioned and clamped so it never goes off screen)
  const [chartFor, setChartFor] = useState<ProductItem | null>(null);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [waPhotoToast, setWaPhotoToast] = useState<WhatsAppPhotoToastState | null>(null);
  const dismissWaPhotoToast = useCallback(() => setWaPhotoToast(null), []);
  // skeleton only while the first fetch is out; if the server never answers (offline) it stops after 8 seconds
  const [skelExpired, setSkelExpired] = useState(false);
  useEffect(() => { if (!catalogLoading) return; const t = window.setTimeout(() => setSkelExpired(true), 8000); return () => window.clearTimeout(t); }, [catalogLoading]);
  const showSkeleton = catalogLoading && !skelExpired;
  const [cardMenu, setCardMenu] = useState<{ id: string; top: number; left: number } | null>(null);
  const cardMenuElRef = useRef<HTMLDivElement | null>(null);
  const cardMenuTriggerRef = useRef<HTMLButtonElement | null>(null);

  // Dismiss 3-dot menu on outside interaction, Escape, scroll, resize, or grid column changes
  // without mounting a full-screen overlay that blocks header 1-4 zoom buttons or pinch gestures.
  useEffect(() => {
    if (!cardMenu) return;
    const closeMenu = () => {
      setCardMenu(null);
      cardMenuTriggerRef.current = null;
    };
    const isInsideMenuOrTrigger = (target: EventTarget | null) => {
      if (!(target instanceof Node)) return false;
      if (cardMenuElRef.current?.contains(target)) return true;
      if (cardMenuTriggerRef.current?.contains(target)) return true;
      return false;
    };
    const onPointerDown = (e: PointerEvent) => {
      if (isInsideMenuOrTrigger(e.target)) return;
      closeMenu();
    };
    const onClickCapture = (e: MouseEvent) => {
      const target = e.target;
      if (isInsideMenuOrTrigger(target)) return;
      if (target instanceof Element && target.closest('[data-card-menu-trigger="true"]')) return;
      closeMenu();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const trigger = cardMenuTriggerRef.current;
        closeMenu();
        trigger?.focus();
      }
    };
    const onViewportChange = () => closeMenu();

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('click', onClickCapture, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onViewportChange, { passive: true });
    window.addEventListener('resize', onViewportChange, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('click', onClickCapture, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onViewportChange);
      window.removeEventListener('resize', onViewportChange);
    };
  }, [cardMenu]);

  useEffect(() => {
    setCardMenu(null);
    cardMenuTriggerRef.current = null;
  }, [productGridColumns]);
  const [feedbackProduct, setFeedbackProduct] = useState<ProductItem | null>(null);
  const [feedbackWrite, setFeedbackWrite] = useState(false); // true only when opened from a delivered-order message
  // "Order now" on a back-in-stock message in the inbox opens the order screen for that product (same as the Order button on its card)
  useEffect(() => {
    const on = (e: Event) => {
      if (guestMode || !isCustomerAuthenticated) {
        setIsCustomerAuthOpen(true);
        return;
      }
      const id = String((e as CustomEvent).detail?.productId || '');
      for (const g of groups) { const hit = (g.items || []).find((it) => it.id === id); if (hit) { handleAddToCart(hit); return; } }
    };
    window.addEventListener('np-order-product', on);
    return () => window.removeEventListener('np-order-product', on);
  }, [groups, guestMode, isCustomerAuthenticated]);
  // "Rate now" in the customer's inbox or orders modal opens the reviews box for that product
  useEffect(() => {
    const openFor = (id: string, write: boolean) => {
      if (!id) return false;
      for (const g of groups) {
        const hit = (g.items || []).find((it) => it.id === id);
        if (hit) {
          setFeedbackWrite(!guestMode && isCustomerAuthenticated && write);
          setFeedbackProduct(hit);
          return true;
        }
      }
      return false;
    };
    const pending = consumePendingFeedbackOpen();
    if (pending) {
      openFor(pending.productId, Boolean(pending.write));
    }
    const on = (e: Event) => {
      const id = String((e as CustomEvent).detail?.productId || '');
      const write = Boolean((e as CustomEvent).detail?.write);
      if (openFor(id, write)) {
        consumePendingFeedbackOpen();
      }
    };
    window.addEventListener('np-open-feedback', on);
    return () => window.removeEventListener('np-open-feedback', on);
  }, [groups, guestMode, isCustomerAuthenticated]);
  const feedbackSessionKey = `${currentCustomer?.customerNumber || (isOwnerLoggedIn ? 'owner' : isServiceLoggedIn ? 'service' : 'public')}:${isCustomerAuthenticated ? '1' : '0'}:${isOwnerLoggedIn ? '1' : '0'}:${isServiceLoggedIn ? '1' : '0'}`;
  const ratingSummary = useFeedbackSummary(true, feedbackSessionKey);
  const myRatings = useMyProductRatings();
  const deliveredProductIds = useMemo(() => {
    const s = new Set<string>();
    for (const o of customerOrders || []) {
      if (o?.status !== 'completed') continue;
      for (const it of o.items || []) {
        if (it?.productId) s.add(String(it.productId));
      }
    }
    return s;
  }, [customerOrders]);
  const [isAddTileOpen, setIsAddTileOpen] = useState(false);
  const [selectedItemSizes, setSelectedItemSizes] = useState<Record<string, string>>({});
  const cardActiveImagesRef = useRef<Record<string, string>>({});
  const cardActiveIndexRef = useRef<Record<string, number>>({});
  const [fullViewTarget, setFullViewTarget] = useState<{
    item: ProductItem;
    initialImageIndex: number;
    initialFrameIndex?: number;
    initialComboPartIndex?: number;
    group: ProductGroup;
  } | null>(null);

  const fullViewDelayTimerRef = useRef<number | null>(null);
  const cancelPendingFullView = useCallback(() => {
    if (fullViewDelayTimerRef.current !== null) {
      window.clearTimeout(fullViewDelayTimerRef.current);
      fullViewDelayTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => cancelPendingFullView(), [cancelPendingFullView]);

  // Open Full-Screen Product View when triggered from Available Now strip, ImageZoomModal header button, or brief hold
  useEffect(() => {
    const AVAILABLE_DETAIL_OPEN_DELAY_MS = 300;
    const onOpenFullView = (e: Event) => {
      const detail = (e as CustomEvent)?.detail || {};
      const productId = String(detail.productId || '');
      if (!productId) return;
      for (const g of groups) {
        const hit = (g.items || []).find((it) => it.id === productId);
        if (hit) {
          cancelPendingFullView();
          const nextTarget = {
            item: hit,
            initialImageIndex: typeof detail.initialImageIndex === 'number' ? detail.initialImageIndex : (cardActiveIndexRef.current[hit.id] ?? 0),
            initialFrameIndex: typeof detail.initialFrameIndex === 'number' ? detail.initialFrameIndex : undefined,
            initialComboPartIndex: typeof detail.initialComboPartIndex === 'number' ? detail.initialComboPartIndex : undefined,
            group: g
          };
          if (!hit.isOutOfStock && !detail.skipDelay) {
            fullViewDelayTimerRef.current = window.setTimeout(() => {
              fullViewDelayTimerRef.current = null;
              setFullViewTarget(nextTarget);
            }, AVAILABLE_DETAIL_OPEN_DELAY_MS);
          } else {
            setFullViewTarget(nextTarget);
          }
          return;
        }
      }
    };
    window.addEventListener('np-open-full-view', onOpenFullView);
    return () => window.removeEventListener('np-open-full-view', onOpenFullView);
  }, [groups, cancelPendingFullView]);

  // Brief press-and-hold on any product card smoothly triggers full-screen view
  const {
    holdingKey: holdingCardId,
    getHandlers: getCardLongPressHandlers,
    cancel: cancelCardLongPress
  } = useLongPress<string>(
    (productId) => {
      for (const g of groups) {
        const hit = (g.items || []).find((it) => it.id === productId);
        if (hit) {
          setCardMenu(null);
          cardMenuTriggerRef.current = null;
          setFullViewTarget({
            item: hit,
            initialImageIndex: cardActiveIndexRef.current[hit.id] ?? 0,
            group: g
          });
          return;
        }
      }
    },
    {
      delayMs: 420,
      moveTolerancePx: 10,
      ignoreInteractiveChildren: true,
      enabled: !fullViewTarget
    }
  );
  const [displayLimit, setDisplayLimit] = usePersistedState<number>('shop_limit', 24, (v) => typeof v === 'number' && v >= 24 && v <= 5000); // "Show more" is remembered so the scroll spot can be reached after a refresh
  const [minPrice, setMinPrice] = usePersistedState<string>('shop_min_price', '', (v) => typeof v === 'string');
  const [maxPrice, setMaxPrice] = usePersistedState<string>('shop_max_price', '', (v) => typeof v === 'string');
  const [selectedSizes, setSelectedSizes] = usePersistedState<string[]>(
    'shop_sizes',
    [],
    (v) => Array.isArray(v) && v.every((x) => typeof x === 'string')
  );
  const [availability, setAvailability] = usePersistedState<AvailabilityFilter>(
    'shop_avail',
    'all',
    (v) => v === 'all' || v === 'in_stock' || v === 'out_of_stock'
  );
  const [onSaleOnly, setOnSaleOnly] = usePersistedState<boolean>(
    'shop_on_sale',
    false,
    (v) => typeof v === 'boolean'
  );
  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);

  const openOnSaleFilter = useCallback((catId?: string) => {
    if (catId && catId !== 'all') {
      setSelectedCategory(catId as ApparelCategory);
      setSelectedSubcategory('all');
      setOnSaleOnly(true);
    } else {
      setSelectedCategory('all');
      setSelectedSubcategory('all');
      setOnSaleOnly(true);
    }
    setSearchQuery('');
  }, [setSelectedCategory, setSelectedSubcategory, setOnSaleOnly, setSearchQuery]);

  const openOnSaleFilterRef = useRef(openOnSaleFilter);
  openOnSaleFilterRef.current = openOnSaleFilter;

  // Honor direct /?sale=1 share link (runs once on mount)
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get('sale') === '1') {
        const catParam = url.searchParams.get('cat') || undefined;
        url.searchParams.delete('sale');
        url.searchParams.delete('cat');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
        openOnSaleFilterRef.current(catParam);
      }
    } catch { /* ignore */ }
  }, []);

  // Honor homepage quick-jump "On Sale" trigger
  useEffect(() => {
    const onJumpSale = () => openOnSaleFilterRef.current();
    window.addEventListener('np-homepage-jump-sale', onJumpSale);
    return () => window.removeEventListener('np-homepage-jump-sale', onJumpSale);
  }, []);

  // Automatically continue a guest's chosen product/size order right after they sign in
  useEffect(() => {
    if (
      guestMode ||
      !isCustomerAuthenticated ||
      !currentCustomer?.customerNumber ||
      activePortal !== 'customer' ||
      currentScreen !== 'store' ||
      groups.length === 0
    ) {
      return;
    }
    const pending = consumePendingGuestOrder();
    if (!pending) return;

    let matchedItem: ProductItem | null = null;
    for (const g of groups) {
      const hit = (g.items || []).find((it) => it.id === pending.productId);
      if (hit) {
        matchedItem = hit;
        break;
      }
    }
    if (!matchedItem || matchedItem.isOutOfStock) return;

    const defaultSizes =
      matchedItem.availableSizes && matchedItem.availableSizes.length > 0
        ? matchedItem.availableSizes
        : defaultSizesFor(itemCategoryId(matchedItem));
    const chosenSize =
      (pending.selectedSize && (!matchedItem.availableSizes?.length || matchedItem.availableSizes.includes(pending.selectedSize))
        ? pending.selectedSize
        : defaultSizes[0]) || 'Free Size';
    const activeImage =
      pending.selectedImageUrl ||
      (matchedItem.imageUrl && matchedItem.imageUrl.trim()) ||
      (Array.isArray(matchedItem.images) && matchedItem.images.find(Boolean)) ||
      matchedItem.imageUrl;

    const hasMultiParts = Array.isArray(pending.comboSelectedParts) && pending.comboSelectedParts.length >= 2;
    setOrderTargetItem({
      ...matchedItem,
      ...(pending.productName ? { name: pending.productName } : {}),
      ...(typeof pending.comboPartPrice === 'number' ? { price: pending.comboPartPrice } : {}),
      ...(pending.comboPartId ? { comboPartId: pending.comboPartId } : {}),
      ...(pending.comboPartName ? { comboPartName: pending.comboPartName } : {}),
      ...(hasMultiParts ? { comboSelectedParts: pending.comboSelectedParts } : {}),
      ...(hasMultiParts
        ? { images: pending.comboSelectedParts!.map((p) => p.imageUrl).filter(Boolean) }
        : pending.comboPartId && activeImage
        ? { images: [activeImage] }
        : {}),
      imageUrl: activeImage,
      selectedImageUrl: activeImage,
      selectedSize: chosenSize
    });
    pushCraftToast({
      title: 'Continuing your order',
      message: `${pending.productName || matchedItem.name} is ready to confirm.`,
      tone: 'success',
      durationMs: 2800
    });
  }, [
    guestMode,
    isCustomerAuthenticated,
    currentCustomer?.customerNumber,
    activePortal,
    currentScreen,
    groups,
    setOrderTargetItem
  ]);

  useEffect(() => {
    if (!isMobileFilterOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMobileFilterOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    document.body.dataset.npFilterOpen = 'true';
    document.body.classList.add('overflow-hidden');
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      delete document.body.dataset.npFilterOpen;
      if (
        document.body.dataset.npAppModalOpen !== 'true' &&
        document.body.dataset.npOwnerToolOpen !== 'true' &&
        document.body.dataset.npFullViewOpen !== 'true' &&
        document.body.dataset.npDrawerOpen !== 'true'
      ) {
        document.body.classList.remove('overflow-hidden');
      }
    };
  }, [isMobileFilterOpen]);

  const firstFilterRun = useRef(true);
  const [outOfStockToast, setOutOfStockToast] = useState<{ itemName: string; whatsappUrl: string; waOpts: ProductWhatsAppOptions } | null>(null);
  const outOfStockToastTimerRef = useRef<number | null>(null);
  const showOutOfStockToast = (payload: { itemName: string; whatsappUrl: string; waOpts: ProductWhatsAppOptions }) => {
    if (outOfStockToastTimerRef.current !== null) window.clearTimeout(outOfStockToastTimerRef.current);
    setOutOfStockToast(payload);
    outOfStockToastTimerRef.current = window.setTimeout(() => {
      outOfStockToastTimerRef.current = null;
      setOutOfStockToast(null);
    }, 4500);
  };
  useEffect(() => () => {
    if (outOfStockToastTimerRef.current !== null) window.clearTimeout(outOfStockToastTimerRef.current);
  }, []);

  useEffect(() => {
    if (firstFilterRun.current) { firstFilterRun.current = false; return; } // not on the first render: a refresh keeps the list length
    setDisplayLimit(24);
  }, [selectedCategory, selectedSubcategory, searchQuery, minPrice, maxPrice, selectedSizes, availability, onSaleOnly]);

  // Search History State & Hold-to-Delete (disabled on homepage guestMode)
  const [searchHistory, setSearchHistory] = useState<string[]>(() => {
    if (guestMode) return [];
    try {
      const saved = localStorage.getItem(SEARCH_HISTORY_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [isSearchFocused, setIsSearchFocused] = useState<boolean>(false);
  const [pendingDeleteHistoryItem, setPendingDeleteHistoryItem] = useState<string | null>(null);

  const holdTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchContainerRef = React.useRef<HTMLDivElement>(null);

  // Close search dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(event.target as Node)) {
        setIsSearchFocused(false);
        setPendingDeleteHistoryItem(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const saveToSearchHistory = (term: string) => {
    if (guestMode) return;
    const clean = term.trim();
    if (!clean || clean.length < 2) return;
    const updated = [clean, ...searchHistory.filter((item) => item.toLowerCase() !== clean.toLowerCase())].slice(0, 10);
    setSearchHistory(updated);
    try {
      localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(updated));
    } catch {}
  };

  // Voice search via Web Speech API
  const [voiceToast, setVoiceToast] = useState<string | null>(null);
  const voiceToastTimerRef = useRef<number | null>(null);
  const showVoiceToast = (msg: string, ms = 3000) => {
    if (voiceToastTimerRef.current !== null) window.clearTimeout(voiceToastTimerRef.current);
    setVoiceToast(msg);
    voiceToastTimerRef.current = window.setTimeout(() => {
      setVoiceToast(null);
      voiceToastTimerRef.current = null;
    }, ms);
  };

  const {
    isSupported: isVoiceSupported,
    isListening: isVoiceListening,
    interimTranscript: voiceInterimTranscript,
    toggleListening: toggleVoiceSearch,
    stopListening: stopVoiceSearch,
  } = useSpeechRecognition({
    cleanCommand: true,
    // One phrase per tap: the phone ends the listening by itself when you stop talking. (Continuous mode is unreliable on many Android phones.)
    continuous: false,
    // Product names are English words (hoodie, cargo pants). A phone set to Nepali would write them in Devanagari and nothing would match.
    lang: 'en-IN',
    silenceTimeoutMs: 2200,
    interimResults: true,
    onResult: (transcriptText, isFinal) => {
      if (transcriptText) {
        setSearchQuery(transcriptText);
        if (isFinal) {
          saveToSearchHistory(transcriptText);
          showVoiceToast(`Searching: "${transcriptText}"`, 3000);
        }
      }
    },
    onError: (err) => {
      showVoiceToast(err, 4000);
    }
  });

  const deleteSearchHistoryItem = (itemToDelete: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const updated = searchHistory.filter((i) => i !== itemToDelete);
    setSearchHistory(updated);
    setPendingDeleteHistoryItem(null);
    try {
      localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(updated));
    } catch {}
  };

  const handleHistoryItemTouchStart = (item: string) => {
    if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
    holdTimerRef.current = setTimeout(() => {
      setPendingDeleteHistoryItem(item);
    }, 450);
  };

  const handleHistoryItemTouchEnd = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  // Homepage (guestMode) owns an independent local grid column state (1..4) so pinch zoom works smoothly
  // without mutating any signed-in customer account's saved grid layout.
  const [guestGridColumns, setGuestGridColumns] = useState<GridColumnSlot>(4);
  const rawGridColumns = guestMode ? guestGridColumns : productGridColumns;
  const columns = ([1, 2, 3, 4].includes(rawGridColumns) ? rawGridColumns : 4) as GridColumnSlot;
  const isSingle = columns === 1;
  const isCompact = columns >= 3;

  // Focal card scroll anchor: locks onto the pinched product card across continuous multi-step transitions (1 <-> 2 <-> 3 <-> 4)
  const gestureFocalRef = useRef<{
    id: string;
    anchorRatio: number;
    targetClientY: number;
    headerClearance: number;
  } | null>(null);
  const pendingScrollAnchorRef = useRef<{
    id: string;
    anchorRatio: number;
    targetClientY: number;
    headerClearance: number;
  } | null>(null);
  const animationsDisabled = isAnimationRemoved(settings, 'pageTransitions');

  const getStickyHeaderClearance = useCallback((): number => {
    if (typeof document === 'undefined') return 72;
    const header = document.querySelector<HTMLElement>('header');
    if (!header) return 72;
    const bottom = header.getBoundingClientRect().bottom;
    return Number.isFinite(bottom) ? Math.max(0, Math.min(180, bottom)) : 72;
  }, []);

  const lockFocalCard = useCallback(
    (
      focalPoint: PinchFocalPoint,
      container: HTMLDivElement,
      meta?: GalleryPinchCommitMeta
    ) => {
      const cards = container.querySelectorAll<HTMLElement>('[data-product-card-id]');
      if (!cards.length) return null;

      const candidates: FocalCardCandidate[] = [];
      cards.forEach((card) => {
        const id = card.dataset.productCardId;
        if (!id) return;
        const rect = card.getBoundingClientRect();
        candidates.push({
          id,
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom
        });
      });

      const best = findBestFocalCandidate(candidates, focalPoint);
      if (!best) return null;

      const headerClearance = getStickyHeaderClearance();
      const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 800;
      const effectiveClientY = meta?.isSyntheticCenter
        ? Math.max(headerClearance + 24, Math.min(viewportHeight - 24, (best.top + best.bottom) / 2))
        : focalPoint.clientY;
      const { anchorRatio, targetClientY } = computeFocalAnchor(
        { top: best.top, height: best.bottom - best.top },
        effectiveClientY,
        { headerClearance, viewportHeight }
      );

      const locked = {
        id: best.id,
        anchorRatio,
        targetClientY,
        headerClearance
      };
      gestureFocalRef.current = locked;
      return locked;
    },
    [getStickyHeaderClearance]
  );

  const handlePinchStart = useCallback(
    (focalPoint: PinchFocalPoint, container: HTMLDivElement, meta?: GalleryPinchCommitMeta) => {
      cancelCardLongPress();
      setCardMenu(null);
      cardMenuTriggerRef.current = null;
      lockFocalCard(focalPoint, container, meta);
    },
    [cancelCardLongPress, lockFocalCard]
  );

  const captureFocalCard = useCallback(
    (focalPoint: PinchFocalPoint, container: HTMLDivElement, meta?: GalleryPinchCommitMeta) => {
      const currentLock = gestureFocalRef.current;
      if (currentLock) {
        const escapedId = currentLock.id.replace(/["\\]/g, '\\$&');
        const stillMounted = container.querySelector<HTMLElement>(`[data-product-card-id="${escapedId}"]`);
        if (stillMounted) {
          const headerClearance = getStickyHeaderClearance();
          const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 800;
          const minY = Math.min(viewportHeight - 24, headerClearance + 16);
          const maxY = Math.max(minY, viewportHeight - 24);
          const nextTargetY = meta?.isSyntheticCenter
            ? currentLock.targetClientY
            : Math.max(minY, Math.min(maxY, focalPoint.clientY));
          const updated = {
            id: currentLock.id,
            anchorRatio: currentLock.anchorRatio,
            targetClientY: nextTargetY,
            headerClearance
          };
          gestureFocalRef.current = updated;
          pendingScrollAnchorRef.current = updated;
          return;
        }
      }

      const fresh = lockFocalCard(focalPoint, container, meta);
      if (fresh) {
        pendingScrollAnchorRef.current = fresh;
      }
    },
    [getStickyHeaderClearance, lockFocalCard]
  );

  const handlePinchEnd = useCallback(() => {
    gestureFocalRef.current = null;
  }, []);

  const [hudChangeKey, setHudChangeKey] = useState(0);
  const [btnHud, setBtnHud] = useState<{ visible: boolean; cols: GridColumnSlot }>({
    visible: false,
    cols: columns as GridColumnSlot
  });
  const btnHudTimerRef = useRef<number | null>(null);
  const prevColumnsRef = useRef<number>(columns);
  const lastPinchCommitAtRef = useRef<number>(0);
  const deferredSlot4HudAtRef = useRef<number>(0);

  // Strictly isolate home screen (guestMode) and logged-out views from all custom anime grid effects, audio & default grid pop-ups.
  const isSignedInCustomerShop = !guestMode && isCustomerAuthenticated && Boolean(currentCustomer);
  const effectiveCustomGridPackId = isSignedInCustomerShop ? settings?.customGridPackId : undefined;
  const accountCloseGridPopup = isSignedInCustomerShop
    ? (currentCustomer?.preferences?.closeGridPopup ?? true)
    : false;
  // Homepage (guestMode) NEVER displays any grid pop-up messages (no default column HUD or anime pop-up).
  const suppressGridPopup = guestMode || accountCloseGridPopup;
  const accountAnimationsEnabled =
    isSignedInCustomerShop &&
    !accountCloseGridPopup &&
    Boolean(currentCustomer?.preferences?.gridAnimations);
  const accountMusicEnabled =
    isSignedInCustomerShop &&
    !accountCloseGridPopup &&
    Boolean(currentCustomer?.preferences?.gridMusic);

  const getGridHudHoldMs = useCallback(
    (nextCols: GridColumnSlot, isPinch: boolean): number => {
      const pack = getCustomGridPackById(effectiveCustomGridPackId);
      const baseHold = pack && pack.peakSlot === nextCols ? (isPinch ? 1400 : 1500) : (isPinch ? 950 : 1050);
      if (
        accountAnimationsEnabled &&
        pack?.worldAnimation &&
        pack.worldAnimation.triggerSlot === nextCols
      ) {
        const blastDelayMs = accountMusicEnabled
          ? pack.worldAnimation.musicSyncDelayMs
          : pack.worldAnimation.silentDelayMs;
        // If the world blast fires earlier than the standard peak hold (e.g. Jiraiya's 600ms choir drop),
        // shrink the 4th pop-up right INTO the opaque Sakuga impact flash for perfectly balanced timing.
        if (blastDelayMs < baseHold) {
          return Math.max(320, blastDelayMs - 210);
        }
      }
      return baseHold;
    },
    [effectiveCustomGridPackId, accountAnimationsEnabled, accountMusicEnabled]
  );

  const {
    gridContainerRef,
    setGridContainerRef,
    isPinching,
    previewOrigin,
    syncPreviewOrigin,
    hudVisible,
    hudColumns
  } = useGalleryPinchGrid<HTMLDivElement>({
    columns,
    onColumnsChange: (nextCols) => {
      lastPinchCommitAtRef.current = Date.now();
      if (!suppressGridPopup) {
        setHudChangeKey((k) => k + 1);
      }
      if (guestMode) {
        setGuestGridColumns(nextCols);
      } else {
        setProductGridColumns(nextCols);
      }
    },
    enabled: !chartFor && !feedbackProduct && !isAddTileOpen,
    reducedMotion: animationsDisabled,
    showHudEnabled: !suppressGridPopup,
    onPinchStart: handlePinchStart,
    onBeforeColumnChange: captureFocalCard,
    onPinchEnd: handlePinchEnd,
    getHudDurationMs: (nextCols) => getGridHudHoldMs(nextCols, true)
  });

  useEffect(() => {
    setCardMenu(null);
    cardMenuTriggerRef.current = null;
  }, [guestGridColumns]);

  useEffect(() => {
    return () => {
      if (btnHudTimerRef.current !== null) window.clearTimeout(btnHudTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const prev = prevColumnsRef.current;
    if (prev === columns) return;
    prevColumnsRef.current = columns;
    if (suppressGridPopup) return;
    // Skip duplicate timer when the change just came from useGalleryPinchGrid (which already drives hudVisible)
    if (Date.now() - lastPinchCommitAtRef.current < 120) return;
    // Skip duplicate pop-up when the Grid 4 HUD already fired immediately on tap before the atomic flash commit
    if (columns === 4 && Date.now() - deferredSlot4HudAtRef.current < 2600) {
      deferredSlot4HudAtRef.current = 0;
      return;
    }
    const nextCols = columns as GridColumnSlot;
    gestureFocalRef.current = null;
    setHudChangeKey((k) => k + 1);
    setBtnHud({ visible: true, cols: nextCols });
    if (btnHudTimerRef.current !== null) window.clearTimeout(btnHudTimerRef.current);
    const holdMs = getGridHudHoldMs(nextCols, false);
    btnHudTimerRef.current = window.setTimeout(() => {
      setBtnHud((curr) => ({ ...curr, visible: false }));
      btnHudTimerRef.current = null;
    }, holdMs);
  }, [columns, suppressGridPopup, getGridHudHoldMs]);

  useEffect(() => {
    if (!isSignedInCustomerShop || typeof window === 'undefined') return;
    const onSlotTap = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ slot?: number; sameSlot?: boolean; deferredCommit?: boolean }>
      ).detail;
      if (!detail?.sameSlot && !detail?.deferredCommit) return;
      const tappedSlot = Number(detail.slot);
      if (![1, 2, 3, 4].includes(tappedSlot)) return;
      if (detail.deferredCommit && tappedSlot === 4) {
        deferredSlot4HudAtRef.current = Date.now();
      }
      const nextCols = tappedSlot as GridColumnSlot;
      setHudChangeKey((k) => k + 1);
      setBtnHud({ visible: true, cols: nextCols });
      if (btnHudTimerRef.current !== null) window.clearTimeout(btnHudTimerRef.current);
      const holdMs = getGridHudHoldMs(nextCols, false);
      btnHudTimerRef.current = window.setTimeout(() => {
        setBtnHud((curr) => ({ ...curr, visible: false }));
        btnHudTimerRef.current = null;
      }, holdMs);
    };
    window.addEventListener('np-grid-slot-tap', onSlotTap);
    return () => window.removeEventListener('np-grid-slot-tap', onSlotTap);
  }, [isSignedInCustomerShop, getGridHudHoldMs]);

  useLayoutEffect(() => {
    const anchor = pendingScrollAnchorRef.current;
    if (!anchor) return;
    pendingScrollAnchorRef.current = null;
    const container = gridContainerRef.current;
    if (!container) return;
    const escapedId = anchor.id.replace(/["\\]/g, '\\$&');
    const card = container.querySelector<HTMLElement>(`[data-product-card-id="${escapedId}"]`);
    if (!card) return;
    const newRect = card.getBoundingClientRect();
    if (newRect.height <= 0) return;

    const maxScrollY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const { nextScrollY, delta } = computePinchScrollTarget({
      currentScrollY: window.scrollY,
      maxScrollY,
      newCardTop: newRect.top,
      newCardHeight: newRect.height,
      anchorRatio: anchor.anchorRatio,
      targetClientY: anchor.targetClientY,
      headerClearance: anchor.headerClearance,
      viewportHeight: window.innerHeight
    });

    if (Math.abs(delta) > 1) {
      const docEl = document.documentElement;
      const prevBehavior = docEl.style.scrollBehavior;
      docEl.style.scrollBehavior = 'auto';
      window.scrollTo({ top: nextScrollY, behavior: 'instant' as ScrollBehavior });
      docEl.style.scrollBehavior = prevBehavior;
    }

    const updatedRect = card.getBoundingClientRect();
    syncPreviewOrigin({
      clientX: updatedRect.left + updatedRect.width / 2,
      clientY: updatedRect.top + updatedRect.height * anchor.anchorRatio
    });
  }, [columns, syncPreviewOrigin]);

  // Active category configuration
  // (the same list the owner edits: it comes from the shop settings saved on the server)
  const activeCategoryConfig = useMemo(
    () => categories.find((c) => c.id === selectedCategory),
    [categories, selectedCategory]
  );
  // products of a category the owner hid or removed are not offered to customers (they stay safe in the owner's list)
  const hiddenCategoryIds = useMemo(
    () => new Set<string>(allCategories.filter((c) => c.hidden || c.deleted).map((c) => String(c.id))),
    [allCategories]
  );
  useEffect(() => {
    if (selectedCategory !== 'all' && !categories.some((c) => c.id === selectedCategory)) setSelectedCategory('all');
  }, [categories, selectedCategory]);
  useEffect(() => {
    if (selectedCategory === 'new_arrivals') {
      if (selectedSubcategory !== 'all' && !categories.some((c) => c.id !== 'new_arrivals' && c.name === selectedSubcategory)) setSelectedSubcategory('all');
    } else if (selectedSubcategory !== 'all' && activeCategoryConfig && !activeCategoryConfig.subcategories.includes(selectedSubcategory)) setSelectedSubcategory('all');
  }, [activeCategoryConfig, selectedSubcategory, selectedCategory, categories]);

  // ── Category Active Animation & Subcategories Horizontal Swipe Navigation ─────
  const [catBarAnimCat, setCatBarAnimCat] = useState<string | null>(null);
  const [catStickerAnimCat, setCatStickerAnimCat] = useState<string | null>(null);
  const categorySectionRef = useRef<HTMLDivElement | null>(null);
  const [catalogTransitionPhase, setCatalogTransitionPhase] = useState<'idle' | 'gliding' | 'revealing'>('idle');
  const categoryScrollHandleRef = useRef<SmoothScrollHandle | null>(null);
  const categorySwitchTokenRef = useRef<number>(0);
  const categoryRevealTimerRef = useRef<number | null>(null);
  const categoryRevealRafRef = useRef<number | null>(null);
  const internalCategoryChangeRef = useRef<boolean>(false);
  const prevCategorySigRef = useRef<string>(`${selectedCategory}::${selectedSubcategory}`);

  const cancelCategoryTransition = useCallback(() => {
    if (categoryScrollHandleRef.current) {
      categoryScrollHandleRef.current.cancel();
      categoryScrollHandleRef.current = null;
    }
    if (categoryRevealTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(categoryRevealTimerRef.current);
      categoryRevealTimerRef.current = null;
    }
    if (categoryRevealRafRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(categoryRevealRafRef.current);
      categoryRevealRafRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => cancelCategoryTransition();
  }, [cancelCategoryTransition]);

  const triggerCatalogRevealFade = useCallback(() => {
    if (typeof window === 'undefined' || prefersReducedMotionNow() || animationsDisabled) {
      setCatalogTransitionPhase('idle');
      return;
    }
    if (categoryRevealTimerRef.current !== null) {
      window.clearTimeout(categoryRevealTimerRef.current);
      categoryRevealTimerRef.current = null;
    }
    if (categoryRevealRafRef.current !== null) {
      window.cancelAnimationFrame(categoryRevealRafRef.current);
      categoryRevealRafRef.current = null;
    }
    // Reset class for 1 frame so rapid consecutive switches replay cleanly without unmounting cards
    setCatalogTransitionPhase('idle');
    categoryRevealRafRef.current = window.requestAnimationFrame(() => {
      categoryRevealRafRef.current = null;
      setCatalogTransitionPhase('revealing');
      categoryRevealTimerRef.current = window.setTimeout(() => {
        categoryRevealTimerRef.current = null;
        setCatalogTransitionPhase('idle');
      }, 280);
    });
  }, [animationsDisabled]);

  const getCategoryAnchorTop = useCallback((anchorEl: HTMLElement | null) => {
    if (typeof window === 'undefined' || !anchorEl) return 0;
    const rectTop = anchorEl.getBoundingClientRect().top + (window.scrollY || 0);
    return Math.max(0, Math.round(rectTop - (getStickyHeaderClearance() + 10)));
  }, [getStickyHeaderClearance]);

  const switchCategorySmoothly = useCallback(
    (nextCategory: ApparelCategory, nextSub?: string) => {
      const token = ++categorySwitchTokenRef.current;
      cancelCategoryTransition();

      const commitChange = () => {
        internalCategoryChangeRef.current = true;
        setSelectedCategory(nextCategory);
        if (nextSub !== undefined) {
          setSelectedSubcategory(nextSub);
        }
        triggerCatalogRevealFade();
      };

      if (typeof window === 'undefined' || prefersReducedMotionNow() || animationsDisabled) {
        commitChange();
        return;
      }

      const targetTop = getCategoryAnchorTop(categorySectionRef.current);
      const currentY = window.scrollY || 0;
      const climbDist = currentY - targetTop;

      if (climbDist <= 18) {
        commitChange();
        return;
      }

      setCatalogTransitionPhase('gliding');
      const handle = smoothScrollTo(window, {
        top: targetTop,
        maxDurationMs: 520,
        minDurationMs: 240,
        thresholdPx: 14
      });
      categoryScrollHandleRef.current = handle;
      handle.finished.then(() => {
        if (categoryScrollHandleRef.current === handle) {
          categoryScrollHandleRef.current = null;
        }
        if (categorySwitchTokenRef.current !== token) return;
        commitChange();
      });
    },
    [
      animationsDisabled,
      cancelCategoryTransition,
      getCategoryAnchorTop,
      setSelectedCategory,
      setSelectedSubcategory,
      triggerCatalogRevealFade
    ]
  );

  // Also gently glide & reveal when category changes externally (e.g., from SaleBanner)
  useEffect(() => {
    const sig = `${selectedCategory}::${selectedSubcategory}`;
    if (sig === prevCategorySigRef.current) return;
    prevCategorySigRef.current = sig;

    if (internalCategoryChangeRef.current) {
      internalCategoryChangeRef.current = false;
      return;
    }

    if (typeof window !== 'undefined' && !prefersReducedMotionNow() && !animationsDisabled) {
      const targetTop = getCategoryAnchorTop(categorySectionRef.current);
      if ((window.scrollY || 0) - targetTop > 18) {
        const handle = smoothScrollTo(window, {
          top: targetTop,
          maxDurationMs: 520,
          minDurationMs: 240,
          thresholdPx: 14
        });
        categoryScrollHandleRef.current = handle;
        handle.finished.finally(() => {
          if (categoryScrollHandleRef.current === handle) {
            categoryScrollHandleRef.current = null;
          }
        });
      }
      triggerCatalogRevealFade();
    }
  }, [selectedCategory, selectedSubcategory, animationsDisabled, getCategoryAnchorTop, triggerCatalogRevealFade]);

  useEffect(() => {
    if (selectedCategory === 'all') {
      setCatBarAnimCat(null);
      setCatStickerAnimCat(null);
      return;
    }
    setCatBarAnimCat(selectedCategory);
    setCatStickerAnimCat(selectedCategory);
    const t = window.setTimeout(() => {
      setCatBarAnimCat((prev) => (prev === selectedCategory ? null : prev));
      setCatStickerAnimCat((prev) => (prev === selectedCategory ? null : prev));
    }, 420);
    return () => window.clearTimeout(t);
  }, [selectedCategory]);

  const {
    containerRef: mainCategoryNavRef
  } = useCenteredCategoryNav<HTMLDivElement>({
    activeKey: selectedCategory === 'all' ? null : selectedCategory,
    itemsSignature: categories.map((c) => `${c.id}:${c.name}`).join('|')
  });

  // Ordered list of subcategories for this category: ['all', sub1, sub2, sub3, ...]
  const subcategorySequence = useMemo(() => {
    if (selectedCategory === 'all' || !activeCategoryConfig) return [];
    const list = selectedCategory === 'new_arrivals'
      ? categories.filter((c) => c.id !== 'new_arrivals').map((c) => c.name)
      : (activeCategoryConfig.subs || []).filter((x) => !x.hidden).map((x) => x.name);
    return ['all', ...list];
  }, [selectedCategory, activeCategoryConfig, categories]);

  const {
    containerRef: subcategoryCenterRef,
    nodeRef: subcategoryScrollRef
  } = useCenteredCategoryNav<HTMLDivElement>({
    activeKey: selectedCategory === 'all' ? null : `${selectedCategory}::${selectedSubcategory}`,
    activeSelector: '[data-active-sub="true"]',
    itemsSignature: subcategorySequence.join('|')
  });

  const switchSubcategorySmoothly = useCallback(
    (nextSub: string) => {
      const token = ++categorySwitchTokenRef.current;
      cancelCategoryTransition();

      const commitChange = () => {
        internalCategoryChangeRef.current = true;
        setSelectedSubcategory(nextSub);
        triggerCatalogRevealFade();
      };

      if (typeof window === 'undefined' || prefersReducedMotionNow() || animationsDisabled) {
        commitChange();
        return;
      }

      const anchorEl = subcategoryScrollRef.current || categorySectionRef.current;
      const targetTop = getCategoryAnchorTop(anchorEl);
      const currentY = window.scrollY || 0;
      const climbDist = currentY - targetTop;

      if (climbDist <= 18) {
        commitChange();
        return;
      }

      setCatalogTransitionPhase('gliding');
      const handle = smoothScrollTo(window, {
        top: targetTop,
        maxDurationMs: 500,
        minDurationMs: 240,
        thresholdPx: 14
      });
      categoryScrollHandleRef.current = handle;
      handle.finished.then(() => {
        if (categoryScrollHandleRef.current === handle) {
          categoryScrollHandleRef.current = null;
        }
        if (categorySwitchTokenRef.current !== token) return;
        commitChange();
      });
    },
    [
      animationsDisabled,
      cancelCategoryTransition,
      getCategoryAnchorTop,
      setSelectedSubcategory,
      subcategoryScrollRef,
      triggerCatalogRevealFade
    ]
  );

  const [subSlider, setSubSlider] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false
  });
  const [subSliderMoving, setSubSliderMoving] = useState(false);
  const subSliderTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (subSliderTimerRef.current !== null) window.clearTimeout(subSliderTimerRef.current);
    };
  }, []);

  const syncSubSlider = useCallback(() => {
    const container = subcategoryScrollRef.current;
    if (!container) {
      setSubSlider((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      setSubSliderMoving(false);
      return;
    }
    const activeEl = container.querySelector<HTMLElement>('[data-active-sub="true"]');
    if (!activeEl) {
      setSubSlider((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      setSubSliderMoving(false);
      return;
    }
    const nextLeft = activeEl.offsetLeft;
    const nextWidth = activeEl.offsetWidth;
    setSubSlider((prev) => {
      if (prev.ready && prev.left === nextLeft && prev.width === nextWidth) {
        return prev;
      }
      if (prev.ready && nextWidth > 0) {
        setSubSliderMoving(true);
        if (subSliderTimerRef.current !== null) window.clearTimeout(subSliderTimerRef.current);
        subSliderTimerRef.current = window.setTimeout(() => {
          setSubSliderMoving(false);
          subSliderTimerRef.current = null;
        }, 280);
      }
      return {
        left: nextLeft,
        width: nextWidth,
        ready: true
      };
    });
  }, [subcategoryScrollRef]);

  // Glide the indicator bar when category/subcategory changes
  useLayoutEffect(() => {
    if (selectedCategory === 'all') {
      setSubSlider((prev) => (prev.ready ? { left: 0, width: 0, ready: false } : prev));
      setSubSliderMoving(false);
      return;
    }
    syncSubSlider();
  }, [selectedCategory, selectedSubcategory, categories, syncSubSlider]);

  useEffect(() => {
    if (selectedCategory === 'all') return;
    window.addEventListener('resize', syncSubSlider);
    const el = subcategoryScrollRef.current;
    const ro = typeof ResizeObserver !== 'undefined' && el ? new ResizeObserver(() => syncSubSlider()) : null;
    if (ro && el) ro.observe(el);
    return () => {
      window.removeEventListener('resize', syncSubSlider);
      ro?.disconnect();
    };
  }, [selectedCategory, syncSubSlider, subcategoryScrollRef]);

  const subIndex = Math.max(0, subcategorySequence.indexOf(selectedSubcategory));
  const swipeRef = useSwipeNav<HTMLDivElement>({
    index: subIndex,
    count: subcategorySequence.length,
    enabled: selectedCategory !== 'all' && !!activeCategoryConfig,
    onChange: (i) => {
      const next = subcategorySequence[i];
      if (next !== undefined) startTransition(() => setSelectedSubcategory(next));
    },
  });

  // Total products count across the catalog
  const totalProductsCount = useMemo(
    () =>
      groups.reduce(
        (acc, g) => acc + (g.items || []).filter((it) => !hiddenCategoryIds.has(String(itemCategoryId(it, g)))).length,
        0
      ),
    [groups, hiddenCategoryIds]
  );

  // New Arrivals (rule in utils/newArrivals.ts) = the latest 10 products of every main category (hidden categories excluded), so every category is represented.
  // When a newer product is added to a category, that category's oldest one drops out of the list. Nothing is deleted: it stays in its own category.
  const newArrivalRank = useMemo(
    () =>
      computeNewArrivalRanks(
        groups.flatMap((g) =>
          (g.items || [])
            .filter((it) => !hiddenCategoryIds.has(String(itemCategoryId(it, g))))
            .map((it) => ({ id: it.id, category: String(itemCategoryId(it, g)), createdAt: it.createdAt }))
        )
      ),
    [groups, hiddenCategoryIds]
  );

  // The sub-tabs of New Arrivals are the main categories: choosing one shows only the new arrivals of that category.
  const categoryIdByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categories) {
      if (c.id !== 'new_arrivals') map.set(c.name, String(c.id));
    }
    return map;
  }, [categories]);

  // Single-pass memoized item counts per category (eliminates O(categories * groups * items) per render)
  const categoryCountMap = useMemo(() => {
    const counts = new Map<string, number>();
    let newArrivalsCount = 0;
    for (const g of groups) {
      for (const it of g.items || []) {
        const catId = String(itemCategoryId(it, g));
        if (hiddenCategoryIds.has(catId)) continue;
        counts.set(catId, (counts.get(catId) || 0) + 1);
        if (newArrivalRank.has(it.id)) newArrivalsCount += 1;
      }
    }
    counts.set('all', totalProductsCount);
    counts.set('new_arrivals', newArrivalsCount);
    return counts;
  }, [groups, hiddenCategoryIds, newArrivalRank, totalProductsCount]);

  const getCategoryCount = (catId: ApparelCategory | 'all'): number => {
    if (catId === 'all') return totalProductsCount;
    const direct = categoryCountMap.get(String(catId));
    if (direct !== undefined) return direct;
    return 0;
  };

  // Single-pass memoized item counts for the active category's subcategories
  const subcategoryCountMap = useMemo(() => {
    const counts = new Map<string, number>();
    if (selectedCategory === 'all') return counts;
    if (selectedCategory === 'new_arrivals') {
      const catNameById = new Map<string, string>();
      for (const c of categories) {
        if (c.id !== 'new_arrivals') catNameById.set(String(c.id), c.name);
      }
      for (const g of groups) {
        for (const it of g.items || []) {
          const catId = String(itemCategoryId(it, g));
          if (hiddenCategoryIds.has(catId) || !newArrivalRank.has(it.id)) continue;
          const catName = catNameById.get(catId);
          if (catName) counts.set(catName, (counts.get(catName) || 0) + 1);
        }
      }
      return counts;
    }
    const subs = (activeCategoryConfig?.subs || []).filter((x) => !x.hidden);
    for (const g of groups) {
      for (const it of g.items || []) {
        const catId = String(itemCategoryId(it, g));
        if (hiddenCategoryIds.has(catId) || !itemMatchesCategory(it, g, selectedCategory)) continue;
        for (const subNode of subs) {
          if (itemMatchesSubcategory(it, g, subNode.name)) {
            counts.set(subNode.name, (counts.get(subNode.name) || 0) + 1);
          }
        }
      }
    }
    return counts;
  }, [groups, hiddenCategoryIds, selectedCategory, activeCategoryConfig, categories, newArrivalRank]);

  const getSubcategoryCount = (subName: string, catId: string): number => {
    if (catId === selectedCategory) return subcategoryCountMap.get(subName) || 0;
    return 0;
  };

  // Flatten and filter products
  interface DisplayProductItem {
    item: ProductItem;
    group: ProductGroup;
  }

  const baseDisplayItems: DisplayProductItem[] = useMemo(() => {
    const out: DisplayProductItem[] = [];
    const trimmedSearch = searchQuery.trim();
    const searchLower = trimmedSearch.toLowerCase();
    const newArrivalSubCatId =
      selectedCategory === 'new_arrivals' && selectedSubcategory !== 'all'
        ? categoryIdByName.get(selectedSubcategory)
        : undefined;

    groups.forEach((group) => {
      (group.items || []).forEach((item) => {
        const itemCat = itemCategoryId(item, group);
        if (hiddenCategoryIds.has(String(itemCat))) return;

        // Category filter
        if (selectedCategory !== 'all') {
          if (selectedCategory === 'new_arrivals') {
            if (!newArrivalRank.has(item.id)) return;
          } else if (!itemMatchesCategory(item, group, selectedCategory)) {
            return;
          }
        }

        // Subcategory filter
        if (selectedCategory !== 'all' && selectedSubcategory !== 'all') {
          if (selectedCategory === 'new_arrivals') {
            if (newArrivalSubCatId && itemCat !== newArrivalSubCatId) return;
          } else if (!itemMatchesSubcategory(item, group, selectedSubcategory)) {
            return;
          }
        }

        // Search query filter
        if (trimmedSearch) {
          const matchesText =
            matchesProductCode(searchQuery, item.code) || // exact product code (e.g. 104A) finds that one item
            matchesSearch(searchQuery, item.name, group.name, itemCat) ||
            (item.subcategory && item.subcategory.toLowerCase().includes(searchLower)) ||
            (item.description && item.description.toLowerCase().includes(searchLower));
          if (!matchesText) return;
        }

        out.push({ item, group });
      });
    });
    return out;
  }, [groups, hiddenCategoryIds, selectedCategory, selectedSubcategory, searchQuery, newArrivalRank, categoryIdByName]);

  // Total discounted items across visible catalog (for SaleBanner, StickySaleBar, and quick Sale filter)
  const totalOnSaleCount = useMemo(() => {
    let n = 0;
    for (const g of groups) {
      for (const it of g.items || []) {
        const catId = String(itemCategoryId(it, g));
        if (hiddenCategoryIds.has(catId)) continue;
        if (getPriceInfo(it).onSale) n += 1;
      }
    }
    return n;
  }, [groups, hiddenCategoryIds, getPriceInfo]);

  // If the sale ends and no items are on sale anymore, automatically clear the On Sale filter
  useEffect(() => {
    if (onSaleOnly && totalOnSaleCount === 0 && !catalogLoading) {
      setOnSaleOnly(false);
    }
  }, [onSaleOnly, totalOnSaleCount, catalogLoading, setOnSaleOnly]);

  // Compute price bounds, availability counts, sale count in current scope, and available sizes from baseDisplayItems (memoized)
  const { priceBounds, availabilityCounts, availableFilterSizes, scopedOnSaleCount } = useMemo(() => {
    let minBound = Infinity;
    let maxBound = -Infinity;
    let inStockCount = 0;
    let outOfStockCount = 0;
    let saleCount = 0;
    const sizePool = new Set<string>(selectedSizes);

    baseDisplayItems.forEach(({ item }) => {
      const info = getPriceInfo(item);
      const effPrice = info.price;
      if (info.onSale) saleCount += 1;
      if (effPrice < minBound) minBound = effPrice;
      if (effPrice > maxBound) maxBound = effPrice;

      if (item.isOutOfStock) outOfStockCount += 1;
      else inStockCount += 1;

      const itemSizes =
        item.availableSizes && item.availableSizes.length > 0
          ? item.availableSizes
          : defaultSizesFor(itemCategoryId(item));
      itemSizes.forEach((s) => sizePool.add(s));
    });

    return {
      priceBounds: {
        min: minBound === Infinity ? 0 : minBound,
        max: maxBound === -Infinity ? 5000 : maxBound,
      },
      availabilityCounts: {
        all: baseDisplayItems.length,
        inStock: inStockCount,
        outOfStock: outOfStockCount,
      },
      availableFilterSizes: sortCatalogSizes(sizePool),
      scopedOnSaleCount: saleCount,
    };
  }, [baseDisplayItems, selectedSizes, getPriceInfo]);

  const minPriceNum = minPrice !== '' ? Number(minPrice) : null;
  const maxPriceNum = maxPrice !== '' ? Number(maxPrice) : null;

  const allDisplayItems: DisplayProductItem[] = useMemo(() => {
    const filtered = baseDisplayItems.filter(({ item }) => {
      if (availability === 'in_stock' && item.isOutOfStock) return false;
      if (availability === 'out_of_stock' && !item.isOutOfStock) return false;

      const info = getPriceInfo(item);
      if (onSaleOnly && !info.onSale) return false;
      const effPrice = info.price;
      if (minPriceNum !== null && !Number.isNaN(minPriceNum) && effPrice < minPriceNum) return false;
      if (maxPriceNum !== null && !Number.isNaN(maxPriceNum) && effPrice > maxPriceNum) return false;

      if (selectedSizes.length > 0) {
        const itemSizes =
          item.availableSizes && item.availableSizes.length > 0
            ? item.availableSizes
            : defaultSizesFor(itemCategoryId(item));
        const hasMatchingSize = selectedSizes.some((sz) =>
          itemSizes.some((isz) => isz.toLowerCase() === sz.toLowerCase())
        );
        if (!hasMatchingSize) return false;
      }

      return true;
    });
    const ordered =
      selectedCategory === 'new_arrivals'
        ? [...filtered].sort((x, y) => (newArrivalRank.get(x.item.id) ?? 0) - (newArrivalRank.get(y.item.id) ?? 0))
        : filtered;
    return prioritizePromotionalItems(
      ordered,
      ({ item }) => getPriceInfo(item).onSale,
      ({ item }) => Boolean(item.isOutOfStock)
    );
  }, [baseDisplayItems, availability, onSaleOnly, minPriceNum, maxPriceNum, selectedSizes, selectedCategory, newArrivalRank, getPriceInfo]);

  // Seamless progressive pagination: automatically reveal the next 24 products as the shopper approaches the bottom
  const loadMoreSentinelRef = useRef<HTMLDivElement>(null);
  const hasMoreProducts = allDisplayItems.length > displayLimit;
  useEffect(() => {
    if (!hasMoreProducts) return;
    const el = loadMoreSentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setDisplayLimit((prev) => Math.min(allDisplayItems.length, prev + 24));
        }
      },
      { rootMargin: '550px 0px', threshold: 0.01 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasMoreProducts, allDisplayItems.length, displayLimit, setDisplayLimit]);

  const toggleSizeFilter = (size: string) => {
    setSelectedSizes((prev) =>
      prev.includes(size) ? prev.filter((s) => s !== size) : [...prev, size]
    );
  };

  const resetCatalogFilters = () => {
    setMinPrice('');
    setMaxPrice('');
    setSelectedSizes([]);
    setAvailability('all');
    setOnSaleOnly(false);
  };

  const activeFilterCount =
    (minPrice !== '' || maxPrice !== '' ? 1 : 0) +
    (selectedSizes.length > 0 ? 1 : 0) +
    (availability !== 'all' ? 1 : 0) +
    (onSaleOnly ? 1 : 0);

  const [sizeChipPopTick, setSizeChipPopTick] = useState<Record<string, number>>({});

  const handleSelectSize = (itemId: string, size: string) => {
    setSelectedItemSizes((prev) => ({ ...prev, [itemId]: size }));
    setSizeChipPopTick((prev) => ({ ...prev, [itemId]: (prev[itemId] || 0) + 1 }));
  };

  const handleOpenGallery = (item: ProductItem, initialIndex: number = 0, customImages?: string[], isGroup?: boolean, initialComboPartIndex?: number) => {
    const images = customImages && customImages.length > 0
      ? customImages
      : Array.isArray(item.images) && item.images.length > 0
      ? item.images.filter(Boolean)
      : item.imageUrl
      ? [item.imageUrl]
      : [];
    setZoomedImage({
      url: images[initialIndex] || images[0] || item.imageUrl,
      title: item.name,
      images,
      currentIndex: initialIndex,
      product: item,
      isGroup: isGroup ?? (images.length > 1),
      ...(initialComboPartIndex !== undefined ? { initialComboPartIndex } : {})
    });
  };

  const handleWhatsAppClick = async (e: React.MouseEvent, waOpts: ProductWhatsAppOptions) => {
    e.preventDefault();
    const res = await openProductWhatsApp(waOpts);
    setWaPhotoToast({ result: res, waOpts, id: Date.now() });
  };

  const handleAddToCart = (item: ProductItem, specificImageUrl?: string) => {
    if (item.isOutOfStock) {
      const selectedImg =
        specificImageUrl ||
        cardActiveImagesRef.current[item.id] ||
        item.selectedImageUrl ||
        item.imageUrl ||
        (Array.isArray(item.images) ? item.images[0] : '');
      const waOpts: ProductWhatsAppOptions = {
        settings,
        product: item,
        price: getEffectivePrice(item.price, item),
        size: selectedItemSizes[item.id] || undefined,
        customerName: isSignedInCustomerShop ? currentCustomer?.name : undefined,
        isOutOfStock: true,
        selectedImageUrl: selectedImg
      };
      const waUrl = productWhatsAppLink(waOpts);
      showOutOfStockToast({
        itemName: item.name,
        whatsappUrl: waUrl,
        waOpts
      });
      return;
    }

    if (isCombo(item)) {
      handleOpenGallery(item, 0, undefined, false);
      return;
    }

    const defaultSizes =
      item.availableSizes && item.availableSizes.length > 0
        ? item.availableSizes
        : defaultSizesFor(itemCategoryId(item));

    const chosenSize = selectedItemSizes[item.id] || defaultSizes[0] || 'Free Size';
    // Prioritize the exact clothing image the customer selected/viewed!
    const activeImage =
      specificImageUrl ||
      cardActiveImagesRef.current[item.id] ||
      (item.imageUrl && item.imageUrl.trim()) ||
      (Array.isArray(item.images) && item.images.length > 0 && item.images[0] ? item.images[0].trim() : '') ||
      item.imageUrl;

    if (guestMode || !isCustomerAuthenticated) {
      savePendingGuestOrder({
        productId: item.id,
        selectedSize: chosenSize,
        selectedImageUrl: activeImage
      });
      setIsCustomerAuthOpen(true);
      return;
    }

    setOrderTargetItem({
      ...item,
      imageUrl: activeImage,
      selectedImageUrl: activeImage,
      selectedSize: chosenSize
    });
  };

  const pageDecorActive = resolvePageDecor(settings).active;

  return (
    <div className="relative isolate w-full max-w-2xl sm:max-w-3xl lg:max-w-5xl xl:max-w-6xl 2xl:max-w-7xl mx-auto px-3 sm:px-4 pt-4 pb-36 sm:pb-16 space-y-3.5">
      {!guestMode && !pageDecorActive && <SaleAmbience onSaleOnly={onSaleOnly} />}
      {!guestMode && (
        <>
          <StickySaleBar
            onSaleOnly={onSaleOnly}
            onSaleCount={totalOnSaleCount}
            onOpenSaleFilter={() => openOnSaleFilter()}
          />
          <SaleBanner
            onSaleOnly={onSaleOnly}
            onSaleCount={totalOnSaleCount}
            onOpenSaleFilter={() => openOnSaleFilter()}
          />
        </>
      )}
      {/* 1. Full-Width Search Bar with History Dropdown */}
      <div ref={searchContainerRef} className="relative w-full z-30">
        <div className="relative flex items-center">
          <Search size={18} className="absolute left-3.5 text-slate-400 pointer-events-none" />
          <input
            type="text"
            autoComplete={guestMode ? 'off' : undefined}
            placeholder={isVoiceListening ? "Listening... speak product name" : "Search clothing & accessories..."}
            value={searchQuery}
            onFocus={() => { if (!guestMode) setIsSearchFocused(true); }}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (!guestMode) setIsSearchFocused(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (!guestMode) saveToSearchHistory(searchQuery);
                setIsSearchFocused(false);
              }
            }}
            className={`w-full pl-10 pr-20 py-2.5 bg-white dark:bg-slate-900 border rounded-2xl text-xs sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1d6eed] shadow-xs transition-all ${
              isVoiceListening
                ? 'border-red-400 dark:border-red-500 ring-2 ring-red-400/30'
                : 'border-slate-200 dark:border-slate-800'
            }`}
          />
          <div className="absolute right-2 flex items-center gap-1">
            {searchQuery && (
              <button
                onClick={() => {
                  setSearchQuery('');
                  if (isVoiceListening) stopVoiceSearch();
                }}
                className="p-1 text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-full cursor-pointer"
                aria-label="Clear search"
              >
                <X size={14} strokeWidth={2.2} />
              </button>
            )}
            <button
              type="button"
              onClick={toggleVoiceSearch}
              className={`p-1.5 rounded-lg transition-all cursor-pointer relative ${
                isVoiceListening
                  ? 'bg-red-500 text-white shadow-sm shadow-red-500/40 animate-pulse'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title={
                !isVoiceSupported
                  ? 'Voice search is not supported in this browser'
                  : isVoiceListening
                  ? 'Listening... Click to stop voice search'
                  : 'Search products by voice'
              }
              aria-label={isVoiceListening ? 'Stop voice search' : 'Search products by voice'}
            >
              {isVoiceListening ? <MicOff size={16} /> : <Mic size={16} />}
              {isVoiceListening && (
                <span className="absolute -top-1 -right-1 flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500"></span>
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Voice Search Feedback / Listening Toast */}
        {(isVoiceListening || voiceToast) && (
          <div className="mt-1.5 flex items-center justify-between px-3 py-1.5 rounded-xl text-xs bg-slate-50 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 animate-in fade-in duration-150">
            <div className="flex items-center gap-2 truncate">
              {isVoiceListening ? (
                <>
                  <span className="flex h-2 w-2 relative shrink-0">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500"></span>
                  </span>
                  <span className="text-red-600 dark:text-red-400 font-semibold">Listening...</span>
                  <span className="text-slate-600 dark:text-slate-300 italic truncate">
                    {voiceInterimTranscript || 'Say e.g. "oversized black hoodie" or "cargo pants"'}
                  </span>
                </>
              ) : (
                <span className="text-slate-600 dark:text-slate-300 truncate">{voiceToast}</span>
              )}
            </div>
            {isVoiceListening && (
              <button
                type="button"
                onClick={stopVoiceSearch}
                className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 ml-2 shrink-0 cursor-pointer"
              >
                Stop
              </button>
            )}
          </div>
        )}

        {/* Recent Search History Overlay Dropdown (hidden on homepage) */}
        {!guestMode && isSearchFocused && searchHistory.length > 0 && (
          <div className="absolute top-full left-0 right-0 mt-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl z-40 overflow-hidden animate-in fade-in slide-in-from-top-2 duration-150 p-2">
            <div className="flex items-center justify-between px-3 py-1.5 text-[11px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider border-b border-slate-100 dark:border-slate-800/60">
              <span>Recent Searches</span>
              <span className="text-[11px] text-slate-400 font-normal normal-case italic">
                Hold item to delete
              </span>
            </div>

            <div className="max-h-60 overflow-y-auto py-1 divide-y divide-slate-100 dark:divide-slate-800/40">
              {searchHistory.map((item, idx) => {
                const isPendingDelete = pendingDeleteHistoryItem === item;
                return (
                  <div
                    key={idx}
                    onTouchStart={() => handleHistoryItemTouchStart(item)}
                    onTouchEnd={handleHistoryItemTouchEnd}
                    onTouchCancel={handleHistoryItemTouchEnd}
                    onMouseDown={() => handleHistoryItemTouchStart(item)}
                    onMouseUp={handleHistoryItemTouchEnd}
                    onMouseLeave={handleHistoryItemTouchEnd}
                    onClick={() => {
                      if (isPendingDelete) return;
                      setSearchQuery(item);
                      saveToSearchHistory(item);
                      setIsSearchFocused(false);
                    }}
                    className={`group flex items-center justify-between px-3 py-2 text-xs sm:text-sm rounded-xl transition-all select-none cursor-pointer ${
                      isPendingDelete
                        ? 'bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800/80 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 pr-2">
                      <Clock size={14} className="text-slate-400 shrink-0" />
                      <span className="truncate font-medium">{item}</span>
                    </div>

                    {/* Hold-to-delete confirmation UI */}
                    {isPendingDelete && (
                      <div className="flex items-center gap-1.5 shrink-0 animate-in fade-in duration-100">
                        <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">Delete?</span>
                        <button
                          type="button"
                          onClick={(e) => deleteSearchHistoryItem(item, e)}
                          className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-lg flex items-center gap-1 cursor-pointer shadow-xs active:scale-95 transition-transform"
                        >
                          <Trash2 size={12} />
                          <span>Delete</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingDeleteHistoryItem(null);
                          }}
                          className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                          title="Cancel"
                        >
                          <X size={12} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 2. 7 Fashion Categories Showcase Cards */}
      <div ref={categorySectionRef} className="space-y-2">
        <div className="flex items-center justify-between px-0.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-black uppercase tracking-wider text-slate-800 dark:text-slate-200">
              Categories
            </span>
            <span className="text-[11px] text-slate-600 dark:text-slate-400 font-medium">
              ({totalProductsCount} items)
            </span>
          </div>
          {selectedCategory !== 'all' && (
            <button
              type="button"
              onClick={() => switchCategorySmoothly('all')}
              className="text-xs font-bold text-[#1d6eed] hover:underline flex items-center gap-1 cursor-pointer"
            >
              <span>View All Categories</span>
            </button>
          )}
        </div>

        {/* Phones: one swipeable row. Tablets, laptops, desktops and TVs: every category visible at once (a mouse cannot swipe) */}
        <div ref={mainCategoryNavRef} className="flex flex-nowrap items-stretch gap-2.5 select-none w-full overflow-x-auto pt-1 pb-2 -mx-1 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden touch-pan-x touch-pan-y overscroll-x-contain md:grid md:grid-cols-4 lg:grid-cols-7 md:overflow-visible md:flex-wrap md:touch-pan-y">
          {categories.map((cat, idx) => {
            const isSelected = selectedCategory === cat.id;
            const count = getCategoryCount(cat.id);

            return (
              <button
                key={`cat-${cat.id}-${idx}`}
                type="button"
                data-cat-active={isSelected ? 'true' : undefined}
                onClick={() => switchCategorySmoothly(isSelected ? 'all' : cat.id)}
                aria-pressed={isSelected}
                className={`relative overflow-hidden group rounded-2xl p-2.5 flex flex-col items-center justify-center text-center transition-all duration-150 cursor-pointer border shrink-0 w-[112px] sm:w-[128px] md:w-auto ${
                  isSelected
                    ? 'bg-gradient-to-b from-blue-50 to-white dark:from-slate-800 dark:to-slate-900 border-[#1d6eed] ring-2 ring-[#1d6eed]/50 shadow-md scale-[1.01]'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-blue-300 dark:hover:border-slate-700 shadow-xs hover:shadow-sm active:scale-[0.99]'
                }`}
              >
                {/* Centered Sticker Artwork */}
                <div
                  onAnimationEnd={(e) => {
                    if (e.animationName === 'npCatStickerPop') {
                      setCatStickerAnimCat((prev) => (prev === cat.id ? null : prev));
                    }
                  }}
                  className={`w-16 h-20 sm:w-[72px] sm:h-[88px] flex items-center justify-center p-0.5 relative shrink-0 ${
                    isSelected && catStickerAnimCat === cat.id ? 'np-cat-sticker-pop' : ''
                  }`}
                >
                  <CategoryArt
                    category={cat}
                    className="w-full h-full object-contain filter drop-shadow-xs group-hover:scale-105 group-active:scale-95 transition-transform duration-150"
                    imgProps={{ width: 190, height: 240, decoding: 'async' }}
                  />
                </div>

                {/* Category Name beneath the sticker */}
                <span className={`text-xs sm:text-sm font-extrabold mt-1 tracking-tight truncate max-w-full leading-snug ${
                  isSelected ? 'text-[#1d6eed] dark:text-blue-400' : 'text-slate-800 dark:text-slate-100'
                }`}>
                  {cat.name}
                </span>
                {isSelected && (
                  <span
                    aria-hidden="true"
                    onAnimationEnd={(e) => {
                      if (e.animationName === 'npCatBarIn') {
                        setCatBarAnimCat((prev) => (prev === cat.id ? null : prev));
                      }
                    }}
                    className={`${
                      catBarAnimCat === cat.id ? 'np-cat-active-bar ' : ''
                    }absolute bottom-1 left-3 right-3 h-[3px] rounded-full bg-gradient-to-r from-[#1d6eed] via-sky-400 to-[#1d6eed]`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Filter Summary Bar & Mobile Drawer Trigger */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setIsMobileFilterOpen(true)}
            data-testid="open-mobile-filters"
            className={`${guestMode ? '' : 'lg:hidden '}inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold border shadow-2xs transition-all cursor-pointer ${
              activeFilterCount > 0
                ? 'bg-[#1d6eed] text-white border-[#1d6eed]'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:border-blue-400'
            }`}
          >
            <SlidersHorizontal size={14} />
            <span>Filters</span>
            {activeFilterCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-white/20 text-white text-[11px] font-mono">
                {activeFilterCount}
              </span>
            )}
          </button>

          {/* Quick On Sale toggle button when any sale items exist */}
          {totalOnSaleCount > 0 && !onSaleOnly && (
            <button
              type="button"
              onClick={() => openOnSaleFilter()}
              data-testid="quick-on-sale-filter"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Tag size={12} className="shrink-0" />
              <span>On Sale</span>
              <span className="font-mono text-[11px] tabular-nums opacity-85">{totalOnSaleCount}</span>
            </button>
          )}

          {/* Active Filter Pills (instant client-side clear) */}
          {onSaleOnly && (
            <button
              type="button"
              onClick={() => setOnSaleOnly(false)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[11px] font-bold cursor-pointer hover:bg-rose-100"
            >
              <Tag size={11} className="shrink-0" />
              <span>On Sale Only</span>
              <X size={12} />
            </button>
          )}
          {availability !== 'all' && (
            <button
              type="button"
              onClick={() => setAvailability('all')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-950/50 text-[#1d6eed] dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[11px] font-bold cursor-pointer hover:bg-blue-100"
            >
              <span>{availability === 'in_stock' ? 'In Stock Only' : 'Out of Stock'}</span>
              <X size={12} />
            </button>
          )}
          {(minPrice !== '' || maxPrice !== '') && (
            <button
              type="button"
              onClick={() => {
                setMinPrice('');
                setMaxPrice('');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-950/50 text-[#1d6eed] dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[11px] font-bold cursor-pointer hover:bg-blue-100"
            >
              <span>
                {minPrice !== '' && maxPrice !== ''
                  ? `Rs. ${minPrice} – ${maxPrice}`
                  : minPrice !== ''
                  ? `Rs. ${minPrice}+`
                  : `Up to Rs. ${maxPrice}`}
              </span>
              <X size={12} />
            </button>
          )}
          {selectedSizes.map((sz) => (
            <button
              key={`chip-sz-${sz}`}
              type="button"
              onClick={() => toggleSizeFilter(sz)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-950/50 text-[#1d6eed] dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[11px] font-bold cursor-pointer hover:bg-blue-100"
            >
              <span>Size: {sz}</span>
              <X size={12} />
            </button>
          ))}
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={resetCatalogFilters}
              className="px-2 py-1 text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
            >
              Clear all
            </button>
          )}
        </div>

        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 ml-auto">
          Showing <span className="font-mono font-bold text-slate-800 dark:text-slate-200">{allDisplayItems.length}</span>{' '}
          {allDisplayItems.length === 1 ? 'product' : 'products'}
        </span>
      </div>

      {/* Product Browsing Area: Desktop Filtering Sidebar (full shop) + Subcategories & Swipeable Grid */}
      <div className={guestMode ? '' : 'lg:flex lg:items-start lg:gap-5'}>
        {/* Desktop Sticky Filtering Sidebar (hidden in simplified guestMode homepage; Filters drawer remains 1 tap away) */}
        {!guestMode && (
          <aside
            aria-label="Product Filters"
            className="hidden lg:block w-56 xl:w-64 shrink-0 sticky top-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5 shadow-xs max-h-[calc(100vh-6rem)] overflow-y-auto"
          >
            <CatalogFilterSidebar
              minPrice={minPrice}
              maxPrice={maxPrice}
              onMinPriceChange={setMinPrice}
              onMaxPriceChange={setMaxPrice}
              priceBounds={priceBounds}
              availableSizes={availableFilterSizes}
              selectedSizes={selectedSizes}
              onToggleSize={toggleSizeFilter}
              onClearSizes={() => setSelectedSizes([])}
              availability={availability}
              onAvailabilityChange={setAvailability}
              availabilityCounts={availabilityCounts}
              onSaleOnly={onSaleOnly}
              onSaleCount={scopedOnSaleCount}
              onToggleOnSaleOnly={() => setOnSaleOnly((v) => !v)}
              matchingCount={allDisplayItems.length}
              activeFilterCount={activeFilterCount}
              onResetAll={resetCatalogFilters}
            />
          </aside>
        )}

        {/* Main Product Column */}
        <div className="flex-1 min-w-0 space-y-3.5">
        {/* 3. Subcategories Filter Strip directly below category cards */}
        {selectedCategory !== 'all' && activeCategoryConfig && (
          <div ref={subcategoryCenterRef} data-prevent-subcat-swipe="true" className="relative flex items-center gap-1.5 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden touch-pan-x touch-pan-y overscroll-x-contain select-none -mx-1 px-1">
            {subSlider.ready && subSlider.width > 0 && (
              <span
                aria-hidden="true"
                onTransitionEnd={(e) => {
                  if (e.target === e.currentTarget && (e.propertyName === 'transform' || e.propertyName === 'width')) {
                    if (subSliderTimerRef.current !== null) {
                      window.clearTimeout(subSliderTimerRef.current);
                      subSliderTimerRef.current = null;
                    }
                    setSubSliderMoving(false);
                  }
                }}
                className={`np-subcat-slider ${subSliderMoving ? 'np-subcat-slider--moving ' : ''}pointer-events-none absolute left-0 bottom-0.5 h-[2.5px] rounded-full bg-gradient-to-r from-[#1d6eed] to-sky-400`}
                style={{
                  width: `${subSlider.width}px`,
                  transform: `translate3d(${subSlider.left}px, 0, 0)`
                }}
              />
            )}
            {/* All in Category */}
            <button
              type="button"
              data-active-sub={selectedSubcategory === 'all' ? 'true' : undefined}
              onClick={() => {
                switchSubcategorySmoothly('all');
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer shrink-0 border shadow-2xs ${
                selectedSubcategory === 'all'
                  ? 'bg-[#1d6eed] text-white border-[#1d6eed] shadow-xs'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              All {activeCategoryConfig.name}
            </button>

            {/* Subcategory Pills */}
            {(selectedCategory === 'new_arrivals'
              ? categories.filter((c) => c.id !== 'new_arrivals').map((c) => ({ id: c.id, name: c.name, imageUrl: undefined as string | undefined, hidden: false }))
              : activeCategoryConfig.subs.filter((x) => !x.hidden)
            ).map((subNode, idx) => {
              const sub = subNode.name;
              const isSubActive = selectedSubcategory === sub;
              const subCount = getSubcategoryCount(sub, activeCategoryConfig.id);

              return (
                <button
                  key={`sub-${subNode.id}-${idx}`}
                  type="button"
                  data-active-sub={isSubActive ? 'true' : undefined}
                  onClick={() => {
                    switchSubcategorySmoothly(isSubActive ? 'all' : sub);
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer shrink-0 flex items-center gap-1.5 border shadow-2xs ${
                    isSubActive
                      ? 'bg-[#1d6eed] text-white border-[#1d6eed] shadow-xs'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-blue-400'
                  }`}
                >
                  {subNode.imageUrl && (
                    <img src={toOptimizedImgUrl(subNode.imageUrl, 320)} alt="" draggable={false} className="w-5 h-5 rounded-md object-cover shrink-0" loading="lazy" />
                  )}
                  <span>{sub}</span>
                  {subCount > 0 && (
                    <span className={`text-[11px] font-mono px-1.5 py-0.2 rounded-full ${
                      isSubActive ? 'bg-blue-800 text-blue-100' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}>
                      {subCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* PROTECTED FEATURE: swipe left/right between sub-categories. Do NOT remove ref={swipeRef} / SwipeHint - see PROTECTED_FEATURES.md (checked by npm run build) */}
        {/* Animated Subcategory Products Area */}
        <div ref={swipeRef} className="space-y-3.5 min-h-[50vh] touch-pan-y">
          {selectedCategory !== 'all' && activeCategoryConfig && <SwipeHint index={subIndex} count={subcategorySequence.length} />}

      {/* 4. Empty State if no products match */}
      {showSkeleton && allDisplayItems.length === 0 && <CatalogSkeleton columns={productGridColumns} />}
      {!showSkeleton && allDisplayItems.length === 0 && (
        <div className="text-center py-12 px-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
          {activeCategoryConfig ? (
            <div className="w-16 h-16 mx-auto flex items-center justify-center">
              <CategoryArt category={activeCategoryConfig} alt="" />
            </div>
          ) : (
            <ShoppingBag size={28} className="mx-auto text-slate-400 dark:text-slate-500" aria-hidden="true" />
          )}
          <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
            {activeFilterCount > 0
              ? 'No products match the selected filters.'
              : selectedSubcategory !== 'all'
              ? `No products found under "${selectedSubcategory}" yet.`
              : selectedCategory !== 'all'
              ? `No products under "${activeCategoryConfig?.name || selectedCategory}" yet.`
              : 'No products match your search query.'}
          </p>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            {activeFilterCount > 0
              ? 'Try adjusting or clearing your price range, size, or availability filters.'
              : selectedSubcategory !== 'all'
              ? 'Try selecting a different subcategory or view all products in this category.'
              : 'Browse other collections or check back soon for new arrivals.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={resetCatalogFilters}
                className="px-3.5 py-1.5 rounded-xl bg-[#1d6eed] text-white text-xs font-bold hover:bg-blue-600 transition-colors cursor-pointer shadow-xs"
              >
                Clear Filters
              </button>
            )}
            {selectedSubcategory !== 'all' && (
              <button
                type="button"
                onClick={() => switchSubcategorySmoothly('all')}
                className="px-3.5 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-[#1d6eed] text-xs font-bold border border-blue-200 dark:border-blue-800 hover:bg-blue-100 cursor-pointer"
              >
                View All {activeCategoryConfig?.name || 'Category'}
              </button>
            )}
            {selectedCategory !== 'all' && (
              <button
                type="button"
                onClick={() => switchCategorySmoothly('all')}
                className="px-3.5 py-1.5 rounded-xl bg-[#1d6eed] text-white text-xs font-bold hover:bg-blue-600 transition-colors cursor-pointer shadow-xs"
              >
                View All Categories
              </button>
            )}
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="px-3.5 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold hover:bg-slate-300 transition-colors cursor-pointer"
              >
                Clear Search
              </button>
            )}
          </div>
        </div>
      )}

      {/* 5. Product Grid: number of columns chosen in top navigation header or via two-finger gallery pinch */}
      <div
        className={`transition-opacity duration-200 ease-out ${
          catalogTransitionPhase === 'gliding'
            ? 'opacity-75'
            : !isPinching && catalogTransitionPhase === 'revealing'
            ? 'np-smooth-reveal-in'
            : 'opacity-100'
        }`}
      >
      <div
        ref={setGridContainerRef}
        data-testid="customer-product-grid"
        className={`grid scroll-mt-28 sm:scroll-mt-24 ${
          columns === 4
            ? 'gap-1.5 sm:gap-2.5 lg:gap-4'
            : columns === 3
            ? 'gap-2 sm:gap-3 lg:gap-4'
            : 'gap-3 sm:gap-4'
        } ${
          isPinching ? 'will-change-transform' : animationsDisabled ? '' : 'transition-transform duration-150 ease-out'
        }`}
        style={{
          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
          transformOrigin: previewOrigin,
          overflowAnchor: isPinching ? 'none' : undefined
        }}
      >
        {allDisplayItems.slice(0, displayLimit).map(({ item, group }, idx) => {
          const availableSizes =
            item.availableSizes && item.availableSizes.length > 0
        ? item.availableSizes
        : defaultSizesFor(itemCategoryId(item));

          const currentSelectedSize = selectedItemSizes[item.id] || availableSizes[0];
          // Single uploads are all filed under an auto-generated category bucket
          // (grp-<category>-<gender>) or unique single ids; they are NOT related variants.
          // Only items sharing an explicit multi-variant groupId count as related.
          const autoBucketId = `grp-${item.category}-${item.gender}`;
          const isSingleProduct =
            !item.groupId ||
            item.groupId.startsWith('single-') ||
            item.groupId.startsWith('item-') ||
            item.groupId.startsWith('grp-') ||
            item.groupId === autoBucketId ||
            item.groupId === group.id;
          const relatedCount =
            !isSingleProduct && item.groupId && item.groupId !== autoBucketId && item.groupId !== group.id
              ? group.items.filter((it) => it.id !== item.id && it.groupId === item.groupId && !it.groupId.startsWith('single-')).length
              : 0;
          const isMulti = relatedCount > 0;

          const isHoldingThisCard = holdingCardId === item.id;
          const cardLongPressHandlers = getCardLongPressHandlers(item.id);

          return (
            <div
              key={`prod-${item.id}-${idx}`}
              data-product-card-id={item.id}
              data-long-press-card="true"
              {...cardLongPressHandlers}
              style={{ animationDelay: `${Math.min(idx % columns, 5) * 35}ms` }}
              className={`product-card-contain np-card-reveal bg-white dark:bg-slate-900 rounded-xl sm:rounded-2xl border shadow-xs hover:shadow-md hover:-translate-y-0.5 focus-within:ring-2 focus-within:ring-[#1d6eed]/30 transition-[transform,box-shadow,border-color] duration-200 ${
                isHoldingThisCard
                  ? 'scale-[0.98] border-[#1d6eed] ring-2 ring-[#1d6eed]/45 shadow-md'
                  : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-300/90 dark:hover:border-slate-700'
              } ${
                columns === 4
                  ? 'p-1.5 sm:p-2.5 lg:p-3'
                  : columns === 3
                  ? 'p-2 sm:p-2.5 lg:p-3'
                  : 'p-2.5 sm:p-3'
              } flex flex-col justify-between min-w-0`}
            >
              {/* Product Image Box with Direct Swipe & Desktop Arrows Navigation */}
              <div className="relative">
                {(() => {
                  const itemImages = (Array.isArray(item.images) && item.images.length > 0)
                    ? item.images.filter(Boolean)
                    : [item.imageUrl].filter(Boolean);

                  const itemIsCombo = isCombo(item);
                  const aspectClass = isSingle
                    ? 'aspect-[4/5] sm:aspect-[16/9]'
                    : isCompact
                    ? 'aspect-square'
                    : 'aspect-[4/3] sm:aspect-square';
                  const cardThumbWidth = isSingle ? 800 : isCompact ? 320 : 480;
                  const eagerThreshold = Math.max(4, columns * 2);
                  const shouldLazyCard = idx >= eagerThreshold;
                  const cardFetchPriority = idx < columns ? 'high' : 'auto';

                  if (itemIsCombo) {
                    return (
                      <ComboCardMedia
                        product={item}
                        aspectRatioClassName={aspectClass}
                        autoFlip={!isAnimationClassDisabled(settings, 'np-product-autoflip', 'productAutoFlip')}
                        onOpenSet={(partIdx) => handleOpenGallery(item, 0, itemImages, isMulti, partIdx)}
                        onActiveImageChange={(imgUrl, mainAngleIdx) => {
                          cardActiveImagesRef.current[item.id] = imgUrl;
                          if (typeof mainAngleIdx === 'number') {
                            cardActiveIndexRef.current[item.id] = mainAngleIdx;
                          }
                        }}
                        lazyLoad={shouldLazyCard}
                        fetchPriority={cardFetchPriority}
                        thumbWidth={cardThumbWidth}
                      />
                    );
                  }

                  return (
                    <ProductCardImageGallery
                      product={item}
                      imagesOverride={itemImages}
                      disableSwipe={isCompact}
                      autoFlip={!isAnimationClassDisabled(settings, 'np-product-autoflip', 'productAutoFlip')}
                      lazyLoad={shouldLazyCard}
                      fetchPriority={cardFetchPriority}
                      thumbWidth={cardThumbWidth}
                      aspectRatioClassName={aspectClass}
                      onOpenGallery={(idx) => handleOpenGallery(item, idx, itemImages, isMulti)}
                      onImageChange={(imgIdx, imgUrl) => {
                        cardActiveIndexRef.current[item.id] = imgIdx;
                        cardActiveImagesRef.current[item.id] = imgUrl;
                      }}
                    />
                  );
                })()}

                {/* Out of Stock Centered Graphic Badge Overlay (Pass-through clicks to allow image viewing) */}
                {item.isOutOfStock && (
                  <div
                    onClick={() => handleOpenGallery(item, 0, undefined, isMulti)}
                    className="absolute inset-0 z-10 flex items-center justify-center p-2 bg-black/35 backdrop-blur-[0.5px] rounded-xl cursor-pointer select-none"
                    title="Out of Stock - Tap to view photo"
                  >
                    <LazyProductImage
                      src="/assets/icons/out-of-stock.png"
                      alt="Out of Stock"
                      showPlaceholder={false}
                      wrapperClassName="w-24 sm:w-28 md:w-32 max-w-[75%] max-h-[75%] flex items-center justify-center pointer-events-none"
                      className="w-full h-full object-contain drop-shadow-2xl animate-in zoom-in-95 duration-150 pointer-events-none"
                    />
                  </div>
                )}

                {/* '+N Related' Badge in Bottom Left Corner ONLY if real variant group (clear of top-left counter) */}
                {isMulti && relatedCount > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setFloatingGroup(group);
                    }}
                    className={`absolute ${
                      isCompact
                        ? 'bottom-1.5 left-1.5 sm:bottom-2 sm:left-2 px-1.5 py-0.5 text-[10px] sm:text-[11px]'
                        : 'bottom-2 left-2 px-2 py-0.5 text-[11px]'
                    } bg-slate-900/85 hover:bg-slate-900 text-white font-semibold rounded-md flex items-center gap-1 shadow-xs backdrop-blur-xs transition-colors cursor-pointer z-20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white`}
                    title="View all related variants in this group"
                  >
                    <Copy size={10} className="rotate-90 shrink-0" aria-hidden="true" />
                    <span>{isCompact ? `+${relatedCount}` : `+${relatedCount} Related`}</span>
                  </button>
                )}
              </div>

              {/* Product Information */}
              <div className={`${isCompact ? 'mt-1.5 sm:mt-2 lg:mt-2.5' : 'mt-2.5'} flex flex-col flex-1 min-w-0`}>
                <div className="min-w-0 flex flex-col flex-1">
                  {/* Product Name & Options Menu */}
                  <div className="flex items-start justify-between gap-0.5 sm:gap-1 min-w-0">
                    <h4
                      role="button"
                      tabIndex={0}
                      data-allow-long-press="true"
                      onClick={() => handleOpenGallery(item, 0, undefined, isMulti)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleOpenGallery(item, 0, undefined, isMulti);
                        }
                      }}
                      className={`font-bold ${
                        isSingle
                          ? 'text-base sm:text-lg leading-snug'
                          : columns === 4
                          ? 'text-[11px] sm:text-xs lg:text-sm leading-snug line-clamp-2 min-h-[2.75em]'
                          : columns === 3
                          ? 'text-xs sm:text-[13px] lg:text-sm leading-snug line-clamp-2 min-h-[2.75em]'
                          : 'text-xs sm:text-sm leading-snug line-clamp-2 min-h-[2.75em]'
                      } text-slate-900 dark:text-white break-words [overflow-wrap:anywhere] cursor-pointer hover:text-[#1d6eed] dark:hover:text-blue-400 focus-visible:outline-none focus-visible:underline transition-colors flex-1 min-w-0`}
                      title={`View details for ${item.name}`}
                    >
                      {item.name}
                    </h4>
                    {(() => {
                      const canFavourite = !guestMode && isCustomerAuthenticated;
                      const saved = canFavourite && isFavourite(item.id);
                      return (
                        <button
                          type="button"
                          data-card-menu-trigger="true"
                          aria-label={`More options for ${item.name}`}
                          aria-haspopup="menu"
                          aria-expanded={cardMenu?.id === item.id}
                          onClick={(e) => {
                            if (cardMenu?.id === item.id) {
                              setCardMenu(null);
                              cardMenuTriggerRef.current = null;
                              return;
                            }
                            cardMenuTriggerRef.current = e.currentTarget;
                            const r = e.currentTarget.getBoundingClientRect();
                            const hasChart = Boolean(resolveProductSizeChart(item, getCategoryById(itemCategoryId(item))?.name));
                            const W = 176, H = (canFavourite ? 40 : 0) + (hasChart ? 92 : 52), pad = 8;
                            const left = Math.max(pad, Math.min(r.right - W, window.innerWidth - W - pad));
                            const rawTop = r.bottom + 4 + H > window.innerHeight - pad ? r.top - H - 4 : r.bottom + 4;
                            const top = Math.max(pad, Math.min(rawTop, window.innerHeight - H - pad));
                            const activeImg =
                              cardActiveImagesRef.current[item.id] ||
                              item.selectedImageUrl ||
                              item.imageUrl ||
                              (Array.isArray(item.images) ? item.images[0] : '');
                            if (activeImg || item) prewarmProductImage(activeImg, item);
                            setCardMenu({ id: item.id, top, left });
                          }}
                          className={`relative shrink-0 p-1 -mr-1 -mt-0.5 rounded-md cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d6eed] ${
                            saved
                              ? 'text-red-600 hover:text-red-700 dark:text-red-500 dark:hover:text-red-400'
                              : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-200'
                          }`}
                        >
                          {canFavourite && favBurst?.id === item.id && <HeartBurst burstKey={favBurst.key} tone="rose" />}
                          <MoreVertical
                            size={columns === 4 ? 13 : columns === 3 ? 14 : 16}
                            strokeWidth={saved ? 2.75 : 2}
                            aria-hidden="true"
                          />
                        </button>
                      );
                    })()}
                  </div>

                  {/* Amount, Rating & Variant Row (bottom-anchored in 3 & 4 col so every card aligns identically even when names wrap) */}
                  <div className={`${isCompact ? 'mt-auto pt-1.5' : 'mt-1'} flex flex-col min-w-0`}>
                    {/* Price Tag (identical slot height across sale & regular products) */}
                    {(() => {
                      const priceInfo = getPriceInfo(item);
                      const lowStock = priceInfo.onSale ? effectiveLowStockCount(item, settings.categorySale) : null;
                      return (
                        <>
                          <div
                            className={`min-w-0 flex flex-col justify-start ${
                              isSingle
                                ? ''
                                : columns === 4
                                ? 'min-h-[2.25rem] sm:min-h-[2.5rem] lg:min-h-[2.75rem]'
                                : columns === 3
                                ? 'min-h-[2.35rem] sm:min-h-[2.6rem] lg:min-h-[2.75rem]'
                                : 'min-h-[2.5rem] sm:min-h-[2.75rem]'
                            }`}
                          >
                            {priceInfo.onSale ? (
                              <div className="flex flex-col min-w-0">
                                {/* OVER IT: after discount price + red box with '°' degree tap */}
                                <div className="flex items-center gap-x-1 sm:gap-x-1.5 gap-y-0.5 flex-wrap min-w-0 max-w-full">
                                  <span className={`${
                                    isSingle
                                      ? 'text-lg sm:text-xl'
                                      : columns === 4
                                      ? 'text-[10px] sm:text-xs lg:text-base tracking-tighter sm:tracking-tight'
                                      : columns === 3
                                      ? 'text-[11px] sm:text-sm lg:text-base tracking-tight'
                                      : 'text-sm sm:text-base tracking-tight'
                                  } font-mono tabular-nums leading-tight font-black text-red-600 dark:text-red-400 whitespace-nowrap`}>
                                    RS: {priceInfo.price}/-
                                  </span>
                                  <span className={`${
                                    isCompact ? 'hidden sm:inline-flex text-[10px] sm:text-[11px] px-1' : 'inline-flex text-[11px] px-1.5'
                                  } items-center shrink-0 relative overflow-hidden np-badge-shimmer bg-red-600 text-white font-black py-0.5 leading-none rounded shadow-xs font-mono tabular-nums`}>
                                    {columns === 1 ? `${priceInfo.percentOff}%° OFF` : `${priceInfo.percentOff}%`}
                                  </span>
                                </div>
                                {/* Original crossed-out price + "Save Rs. X" underneath */}
                                <div className="flex items-center gap-x-1.5 gap-y-0.5 flex-wrap min-w-0 max-w-full mt-0.5">
                                  <span className={`${
                                    columns === 4
                                      ? 'text-[9.5px] sm:text-xs font-sans sm:font-mono'
                                      : columns === 3
                                      ? 'text-[10.5px] sm:text-xs font-mono'
                                      : 'text-[11px] sm:text-xs font-mono'
                                  } tabular-nums tracking-tight leading-tight line-through text-slate-400 dark:text-slate-500 whitespace-nowrap`}>
                                    RS: {item.price}/-
                                  </span>
                                  {isCompact && (
                                    <span className="sm:hidden inline-flex items-center shrink-0 relative overflow-hidden np-badge-shimmer bg-red-600 text-white font-black text-[9px] px-1 py-0.5 leading-none rounded shadow-xs font-mono tabular-nums">
                                      {priceInfo.percentOff}%
                                    </span>
                                  )}
                                  {priceInfo.savings > 0 && (
                                    <span
                                      className={`${
                                        columns === 4
                                          ? 'hidden sm:inline text-[10px] lg:text-[11px]'
                                          : columns === 3
                                          ? 'hidden sm:inline text-[10px] lg:text-[11px]'
                                          : 'inline text-[11px]'
                                      } font-bold text-emerald-700 dark:text-emerald-400 tabular-nums whitespace-nowrap leading-tight`}
                                    >
                                      Save Rs. {priceInfo.savings}
                                    </span>
                                  )}
                                </div>
                              </div>
                            ) : (
                              <div className="flex items-baseline min-w-0">
                                <p className={`${
                                  isSingle
                                    ? 'text-lg sm:text-xl'
                                    : columns === 4
                                    ? 'text-[10px] sm:text-xs lg:text-base tracking-tighter sm:tracking-tight'
                                    : columns === 3
                                    ? 'text-[11px] sm:text-sm lg:text-base tracking-tight'
                                    : 'text-sm sm:text-base tracking-tight'
                                } font-extrabold text-[#1d6eed] dark:text-blue-400 font-mono tabular-nums leading-tight whitespace-nowrap`}>
                                  RS: {item.price}/-
                                </p>
                              </div>
                            )}
                          </div>
                          {lowStock !== null && (
                            <p
                              data-testid="sale-low-stock-tag"
                              className={`mt-0.5 inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-400 tabular-nums leading-tight ${
                                columns >= 3 ? 'text-[9.5px] sm:text-[11px]' : 'text-[11px]'
                              }`}
                            >
                              <AlertTriangle size={columns >= 3 ? 10 : 11} className="shrink-0" aria-hidden="true" />
                              <span className="truncate">{columns === 4 ? `Only ${lowStock} left` : `Sale · Only ${lowStock} left`}</span>
                            </p>
                          )}
                        </>
                      );
                    })()}

                    <ProductRatingLine
                      productId={item.id}
                      summary={ratingSummary}
                      compact={isCompact}
                      canRate={Boolean(currentCustomer?.customerNumber && !isOwnerLoggedIn && deliveredProductIds.has(item.id))}
                      myRating={myRatings[item.id]}
                      onOpen={() => {
                        setFeedbackWrite(deliveredProductIds.has(item.id) || Boolean(myRatings[item.id]));
                        setFeedbackProduct(item);
                      }}
                    />

                    {/* Size Chips (combos keep the same clean card front without inner part breakdown) */}
                    {isCombo(item) ? (
                      isCompact ? <div className="hidden lg:block h-6 mt-1.5" aria-hidden="true" /> : null
                    ) : (
                      <div
                        role="group"
                        aria-label={`Select size for ${item.name}`}
                        className={`${isCompact ? 'hidden lg:flex h-6 flex-nowrap overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : 'flex flex-wrap'} items-center gap-1 mt-1.5`}
                      >
                        {availableSizes.map((sz) => {
                          const isChipSelected = currentSelectedSize === sz;
                          const popTick = sizeChipPopTick[item.id] || 0;
                          return (
                            <button
                              key={sz}
                              type="button"
                              aria-pressed={isChipSelected}
                              onClick={() => handleSelectSize(item.id, sz)}
                              className={`relative px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d6eed] ${
                                isChipSelected
                                  ? 'bg-[#1d6eed] text-white shadow-2xs np-size-chip-pop'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                              }`}
                            >
                              {isChipSelected && popTick > 0 && (
                                <span
                                  key={`cat-sz-ring-${item.id}-${sz}-${popTick}`}
                                  aria-hidden="true"
                                  className="np-size-ink-ring text-[#1d6eed]"
                                />
                              )}
                              {sz}
                            </button>
                          );
                        })}
                        {resolveProductSizeChart(item, getCategoryById(itemCategoryId(item))?.name) && (
                          <button
                            type="button"
                            onClick={() => setChartFor(item)}
                            className="ml-0.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                            title="Open Size & Fit Guide"
                            aria-label={`Size guide for ${item.name}`}
                          >
                            <Ruler size={11} aria-hidden="true" />
                            <span>Guide</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Bottom Action Buttons (aligned uniformly across every card in a row) */}
                <div className={`${isCompact ? 'pt-1.5 sm:pt-2.5 lg:pt-3 gap-1 sm:gap-1.5 lg:gap-2' : isSingle ? 'mt-auto pt-4 gap-2' : 'mt-auto pt-3 gap-2'} flex flex-col min-w-0`}>
                  {/* Add to Cart / View Set / Out of Stock Button */}
                  {item.isOutOfStock ? (
                    <button
                      type="button"
                      onClick={() => {
                        const selectedImg =
                          cardActiveImagesRef.current[item.id] ||
                          item.selectedImageUrl ||
                          item.imageUrl ||
                          (Array.isArray(item.images) ? item.images[0] : '');
                        const waOpts: ProductWhatsAppOptions = {
                          settings,
                          product: item,
                          price: getEffectivePrice(item.price, item),
                          size: currentSelectedSize || undefined,
                          customerName: isSignedInCustomerShop ? currentCustomer?.name : undefined,
                          isOutOfStock: true,
                          selectedImageUrl: selectedImg
                        };
                        const waUrl = productWhatsAppLink(waOpts);
                        showOutOfStockToast({
                          itemName: item.name,
                          whatsappUrl: waUrl,
                          waOpts
                        });
                      }}
                      className={`w-full ${
                        isSingle
                          ? 'py-3 px-4 text-sm sm:text-base'
                          : columns === 4
                          ? 'py-1.5 px-1 sm:py-2 sm:px-2 text-[10.5px] sm:text-xs lg:py-2.5 lg:px-3 lg:text-sm'
                          : columns === 3
                          ? 'py-1.5 px-1.5 sm:py-2 sm:px-2.5 text-[11px] sm:text-xs lg:py-2.5 lg:px-3 lg:text-sm'
                          : 'py-2 px-3 text-xs sm:text-sm'
                      } bg-slate-200 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-300 border border-slate-300/80 dark:border-slate-700 font-bold rounded-xl flex items-center justify-center gap-1 sm:gap-1.5 leading-tight text-center shadow-2xs transition-all cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500`}
                      title="Out of Stock - Tap to ask on WhatsApp"
                    >
                      <AlertTriangle size={isCompact ? 12 : 14} className="text-rose-500 shrink-0" aria-hidden="true" />
                      <span>Out of Stock</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        recordModalOrigin(e);
                        handleAddToCart(item);
                      }}
                      style={
                        settings.cardOrderButtonColor &&
                        settings.cardOrderButtonColor.toLowerCase() !== '#ef4444' &&
                        settings.cardOrderButtonColor.toLowerCase() !== '#1d6eed'
                          ? { backgroundColor: settings.cardOrderButtonColor }
                          : undefined
                      }
                      className={`w-full ${
                        isSingle
                          ? 'py-3 px-4 text-sm sm:text-base'
                          : columns === 4
                          ? 'py-1.5 px-1 sm:py-2 sm:px-2 text-[11px] sm:text-xs lg:py-2.5 lg:px-3 lg:text-sm'
                          : columns === 3
                          ? 'py-1.5 px-1.5 sm:py-2 sm:px-2.5 text-[11px] sm:text-xs lg:py-2.5 lg:px-3 lg:text-sm'
                          : 'py-2 px-3 text-xs sm:text-sm'
                      } bg-[#1d6eed] hover:bg-[#1558c7] text-white hover:opacity-95 active:scale-95 font-bold rounded-xl flex items-center justify-center gap-1 sm:gap-1.5 shadow-xs transition-all cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d6eed] focus-visible:ring-offset-1 dark:focus-visible:ring-offset-slate-900`}
                    >
                      {isCombo(item) ? (
                        <Layers size={isCompact ? 12 : 14} className="shrink-0" aria-hidden="true" />
                      ) : (
                        <ShoppingCart size={isCompact ? 12 : 14} className="shrink-0" aria-hidden="true" />
                      )}
                      <span>
                        {isCombo(item)
                          ? 'View Set'
                          : settings.cardOrderButtonText && settings.cardOrderButtonText !== 'ORDER'
                          ? settings.cardOrderButtonText
                          : 'Order'}
                      </span>
                    </button>
                  )}

                  {/* Chat on WhatsApp: opens Owner Hub's live WhatsApp number directly with selected photo copied & product details */}
                  <a
                    href={productWhatsAppLink({
                      settings,
                      product: item,
                      price: getEffectivePrice(item.price, item),
                      size: currentSelectedSize || undefined,
                      customerName: isSignedInCustomerShop ? currentCustomer?.name : undefined,
                      selectedImageUrl:
                        cardActiveImagesRef.current[item.id] ||
                        item.selectedImageUrl ||
                        item.imageUrl ||
                        (Array.isArray(item.images) ? item.images[0] : '')
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                    onPointerEnter={() => {
                      const img =
                        cardActiveImagesRef.current[item.id] ||
                        item.selectedImageUrl ||
                        item.imageUrl ||
                        (Array.isArray(item.images) ? item.images[0] : '');
                      prewarmProductImage(img, item);
                    }}
                    onFocus={() => {
                      const img =
                        cardActiveImagesRef.current[item.id] ||
                        item.selectedImageUrl ||
                        item.imageUrl ||
                        (Array.isArray(item.images) ? item.images[0] : '');
                      prewarmProductImage(img, item);
                    }}
                    onClick={(e) => {
                      const selectedImg =
                        cardActiveImagesRef.current[item.id] ||
                        item.selectedImageUrl ||
                        item.imageUrl ||
                        (Array.isArray(item.images) ? item.images[0] : '');
                      void handleWhatsAppClick(e, {
                        settings,
                        product: item,
                        price: getEffectivePrice(item.price, item),
                        size: currentSelectedSize || undefined,
                        customerName: isSignedInCustomerShop ? currentCustomer?.name : undefined,
                        selectedImageUrl: selectedImg
                      });
                    }}
                    className={`w-full ${
                      isSingle
                        ? 'py-2.5 px-4 text-sm sm:text-base'
                        : columns === 4
                        ? 'py-1.5 px-1 sm:py-2 sm:px-2 text-[11px] sm:text-xs lg:py-2.5 lg:px-3 lg:text-sm'
                        : columns === 3
                        ? 'py-1.5 px-1.5 sm:py-2 sm:px-2.5 text-[11px] sm:text-xs lg:py-2.5 lg:px-3 lg:text-sm'
                        : 'py-2 px-3 text-xs sm:text-sm'
                    } bg-[#128C43] hover:bg-[#0F7537] active:scale-95 text-white font-bold rounded-xl flex items-center justify-center gap-1 sm:gap-1.5 shadow-xs transition-all cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-slate-900`}
                  >
                    <MessageCircle size={isCompact ? 12 : 14} className="shrink-0" aria-hidden="true" />
                    {isCompact ? (<><span className="lg:hidden">Chat</span><span className="hidden lg:inline">Chat on WhatsApp</span></>) : <span>Chat on WhatsApp</span>}
                  </a>
                </div>

              </div>
            </div>
          );
        })}
      </div>
      </div>

      {allDisplayItems.length > displayLimit && (
        <div ref={loadMoreSentinelRef} className="text-center pt-3 pb-1">
          <button
            type="button"
            onClick={() => setDisplayLimit((prev) => prev + 24)}
            className="px-6 py-2.5 rounded-2xl bg-white dark:bg-slate-900 text-[#1d6eed] dark:text-blue-400 border border-blue-200 dark:border-slate-800 font-extrabold text-xs sm:text-sm hover:bg-blue-50 dark:hover:bg-slate-800 shadow-xs active:scale-95 transition-all cursor-pointer inline-flex items-center gap-2"
          >
            <span>Show More Products ({allDisplayItems.length - displayLimit} remaining)</span>
          </button>
        </div>
      )}
        </div>
        </div>
      </div>

      {/* Mobile / Tablet Translucent Medium Floating Filter Panel (portaled so it sits cleanly above header, bag bar, and chatbot) */}
      {isMobileFilterOpen && typeof document !== 'undefined' && createPortal(
        <div
          className={`fixed inset-0 z-[60] ${guestMode ? '' : 'lg:hidden '}pointer-events-none`}
          role="dialog"
          aria-modal="true"
          aria-label="Product Filters"
        >
          <div
            className="fixed inset-0 bg-black/20 pointer-events-auto"
            onClick={() => setIsMobileFilterOpen(false)}
            aria-hidden="true"
          />
          <div className="fixed inset-x-3 bottom-3 max-h-[60vh] sm:inset-x-auto sm:left-4 sm:top-20 sm:bottom-auto sm:w-[268px] sm:max-h-[72vh] z-10 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 shadow-2xl flex flex-col overflow-hidden overscroll-contain pointer-events-auto">
            <CatalogFilterSidebar
              minPrice={minPrice}
              maxPrice={maxPrice}
              onMinPriceChange={setMinPrice}
              onMaxPriceChange={setMaxPrice}
              priceBounds={priceBounds}
              availableSizes={availableFilterSizes}
              selectedSizes={selectedSizes}
              onToggleSize={toggleSizeFilter}
              onClearSizes={() => setSelectedSizes([])}
              availability={availability}
              onAvailabilityChange={setAvailability}
              availabilityCounts={availabilityCounts}
              onSaleOnly={onSaleOnly}
              onSaleCount={scopedOnSaleCount}
              onToggleOnSaleOnly={() => setOnSaleOnly((v) => !v)}
              matchingCount={allDisplayItems.length}
              activeFilterCount={activeFilterCount}
              onResetAll={resetCatalogFilters}
              onCloseMobile={() => setIsMobileFilterOpen(false)}
              compact
            />
          </div>
        </div>,
        document.body
      )}

      {chartFor && (() => {
        const resolved = resolveProductSizeChart(chartFor, getCategoryById(itemCategoryId(chartFor))?.name);
        if (!resolved) return null;
        return (
          <Suspense fallback={<ModalLoadingSkeleton label="Loading size chart" />}>
            <SizeChartModal
              title={chartFor.name}
              chart={resolved.chart}
              highlight={selectedItemSizes[chartFor.id]}
              audience={resolved.audience}
              audienceLabel={resolved.audienceLabel}
              garmentType={resolved.garmentType}
              garmentLabel={resolved.garmentLabel}
              isAuto={resolved.isAuto}
              availableSizes={chartFor.availableSizes}
              onSelectSize={(sz) => {
                handleSelectSize(chartFor.id, sz);
                setChartFor(null);
              }}
              onClose={() => setChartFor(null)}
            />
          </Suspense>
        );
      })()}
      {!suppressGridPopup && (
        <Suspense fallback={null}>
          <CustomerGridPopupHud
            visible={hudVisible || btnHud.visible}
            columns={(hudVisible ? hudColumns : btnHud.visible ? btnHud.cols : columns) as GridColumnSlot}
            changeKey={hudChangeKey}
            customGridPackId={effectiveCustomGridPackId}
            animationsDisabled={animationsDisabled}
            musicEnabled={accountMusicEnabled}
            popupClosed={suppressGridPopup}
          />
        </Suspense>
      )}
      {shareNote && typeof document !== 'undefined' && createPortal(
        <div role="status" className="fixed left-1/2 -translate-x-1/2 bottom-24 z-[70] px-4 py-2 rounded-full bg-slate-900 text-white text-xs font-bold shadow-xl">{shareNote}</div>,
        document.body
      )}
      <WhatsAppPhotoToast toast={waPhotoToast} onDismiss={dismissWaPhotoToast} bottomClassName="bottom-24" zIndexClassName="z-[72]" />

      {cardMenu && (() => {
        const target = allDisplayItems.find((x) => x.item.id === cardMenu.id)?.item;
        if (!target) return null;
        const canFavourite = !guestMode && isCustomerAuthenticated;
        const saved = canFavourite && isFavourite(target.id);
        const targetChart = resolveProductSizeChart(target, getCategoryById(itemCategoryId(target))?.name);
        const menuNode = (
          <div
            ref={cardMenuElRef}
            role="menu"
            data-testid="product-card-menu"
            style={{ top: cardMenu.top, left: cardMenu.left, width: 176 }}
            className="fixed z-[61] bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 p-1"
          >
            {canFavourite && (
              <button
                type="button"
                role="menuitem"
                aria-pressed={saved}
                onClick={() => {
                  const willSave = !saved;
                  toggleFavourite(target.id, getPriceInfo(target).price);
                  if (willSave) triggerFavBurst(target.id);
                  setCardMenu(null);
                  cardMenuTriggerRef.current = null;
                }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Heart size={16} className={saved ? 'text-red-500 fill-red-500' : 'text-slate-300 dark:text-slate-500'} />
                <span className={saved ? 'text-red-600 dark:text-red-400' : ''}>{saved ? 'Saved to favourites' : 'Save to favourites'}</span>
              </button>
            )}
            {targetChart && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setCardMenu(null);
                  cardMenuTriggerRef.current = null;
                  setChartFor(target);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Ruler size={16} className="text-slate-400 shrink-0" />
                <span>Size guide</span>
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={async () => {
                setCardMenu(null);
                cardMenuTriggerRef.current = null;
                const allProducts = groups.flatMap((g) => g.items || []);
                const selectedImg =
                  cardActiveImagesRef.current[target.id] ||
                  target.selectedImageUrl ||
                  target.imageUrl ||
                  (Array.isArray(target.images) ? target.images[0] : '');
                const r = await shareProduct(target, getPriceInfo(target).price, settings?.shopName, allProducts, {
                  selectedImageUrl: selectedImg,
                  shopLogoUrl: settings?.logoUrl,
                  customerName: isSignedInCustomerShop ? currentCustomer?.name : undefined
                });
                if (r === 'copied') setShareNote('Link copied. Paste it in WhatsApp or Facebook.');
                else if (r === 'whatsapp') setShareNote('Opening WhatsApp…');
                else if (r === 'failed') setShareNote('Could not share. Please try again.');
                else return;
                window.setTimeout(() => setShareNote(null), 2600);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Share2 size={16} className="text-slate-400 shrink-0" />
              <span>Share</span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-testid="card-menu-send-photo-btn"
              onClick={async () => {
                setCardMenu(null);
                cardMenuTriggerRef.current = null;
                const selectedImg =
                  cardActiveImagesRef.current[target.id] ||
                  target.selectedImageUrl ||
                  target.imageUrl ||
                  (Array.isArray(target.images) ? target.images[0] : '');
                const outcome = await sendOrSaveProductPhoto({
                  settings,
                  product: target,
                  price: getEffectivePrice(target.price, target),
                  size: selectedItemSizes[target.id] || undefined,
                  customerName: isSignedInCustomerShop ? currentCustomer?.name : undefined,
                  isOutOfStock: Boolean(target.isOutOfStock),
                  selectedImageUrl: selectedImg
                });
                if (outcome === 'shared') setShareNote('Photo sent via share sheet!');
                else if (outcome === 'saved') setShareNote('Photo saved — attach it in WhatsApp (no screenshot needed).');
                else if (outcome === 'failed') setShareNote('Could not load photo. Please try again.');
                else return;
                window.setTimeout(() => setShareNote(null), 3200);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 cursor-pointer"
            >
              <MessageCircle size={16} className="text-[#25D366] shrink-0" />
              <span>Send Photo</span>
            </button>
          </div>
        );
        return typeof document !== 'undefined' ? createPortal(menuNode, document.body) : menuNode;
      })()}

      {fullViewTarget && (() => {
        const fvItem = fullViewTarget.item;
        const fvGroup = fullViewTarget.group;
        const fvCatId = itemCategoryId(fvItem);
        const autoBucketId = `auto-${fvCatId}`;
        const isSingle =
          !fvItem.groupId ||
          fvItem.groupId.startsWith('single-') ||
          fvItem.groupId.startsWith('item-') ||
          fvItem.groupId.startsWith('grp-') ||
          fvItem.groupId === autoBucketId ||
          fvItem.groupId === fvGroup.id;

        const relatedVariants =
          !isSingle && fvItem.groupId && fvItem.groupId !== autoBucketId && fvItem.groupId !== fvGroup.id
            ? (fvGroup.items || []).filter(
                (it) => it.id !== fvItem.id && it.groupId === fvItem.groupId && !it.groupId.startsWith('single-')
              )
            : [];
        const variantIds = new Set([fvItem.id, ...relatedVariants.map((v) => v.id)]);

        const relatedCategoryItems: ProductItem[] = [];
        for (const g of groups) {
          for (const candidate of g.items || []) {
            if (variantIds.has(candidate.id)) continue;
            if (itemCategoryId(candidate) === fvCatId) {
              relatedCategoryItems.push(candidate);
              if (relatedCategoryItems.length >= 6) break;
            }
          }
          if (relatedCategoryItems.length >= 6) break;
        }

        return (
          <Suspense fallback={<ModalLoadingSkeleton label="Loading product details" />}>
            <ProductFullViewModal
              item={fvItem}
              initialImageIndex={fullViewTarget.initialImageIndex}
              initialFrameIndex={fullViewTarget.initialFrameIndex}
              initialComboPartIndex={fullViewTarget.initialComboPartIndex}
              selectedSize={selectedItemSizes[fvItem.id]}
              onSelectSize={handleSelectSize}
              isFavourite={isFavourite}
              showFavourite={!guestMode && isCustomerAuthenticated}
              onToggleFavourite={(targetItem) => {
                if (guestMode || !isCustomerAuthenticated) {
                  setIsCustomerAuthOpen(true);
                  return;
                }
                const willSave = !isFavourite(targetItem.id);
                toggleFavourite(targetItem.id, getPriceInfo(targetItem).price);
                if (willSave) triggerFavBurst(targetItem.id);
              }}
              ratingSummary={ratingSummary}
              canRate={Boolean(
                !guestMode && isCustomerAuthenticated && currentCustomer?.customerNumber && !isOwnerLoggedIn && deliveredProductIds.has(fvItem.id)
              )}
              myRating={myRatings[fvItem.id]}
              onOrder={(targetItem, activeImg) => {
                if (isCombo(targetItem)) {
                  const chosenImg = activeImg || targetItem.selectedImageUrl || targetItem.imageUrl;
                  if (guestMode || !isCustomerAuthenticated) {
                    savePendingGuestOrder({
                      productId: targetItem.id,
                      productName: targetItem.name,
                      selectedImageUrl: chosenImg,
                      comboPartId: targetItem.comboPartId,
                      comboPartName: targetItem.comboPartName,
                      comboPartPrice: targetItem.comboPartId || targetItem.comboSelectedParts?.length ? targetItem.price : undefined,
                      comboSelectedParts: targetItem.comboSelectedParts
                    });
                    setIsCustomerAuthOpen(true);
                    return;
                  }
                  setOrderTargetItem({
                    ...targetItem,
                    selectedImageUrl: chosenImg
                  });
                  return;
                }
                handleAddToCart(targetItem, activeImg);
              }}
              onWhatsApp={handleWhatsAppClick}
              onOpenReviews={(targetItem) => {
                setFeedbackWrite(!guestMode && isCustomerAuthenticated && (deliveredProductIds.has(targetItem.id) || Boolean(myRatings[targetItem.id])));
                setFeedbackProduct(targetItem);
              }}
              onOpenSizeChart={(targetItem) => setChartFor(targetItem)}
              onOpenComboPart={(targetItem, partIdx) => handleOpenGallery(targetItem, 0, undefined, false, partIdx)}
              relatedVariants={relatedVariants}
              relatedCategoryItems={relatedCategoryItems}
              onSwitchProduct={(nextItem) => {
                const nextGroup =
                  groups.find((g) => (g.items || []).some((it) => it.id === nextItem.id)) || fvGroup;
                cancelPendingFullView();
                setFullViewTarget({ item: nextItem, initialImageIndex: 0, group: nextGroup });
              }}
              onClose={() => {
                cancelPendingFullView();
                setFullViewTarget(null);
              }}
            />
          </Suspense>
        );
      })()}

      {feedbackProduct && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading reviews" />}>
          <FeedbackModal product={feedbackProduct} canWrite={feedbackWrite} onClose={() => setFeedbackProduct(null)} />
        </Suspense>
      )}

      {/* Add Tile Modal for Owner */}
      {isAddTileOpen && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading tile editor" />}>
          <AddTileModal
            isOpen={isAddTileOpen}
            onClose={() => setIsAddTileOpen(false)}
          />
        </Suspense>
      )}

      {/* Out of Stock Toast Alert with WhatsApp Direct Link (portaled above header) */}
      {outOfStockToast && typeof document !== 'undefined' && createPortal(
        <div
          role="alert"
          className="fixed top-24 sm:top-20 left-1/2 -translate-x-1/2 z-[100] max-w-md w-[92%] sm:w-auto px-4 py-3 rounded-2xl bg-slate-900/95 dark:bg-white/95 text-white dark:text-slate-900 shadow-2xl backdrop-blur-md flex items-center justify-between gap-3 animate-in fade-in zoom-in-95 duration-150 border border-white/20 dark:border-slate-800"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="px-1.5 py-0.5 rounded-md bg-rose-500 text-white text-[11px] font-mono font-bold shrink-0">OUT OF STOCK</span>
            <p className="text-xs font-semibold truncate">
              <span className="font-bold">{outOfStockToast.itemName}</span> is out of stock. Ask us on WhatsApp!
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <a
              href={outOfStockToast.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => void handleWhatsAppClick(e, outOfStockToast.waOpts)}
              className="py-1 px-2.5 rounded-lg bg-[#128C43] hover:bg-[#0F7537] text-white text-xs font-bold transition-transform active:scale-95 flex items-center gap-1"
            >
              <MessageCircle size={13} />
              <span>WhatsApp</span>
            </a>
            <button
              type="button"
              onClick={() => setOutOfStockToast(null)}
              className="p-1 rounded-md text-slate-400 hover:text-white dark:hover:text-slate-900 cursor-pointer"
              aria-label="Close notification"
            >
              <X size={14} />
            </button>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
