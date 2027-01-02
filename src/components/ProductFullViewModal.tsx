import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  X,
  Heart,
  Share2,
  ShoppingBag,
  ShoppingCart,
  MessageCircle,
  Ruler,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Star,
  BadgeCheck,
  Package,
  Truck,
  ShieldCheck,
  AlertTriangle,
  Layers,
  Check
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { getClientSessionToken } from '../utils/authSessionToken';
import type { ProductItem } from '../types/store';
import { defaultSizesFor, getCategoryById, itemCategoryId } from '../data/categories';
import { allAnglesOfProduct } from '../utils/sides';
import { isCombo, comboTotal } from '../utils/combo';
import { resolveProductSizeChart } from '../utils/sizeChart';
import { effectiveLowStockCount } from '../utils/pricing';
import {
  productWhatsAppLink,
  prewarmProductImage,
  type ProductWhatsAppOptions
} from '../utils/whatsapp';
import { sendOrSaveProductPhoto } from './WhatsAppPhotoToast';
import { shareProduct } from '../utils/shareProduct';
import { Stars } from './ProductFeedback';
import { ReviewsSkeleton } from './SkeletonLoaders';
import { HeartBurst } from './HeartBurst';
import { LazyProductImage } from './LazyProductImage';
import { usePinchZoom } from '../hooks/usePinchZoom';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { useLiquidBagBounce } from '../hooks/useLiquidBagBounce';
import { consumeModalOriginStyle, prefersReducedMotionNow, pushCraftToast } from '../utils/craftMotion';
import { addManyToBag, addToBag } from '../utils/shoppingBag';
import { dispatchFlyToBag } from '../utils/flyToBag';
import { smoothScrollContainersToTop, type SmoothScrollHandle } from '../utils/smoothScroll';

interface InlineReview {
  id: string;
  name: string;
  rating: number;
  comment: string;
  verified?: boolean;
  createdAt: string;
  mine?: boolean;
  hidden?: boolean;
}

interface InlineFeedbackState {
  loading: boolean;
  avg: number;
  count: number;
  stars: number[];
  reviews: InlineReview[];
  canReview: boolean;
}

export interface ProductFullViewModalProps {
  item: ProductItem;
  initialImageIndex?: number;
  initialFrameIndex?: number;
  initialComboPartIndex?: number;
  selectedSize?: string;
  onSelectSize: (itemId: string, size: string) => void;
  isFavourite: (itemId: string) => boolean;
  onToggleFavourite: (item: ProductItem) => void;
  showFavourite?: boolean;
  ratingSummary?: Record<string, { avg: number; count: number }>;
  canRate?: boolean;
  myRating?: number;
  onOrder: (item: ProductItem, activeImageUrl?: string) => void;
  onWhatsApp: (e: React.MouseEvent, waOpts: ProductWhatsAppOptions) => void | Promise<void>;
  onOpenReviews: (item: ProductItem) => void;
  onOpenSizeChart: (item: ProductItem) => void;
  onOpenComboPart?: (item: ProductItem, partIndex: number) => void;
  relatedVariants?: ProductItem[];
  relatedCategoryItems?: ProductItem[];
  onSwitchProduct: (nextItem: ProductItem) => void;
  onClose: () => void;
}

const AVATAR_BG = [
  'bg-rose-500',
  'bg-orange-500',
  'bg-amber-500',
  'bg-emerald-500',
  'bg-sky-500',
  'bg-indigo-500',
  'bg-fuchsia-500',
  'bg-teal-500'
];

const avatarOf = (name?: string | null) => {
  const safe = String(name || '');
  let h = 0;
  for (const ch of safe) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_BG[h % AVATAR_BG.length];
};

const initialOf = (name: string) => (String(name || '').trim()[0] || '?').toUpperCase();

const formatDateShort = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

const getSessionToken = (): string | null => getClientSessionToken();

