import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useStore } from '../context/StoreContext';
import {
  X,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  ShoppingCart,
  Trash2,
  ImagePlus,
  Edit3,
  Ruler,
  Check,
  AlertTriangle,
  Share2,
  Heart,
  Maximize2
} from 'lucide-react';
import { CompressingReader } from '../utils/image';

import { ComboDetailModal } from './ComboDetailModal';
import { anglesOf, allAnglesOfProduct, backOf } from '../utils/sides';
import { isAnimationRemoved } from '../utils/animations';
import { getCategoryById, itemCategoryId } from '../data/categories';
import { resolveProductSizeChart } from '../utils/sizeChart';
import { SizeChartModal } from './SizeChartModal';
import { shareProduct } from '../utils/shareProduct';
import { prewarmProductImage } from '../utils/whatsapp';
import { useFavourites } from '../hooks/useFavourites';
import { useLongPress } from '../hooks/useLongPress';
import { usePinchZoom } from '../hooks/usePinchZoom';
import { HeartBurst } from './HeartBurst';
import { savePendingGuestOrder } from '../utils/viewState';

export const ImageZoomModal: React.FC = () => {
  const {
    zoomedImage,
    setZoomedImage,
    setOrderTargetItem,
    setIsCustomerAuthOpen,
    settings,
    getEffectivePrice,
    getPriceInfo,
    currentScreen,
    activePortal,
    currentCustomer,
    isCustomerAuthenticated,
    isOwnerLoggedIn,
    isServiceLoggedIn,
    replaceProductImage,
    replaceProductBack,
    updateItem,
    deleteProductImage,
    setEditingItem,
    setFloatingGroup,
    groups
  } = useStore();
  const isAuthenticatedOwnerInStore = currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn;
  const isAuthenticatedServiceInStore = currentScreen === 'store' && activePortal === 'service' && isServiceLoggedIn;
  const isOwner = !zoomedImage?.viewOnly && (isAuthenticatedOwnerInStore || isAuthenticatedServiceInStore);
  const canOwnerEdit = !zoomedImage?.viewOnly && isAuthenticatedOwnerInStore;
  const isCustomerView = !isAuthenticatedOwnerInStore && !isAuthenticatedServiceInStore;
  const { isFavourite, toggleFavourite } = useFavourites();
  const [heartBurstKey, setHeartBurstKey] = useState(0);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [angleStep, setAngleStep] = useState(0); // Cycles through available angles on tap (owner mode)
  const [customerFrameIdx, setCustomerFrameIdx] = useState(0); // Smooth tap-through index across all angles (customer mode)
  const [showSizeChart, setShowSizeChart] = useState(false);
  const [stagedDeletedUrls, setStagedDeletedUrls] = useState<string[]>([]);
  const [confirmDeleteUrl, setConfirmDeleteUrl] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);

  // Initialize images list (excluding owner-staged deletions not yet saved)
  const rawImages = (zoomedImage?.images && zoomedImage.images.length > 0)
    ? zoomedImage.images.filter(Boolean)
    : zoomedImage?.url
    ? [zoomedImage.url]
    : [];
  const images = isOwner && stagedDeletedUrls.length > 0
    ? rawImages.filter((u) => !stagedDeletedUrls.includes(u))
    : rawImages;

  const baseImageUrl = images[currentIndex] || images[0] || zoomedImage?.url || '';
  const origIdxForProduct = zoomedImage?.product?.images?.indexOf(baseImageUrl) ?? currentIndex;
  const ownList = Boolean(
    zoomedImage?.product &&
    baseImageUrl &&
    (!zoomedImage.images?.length || (origIdxForProduct >= 0))
  );
  const angles = ownList
    ? anglesOf(zoomedImage?.product, origIdxForProduct >= 0 ? origIdxForProduct : currentIndex, baseImageUrl)
    : (baseImageUrl ? [{ url: baseImageUrl, label: 'Front', kind: 'front' as const }] : []);
  const activeAngleIdx = angles.length > 0 ? angleStep % angles.length : 0;
  const activeAngle = angles[activeAngleIdx] || { url: baseImageUrl, label: 'Front', kind: 'front' as const };

  // Customer view unified angle list: starts on the front image, smooth tap-through across all angles
  const customerFrames = React.useMemo(() => {
    if (zoomedImage?.product) {
      const list = allAnglesOfProduct(zoomedImage.product, images.length > 0 ? images : undefined);
      if (list.length > 0) return list;
    }
    return images.map((url, idx) => ({
      url,
      label: idx === 0 ? 'Front' : `Angle ${idx}`,
      kind: (idx === 0 ? 'front' : 'angle') as 'front' | 'back' | 'angle',
      slideIdx: idx,
      angleIdx: 0
    }));
  }, [zoomedImage?.product, images]);

  const useCustomerAngleMode = !isOwner && customerFrames.length > 0;
  const safeCustomerFrameIdx =
    customerFrames.length > 0 ? ((customerFrameIdx % customerFrames.length) + customerFrames.length) % customerFrames.length : 0;
  const activeCustomerFrame = customerFrames[safeCustomerFrameIdx];
  const activeShareImageUrl =
    (useCustomerAngleMode && activeCustomerFrame?.url) ||
    activeAngle.url ||
    images[currentIndex] ||
    zoomedImage?.product?.imageUrl ||
    '';

  // every new picture starts on its front; preload remaining angles so tap cycling is instant
  useEffect(() => {
    setAngleStep(0);
    const urlsToWarm = useCustomerAngleMode ? customerFrames.map((f) => f.url) : angles.map((a) => a.url);
    urlsToWarm.forEach((url) => {
      if (url) {
        const pre = new Image();
        pre.referrerPolicy = 'no-referrer';
        pre.decoding = 'async';
        pre.src = url;
      }
    });
  }, [currentIndex, zoomedImage?.product?.id]);

  // Prewarm active image blob & product reference code so mobile Share attaches the real photo and code immediately
  useEffect(() => {
    if (activeShareImageUrl || zoomedImage?.product) {
      prewarmProductImage(activeShareImageUrl, zoomedImage?.product);
    }
  }, [activeShareImageUrl, zoomedImage?.product]);

  const MAX_ZOOM = 4.5;
  const swipeCount = useCustomerAngleMode ? customerFrames.length : images.length;

  const cancelLongPressRef = useRef<() => void>(() => {});
  const zoomToPointRef = useRef<(s: number, cx: number, cy: number, animate?: boolean) => void>(() => {});

  const handlePrev = useCallback(
    (e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      if (useCustomerAngleMode) {
        setCustomerFrameIdx((prev) => (prev - 1 + customerFrames.length) % customerFrames.length);
        return;
      }
      setCurrentIndex((prev) => (prev === 0 ? images.length - 1 : prev - 1));
    },
    [useCustomerAngleMode, customerFrames.length, images.length]
  );

  const handleNext = useCallback(
    (e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      if (useCustomerAngleMode) {
        setCustomerFrameIdx((prev) => (prev + 1) % customerFrames.length);
        return;
      }
      setCurrentIndex((prev) => (prev === images.length - 1 ? 0 : prev + 1));
    },
    [useCustomerAngleMode, customerFrames.length, images.length]
  );

  const handleViewportSingleTap = useCallback(
    (clientX: number, clientY: number) => {
      if (useCustomerAngleMode) {
        if (customerFrames.length > 1) {
          setCustomerFrameIdx((prev) => (prev + 1) % customerFrames.length);
          return;
        }
      } else if (angles.length > 1) {
        setAngleStep((prev) => prev + 1);
        return;
      }
      zoomToPointRef.current(2.5, clientX, clientY, true);
    },
    [useCustomerAngleMode, customerFrames.length, angles.length]
  );

  const {
    stageRef: viewportRef,
    contentRef: zoomContentRef,
    zoomLabelRef,
    zoom: scale,
    isZoomed,
    isDragging,
    contentStyle: zoomContentStyle,
    zoomIn: handleZoomIn,
    zoomOut: handleZoomOut,
    resetZoom: resetPinchZoom,
    zoomToPoint
  } = usePinchZoom<HTMLDivElement, HTMLDivElement>({
    maxScale: MAX_ZOOM,
    doubleTapScale: 2.5,
    pinchGain: 1.18,
    enableHorizontalSwipe: swipeCount > 1,
    preferSingleTapAt1x: true,
    onSingleTap: handleViewportSingleTap,
    onSwipe: (dir) => {
      if (dir === 1) handleNext();
      else handlePrev();
    },
    onGestureStart: () => {
      cancelLongPressRef.current();
    },
    resetKey: `${zoomedImage?.product?.id || zoomedImage?.url || ''}:${currentIndex}:${safeCustomerFrameIdx}:${angleStep}`
  });
  zoomToPointRef.current = zoomToPoint;

  const resetZoom = useCallback(() => {
    resetPinchZoom(true);
  }, [resetPinchZoom]);

  // Reset state when a new zoomedImage is passed (always land on the front image of the clicked slide)
  useEffect(() => {
    if (zoomedImage) {
      resetPinchZoom(false);
      setShowSizeChart(false);
      setStagedDeletedUrls([]);
      setConfirmDeleteUrl(null);
      setSaveSuccess(false);
      setShareNote(null);
      const initIdx = typeof zoomedImage.currentIndex === 'number' ? zoomedImage.currentIndex : 0;
      const initTotal = (zoomedImage.images && zoomedImage.images.length > 0) ? zoomedImage.images.filter(Boolean).length : 1;
      const clampedSlide = Math.max(0, Math.min(initIdx, initTotal - 1));
      setCurrentIndex(clampedSlide);
      if (zoomedImage.product) {
        const list = allAnglesOfProduct(
          zoomedImage.product,
          zoomedImage.images && zoomedImage.images.length > 0 ? zoomedImage.images.filter(Boolean) : undefined
        );
        const frontMatch = list.findIndex((f) => f.slideIdx === clampedSlide && f.angleIdx === 0);
        setCustomerFrameIdx(frontMatch >= 0 ? frontMatch : 0);
      } else {
        setCustomerFrameIdx(clampedSlide);
      }
    }
  }, [zoomedImage, resetPinchZoom]);

  const handleSelectIndex = (idx: number) => {
    resetPinchZoom(false);
    setCurrentIndex(idx);
  };

  const handleClose = useCallback(() => {
    resetPinchZoom(false);
    setStagedDeletedUrls([]);
    setConfirmDeleteUrl(null);
    setSaveSuccess(false);
    setZoomedImage(null);
  }, [resetPinchZoom, setZoomedImage]);

  const canOpenFullView = Boolean(zoomedImage?.product && isCustomerView && !zoomedImage.viewOnly);

  const handleOpenFullView = useCallback(() => {
    if (!zoomedImage?.product || !canOpenFullView) return;
    const targetProd = zoomedImage.product;
    const targetSlideIdx = useCustomerAngleMode && activeCustomerFrame ? activeCustomerFrame.slideIdx : currentIndex;
    const targetFrameIdx = useCustomerAngleMode ? safeCustomerFrameIdx : undefined;
    handleClose();
    window.dispatchEvent(
      new CustomEvent('np-open-full-view', {
        detail: {
          productId: targetProd.id,
          initialImageIndex: targetSlideIdx,
          initialFrameIndex: targetFrameIdx
        }
      })
    );
  }, [zoomedImage?.product, canOpenFullView, useCustomerAngleMode, activeCustomerFrame, currentIndex, safeCustomerFrameIdx, handleClose]);

  const {
    holdingKey: viewerHoldingKey,
    getHandlers: getViewerLongPressHandlers,
    cancel: cancelViewerLongPress
  } = useLongPress<'viewer'>(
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
  const viewerLongPressHandlers = getViewerLongPressHandlers('viewer');

  // Stage confirmed photo deletion locally; only applied when owner clicks Save
  const handleOwnerDeleteCurrentImage = (targetUrl?: string) => {
    if (!zoomedImage?.product) return;
    const urlToDelete = targetUrl || images[currentIndex] || zoomedImage.url;
    if (!urlToDelete) return;
    setStagedDeletedUrls((prev) => (prev.includes(urlToDelete) ? prev : [...prev, urlToDelete]));
    setConfirmDeleteUrl(null);
    setSaveSuccess(false);
    setCurrentIndex((prev) => Math.max(0, Math.min(prev, Math.max(0, images.length - 2))));
  };

  const handleOwnerSaveDeletes = () => {
    if (!zoomedImage?.product || stagedDeletedUrls.length === 0) return;
    const urlsToDelete = [...stagedDeletedUrls];
    setStagedDeletedUrls([]);
    setConfirmDeleteUrl(null);
    for (const url of urlsToDelete) {
      deleteProductImage(zoomedImage.product.id, url);
    }
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2000);
  };

  const handleOwnerEditProduct = () => {
    if (!zoomedImage?.product) return;
    const targetProduct = zoomedImage.product;
    handleClose();
    setFloatingGroup(null);
    setEditingItem(targetProduct);
  };

  // Determine if this image is part of a grouped product or an individual product
  const parentGroup = React.useMemo(() => {
    if (!zoomedImage?.product) return null;
    const cleanId = String(zoomedImage.product.id).trim();
    return groups.find(
      (g) =>
        (zoomedImage.product?.groupId && g.id === zoomedImage.product.groupId) ||
        (Array.isArray(g.items) && g.items.some((it) => it && String(it.id).trim() === cleanId))
    );
  }, [groups, zoomedImage?.product]);

  const handleOwnerReplacePhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !zoomedImage?.product) return;

    setIsUploading(true);
    const reader = new CompressingReader();
    reader.onload = (loadEvt) => {
      const newUrl = loadEvt.target?.result as string;
      if (newUrl && zoomedImage.product) {
        const prod = zoomedImage.product;
        const currentUrl = images[currentIndex] || zoomedImage.url || prod.imageUrl;
        if (activeAngle.kind === 'back' && backOf(prod, currentIndex)) {
          replaceProductBack(prod.id, currentIndex, newUrl); // looking at the back: the new photo becomes the back
        } else if (activeAngle.kind === 'angle') {
          const hasBackForIdx = Boolean(backOf(prod, currentIndex));
          const extraIdx = activeAngleIdx - (hasBackForIdx ? 2 : 1);
          const count = Math.max(1, Array.isArray(prod.images) ? prod.images.length : 1, currentIndex + 1);
          const nextExtra: string[][] = Array.from({ length: count }, (_, i) =>
            Array.isArray(prod.extraAngles?.[i]) ? [...prod.extraAngles![i]] : []
          );
          if (extraIdx >= 0 && extraIdx < nextExtra[currentIndex].length) {
            nextExtra[currentIndex][extraIdx] = newUrl;
            updateItem(prod.id, { extraAngles: nextExtra });
            setZoomedImage({
              ...zoomedImage,
              currentIndex,
              product: { ...prod, extraAngles: nextExtra }
            });
          }
        } else {
          replaceProductImage(prod.id, currentUrl, newUrl);
        }
      }
      setIsUploading(false);
    };
    reader.onerror = () => {
      setIsUploading(false);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  useEffect(() => {
    if (!zoomedImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomedImage, handleClose]);

  if (!zoomedImage || (rawImages.length === 0)) return null;
  // A combo opens its own view: main picture + total on top, every part with its price underneath
  if (zoomedImage.product && Array.isArray(zoomedImage.product.comboParts) && zoomedImage.product.comboParts.length > 0 && !zoomedImage.viewOnly) {
    return (
      <ComboDetailModal
        product={zoomedImage.product}
        initialPartIndex={zoomedImage.initialComboPartIndex}
        onClose={() => setZoomedImage(null)}
      />
    );
  }

  const backUrl = images.length > 0 ? backOf(zoomedImage.product, origIdxForProduct >= 0 ? origIdxForProduct : currentIndex) : undefined;
  const noFlipMotion = isAnimationRemoved(settings, 'productAutoFlip') || isAnimationRemoved(settings, 'pageTransitions');
  const product = zoomedImage.product;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={zoomedImage.title || product?.name || 'Product Details'}
      onClick={handleClose}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 backdrop-blur-sm p-2 sm:p-4 animate-in fade-in duration-150 cursor-pointer"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative max-w-2xl w-full bg-white dark:bg-slate-900 rounded-2xl overflow-hidden shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col cursor-default max-h-[92dvh]"
      >
        {/* Top Control Bar with Adaptive Title, Counter, Full-Screen, Heart Wishlist & Zoom Controls */}
        <div className="w-full flex items-center justify-between px-3 pt-2.5 pb-2 sm:px-4 sm:pt-3.5 sm:pb-2.5 border-b border-slate-200 dark:border-slate-800 shrink-0 gap-1.5 sm:gap-2">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <h3 className="font-bold text-xs sm:text-base text-slate-900 dark:text-slate-100 truncate">
              {zoomedImage.title || product?.name || 'Product Details'}
            </h3>
            {useCustomerAngleMode ? (
              customerFrames.length > 1 ? (
                <span className="text-[11px] sm:text-xs font-mono font-semibold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                  {safeCustomerFrameIdx + 1}/{customerFrames.length}
                </span>
              ) : null
            ) : images.length > 1 ? (
              <span className="text-[11px] sm:text-xs font-mono font-semibold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                {currentIndex + 1}/{images.length}
              </span>
            ) : angles.length > 1 ? (
              <span className="text-[11px] sm:text-xs font-mono font-semibold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                {activeAngleIdx + 1}/{angles.length}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
            {/* Heart Wishlist Button in Designated Card Header Area (logged-in customers only) */}
            {product && !isOwner && isCustomerAuthenticated && (() => {
              const saved = isFavourite(product.id);
              return (
                <button
                  type="button"
                  data-testid="zoom-modal-heart-btn"
                  aria-pressed={saved}
                  aria-label={saved ? `Remove ${product.name} from favourites` : `Add ${product.name} to favourites`}
                  title={saved ? 'Remove from favourites' : 'Save to favourites'}
                  onClick={() => {
                    const willSave = !saved;
                    const pInfo = getPriceInfo(product);
                    toggleFavourite(product.id, pInfo.price);
                    if (willSave) setHeartBurstKey((k) => k + 1);
                  }}
                  onAnimationEnd={(e) => {
                    if (e.animationName === 'npHeartPop') {
                      setHeartBurstKey(0);
                    }
                  }}
                  className={`relative w-7 h-7 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-lg border cursor-pointer transition-all active:scale-90 shrink-0 ${
                    saved
                      ? 'bg-red-50 dark:bg-red-950/60 border-red-200 dark:border-red-800/80 text-red-500'
                      : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border-transparent text-slate-700 dark:text-slate-300 hover:text-red-500'
                  }`}
                >
                  {heartBurstKey > 0 && <HeartBurst burstKey={heartBurstKey} tone="rose" />}
                  <Heart
                    size={14}
                    strokeWidth={2.25}
                    className={`${saved ? 'fill-red-500 text-red-500' : ''} ${
                      heartBurstKey > 0 && saved ? 'np-heart-pop' : ''
                    }`}
                  />
                </button>
              );
            })()}

            {/* Full-Screen Button relocated to the Product Card View Header */}
            {canOpenFullView && (
              <button
                type="button"
                data-testid="zoom-modal-full-view-btn"
                onClick={handleOpenFullView}
                className="w-7 h-7 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer transition-all active:scale-90 shrink-0"
                title="Open full-screen view (all angles)"
                aria-label="Open full-screen product view"
              >
                <Maximize2 size={14} strokeWidth={2.25} />
              </button>
            )}

            {/* Zoom Controls */}
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={!isZoomed}
              className={`w-7 h-7 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-lg cursor-pointer transition-colors shrink-0 ${
                !isZoomed
                  ? 'opacity-40 bg-slate-100 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                  : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300'
              }`}
              title="Zoom Out"
              aria-label="Zoom Out"
            >
              <ZoomOut size={14} />
            </button>
            <button
              type="button"
              onClick={resetZoom}
              className={`w-7 h-7 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-lg cursor-pointer transition-colors shrink-0 ${
                isZoomed
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 font-bold'
                  : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300'
              }`}
              title="Reset Zoom (1x)"
              aria-label="Reset Scale"
            >
              <RotateCcw size={14} />
            </button>
            <button
              type="button"
              onClick={handleZoomIn}
              disabled={scale >= MAX_ZOOM - 0.05}
              className={`w-7 h-7 sm:w-8 sm:h-8 inline-flex items-center justify-center rounded-lg cursor-pointer transition-colors shrink-0 ${
                scale >= MAX_ZOOM - 0.05
                  ? 'opacity-40 bg-slate-100 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                  : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300'
              }`}
              title="Zoom In"
              aria-label="Zoom In"
            >
              <ZoomIn size={14} />
            </button>

            {isZoomed && (
              <span
                ref={zoomLabelRef}
                className="hidden xs:inline text-[11px] font-mono font-bold tabular-nums px-1 text-sky-700 dark:text-sky-300 shrink-0"
              >
                {Math.round(scale * 100)}%
              </span>
            )}

            <button
              type="button"
              onClick={handleClose}
              className="w-7 h-7 sm:w-8 sm:h-8 ml-0.5 inline-flex items-center justify-center bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer transition-colors shrink-0"
              aria-label="Close Gallery"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Scrollable Body: Image Viewport, Owner Filmstrip, Prompts & Action Footer */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 pb-4 sm:px-4 sm:pb-4">
        {/* Scalable Image Viewport (120fps GPU pinch zoom; initial view displays only the front image; tap glides through angles; brief hold opens full-screen) */}
        <div
          ref={viewportRef}
          onPointerDown={viewerLongPressHandlers.onPointerDown}
          onPointerMove={viewerLongPressHandlers.onPointerMove}
          onPointerUp={viewerLongPressHandlers.onPointerUp}
          onPointerCancel={viewerLongPressHandlers.onPointerCancel}
          onPointerLeave={viewerLongPressHandlers.onPointerLeave}
          onClickCapture={viewerLongPressHandlers.onClickCapture}
          onContextMenu={viewerLongPressHandlers.onContextMenu}
          className={`relative w-full h-[min(320px,46dvh)] sm:h-[min(430px,50dvh)] shrink-0 overflow-hidden flex items-center justify-center p-2 bg-slate-50 dark:bg-slate-950/70 border rounded-xl my-2.5 select-none transition-[transform,box-shadow,border-color] duration-200 ${
            viewerHoldingKey === 'viewer'
              ? 'scale-[0.985] border-[#1d6eed] ring-2 ring-[#1d6eed]/45'
              : 'border-slate-200/80 dark:border-slate-800'
          } ${
            isZoomed
              ? isDragging
                ? 'cursor-grabbing'
                : 'cursor-grab'
              : (useCustomerAngleMode ? customerFrames.length > 1 : angles.length > 1)
              ? 'cursor-pointer'
              : 'cursor-zoom-in'
          }`}
          style={{ touchAction: isZoomed ? 'none' : 'pan-y' }}
        >
          {images.length === 0 ? (
            <div className="text-center p-6 space-y-2">
              <Trash2 size={28} className="mx-auto text-rose-500" />
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                Marked for deletion
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click <span className="font-bold text-emerald-600 dark:text-emerald-400">Save Changes</span> below to apply deletion, or <span className="font-bold">×</span> to cancel.
              </p>
            </div>
          ) : (
            <div
              ref={zoomContentRef}
              className="relative w-full h-full flex items-center justify-center"
              style={zoomContentStyle}
            >
              {(useCustomerAngleMode ? customerFrames : angles).map((frame, fIdx) => {
                const isActiveFrame = useCustomerAngleMode
                  ? fIdx === safeCustomerFrameIdx
                  : fIdx === activeAngleIdx;
                return (
                  <img
                    key={`${frame.url}-${fIdx}`}
                    loading={isActiveFrame || fIdx === 0 ? 'eager' : 'lazy'}
                    decoding="async"
                    src={frame.url}
                    data-testid={isActiveFrame ? 'viewer-img' : undefined}
                    alt={`${zoomedImage.title || product?.name || 'Product'} ${fIdx + 1}`}
                    referrerPolicy="no-referrer"
                    draggable={false}
                    className={`absolute inset-0 m-auto w-full h-full max-w-full max-h-full object-contain select-none pointer-events-none ${
                      noFlipMotion
                        ? isActiveFrame
                          ? 'opacity-100 z-10'
                          : 'opacity-0 z-0'
                        : `transition-[opacity,transform] duration-300 ease-out will-change-[opacity,transform] ${
                            isActiveFrame
                              ? 'opacity-100 scale-100 z-10'
                              : 'opacity-0 scale-[0.985] z-0'
                          }`
                    }`}
                    onError={(e) => {
                      (e.target as HTMLImageElement).style.opacity = '0.4';
                    }}
                  />
                );
              })}
            </div>
          )}

          {((useCustomerAngleMode && customerFrames.length > 1) || (!useCustomerAngleMode && images.length > 1)) && !isZoomed && (
            <button
              type="button"
              onClick={handlePrev}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-black/50 hover:bg-black/75 text-white flex items-center justify-center backdrop-blur-xs transition-transform active:scale-90 cursor-pointer shadow-md z-20"
              title="Previous Photo"
              aria-label="Previous Photo"
            >
              <ChevronLeft size={19} strokeWidth={2.5} />
            </button>
          )}

          {((useCustomerAngleMode && customerFrames.length > 1) || (!useCustomerAngleMode && images.length > 1)) && !isZoomed && (
            <button
              type="button"
              onClick={handleNext}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-black/50 hover:bg-black/75 text-white flex items-center justify-center backdrop-blur-xs transition-transform active:scale-90 cursor-pointer shadow-md z-20"
              title="Next Photo"
              aria-label="Next Photo"
            >
              <ChevronRight size={19} strokeWidth={2.5} />
            </button>
          )}

          {/* Minimal dot indicator inside viewport for smooth tap-through angle cycling (no extra angle thumbnails or text labels) */}
          {useCustomerAngleMode && customerFrames.length > 1 && !isZoomed && (
            <div
              data-no-pinch="true"
              onClick={(e) => e.stopPropagation()}
              className="absolute bottom-2 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900/55 backdrop-blur-xs"
            >
              {customerFrames.map((_, dotIdx) => {
                const isDotActive = dotIdx === safeCustomerFrameIdx;
                return (
                  <button
                    key={dotIdx}
                    type="button"
                    aria-label={`View photo ${dotIdx + 1}`}
                    onClick={() => {
                      resetZoom();
                      setCustomerFrameIdx(dotIdx);
                    }}
                    className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${
                      isDotActive ? 'w-4 bg-white' : 'w-1.5 bg-white/50 hover:bg-white/80'
                    }`}
                  />
                );
              })}
            </div>
          )}
        </div>

        {/* Owner-Only Thumbnail Filmstrip for Managing Product Photos */}
        {isOwner && images.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto py-1 px-0.5 no-scrollbar shrink-0">
            {images.map((imgUrl, idx) => {
              const isSelected = idx === currentIndex;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleSelectIndex(idx)}
                  className={`relative w-14 h-14 sm:w-16 sm:h-16 rounded-lg overflow-hidden shrink-0 border-2 transition-all cursor-pointer p-0.5 bg-slate-100 dark:bg-slate-800 ${
                    isSelected
                      ? 'border-[#009b86] ring-2 ring-[#009b86]/25'
                      : 'border-slate-200 dark:border-slate-700 opacity-70 hover:opacity-100'
                  }`}
                  title={`View image ${idx + 1}`}
                >
                  <img loading="lazy" decoding="async"
                    src={imgUrl}
                    alt={`Thumbnail ${idx + 1}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain"
                  />
                </button>
              );
            })}
          </div>
        )}

        {/* Owner Confirmation Prompt for Photo Deletion */}
        {isOwner && confirmDeleteUrl && (
          <div className="mt-2 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 animate-in fade-in shrink-0">
            <div className="flex items-start gap-2 text-xs text-rose-900 dark:text-rose-200">
              <AlertTriangle size={15} className="text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <p className="font-semibold leading-snug">
                {images.length <= 1
                  ? 'Confirm deleting this last photo? Click Save Changes afterward to delete the product.'
                  : 'Confirm deleting this photo? Click Save Changes afterward to apply.'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0 justify-end">
              <button
                type="button"
                onClick={() => setConfirmDeleteUrl(null)}
                className="min-h-8 px-3 py-1 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="zoom-delete-confirm-btn"
                onClick={() => handleOwnerDeleteCurrentImage(confirmDeleteUrl)}
                className="min-h-8 px-3 py-1 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer flex items-center gap-1"
              >
                <Check size={13} />
                <span>Confirm</span>
              </button>
            </div>
          </div>
        )}

        {/* Owner Pending Deletion Banner */}
        {isOwner && stagedDeletedUrls.length > 0 && (
          <div className="mt-2 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-semibold text-amber-900 dark:text-amber-200 shrink-0 tabular-nums">
            {stagedDeletedUrls.length} photo deletion{stagedDeletedUrls.length === 1 ? '' : 's'} pending — save to apply, or × to cancel.
          </div>
        )}

        {/* Clean Structured Footer: Price Summary + Customer or Owner Controls */}
        {product && (() => {
          const priceInfo = getPriceInfo(product);
          const hasPendingSave = stagedDeletedUrls.length > 0 || saveSuccess;
          const canDeleteOrReplace = images.length > 0;
          return (
            <div className="pt-3 mt-1 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shrink-0">
              {/* Price Context */}
              <div className="flex items-baseline justify-between sm:block gap-2 min-w-0">
                <div>
                  <span className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Price
                  </span>
                  <div className="flex items-baseline gap-2">
                    <span className="text-lg font-extrabold font-mono tabular-nums text-[#009b86] dark:text-[#00c4aa]">
                      Rs. {priceInfo.price.toLocaleString()}
                    </span>
                    {priceInfo.onSale && (
                      <span className="text-xs font-mono tabular-nums line-through text-slate-400">
                        Rs. {product.price.toLocaleString()}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Customer: Size Guide + Order */}
              {isCustomerView && (() => {
                const resolvedChart = resolveProductSizeChart(
                  product,
                  getCategoryById(itemCategoryId(product))?.name
                );
                return (
                  <div className="flex items-center flex-wrap gap-2 w-full sm:w-auto shrink-0">
                    {shareNote && (
                      <span role="status" className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 mr-1">
                        {shareNote}
                      </span>
                    )}
                    {!zoomedImage.viewOnly && (
                      <button
                        type="button"
                        data-testid="zoom-modal-share-btn"
                        onClick={async () => {
                          const allProducts = groups.flatMap((g) => g.items || []);
                          const senderCustomerName =
                            isCustomerAuthenticated && currentScreen === 'store' && activePortal === 'customer'
                              ? currentCustomer?.name
                              : undefined;
                          const res = await shareProduct(product, priceInfo.price, settings?.shopName, allProducts, {
                            selectedImageUrl: activeShareImageUrl,
                            shopLogoUrl: settings?.logoUrl,
                            customerName: senderCustomerName
                          });
                          if (res === 'copied') setShareNote('Product link copied');
                          else if (res === 'whatsapp') setShareNote('Opening WhatsApp...');
                          else if (res === 'failed') setShareNote('Could not share');
                          else return;
                          window.setTimeout(() => setShareNote(null), 2400);
                        }}
                        className="min-h-10 py-2 px-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 font-semibold text-xs sm:text-sm rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                        aria-label="Share product"
                      >
                        <Share2 size={14} aria-hidden="true" />
                        <span>Share</span>
                      </button>
                    )}
                    {resolvedChart && (
                      <>
                        <button
                          type="button"
                          onClick={() => setShowSizeChart(true)}
                          className="flex-1 sm:flex-none min-h-10 py-2 px-3.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 font-semibold text-xs sm:text-sm rounded-xl flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Ruler size={14} aria-hidden="true" />
                          <span>Size Guide</span>
                        </button>
                        {showSizeChart && (
                          <SizeChartModal
                            title={zoomedImage.title || product.name}
                            chart={resolvedChart.chart}
                            audience={resolvedChart.audience}
                            audienceLabel={resolvedChart.audienceLabel}
                            garmentType={resolvedChart.garmentType}
                            garmentLabel={resolvedChart.garmentLabel}
                            isAuto={resolvedChart.isAuto}
                            availableSizes={product.availableSizes}
                            onClose={() => setShowSizeChart(false)}
                          />
                        )}
                      </>
                    )}
                    {product?.isOutOfStock ? (
                      <div className="flex-1 sm:flex-none min-h-10 py-2 px-4 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-semibold text-xs sm:text-sm rounded-xl flex items-center justify-center">
                        <span>Out of Stock</span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          const activeSlideIdx = useCustomerAngleMode && activeCustomerFrame ? activeCustomerFrame.slideIdx : currentIndex;
                          const selectedChoiceImage =
                            images[activeSlideIdx] ||
                            images[currentIndex] ||
                            (product.imageUrl && product.imageUrl.trim()) ||
                            (Array.isArray(product.images) && product.images.length > 0 && product.images[0] ? product.images[0].trim() : '') ||
                            product.imageUrl;
                          if (!isCustomerAuthenticated || currentScreen !== 'store' || activePortal !== 'customer') {
                            savePendingGuestOrder({
                              productId: product.id,
                              selectedImageUrl: selectedChoiceImage
                            });
                            handleClose();
                            setIsCustomerAuthOpen(true);
                            return;
                          }
                          handleClose();
                          setOrderTargetItem({
                            ...product,
                            imageUrl: selectedChoiceImage,
                            selectedImageUrl: selectedChoiceImage
                          });
                        }}
                        className="flex-1 sm:flex-none min-h-10 py-2 px-5 bg-[#1d6eed] hover:bg-[#1558c7] text-white font-semibold text-xs sm:text-sm rounded-xl flex items-center justify-center gap-1.5 transition-transform active:scale-[0.98] cursor-pointer whitespace-nowrap"
                      >
                        <ShoppingCart size={15} />
                        <span>Order</span>
                      </button>
                    )}
                  </div>
                );
              })()}

              {/* Owner / Manager Edit Section: Clean 2-Column Mobile Grid / Single-Row Desktop Bar */}
              {isOwner && (
                <div className="w-full sm:w-auto flex flex-col gap-2 min-w-0">
                  <div
                    className={`grid gap-2 sm:flex sm:items-center ${
                      canOwnerEdit && canDeleteOrReplace ? 'grid-cols-2' : 'grid-cols-1'
                    }`}
                  >
                    {canOwnerEdit && (
                      <button
                        type="button"
                        onClick={handleOwnerEditProduct}
                        data-testid="zoom-modal-edit-btn"
                        className="min-w-0 min-h-10 px-2.5 sm:px-3.5 py-2 bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 active:scale-[0.98] text-white font-semibold text-xs rounded-xl inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                        title="Edit product details"
                      >
                        <Edit3 size={14} className="shrink-0" />
                        <span className="truncate">Edit Product</span>
                      </button>
                    )}

                    {canDeleteOrReplace && (
                      backUrl ? (
                        <label
                          data-testid="viewer-delete-replace"
                          className="min-w-0 min-h-10 px-2.5 sm:px-3.5 py-2 border border-rose-200 dark:border-rose-800/80 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-950/70 active:scale-[0.98] text-rose-700 dark:text-rose-300 font-semibold text-xs rounded-xl inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                          title="Replace this photo with a new one"
                        >
                          <ImagePlus size={14} className="shrink-0" />
                          <span className="truncate">Replace Photo</span>
                          <input type="file" accept="image/*" onChange={handleOwnerReplacePhoto} className="hidden" disabled={isUploading} />
                        </label>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteUrl(images[currentIndex] || zoomedImage.url)}
                          className="min-w-0 min-h-10 px-2.5 sm:px-3.5 py-2 border border-rose-200 dark:border-rose-800/80 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-950/70 active:scale-[0.98] text-rose-700 dark:text-rose-300 font-semibold text-xs rounded-xl inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                          title="Delete this photo"
                        >
                          <Trash2 size={14} className="shrink-0" />
                          <span className="truncate">Delete Photo</span>
                        </button>
                      )
                    )}
                  </div>

                  {hasPendingSave && (
                    <button
                      type="button"
                      disabled={stagedDeletedUrls.length === 0}
                      onClick={handleOwnerSaveDeletes}
                      data-testid="zoom-modal-save-btn"
                      className={`w-full sm:w-auto min-h-10 px-4 py-2 font-semibold text-xs rounded-xl inline-flex items-center justify-center gap-1.5 transition-all whitespace-nowrap ${
                        stagedDeletedUrls.length > 0
                          ? 'bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white cursor-pointer'
                          : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                      }`}
                      title={stagedDeletedUrls.length > 0 ? 'Apply staged deletions' : 'Saved'}
                    >
                      <Check size={14} />
                      <span>{saveSuccess ? 'Saved' : `Save Changes (${stagedDeletedUrls.length})`}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })()}
        </div>
      </div>
    </div>
  );
};
