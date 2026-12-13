import React from 'react';
import { homeThemeById } from '../data/homeThemes';

/**
 * Home-page background picture. The pictures are phone-shaped:
 *  - on a phone / tall screen the picture fills the screen,
 *  - on a computer / wide screen it is fitted whole in the middle and the same picture, blurred, fills the sides,
 * so it never gets cropped badly or stretched.
 */
export const HomeThemeBackground: React.FC<{ themeId?: string }> = ({ themeId }) => {
  const theme = homeThemeById(themeId);
  const dark = theme.tone === 'dark';
  return (
    <div className="fixed inset-0 pointer-events-none overflow-hidden z-0 bg-black" aria-hidden="true">
      {/* blurred fill for the sides on wide screens */}
      <img loading="lazy" decoding="async" src={theme.image} alt="" className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-80" draggable={false} />
      {/* the real picture */}
      <img loading="lazy" decoding="async"
        key={theme.id}
        src={theme.image}
        alt=""
        className="np-home-theme-img absolute inset-0 w-full h-full object-cover [@media(min-aspect-ratio:4/5)]:object-contain"
        style={{ animation: 'theme-fade 600ms ease both' }}
        draggable={false}
      />
      {/* keeps the writing readable on top of the picture */}
      <div className={`absolute inset-0 ${dark ? 'bg-gradient-to-b from-black/45 via-black/25 to-black/55' : 'bg-gradient-to-b from-white/35 via-white/15 to-white/45 dark:from-black/55 dark:via-black/40 dark:to-black/65'}`} />
      <style>{'@keyframes theme-fade{from{opacity:0}to{opacity:1}}'}</style>
    </div>
  );
};
