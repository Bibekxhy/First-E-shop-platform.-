import React, { useState, useRef, useEffect } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { ProductItem } from '../types/store';
import { allAnglesOfProduct } from '../utils/sides';
import { useIntersectionLazyLoad } from '../hooks/useIntersectionLazyLoad';
import { LazyProductImage } from './LazyProductImage';
import { warmSingleImageUrl } from '../utils/imageLoadQueue';
import { isRateLimited } from '../utils/rateLimitBackoff';
import { toOptimizedImgUrl, type ThumbWidth } from '../utils/thumbUrl';

// Slow, smooth optical mix / morph timing: 2.4s gentle sine dissolve; Front rests 4.6s, angles/next items pause 3.6s.
const MIX_MS = 2400;
const MANUAL_MIX_MS = 520;
const HOLD_FRONT_MS = 4600;
const HOLD_ANGLE_MS = 3600;
const MIX_EASE = 'cubic-bezier(0.37, 0, 0.63, 1)';

interface ProductCardImageGalleryProps {
  product: ProductItem;
  imagesOverride?: string[];
  onOpenGallery?: (initialIndex: number) => void;
  onImageChange?: (index: number, imageUrl: string) => void;
  aspectRatioClassName?: string;
  className?: string;
  showZoomButton?: boolean;
  /** Let a swipe over the picture change the sub-category instead of the picture (small cards in 3-4 column view). */
  disableSwipe?: boolean;
  /** Shop view: seamlessly mixes/transforms across product photos, back views & plus angles. */
  autoFlip?: boolean;
  /** Defer loading product images until the card approaches the viewport via IntersectionObserver. */
  lazyLoad?: boolean;
  /** Optional browser fetch priority hint once the image enters the viewport. */
  fetchPriority?: 'high' | 'low' | 'auto';
  /** Server-side WebP thumbnail width for grid cards (default: 480). */
  thumbWidth?: ThumbWidth;
}

