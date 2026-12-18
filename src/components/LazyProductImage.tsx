import React, { useEffect, useRef, useState } from 'react';
import { useIntersectionLazyLoad } from '../hooks/useIntersectionLazyLoad';
import {
  acquireImageLoadSlot,
  isInstantImageUrl,
  markImageUrlLoaded,
  noteImageLoadError
} from '../utils/imageLoadQueue';
import {
  defaultSizesForThumb,
  toOptimizedImgUrl,
  toResponsiveSrcSet,
  type ThumbWidth
} from '../utils/thumbUrl';
import { getLqipForUrl } from '../utils/bootData';
import { isPreviewProxyHost, rateLimitRemainingMs } from '../utils/rateLimitBackoff';

interface LazyProductImageProps {
  src: string;
  alt: string;
  className?: string;
  wrapperClassName?: string;
  style?: React.CSSProperties;
  referrerPolicy?: React.HTMLAttributeReferrerPolicy;
  decoding?: 'async' | 'sync' | 'auto';
  fetchPriority?: 'high' | 'low' | 'auto';
  /** Request server-side disk-cached WebP/JPEG thumbnail width for `/api/img/` URLs. */
  thumbWidth?: ThumbWidth;
  /** Optional custom responsive `sizes` attribute paired with `thumbWidth` srcset. */
  sizes?: string;
  /** If parent container already tracks IntersectionObserver visibility, pass it here to avoid extra observers. */
  isInViewOverride?: boolean;
  /** Disable lazy deferral and load immediately. */
  eager?: boolean;
  /** Optional IntersectionObserver rootMargin (default: '380px 0px' to preload smoothly ahead of scroll). */
  rootMargin?: string;
  showPlaceholder?: boolean;
  onErrorOpacity?: number;
}