export const ProductFullViewModal: React.FC<ProductFullViewModalProps> = ({
  item,
  initialImageIndex = 0,
  initialFrameIndex: initialFrameIndexProp,
  initialComboPartIndex,
  selectedSize,
  onSelectSize,
  isFavourite,
  onToggleFavourite,
  showFavourite,
  ratingSummary,
  canRate = false,
  myRating,
  onOrder,
  onWhatsApp,
  onOpenReviews,
  onOpenSizeChart,
  onOpenComboPart: _onOpenComboPart,
  relatedVariants = [],
  relatedCategoryItems = [],
  onSwitchProduct,
  onClose
}) => {
  const { settings, currentCustomer, isCustomerAuthenticated, setIsCustomerAuthOpen, groups, getEffectivePrice, getPriceInfo, isOwnerLoggedIn, isServiceLoggedIn, activePortal, currentScreen } = useStore();
  const isActiveOwner = currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn;
  const isActiveService = currentScreen === 'store' && activePortal === 'service' && isServiceLoggedIn;
  const canUseCustomerBag =
    isCustomerAuthenticated &&
    Boolean(currentCustomer?.customerNumber) &&
    currentScreen === 'store' &&
    activePortal === 'customer' &&
    !isActiveOwner &&
    !isActiveService;
  const canShowFavourite = showFavourite !== undefined ? showFavourite : canUseCustomerBag;
  const {
    bounceTick: bagBounceTick,
    isBouncing: isBagBouncing,
    isAddedVisual: isBagAddedVisual,
    trigger: triggerBagBounce,
    reset: resetBagBounce
  } = useLiquidBagBounce(780);

  useEffect(() => {
    resetBagBounce();
  }, [item.id, resetBagBounce]);

  const frames = useMemo(() => {
    const list = allAnglesOfProduct(item);
    if (list.length > 0) return list;
    const fallbackUrl =
      (item.imageUrl && item.imageUrl.trim()) ||
      (Array.isArray(item.images) && item.images.find(Boolean)) ||
      '';
    return fallbackUrl
      ? [{ url: fallbackUrl, label: 'Front', kind: 'front' as const, slideIdx: 0, angleIdx: 0 }]
      : [];
  }, [item]);

  const initialFrameIndex = useMemo(() => {
    if (!frames.length) return 0;
    if (typeof initialFrameIndexProp === 'number' && Number.isFinite(initialFrameIndexProp)) {
      return Math.max(0, Math.min(Math.floor(initialFrameIndexProp), frames.length - 1));
    }
    const matchBySlide = frames.findIndex((f) => f.slideIdx === initialImageIndex && f.angleIdx === 0);
    if (matchBySlide >= 0) return matchBySlide;
    return Math.max(0, Math.min(initialImageIndex, frames.length - 1));
  }, [frames, initialImageIndex, initialFrameIndexProp]);

  const [frameIdx, setFrameIdx] = useState<number>(initialFrameIndex);
  const comboPartsList = useMemo(
    () => (Array.isArray(item.comboParts) ? item.comboParts : []),
    [item.comboParts]
  );
  const [selectedComboPartIdx, setSelectedComboPartIdx] = useState<number | null>(() => {
    if (
      typeof initialComboPartIndex === 'number' &&
      initialComboPartIndex >= 0 &&
      initialComboPartIndex < comboPartsList.length
    ) {
      return initialComboPartIndex;
    }
    return null;
  });
  const [pickMultipleMode, setPickMultipleMode] = useState(false);
  const [pickedPartIds, setPickedPartIds] = useState<string[]>([]);
  const mainScrollRef = useRef<HTMLDivElement | null>(null);
  const detailsScrollRef = useRef<HTMLDivElement | null>(null);
  const reviewsSectionRef = useRef<HTMLDivElement | null>(null);

  const [favBurstKey, setFavBurstKey] = useState<number>(0);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [sizePopTick, setSizePopTick] = useState<number>(0);
  const [originStyle] = useState<React.CSSProperties | undefined>(() => consumeModalOriginStyle());
  const [transitionPhase, setTransitionPhase] = useState<'idle' | 'gliding' | 'revealing'>('idle');
  const [stageRevealTick, setStageRevealTick] = useState<number>(0);
  const activeScrollHandleRef = useRef<SmoothScrollHandle | null>(null);
  const switchTokenRef = useRef<number>(0);
  const revealTimerRef = useRef<number | null>(null);
  const skipNextItemScrollRef = useRef<boolean>(false);
  const prevItemIdRef = useRef<string>(item.id);

  const [feedback, setFeedback] = useState<InlineFeedbackState>({
    loading: true,
    avg: ratingSummary?.[item.id]?.avg || 0,
    count: ratingSummary?.[item.id]?.count || 0,
    stars: [0, 0, 0, 0, 0],
    reviews: [],
    canReview: canRate
  });

  const MAX_ZOOM = 4.5;

  const safeSelectedComboPartIdx =
    selectedComboPartIdx !== null &&
    selectedComboPartIdx >= 0 &&
    selectedComboPartIdx < comboPartsList.length
      ? selectedComboPartIdx
      : null;
  const isComboItem = comboPartsList.length > 0;
  const stageTotalCount = isComboItem ? 1 + comboPartsList.length : frames.length;

  const handleStepFrame = useCallback(
    (dir: -1 | 1) => {
      if (isComboItem && safeSelectedComboPartIdx !== null) {
        // Step seamlessly across: Full Set (-1) -> Piece 0 -> Piece 1 ...
        const total = 1 + comboPartsList.length;
        const pos = safeSelectedComboPartIdx + 1;
        const nextPos = (pos + dir + total) % total;
        setSelectedComboPartIdx(nextPos === 0 ? null : nextPos - 1);
        return;
      }
      if (isComboItem && frames.length <= 1 && comboPartsList.length > 0) {
        const total = 1 + comboPartsList.length;
        const nextPos = (dir + total) % total;
        setSelectedComboPartIdx(nextPos === 0 ? null : nextPos - 1);
        return;
      }
      if (frames.length <= 1) return;
      setFrameIdx((prev) => (prev + dir + frames.length) % frames.length);
    },
    [isComboItem, safeSelectedComboPartIdx, comboPartsList.length, frames.length]
  );

  const {
    stageRef,
    contentRef,
    zoomLabelRef,
    zoom,
    isZoomed,
    isDragging,
    contentStyle,
    zoomIn: handleZoomIn,
    zoomOut: handleZoomOut,
    resetZoom
  } = usePinchZoom<HTMLDivElement, HTMLDivElement>({
    maxScale: MAX_ZOOM,
    doubleTapScale: 2.5,
    pinchGain: 1.18,
    enableHorizontalSwipe: stageTotalCount > 1 || frames.length > 1,
    onSwipe: handleStepFrame,
    resetKey: `${item.id}:${safeSelectedComboPartIdx ?? 'full'}:${frameIdx}`
  });

  const handleZoomReset = useCallback(() => {
    resetZoom(true);
  }, [resetZoom]);

  const cancelPendingSwitch = useCallback(() => {
    if (activeScrollHandleRef.current) {
      activeScrollHandleRef.current.cancel();
      activeScrollHandleRef.current = null;
    }
    if (revealTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
  }, []);

  const triggerRevealFade = useCallback(() => {
    if (typeof window === 'undefined' || prefersReducedMotionNow()) {
      setTransitionPhase('idle');
      return;
    }
    if (revealTimerRef.current !== null) {
      window.clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
    setTransitionPhase('revealing');
    revealTimerRef.current = window.setTimeout(() => {
      revealTimerRef.current = null;
      setTransitionPhase('idle');
    }, 280);
  }, []);

  const scrollFullViewToTop = useCallback((maxDurationMs = 520): SmoothScrollHandle => {
    if (activeScrollHandleRef.current) {
      activeScrollHandleRef.current.cancel();
      activeScrollHandleRef.current = null;
    }
    const handle = smoothScrollContainersToTop(
      [mainScrollRef.current, detailsScrollRef.current],
      { maxDurationMs, minDurationMs: 240 }
    );
    activeScrollHandleRef.current = handle;
    handle.finished.finally(() => {
      if (activeScrollHandleRef.current === handle) {
        activeScrollHandleRef.current = null;
      }
    });
    return handle;
  }, []);

  useEffect(() => {
    return () => cancelPendingSwitch();
  }, [cancelPendingSwitch]);

  const handleSelectComboPieceSmoothly = useCallback(
    (nextPartIdx: number | null, opts?: { clearMulti?: boolean }) => {
      const token = ++switchTokenRef.current;
      cancelPendingSwitch();

      const applyPiece = () => {
        resetZoom(false);
        if (opts?.clearMulti) {
          setPickMultipleMode(false);
          setPickedPartIds([]);
        }
        setSelectedComboPartIdx(nextPartIdx);
        setStageRevealTick((t) => t + 1);
      };

      const mainTop = mainScrollRef.current?.scrollTop || 0;
      const detailsTop = detailsScrollRef.current?.scrollTop || 0;
      const maxScrollTop = Math.max(mainTop, detailsTop);

      if (prefersReducedMotionNow() || maxScrollTop <= 16 || typeof window === 'undefined') {
        scrollFullViewToTop(480);
        applyPiece();
        return;
      }

      setTransitionPhase('gliding');
      const handle = scrollFullViewToTop(500);
      handle.finished.then(() => {
        if (switchTokenRef.current !== token) return;
        applyPiece();
        setTransitionPhase('idle');
      });
    },
    [cancelPendingSwitch, resetZoom, scrollFullViewToTop]
  );

  const handleSelectRelatedProduct = useCallback(
    (target: ProductItem) => {
      const token = ++switchTokenRef.current;
      cancelPendingSwitch();

      const mainTop = mainScrollRef.current?.scrollTop || 0;
      const detailsTop = detailsScrollRef.current?.scrollTop || 0;
      const maxScrollTop = Math.max(mainTop, detailsTop);

      // Same product: glide cleanly back to the top
      if (target.id === item.id) {
        scrollFullViewToTop(500);
        return;
      }

      if (prefersReducedMotionNow() || maxScrollTop <= 12 || typeof window === 'undefined') {
        scrollFullViewToTop(420);
        skipNextItemScrollRef.current = true;
        onSwitchProduct(target);
        return;
      }

      setTransitionPhase('gliding');
      const handle = scrollFullViewToTop(520);
      handle.finished.then((res) => {
        if (switchTokenRef.current !== token) return;
        // Already landed at top (or user manually intercepted scroll — don't fight them)
        skipNextItemScrollRef.current = res.cancelled || res.completed;
        onSwitchProduct(target);
      });
    },
    [cancelPendingSwitch, item.id, onSwitchProduct, scrollFullViewToTop]
  );

  // Reset gallery & trigger post-scroll reveal fade when switching product
  useEffect(() => {
    const itemChanged = prevItemIdRef.current !== item.id;
    prevItemIdRef.current = item.id;

    cancelPendingSwitch();
    setFrameIdx(initialFrameIndex);
    resetZoom(false);

    if (skipNextItemScrollRef.current) {
      skipNextItemScrollRef.current = false;
    } else {
      scrollFullViewToTop(480);
    }

    if (itemChanged) {
      triggerRevealFade();
    } else {
      setTransitionPhase('idle');
    }
  }, [item.id, initialFrameIndex, initialComboPartIndex, comboPartsList.length, cancelPendingSwitch, resetZoom, scrollFullViewToTop, triggerRevealFade]);

  useEffect(() => {
    if (
      typeof initialComboPartIndex === 'number' &&
      initialComboPartIndex >= 0 &&
      initialComboPartIndex < comboPartsList.length
    ) {
      setSelectedComboPartIdx(initialComboPartIndex);
    } else {
      setSelectedComboPartIdx(null);
    }
    setPickMultipleMode(false);
    setPickedPartIds([]);
  }, [item.id, initialComboPartIndex, comboPartsList.length]);

  // Coordinated body scroll lock
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.dataset.npFullViewOpen = 'true';
    document.body.classList.add('overflow-hidden');
    return () => {
      delete document.body.dataset.npFullViewOpen;
      if (
        document.body.dataset.npAppModalOpen !== 'true' &&
        document.body.dataset.npOwnerToolOpen !== 'true'
      ) {
        document.body.classList.remove('overflow-hidden');
      }
    };
  }, []);

  // Keyboard navigation (bubbling phase so higher modals like FeedbackModal / SizeChartModal capture Escape first)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft' && (stageTotalCount > 1 || frames.length > 1)) {
        resetZoom(false);
        handleStepFrame(-1);
      } else if (e.key === 'ArrowRight' && (stageTotalCount > 1 || frames.length > 1)) {
        resetZoom(false);
        handleStepFrame(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, stageTotalCount, frames.length, resetZoom, handleStepFrame]);

  // Load detailed customer reviews for this product
  const loadReviews = useCallback(async () => {
    setFeedback((prev) => ({ ...prev, loading: true }));
    try {
      const tok = getSessionToken();
      const res = await fetch(`/api/feedback/${encodeURIComponent(item.id)}`, {
        credentials: 'include',
        cache: 'no-store',
        headers: tok ? { Authorization: `Bearer ${tok}` } : undefined
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok !== false) {
        const list: InlineReview[] = Array.isArray(data.reviews)
          ? data.reviews.filter((r: InlineReview) => !r.hidden)
          : [];
        const sm = data.summary || { avg: 0, count: 0, stars: [0, 0, 0, 0, 0] };
        setFeedback({
          loading: false,
          avg: Number(sm.avg) || 0,
          count: Number(sm.count) || 0,
          stars: Array.isArray(sm.stars) && sm.stars.length === 5 ? sm.stars : [0, 0, 0, 0, 0],
          reviews: list,
          canReview: typeof data.canReview === 'boolean' ? data.canReview : canRate
        });
        return;
      }
    } catch {
      /* keep summary fallback */
    }
    setFeedback((prev) => ({ ...prev, loading: false }));
  }, [item.id, canRate, isCustomerAuthenticated, currentCustomer?.customerNumber]);

  useEffect(() => {
    void loadReviews();
    const onUpdated = () => {
      void loadReviews();
    };
    window.addEventListener('np-feedback-updated', onUpdated);
    return () => window.removeEventListener('np-feedback-updated', onUpdated);
  }, [loadReviews]);

  const combo = isCombo(item);
  const selectedComboPart =
    combo && safeSelectedComboPartIdx !== null ? comboPartsList[safeSelectedComboPartIdx] : null;
  const selectedComboPartName =
    selectedComboPart?.name?.trim() ||
    (safeSelectedComboPartIdx !== null ? `Piece ${safeSelectedComboPartIdx + 1}` : '');

  const currentFrame = frames[frameIdx] || frames[0];
  const activeImageUrl = selectedComboPart
    ? selectedComboPart.imageUrl
    : currentFrame?.url || item.imageUrl || '';

  const categoryId = itemCategoryId(item);
  const categoryObj = getCategoryById(categoryId);
  const categoryLabel = categoryObj?.name || (item.category ? String(item.category) : 'Shop');

  const availableSizes = useMemo(() => {
    if (item.availableSizes && item.availableSizes.length > 0) return item.availableSizes;
    return defaultSizesFor(categoryId);
  }, [item.availableSizes, categoryId]);

  const activeSize = selectedSize && availableSizes.includes(selectedSize)
    ? selectedSize
    : availableSizes[0] || 'Free Size';

  const priceInfo = getPriceInfo(item);
  const activePriceInfo = selectedComboPart
    ? getPriceInfo({ ...item, id: undefined, price: selectedComboPart.price })
    : priceInfo;
  const activeOriginalPrice = selectedComboPart ? selectedComboPart.price : item.price;
  const partsSum = combo ? comboTotal(comboPartsList) : 0;
  const comboBundleSavings = combo && partsSum > Number(item.price || 0) ? Math.round(partsSum - Number(item.price || 0)) : 0;

  // Multi-piece ("Pick Multiple" / Build Your Own) derived values
  const canPickMultiple = combo && comboPartsList.length >= 2 && !item.isOutOfStock && !isActiveOwner;
  const pickedParts = useMemo(
    () => comboPartsList.filter((p) => pickedPartIds.includes(p.id)),
    [comboPartsList, pickedPartIds]
  );
  const pickedCount = pickedParts.length;
  const isAllPiecesPicked = canPickMultiple && pickMultipleMode && comboPartsList.length >= 2 && pickedCount === comboPartsList.length;
  const isSinglePickedInMulti = pickMultipleMode && pickedCount === 1;
  const isCustomMultiSelection = pickMultipleMode && pickedCount >= 2 && !isAllPiecesPicked;
  const pickedRawTotal = useMemo(
    () => pickedParts.reduce((s, p) => s + (Math.max(0, Math.floor(Number(p.price) || 0))), 0),
    [pickedParts]
  );
  const pickedDiscountedTotal = useMemo(
    () =>
      pickedParts.reduce(
        (s, p) => s + getPriceInfo({ ...item, id: undefined, price: p.price }).price,
        0
      ),
    [pickedParts, getPriceInfo, item]
  );
  const pickedPercentOff =
    pickedRawTotal > pickedDiscountedTotal && pickedRawTotal > 0
      ? Math.round(((pickedRawTotal - pickedDiscountedTotal) / pickedRawTotal) * 100)
      : 0;
  const singlePickedPart = isSinglePickedInMulti ? pickedParts[0] : null;
  const singlePickedPartIdx = singlePickedPart
    ? comboPartsList.findIndex((p) => p.id === singlePickedPart.id)
    : -1;
  const singlePickedPriceInfo = singlePickedPart
    ? getPriceInfo({ ...item, id: undefined, price: singlePickedPart.price })
    : null;

  const displayPriceInfo = pickMultipleMode
    ? isAllPiecesPicked
      ? priceInfo
      : isCustomMultiSelection
      ? {
          price: pickedDiscountedTotal,
          onSale: pickedDiscountedTotal < pickedRawTotal,
          percentOff: pickedPercentOff,
          savings: Math.max(0, pickedRawTotal - pickedDiscountedTotal)
        }
      : isSinglePickedInMulti && singlePickedPriceInfo
      ? singlePickedPriceInfo
      : { price: 0, onSale: false, percentOff: 0, savings: 0 }
    : activePriceInfo;

  const displayOriginalPrice = pickMultipleMode
    ? isAllPiecesPicked
      ? item.price
      : isCustomMultiSelection
      ? pickedRawTotal
      : singlePickedPart
      ? singlePickedPart.price
      : 0
    : activeOriginalPrice;

  const togglePickMultipleMode = () => {
    if (!canPickMultiple) return;
    if (pickMultipleMode) {
      setPickMultipleMode(false);
      setPickedPartIds([]);
    } else {
      setPickMultipleMode(true);
      setPickedPartIds(selectedComboPart ? [selectedComboPart.id] : []);
    }
  };

  const togglePickedPart = (partId: string, pIdx: number) => {
    resetZoom(false);
    setSelectedComboPartIdx(pIdx);
    setPickedPartIds((prev) =>
      prev.includes(partId) ? prev.filter((id) => id !== partId) : [...prev, partId]
    );
  };

  const lowStock = priceInfo.onSale ? effectiveLowStockCount(item, settings.categorySale) : null;
  const saved = isFavourite(item.id);
  const sizeChart = useMemo(
    () => (combo ? null : resolveProductSizeChart(item, categoryObj?.name)),
    [combo, item, categoryObj?.name]
  );

  const waDisplayProductName = isAllPiecesPicked
    ? item.name
    : isCustomMultiSelection
    ? `${item.name} (${pickedCount} Selected Pieces)`
    : isSinglePickedInMulti && singlePickedPart
    ? `${item.name} (${singlePickedPart.name?.trim() || `Piece ${singlePickedPartIdx + 1}`})`
    : selectedComboPart
    ? `${item.name} (${selectedComboPartName})`
    : item.name;
  const waDisplayPrice = pickMultipleMode && pickedCount > 0
    ? displayPriceInfo.price
    : selectedComboPart
    ? activePriceInfo.price
    : getEffectivePrice(item.price, item);

  const waOpts: ProductWhatsAppOptions = useMemo(
    () => ({
      settings,
      product: combo ? { ...item, name: waDisplayProductName } : item,
      price: waDisplayPrice,
      size: combo ? undefined : activeSize,
      customerName: canUseCustomerBag ? currentCustomer?.name : undefined,
      isOutOfStock: Boolean(item.isOutOfStock),
      selectedImageUrl: activeImageUrl
    }),
    [settings, item, combo, waDisplayProductName, waDisplayPrice, activeSize, canUseCustomerBag, currentCustomer?.name, activeImageUrl]
  );
  const waHref = useMemo(() => productWhatsAppLink(waOpts), [waOpts]);
  const [sendingPhoto, setSendingPhoto] = useState(false);

  useEffect(() => {
    if (activeImageUrl || item) prewarmProductImage(activeImageUrl, item);
  }, [activeImageUrl, item]);

  const handleSendPhotoViaWhatsApp = async () => {
    if (sendingPhoto) return;
    setSendingPhoto(true);
    try {
      const outcome = await sendOrSaveProductPhoto(waOpts);
      if (outcome === 'shared') {
        pushCraftToast({ title: 'Photo sent', message: 'Selected image attached via share sheet.', tone: 'success', durationMs: 2800 });
      } else if (outcome === 'saved') {
        pushCraftToast({ title: 'Photo saved', message: 'Attach the saved image in WhatsApp — no screenshot needed.', tone: 'success', durationMs: 3600 });
      } else if (outcome === 'failed') {
        pushCraftToast({ title: 'Could not save photo', message: 'Please try again or share the product link.', tone: 'error', durationMs: 3200 });
      }
    } finally {
      setSendingPhoto(false);
    }
  };

  const handleToggleFav = () => {
    const willSave = !saved;
    onToggleFavourite(item);
    if (willSave) {
      setFavBurstKey((k) => k + 1);
    }
  };

  const handleShare = async () => {
    const allProducts = groups.flatMap((g) => g.items || []);
    const res = await shareProduct(item, priceInfo.price, settings?.shopName, allProducts, {
      selectedImageUrl: activeImageUrl,
      shopLogoUrl: settings?.logoUrl,
      customerName: canUseCustomerBag ? currentCustomer?.name : undefined
    });
    if (res === 'copied') setShareNote('Product link copied!');
    else if (res === 'whatsapp') setShareNote('Opening WhatsApp…');
    else if (res === 'failed') setShareNote('Could not share right now.');
    else return;
    window.setTimeout(() => setShareNote(null), 2600);
  };

  const orderComboPartDirect = (partIdx: number) => {
    const part = comboPartsList[partIdx];
    if (!part) return;
    const partLabel = part.name?.trim() || `Piece ${partIdx + 1}`;
    onClose();
    onOrder(
      {
        ...item,
        name: `${item.name} — ${partLabel}`,
        price: part.price,
        imageUrl: part.imageUrl,
        images: [part.imageUrl],
        selectedImageUrl: part.imageUrl,
        comboPartId: part.id,
        comboPartName: partLabel
      },
      part.imageUrl
    );
  };

  const handleAddToBagCurrent = (e?: React.MouseEvent<HTMLButtonElement>) => {
    if (item.isOutOfStock) return;
    if (combo && pickMultipleMode && pickedCount === 0) return;

    if (!canUseCustomerBag) {
      if (isActiveOwner || isActiveService) {
        pushCraftToast({
          title: 'Customer account required',
          message: 'Switch to a customer account to use the shopping bag.',
          tone: 'info',
          durationMs: 2600
        });
        return;
      }
      onClose();
      setIsCustomerAuthOpen(true);
      pushCraftToast({
        title: 'Sign in required',
        message: 'Please sign in to add items to your shopping bag.',
        tone: 'info',
        durationMs: 2600
      });
      return;
    }

    const btnRect = e?.currentTarget?.getBoundingClientRect();
    let result: { addedUnits: number; totalCount: number; capped: boolean };
    let toastLabel = item.name;
    let flyImg = activeImageUrl || item.imageUrl;

    if (combo && pickMultipleMode) {
      if (isAllPiecesPicked) {
        result = addToBag({
          productId: item.id,
          name: item.name,
          imageUrl: item.imageUrl,
          unitPrice: priceInfo.price,
          quantity: 1,
          category: item.category
        });
        flyImg = item.imageUrl;
      } else if (isSinglePickedInMulti && singlePickedPart) {
        const pName = singlePickedPart.name?.trim() || `Piece ${singlePickedPartIdx + 1}`;
        toastLabel = `${item.name} — ${pName}`;
        result = addToBag({
          productId: item.id,
          name: toastLabel,
          imageUrl: singlePickedPart.imageUrl,
          unitPrice: singlePickedPriceInfo?.price ?? singlePickedPart.price,
          quantity: 1,
          category: item.category,
          comboPartId: singlePickedPart.id,
          comboPartName: pName
        });
        flyImg = singlePickedPart.imageUrl;
      } else {
        toastLabel = `${pickedCount} pieces from ${item.name}`;
        result = addManyToBag(
          pickedParts.map((part) => {
            const pName = part.name?.trim() || 'Piece';
            return {
              productId: item.id,
              name: `${item.name} — ${pName}`,
              imageUrl: part.imageUrl,
              unitPrice: getPriceInfo({ ...item, id: undefined, price: part.price }).price,
              quantity: 1,
              category: item.category,
              comboPartId: part.id,
              comboPartName: pName
            };
          })
        );
        flyImg = pickedParts[0]?.imageUrl || flyImg;
      }
    } else if (combo && selectedComboPart) {
      const pName = selectedComboPartName;
      toastLabel = `${item.name} — ${pName}`;
      result = addToBag({
        productId: item.id,
        name: toastLabel,
        imageUrl: selectedComboPart.imageUrl,
        unitPrice: activePriceInfo.price,
        quantity: 1,
        category: item.category,
        comboPartId: selectedComboPart.id,
        comboPartName: pName
      });
      flyImg = selectedComboPart.imageUrl;
    } else {
      result = addToBag({
        productId: item.id,
        name: item.name,
        imageUrl: flyImg,
        unitPrice: displayPriceInfo.price,
        quantity: 1,
        selectedSize: combo ? undefined : activeSize,
        category: item.category
      });
    }

    if (result.addedUnits > 0) {
      triggerBagBounce();
      if (btnRect && flyImg) {
        dispatchFlyToBag({
          imageUrl: flyImg,
          fromRect: {
            left: btnRect.left,
            top: btnRect.top,
            width: btnRect.width,
            height: btnRect.height
          }
        });
      }
    }

    pushCraftToast({
      title: result.capped ? 'Bag limit reached' : 'Added to bag',
      message: `${toastLabel} · ${result.totalCount} in bag`,
      tone: result.capped ? 'warning' : 'success',
      durationMs: 2400
    });
  };

  const handlePrimaryOrder = () => {
    if (combo && pickMultipleMode) {
      if (pickedCount === 0) return;
      if (isAllPiecesPicked) {
        onClose();
        onOrder({ ...item, selectedImageUrl: item.imageUrl }, item.imageUrl);
        return;
      }
      if (isSinglePickedInMulti && singlePickedPartIdx >= 0) {
        orderComboPartDirect(singlePickedPartIdx);
        return;
      }
      if (isCustomMultiSelection) {
        onClose();
        onOrder(
          {
            ...item,
            name: `${item.name} (${pickedCount} Selected Pieces)`,
            price: pickedRawTotal,
            imageUrl: pickedParts[0].imageUrl,
            images: pickedParts.map((p) => p.imageUrl),
            selectedImageUrl: pickedParts[0].imageUrl,
            comboSelectedParts: pickedParts
          },
          pickedParts[0].imageUrl
        );
        return;
      }
    }

    if (combo && selectedComboPart && safeSelectedComboPartIdx !== null) {
      orderComboPartDirect(safeSelectedComboPartIdx);
      return;
    }
    if (!combo) {
      onSelectSize(item.id, activeSize);
    }
    onClose();
    onOrder(item, activeImageUrl);
  };

  const maxStarCount = Math.max(1, ...feedback.stars);
  const displayRatingAvg = feedback.count > 0 ? feedback.avg : ratingSummary?.[item.id]?.avg || 0;
  const displayRatingCount = feedback.count > 0 ? feedback.count : ratingSummary?.[item.id]?.count || 0;

  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogA11y({
    isOpen: true,
    containerRef: dialogRef
  });

  const modalContent = (
    <div
      ref={dialogRef}
      data-testid="product-full-view-modal"
      role="dialog"
      aria-modal="true"
      aria-label={`Full product details for ${item.name}`}
      style={originStyle}
      className="np-modal-origin-in fixed inset-0 z-[58] bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col overflow-hidden focus:outline-none"
    >
      {/* Top Full-Screen Navigation Bar */}
      <header className="shrink-0 h-12 sm:h-14 px-2.5 sm:px-5 border-b border-slate-200/90 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md flex items-center justify-between gap-2 z-20">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={onClose}
            data-testid="full-view-back-btn"
            className="h-8 sm:h-9 px-2.5 sm:px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
          >
            <ArrowLeft size={15} />
            <span>Back</span>
          </button>

          <div className="min-w-0 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 truncate">
            <span className="font-semibold text-slate-700 dark:text-slate-300 truncate">{categoryLabel}</span>
            {item.subcategory && (
              <>
                <span aria-hidden="true">/</span>
                <span className="truncate">{item.subcategory}</span>
              </>
            )}
            {isActiveOwner && item.code && (
              <span className="hidden sm:inline font-mono text-[11px] text-slate-400 dark:text-slate-500 ml-1">
                #{item.code}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {canShowFavourite && (
            <button
              type="button"
              onClick={handleToggleFav}
              aria-pressed={saved}
              aria-label={saved ? 'Remove from favourites' : 'Add to favourites'}
              data-testid="full-view-fav-btn"
              className={`relative h-8 sm:h-9 px-2.5 sm:px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-all active:scale-95 ${
                saved
                  ? 'border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {favBurstKey > 0 && <HeartBurst burstKey={favBurstKey} tone="rose" />}
              <Heart
                size={15}
                className={`${saved ? 'fill-red-500 text-red-500' : ''} ${favBurstKey > 0 && saved ? 'np-heart-pop' : ''}`}
              />
              <span className="hidden sm:inline">{saved ? 'Saved' : 'Save'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleShare()}
            aria-label="Share product"
            className="h-8 w-8 sm:h-9 sm:w-auto sm:px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            title="Share product link"
          >
            <Share2 size={15} />
            <span className="hidden sm:inline">Share</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close full view"
            data-testid="full-view-close-btn"
            className="h-8 w-8 sm:h-9 sm:w-9 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center cursor-pointer transition-colors"
          >
            <X size={17} />
          </button>
        </div>
      </header>

      {/* Main Split Content (Mobile: balanced posture with gallery + contiguous purchase controls; Desktop: 2-column split) */}
      <div
        ref={mainScrollRef}
        className={`flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[1.08fr_0.92fr] overflow-y-auto lg:overflow-hidden transition-opacity duration-200 ease-out ${
          transitionPhase === 'gliding'
            ? 'opacity-75'
            : transitionPhase === 'revealing'
            ? 'np-smooth-reveal-in'
            : 'opacity-100'
        }`}
      >
        {/* LEFT COLUMN: Interactive Pinch-Zoomable Full-Resolution Product Gallery */}
        <section
          aria-label="Product photos"
          className="relative bg-[#f4f5f7] dark:bg-slate-900/70 lg:border-r border-b lg:border-b-0 border-slate-200/80 dark:border-slate-800 flex flex-col justify-between shrink-0 lg:h-full lg:overflow-hidden"
        >
          {/* Main Pinch-to-Zoom & Two-Finger Zoom Image Stage (120fps GPU composited) */}
          <div
            ref={stageRef}
            className={`relative w-full h-[42dvh] min-h-[250px] max-h-[360px] sm:h-[48dvh] sm:max-h-[430px] lg:h-auto lg:max-h-none lg:flex-1 flex items-center justify-center overflow-hidden select-none ${
              isZoomed ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'
            }`}
            style={{ touchAction: isZoomed ? 'none' : 'pan-y' }}
          >
            {selectedComboPart ? (
              <div
                ref={contentRef}
                className="relative w-full h-full flex items-center justify-center"
                style={contentStyle}
              >
                <img
                  key={`combo-part-stage-${selectedComboPart.id || safeSelectedComboPartIdx}-${stageRevealTick}`}
                  src={selectedComboPart.imageUrl}
                  alt={selectedComboPartName}
                  loading="eager"
                  decoding="async"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  className="max-w-full max-h-full w-auto h-auto object-contain p-3 sm:p-5 lg:p-8 pointer-events-none select-none np-stage-fade-in"
                />
              </div>
            ) : frames.length > 0 ? (
              <div
                ref={contentRef}
                className="relative w-full h-full flex items-center justify-center"
                style={contentStyle}
              >
                <div
                  key={`full-stage-${item.id}-${stageRevealTick}`}
                  className={`relative w-full h-full flex items-center justify-center ${
                    stageRevealTick > 0 ? 'np-stage-fade-in' : ''
                  }`}
                >
                  {frames.map((frame, i) => {
                    const isActive = i === frameIdx;
                    return (
                      <img
                        key={`${frame.url}-${i}`}
                        src={frame.url}
                        alt={`${item.name} - photo ${i + 1}`}
                        loading={isActive || i === 0 ? 'eager' : 'lazy'}
                        decoding="async"
                        draggable={false}
                        referrerPolicy="no-referrer"
                        className={`absolute inset-0 m-auto max-w-full max-h-full w-auto h-auto object-contain p-3 sm:p-5 lg:p-8 pointer-events-none select-none transition-[opacity,transform] duration-250 ease-out ${
                          isActive ? 'opacity-100 scale-100 z-10' : 'opacity-0 scale-[0.985] z-0'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center gap-2 text-slate-400">
                <Package size={40} />
                <span className="text-xs font-semibold">No photo available</span>
              </div>
            )}

            {/* Top-left Context Indicator (shows active piece or clean photo counter) */}
            {selectedComboPart ? (
              <div className="absolute top-2.5 left-2.5 sm:top-3 sm:left-3 flex items-center gap-2 z-10">
                <button
                  type="button"
                  data-no-pinch="true"
                  onClick={() => handleSelectComboPieceSmoothly(null)}
                  className="px-2.5 py-1 rounded-lg bg-slate-950/75 hover:bg-slate-950 text-white text-[11px] font-bold backdrop-blur-xs flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <ArrowLeft size={12} />
                  <span>Full Set</span>
                </button>
              </div>
            ) : frames.length > 1 ? (
              <div className="absolute top-2.5 left-2.5 sm:top-3 sm:left-3 flex items-center z-10 pointer-events-none">
                <span className="px-2.5 py-1 rounded-lg bg-slate-950/70 text-white text-[11px] font-mono font-bold tabular-nums backdrop-blur-xs">
                  {frameIdx + 1} / {frames.length}
                </span>
              </div>
            ) : null}

            {/* Top-right Zoom Controls */}
            <div
              data-no-pinch="true"
              onClick={(e) => e.stopPropagation()}
              className="absolute top-2.5 right-2.5 sm:top-3 sm:right-3 z-10 flex items-center gap-0.5 sm:gap-1 bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-700/80 rounded-xl p-1 shadow-xs backdrop-blur-xs"
            >
              <button
                type="button"
                onClick={handleZoomOut}
                disabled={!isZoomed}
                aria-label="Zoom out"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer disabled:cursor-default transition-colors"
              >
                <ZoomOut size={15} />
              </button>
              <span
                ref={zoomLabelRef}
                className="text-[11px] font-mono font-bold tabular-nums px-1 text-slate-600 dark:text-slate-300 min-w-[36px] text-center"
              >
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={handleZoomIn}
                disabled={zoom >= MAX_ZOOM - 0.05}
                aria-label="Zoom in"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer disabled:cursor-default transition-colors"
              >
                <ZoomIn size={15} />
              </button>
              {isZoomed && (
                <button
                  type="button"
                  onClick={handleZoomReset}
                  aria-label="Reset zoom"
                  className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors"
                >
                  <RotateCcw size={14} />
                </button>
              )}
            </div>

            {/* Prev / Next Navigation Arrows */}
            {((combo && stageTotalCount > 1) || frames.length > 1) && !isZoomed && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleStepFrame(-1);
                  }}
                  aria-label={combo && selectedComboPart ? 'Previous piece' : 'Previous photo'}
                  className="absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-white/90 dark:bg-slate-900/90 hover:bg-white dark:hover:bg-slate-800 text-slate-900 dark:text-white border border-slate-200/80 dark:border-slate-700/80 shadow-md flex items-center justify-center cursor-pointer transition-transform active:scale-95 z-10"
                >
                  <ChevronLeft size={19} />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleStepFrame(1);
                  }}
                  aria-label={combo && selectedComboPart ? 'Next piece' : 'Next photo'}
                  className="absolute right-2.5 sm:right-3 top-1/2 -translate-y-1/2 w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-white/90 dark:bg-slate-900/90 hover:bg-white dark:hover:bg-slate-800 text-slate-900 dark:text-white border border-slate-200/80 dark:border-slate-700/80 shadow-md flex items-center justify-center cursor-pointer transition-transform active:scale-95 z-10"
                >
                  <ChevronRight size={19} />
                </button>
              </>
            )}

            {/* Out of Stock Ribbon */}
            {item.isOutOfStock && (
              <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 px-3 py-1 rounded-xl bg-rose-600/95 text-white text-[11px] font-extrabold uppercase tracking-wider shadow-lg z-10 pointer-events-none">
                Currently Out of Stock
              </div>
            )}
          </div>

          {/* All Angle Images Strip (only when viewing Full Set angles) */}
          {!selectedComboPart && frames.length > 1 && (
            <div
              data-testid="full-view-all-angles"
              className="shrink-0 px-3 sm:px-5 py-2.5 border-t border-slate-200/80 dark:border-slate-800 bg-white/95 dark:bg-slate-950/80 flex flex-wrap items-center justify-center sm:justify-start gap-2"
            >
              {frames.map((frame, i) => {
                const active = i === frameIdx;
                return (
                  <button
                    key={`${frame.url}-${i}`}
                    type="button"
                    onClick={() => {
                      resetZoom(false);
                      setFrameIdx(i);
                    }}
                    className={`relative w-13 h-13 sm:w-16 sm:h-16 rounded-xl overflow-hidden border-2 shrink-0 bg-slate-100 dark:bg-slate-800 p-1 cursor-pointer transition-all duration-200 active:scale-95 ${
                      active
                        ? 'border-[#1d6eed] ring-2 ring-[#1d6eed]/25 scale-[1.03] shadow-xs'
                        : 'border-slate-200 dark:border-slate-700 opacity-80 hover:opacity-100 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                    aria-label={`View photo ${i + 1}`}
                    aria-pressed={active}
                  >
                    <img
                      src={frame.url}
                      alt={`${item.name} thumbnail ${i + 1}`}
                      loading="eager"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* RIGHT COLUMN: Mobile-Optimized Contiguous Purchase Structure & Full Product Details */}
        <div
          ref={detailsScrollRef}
          className="flex-1 lg:h-full lg:overflow-y-auto px-3.5 sm:px-6 lg:px-8 pt-3.5 pb-24 sm:py-6 lg:pb-10 space-y-4 sm:space-y-5"
        >
          {/* 1. Contiguous Header Posture: Category, Stock, Title, Rating & Price in one cohesive mobile-friendly block */}
          <div className="space-y-2 pb-3.5 sm:pb-4 border-b border-slate-200/80 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2 flex-wrap text-[11px] sm:text-xs">
              <span className="font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {categoryLabel}
                {item.subcategory ? ` · ${item.subcategory}` : ''}
              </span>

              <div className="flex items-center gap-3">
                {item.isOutOfStock ? (
                  <span className="inline-flex items-center gap-1.5 font-bold text-rose-600 dark:text-rose-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                    Out of Stock
                  </span>
                ) : lowStock !== null ? (
                  <span className="inline-flex items-center gap-1 font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                    <AlertTriangle size={12} />
                    Only {lowStock} left in sale
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-bold text-emerald-700 dark:text-emerald-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    In Stock
                  </span>
                )}
              </div>
            </div>

            <h1 className="text-lg sm:text-2xl lg:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white leading-snug break-words">
              {item.name}
            </h1>
            {combo && (
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {pickMultipleMode
                  ? pickedCount === 0
                    ? 'Build Your Own · Tap 2 or more pieces below'
                    : isAllPiecesPicked
                    ? 'All pieces selected · Ordering complete Full Set'
                    : isSinglePickedInMulti
                    ? '1 piece selected · Pick 1 more for a custom bundle'
                    : `${pickedCount} pieces selected · 1 combined order`
                  : selectedComboPart
                  ? `Viewing: ${selectedComboPartName} · Individual piece`
                  : `Complete set · ${comboPartsList.length} ${comboPartsList.length === 1 ? 'piece' : 'pieces'}`}
              </p>
            )}

            {/* Price + Ratings side-by-side on mobile for tight, scannable posture */}
            <div className="pt-1 flex flex-wrap items-end justify-between gap-3">
              <div>
                {displayPriceInfo.onSale ? (
                  <div className="space-y-0.5">
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="text-xl sm:text-3xl font-mono font-black tabular-nums text-red-600 dark:text-red-400">
                        RS: {displayPriceInfo.price.toLocaleString('en-US')}/-
                      </span>
                      <span className="text-sm sm:text-base font-mono line-through tabular-nums text-slate-400 dark:text-slate-500">
                        RS: {displayOriginalPrice.toLocaleString('en-US')}/-
                      </span>
                      <span className="text-[11px] font-mono font-black tabular-nums text-red-600 dark:text-red-400">
                        {displayPriceInfo.percentOff}% OFF
                      </span>
                    </div>
                    {displayPriceInfo.savings > 0 && (
                      <p className="text-[11px] sm:text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        You save Rs. {displayPriceInfo.savings.toLocaleString('en-US')}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    <div className="flex items-baseline gap-2">
                      <span className="text-xl sm:text-3xl font-mono font-black tabular-nums text-[#1d6eed] dark:text-blue-400">
                        RS: {displayPriceInfo.price.toLocaleString('en-US')}/-
                      </span>
                    </div>
                    {((!pickMultipleMode && !selectedComboPart) || isAllPiecesPicked) && comboBundleSavings > 0 && (
                      <p className="text-[11px] sm:text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        Save Rs. {comboBundleSavings.toLocaleString('en-US')} vs buying separately
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center flex-wrap gap-x-3 gap-y-1 text-xs">
                <button
                  type="button"
                  onClick={() => reviewsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                  className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200 hover:text-[#1d6eed] dark:hover:text-blue-400 font-semibold cursor-pointer transition-colors"
                >
                  <Stars value={displayRatingAvg} size={13} />
                  {displayRatingCount > 0 ? (
                    <>
                      <span className="font-extrabold tabular-nums">{displayRatingAvg.toFixed(1)}</span>
                      <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                        ({displayRatingCount})
                      </span>
                    </>
                  ) : (
                    <span className="text-slate-500 dark:text-slate-400">No reviews</span>
                  )}
                </button>

                {isActiveOwner && item.code && (
                  <span className="font-mono text-slate-500 dark:text-slate-400">
                    Code: <strong className="text-slate-700 dark:text-slate-200">{item.code}</strong>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* 2. Available Sizes OR Unified Combo Set & Pieces Selector */}
          {combo ? (
            <div className="space-y-4">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                    <Layers size={14} className="text-emerald-600" />
                    <span>{pickMultipleMode ? 'Pick Your Pieces' : 'Select Full Set or Individual Piece'}</span>
                  </h2>
                  <div className="flex items-center gap-2 shrink-0">
                    {canPickMultiple && (
                      <button
                        type="button"
                        data-testid="full-view-pick-multiple-btn"
                        onClick={togglePickMultipleMode}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                          pickMultipleMode
                            ? 'border-[#009b86] bg-[#009b86] text-white'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-[#009b86] hover:text-[#009b86] dark:hover:text-[#00c4aa]'
                        }`}
                      >
                        {pickMultipleMode ? 'Done Picking' : 'Pick Multiple'}
                      </button>
                    )}
                    {!pickMultipleMode && selectedComboPart && (
                      <button
                        type="button"
                        onClick={() => handleSelectComboPieceSmoothly(null)}
                        className="text-xs font-semibold text-[#1d6eed] dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap"
                      >
                        View Full Set
                      </button>
                    )}
                  </div>
                </div>

                {/* Equal-height tile grid: Full Set first, followed by every piece */}
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2" data-testid="full-view-combo-selector">
                  <button
                    type="button"
                    aria-pressed={!pickMultipleMode && safeSelectedComboPartIdx === null}
                    onClick={() => handleSelectComboPieceSmoothly(null, { clearMulti: true })}
                    className={`relative rounded-xl border bg-white dark:bg-slate-900 overflow-hidden text-left transition-all cursor-pointer flex flex-col ${
                      !pickMultipleMode && safeSelectedComboPartIdx === null
                        ? 'border-[#009b86] ring-2 ring-[#009b86]/25 shadow-xs'
                        : isAllPiecesPicked
                        ? 'border-[#009b86] ring-2 ring-[#009b86]/20'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="relative aspect-square w-full bg-slate-50 dark:bg-slate-800/70 p-1.5 flex items-center justify-center">
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        loading="eager"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain"
                      />
                      {(!pickMultipleMode && safeSelectedComboPartIdx === null) || isAllPiecesPicked ? (
                        <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[#009b86] text-white flex items-center justify-center">
                          <Check size={10} strokeWidth={3} />
                        </span>
                      ) : null}
                    </div>
                    <div className="px-2 py-2 border-t border-slate-100 dark:border-slate-800 flex-1 flex flex-col justify-between min-h-[54px]">
                      <p className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                        Full Set
                      </p>
                      <p className="text-xs font-mono font-bold tabular-nums text-[#009b86] dark:text-[#00c4aa]">
                        Rs. {priceInfo.price.toLocaleString('en-US')}
                      </p>
                    </div>
                  </button>

                  {comboPartsList.map((part, pIdx) => {
                    const pInfo = getPriceInfo({ ...item, id: undefined, price: part.price });
                    const isPicked = pickedPartIds.includes(part.id);
                    const isActive = pickMultipleMode ? isPicked : safeSelectedComboPartIdx === pIdx;
                    const pName = part.name?.trim() || `Piece ${pIdx + 1}`;
                    return (
                      <button
                        key={part.id || pIdx}
                        type="button"
                        aria-pressed={isActive}
                        data-testid={`full-view-combo-part-${pIdx}`}
                        onClick={() => {
                          if (pickMultipleMode) {
                            togglePickedPart(part.id, pIdx);
                            setStageRevealTick((t) => t + 1);
                            scrollFullViewToTop(480);
                          } else {
                            handleSelectComboPieceSmoothly(isActive ? null : pIdx);
                          }
                        }}
                        className={`relative rounded-xl border bg-white dark:bg-slate-900 overflow-hidden text-left transition-all cursor-pointer flex flex-col ${
                          isActive
                            ? 'border-[#009b86] ring-2 ring-[#009b86]/25 shadow-xs'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="relative aspect-square w-full bg-slate-50 dark:bg-slate-800/70 p-1.5 flex items-center justify-center">
                          <img
                            src={part.imageUrl}
                            alt={pName}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-contain"
                          />
                          {pickMultipleMode ? (
                            <span
                              className={`absolute top-1.5 right-1.5 w-4 h-4 rounded-md border flex items-center justify-center shadow-xs transition-colors ${
                                isPicked
                                  ? 'bg-[#009b86] border-[#009b86] text-white'
                                  : 'bg-white/95 dark:bg-slate-800/95 border-slate-300 dark:border-slate-500 text-transparent'
                              }`}
                            >
                              <Check size={10} strokeWidth={3} />
                            </span>
                          ) : isActive ? (
                            <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[#009b86] text-white flex items-center justify-center">
                              <Check size={10} strokeWidth={3} />
                            </span>
                          ) : null}
                        </div>
                        <div className="px-2 py-2 border-t border-slate-100 dark:border-slate-800 flex-1 flex flex-col justify-between min-h-[54px]">
                          <p className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {pName}
                          </p>
                          <div className="flex items-baseline gap-1 min-w-0">
                            <span className="text-xs font-mono font-bold tabular-nums text-slate-900 dark:text-white truncate">
                              Rs. {pInfo.price.toLocaleString('en-US')}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Clean hairline breakdown list for easy scanning & 1-tap individual ordering (or multi-pick toggling) */}
              <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-600 dark:text-slate-300">
                    What&apos;s Included ({comboPartsList.length})
                  </span>
                  <span className="font-mono font-bold tabular-nums text-slate-500 dark:text-slate-400">
                    {pickMultipleMode
                      ? `Selected: ${pickedCount}/${comboPartsList.length}`
                      : `Set Total: Rs. ${priceInfo.price.toLocaleString('en-US')}`}
                  </span>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border-t border-slate-100 dark:border-slate-800/80">
                  {comboPartsList.map((part, pIdx) => {
                    const pInfo = getPriceInfo({ ...item, id: undefined, price: part.price });
                    const pName = part.name?.trim() || `Piece ${pIdx + 1}`;
                    const isPicked = pickedPartIds.includes(part.id);
                    const isActive = pickMultipleMode ? isPicked : safeSelectedComboPartIdx === pIdx;
                    return (
                      <div
                        key={`breakdown-${part.id || pIdx}`}
                        className={`py-2 flex items-center gap-3 transition-colors ${
                          isActive ? 'bg-teal-50/40 dark:bg-teal-950/20 -mx-2 px-2 rounded-lg' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (pickMultipleMode) {
                              togglePickedPart(part.id, pIdx);
                              setStageRevealTick((t) => t + 1);
                              scrollFullViewToTop(480);
                            } else {
                              handleSelectComboPieceSmoothly(pIdx);
                            }
                          }}
                          className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                        >
                          {pickMultipleMode && (
                            <span
                              className={`w-4 h-4 rounded-md border shrink-0 flex items-center justify-center transition-colors ${
                                isPicked
                                  ? 'bg-[#009b86] border-[#009b86] text-white'
                                  : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-transparent'
                              }`}
                            >
                              <Check size={10} strokeWidth={3} />
                            </span>
                          )}
                          <div className="w-11 h-11 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 p-0.5 shrink-0 flex items-center justify-center overflow-hidden">
                            <img
                              src={part.imageUrl}
                              alt={pName}
                              loading="lazy"
                              decoding="async"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-contain"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {pName}
                            </p>
                            <div className="flex items-baseline gap-1.5 mt-0.5">
                              <span className="text-xs font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                                Rs. {pInfo.price.toLocaleString('en-US')}
                              </span>
                              {pInfo.onSale && (
                                <span className="text-[11px] font-mono line-through tabular-nums text-slate-400">
                                  Rs. {Math.round(Number(part.price) || 0).toLocaleString('en-US')}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                        {!item.isOutOfStock && !pickMultipleMode && (
                          <button
                            type="button"
                            onClick={() => orderComboPartDirect(pIdx)}
                            className="shrink-0 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#1d6eed] hover:text-[#1d6eed] dark:hover:border-blue-400 dark:hover:text-blue-400 text-[11px] font-bold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            Order only
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Available Sizes
                  </h2>
                  <span className="text-xs font-bold text-slate-900 dark:text-white">
                    · {activeSize}
                  </span>
                </div>
                {sizeChart && (
                  <button
                    type="button"
                    onClick={() => onOpenSizeChart(item)}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-700 dark:text-indigo-400 hover:underline cursor-pointer"
                  >
                    <Ruler size={13} />
                    <span>Size &amp; Fit Guide</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5 sm:gap-2">
                {availableSizes.map((sz) => {
                  const selected = activeSize === sz;
                  return (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => {
                        onSelectSize(item.id, sz);
                        setSizePopTick((t) => t + 1);
                      }}
                      aria-pressed={selected}
                      className={`relative min-w-[42px] h-9 sm:h-10 px-3 sm:px-3.5 rounded-xl text-xs font-bold border transition-all cursor-pointer inline-flex items-center justify-center gap-1 ${
                        selected
                          ? 'bg-[#1d6eed] border-[#1d6eed] text-white shadow-sm np-size-chip-pop'
                          : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-[#1d6eed] dark:hover:border-blue-400'
                      }`}
                    >
                      {selected && sizePopTick > 0 && (
                        <span
                          key={`fv-sz-ring-${sz}-${sizePopTick}`}
                          aria-hidden="true"
                          className="np-size-ink-ring text-[#1d6eed]"
                        />
                      )}
                      {selected && <Check size={12} strokeWidth={3} />}
                      <span>{sz}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 4. Desktop Primary Actions (Contiguous Purchase Module) */}
          <div className="hidden lg:flex items-center gap-2.5 pt-1">
            {!item.isOutOfStock && (
              <button
                type="button"
                data-testid="full-view-add-to-bag-btn"
                onClick={handleAddToBagCurrent}
                disabled={combo && pickMultipleMode && pickedCount === 0}
                aria-label="Add to shopping bag"
                title="Add to Bag"
                className={`relative overflow-hidden shrink-0 h-12 px-4 rounded-xl border text-sm font-bold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                  combo && pickMultipleMode && pickedCount === 0
                    ? 'border-slate-200 dark:border-slate-800 text-slate-400 cursor-not-allowed'
                    : isBagAddedVisual
                    ? 'border-emerald-600 bg-emerald-600 text-white cursor-pointer'
                    : 'border-[#1d6eed]/40 dark:border-blue-500/40 bg-white dark:bg-slate-900 text-[#1d6eed] dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-slate-800 cursor-pointer active:scale-[0.98]'
                } ${isBagBouncing ? 'np-add-bag-liquid-bounce' : ''}`}
              >
                {isBagAddedVisual && bagBounceTick > 0 && (
                  <span key={bagBounceTick} aria-hidden="true" className="np-add-bag-liquid-sheen" />
                )}
                {isBagAddedVisual ? (
                  <Check
                    key={bagBounceTick}
                    size={17}
                    aria-hidden="true"
                    className="relative z-10 shrink-0 np-add-bag-icon-liquid"
                  />
                ) : (
                  <ShoppingBag size={17} aria-hidden="true" className="relative z-10 shrink-0" />
                )}
                <span className="relative z-10 inline-grid place-items-center">
                  <span className={`col-start-1 row-start-1 ${isBagAddedVisual ? 'invisible' : ''}`}>Add to Bag</span>
                  <span className={`col-start-1 row-start-1 ${isBagAddedVisual ? '' : 'invisible'}`}>Added</span>
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={handlePrimaryOrder}
              disabled={combo && pickMultipleMode && pickedCount === 0}
              style={
                item.isOutOfStock || (combo && pickMultipleMode && pickedCount === 0)
                  ? undefined
                  : { backgroundColor: settings.cardOrderButtonColor || '#1d6eed' }
              }
              className={`flex-1 min-w-0 h-12 px-5 rounded-xl text-sm font-extrabold flex items-center justify-center gap-2 shadow-sm transition-all whitespace-nowrap ${
                item.isOutOfStock
                  ? 'bg-slate-200 dark:bg-slate-800 text-rose-600 dark:text-rose-400 hover:bg-slate-300 dark:hover:bg-slate-700 cursor-pointer active:scale-[0.98]'
                  : combo && pickMultipleMode && pickedCount === 0
                  ? 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                  : 'text-white hover:opacity-95 cursor-pointer active:scale-[0.98]'
              }`}
            >
              <ShoppingCart size={17} className="shrink-0" />
              <span className="truncate">
                {item.isOutOfStock
                  ? 'Out of Stock — Inquire'
                  : combo
                  ? pickMultipleMode
                    ? pickedCount === 0
                      ? 'Select Pieces'
                      : isAllPiecesPicked
                      ? 'Order Full Set'
                      : isSinglePickedInMulti
                      ? 'Order Piece'
                      : `Order ${pickedCount} Pieces`
                    : selectedComboPart
                    ? 'Order Piece'
                    : 'Order Full Set'
                  : settings.cardOrderButtonText || 'Order Now'}
              </span>
            </button>

            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => void onWhatsApp(e, waOpts)}
              className="h-12 px-4 sm:px-5 rounded-xl bg-[#25D366] hover:bg-[#1ebe5a] active:scale-[0.98] text-white text-sm font-extrabold flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer shrink-0"
            >
              <MessageCircle size={17} />
              <span>WhatsApp</span>
            </a>

            <button
              type="button"
              onClick={() => void handleSendPhotoViaWhatsApp()}
              disabled={sendingPhoto}
              data-testid="pfv-send-photo-btn"
              title="Send or save the selected product photo (no screenshot needed)"
              aria-label="Send selected product photo"
              className="h-12 px-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer shrink-0 disabled:opacity-60"
            >
              <Share2 size={15} />
              <span className="hidden sm:inline">{sendingPhoto ? 'Sending...' : 'Send Photo'}</span>
            </button>
          </div>

          {/* 5. Full Product Description */}
          <section className="space-y-2 pt-2 border-t border-slate-200/80 dark:border-slate-800">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Product Description
            </h2>
            {item.description && item.description.trim() ? (
              <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-line">
                {item.description.trim()}
              </p>
            ) : (
              <p className="text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                Quality-checked {item.subcategory ? item.subcategory.toLowerCase() : 'product'} from{' '}
                {settings.shopName || 'our store'}. Tap WhatsApp anytime if you&apos;d like fabric, fit, or styling details before ordering.
              </p>
            )}
          </section>

          {/* 6. Product Details & Delivery Information */}
          <section className="space-y-3 pt-2 border-t border-slate-200/80 dark:border-slate-800">
            <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Product Details &amp; Delivery
            </h2>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
              <div className="py-1.5 border-b border-slate-100 dark:border-slate-800/80">
                <dt className="text-slate-400 dark:text-slate-500 font-medium">Category</dt>
                <dd className="font-bold text-slate-800 dark:text-slate-200 mt-0.5">{categoryLabel}</dd>
              </div>
              {item.subcategory && (
                <div className="py-1.5 border-b border-slate-100 dark:border-slate-800/80">
                  <dt className="text-slate-400 dark:text-slate-500 font-medium">Type</dt>
                  <dd className="font-bold text-slate-800 dark:text-slate-200 mt-0.5">{item.subcategory}</dd>
                </div>
              )}
              {isActiveOwner && item.code && (
                <div className="py-1.5 border-b border-slate-100 dark:border-slate-800/80">
                  <dt className="text-slate-400 dark:text-slate-500 font-medium">Product Code</dt>
                  <dd className="font-mono font-bold text-slate-800 dark:text-slate-200 mt-0.5">{item.code}</dd>
                </div>
              )}
              <div className="py-1.5 border-b border-slate-100 dark:border-slate-800/80">
                <dt className="text-slate-400 dark:text-slate-500 font-medium">Availability</dt>
                <dd className="font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                  {item.isOutOfStock ? 'Out of Stock' : 'Ready to Dispatch'}
                </dd>
              </div>
            </dl>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-xs text-slate-600 dark:text-slate-300">
              <div className="flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-800">
                <Truck size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Nationwide delivery with Cash on Delivery available</span>
              </div>
              <div className="flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-800">
                <ShieldCheck size={16} className="text-blue-600 dark:text-blue-400 shrink-0" />
                <span>Direct store support via WhatsApp &amp; Customer Hub</span>
              </div>
            </div>
          </section>

          {/* 7. Ratings & Customer Reviews */}
          <section
            ref={reviewsSectionRef}
            className="space-y-3.5 pt-2 border-t border-slate-200/80 dark:border-slate-800"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Ratings &amp; Reviews
              </h2>
              <button
                type="button"
                onClick={() => onOpenReviews(item)}
                className="text-xs font-bold text-[#1d6eed] dark:text-blue-400 hover:underline cursor-pointer"
              >
                {canUseCustomerBag && (feedback.canReview || myRating) ? 'Write / Edit Review' : 'See All Reviews'}
              </button>
            </div>

            {feedback.loading && displayRatingCount === 0 ? (
              <ReviewsSkeleton compact />
            ) : (
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-4 space-y-4">
                <div className="flex items-center gap-4">
                  <div className="text-center shrink-0 min-w-[76px]">
                    <p className="text-3xl font-black tabular-nums leading-none text-slate-900 dark:text-white">
                      {displayRatingCount > 0 ? displayRatingAvg.toFixed(1) : '–'}
                    </p>
                    <Stars value={displayRatingAvg} size={13} className="mt-1.5 justify-center" />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                      {displayRatingCount} {displayRatingCount === 1 ? 'review' : 'reviews'}
                    </p>
                  </div>

                  <div className="flex-1 space-y-1">
                    {[5, 4, 3, 2, 1].map((n) => {
                      const countForStar = feedback.stars[n - 1] || 0;
                      const pct = displayRatingCount > 0 ? (countForStar / maxStarCount) * 100 : 0;
                      return (
                        <div key={n} className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                          <span className="w-2.5 font-bold tabular-nums">{n}</span>
                          <Star size={10} className="text-amber-400 fill-amber-400 shrink-0" />
                          <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-amber-400 transition-all duration-300"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="w-5 text-right tabular-nums">{countForStar}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Top Reviews Preview */}
                {feedback.reviews.length > 0 ? (
                  <div className="space-y-2.5 pt-2 border-t border-slate-200/80 dark:border-slate-800">
                    {feedback.reviews.slice(0, 3).map((rev) => (
                      <div key={rev.id} className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`w-6 h-6 rounded-full ${avatarOf(rev.name)} text-white text-[11px] font-bold flex items-center justify-center shrink-0`}
                            >
                              {initialOf(rev.name)}
                            </span>
                            <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                              {rev.name}
                            </span>
                            {rev.verified && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                                <BadgeCheck size={12} />
                                Verified
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                            {formatDateShort(rev.createdAt)}
                          </span>
                        </div>
                        <Stars value={rev.rating} size={11} />
                        {rev.comment && (
                          <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                            {rev.comment}
                          </p>
                        )}
                      </div>
                    ))}
                    {feedback.reviews.length > 3 && (
                      <button
                        type="button"
                        onClick={() => onOpenReviews(item)}
                        className="text-xs font-bold text-[#1d6eed] dark:text-blue-400 hover:underline cursor-pointer pt-1"
                      >
                        View all {feedback.reviews.length} reviews
                      </button>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200/80 dark:border-slate-800">
                    No customer reviews yet. Verified buyers can share feedback once delivered.
                  </p>
                )}
              </div>
            )}
          </section>

          {/* 8. Related Variants in the Same Group */}
          {relatedVariants.length > 0 && (
            <section className="space-y-3 pt-2 border-t border-slate-200/80 dark:border-slate-800">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Related Variants ({relatedVariants.length})
              </h2>
              <div className="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {relatedVariants.map((variant) => {
                  const vPrice = getPriceInfo(variant);
                  const vImg =
                    (variant.imageUrl && variant.imageUrl.trim()) ||
                    (Array.isArray(variant.images) && variant.images[0]) ||
                    '';
                  return (
                    <button
                      key={variant.id}
                      type="button"
                      onClick={() => handleSelectRelatedProduct(variant)}
                      className="w-28 sm:w-32 shrink-0 text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-[#1d6eed] dark:hover:border-blue-400 p-1.5 transition-colors cursor-pointer group"
                    >
                      <div className="aspect-square rounded-lg bg-slate-100 dark:bg-slate-800 overflow-hidden mb-1.5 flex items-center justify-center">
                        {vImg ? (
                          <LazyProductImage
                            src={vImg}
                            alt={variant.name}
                            eager
                            wrapperClassName="w-full h-full flex items-center justify-center"
                            className="w-full h-full object-contain group-hover:scale-105 transition-transform"
                          />
                        ) : null}
                      </div>
                      <p className="text-[11px] font-bold text-slate-900 dark:text-white line-clamp-1">
                        {variant.name}
                      </p>
                      <p className={`text-[11px] font-mono font-extrabold tabular-nums mt-0.5 ${
                        vPrice.onSale ? 'text-red-600 dark:text-red-400' : 'text-[#1d6eed] dark:text-blue-400'
                      }`}>
                        RS: {vPrice.price}/-
                      </p>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* 9. More Related Products in This Category */}
          {relatedCategoryItems.length > 0 && (
            <section className="space-y-3 pt-2 border-t border-slate-200/80 dark:border-slate-800">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                More in {categoryLabel}
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {relatedCategoryItems.slice(0, 6).map((rel) => {
                  const rPrice = getPriceInfo(rel);
                  const rImg =
                    (rel.imageUrl && rel.imageUrl.trim()) ||
                    (Array.isArray(rel.images) && rel.images[0]) ||
                    '';
                  return (
                    <button
                      key={rel.id}
                      type="button"
                      onClick={() => handleSelectRelatedProduct(rel)}
                      className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-[#1d6eed] dark:hover:border-blue-400 p-2 transition-colors cursor-pointer group"
                    >
                      <div className="aspect-square rounded-lg bg-slate-100 dark:bg-slate-800 overflow-hidden mb-1.5 flex items-center justify-center">
                        {rImg ? (
                          <LazyProductImage
                            src={rImg}
                            alt={rel.name}
                            eager
                            wrapperClassName="w-full h-full flex items-center justify-center"
                            className="w-full h-full object-contain group-hover:scale-105 transition-transform"
                          />
                        ) : null}
                      </div>
                      <p className="text-xs font-bold text-slate-900 dark:text-white line-clamp-1">
                        {rel.name}
                      </p>
                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                        <span className={`text-xs font-mono font-extrabold tabular-nums ${
                          rPrice.onSale ? 'text-red-600 dark:text-red-400' : 'text-[#1d6eed] dark:text-blue-400'
                        }`}>
                          RS: {rPrice.price}/-
                        </span>
                        {rPrice.onSale && (
                          <span className="text-[10px] font-mono line-through text-slate-400 tabular-nums">
                            {rel.price}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Mobile Sticky Bottom Purchase Bar */}
      <div className="lg:hidden fixed inset-x-0 bottom-0 z-30 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 px-3 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] flex items-center gap-2 shadow-[0_-6px_20px_rgba(0,0,0,0.08)]">
        {canShowFavourite && (
          <button
            type="button"
            onClick={handleToggleFav}
            aria-pressed={saved}
            aria-label={saved ? 'Remove from favourites' : 'Add to favourites'}
            className={`relative w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 cursor-pointer transition-all active:scale-95 ${
              saved
                ? 'border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-500'
                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Heart size={18} className={saved ? 'fill-rose-500 text-rose-500' : ''} />
          </button>
        )}

        {!item.isOutOfStock && (
          <button
            type="button"
            data-testid="full-view-mobile-add-to-bag-btn"
            onClick={handleAddToBagCurrent}
            disabled={combo && pickMultipleMode && pickedCount === 0}
            aria-label="Add to shopping bag"
            title="Add to Bag"
            className={`relative overflow-hidden w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
              combo && pickMultipleMode && pickedCount === 0
                ? 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 text-slate-400 cursor-not-allowed'
                : isBagAddedVisual
                ? 'border-emerald-600 bg-emerald-600 text-white cursor-pointer'
                : 'border-[#1d6eed]/40 dark:border-blue-500/40 bg-blue-50/70 dark:bg-slate-900 text-[#1d6eed] dark:text-blue-400 cursor-pointer active:scale-95'
            } ${isBagBouncing ? 'np-add-bag-liquid-bounce' : ''}`}
          >
            {isBagAddedVisual && bagBounceTick > 0 && (
              <span key={bagBounceTick} aria-hidden="true" className="np-add-bag-liquid-sheen" />
            )}
            {isBagAddedVisual ? (
              <Check key={bagBounceTick} size={18} aria-hidden="true" className="relative z-10 np-add-bag-icon-liquid" />
            ) : (
              <ShoppingBag size={18} aria-hidden="true" className="relative z-10" />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={handlePrimaryOrder}
          disabled={combo && pickMultipleMode && pickedCount === 0}
          style={
            item.isOutOfStock || (combo && pickMultipleMode && pickedCount === 0)
              ? undefined
              : { backgroundColor: settings.cardOrderButtonColor || '#1d6eed' }
          }
          className={`flex-1 min-w-0 h-11 px-3 sm:px-4 rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 shadow-sm transition-all whitespace-nowrap ${
            item.isOutOfStock
              ? 'bg-slate-200 dark:bg-slate-800 text-rose-600 dark:text-rose-400 cursor-pointer active:scale-[0.98]'
              : combo && pickMultipleMode && pickedCount === 0
              ? 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed'
              : 'text-white cursor-pointer active:scale-[0.98]'
          }`}
        >
          <ShoppingCart size={16} className="shrink-0" />
          <span className="truncate">
            {item.isOutOfStock
              ? 'Out of Stock'
              : combo
              ? pickMultipleMode
                ? pickedCount === 0
                  ? 'Select Pieces'
                  : isAllPiecesPicked
                  ? 'Order Full Set'
                  : isSinglePickedInMulti
                  ? 'Order Piece'
                  : `Order ${pickedCount} Pieces`
                : selectedComboPart
                ? 'Order Piece'
                : 'Order Full Set'
              : settings.cardOrderButtonText || 'Order Now'}
          </span>
        </button>

        <a
          href={waHref}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => void onWhatsApp(e, waOpts)}
          className="h-11 px-3 sm:px-3.5 rounded-xl bg-[#25D366] hover:bg-[#1ebe5a] active:scale-[0.98] text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer shrink-0 whitespace-nowrap"
        >
          <MessageCircle size={16} className="shrink-0" />
          <span>WhatsApp</span>
        </a>
      </div>

      {/* Share confirmation toast */}
      {shareNote && (
        <div
          role="status"
          className="fixed left-1/2 -translate-x-1/2 bottom-20 lg:bottom-8 z-[65] px-4 py-2 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold shadow-xl"
        >
          {shareNote}
        </div>
      )}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
