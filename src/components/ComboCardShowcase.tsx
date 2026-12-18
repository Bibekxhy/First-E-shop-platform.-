import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ComboPart, ProductItem } from '../types/store';
import { allAnglesOfProduct } from '../utils/sides';
import { useIntersectionLazyLoad } from '../hooks/useIntersectionLazyLoad';
import { LazyProductImage } from './LazyProductImage';
import { warmSingleImageUrl } from '../utils/imageLoadQueue';
import { isRateLimited } from '../utils/rateLimitBackoff';
import { toOptimizedImgUrl, type ThumbWidth } from '../utils/thumbUrl';

// Slow, smooth optical mix / morph timing aligned with ProductCardImageGallery
const MIX_MS = 2400;
const HOLD_FRONT_MS = 4600;
const HOLD_ANGLE_MS = 3600;
const MIX_EASE = 'cubic-bezier(0.37, 0, 0.63, 1)';

export interface ComboCardMediaProps {
  product: ProductItem;
  aspectRatioClassName: string;
  onOpenSet: (partIdx?: number) => void;
  onActiveImageChange?: (url: string, mainAngleIdx?: number) => void;
  autoFlip?: boolean;
  lazyLoad?: boolean;
  fetchPriority?: 'high' | 'low' | 'auto';
  thumbWidth?: ThumbWidth;
}

interface MixFrame {
  url: string;
  label: string;
  isFront: boolean;
}

/**
 * Clean, boundary-perfect front-view media container for Combo cards (Customer Hub & Owner Hub).
 * - Displays the complete front view image exclusively at the front (`object-contain`, zero cropping, zero overlays).
 * - Applies the same smooth optical mix / morph transition as regular product cards,
 *   seamlessly blending from Front -> Back / Extra Angles (or Front -> Included Pieces -> Front).
 */
