import React, { useEffect, useMemo, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { resolvePageDecor } from '../data/pageDecorThemes';
import { HeaderFestiveParticles } from './PageDecorAtmosphere';

const HANGING_PLAQUES = [
  {
    bg: 'linear-gradient(180deg, #5c3a21 0%, #3f2613 100%)',
    border: '#c8964b',
    cord: '#b8833a',
    titleColor: '#fde68a',
    subColor: '#fffbeb',
    glow: 'rgba(180, 120, 40, 0.32)'
  },
  {
    bg: 'linear-gradient(180deg, #1e293b 0%, #0f172a 100%)',
    border: '#f59e0b',
    cord: '#d97706',
    titleColor: '#fcd34d',
    subColor: '#f1f5f9',
    glow: 'rgba(245, 158, 11, 0.28)'
  },
  {
    bg: 'linear-gradient(180deg, #065f46 0%, #064e3b 100%)',
    border: '#6ee7b7',
    cord: '#34d399',
    titleColor: '#fef3c7',
    subColor: '#ecfdf5',
    glow: 'rgba(16, 185, 129, 0.28)'
  },
  {
    bg: 'linear-gradient(180deg, #7f1d1d 0%, #450a0a 100%)',
    border: '#fbbf24',
    cord: '#f59e0b',
    titleColor: '#fde68a',
    subColor: '#fef2ff',
    glow: 'rgba(220, 38, 38, 0.28)'
  },
  {
    bg: 'linear-gradient(180deg, #312e81 0%, #1e1b4b 100%)',
    border: '#a5b4fc',
    cord: '#818cf8',
    titleColor: '#fde68a',
    subColor: '#eef2ff',
    glow: 'rgba(99, 102, 241, 0.28)'
  },
  {
    bg: 'linear-gradient(180deg, #27272a 0%, #18181b 100%)',
    border: '#e4e4e7',
    cord: '#a1a1aa',
    titleColor: '#fafafa',
    subColor: '#d4d4d8',
    glow: 'rgba(24, 24, 27, 0.32)'
  }
] as const;

const DISMISS_STORAGE_KEY = 'np_homepage_banner_dismissed_v1';
const INITIAL_START_MS = 12000;
const SLIDE_DOWN_MS = 1200;
const VISIBLE_HOLD_MS = 5000;
const SLIDE_UP_MS = 1000;
const NEXT_BANNER_INTERVAL_MS = 24000;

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
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(DISMISS_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [bannerIndex, setBannerIndex] = useState(0);
  const [phase, setPhase] = useState<BannerPhase>('hidden');
  const [now, setNow] = useState(() => Date.now());

  const handleDismiss = (e: React.MouseEvent) => {
    e.stopPropagation();
    setDismissed(true);
    setPhase('hidden');
    try {
      sessionStorage.setItem(DISMISS_STORAGE_KEY, '1');
    } catch {
      /* ignore */
    }
  };

  // Refresh clock gently so scheduled/expiring discounts update live
  useEffect(() => {
    if (dismissed) return;
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [dismissed]);

  const decor = useMemo(() => resolvePageDecor(settings, now), [settings, now]);
  const showDualThemedBars = decor.isDiscountLive || decor.active;
  const palette = decor.hangingBarPalette;

  // Calm cycle starting only after >=12s dwell (no arrival interruption):
  // slide down (1.2s) -> remain visible (5s) -> retract into header (1s) -> rest (24s) -> next plaque style
  useEffect(() => {
    if (dismissed) return;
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
              setBannerIndex((prev) => (prev + 1) % HANGING_PLAQUES.length);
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
  }, [dismissed]);

  if (dismissed) return null;

  const plaque = HANGING_PLAQUES[bannerIndex % HANGING_PLAQUES.length];
  const isShown = phase === 'entering' || phase === 'visible';
  const isRetracting = phase === 'retracting';

  const motionClass = isShown
    ? 'translate-y-0 duration-[1200ms] ease-out'
    : isRetracting
    ? '-translate-y-[118%] duration-[1000ms] ease-in'
    : '-translate-y-[118%] duration-0';

  const handleOfferClick = () => {
    if (onExploreOffer) {
      onExploreOffer();
      return;
    }
    const target = document.getElementById('homepage-catalog-section');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Standard centered vector hanging sign when neither a discount nor a festive page decoration is active
  if (!showDualThemedBars) {
    return (
      <div
        aria-live="off"
        data-testid="homepage-hanging-banner-layer"
        className="fixed top-14 sm:top-16 inset-x-0 z-[35] pointer-events-none flex justify-center overflow-hidden pb-4"
      >
        <div className={`relative will-change-transform transition-transform flex items-end gap-1.5 ${motionClass}`}>
          <button
            type="button"
            onClick={onSignIn}
            disabled={!isShown}
            tabIndex={isShown ? 0 : -1}
            aria-label="Sign in for more features"
            data-testid="homepage-hanging-banner-btn"
            className={`group flex flex-col items-center bg-transparent border-0 p-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded-xl ${
              isShown ? 'pointer-events-auto cursor-pointer' : 'pointer-events-none'
            }`}
          >
            <div className="w-20 sm:w-24 flex items-center justify-between px-3">
              <span className="w-[2px] h-2.5 sm:h-3 rounded-b-full" style={{ backgroundColor: plaque.cord }} />
              <span className="w-[2px] h-2.5 sm:h-3 rounded-b-full" style={{ backgroundColor: plaque.cord }} />
            </div>
            <div
              className="px-4 py-1.5 sm:py-2 rounded-xl border-[1.5px] text-center transition-transform duration-300 group-hover:scale-[1.03] group-active:scale-[0.98]"
              style={{
                background: plaque.bg,
                borderColor: plaque.border,
                boxShadow: `0 10px 20px -5px ${plaque.glow}, 0 4px 10px -3px rgba(15,23,42,0.32), inset 0 1px 0 rgba(255,255,255,0.22)`
              }}
            >
              <span
                className="block text-[11px] sm:text-xs font-black tracking-wider uppercase leading-none"
                style={{ color: plaque.titleColor, textShadow: '0 1px 3px rgba(0,0,0,0.45)' }}
              >
                SIGN IN
              </span>{' '}
              <span
                className="block text-[9px] sm:text-[10px] font-semibold tracking-tight leading-tight mt-0.5 whitespace-nowrap"
                style={{ color: plaque.subColor, textShadow: '0 1px 2px rgba(0,0,0,0.4)' }}
              >
                for more Features
              </span>
            </div>
          </button>
          {isShown && (
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss sign-in banner"
              className="pointer-events-auto mb-0.5 w-9 h-9 rounded-full bg-slate-900/75 hover:bg-slate-900 text-white border border-white/25 shadow-md flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              <X size={15} strokeWidth={2.5} aria-hidden="true" />
            </button>
          )}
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
        <div className={`relative will-change-transform transition-transform flex items-end gap-1.5 ${motionClass}`}>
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
              aria-hidden="true"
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

            {/* Clean themed vector Sign-In plaque hanging directly from the theme-colored mounting bar */}
            <div className="w-16 sm:w-20 flex items-center justify-between px-2">
              <span className="w-[2px] h-1.5 rounded-b-full" style={{ backgroundColor: palette.accent }} />
              <span className="w-[2px] h-1.5 rounded-b-full" style={{ backgroundColor: palette.accent }} />
            </div>
            <div
              className="px-3 sm:px-3.5 py-1 sm:py-1.5 rounded-xl border text-center transition-transform duration-300 group-hover:scale-[1.03] group-active:scale-[0.98]"
              style={{
                background: palette.bg,
                borderColor: palette.border,
                color: palette.text,
                boxShadow: palette.isLight
                  ? `0 8px 18px -5px rgba(15,23,42,0.22), inset 0 1px 0 rgba(255,255,255,0.78)`
                  : `0 8px 18px -5px ${palette.glow}, inset 0 1px 0 rgba(255,255,255,0.22)`
              }}
            >
              <span className="block text-[10px] sm:text-xs font-black tracking-wide uppercase leading-none">
                SIGN IN
              </span>{' '}
              <span
                className="block text-[8px] sm:text-[9px] font-semibold leading-tight mt-0.5 whitespace-nowrap"
                style={{ color: palette.subText }}
              >
                for more Features
              </span>
            </div>
          </button>
          {isShown && (
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss homepage banners"
              className="pointer-events-auto mb-0.5 w-9 h-9 rounded-full bg-slate-900/75 hover:bg-slate-900 text-white border border-white/25 shadow-md flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              <X size={15} strokeWidth={2.5} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
