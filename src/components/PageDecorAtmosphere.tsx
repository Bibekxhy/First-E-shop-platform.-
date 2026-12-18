import React, { useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_SALE_PARTICLE_SPRITES,
  type PageDecorEffectLevel,
  type PageDecorParticleStyle,
  type PageDecorTheme,
} from '../data/pageDecorThemes';
import {
  acquireImageLoadSlot,
  isInstantImageUrl,
  markImageUrlLoaded
} from '../utils/imageLoadQueue';

interface PageDecorAtmosphereProps {
  theme: PageDecorTheme;
  active: boolean;
  effectLevel: PageDecorEffectLevel;
  /** 'fixed' for full-viewport pages (Homepage, Customer Hub); 'contained' for drawers, login modal & preview cards */
  variant?: 'fixed' | 'contained';
  className?: string;
}

interface ParticleSpec {
  id: number;
  leftPct: number;
  topPct: number;
  size: number;
  delaySec: number;
  durationSec: number;
  src: string;
}

// Deterministic pseudo-random distribution so particles never flicker across renders
const SEED_POSITIONS = [
  { x: 5, y: 12, s: 1.04, d: 0.0, t: 9.2 },
  { x: 15, y: 42, s: 0.86, d: 2.2, t: 10.6 },
  { x: 26, y: 18, s: 1.16, d: 4.1, t: 8.8 },
  { x: 37, y: 66, s: 0.92, d: 1.4, t: 11.4 },
  { x: 51, y: 14, s: 1.08, d: 3.3, t: 9.8 },
  { x: 63, y: 52, s: 0.84, d: 5.0, t: 11.0 },
  { x: 75, y: 24, s: 1.12, d: 0.9, t: 9.0 },
  { x: 86, y: 60, s: 0.96, d: 2.8, t: 10.2 },
  { x: 92, y: 16, s: 0.88, d: 4.6, t: 11.2 },
  { x: 11, y: 78, s: 0.94, d: 3.6, t: 9.6 },
  { x: 44, y: 82, s: 1.02, d: 1.8, t: 10.8 },
  { x: 71, y: 84, s: 0.9, d: 4.9, t: 9.4 },
];

// Dedicated horizontal band distribution tailored for compact headers (h-14 / h-16 / modal header bands)
const HEADER_PARTICLE_SEEDS = [
  { x: 2, y: 14, s: 1.05, d: 0.0, t: 3.4 },
  { x: 9, y: 54, s: 0.86, d: 1.1, t: 4.1 },
  { x: 16, y: 22, s: 1.14, d: 2.1, t: 3.1 },
  { x: 23, y: 60, s: 0.92, d: 0.6, t: 4.4 },
  { x: 30, y: 16, s: 0.94, d: 2.6, t: 3.6 },
  { x: 37, y: 52, s: 1.02, d: 1.5, t: 3.9 },
  { x: 44, y: 12, s: 0.84, d: 3.0, t: 3.3 },
  { x: 51, y: 58, s: 1.04, d: 0.4, t: 4.3 },
  { x: 58, y: 20, s: 1.12, d: 1.8, t: 3.5 },
  { x: 65, y: 52, s: 0.88, d: 2.9, t: 4.0 },
  { x: 72, y: 16, s: 1.06, d: 0.9, t: 3.5 },
  { x: 78, y: 56, s: 0.92, d: 2.2, t: 4.2 },
  { x: 84, y: 22, s: 1.15, d: 0.3, t: 3.2 },
  { x: 90, y: 50, s: 0.88, d: 2.4, t: 3.8 },
  { x: 95, y: 18, s: 0.96, d: 1.4, t: 3.6 },
  { x: 13, y: 36, s: 0.86, d: 3.3, t: 4.5 },
  { x: 47, y: 34, s: 0.9, d: 1.7, t: 3.7 },
  { x: 81, y: 36, s: 0.9, d: 2.7, t: 4.0 },
];

const DARK_DETAIL_THEME_IDS = new Set(['black-friday', 'maghe-sankranti']);

const MAX_UNIQUE_DECOR_SPRITES = 4;

const useReadyDecorSprites = (urls: readonly string[]): Set<string> => {
  const uniqueUrls = useMemo(
    () => Array.from(new Set(urls.filter(Boolean))),
    [urls]
  );
  const key = uniqueUrls.join('|');
  const [ready, setReady] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    for (const u of uniqueUrls) {
      if (typeof window === 'undefined' || isInstantImageUrl(u)) initial.add(u);
    }
    return initial;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || uniqueUrls.length === 0) return;
    let cancelled = false;
    const releases: Array<() => void> = [];

    for (const url of uniqueUrls) {
      if (isInstantImageUrl(url)) {
        setReady((prev) => (prev.has(url) ? prev : new Set(prev).add(url)));
        continue;
      }
      const rel = acquireImageLoadSlot(url, false, () => {
        if (cancelled) return;
        setReady((prev) => (prev.has(url) ? prev : new Set(prev).add(url)));
      });
      releases.push(rel);
    }

    return () => {
      cancelled = true;
      for (const rel of releases) rel();
    };
  }, [key]);

  return ready;
};

