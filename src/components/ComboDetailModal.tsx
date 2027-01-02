import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Heart,
  ShoppingBag,
  ShoppingCart,
  Copy,
  Check,
  MessageCircle,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Maximize2,
  ChevronLeft,
  ChevronRight,
  Plus,
  Camera,
  Trash2,
  Loader2,
  Edit3,
  Layers,
  Share2
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useFavourites } from '../hooks/useFavourites';
import { useLongPress } from '../hooks/useLongPress';
import { productWhatsAppLink, openProductWhatsApp, prewarmProductImage, type ProductWhatsAppOptions } from '../utils/whatsapp';
import { WhatsAppPhotoToast, sendOrSaveProductPhoto, type WhatsAppPhotoToastState } from './WhatsAppPhotoToast';
import { shareProduct } from '../utils/shareProduct';
import { CompressingReader } from '../utils/image';
import { comboTotal, MAX_COMBO_PARTS } from '../utils/combo';
import { anglesOf, backOf } from '../utils/sides';
import { HeartBurst } from './HeartBurst';
import { usePinchZoom } from '../hooks/usePinchZoom';
import { useLiquidBagBounce } from '../hooks/useLiquidBagBounce';
import { prefersReducedMotionNow, pushCraftToast } from '../utils/craftMotion';
import { savePendingGuestOrder } from '../utils/viewState';
import { addManyToBag, addToBag } from '../utils/shoppingBag';
import { dispatchFlyToBag } from '../utils/flyToBag';
import {
  smoothScrollTo,
  smoothCenterHorizontalChild,
  type SmoothScrollHandle
} from '../utils/smoothScroll';
import type { ComboPart, ProductItem } from '../types/store';

interface Props {
  product: ProductItem;
  onClose: () => void;
  initialPartIndex?: number;
}

interface PendingPartDraft {
  id: string;
  imageUrl: string;
  priceText: string;
  partName: string;
}

const MAX_ZOOM = 4.5;

const readImageFile = (file: File): Promise<string> =>
  new Promise((resolve) => {
    const reader = new CompressingReader();
    reader.onloadend = () => resolve((reader.result as string) || '');
    reader.readAsDataURL(file);
  });

/**
 * Combo Detail Modal:
 * - Consolidated zero-scroll layout: live preview + organized Full Set & individual parts + price + Order bar all stay in view together.
 * - Desktop (md+): two-column contiguous PDP split (Preview left, Full Set + Parts grid + Order CTA right).
 * - Mobile (< md): compact top preview + dedicated Full Set anchor + horizontal piece strip + pinned Order bar in one screen.
 */
