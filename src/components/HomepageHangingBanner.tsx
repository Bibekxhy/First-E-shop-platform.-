import React, { useEffect, useMemo, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { resolvePageDecor } from '../data/pageDecorThemes';
import { HeaderFestiveParticles } from './PageDecorAtmosphere';
import {
  acquireImageLoadSlot,
  isInstantImageUrl,
  markImageUrlLoaded,
  warmSingleImageUrl
} from '../utils/imageLoadQueue';

const HANGING_BANNERS = [
  {
    src: '/assets/aistudio/622452529_1797057400073327_f974b9f3.png',
    topOffsetClass: '-mt-1'
  },
  {
    src: '/assets/aistudio/338309937_1797057390933649_c49a7cf0.png',
    topOffsetClass: '-mt-1'
  },
  {
    src: '/assets/aistudio/1072807124_1797057392735744_aabd356b.png',
    topOffsetClass: '-mt-1'
  },
  {
    src: '/assets/aistudio/259891133_1797057398085204_ee21f2ba.png',
    topOffsetClass: '-mt-1'
  },
  {
    src: '/assets/aistudio/816295732_1797057394281705_5e72da44.png',
    topOffsetClass: '-mt-2.5 sm:-mt-3'
  },
  {
    src: '/assets/aistudio/651208174_1797057396253340_521a5992.png',
    topOffsetClass: '-mt-1'
  }
] as const;

const INITIAL_START_MS = 600;
const SLIDE_DOWN_MS = 1400;
const VISIBLE_HOLD_MS = 5000;
const SLIDE_UP_MS = 1200;
const NEXT_BANNER_INTERVAL_MS = 10000;

type BannerPhase = 'hidden' | 'entering' | 'visible' | 'retracting';

interface HomepageHangingBannerProps {
  onSignIn: () => void;
  onExploreOffer?: () => void;
}

export const HomepageHangingBanner: React.FC<HomepageHangingBannerProps> = ({
  onSignIn,
  onExploreOffer,
}) => {
  const { settings } = useStore();
  const [bannerIndex, setBannerIndex] = useState(0);
  const [phase, setPhase] = useState<BannerPhase>('hidden');
  const [now, setNow] = useState(() => Date.now());

  // Refresh clock gently so scheduled/expiring discounts update live
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const decor = useMemo(() => resolvePageDecor(settings, now), [settings, now]);
  const showDualThemedBars = decor.isDiscountLive || decor.active;
  const palette = decor.hangingBarPalette;

  const activeSrc = HANGING_BANNERS[bannerIndex]?.src || HANGING_BANNERS[0].src;
  const [allowedSrc, setAllowedSrc] = useState<string | null>(() =>
    isInstantImageUrl(activeSrc) ? activeSrc : null
  );

  // Pace hanging banner image load through the shared queue instead of preloading all 6 at once
  useEffect(() => {
    if (isInstantImageUrl(activeSrc)) {
      setAllowedSrc(activeSrc);
      return;
    }
    let cancelled = false;
    const release = acquireImageLoadSlot(activeSrc, false, () => {
      if (!cancelled) setAllowedSrc(activeSrc);
    });
    return () => {
      cancelled = true;
      release();
    };
  }, [activeSrc]);

  // Quietly warm only the next banner right before its turn while hidden
  useEffect(() => {
    if (phase !== 'hidden') return;
    const nextIdx = (bannerIndex + 1) % HANGING_BANNERS.length;
    const nextSrc = HANGING_BANNERS[nextIdx]?.src;
    if (!nextSrc) return;
    let cancelWarm: (() => void) | null = null;
    const t = window.setTimeout(() => {
      cancelWarm = warmSingleImageUrl(nextSrc);
    }, 3500);
    return () => {
      window.clearTimeout(t);
      cancelWarm?.();
    };
  }, [phase, bannerIndex]);

  // Continuous cycle:
  // slide down slowly (1.4s) -> remain visible (5s) -> retract into header (1.2s) -> wait (10s) -> next PNG
  useEffect(() => {
    let cancelled = false;
    const timers: number[] = [];

    const schedule = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        if (!cancelled) fn();
      }, ms);
      timers.push(id);
    };

    const runCycle = () => {
      setPhase('entering');

      schedule(() => {
        setPhase('visible');

        schedule(() => {
          setPhase('retracting');

          schedule(() => {
            setPhase('hidden');

            schedule(() => {
              setBannerIndex((prev) => (prev + 1) % HANGING_BANNERS.length);
              // Give the browser a frame to apply the next PNG while hidden before sliding down
              schedule(() => {
                runCycle();
              }, 60);
            }, NEXT_BANNER_INTERVAL_MS);
          }, SLIDE_UP_MS);
        }, VISIBLE_HOLD_MS);
      }, SLIDE_DOWN_MS);
    };

    schedule(runCycle, INITIAL_START_MS);

    return () => {
      cancelled = true;
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  const current = HANGING_BANNERS[bannerIndex];
  const isShown = phase === 'entering' || phase === 'visible';
  const isRetracting = phase === 'retracting';

  const motionClass = isShown
    ? 'translate-y-0 duration-[1400ms] ease-out'
    : isRetracting
    ? '-translate-y-[118%] duration-[1200ms] ease-in'
    : '-translate-y-[118%] duration-0';

  const handleOfferClick = () => {
    if (onExploreOffer) {
      onExploreOffer();
      return;
    }
    const target = document.getElementById('homepage-catalog-section');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Standard centered PNG hanging sign when neither a discount nor a festive page decoration is active
  if (!showDualThemedBars) {
    return (
      <div
        aria-live="off"
        data-testid="homepage-hanging-banner-layer"
        className="fixed top-14 sm:top-16 inset-x-0 z-[35] pointer-events-none flex justify-center overflow-hidden pb-4"
      >
        <div className={`will-change-transform transition-transform ${motionClass}`}>
          <button
            type="button"
            onClick={onSignIn}
            disabled={!isShown}
            tabIndex={isShown ? 0 : -1}
            aria-label="Sign in for more features"
            data-testid="homepage-hanging-banner-btn"
            className={`group block bg-transparent border-0 p-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded-xl ${
              isShown ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
            }`}
          >
            {allowedSrc === current.src || isInstantImageUrl(current.src) ? (
              <img
                src={current.src}
                alt="Sign in for more features"
                draggable={false}
                onLoad={() => markImageUrlLoaded(current.src)}
                className={`${current.topOffsetClass} w-28 sm:w-32 md:w-36 h-auto select-none drop-shadow-[0_10px_16px_rgba(15,23,42,0.26)] transition-transform duration-300 group-hover:scale-[1.03] group-active:scale-[0.98]`}
              />
            ) : (
              <span aria-hidden="true" className="block w-28 sm:w-32 md:w-36 h-12" />
            )}
          </button>
        </div>
      </div>
    );
  }

  // Discount / Festive active state:
  // Reposition the Sign-In hanging bar further to the right to align cleanly with the themed Discount / Festival Name bar,
  // applying the active theme color palette uniformly across ALL hanging bars.
  return (
    <div
      aria-live="off"
      data-testid="homepage-hanging-banner-layer"
      className="fixed top-14 sm:top-16 inset-x-0 z-[35] pointer-events-none overflow-hidden pb-5"
    >
      <div className="max-w-7xl mx-auto px-2.5 sm:px-5 flex items-start justify-between gap-2.5 sm:gap-6">
        {/* Left / Center-Left Extendable Discount & Festival Name Bar */}
        <div className={`will-change-transform transition-transform ${motionClass}`}>
          <button
            type="button"
            onClick={handleOfferClick}
            disabled={!isShown}
            tabIndex={isShown ? 0 : -1}
            aria-label={`${decor.barTitle || 'Active Offer'} — view discounted products`}
            data-testid="homepage-offer-hanging-bar"
            className={`group relative flex flex-col items-center focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded-b-xl ${
              isShown ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
            }`}
          >
            {/* Theme-colored top hanging cords/rails */}
            <div className="w-16 sm:w-20 flex items-center justify-between px-2">
              <span
                className="w-[2px] h-2 sm:h-2.5 rounded-b-full"
                style={{ backgroundColor: palette.accent }}
              />
              <span
                className="w-[2px] h-2 sm:h-2.5 rounded-b-full"
                style={{ backgroundColor: palette.accent }}
              />
            </div>

            {/* Main themed hanging nameplate — uses active custom header BG */}
            <div
              className="relative overflow-hidden px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-xl border transition-transform duration-300 group-hover:scale-[1.03] group-active:scale-[0.98] max-w-[54vw] sm:max-w-[260px]"
              style={{
                background: palette.bg,
                borderColor: palette.border,
                color: palette.text,
                boxShadow: palette.isLight
                  ? `0 8px 18px -5px rgba(15,23,42,0.22), inset 0 1px 0 rgba(255,255,255,0.78)`
                  : `0 8px 18px -5px ${palette.glow}, inset 0 1px 0 rgba(255,255,255,0.22)`,
              }}
            >
              <HeaderFestiveParticles
                theme={decor.theme}
                active={decor.active}
                isDiscountLive={decor.isDiscountLive}
                effectLevel={decor.effectLevel}
                compact
              />
              {decor.effectLevel !== 'off' && (
                <span
                  aria-hidden="true"
                  className="np-decor-trim-sheen pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/30 to-transparent"
                />
              )}
              <div
                className="relative z-10 flex items-center gap-1 min-w-0"
                style={{
                  textShadow: palette.isLight
                    ? '0 1px 6px rgba(255,255,255,0.9)'
                    : '0 1px 5px rgba(0,0,0,0.55)',
                }}
              >
                <Sparkles
                  size={11}
                  className="shrink-0"
                  style={{ color: palette.accent }}
                  aria-hidden="true"
                />
                <span className="text-[10px] sm:text-xs font-black tracking-wide uppercase truncate leading-tight">
                  {decor.barTitle || 'General Shopping / Sale'}
                </span>
              </div>
              {decor.barSublabel && (
                <p
                  className="relative z-10 text-[9px] sm:text-[10px] font-extrabold font-mono tabular-nums tracking-wide mt-0.5 text-center truncate"
                  style={{
                    color: palette.subText,
                    textShadow: palette.isLight
                      ? '0 1px 6px rgba(255,255,255,0.92)'
                      : '0 1px 4px rgba(0,0,0,0.55)',
                  }}
                >
                  {decor.barSublabel}
                </p>
              )}
            </div>
          </button>
        </div>

        {/* Right-Repositioned Sign-In Hanging Sign — uses the exact same custom header BG */}
        <div className={`will-change-transform transition-transform ${motionClass}`}>
          <button
            type="button"
            onClick={onSignIn}
            disabled={!isShown}
            tabIndex={isShown ? 0 : -1}
            aria-label="Sign in for more features"
            data-testid="homepage-hanging-banner-btn"
            className={`group relative flex flex-col items-center bg-transparent border-0 p-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded-b-xl ${
              isShown ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
            }`}
          >
            {/* Matching top hanging mounting bar with custom header BG */}
            <div
              className="relative overflow-hidden w-24 sm:w-28 md:w-32 px-2 py-0.5 rounded-b-lg border border-t-0 flex items-center justify-center gap-1 shadow-sm"
              style={{
                background: palette.bg,
                borderColor: palette.border,
                color: palette.text,
                boxShadow: palette.isLight
                  ? `0 6px 14px -4px rgba(15,23,42,0.20), inset 0 1px 0 rgba(255,255,255,0.78)`
                  : `0 6px 14px -4px ${palette.glow}, inset 0 1px 0 rgba(255,255,255,0.2)`,
              }}
            >
              <span
                className="relative z-10 w-1 h-1 rounded-full shrink-0"
                style={{ backgroundColor: palette.accent }}
              />
              <span
                className="relative z-10 text-[9px] sm:text-[10px] font-extrabold uppercase tracking-wider whitespace-nowrap"
                style={{
                  color: palette.text,
                  textShadow: palette.isLight
                    ? '0 1px 6px rgba(255,255,255,0.92)'
                    : '0 1px 4px rgba(0,0,0,0.55)',
                }}
              >
                Sign In
              </span>
              <span
                className="relative z-10 w-1 h-1 rounded-full shrink-0"
                style={{ backgroundColor: palette.accent }}
              />
            </div>

            {/* Clean unboxed transparent Sign-In PNG hanging directly from the theme-colored mounting bar */}
            {allowedSrc === current.src || isInstantImageUrl(current.src) ? (
              <img
                src={current.src}
                alt="Sign in for more features"
                draggable={false}
                onLoad={() => markImageUrlLoaded(current.src)}
                style={{
                  filter: `drop-shadow(0 8px 14px ${palette.glow}) drop-shadow(0 4px 6px rgba(15,23,42,0.28))`,
                }}
                className={`${current.topOffsetClass} w-24 sm:w-28 md:w-32 h-auto select-none transition-transform duration-300 group-hover:scale-[1.03] group-active:scale-[0.98]`}
              />
            ) : (
              <span aria-hidden="true" className="block w-24 sm:w-28 md:w-32 h-10" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