export const ComboCardMedia: React.FC<ComboCardMediaProps> = ({
  product,
  aspectRatioClassName,
  onOpenSet,
  onActiveImageChange,
  autoFlip = true,
  lazyLoad = true,
  fetchPriority = 'auto',
  thumbWidth = 480
}) => {
  const parts: ComboPart[] = useMemo(
    () => (Array.isArray(product.comboParts) ? product.comboParts.filter((p) => Boolean(p && p.imageUrl)) : []),
    [product.comboParts]
  );

  // Build smooth mix playlist starting exclusively with the complete Front view image
  const playlist: MixFrame[] = useMemo(() => {
    const mainAngles = allAnglesOfProduct(product);
    if (mainAngles.length > 1) {
      return mainAngles.map((a, idx) => ({
        url: a.url,
        label: a.label,
        isFront: idx === 0
      }));
    }

    const frontUrl =
      mainAngles[0]?.url ||
      product.imageUrl ||
      (Array.isArray(product.images) && product.images.find(Boolean)) ||
      parts[0]?.imageUrl ||
      '';

    const frames: MixFrame[] = [];
    if (frontUrl) {
      frames.push({ url: frontUrl, label: 'Front', isFront: true });
    }
    for (let i = 0; i < parts.length; i++) {
      const pUrl = parts[i]?.imageUrl;
      if (pUrl && pUrl !== frontUrl) {
        frames.push({
          url: pUrl,
          label: parts[i].name?.trim() || `Piece ${i + 1}`,
          isFront: false
        });
      }
    }
    return frames;
  }, [
    product.id,
    product.imageUrl,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    JSON.stringify(product.images || []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    JSON.stringify(product.backImages || []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    JSON.stringify(product.extraAngles || []),
    parts
  ]);

  const playlistKey = playlist.map((f) => `${f.isFront ? '1' : '0'}:${f.url}`).join('|');
  const hasAutoSequence = playlist.length > 1;

  const frontFrame: MixFrame = playlist[0] || {
    url: product.imageUrl || '',
    label: 'Front',
    isFront: true
  };

  const [mixStep, setMixStep] = useState(0);
  const [layerA, setLayerA] = useState<MixFrame>(frontFrame);
  const [layerB, setLayerB] = useState<MixFrame>(playlist[1] || frontFrame);
  const [isMixTransitionActive, setIsMixTransitionActive] = useState(false);
  const [activePlaylistIdx, setActivePlaylistIdx] = useState(0);

  const [layerBReady, setLayerBReady] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const isLazyInView = useIntersectionLazyLoad(rootRef, {
    enabled: lazyLoad,
    rootMargin: '380px 0px',
    threshold: 0.01
  });
  const shouldLoadImages = !lazyLoad || isLazyInView;

  const visibleRef = useRef(!lazyLoad);
  const mixStepRef = useRef(0);
  const activePlaylistIdxRef = useRef(0);
  const onActiveImageChangeRef = useRef(onActiveImageChange);
  onActiveImageChangeRef.current = onActiveImageChange;

  // Track viewport visibility so off-screen combo cards don't waste GPU cycles mixing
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
      (entries) => {
        visibleRef.current = entries.some((e) => e.isIntersecting);
      },
      { threshold: 0.1 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [autoFlip, hasAutoSequence]);

  const hasMultipleMainAngles = allAnglesOfProduct(product).length > 1;

  // Reset strictly to complete Front view when product changes
  useEffect(() => {
    mixStepRef.current = 0;
    activePlaylistIdxRef.current = 0;
    setMixStep(0);
    setActivePlaylistIdx(0);
    setLayerA(playlist[0] || frontFrame);
    setLayerB(playlist[1] || playlist[0] || frontFrame);
    setLayerBReady(false);
    setIsMixTransitionActive(false);
    if (frontFrame.url) {
      onActiveImageChangeRef.current?.(frontFrame.url, 0);
    }
  }, [product.id, playlistKey]);

  // Automatic smooth mix playback
  useEffect(() => {
    if (!autoFlip || !shouldLoadImages || playlist.length <= 1) return;

    let alive = true;
    let stepTimer: ReturnType<typeof setTimeout> | undefined;
    let bufferTimer: ReturnType<typeof setTimeout> | undefined;
    let willChangeTimer: ReturnType<typeof setTimeout> | undefined;
    let cancelWarm: (() => void) | undefined;
    const count = playlist.length;

    const scheduleStep = (nextStep: number, targetIdx: number, waitMs: number) => {
      stepTimer = setTimeout(() => {
        if (!alive) return;
        if (!visibleRef.current || document.hidden || isRateLimited()) {
          scheduleStep(nextStep, targetIdx, 1200);
          return;
        }
        const safeIdx = ((targetIdx % count) + count) % count;
        const nextFrame = playlist[safeIdx];

        setLayerBReady(true);

        if (nextStep % 2 === 1) {
          setLayerB(nextFrame);
        } else {
          setLayerA(nextFrame);
        }

        mixStepRef.current = nextStep;
        activePlaylistIdxRef.current = safeIdx;
        setIsMixTransitionActive(true);
        setMixStep(nextStep);
        setActivePlaylistIdx(safeIdx);

        if (nextFrame?.url) {
          onActiveImageChangeRef.current?.(nextFrame.url, hasMultipleMainAngles ? safeIdx : 0);
        }

        if (willChangeTimer) clearTimeout(willChangeTimer);
        willChangeTimer = setTimeout(() => {
          if (alive) setIsMixTransitionActive(false);
        }, MIX_MS + 180);

        bufferTimer = setTimeout(() => {
          if (!alive) return;
          const upcomingIdx = (safeIdx + 1) % count;
          const upcomingFrame = playlist[upcomingIdx];
          if (upcomingFrame) {
            if (upcomingFrame.url && visibleRef.current && !isRateLimited()) {
              cancelWarm?.();
              cancelWarm = warmSingleImageUrl(toOptimizedImgUrl(upcomingFrame.url, thumbWidth));
            }
            if (nextStep % 2 === 1) {
              setLayerA(upcomingFrame);
            } else {
              setLayerB(upcomingFrame);
            }
          }
        }, MIX_MS + 140);

        scheduleStep(
          nextStep + 1,
          (safeIdx + 1) % count,
          MIX_MS + 160 + (nextFrame.isFront ? HOLD_FRONT_MS : HOLD_ANGLE_MS)
        );
      }, waitMs);
    };

    const startStep = mixStepRef.current + 1;
    const startIdx = (activePlaylistIdxRef.current + 1) % count;
    scheduleStep(startStep, startIdx, 3300 + Math.random() * 1800);

    return () => {
      alive = false;
      cancelWarm?.();
      if (stepTimer) clearTimeout(stepTimer);
      if (bufferTimer) clearTimeout(bufferTimer);
      if (willChangeTimer) clearTimeout(willChangeTimer);
    };
  }, [autoFlip, shouldLoadImages, playlistKey, product.id, playlist.length]);

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onOpenSet();
  };

  const canUseMixStage = autoFlip && hasAutoSequence;
  const layerAActive = mixStep % 2 === 0;
  const mixTransition = `opacity ${MIX_MS}ms ${MIX_EASE}, transform ${MIX_MS}ms ${MIX_EASE}`;

  return (
    <div
      ref={rootRef}
      data-testid="combo-card-media"
      data-allow-long-press="true"
      data-flipped={canUseMixStage ? String(activePlaylistIdx > 0) : undefined}
      data-mixing={canUseMixStage ? String(isMixTransitionActive) : undefined}
      role="button"
      tabIndex={0}
      onClick={handleClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpenSet();
        }
      }}
      aria-label={`View ${product.name} combo set`}
      style={{ touchAction: 'pan-y' }}
      className={`relative w-full ${aspectRatioClassName} overflow-hidden rounded-xl bg-[#f3f4f6] dark:bg-slate-800/80 flex items-center justify-center group select-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d6eed]`}
    >
      {canUseMixStage ? (
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          {/* Layer A (complete uncropped view via object-contain) */}
          <div
            className="np-product-autoflip absolute inset-0 flex items-center justify-center p-0"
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

          {/* Layer B (complete uncropped view via object-contain) */}
          <div
            className="np-product-autoflip absolute inset-0 flex items-center justify-center p-0"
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
          src={frontFrame.url}
          alt={product.name}
          thumbWidth={thumbWidth}
          isInViewOverride={shouldLoadImages}
          eager={!lazyLoad}
          fetchPriority={fetchPriority}
          wrapperClassName="absolute inset-0 flex items-center justify-center pointer-events-none"
          className="w-full h-full object-contain group-hover:scale-[1.03] transition-transform duration-300 ease-out pointer-events-none"
        />
      )}
    </div>
  );
};
