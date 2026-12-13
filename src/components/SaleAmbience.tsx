import React, { useMemo } from 'react';
import { useStore } from '../context/StoreContext';
import { categorySaleCovers, categorySaleEndingSoon, categorySaleLabel, categorySaleLive } from '../utils/pricing';
import { saleThemeById } from '../data/saleThemes';

/**
 * 6 mathematically non-overlapping horizontal lanes with a shared cycle duration and uniform 1/6 phase spacing.
 * Because every chip shares the same cycle period and is horizontally centered via translate3d(-50%, ...),
 * chips never drift into each other, never pile up, and never clip off narrow mobile screens.
 */
const LANES = [
  { left: 18, phase: 0, scale: 1.0 },
  { left: 82, phase: 1, scale: 0.92 },
  { left: 50, phase: 2, scale: 1.05 },
  { left: 24, phase: 3, scale: 0.9 },
  { left: 76, phase: 4, scale: 0.98 },
  { left: 50, phase: 5, scale: 0.88 },
];

/**
 * Theme-matched sale ambience behind the product grid when browsing an on-sale category or the On Sale filter.
 * Sits behind products and never blocks taps.
 */
export const SaleAmbience: React.FC<{ onSaleOnly?: boolean }> = ({ onSaleOnly = false }) => {
  const { settings, selectedCategory } = useStore();
  const sale = settings.categorySale;
  const live = categorySaleLive(sale);
  const endingSoon = categorySaleEndingSoon(sale);
  const on =
    live &&
    (onSaleOnly ||
      Boolean(sale?.allCategories) ||
      (selectedCategory !== 'all' && categorySaleCovers(sale, selectedCategory)));
  const { big, small } = categorySaleLabel(sale);
  const theme = saleThemeById(sale?.themeId);
  const amb = theme.ambience;

  const headlineToken = small === 'ONLY' ? `Rs.${big}` : `${big} OFF`;

  const labels = useMemo(
    () =>
      endingSoon
        ? [headlineToken, 'LAST HOURS', 'SALE', headlineToken, 'HURRY', 'OFFER']
        : [headlineToken, 'SALE', 'OFFER', headlineToken, 'DEAL', 'SAVE'],
    [headlineToken, endingSoon]
  );

  if (!on) return null;

  const cycleSec = endingSoon ? 18 : 24;
  const stepSec = cycleSec / LANES.length;

  return (
    <div
      className="absolute inset-0 -z-10 pointer-events-none"
      aria-hidden="true"
      style={
        {
          '--sale-tint-from': amb.tintFrom,
          '--sale-tint-mid': amb.tintMid,
          '--sale-tint-to': amb.tintTo,
          '--sale-chip-light': amb.chipLight,
          '--sale-chip-dark': amb.chipDark,
          '--sale-chip-glow': amb.chipGlow,
        } as React.CSSProperties
      }
    >
      <div className="sticky top-0 h-[100dvh] overflow-hidden sale-amb-tint">
        {LANES.map((lane, i) => (
          <span
            key={i}
            className="sale-amb-chip absolute bottom-0 font-extrabold uppercase tracking-[0.14em] whitespace-nowrap select-none"
            style={{
              left: `${lane.left}%`,
              fontSize: `calc(clamp(0.8rem, 2.4vw, 1.15rem) * ${lane.scale})`,
              animationDuration: `${cycleSec}s`,
              animationDelay: `-${(lane.phase * stepSec).toFixed(2)}s`,
            }}
          >
            {labels[i]}
          </span>
        ))}
      </div>
    </div>
  );
};
