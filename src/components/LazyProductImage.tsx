import React, { useEffect, useRef, useState } from 'react';
import { useIntersectionLazyLoad } from '../hooks/useIntersectionLazyLoad';

interface LazyProductImageProps {
  src: string;
  alt: string;
  className?: string;
  wrapperClassName?: string;
  style?: React.CSSProperties;
  referrerPolicy?: React.HTMLAttributeReferrerPolicy;
  decoding?: 'async' | 'sync' | 'auto';
  fetchPriority?: 'high' | 'low' | 'auto';
  /** If parent container already tracks IntersectionObserver visibility, pass it here to avoid extra observers. */
  isInViewOverride?: boolean;
  /** Disable lazy deferral and load immediately. */
  eager?: boolean;
  /** Optional IntersectionObserver rootMargin (default: '250px 0px'). */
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
  isInViewOverride,
  eager = false,
  rootMargin = '250px 0px',
  showPlaceholder = true,
  onErrorOpacity = 0.4,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const usesInternalObserver = isInViewOverride === undefined && !eager;
  const observedInView = useIntersectionLazyLoad(containerRef, {
    enabled: usesInternalObserver,
    rootMargin,
  });

  const isPriority = eager || fetchPriority === 'high';
  const shouldLoad = isPriority || (isInViewOverride !== undefined ? isInViewOverride : observedInView);

  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [errorSrc, setErrorSrc] = useState<string | null>(null);

  const isLoaded = Boolean(src) && loadedSrc === src;
  const isError = Boolean(src) && errorSrc === src;
  const FALLBACK_SRC = '/assets/product-fallback.svg';
  const effectiveSrc = isError && src !== FALLBACK_SRC ? FALLBACK_SRC : src;

  // Handle cached images that complete synchronously on mount or src change
  useEffect(() => {
    if (!shouldLoad || !src) return;
    const img = imgRef.current;
    if (img && img.complete) {
      if (img.naturalWidth > 0) {
        setLoadedSrc(src);
      } else {
        setErrorSrc(src);
      }
    }
  }, [shouldLoad, src]);

  return (
    <div
      ref={containerRef}
      className={wrapperClassName}
      data-lazy-state={!shouldLoad ? 'pending' : isLoaded ? 'loaded' : isError ? 'error' : 'loading'}
    >
      {showPlaceholder && (!shouldLoad || (!isLoaded && !isError)) && (
        <div
          aria-hidden="true"
          className="absolute inset-0 rounded-xl np-skeleton pointer-events-none"
        />
      )}

      {shouldLoad && effectiveSrc && (
        <img
          ref={imgRef}
          draggable={false}
          loading={isPriority ? 'eager' : 'lazy'}
          src={effectiveSrc}
          alt={alt}
          referrerPolicy={referrerPolicy}
          decoding={isPriority ? 'auto' : decoding}
          fetchPriority={fetchPriority}
          style={{
            ...style,
            opacity: isError ? (effectiveSrc === FALLBACK_SRC ? 0.72 : onErrorOpacity) : isLoaded ? 1 : 0,
          }}
          className={`${className} transition-[opacity,transform] duration-200 motion-reduce:transition-none`}
          onLoad={() => {
            if (!isError) setLoadedSrc(src);
          }}
          onError={() => {
            if (!isError) setErrorSrc(src);
          }}
        />
      )}
    </div>
  );
};