export const ProductCardImageGallery: React.FC<ProductCardImageGalleryProps> = ({
  product,
  imagesOverride,
  onOpenGallery,
  onImageChange,
  aspectRatioClassName = 'aspect-[4/3] sm:aspect-square',
  className = '',
  disableSwipe = false,
  autoFlip = false,
  lazyLoad = true,
  fetchPriority = 'auto',
  thumbWidth = 480
}) => {
  // Extract all valid images for this product, with optional group imagesOverride
  const images = (Array.isArray(imagesOverride) && imagesOverride.length > 0)
    ? imagesOverride.filter(Boolean)
    : (Array.isArray(product.images) && product.images.length > 0)
    ? product.images.filter(Boolean)
    : product.imageUrl
    ? [product.imageUrl]
    : [];

  const [currentIndex, setCurrentIndex] = useState(0);

  // ---- smooth auto-mix across ALL grouped slides & angles (Slide 1 Front -> Back -> Slide 2 Front -> Back -> ...) ----
  const currentImageUrl = images[currentIndex] || images[0] || '';
  const playlist = React.useMemo(
    () => allAnglesOfProduct(product, imagesOverride),
    [
      product.id,
      product.imageUrl,
      // eslint-disable-next-line react-hooks/exhaustive-deps
      JSON.stringify(product.images || []),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      JSON.stringify(product.backImages || []),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      JSON.stringify(product.extraAngles || []),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      JSON.stringify(imagesOverride || [])
    ]
  );
  const hasAutoSequence = playlist.length > 1;
  const playlistKey = playlist.map((f) => `${f.slideIdx}:${f.kind}:${f.url}`).join('|');

  const [mixStep, setMixStep] = useState(0);
  const [activePlaylistIdx, setActivePlaylistIdx] = useState(0);
  const [layerAIdx, setLayerAIdx] = useState(0);
  const [layerBIdx, setLayerBIdx] = useState(1);
  const [mixDurationMs, setMixDurationMs] = useState(MIX_MS);
  const [isMixTransitionActive, setIsMixTransitionActive] = useState(false);
  const [playbackSeed, setPlaybackSeed] = useState(0);

  const [layerBReady, setLayerBReady] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const isLazyInView = useIntersectionLazyLoad(rootRef, {
    enabled: lazyLoad,
    rootMargin: '380px 0px',
    threshold: 0.01
  });
  const shouldLoadImages = !lazyLoad || isLazyInView;

  const visibleRef = useRef(!lazyLoad);
  const heldRef = useRef(false); // a finger is on the card: pause auto-mix while touching
  const heldUntilRef = useRef(0);
  const mixStepRef = useRef(0);
  const activePlaylistIdxRef = useRef(0);
  const manualBufferTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onImageChangeRef = useRef(onImageChange);
  onImageChangeRef.current = onImageChange;

  useEffect(() => {
    const el = rootRef.current;
    if (!autoFlip || !hasAutoSequence || !el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const vh = window.innerHeight || 800;
      const vw = window.innerWidth || 400;
      visibleRef.current = rect.bottom > 0 && rect.top < vh && rect.right > 0 && rect.left < vw;
    }
    if (typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => { visibleRef.current = entries.some((e) => e.isIntersecting); },
      { threshold: 0.1 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [autoFlip, hasAutoSequence]);

  // Reset mix buffers only when product or playlist structure changes (not on manual slide jumps)
  useEffect(() => {
    if (manualBufferTimerRef.current) clearTimeout(manualBufferTimerRef.current);
    mixStepRef.current = 0;
    activePlaylistIdxRef.current = 0;
    setMixStep(0);
    setActivePlaylistIdx(0);
    setLayerAIdx(0);
    setLayerBIdx(playlist.length > 1 ? 1 : 0);
    setLayerBReady(false);
    setMixDurationMs(MIX_MS);
    setIsMixTransitionActive(false);
  }, [product.id, playlistKey]);

  useEffect(() => {
    if (!autoFlip || !shouldLoadImages || playlist.length <= 1) return;

    let alive = true;
    let stepTimer: ReturnType<typeof setTimeout> | undefined;
    let slideSyncTimer: ReturnType<typeof setTimeout> | undefined;
    let bufferTimer: ReturnType<typeof setTimeout> | undefined;
    let willChangeTimer: ReturnType<typeof setTimeout> | undefined;
    let cancelWarm: (() => void) | undefined;
    const count = playlist.length;

    const scheduleStep = (nextStep: number, targetPlaylistIdx: number, waitMs: number) => {
      stepTimer = setTimeout(() => {
        if (!alive) return;
        const now = Date.now();
        if (heldRef.current || now < heldUntilRef.current || !visibleRef.current || document.hidden || isRateLimited()) {
          const retryMs = now < heldUntilRef.current ? Math.max(400, heldUntilRef.current - now + 80) : 1200;
          scheduleStep(nextStep, targetPlaylistIdx, retryMs);
          return;
        }
        const safeIdx = ((targetPlaylistIdx % count) + count) % count;
        const nextFrame = playlist[safeIdx];
        const prevFrame = playlist[activePlaylistIdxRef.current % count];

        setLayerBReady(true);

        // Ensure the incoming hidden layer holds the exact target frame before mixing in
        if (nextStep % 2 === 1) {
          setLayerBIdx(safeIdx);
        } else {
          setLayerAIdx(safeIdx);
        }

        mixStepRef.current = nextStep;
        activePlaylistIdxRef.current = safeIdx;
        setMixDurationMs(MIX_MS);
        setIsMixTransitionActive(true);
        setMixStep(nextStep);
        setActivePlaylistIdx(safeIdx);

        // Sync active slide counter (e.g. 1/3 -> 2/3) & dots cleanly at the 50% optical blend midpoint
        if (nextFrame && (!prevFrame || nextFrame.slideIdx !== prevFrame.slideIdx)) {
          slideSyncTimer = setTimeout(() => {
            if (!alive) return;
            setCurrentIndex(nextFrame.slideIdx);
            const slideUrl = images[nextFrame.slideIdx];
            if (slideUrl) onImageChangeRef.current?.(nextFrame.slideIdx, slideUrl);
          }, Math.round(MIX_MS * 0.5));
        }

        if (willChangeTimer) clearTimeout(willChangeTimer);
        willChangeTimer = setTimeout(() => {
          if (alive) setIsMixTransitionActive(false);
        }, MIX_MS + 180);

        // After the outgoing layer finishes dissolving to opacity 0, quietly warm only the single next frame
        bufferTimer = setTimeout(() => {
          if (!alive) return;
          const upcomingIdx = (safeIdx + 1) % count;
          const upcomingFrame = playlist[upcomingIdx];
          if (upcomingFrame?.url && visibleRef.current && !isRateLimited()) {
            cancelWarm?.();
            cancelWarm = warmSingleImageUrl(toOptimizedImgUrl(upcomingFrame.url, thumbWidth));
          }
          if (nextStep % 2 === 1) {
            setLayerAIdx(upcomingIdx);
          } else {
            setLayerBIdx(upcomingIdx);
          }
        }, MIX_MS + 140);

        const landedOnFront = nextFrame?.kind === 'front';
        scheduleStep(
          nextStep + 1,
          (safeIdx + 1) % count,
          MIX_MS + 160 + (landedOnFront ? HOLD_FRONT_MS : HOLD_ANGLE_MS)
        );
      }, waitMs);
    };

    const startStep = mixStepRef.current + 1;
    const startIdx = (activePlaylistIdxRef.current + 1) % count;
    const initialWait = playbackSeed > 0 ? HOLD_FRONT_MS : 3200 + Math.random() * 2000;
    scheduleStep(startStep, startIdx, initialWait);
    return () => {
      alive = false;
      cancelWarm?.();
      if (stepTimer) clearTimeout(stepTimer);
      if (slideSyncTimer) clearTimeout(slideSyncTimer);
      if (bufferTimer) clearTimeout(bufferTimer);
      if (willChangeTimer) clearTimeout(willChangeTimer);
    };
  }, [autoFlip, shouldLoadImages, playlistKey, product.id, playlist.length, playbackSeed]);

  // Reset index whenever product identity changes and notify parent of cover image
  React.useEffect(() => {
    setCurrentIndex(0);
    if (images.length > 0 && onImageChangeRef.current) {
      onImageChangeRef.current(0, images[0]);
    }
  }, [product.id]);

  // Swipe handling
  const touchStartX = useRef<number>(0);
  const touchStartY = useRef<number>(0);
  const touchEndX = useRef<number>(0);
  const touchEndY = useRef<number>(0);
  const isSwiping = useRef<boolean>(false);
  const hasMovedSignificantly = useRef<boolean>(false);

  const jumpToSlide = (nextIdx: number) => {
    setCurrentIndex(nextIdx);
    onImageChangeRef.current?.(nextIdx, images[nextIdx]);
    if (playlist.length > 1) {
      if (manualBufferTimerRef.current) clearTimeout(manualBufferTimerRef.current);
      const foundIdx = playlist.findIndex((f) => f.slideIdx === nextIdx);
      const targetPlaylistIdx = foundIdx >= 0 ? foundIdx : 0;
      const upcomingIdx = (targetPlaylistIdx + 1) % playlist.length;
      const nextStep = mixStepRef.current + 1;

      setLayerBReady(true);
      if (nextStep % 2 === 1) {
        setLayerBIdx(targetPlaylistIdx);
      } else {
        setLayerAIdx(targetPlaylistIdx);
      }

      mixStepRef.current = nextStep;
      activePlaylistIdxRef.current = targetPlaylistIdx;
      setMixDurationMs(MANUAL_MIX_MS);
      setIsMixTransitionActive(true);
      setMixStep(nextStep);
      setActivePlaylistIdx(targetPlaylistIdx);

      manualBufferTimerRef.current = setTimeout(() => {
        if (nextStep % 2 === 1) {
          setLayerAIdx(upcomingIdx);
        } else {
          setLayerBIdx(upcomingIdx);
        }
        setIsMixTransitionActive(false);
        setMixDurationMs(MIX_MS);
      }, MANUAL_MIX_MS + 60);

      heldUntilRef.current = Date.now() + 3600;
      setPlaybackSeed((s) => s + 1);
    }
  };

  useEffect(() => {
    return () => {
      if (manualBufferTimerRef.current) clearTimeout(manualBufferTimerRef.current);
    };
  }, []);

  const handlePrev = (e?: React.MouseEvent | React.TouchEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (images.length <= 1) return;
    const nextIdx = currentIndex === 0 ? images.length - 1 : currentIndex - 1;
    jumpToSlide(nextIdx);
  };

  const handleNext = (e?: React.MouseEvent | React.TouchEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (images.length <= 1) return;
    const nextIdx = currentIndex === images.length - 1 ? 0 : currentIndex + 1;
    jumpToSlide(nextIdx);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    heldRef.current = true;
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
    touchEndX.current = e.touches[0].clientX;
    touchEndY.current = e.touches[0].clientY;
    isSwiping.current = false;
    hasMovedSignificantly.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    touchEndX.current = e.touches[0].clientX;
    touchEndY.current = e.touches[0].clientY;

    const diffX = touchEndX.current - touchStartX.current;
    const diffY = touchEndY.current - touchStartY.current;

    // Detect if this is a horizontal gesture
    const hasNext = currentIndex < images.length - 1;
    const hasPrev = currentIndex > 0;
    const canMove = diffX < 0 ? hasNext : hasPrev; // at the first/last picture the swipe goes to the sub-category swipe
    if (canMove && Math.abs(diffX) > Math.abs(diffY) && Math.abs(diffX) > 10) {
      isSwiping.current = true;
      hasMovedSignificantly.current = true;
      // Prevent browser default back/forward swipe navigation on mobile
      if (e.cancelable && Math.abs(diffX) > 20) {
        e.preventDefault();
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    setTimeout(() => { heldRef.current = false; }, 2000);
    if (images.length <= 1 || !isSwiping.current) {
      setTimeout(() => {
        hasMovedSignificantly.current = false;
      }, 50);
      return;
    }

    const diffX = touchEndX.current - touchStartX.current;
    const diffY = touchEndY.current - touchStartY.current;

    // Threshold of 35px for a deliberate swipe
    if (Math.abs(diffX) > 35 && Math.abs(diffX) > Math.abs(diffY)) {
      if (diffX < 0 && currentIndex < images.length - 1) {
        e.stopPropagation();
        handleNext(); // Swiped left -> next image
      } else if (diffX > 0 && currentIndex > 0) {
        e.stopPropagation();
        handlePrev(); // Swiped right -> previous image
      }
    }

    setTimeout(() => {
      isSwiping.current = false;
      hasMovedSignificantly.current = false;
    }, 120);
  };

  const handleImageClick = (e: React.MouseEvent) => {
    // If this was a swipe gesture, do not trigger click/open
    if (hasMovedSignificantly.current || isSwiping.current) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (onOpenGallery) {
      e.stopPropagation();
      onOpenGallery(currentIndex);
    }
  };

  const safePlaylistLen = Math.max(1, playlist.length);
  const layerA = playlist[((layerAIdx % safePlaylistLen) + safePlaylistLen) % safePlaylistLen];
  const layerB = playlist[((layerBIdx % safePlaylistLen) + safePlaylistLen) % safePlaylistLen];
  const layerAActive = mixStep % 2 === 0;
  const mixTransition = `opacity ${mixDurationMs}ms ${MIX_EASE}, transform ${mixDurationMs}ms ${MIX_EASE}`;

  return (
    <div
      ref={rootRef}
      data-flipped={autoFlip && hasAutoSequence ? String(activePlaylistIdx > 0) : undefined}
      data-mixing={autoFlip && hasAutoSequence ? String(isMixTransitionActive) : undefined}
      className={`relative w-full overflow-hidden rounded-xl bg-[#f3f4f6] dark:bg-slate-800/80 flex items-center justify-center group select-none ${aspectRatioClassName} ${className}`}
      onTouchStart={disableSwipe ? undefined : handleTouchStart}
      onTouchMove={disableSwipe ? undefined : handleTouchMove}
      onTouchEnd={disableSwipe ? undefined : handleTouchEnd}
      onClick={handleImageClick}
      style={{ touchAction: 'pan-y' }}
      data-gallery-index={images.length > 1 && !disableSwipe ? currentIndex : undefined}
      data-gallery-count={images.length > 1 && !disableSwipe ? images.length : undefined}
    >
      {/* Product Image (seamlessly mixes/transforms across every uploaded slide & angle) */}
      {autoFlip && hasAutoSequence && layerA && layerB ? (
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div
            className="np-product-autoflip absolute inset-0 flex items-center justify-center"
            onTransitionEnd={(e) => {
              if (e.target === e.currentTarget && e.propertyName === 'opacity') {
                setIsMixTransitionActive(false);
              }
            }}
            style={{
              opacity: layerAActive ? 1 : 0,
              transform: layerAActive ? 'translate3d(0, 0, 0) scale(1)' : 'translate3d(0, 0, 0) scale(1.018)',
              zIndex: layerAActive ? 2 : 1,
              transition: mixTransition,
              willChange: isMixTransitionActive ? 'opacity, transform' : 'auto'
            }}
          >
            <LazyProductImage
              src={layerA.url}
              alt={`${product.name} - ${layerA.label}`}
              thumbWidth={thumbWidth}
              isInViewOverride={shouldLoadImages}
              eager={!lazyLoad}
              fetchPriority={fetchPriority}
              wrapperClassName="relative w-full h-full flex items-center justify-center"
              className="w-full h-full object-contain"
            />
          </div>
          <div
            className="np-product-autoflip absolute inset-0 flex items-center justify-center"
            onTransitionEnd={(e) => {
              if (e.target === e.currentTarget && e.propertyName === 'opacity') {
                setIsMixTransitionActive(false);
              }
            }}
            style={{
              opacity: layerAActive ? 0 : 1,
              transform: layerAActive ? 'translate3d(0, 0, 0) scale(1.018)' : 'translate3d(0, 0, 0) scale(1)',
              zIndex: layerAActive ? 1 : 2,
              transition: mixTransition,
              willChange: isMixTransitionActive ? 'opacity, transform' : 'auto'
            }}
          >
            <LazyProductImage
              src={layerB.url}
              alt={`${product.name} - ${layerB.label}`}
              thumbWidth={thumbWidth}
              isInViewOverride={shouldLoadImages && (layerBReady || !layerAActive)}
              eager={false}
              fetchPriority="low"
              showPlaceholder={false}
              wrapperClassName="relative w-full h-full flex items-center justify-center"
              className="w-full h-full object-contain"
            />
          </div>
        </div>
      ) : (
        <LazyProductImage
          src={currentImageUrl}
          alt={`${product.name} - image ${currentIndex + 1}`}
          thumbWidth={thumbWidth}
          isInViewOverride={shouldLoadImages}
          eager={!lazyLoad}
          fetchPriority={fetchPriority}
          wrapperClassName="absolute inset-0 flex items-center justify-center pointer-events-none"
          className="max-h-full max-w-full object-contain group-hover:scale-105 pointer-events-none"
        />
      )}

      {/* Image Counter Badge (e.g. "1/5") if multiple images exist */}
      {images.length > 1 && (
        <div className={`absolute ${disableSwipe ? 'top-1 left-1 sm:top-2 sm:left-2 px-1 sm:px-1.5 text-[10px] sm:text-[11px]' : 'top-2 left-2 px-1.5 text-[11px]'} py-0.5 rounded-md bg-black/65 backdrop-blur-xs text-white font-mono font-bold tracking-tight select-none pointer-events-none z-10 shadow-xs`}>
          {currentIndex + 1}/{images.length}
        </div>
      )}

      {/* Desktop Left/Right Arrow Navigation Controls */}
      {images.length > 1 && (
        <>
          <button
            type="button"
            onClick={handlePrev}
            className="absolute left-1.5 top-1/2 -translate-y-1/2 w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-black/50 hover:bg-black/85 text-white flex items-center justify-center backdrop-blur-xs opacity-0 sm:group-hover:opacity-100 pointer-events-none sm:group-hover:pointer-events-auto transition-opacity cursor-pointer shadow-sm z-20 active:scale-95"
            title="Previous Image"
            aria-label="Previous Image"
          >
            <ChevronLeft size={16} strokeWidth={2.5} />
          </button>

          <button
            type="button"
            onClick={handleNext}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-black/50 hover:bg-black/85 text-white flex items-center justify-center backdrop-blur-xs opacity-0 sm:group-hover:opacity-100 pointer-events-none sm:group-hover:pointer-events-auto transition-opacity cursor-pointer shadow-sm z-20 active:scale-95"
            title="Next Image"
            aria-label="Next Image"
          >
            <ChevronRight size={16} strokeWidth={2.5} />
          </button>
        </>
      )}

      {/* Pagination Dots at Bottom Center */}
      {images.length > 1 && (
        <div className="absolute bottom-1.5 inset-x-0 flex items-center justify-center gap-1 pointer-events-none z-10">
          {images.map((_, idx) => (
            <span
              key={idx}
              className={`h-1.5 rounded-full transition-all duration-300 ${
                idx === currentIndex
                  ? 'w-3.5 bg-white shadow-xs'
                  : 'w-1.5 bg-white/50'
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
};
