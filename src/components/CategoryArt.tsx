import React, { useEffect, useRef, useState } from 'react';
import type { ResolvedCategory } from '../data/categories';
import {
  acquireImageLoadSlot,
  isInstantImageUrl,
  markImageUrlLoaded
} from '../utils/imageLoadQueue';
import { toOptimizedImgUrl } from '../utils/thumbUrl';

/** The picture of a category: its sticker image, or the emoji of an older "title" tile when it has no image. */
export const CategoryArt: React.FC<{
  category: Pick<ResolvedCategory, 'name' | 'stickerUrl' | 'emoji'>;
  className?: string;
  alt?: string;
  imgProps?: React.ImgHTMLAttributes<HTMLImageElement>;
}> = ({ category, className = 'w-full h-full object-contain', alt, imgProps }) => {
  const src = toOptimizedImgUrl(category.stickerUrl || '', 320);
  const releaseRef = useRef<(() => void) | null>(null);
  const [readySrc, setReadySrc] = useState<string | null>(() =>
    src && isInstantImageUrl(src) ? src : null
  );

  useEffect(() => {
    if (releaseRef.current) {
      releaseRef.current();
      releaseRef.current = null;
    }
    if (!src) return;
    if (isInstantImageUrl(src)) {
      setReadySrc(src);
      return;
    }
    let cancelled = false;
    const release = acquireImageLoadSlot(src, false, () => {
      if (!cancelled) setReadySrc(src);
    });
    releaseRef.current = release;
    return () => {
      cancelled = true;
      release();
      if (releaseRef.current === release) releaseRef.current = null;
    };
  }, [src]);

  if (!src) {
    return (
      <span role="img" aria-label={alt ?? category.name} className="w-full h-full flex items-center justify-center text-4xl leading-none">
        {category.emoji || '📁'}
      </span>
    );
  }

  const canRenderImg = typeof window === 'undefined' || readySrc === src || isInstantImageUrl(src);
  if (!canRenderImg) {
    return <span aria-hidden="true" className="block w-full h-full rounded-lg np-skeleton" />;
  }

  return (
    <img
      loading="lazy"
      decoding="async"
      draggable={false}
      src={src}
      alt={alt ?? category.name}
      className={className}
      {...imgProps}
      onLoad={(e) => {
        markImageUrlLoaded(src);
        releaseRef.current?.();
        releaseRef.current = null;
        imgProps?.onLoad?.(e);
      }}
      onError={(e) => {
        releaseRef.current?.();
        releaseRef.current = null;
        imgProps?.onError?.(e);
      }}
    />
  );
};