export const LazyProductImage: React.FC<LazyProductImageProps> = ({
  src,
  alt,
  className = 'w-full h-full object-contain',
  wrapperClassName = 'relative w-full h-full flex items-center justify-center',
  style,
  referrerPolicy = 'no-referrer',
  decoding = 'async',
  fetchPriority = 'auto',
  thumbWidth,
  sizes,
  isInViewOverride,
  eager = false,
  rootMargin = '380px 0px',
  showPlaceholder = true,
  onErrorOpacity = 0.4,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const releaseSlotRef = useRef<(() => void) | null>(null);

  const previewProxy = isPreviewProxyHost();
  const effectiveRootMargin = previewProxy && rootMargin === '380px 0px' ? '120px 0px' : rootMargin;

  const resolvedSrc = toOptimizedImgUrl(src, thumbWidth);
  const responsiveSrcSet = previewProxy ? undefined : toResponsiveSrcSet(src, thumbWidth);
  const responsiveSizes = responsiveSrcSet ? (sizes || defaultSizesForThumb(thumbWidth)) : undefined;
  const lqipUri = showPlaceholder ? getLqipForUrl(src) : undefined;

  const usesInternalObserver = isInViewOverride === undefined && !eager;
  const observedInView = useIntersectionLazyLoad(containerRef, {
    enabled: usesInternalObserver,
    rootMargin: effectiveRootMargin,
  });

  const isServer = typeof window === 'undefined';
  const isPriority = eager || fetchPriority === 'high';
  const wantsLoad = isPriority || (isInViewOverride !== undefined ? isInViewOverride : observedInView);
  const bypassQueue = isServer || isInstantImageUrl(resolvedSrc);

  const [grantedSrc, setGrantedSrc] = useState<string | null>(() =>
    wantsLoad && resolvedSrc && bypassQueue ? resolvedSrc : null
  );
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [errorSrc, setErrorSrc] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setRetryCount(0);
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, [resolvedSrc]);

  useEffect(() => {
    if (releaseSlotRef.current) {
      releaseSlotRef.current();
      releaseSlotRef.current = null;
    }
    if (!wantsLoad || !resolvedSrc) return;

    if (isInstantImageUrl(resolvedSrc)) {
      setGrantedSrc(resolvedSrc);
      return;
    }

    let cancelled = false;
    const release = acquireImageLoadSlot(resolvedSrc, isPriority, () => {
      if (!cancelled) setGrantedSrc(resolvedSrc);
    });
    releaseSlotRef.current = release;

    return () => {
      cancelled = true;
      release();
      if (releaseSlotRef.current === release) {
        releaseSlotRef.current = null;
      }
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, [wantsLoad, resolvedSrc, isPriority, retryCount]);

  const shouldLoad = Boolean(wantsLoad && resolvedSrc && (grantedSrc === resolvedSrc || bypassQueue));
  const isLoaded = Boolean(resolvedSrc) && loadedSrc === resolvedSrc;
  const isError = Boolean(resolvedSrc) && errorSrc === resolvedSrc;
  const FALLBACK_SRC = '/assets/product-fallback.svg';
  const effectiveSrc = isError && resolvedSrc !== FALLBACK_SRC ? FALLBACK_SRC : resolvedSrc;

  // Handle cached images that complete synchronously on mount or src change
  useEffect(() => {
    if (!shouldLoad || !resolvedSrc) return;
    const img = imgRef.current;
    if (img && img.complete) {
      if (img.naturalWidth > 0) {
        markImageUrlLoaded(resolvedSrc);
        setLoadedSrc(resolvedSrc);
        releaseSlotRef.current?.();
        releaseSlotRef.current = null;
      } else {
        setErrorSrc(resolvedSrc);
        releaseSlotRef.current?.();
        releaseSlotRef.current = null;
      }
    }
  }, [shouldLoad, resolvedSrc]);

  const showStillLoading = !shouldLoad || (!isLoaded && !isError);

  return (
    <div
      ref={containerRef}
      className={wrapperClassName}
      data-lazy-state={!wantsLoad ? 'pending' : isLoaded ? 'loaded' : isError ? 'error' : 'loading'}
    >
      {showPlaceholder && (
        lqipUri ? (
          <div
            aria-hidden="true"
            style={{
              opacity: showStillLoading ? 1 : 0,
              backgroundImage: `url("${lqipUri}")`,
            }}
            className="absolute inset-0 rounded-xl bg-cover bg-center scale-105 blur-md pointer-events-none transition-opacity duration-300 motion-reduce:transition-none"
          />
        ) : (
          <div
            aria-hidden="true"
            style={{ opacity: showStillLoading ? 1 : 0 }}
            className="absolute inset-0 rounded-xl np-skeleton pointer-events-none transition-opacity duration-300 motion-reduce:transition-none"
          />
        )
      )}

      {shouldLoad && effectiveSrc && (
        <img
          ref={imgRef}
          draggable={false}
          loading={isPriority ? 'eager' : 'lazy'}
          src={effectiveSrc}
          srcSet={!isError && effectiveSrc === resolvedSrc ? responsiveSrcSet : undefined}
          sizes={!isError && effectiveSrc === resolvedSrc ? responsiveSizes : undefined}
          alt={alt}
          referrerPolicy={referrerPolicy}
          decoding={isPriority ? 'auto' : decoding}
          fetchPriority={fetchPriority}
          style={{
            ...style,
            opacity: isError ? (effectiveSrc === FALLBACK_SRC ? 0.72 : onErrorOpacity) : isLoaded ? 1 : 0,
            transform: isLoaded || isError ? 'scale(1)' : 'scale(1.022)',
          }}
          className={`${className} np-img-cross-dissolve motion-reduce:transition-none`}
          onLoad={() => {
            if (!isError) {
              markImageUrlLoaded(resolvedSrc);
              setLoadedSrc(resolvedSrc);
            }
            releaseSlotRef.current?.();
            releaseSlotRef.current = null;
          }}
          onError={() => {
            releaseSlotRef.current?.();
            releaseSlotRef.current = null;
            if (!isError && resolvedSrc.includes('/api/img/') && retryCount < 2) {
              noteImageLoadError(resolvedSrc);
              const waitMs = Math.max(2_000, rateLimitRemainingMs() + 450);
              setGrantedSrc(null);
              if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
              retryTimerRef.current = setTimeout(() => {
                retryTimerRef.current = null;
                setRetryCount((c) => c + 1);
              }, waitMs);
              return;
            }
            if (!isError) setErrorSrc(resolvedSrc);
          }}
        />
      )}
    </div>
  );
};

