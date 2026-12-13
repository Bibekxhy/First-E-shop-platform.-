import React from 'react';
import type { ResolvedCategory } from '../data/categories';

/** The picture of a category: its sticker image, or the emoji of an older "title" tile when it has no image. */
export const CategoryArt: React.FC<{
  category: Pick<ResolvedCategory, 'name' | 'stickerUrl' | 'emoji'>;
  className?: string;
  alt?: string;
  imgProps?: React.ImgHTMLAttributes<HTMLImageElement>;
}> = ({ category, className = 'w-full h-full object-contain', alt, imgProps }) =>
  category.stickerUrl ? (
    <img loading="lazy" decoding="async" draggable={false} src={category.stickerUrl} alt={alt ?? category.name} className={className} {...imgProps} />
  ) : (
    <span role="img" aria-label={alt ?? category.name} className="w-full h-full flex items-center justify-center text-4xl leading-none">
      {category.emoji || '📁'}
    </span>
  );