/**
 * Lightweight, non-blocking ambient festive backdrop (radial corner aura + custom transparent artwork particles).
 * Strictly decorative — never blocks pointer events or obscures product photography.
 */
export const PageDecorAtmosphere: React.FC<PageDecorAtmosphereProps> = ({
  theme,
  active,
  effectLevel,
  variant = 'fixed',
  className = '',
}) => {
  const rawSprites = theme.particleSprites?.length
    ? theme.particleSprites
    : DEFAULT_SALE_PARTICLE_SPRITES;
  const sprites = useMemo(
    () => rawSprites.slice(0, MAX_UNIQUE_DECOR_SPRITES),
    [rawSprites]
  );
  const readySprites = useReadyDecorSprites(active && effectLevel !== 'off' && theme.particleStyle !== 'none' ? sprites : []);

  const particles = useMemo<ParticleSpec[]>(() => {
    if (!active || effectLevel === 'off' || theme.particleStyle === 'none' || sprites.length === 0) {
      return [];
    }
    const maxCount =
      variant === 'contained'
        ? effectLevel === 'festive'
          ? 7
          : 5
        : effectLevel === 'festive'
        ? 12
        : 7;

    const isFloat =
      theme.particleStyle === 'sparkles' || theme.particleStyle === 'flags';

    const scale = theme.particleScale ?? 1;
    const baseSize = (variant === 'contained' ? 28 : 36) * scale;

    return SEED_POSITIONS.slice(0, maxCount).map((p, idx) => ({
      id: idx,
      leftPct: p.x,
      topPct: p.y,
      size: Math.round(baseSize * p.s),
      delaySec: p.d,
      durationSec: isFloat ? Math.round(p.t * 0.62 * 10) / 10 : p.t,
      src: sprites[idx % sprites.length],
    }));
  }, [active, effectLevel, theme.particleStyle, theme.particleScale, sprites, variant]);

  if (!active) return null;

  const isFixed = variant === 'fixed';
  const positionClass = isFixed ? 'fixed inset-0 z-0' : 'absolute inset-0 z-0';
  const wrapperOpacity = effectLevel === 'festive' ? 0.78 : 0.56;
  const spriteFilter = DARK_DETAIL_THEME_IDS.has(theme.id)
    ? 'drop-shadow(0 0 3px rgba(253, 224, 71, 0.35))'
    : undefined;

  const animClass =
    theme.particleStyle === 'snow' ||
    theme.particleStyle === 'petals' ||
    theme.particleStyle === 'confetti'
      ? 'np-decor-fall'
      : theme.particleStyle === 'embers' || theme.particleStyle === 'lanterns'
      ? 'np-decor-rise'
      : 'np-decor-float';

  return (
    <div
      aria-hidden="true"
      className={`${positionClass} pointer-events-none overflow-hidden select-none ${className}`}
    >
      {/* Subtle corner radial glow — gives immediate festive depth without muddying product grids */}
      <div
        className="absolute inset-0"
        style={{
          backgroundImage: `radial-gradient(circle at 12% 8%, ${theme.auraPrimary} 0%, transparent 46%), radial-gradient(circle at 88% 16%, ${theme.auraSecondary} 0%, transparent 44%)`,
        }}
      />

      {/* Animated custom artwork particles (preserves smooth GPU motion & owner animation switches) */}
      {particles.length > 0 && (
        <div
          className="np-decor-particles absolute inset-0"
          style={{ opacity: wrapperOpacity }}
        >
          {particles.map((pt) =>
            readySprites.has(pt.src) ? (
              <img
                key={`${theme.id}-bg-${pt.id}`}
                src={pt.src}
                alt=""
                draggable={false}
                decoding="async"
                onLoad={() => markImageUrlLoaded(pt.src)}
                className={`absolute object-contain pointer-events-none select-none ${animClass}`}
                style={{
                  left: `${pt.leftPct}%`,
                  top: `${pt.topPct}%`,
                  width: pt.size,
                  height: pt.size,
                  filter: spriteFilter,
                  animationDelay: `-${pt.delaySec}s`,
                  animationDuration: `${pt.durationSec}s`,
                }}
              />
            ) : null
          )}
        </div>
      )}
    </div>
  );
};

interface HeaderFestiveParticlesProps {
  theme: PageDecorTheme;
  active: boolean;
  /** Optional fallback subtle sparkles inside header when a promotional discount is live even on Default theme */
  isDiscountLive?: boolean;
  effectLevel: PageDecorEffectLevel;
  compact?: boolean;
}

/**
 * Moving background particle effect embedded directly INSIDE headers (Homepage header,
 * Customer Hub header, Side Slider headers, Login header band, and Live Preview header).
 * Uses custom transparent PNG sprites extracted from the matched festival/offer artwork
 * driven by GPU-accelerated CSS keyframes (transform/opacity) with zero title text.
 */