export const ComboDetailModal: React.FC<Props> = ({ product, onClose, initialPartIndex }) => {
  const {
    groups,
    getPriceInfo,
    currentScreen,
    activePortal,
    isOwnerLoggedIn,
    isServiceLoggedIn,
    setOrderTargetItem,
    setIsCustomerAuthOpen,
    setEditingItem,
    updateItem,
    replaceProductImage,
    replaceProductBack,
    settings,
    currentCustomer,
    isCustomerAuthenticated
  } = useStore();
  const { isFavourite, toggleFavourite } = useFavourites();

  const [copied, setCopied] = useState(false);
  const [heartBurstKey, setHeartBurstKey] = useState(0);
  const [selectedPartIndex, setSelectedPartIndex] = useState<number | null>(
    typeof initialPartIndex === 'number' && initialPartIndex >= 0 ? initialPartIndex : null
  );
  const [mainAngleIdx, setMainAngleIdx] = useState(0);
  const [busyOwnerAction, setBusyOwnerAction] = useState(false);
  const [pendingParts, setPendingParts] = useState<PendingPartDraft[]>([]);
  const [waPhotoToast, setWaPhotoToast] = useState<WhatsAppPhotoToastState | null>(null);
  const [sendingPhoto, setSendingPhoto] = useState(false);
  const dismissWaToast = useCallback(() => setWaPhotoToast(null), []);
  const [showManagePieces, setShowManagePieces] = useState(false);
  const [pickMultipleMode, setPickMultipleMode] = useState(false);
  const [pickedPartIds, setPickedPartIds] = useState<string[]>([]);
  const [stagePhase, setStagePhase] = useState<'idle' | 'gliding' | 'revealing'>('idle');
  const [stageFadeTick, setStageFadeTick] = useState<number>(0);
  const {
    bounceTick: bagBounceTick,
    isBouncing: isBagBouncing,
    isAddedVisual: isBagAddedVisual,
    trigger: triggerBagBounce,
    reset: resetBagBounce
  } = useLiquidBagBounce(780);

  // Resolve live product from StoreContext so Owner Hub edits reflect immediately
  const liveProduct = useMemo(() => {
    for (const grp of groups) {
      const found = (grp.items || []).find((it) => it && it.id === product.id);
      if (found) return found;
    }
    return product;
  }, [groups, product]);

  useEffect(() => {
    setSelectedPartIndex(
      typeof initialPartIndex === 'number' && initialPartIndex >= 0 ? initialPartIndex : null
    );
    setMainAngleIdx(0);
    setPendingParts([]);
    setPickMultipleMode(false);
    setPickedPartIds([]);
    resetBagBounce();
  }, [product.id, initialPartIndex, resetBagBounce]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (heartBurstKey <= 0) return;
    const t = window.setTimeout(() => setHeartBurstKey(0), 650);
    return () => window.clearTimeout(t);
  }, [heartBurstKey]);

  const isOwner = currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn;
  const isService = currentScreen === 'store' && activePortal === 'service' && isServiceLoggedIn;
  const isCustomer = !isOwner;
  const canUseCustomerActions =
    isCustomerAuthenticated &&
    Boolean(currentCustomer?.customerNumber) &&
    currentScreen === 'store' &&
    activePortal === 'customer' &&
    !isOwner &&
    !isService;
  const parts = liveProduct.comboParts || [];
  const mainAngles = anglesOf(liveProduct, 0);
  const mainBackUrl = backOf(liveProduct, 0);
  const safeMainAngleIdx = mainAngles.length > 0 ? mainAngleIdx % mainAngles.length : 0;

  const safeSelectedIdx =
    selectedPartIndex !== null && selectedPartIndex >= 0 && selectedPartIndex < parts.length
      ? selectedPartIndex
      : null;
  const selectedPart = safeSelectedIdx !== null ? parts[safeSelectedIdx] : null;

  const comboInfo = getPriceInfo(liveProduct);
  const activePriceInfo = selectedPart
    ? getPriceInfo({ ...liveProduct, id: undefined, price: selectedPart.price })
    : comboInfo;
  const activeOriginalPrice = selectedPart ? selectedPart.price : liveProduct.price;
  const partsSum = comboTotal(parts);
  const comboBundleSavings = partsSum > Number(liveProduct.price || 0) ? Math.round(partsSum - Number(liveProduct.price || 0)) : 0;

  // Multi-piece ("Pick Multiple" / Build Your Own) state derived values
  const canPickMultiple = isCustomer && parts.length >= 2 && !liveProduct.isOutOfStock;
  const pickedParts = useMemo(
    () => parts.filter((p) => pickedPartIds.includes(p.id)),
    [parts, pickedPartIds]
  );
  const pickedCount = pickedParts.length;
  const isAllPiecesPicked = canPickMultiple && pickMultipleMode && parts.length >= 2 && pickedCount === parts.length;
  const isSinglePickedInMulti = pickMultipleMode && pickedCount === 1;
  const isCustomMultiSelection = pickMultipleMode && pickedCount >= 2 && !isAllPiecesPicked;
  const pickedRawTotal = useMemo(
    () => pickedParts.reduce((s, p) => s + (Math.max(0, Math.floor(Number(p.price) || 0))), 0),
    [pickedParts]
  );
  const pickedDiscountedTotal = useMemo(
    () =>
      pickedParts.reduce(
        (s, p) => s + getPriceInfo({ ...liveProduct, id: undefined, price: p.price }).price,
        0
      ),
    [pickedParts, getPriceInfo, liveProduct]
  );
  const pickedPercentOff =
    pickedRawTotal > pickedDiscountedTotal && pickedRawTotal > 0
      ? Math.round(((pickedRawTotal - pickedDiscountedTotal) / pickedRawTotal) * 100)
      : 0;
  const singlePickedPart = isSinglePickedInMulti ? pickedParts[0] : null;
  const singlePickedPartIdx = singlePickedPart
    ? parts.findIndex((p) => p.id === singlePickedPart.id)
    : -1;
  const singlePickedPriceInfo = singlePickedPart
    ? getPriceInfo({ ...liveProduct, id: undefined, price: singlePickedPart.price })
    : null;

  const displayPriceInfo = pickMultipleMode
    ? isAllPiecesPicked
      ? comboInfo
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
      ? liveProduct.price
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
      setPickedPartIds(selectedPart ? [selectedPart.id] : []);
    }
  };

  const togglePickedPart = (partId: string, idx: number) => {
    setSelectedPartIndex(idx);
    setPickedPartIds((prev) =>
      prev.includes(partId) ? prev.filter((id) => id !== partId) : [...prev, partId]
    );
  };

  const activeImageUrl = selectedPart
    ? selectedPart.imageUrl
    : (mainAngles[safeMainAngleIdx]?.url || liveProduct.imageUrl);
  const partName = selectedPart?.name?.trim() || '';

  const waDisplayName = isAllPiecesPicked
    ? liveProduct.name
    : isCustomMultiSelection
    ? `${liveProduct.name} (${pickedCount} Selected Pieces)`
    : isSinglePickedInMulti && singlePickedPart
    ? `${liveProduct.name} (${singlePickedPart.name?.trim() || `Piece ${singlePickedPartIdx + 1}`})`
    : partName
    ? `${liveProduct.name} (${partName})`
    : liveProduct.name;
  const waDisplayPrice = pickMultipleMode && pickedCount > 0 ? displayPriceInfo.price : activePriceInfo.price;

  useEffect(() => {
    if (activeImageUrl || liveProduct) prewarmProductImage(activeImageUrl, liveProduct);
  }, [activeImageUrl, liveProduct]);

  const handleSendComboPhoto = async (waOpts: ProductWhatsAppOptions) => {
    if (sendingPhoto) return;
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

  const saved = isFavourite(liveProduct.id);
  const inStock = !liveProduct.isOutOfStock;
  const canCycleMainAngles = selectedPart === null && mainAngles.length > 1;
  const canStepStage = canCycleMainAngles || parts.length > 0;
  const canOpenFullView = isCustomer;

  const cancelLongPressRef = useRef<() => void>(() => {});
  const zoomToPointRef = useRef<(s: number, cx: number, cy: number, animate?: boolean) => void>(() => {});
  const workspaceScrollRef = useRef<HTMLDivElement | null>(null);
  const selectorStripRef = useRef<HTMLDivElement | null>(null);
  const activeScrollRef = useRef<SmoothScrollHandle | null>(null);
  const activeStripScrollRef = useRef<SmoothScrollHandle | null>(null);
  const stageTokenRef = useRef<number>(0);
  const stageRevealTimerRef = useRef<number | null>(null);

  const cancelComboTransition = useCallback(() => {
    if (activeScrollRef.current) {
      activeScrollRef.current.cancel();
      activeScrollRef.current = null;
    }
    if (activeStripScrollRef.current) {
      activeStripScrollRef.current.cancel();
      activeStripScrollRef.current = null;
    }
    if (stageRevealTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(stageRevealTimerRef.current);
      stageRevealTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => cancelComboTransition();
  }, [cancelComboTransition]);

  const triggerStageReveal = useCallback(() => {
    setStageFadeTick((t) => t + 1);
    if (typeof window === 'undefined' || prefersReducedMotionNow()) {
      setStagePhase('idle');
      return;
    }
    if (stageRevealTimerRef.current !== null) {
      window.clearTimeout(stageRevealTimerRef.current);
      stageRevealTimerRef.current = null;
    }
    setStagePhase('revealing');
    stageRevealTimerRef.current = window.setTimeout(() => {
      stageRevealTimerRef.current = null;
      setStagePhase('idle');
    }, 260);
  }, []);

  const scrollPreviewIntoView = useCallback((maxDurationMs = 500): SmoothScrollHandle => {
    if (activeScrollRef.current) {
      activeScrollRef.current.cancel();
      activeScrollRef.current = null;
    }
    const el = workspaceScrollRef.current;
    const handle = smoothScrollTo(el, {
      top: 0,
      maxDurationMs,
      minDurationMs: 240,
      thresholdPx: 12
    });
    activeScrollRef.current = handle;
    handle.finished.finally(() => {
      if (activeScrollRef.current === handle) {
        activeScrollRef.current = null;
      }
    });
    return handle;
  }, []);

  const scrollTileIntoView = useCallback((partIdx: number | null) => {
    const strip = selectorStripRef.current;
    if (!strip) return;
    const target = strip.querySelector<HTMLElement>(
      partIdx === null ? '[data-testid="combo-full-card"]' : `[data-testid="combo-part-card-${partIdx}"]`
    );
    if (!target) return;
    if (activeStripScrollRef.current) {
      activeStripScrollRef.current.cancel();
      activeStripScrollRef.current = null;
    }
    const handle = smoothCenterHorizontalChild(strip, target, {
      maxDurationMs: 360,
      minDurationMs: 180
    });
    activeStripScrollRef.current = handle;
    handle.finished.finally(() => {
      if (activeStripScrollRef.current === handle) {
        activeStripScrollRef.current = null;
      }
    });
  }, []);

  const selectComboStageSmoothly = useCallback(
    (nextPartIdx: number | null, opts?: { clearMulti?: boolean }) => {
      const token = ++stageTokenRef.current;
      cancelComboTransition();
      scrollTileIntoView(nextPartIdx);

      const applySelection = () => {
        if (opts?.clearMulti) {
          setPickMultipleMode(false);
          setPickedPartIds([]);
        }
        setSelectedPartIndex(nextPartIdx);
        if (nextPartIdx === null) {
          setMainAngleIdx(0);
        }
        triggerStageReveal();
      };

      const curTop = workspaceScrollRef.current?.scrollTop || 0;
      if (prefersReducedMotionNow() || curTop <= 16 || typeof window === 'undefined') {
        scrollPreviewIntoView(460);
        applySelection();
        return;
      }

      setStagePhase('gliding');
      const handle = scrollPreviewIntoView(500);
      handle.finished.then(() => {
        if (stageTokenRef.current !== token) return;
        applySelection();
      });
    },
    [cancelComboTransition, scrollPreviewIntoView, scrollTileIntoView, triggerStageReveal]
  );

  const handleStepSetOrPiece = useCallback(
    (dir: -1 | 1) => {
      if (parts.length === 0) return;
      const total = 1 + parts.length;
      const curPos = safeSelectedIdx === null ? 0 : safeSelectedIdx + 1;
      const nextPos = (curPos + dir + total) % total;
      if (nextPos === 0) {
        setSelectedPartIndex(null);
        setMainAngleIdx(0);
        scrollTileIntoView(null);
        triggerStageReveal();
      } else {
        setSelectedPartIndex(nextPos - 1);
        scrollTileIntoView(nextPos - 1);
        triggerStageReveal();
      }
    },
    [parts.length, safeSelectedIdx, scrollTileIntoView, triggerStageReveal]
  );

  const handlePrevAngle = useCallback(
    (e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      if (canCycleMainAngles) {
        setMainAngleIdx((prev) => (prev - 1 + mainAngles.length) % mainAngles.length);
        return;
      }
      handleStepSetOrPiece(-1);
    },
    [canCycleMainAngles, mainAngles.length, handleStepSetOrPiece]
  );

  const handleNextAngle = useCallback(
    (e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      if (canCycleMainAngles) {
        setMainAngleIdx((prev) => (prev + 1) % mainAngles.length);
        return;
      }
      handleStepSetOrPiece(1);
    },
    [canCycleMainAngles, mainAngles.length, handleStepSetOrPiece]
  );

  const handleStageSingleTap = useCallback(
    (clientX: number, clientY: number) => {
      if (canCycleMainAngles) {
        setMainAngleIdx((prev) => (prev + 1) % mainAngles.length);
        return;
      }
      zoomToPointRef.current(2.5, clientX, clientY, true);
    },
    [canCycleMainAngles, mainAngles.length]
  );

  const {
    stageRef,
    contentRef,
    zoomLabelRef,
    zoom: scale,
    isZoomed,
    isDragging,
    contentStyle,
    zoomIn: handleZoomIn,
    zoomOut: handleZoomOut,
    resetZoom: resetPinchZoom,
    zoomToPoint
  } = usePinchZoom<HTMLDivElement, HTMLImageElement>({
    maxScale: MAX_ZOOM,
    doubleTapScale: 2.5,
    pinchGain: 1.18,
    enableHorizontalSwipe: canStepStage,
    preferSingleTapAt1x: true,
    onSingleTap: handleStageSingleTap,
    onSwipe: (dir) => {
      if (dir === 1) handleNextAngle();
      else handlePrevAngle();
    },
    onGestureStart: () => {
      cancelLongPressRef.current();
    },
    resetKey: `${liveProduct.id}:${selectedPart?.id || 'full'}:${safeMainAngleIdx}:${activeImageUrl}`
  });
  zoomToPointRef.current = zoomToPoint;

  const resetZoom = useCallback(() => {
    resetPinchZoom(true);
  }, [resetPinchZoom]);

  const handleOpenFullView = useCallback(() => {
    if (!canOpenFullView) return;
    const targetIdx = selectedPart === null ? safeMainAngleIdx : 0;
    resetPinchZoom(false);
    onClose();
    window.dispatchEvent(
      new CustomEvent('np-open-full-view', {
        detail: {
          productId: liveProduct.id,
          initialImageIndex: targetIdx,
          initialComboPartIndex: safeSelectedIdx ?? undefined,
          skipDelay: true
        }
      })
    );
  }, [canOpenFullView, selectedPart, safeMainAngleIdx, safeSelectedIdx, resetPinchZoom, onClose, liveProduct.id]);

  const {
    holdingKey: viewerHoldingKey,
    getHandlers: getViewerLongPressHandlers,
    cancel: cancelViewerLongPress
  } = useLongPress<'combo-viewer'>(
    () => {
      handleOpenFullView();
    },
    {
      delayMs: 420,
      moveTolerancePx: 10,
      ignoreInteractiveChildren: true,
      enabled: canOpenFullView && !isZoomed
    }
  );
  cancelLongPressRef.current = cancelViewerLongPress;
  const viewerLongPressHandlers = getViewerLongPressHandlers('combo-viewer');

  const copyName = async () => {
    try {
      await navigator.clipboard.writeText(liveProduct.name);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      /* clipboard blocked */
    }
  };

  const handleAddComboToBag = (e?: React.MouseEvent<HTMLButtonElement>) => {
    if (liveProduct.isOutOfStock) return;
    if (pickMultipleMode && pickedCount === 0) return;

    if (!canUseCustomerActions) {
      if (isOwner || isService) {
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
    let label = liveProduct.name;
    let flyImg = activeImageUrl || liveProduct.imageUrl;

    if (pickMultipleMode) {
      if (isAllPiecesPicked) {
        result = addToBag({
          productId: liveProduct.id,
          name: liveProduct.name,
          imageUrl: liveProduct.imageUrl,
          unitPrice: comboInfo.price,
          quantity: 1,
          category: liveProduct.category
        });
        flyImg = liveProduct.imageUrl;
      } else if (isSinglePickedInMulti && singlePickedPart && singlePickedPartIdx >= 0) {
        const pLabel = singlePickedPart.name?.trim() || `Piece ${singlePickedPartIdx + 1}`;
        label = `${liveProduct.name} — ${pLabel}`;
        result = addToBag({
          productId: liveProduct.id,
          name: label,
          imageUrl: singlePickedPart.imageUrl,
          unitPrice: singlePickedPriceInfo?.price ?? singlePickedPart.price,
          quantity: 1,
          category: liveProduct.category,
          comboPartId: singlePickedPart.id,
          comboPartName: pLabel
        });
        flyImg = singlePickedPart.imageUrl;
      } else {
        label = `${pickedCount} pieces from ${liveProduct.name}`;
        result = addManyToBag(
          pickedParts.map((part) => {
            const pLabel = part.name?.trim() || 'Piece';
            return {
              productId: liveProduct.id,
              name: `${liveProduct.name} — ${pLabel}`,
              imageUrl: part.imageUrl,
              unitPrice: getPriceInfo({ ...liveProduct, id: undefined, price: part.price }).price,
              quantity: 1,
              category: liveProduct.category,
              comboPartId: part.id,
              comboPartName: pLabel
            };
          })
        );
        flyImg = pickedParts[0]?.imageUrl || flyImg;
      }
    } else if (selectedPart) {
      const pLabel = partName || `Piece ${(safeSelectedIdx ?? 0) + 1}`;
      label = `${liveProduct.name} — ${pLabel}`;
      result = addToBag({
        productId: liveProduct.id,
        name: label,
        imageUrl: selectedPart.imageUrl,
        unitPrice: activePriceInfo.price,
        quantity: 1,
        category: liveProduct.category,
        comboPartId: selectedPart.id,
        comboPartName: pLabel
      });
      flyImg = selectedPart.imageUrl;
    } else {
      result = addToBag({
        productId: liveProduct.id,
        name: liveProduct.name,
        imageUrl: liveProduct.imageUrl,
        unitPrice: comboInfo.price,
        quantity: 1,
        category: liveProduct.category
      });
      flyImg = liveProduct.imageUrl;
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
      message: `${label} · ${result.totalCount} in bag`,
      tone: result.capped ? 'warning' : 'success',
      durationMs: 2400
    });
  };

  const handleOrderClick = () => {
    if (!canUseCustomerActions) {
      if (!isOwner && !isService) {
        if (pickMultipleMode) {
          if (pickedCount === 0) return;
          if (isAllPiecesPicked) {
            savePendingGuestOrder({
              productId: liveProduct.id,
              selectedImageUrl: liveProduct.imageUrl
            });
          } else if (isSinglePickedInMulti && singlePickedPart && singlePickedPartIdx >= 0) {
            const label = singlePickedPart.name?.trim() || `Part ${singlePickedPartIdx + 1}`;
            savePendingGuestOrder({
              productId: liveProduct.id,
              productName: `${liveProduct.name} — ${label}`,
              selectedImageUrl: singlePickedPart.imageUrl,
              comboPartId: singlePickedPart.id,
              comboPartName: label,
              comboPartPrice: singlePickedPart.price
            });
          } else if (isCustomMultiSelection) {
            savePendingGuestOrder({
              productId: liveProduct.id,
              productName: `${liveProduct.name} (${pickedCount} Selected Pieces)`,
              selectedImageUrl: pickedParts[0]?.imageUrl || liveProduct.imageUrl,
              comboPartPrice: pickedRawTotal,
              comboSelectedParts: pickedParts.map((p) => ({
                id: p.id,
                name: p.name,
                price: p.price,
                imageUrl: p.imageUrl
              }))
            });
          } else {
            savePendingGuestOrder({
              productId: liveProduct.id,
              selectedImageUrl: activeImageUrl || liveProduct.imageUrl
            });
          }
        } else if (selectedPart && safeSelectedIdx !== null) {
          const partLabel = partName || `Part ${safeSelectedIdx + 1}`;
          savePendingGuestOrder({
            productId: liveProduct.id,
            productName: `${liveProduct.name} — ${partLabel}`,
            selectedImageUrl: selectedPart.imageUrl,
            comboPartId: selectedPart.id,
            comboPartName: partLabel,
            comboPartPrice: selectedPart.price
          });
        } else {
          savePendingGuestOrder({
            productId: liveProduct.id,
            selectedImageUrl: activeImageUrl || liveProduct.imageUrl
          });
        }
        onClose();
        setIsCustomerAuthOpen(true);
        return;
      }
      onClose();
      return;
    }
    if (pickMultipleMode) {
      if (pickedCount === 0) return;
      onClose();
      if (isAllPiecesPicked) {
        setOrderTargetItem({ ...liveProduct, selectedImageUrl: liveProduct.imageUrl });
        return;
      }
      if (isSinglePickedInMulti && singlePickedPart && singlePickedPartIdx >= 0) {
        const label = singlePickedPart.name?.trim() || `Part ${singlePickedPartIdx + 1}`;
        setOrderTargetItem({
          ...liveProduct,
          name: `${liveProduct.name} — ${label}`,
          price: singlePickedPart.price,
          imageUrl: singlePickedPart.imageUrl,
          images: [singlePickedPart.imageUrl],
          selectedImageUrl: singlePickedPart.imageUrl,
          comboPartId: singlePickedPart.id,
          comboPartName: label
        });
        return;
      }
      if (isCustomMultiSelection) {
        setOrderTargetItem({
          ...liveProduct,
          name: `${liveProduct.name} (${pickedCount} Selected Pieces)`,
          price: pickedRawTotal,
          imageUrl: pickedParts[0].imageUrl,
          images: pickedParts.map((p) => p.imageUrl),
          selectedImageUrl: pickedParts[0].imageUrl,
          comboSelectedParts: pickedParts
        });
        return;
      }
    }

    onClose();
    if (selectedPart && safeSelectedIdx !== null) {
      const partLabel = partName || `Part ${safeSelectedIdx + 1}`;
      setOrderTargetItem({
        ...liveProduct,
        name: `${liveProduct.name} — ${partLabel}`,
        price: selectedPart.price,
        imageUrl: selectedPart.imageUrl,
        images: [selectedPart.imageUrl],
        selectedImageUrl: selectedPart.imageUrl,
        comboPartId: selectedPart.id,
        comboPartName: partLabel
      });
    } else {
      setOrderTargetItem({ ...liveProduct, selectedImageUrl: liveProduct.imageUrl });
    }
  };

  // Owner Hub: Replace Main Front / Back / Plus Angles or add extra angles
  const handleReplaceMainFront = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !isOwner) return;
    setBusyOwnerAction(true);
    const url = await readImageFile(file);
    if (url) replaceProductImage(liveProduct.id, liveProduct.imageUrl, url);
    setBusyOwnerAction(false);
  };

  const handleReplaceMainBack = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !isOwner) return;
    setBusyOwnerAction(true);
    const url = await readImageFile(file);
    if (url) replaceProductBack(liveProduct.id, 0, url);
    setBusyOwnerAction(false);
  };

  const handleAddMainAngles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length || !isOwner) return;
    setBusyOwnerAction(true);
    const urls = (await Promise.all(files.map((f) => readImageFile(f)))).filter(Boolean);
    if (urls.length > 0) {
      const cur = Array.isArray(liveProduct.extraAngles?.[0]) ? liveProduct.extraAngles![0] : [];
      updateItem(liveProduct.id, { extraAngles: [[...cur, ...urls]] });
    }
    setBusyOwnerAction(false);
  };

  const handleReplaceMainAngleAt = async (angleIdx: number, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !isOwner) return;
    setBusyOwnerAction(true);
    const url = await readImageFile(file);
    if (url) {
      const cur = Array.isArray(liveProduct.extraAngles?.[0]) ? [...liveProduct.extraAngles![0]] : [];
      if (angleIdx >= 0 && angleIdx < cur.length) {
        cur[angleIdx] = url;
        updateItem(liveProduct.id, { extraAngles: [cur] });
      }
    }
    setBusyOwnerAction(false);
  };

  const handleDeleteMainAngleAt = (angleIdx: number) => {
    if (!isOwner) return;
    const cur = Array.isArray(liveProduct.extraAngles?.[0]) ? liveProduct.extraAngles![0] : [];
    const next = cur.filter((_, i) => i !== angleIdx);
    updateItem(liveProduct.id, { extraAngles: next.length > 0 ? [next] : undefined });
    setMainAngleIdx(0);
  };

  // Owner Hub: Replace a part's photo (parts stay single-photo with no back/angles)
  const handleReplacePartPhoto = async (partIndex: number, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !isOwner) return;
    setBusyOwnerAction(true);
    const url = await readImageFile(file);
    if (url) {
      const nextParts: ComboPart[] = parts.map((p, idx) =>
        idx === partIndex ? { ...p, imageUrl: url } : p
      );
      updateItem(liveProduct.id, {
        comboParts: nextParts,
        price: comboTotal(nextParts)
      });
    }
    setBusyOwnerAction(false);
  };

  // Owner Hub: Delete a part (always keeps at least 1 part; never deletes the main image)
  const handleDeletePart = (partIndex: number) => {
    if (!isOwner || parts.length <= 1) return;
    const nextParts = parts.filter((_, idx) => idx !== partIndex);
    updateItem(liveProduct.id, {
      comboParts: nextParts,
      price: comboTotal(nextParts)
    });
    if (safeSelectedIdx === partIndex) {
      setSelectedPartIndex(null);
    } else if (safeSelectedIdx !== null && safeSelectedIdx > partIndex) {
      setSelectedPartIndex(safeSelectedIdx - 1);
    }
  };

  // Owner Hub: Pick new part photo(s) from the '+' tile at the end of all products
  const handlePickAddParts = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length || !isOwner) return;
    const room = Math.max(0, MAX_COMBO_PARTS - parts.length - pendingParts.length);
    if (room <= 0) return;

    setBusyOwnerAction(true);
    const urls = await Promise.all(files.slice(0, room).map((f) => readImageFile(f)));
    const drafts: PendingPartDraft[] = urls
      .filter(Boolean)
      .map((imageUrl, idx) => ({
        id: `part-${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${idx}`,
        imageUrl,
        priceText: '',
        partName: ''
      }));
    if (drafts.length > 0) {
      setPendingParts((prev) => [...prev, ...drafts]);
    }
    setBusyOwnerAction(false);
  };

  const pendingReady =
    pendingParts.length > 0 && pendingParts.every((p) => (Number(p.priceText) || 0) > 0);

  const handleSaveNewParts = () => {
    if (!pendingReady || !isOwner) return;
    const additions: ComboPart[] = pendingParts.map((p) => ({
      id: p.id,
      imageUrl: p.imageUrl,
      price: Math.max(1, Math.floor(Number(p.priceText) || 0)),
      ...(p.partName.trim() ? { name: p.partName.trim().slice(0, 60) } : {})
    }));
    const nextParts = [...parts, ...additions].slice(0, MAX_COMBO_PARTS);
    updateItem(liveProduct.id, {
      comboParts: nextParts,
      price: comboTotal(nextParts)
    });
    setPendingParts([]);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={liveProduct.name}
      onClick={onClose}
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4 cursor-pointer"
      data-testid="combo-detail"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-md md:max-w-3xl lg:max-w-4xl bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 max-h-[92dvh] md:max-h-[88dvh] overflow-hidden cursor-default flex flex-col"
      >
        {/* Calm Header: Title + concise unboxed metadata on left; Save, Full-Screen & Close on right */}
        <div className="shrink-0 flex items-center justify-between gap-2.5 px-4 py-3 bg-white dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800">
          <div className="min-w-0 flex-1">
            <h3 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white truncate">
              {liveProduct.name}
            </h3>
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate tabular-nums">
              {liveProduct.subcategory || 'Combo Set'}
              <span className="mx-1.5 text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
              {parts.length} {parts.length === 1 ? 'piece' : 'pieces'}
              {isOwner && liveProduct.code ? (
                <>
                  <span className="mx-1.5 text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                  <span className="font-mono">#{liveProduct.code}</span>
                </>
              ) : null}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0" data-no-pinch="true">
            {isCustomer && isCustomerAuthenticated && (
              <button
                type="button"
                aria-label={saved ? 'Remove from favourites' : 'Save to favourites'}
                aria-pressed={saved}
                data-testid="combo-heart"
                onClick={() => {
                  const willSave = !saved;
                  toggleFavourite(liveProduct.id, comboInfo.price);
                  if (willSave) setHeartBurstKey((k) => k + 1);
                }}
                className={`relative h-8 w-8 sm:w-auto sm:px-2.5 rounded-lg flex items-center justify-center gap-1.5 text-xs font-semibold border transition-colors cursor-pointer shrink-0 ${
                  saved
                    ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/80 text-rose-600 dark:text-rose-400'
                    : 'bg-white dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-rose-50/60 hover:text-rose-500'
                }`}
              >
                <span
                  className="relative inline-flex items-center justify-center"
                  onAnimationEnd={(e) => {
                    if (e.animationName === 'npHeartPop') {
                      setHeartBurstKey(0);
                    }
                  }}
                >
                  <HeartBurst burstKey={heartBurstKey} tone="rose" />
                  <Heart
                    size={14}
                    className={`${saved ? 'text-rose-500 fill-rose-500' : ''} ${heartBurstKey > 0 && saved ? 'np-heart-pop' : ''}`}
                  />
                </span>
                <span className="hidden sm:inline">{saved ? 'Saved' : 'Save'}</span>
              </button>
            )}
            {isOwner && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    setEditingItem(liveProduct);
                  }}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                >
                  <Edit3 size={13} className="shrink-0" />
                  <span className="hidden sm:inline">Edit</span>
                </button>
                <button
                  type="button"
                  onClick={copyName}
                  aria-label="Copy product name"
                  className="w-8 h-8 inline-flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors shrink-0"
                >
                  {copied ? <Check size={15} className="text-emerald-600" /> : <Copy size={15} className="text-slate-500" />}
                </button>
              </>
            )}

            {/* Full-Screen Product Page Trigger (Customer — preserves selected piece!) */}
            {canOpenFullView && (
              <button
                type="button"
                data-testid="combo-full-view-btn"
                onClick={handleOpenFullView}
                className="w-8 h-8 inline-flex items-center justify-center rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer transition-all active:scale-90 shrink-0"
                title="Open full-screen view (preserves selected piece)"
                aria-label="Open full-screen product view"
              >
                <Maximize2 size={14} strokeWidth={2.25} />
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-8 h-8 inline-flex items-center justify-center bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer transition-colors shrink-0"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Workspace: Generous vertical preview on mobile (< md); balanced 2-column split on desktop (md+) */}
        <div
          ref={workspaceScrollRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col md:flex-row md:overflow-hidden md:items-stretch"
        >
          {/* LEFT STAGE: Spacious Zoomable Photo Stage with Floating Zoom Controls */}
          <div className="shrink-0 md:shrink md:w-[48%] flex flex-col bg-slate-50/80 dark:bg-slate-950/50 border-b md:border-b-0 md:border-r border-slate-200/80 dark:border-slate-800">
            <div className="relative flex-1 flex flex-col min-h-0">
              <div
                ref={stageRef}
                data-testid="combo-photo"
                onPointerDown={viewerLongPressHandlers.onPointerDown}
                onPointerMove={viewerLongPressHandlers.onPointerMove}
                onPointerUp={viewerLongPressHandlers.onPointerUp}
                onPointerCancel={viewerLongPressHandlers.onPointerCancel}
                onPointerLeave={viewerLongPressHandlers.onPointerLeave}
                onClickCapture={viewerLongPressHandlers.onClickCapture}
                onContextMenu={viewerLongPressHandlers.onContextMenu}
                style={{ touchAction: isZoomed ? 'none' : 'pan-y' }}
                className={`relative w-full overflow-hidden bg-slate-50 dark:bg-slate-950/70 select-none flex items-center justify-center h-[min(320px,42dvh)] sm:h-[360px] md:h-full md:min-h-[400px] transition-[transform,box-shadow] duration-200 ${
                  viewerHoldingKey === 'combo-viewer'
                    ? 'scale-[0.985] ring-2 ring-[#1d6eed]/50'
                    : ''
                } ${
                  isZoomed
                    ? isDragging
                      ? 'cursor-grabbing'
                      : 'cursor-grab'
                    : canCycleMainAngles
                    ? 'cursor-pointer'
                    : 'cursor-zoom-in'
                }`}
              >
                <img
                  ref={contentRef}
                  loading="eager"
                  decoding="async"
                  src={activeImageUrl}
                  alt={partName || liveProduct.name}
                  draggable={false}
                  referrerPolicy="no-referrer"
                  style={contentStyle}
                  className={`w-full h-full object-contain p-3 sm:p-4 pointer-events-none select-none transition-opacity duration-200 ease-out ${
                    !inStock ? 'opacity-75 grayscale-[20%]' : stagePhase === 'gliding' ? 'opacity-70' : 'opacity-100'
                  } ${stagePhase === 'revealing' && stageFadeTick > 0 ? 'np-stage-fade-in' : ''}`}
                />

                {/* Floating Zoom Controls (top-right inside photo stage so header stays calm) */}
                <div
                  data-no-pinch="true"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute top-2.5 right-2.5 z-20 flex items-center gap-0.5 bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-700/80 rounded-xl p-1 shadow-xs backdrop-blur-xs"
                >
                  <button
                    type="button"
                    data-testid="combo-zoom-out-btn"
                    onClick={handleZoomOut}
                    disabled={!isZoomed}
                    className={`w-7 h-7 inline-flex items-center justify-center rounded-lg cursor-pointer transition-colors shrink-0 ${
                      !isZoomed
                        ? 'opacity-35 text-slate-400 cursor-not-allowed'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                    }`}
                    title="Zoom Out"
                    aria-label="Zoom Out"
                  >
                    <ZoomOut size={14} />
                  </button>
                  <button
                    type="button"
                    data-testid="combo-zoom-reset-btn"
                    onClick={resetZoom}
                    className={`w-7 h-7 inline-flex items-center justify-center rounded-lg cursor-pointer transition-colors shrink-0 ${
                      isZoomed
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                    }`}
                    title="Reset Zoom (1x)"
                    aria-label="Reset Scale"
                  >
                    <RotateCcw size={13} />
                  </button>
                  <button
                    type="button"
                    data-testid="combo-zoom-in-btn"
                    onClick={handleZoomIn}
                    disabled={scale >= MAX_ZOOM - 0.05}
                    className={`w-7 h-7 inline-flex items-center justify-center rounded-lg cursor-pointer transition-colors shrink-0 ${
                      scale >= MAX_ZOOM - 0.05
                        ? 'opacity-35 text-slate-400 cursor-not-allowed'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                    }`}
                    title="Zoom In"
                    aria-label="Zoom In"
                  >
                    <ZoomIn size={14} />
                  </button>
                  {isZoomed && (
                    <span
                      ref={zoomLabelRef}
                      data-testid="combo-zoom-percent"
                      className="text-[11px] font-mono font-bold tabular-nums px-1 text-sky-700 dark:text-sky-300 shrink-0"
                    >
                      {Math.round(scale * 100)}%
                    </span>
                  )}
                </div>

                {/* Prev / Next Navigation (cycles angles or Full Set ↔ Pieces seamlessly) */}
                {canStepStage && !isZoomed && (
                  <>
                    <button
                      type="button"
                      data-no-pinch="true"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={handlePrevAngle}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/90 dark:bg-slate-900/90 hover:bg-white dark:hover:bg-slate-800 text-slate-900 dark:text-white border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center transition-transform active:scale-90 cursor-pointer shadow-md z-20"
                      title="Previous"
                      aria-label="Previous"
                    >
                      <ChevronLeft size={18} strokeWidth={2.5} />
                    </button>
                    <button
                      type="button"
                      data-no-pinch="true"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={handleNextAngle}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/90 dark:bg-slate-900/90 hover:bg-white dark:hover:bg-slate-800 text-slate-900 dark:text-white border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center transition-transform active:scale-90 cursor-pointer shadow-md z-20"
                      title="Next"
                      aria-label="Next"
                    >
                      <ChevronRight size={18} strokeWidth={2.5} />
                    </button>
                    {/* Quiet indicator dots showing position across Set + Pieces (or angles) */}
                    <div className="pointer-events-none absolute bottom-2.5 inset-x-0 flex items-center justify-center gap-1.5 z-10">
                      {(canCycleMainAngles ? mainAngles : [null, ...parts]).map((_, dIdx) => {
                        const isDotActive = canCycleMainAngles
                          ? dIdx === safeMainAngleIdx
                          : dIdx === (safeSelectedIdx === null ? 0 : safeSelectedIdx + 1);
                        return (
                          <span
                            key={`dot-${dIdx}`}
                            className={`h-1.5 rounded-full transition-all duration-200 ${
                              isDotActive
                                ? 'w-4 bg-[#009b86] shadow-xs'
                                : 'w-1.5 bg-slate-400/55 dark:bg-slate-500/60'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Angle Thumbnail Strip when viewing the main combo showcase (clean photo tiles without Front/Back text labels) */}
            {selectedPart === null && mainAngles.length > 1 && (
              <div className="shrink-0 px-3 py-1.5 border-t border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <div className="flex items-center gap-1.5">
                  {mainAngles.map((ang, idx) => {
                    const isActiveAngle = safeMainAngleIdx === idx;
                    return (
                      <button
                        key={`ang-btn-${idx}`}
                        type="button"
                        onClick={() => setMainAngleIdx(idx)}
                        aria-label={`View photo ${idx + 1}`}
                        className={`relative w-11 h-11 rounded-lg overflow-hidden border-2 shrink-0 bg-slate-100 dark:bg-slate-800 p-0.5 cursor-pointer transition-all ${
                          isActiveAngle
                            ? 'border-[#009b86] ring-2 ring-[#009b86]/25'
                            : 'border-slate-200 dark:border-slate-700 opacity-70 hover:opacity-100'
                        }`}
                      >
                        <img
                          loading="lazy"
                          decoding="async"
                          src={ang.url}
                          alt={`Photo ${idx + 1}`}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-contain"
                        />
                      </button>
                    );
                  })}
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                  {safeMainAngleIdx + 1}/{mainAngles.length}
                </span>
              </div>
            )}

            {/* Owner Hub: Main Combo Sides (Front, Back & Plus Angles) */}
            {isOwner && selectedPart === null && (
              <div
                className="shrink-0 px-3 py-2.5 space-y-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                data-testid="combo-owner-main-sides"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                    Main Set Photos
                  </span>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Front · Back · Angles
                  </span>
                </div>
                <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                  {/* Front */}
                  <div className={`relative w-14 h-14 rounded-xl border-2 bg-white dark:bg-slate-900 overflow-hidden shrink-0 ${safeMainAngleIdx === 0 ? 'border-[#009b86]' : 'border-slate-200 dark:border-slate-700'}`}>
                    <button type="button" onClick={() => setMainAngleIdx(0)} className="w-full h-full cursor-pointer" title="View Front">
                      <img loading="lazy" decoding="async" src={liveProduct.imageUrl} alt="Main front" className="w-full h-full object-contain" />
                    </button>
                    <label className="absolute bottom-0.5 right-0.5 p-1 rounded-md bg-black/70 text-white cursor-pointer" title="Replace Front">
                      <Camera size={11} />
                      <input type="file" accept="image/*" className="hidden" disabled={busyOwnerAction} onChange={handleReplaceMainFront} />
                    </label>
                  </div>

                  {/* Back */}
                  <div className={`relative w-14 h-14 rounded-xl border-2 bg-white dark:bg-slate-900 overflow-hidden shrink-0 ${mainBackUrl && safeMainAngleIdx === 1 ? 'border-[#009b86]' : 'border-slate-200 dark:border-slate-700'}`}>
                    {mainBackUrl ? (
                      <>
                        <button type="button" onClick={() => setMainAngleIdx(1)} className="w-full h-full cursor-pointer" title="View Back">
                          <img loading="lazy" decoding="async" src={mainBackUrl} alt="Main back" className="w-full h-full object-contain" />
                        </button>
                        <label className="absolute bottom-0.5 right-0.5 p-1 rounded-md bg-black/70 text-white cursor-pointer" title="Replace Back">
                          <Camera size={11} />
                          <input type="file" accept="image/*" className="hidden" disabled={busyOwnerAction} onChange={handleReplaceMainBack} />
                        </label>
                      </>
                    ) : (
                      <label className="w-full h-full flex flex-col items-center justify-center text-[11px] font-bold text-slate-500 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800" title="Add Back">
                        <Plus size={14} />
                        <span>Back</span>
                        <input type="file" accept="image/*" className="hidden" disabled={busyOwnerAction} onChange={handleReplaceMainBack} />
                      </label>
                    )}
                  </div>

                  {/* Plus Angles */}
                  {(liveProduct.extraAngles?.[0] || []).map((angUrl, aIdx) => {
                    const angleOffset = (mainBackUrl ? 2 : 1) + aIdx;
                    return (
                      <div
                        key={`${angUrl}-${aIdx}`}
                        className={`relative w-14 h-14 rounded-xl border-2 bg-white dark:bg-slate-900 overflow-hidden shrink-0 ${safeMainAngleIdx === angleOffset ? 'border-[#009b86]' : 'border-slate-200 dark:border-slate-700'}`}
                      >
                        <button type="button" onClick={() => setMainAngleIdx(angleOffset)} className="w-full h-full cursor-pointer" title={`View Angle ${aIdx + 1}`}>
                          <img loading="lazy" decoding="async" src={angUrl} alt={`Angle ${aIdx + 1}`} className="w-full h-full object-contain" />
                        </button>
                        <label className="absolute bottom-0.5 right-0.5 p-1 rounded-md bg-black/70 text-white cursor-pointer" title="Replace Angle">
                          <Camera size={11} />
                          <input type="file" accept="image/*" className="hidden" disabled={busyOwnerAction} onChange={(e) => handleReplaceMainAngleAt(aIdx, e)} />
                        </label>
                        <button
                          type="button"
                          onClick={() => handleDeleteMainAngleAt(aIdx)}
                          aria-label={`Remove angle ${aIdx + 1}`}
                          className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-rose-600 text-white flex items-center justify-center text-[11px] font-bold cursor-pointer shadow-xs"
                        >
                          ×
                        </button>
                      </div>
                    );
                  })}

                  {/* + Plus Angle */}
                  <label className="h-14 px-2.5 rounded-xl border-2 border-dashed border-sky-400 dark:border-sky-600 bg-sky-50/70 dark:bg-sky-950/30 hover:bg-sky-100/80 text-sky-700 dark:text-sky-300 text-[11px] font-bold flex flex-col items-center justify-center gap-0.5 cursor-pointer shrink-0">
                    <Plus size={14} />
                    <span>Angle</span>
                    <input type="file" accept="image/*" multiple className="hidden" disabled={busyOwnerAction} onChange={handleAddMainAngles} />
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* RIGHT WORKSPACE: Single Clear Price + Unified Equal-Height Selector Grid */}
          <div className="shrink-0 md:shrink md:flex-1 md:min-h-0 flex flex-col bg-white dark:bg-slate-900">
            {/* Single Clear Selection & Price Summary */}
            <div
              className="shrink-0 px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3"
              data-testid="combo-total"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  {pickMultipleMode
                    ? pickedCount === 0
                      ? 'Build Your Combo'
                      : isAllPiecesPicked
                      ? 'All Pieces (= Full Set)'
                      : isSinglePickedInMulti && singlePickedPart
                      ? singlePickedPart.name?.trim() || `Piece ${singlePickedPartIdx + 1}`
                      : `${pickedCount} Pieces Selected`
                    : selectedPart
                    ? partName || `Piece ${safeSelectedIdx! + 1}`
                    : 'Full Set'}
                </p>
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                  {pickMultipleMode ? (
                    pickedCount === 0 ? (
                      'Tap 2 or more pieces below'
                    ) : isAllPiecesPicked ? (
                      comboBundleSavings > 0 ? (
                        <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                          Full Set rate · Save Rs. {comboBundleSavings.toLocaleString()}
                        </span>
                      ) : (
                        'Ordering complete Full Set'
                      )
                    ) : isSinglePickedInMulti ? (
                      'Pick 1 more for a custom bundle'
                    ) : (
                      '1 combined order · Store discounts apply'
                    )
                  ) : selectedPart ? (
                    <button
                      type="button"
                      onClick={() => selectComboStageSmoothly(null)}
                      className="text-[#009b86] dark:text-[#00c4aa] font-semibold hover:underline cursor-pointer"
                    >
                      Switch back to Full Set
                    </button>
                  ) : comboBundleSavings > 0 ? (
                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                      Save Rs. {comboBundleSavings.toLocaleString()} vs separate
                    </span>
                  ) : (
                    'Tap any piece to inspect or buy solo'
                  )}
                </p>
              </div>
              <div className="text-right shrink-0">
                <div className="flex items-baseline justify-end gap-1.5">
                  {displayPriceInfo.onSale && (
                    <span className="text-[11px] font-mono line-through text-slate-400 dark:text-slate-500 tabular-nums">
                      Rs. {displayOriginalPrice.toLocaleString()}
                    </span>
                  )}
                  <span className="font-bold font-mono text-xl sm:text-2xl text-[#009b86] dark:text-[#00c4aa] tabular-nums leading-none">
                    Rs. {displayPriceInfo.price.toLocaleString()}
                  </span>
                </div>
                {displayPriceInfo.onSale && (
                  <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 mt-0.5 tabular-nums">
                    {displayPriceInfo.percentOff}% off
                  </p>
                )}
              </div>
            </div>

            {/* Unified Equal-Height Selector Area: Full Set as tile #1 + every individual piece */}
            <div className="px-4 py-3.5 sm:p-4 space-y-3 md:flex-1 md:min-h-0 md:overflow-y-auto md:overscroll-contain">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                  <Layers size={13} className="text-[#009b86]" aria-hidden="true" />
                  <span>{pickMultipleMode ? 'Pick Your Pieces' : 'Choose Set or Piece'}</span>
                </span>
                {canPickMultiple && (
                  <button
                    type="button"
                    data-testid="combo-pick-multiple-btn"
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
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => setShowManagePieces((v) => !v)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                      showManagePieces
                        ? 'border-[#009b86] bg-teal-50 dark:bg-teal-950/30 text-[#009b86] dark:text-[#00c4aa]'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {showManagePieces ? 'Done Managing' : 'Manage Pieces'}
                  </button>
                )}
              </div>

              <div
                ref={selectorStripRef}
                className="flex items-stretch gap-2.5 overflow-x-auto pb-1.5 md:grid md:grid-cols-3 md:overflow-visible md:pb-0 [scrollbar-width:thin]"
                data-testid="combo-parts"
              >
                {/* Tile #1: Full Set (matches exact aspect & height of piece cards!) */}
                <button
                  type="button"
                  onClick={() => selectComboStageSmoothly(null, { clearMulti: true })}
                  aria-pressed={!pickMultipleMode && selectedPartIndex === null}
                  aria-label="Whole combo"
                  data-testid="combo-full-card"
                  className={`relative shrink-0 w-[104px] sm:w-[112px] md:w-auto rounded-xl overflow-hidden bg-white dark:bg-slate-800 transition-all cursor-pointer flex flex-col text-left ${
                    !pickMultipleMode && selectedPartIndex === null
                      ? 'ring-2 ring-[#009b86] border border-[#009b86] shadow-xs'
                      : isAllPiecesPicked
                      ? 'ring-2 ring-[#009b86]/70 border border-[#009b86]'
                      : 'border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  <div className="relative aspect-square w-full bg-slate-50 dark:bg-slate-900 flex items-center justify-center p-1.5">
                    <img
                      loading="eager"
                      decoding="async"
                      src={liveProduct.imageUrl}
                      alt={liveProduct.name}
                      referrerPolicy="no-referrer"
                      draggable={false}
                      className="w-full h-full object-contain"
                    />
                    {(!pickMultipleMode && selectedPartIndex === null) || isAllPiecesPicked ? (
                      <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[#009b86] text-white flex items-center justify-center shadow-xs">
                        <Check size={10} strokeWidth={3} />
                      </span>
                    ) : null}
                  </div>
                  <div className="px-2 py-2 border-t border-slate-100 dark:border-slate-700/80 flex-1 flex flex-col justify-between min-h-[50px]">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                      Full Set
                    </div>
                    <div className="text-xs font-bold font-mono tabular-nums text-[#009b86] dark:text-[#00c4aa] leading-tight">
                      Rs. {comboInfo.price.toLocaleString()}
                    </div>
                  </div>
                </button>

                {/* Individual Piece Tiles (equal aspect & height) */}
                {parts.map((part, i) => {
                  const info = getPriceInfo({ ...liveProduct, id: undefined, price: part.price });
                  const isPicked = pickedPartIds.includes(part.id);
                  const active = pickMultipleMode ? isPicked : safeSelectedIdx === i;
                  const nm = part.name?.trim();
                  return (
                    <div
                      key={part.id || i}
                      className={`relative shrink-0 w-[104px] sm:w-[112px] md:w-auto rounded-xl overflow-hidden bg-white dark:bg-slate-800 transition-all flex flex-col ${
                        active
                          ? 'ring-2 ring-[#009b86] border border-[#009b86] shadow-xs'
                          : 'border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (pickMultipleMode) {
                            togglePickedPart(part.id, i);
                            scrollPreviewIntoView(480);
                            scrollTileIntoView(i);
                            triggerStageReveal();
                          } else {
                            selectComboStageSmoothly(i);
                          }
                        }}
                        aria-pressed={active}
                        aria-label={nm || `Item ${i + 1}`}
                        data-testid={`combo-part-card-${i}`}
                        className="w-full flex-1 flex flex-col text-left cursor-pointer"
                      >
                        <div className="relative aspect-square w-full bg-slate-50 dark:bg-slate-900 flex items-center justify-center p-1.5">
                          <img
                            loading="lazy"
                            decoding="async"
                            src={part.imageUrl}
                            alt={nm || `Part ${i + 1}`}
                            referrerPolicy="no-referrer"
                            draggable={false}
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
                          ) : active ? (
                            <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[#009b86] text-white flex items-center justify-center shadow-xs">
                              <Check size={10} strokeWidth={3} />
                            </span>
                          ) : null}
                        </div>
                        <div className="px-2 py-2 border-t border-slate-100 dark:border-slate-700/80 flex-1 flex flex-col justify-between min-h-[50px]" data-testid="combo-part-price-tag">
                          <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {nm || `Piece ${i + 1}`}
                          </div>
                          <div className="flex items-baseline gap-1 min-w-0">
                            <span className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-tight truncate">
                              Rs. {info.price.toLocaleString()}
                            </span>
                          </div>
                        </div>
                      </button>

                      {/* Owner Hub Only: shown cleanly inside Manage Pieces mode so heights stay aligned */}
                      {isOwner && showManagePieces && (
                        <div className="flex items-center border-t border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/90 shrink-0">
                          <label
                            className="flex-1 py-1.5 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer transition-colors"
                            title="Replace part photo"
                            aria-label={`Replace photo for part ${i + 1}`}
                          >
                            <Camera size={13} />
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              disabled={busyOwnerAction}
                              onChange={(e) => handleReplacePartPhoto(i, e)}
                            />
                          </label>
                          <button
                            type="button"
                            disabled={parts.length <= 1 || busyOwnerAction}
                            onClick={() => handleDeletePart(i)}
                            title={parts.length <= 1 ? 'At least 1 part is required' : 'Delete this part'}
                            aria-label={`Delete part ${i + 1}`}
                            className={`flex-1 py-1.5 flex items-center justify-center border-l border-slate-200 dark:border-slate-700 transition-colors ${
                              parts.length <= 1
                                ? 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
                                : 'text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer'
                            }`}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Owner Hub Only: '+' card inside Manage Pieces mode */}
                {isOwner && showManagePieces && parts.length + pendingParts.length < MAX_COMBO_PARTS && (
                  <label
                    className="shrink-0 w-[104px] sm:w-[112px] md:w-auto min-h-[140px] rounded-xl border-2 border-dashed border-[#009b86]/70 hover:border-[#009b86] bg-teal-50/40 dark:bg-teal-950/20 hover:bg-teal-50 dark:hover:bg-teal-950/40 transition-all cursor-pointer p-2 flex flex-col items-center justify-center text-center group select-none"
                    title="Add part product to this combo"
                    data-testid="combo-owner-add-part"
                  >
                    <input
                      type="file"
                      multiple
                      accept="image/*"
                      className="hidden"
                      disabled={busyOwnerAction}
                      onChange={handlePickAddParts}
                    />
                    <div className="w-8 h-8 rounded-xl bg-[#009b86] text-white flex items-center justify-center shadow-xs group-hover:scale-110 active:scale-95 transition-transform mb-1">
                      {busyOwnerAction ? <Loader2 size={15} className="animate-spin" /> : <Plus size={18} strokeWidth={2.8} />}
                    </div>
                    <span className="text-[11px] font-bold text-teal-800 dark:text-teal-200 leading-tight">
                      Add Piece
                    </span>
                  </label>
                )}
              </div>

              {/* Owner Hub Inline Form for Newly Picked '+' Parts */}
              {isOwner && pendingParts.length > 0 && (
                <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-teal-800 dark:text-teal-200">
                      New Piece{pendingParts.length > 1 ? 's' : ''} ({pendingParts.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setPendingParts([])}
                      className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                  <div className="space-y-2">
                    {pendingParts.map((draft, idx) => (
                      <div key={draft.id} className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800/60 p-2 rounded-xl border border-slate-200 dark:border-slate-700">
                        <img
                          loading="lazy"
                          decoding="async"
                          src={draft.imageUrl}
                          alt={`New part ${idx + 1}`}
                          className="w-11 h-11 rounded-lg object-contain bg-white dark:bg-slate-900 shrink-0 border border-slate-200 dark:border-slate-700"
                        />
                        <div className="flex-1 min-w-0 grid grid-cols-2 gap-1.5">
                          <input
                            type="text"
                            maxLength={40}
                            placeholder="Piece name (optional)"
                            value={draft.partName}
                            onChange={(e) =>
                              setPendingParts((prev) =>
                                prev.map((d) => (d.id === draft.id ? { ...d, partName: e.target.value } : d))
                              )
                            }
                            className="px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                          />
                          <input
                            type="text"
                            inputMode="numeric"
                            placeholder="Price Rs. *"
                            value={draft.priceText}
                            onChange={(e) => {
                              const clean = e.target.value.replace(/[^\d]/g, '').slice(0, 7);
                              setPendingParts((prev) =>
                                prev.map((d) => (d.id === draft.id ? { ...d, priceText: clean } : d))
                              );
                            }}
                            className="px-2 py-1.5 text-xs font-mono font-bold tabular-nums rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                          />
                        </div>
                        <button
                          type="button"
                          aria-label="Remove new part"
                          onClick={() => setPendingParts((prev) => prev.filter((d) => d.id !== draft.id))}
                          className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg cursor-pointer shrink-0"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={!pendingReady}
                    onClick={handleSaveNewParts}
                    className={`w-full min-h-10 py-2 rounded-xl text-xs font-bold transition-colors ${
                      pendingReady
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                    }`}
                  >
                    Add to Combo
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Sticky Action Bar (Pinned at bottom of modal card so content scrolls cleanly above it) */}
        {isCustomer ? (
          <div className="shrink-0 px-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] pt-2.5 sm:px-4 sm:pb-4 sm:pt-3 border-t border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-2">
            {liveProduct.isOutOfStock ? (
              <>
                <a
                  href={productWhatsAppLink({
                    settings,
                    product: { ...liveProduct, name: partName ? `${liveProduct.name} (${partName})` : liveProduct.name },
                    price: activePriceInfo.price,
                    sizeRequired: false,
                    customerName: canUseCustomerActions ? currentCustomer?.name : undefined,
                    isOutOfStock: true,
                    selectedImageUrl: activeImageUrl
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={async (e) => {
                    e.preventDefault();
                    const opts: ProductWhatsAppOptions = {
                      settings,
                      product: { ...liveProduct, name: partName ? `${liveProduct.name} (${partName})` : liveProduct.name },
                      price: activePriceInfo.price,
                      sizeRequired: false,
                      customerName: canUseCustomerActions ? currentCustomer?.name : undefined,
                      isOutOfStock: true,
                      selectedImageUrl: activeImageUrl
                    };
                    const res = await openProductWhatsApp(opts);
                    setWaPhotoToast({ result: res, waOpts: opts, id: Date.now() });
                  }}
                  className="flex-1 min-h-11 px-4 bg-[#25D366] hover:bg-[#1ebe5a] active:scale-[0.98] text-white font-bold rounded-xl flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer text-sm"
                >
                  <MessageCircle size={17} className="shrink-0" />
                  <span>Out of Stock · Ask on WhatsApp</span>
                </a>
                <button
                  type="button"
                  data-testid="combo-send-photo-btn"
                  disabled={sendingPhoto}
                  onClick={() =>
                    void handleSendComboPhoto({
                      settings,
                      product: { ...liveProduct, name: partName ? `${liveProduct.name} (${partName})` : liveProduct.name },
                      price: activePriceInfo.price,
                      sizeRequired: false,
                      customerName: canUseCustomerActions ? currentCustomer?.name : undefined,
                      isOutOfStock: true,
                      selectedImageUrl: activeImageUrl
                    })
                  }
                  aria-label="Send selected product photo"
                  title="Send or save the selected product photo (no screenshot needed)"
                  className="shrink-0 min-h-11 px-3 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-bold rounded-xl flex items-center justify-center gap-1.5 transition-all cursor-pointer text-xs disabled:opacity-60"
                >
                  <Camera size={16} className="shrink-0" />
                  <span className="hidden sm:inline">{sendingPhoto ? 'Sending…' : 'Send Photo'}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  data-testid="combo-add-to-bag-btn"
                  onClick={handleAddComboToBag}
                  disabled={pickMultipleMode && pickedCount === 0}
                  aria-label="Add to shopping bag"
                  title="Add to Bag"
                  className={`relative overflow-hidden shrink-0 w-11 min-h-11 rounded-xl border flex items-center justify-center transition-colors ${
                    pickMultipleMode && pickedCount === 0
                      ? 'border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 text-slate-400 cursor-not-allowed'
                      : isBagAddedVisual
                      ? 'border-emerald-600 bg-emerald-600 text-white cursor-pointer'
                      : 'border-[#1d6eed]/40 dark:border-blue-500/40 bg-blue-50/70 dark:bg-slate-800 text-[#1d6eed] dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-slate-700 cursor-pointer active:scale-95'
                  } ${isBagBouncing ? 'np-add-bag-liquid-bounce' : ''}`}
                >
                  {isBagAddedVisual && bagBounceTick > 0 && (
                    <span key={bagBounceTick} aria-hidden="true" className="np-add-bag-liquid-sheen" />
                  )}
                  {isBagAddedVisual ? (
                    <Check key={bagBounceTick} size={17} aria-hidden="true" className="relative z-10 np-add-bag-icon-liquid" />
                  ) : (
                    <ShoppingBag size={17} aria-hidden="true" className="relative z-10" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleOrderClick}
                  disabled={pickMultipleMode && pickedCount === 0}
                  data-testid="combo-order-button"
                  className={`flex-1 min-w-0 min-h-11 px-3 sm:px-4 font-bold rounded-xl flex items-center justify-center gap-1.5 shadow-sm transition-all text-xs sm:text-sm whitespace-nowrap ${
                    pickMultipleMode && pickedCount === 0
                      ? 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                      : 'bg-[#1d6eed] hover:bg-[#1558c7] active:scale-[0.98] text-white cursor-pointer'
                  }`}
                >
                  <ShoppingCart size={16} className="shrink-0" />
                  <span className="truncate">
                    {pickMultipleMode
                      ? pickedCount === 0
                        ? 'Select Pieces'
                        : isAllPiecesPicked
                        ? 'Order Full Set'
                        : isSinglePickedInMulti
                        ? 'Order Piece'
                        : `Order ${pickedCount} Pieces`
                      : selectedPart
                      ? 'Order Piece'
                      : 'Order Full Set'}
                  </span>
                </button>
                <a
                  href={productWhatsAppLink({
                    settings,
                    product: { ...liveProduct, name: waDisplayName },
                    price: waDisplayPrice,
                    sizeRequired: false,
                    customerName: canUseCustomerActions ? currentCustomer?.name : undefined,
                    isOutOfStock: false,
                    selectedImageUrl: activeImageUrl
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={async (e) => {
                    e.preventDefault();
                    const opts: ProductWhatsAppOptions = {
                      settings,
                      product: { ...liveProduct, name: waDisplayName },
                      price: waDisplayPrice,
                      sizeRequired: false,
                      customerName: canUseCustomerActions ? currentCustomer?.name : undefined,
                      isOutOfStock: false,
                      selectedImageUrl: activeImageUrl
                    };
                    const res = await openProductWhatsApp(opts);
                    setWaPhotoToast({ result: res, waOpts: opts, id: Date.now() });
                  }}
                  aria-label="Chat on WhatsApp"
                  title="Chat on WhatsApp"
                  className="shrink-0 min-h-11 px-3.5 bg-[#25D366] hover:bg-[#1ebe5a] active:scale-[0.98] text-white font-bold rounded-xl flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer text-xs sm:text-sm"
                >
                  <MessageCircle size={17} className="shrink-0" />
                  <span className="hidden sm:inline">WhatsApp</span>
                </a>
                <button
                  type="button"
                  data-testid="combo-send-photo-btn"
                  disabled={sendingPhoto}
                  onClick={() =>
                    void handleSendComboPhoto({
                      settings,
                      product: { ...liveProduct, name: waDisplayName },
                      price: waDisplayPrice,
                      sizeRequired: false,
                      customerName: canUseCustomerActions ? currentCustomer?.name : undefined,
                      isOutOfStock: false,
                      selectedImageUrl: activeImageUrl
                    })
                  }
                  aria-label="Send selected product photo"
                  title="Send or save the selected product photo (no screenshot needed)"
                  className="shrink-0 min-h-11 px-3 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-bold rounded-xl flex items-center justify-center gap-1.5 transition-all cursor-pointer text-xs disabled:opacity-60"
                >
                  <Camera size={16} className="shrink-0" />
                </button>
                <button
                  type="button"
                  data-testid="combo-share-button"
                  onClick={async () => {
                    const allProducts = groups.flatMap((g) => g.items || []);
                    const res = await shareProduct(liveProduct, comboInfo.price, settings?.shopName, allProducts, {
                      selectedImageUrl: activeImageUrl,
                      shopLogoUrl: settings?.logoUrl,
                      customerName: canUseCustomerActions ? currentCustomer?.name : undefined
                    });
                    if (res === 'copied') {
                      pushCraftToast({ title: 'Product link copied!', tone: 'success', durationMs: 2600 });
                    } else if (res === 'failed') {
                      pushCraftToast({ title: 'Could not share right now.', tone: 'error', durationMs: 2600 });
                    }
                  }}
                  aria-label="Share product"
                  title="Share product"
                  className="shrink-0 min-h-11 px-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 font-bold rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer text-xs sm:text-sm"
                >
                  <Share2 size={16} className="shrink-0" />
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="shrink-0 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900 flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-600 dark:text-slate-300 tabular-nums truncate">
              {parts.length} {parts.length === 1 ? 'piece' : 'pieces'} · Set Total Rs. {comboInfo.price.toLocaleString()}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="shrink-0 min-h-9 px-4 py-1.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold cursor-pointer"
            >
              Done
            </button>
          </div>
        )}
      </div>
      <WhatsAppPhotoToast toast={waPhotoToast} onDismiss={dismissWaToast} bottomClassName="bottom-6" zIndexClassName="z-[95]" />
    </div>
  );
};
