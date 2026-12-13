import { SHOP } from '../shopConfig';
import React from 'react';

/**
 * The shop's brand name, styled in ONE place so it looks the same everywhere
 * (header, welcome screen, menus). Last word gets the gold treatment; the rest
 * uses ink-navy in light mode and white in dark mode (or the owner's chosen colour).
 */
export const splitShopName = (raw: string | undefined | null) => {
  const name = (raw || SHOP.fallbackShopName).trim() || SHOP.fallbackShopName;
  const parts = name.split(/\s+/).filter(Boolean);
  return {
    first: parts.length > 1 ? parts.slice(0, -1).join(' ') : name,
    last: parts.length > 1 ? parts[parts.length - 1] : '',
  };
};

export const GOLD_TEXT =
  'text-transparent bg-clip-text bg-gradient-to-b from-[#f3d98b] via-[#d4a62f] to-[#a67712]';

interface Props {
  name: string | undefined | null;
  /** owner-chosen colour for the first part; ignored when white/empty */
  color?: string;
  /** tailwind size classes, e.g. "text-lg sm:text-2xl" */
  sizeClass?: string;
  /** use light colours (for dark backgrounds like the green drawer) */
  onDark?: boolean;
  className?: string;
}

export const ShopName: React.FC<Props> = ({ name, color, sizeClass = 'text-xl', onDark, className = '' }) => {
  const { first, last } = splitShopName(name);
  const custom = color && color.toLowerCase() !== '#ffffff' ? { color } : undefined;
  return (
    <span
      className={`font-luxury font-extrabold uppercase tracking-[0.08em] leading-tight inline-flex items-baseline justify-center gap-x-[0.35em] ${sizeClass} ${className}`}
    >
      <span
        className={onDark ? 'text-white' : 'text-[#14274e] dark:text-white'}
        style={onDark ? undefined : custom}
      >
        {first}
      </span>
      {last && <span className={GOLD_TEXT}>{last}</span>}
    </span>
  );
};

export default ShopName;