export const HeaderFestiveParticles: React.FC<HeaderFestiveParticlesProps> = ({
  theme,
  active,
  isDiscountLive = false,
  effectLevel,
  compact = false,
}) => {
  const showOfferFallback = !active && isDiscountLive;
  const shouldRender = (active && effectLevel !== 'off') || showOfferFallback;

  const effectiveStyle: PageDecorParticleStyle = showOfferFallback
    ? 'sparkles'
    : theme.particleStyle === 'none'
    ? 'sparkles'
    : theme.particleStyle;

  const sprites = useMemo<readonly string[]>(() => {
    const raw = showOfferFallback
      ? DEFAULT_SALE_PARTICLE_SPRITES
      : theme.particleSprites?.length
      ? theme.particleSprites
      : DEFAULT_SALE_PARTICLE_SPRITES;
    return raw.slice(0, MAX_UNIQUE_DECOR_SPRITES);
  }, [showOfferFallback, theme.particleSprites]);
  const readySprites = useReadyDecorSprites(shouldRender ? sprites : []);

  const particles = useMemo<ParticleSpec[]>(() => {
    if (!shouldRender || sprites.length === 0) return [];
    const count = compact
      ? effectLevel === 'festive'
        ? 11
        : 7
      : showOfferFallback
      ? 11
      : effectLevel === 'festive'
      ? 16
      : 12;

    const scale = showOfferFallback ? 1.18 : theme.particleScale ?? 1;
    const baseSize = (compact ? 21 : 27) * scale;

    return HEADER_PARTICLE_SEEDS.slice(0, count).map((p, idx) => {
      // Position start coordinate cleanly along the entry edge of each trajectory
      const topPct =
        effectiveStyle === 'snow'
          ? Math.round(p.y * 0.25 - 10)
          : effectiveStyle === 'lanterns' || effectiveStyle === 'embers'
          ? Math.round(34 + p.y * 0.42)
          : p.y;

      return {
        id: idx,
        leftPct: p.x,
        topPct,
        size: Math.max(16, Math.round(baseSize * p.s)),
        delaySec: p.d,
        durationSec: p.t,
        src: sprites[idx % sprites.length],
      };
    });
  }, [
    shouldRender,
    compact,
    effectLevel,
    showOfferFallback,
    sprites,
    effectiveStyle,
    theme.particleScale,
  ]);

  if (!shouldRender) return null;

  const animClass =
    effectiveStyle === 'snow'
      ? 'np-header-snow'
      : effectiveStyle === 'lanterns' || effectiveStyle === 'embers'
      ? 'np-header-rise'
      : effectiveStyle === 'petals' ||
        effectiveStyle === 'flags' ||
        effectiveStyle === 'confetti'
      ? 'np-header-drift'
      : 'np-header-twinkle';

  const wrapperOpacity = showOfferFallback
    ? 0.78
    : effectLevel === 'festive'
    ? 0.98
    : 0.84;

  const spriteFilter =
    !showOfferFallback && DARK_DETAIL_THEME_IDS.has(theme.id)
      ? 'drop-shadow(0 0 3px rgba(253, 224, 71, 0.45))'
      : 'drop-shadow(0 1px 3px rgba(0, 0, 0, 0.18))';

  return (
    <div
      aria-hidden="true"
      className="np-decor-particles absolute inset-0 z-0 overflow-hidden pointer-events-none select-none"
      style={{ opacity: wrapperOpacity }}
    >
      {/* Soft breathing luminous glow wave gliding horizontally across the header background */}
      <div
        className="np-header-aurora absolute -inset-y-4 -left-1/3 w-2/3 rounded-full blur-2xl"
        style={{
          background: `radial-gradient(ellipse at center, ${theme.headerGlow || 'rgba(253,224,71,0.22)'} 0%, transparent 72%)`,
        }}
      />

      {particles.map((pt) =>
        readySprites.has(pt.src) ? (
          <img
            key={`${showOfferFallback ? 'offer' : theme.id}-hdr-${pt.id}`}
            src={pt.src}
            alt=""
            draggable={false}
            decoding="async"
            onLoad={() => markImageUrlLoaded(pt.src)}
            className={`absolute object-contain pointer-events-none select-none ${animClass}`}
            style={{
              left: `${pt.leftPct}%`,
              top: `${pt.topPct}%`,
              width: pt.size,
              height: pt.size,
              filter: spriteFilter,
              animationDelay: `-${pt.delaySec}s`,
              animationDuration: `${pt.durationSec}s`,
            }}
          />
        ) : null
      )}
    </div>
  );
};

interface HeaderDecorTrimProps {
  theme: PageDecorTheme;
  active: boolean;
  heightClass?: string;
  className?: string;
}

/**
 * Crisp 3px festive gradient accent strip attached to the bottom edge of headers,
 * side drawers, and the login modal when a decoration theme is active.
 */
export const HeaderDecorTrim: React.FC<HeaderDecorTrimProps> = ({
  theme,
  active,
  heightClass = 'h-[3px]',
  className = '',
}) => {
  if (!active || !theme.headerTrimGradient) return null;
  return (
    <div
      aria-hidden="true"
      className={`w-full ${heightClass} relative overflow-hidden pointer-events-none ${className}`}
      style={{ backgroundImage: theme.headerTrimGradient }}
    >
      <span className="np-decor-trim-sheen absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/55 to-transparent" />
    </div>
  );
};
