import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import '../styles/customGridHud.css';
import {
  getCustomGridPackById,
  getCustomGridPowerTier,
  isOpaqueGridAsset,
  type CustomGridPack,
  type GridColumnSlot
} from '../data/customGridPacks';
import {
  playGridStageAudio,
  preloadGridPackAudio,
  stopGridAudio
} from '../utils/customGridAudio';
import { isPreviewProxyHost, isRateLimited } from '../utils/rateLimitBackoff';

interface CustomerGridPopupHudProps {
  visible: boolean;
  columns: GridColumnSlot;
  changeKey: number;
  customGridPackId?: string;
  animationsDisabled?: boolean;
  /** True only when signed into a customer account that enabled Music in its own settings */
  musicEnabled?: boolean;
  /** True when the signed-in customer enabled Close Grid Pop-up (overrides owner-selected pop-ups) */
  popupClosed?: boolean;
}

type PopupPhase = 'hidden' | 'showing' | 'swap-exiting' | 'exiting';

const EXIT_FALLBACK_MS = 440;
const SWAP_EXIT_FALLBACK_MS = 300;
const COLUMN_SLOTS: readonly GridColumnSlot[] = [1, 2, 3, 4];

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const measureHeaderBottomPx = (): number => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 104;
  const header =
    document.querySelector<HTMLElement>('#np-app-shell > header') ||
    document.querySelector<HTMLElement>('header');
  if (header) {
    const rect = header.getBoundingClientRect();
    if (rect.height > 0 && rect.bottom > 0) {
      return Math.ceil(rect.bottom);
    }
  }
  return window.innerWidth >= 768 ? 60 : 104;
};

const computeHudTopPx = (pack: CustomGridPack | null): number => {
  const headerBottom = measureHeaderBottomPx();
  const isSmUp = typeof window !== 'undefined' ? window.innerWidth >= 640 : false;
  if (!pack) {
    return headerBottom + 16;
  }
  if (pack.id === 'jiraiya') {
    return headerBottom + (isSmUp ? 88 : 82);
  }
  if (pack.fxMotion === 'radial-impact') {
    return headerBottom + (isSmUp ? 78 : 70);
  }
  if (pack.fxMotion === 'poof-burst') {
    return headerBottom + (isSmUp ? 64 : 62);
  }
  if (pack.fxMotion === 'katana-slash' || pack.fxMotion === 'system-boot') {
    return headerBottom + (isSmUp ? 42 : 46);
  }
  return headerBottom + (isSmUp ? 60 : 58);
};

const getFxLayerSizeClass = (pack: CustomGridPack): string => {
  switch (pack.fxMotion) {
    case 'katana-slash':
      return 'w-40 sm:w-44 h-auto max-h-36 object-contain';
    case 'system-boot':
      return 'w-44 sm:w-52 h-auto max-h-36 object-contain';
    case 'radial-impact':
      return 'w-48 sm:w-56 h-auto object-contain';
    default:
      return 'w-44 h-44 sm:w-48 sm:h-48 object-contain';
  }
};

export const CustomerGridPopupHud: React.FC<CustomerGridPopupHudProps> = ({
  visible,
  columns,
  changeKey,
  customGridPackId,
  animationsDisabled = false,
  musicEnabled = false,
  popupClosed = false
}) => {
  const activePack = getCustomGridPackById(customGridPackId);
  const activePackId = activePack?.id ?? '';
  // Suppress the 4th-column pop-up visual only for full-centerpiece world packs (slots 1..3 and Slot 4 music stay active!)
  const suppressDedicatedFourthPopup =
    (activePackId === 'jiraiya' || activePackId === 'sung-jinwoo') && columns === 4;
  const effectiveVisible = visible && !suppressDedicatedFourthPopup;

  const [phase, setPhase] = useState<PopupPhase>(
    effectiveVisible && !popupClosed ? 'showing' : 'hidden'
  );
  const [displayedSlot, setDisplayedSlot] = useState<GridColumnSlot>(columns);
  const [enterKey, setEnterKey] = useState(0);
  const [hudTopPx, setHudTopPx] = useState<number>(() => computeHudTopPx(activePack));

  const phaseRef = useRef<PopupPhase>(phase);
  phaseRef.current = phase;

  const displayedSlotRef = useRef<GridColumnSlot>(displayedSlot);
  displayedSlotRef.current = displayedSlot;

  const latestTargetRef = useRef({ visible: effectiveVisible, columns, changeKey, popupClosed });
  latestTargetRef.current = { visible: effectiveVisible, columns, changeKey, popupClosed };

  const lastCommittedChangeKeyRef = useRef<number>(changeKey);
  const lastPlayedAudioKeyRef = useRef<string>('');
  const fallbackTimerRef = useRef<number | null>(null);

  const clearFallbackTimer = useCallback(() => {
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
  }, []);

  // Quietly preload the 4 size-mapped poses plus FX overlay & climax SFX stamp
  // only when the customer has not closed grid pop-ups, staggered gently so we never trigger proxy 429 bursts.
  useEffect(() => {
    if (popupClosed || !activePackId || typeof window === 'undefined') return;
    if (isPreviewProxyHost() || isRateLimited()) return;
    const pack = getCustomGridPackById(activePackId);
    if (!pack) return;
    const urls = [...COLUMN_SLOTS.map((slot) => pack.images[slot]), pack.fxUrl, pack.sfxUrl];
    let cancelled = false;
    const timers: number[] = [];
    urls.forEach((src, index) => {
      const id = window.setTimeout(() => {
        if (cancelled || isRateLimited()) return;
        const img = new window.Image();
        img.decoding = 'async';
        img.src = src;
      }, index * 120);
      timers.push(id);
    });
    return () => {
      cancelled = true;
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [popupClosed, activePackId]);

  const prevAudioPackIdRef = useRef<string>(activePackId);
  useEffect(() => {
    if (prevAudioPackIdRef.current !== activePackId) {
      prevAudioPackIdRef.current = activePackId;
      stopGridAudio();
    }
  }, [activePackId]);

  // Lazily preload pack audio only when the signed-in customer account has pop-ups open and Music ON.
  useEffect(() => {
    if (popupClosed || !musicEnabled || !activePackId) {
      if (popupClosed || !musicEnabled) stopGridAudio();
      return;
    }
    preloadGridPackAudio(getCustomGridPackById(activePackId));
  }, [popupClosed, musicEnabled, activePackId]);

  // Play stage SFX (1..3) or climax theme (4) once per column switch when visible, pop-ups open & Music enabled.
  useEffect(() => {
    if (popupClosed || !visible || !musicEnabled || !activePackId || changeKey <= 0) return;
    const playKey = `${activePackId}:${columns}:${changeKey}`;
    if (lastPlayedAudioKeyRef.current === playKey) return;
    lastPlayedAudioKeyRef.current = playKey;
    playGridStageAudio(getCustomGridPackById(activePackId), columns, {
      enabled: true,
      skipIfRecentlyRequested: true,
    });
  }, [popupClosed, visible, musicEnabled, activePackId, columns, changeKey]);

  useEffect(() => {
    return () => clearFallbackTimer();
  }, [clearFallbackTimer]);

  // Keep HUD positioned cleanly below the live sticky header (handles 2-row mobile header, 1-row desktop header, banners, and resizes).
  useIsomorphicLayoutEffect(() => {
    if (popupClosed || (!effectiveVisible && phase === 'hidden')) return;
    const syncTop = () => {
      const nextTop = computeHudTopPx(getCustomGridPackById(activePackId));
      setHudTopPx((prev) => (prev === nextTop ? prev : nextTop));
    };
    syncTop();
    window.addEventListener('resize', syncTop, { passive: true });
    return () => window.removeEventListener('resize', syncTop);
  }, [popupClosed, effectiveVisible, phase, activePackId]);

  // Finalize either a full auto-dismiss shrink-out or a rapid column-switch shrink-out.
  const completeExitPhase = useCallback(() => {
    clearFallbackTimer();
    const currPhase = phaseRef.current;
    if (currPhase !== 'exiting' && currPhase !== 'swap-exiting') return;

    const latest = latestTargetRef.current;
    if (latest.popupClosed) {
      phaseRef.current = 'hidden';
      setPhase('hidden');
      return;
    }

    if (currPhase === 'swap-exiting' && latest.visible) {
      lastCommittedChangeKeyRef.current = latest.changeKey;
      displayedSlotRef.current = latest.columns;
      setDisplayedSlot(latest.columns);
      setEnterKey((k) => k + 1);
      phaseRef.current = 'showing';
      setPhase('showing');
      return;
    }

    phaseRef.current = 'hidden';
    setPhase('hidden');
  }, [clearFallbackTimer]);

  const scheduleFallback = useCallback(
    (delayMs: number) => {
      clearFallbackTimer();
      fallbackTimerRef.current = window.setTimeout(() => {
        fallbackTimerRef.current = null;
        completeExitPhase();
      }, delayMs);
    },
    [clearFallbackTimer, completeExitPhase]
  );

  // Synchronously drive the 4-phase lifecycle (hidden -> showing -> swap-exiting/exiting) before paint:
  // - Entry plays cleanly on the inner wrapper (`np-grid-popup-enter`).
  // - Exit ALWAYS plays on a separate, previously un-animated outer wrapper (`np-grid-popup-exit` / `np-grid-popup-exit-fast`)
  //   so the ENTIRE pop-up (character + FX aura + climax SFX stamp) unmistakably shrinks down to zero before disappearing
  //   both when leaving the screen AND when switching directly between grid columns (1 <-> 2 <-> 3 <-> 4).
  useIsomorphicLayoutEffect(() => {
    const noMotion = animationsDisabled;

    if (popupClosed) {
      clearFallbackTimer();
      phaseRef.current = 'hidden';
      setPhase('hidden');
      return;
    }

    const currPhase = phaseRef.current;

    if (!effectiveVisible) {
      if (currPhase === 'hidden') return;
      if (noMotion || suppressDedicatedFourthPopup) {
        clearFallbackTimer();
        phaseRef.current = 'hidden';
        setPhase('hidden');
        return;
      }
      if (currPhase === 'showing') {
        phaseRef.current = 'exiting';
        setPhase('exiting');
        scheduleFallback(EXIT_FALLBACK_MS);
      }
      // If already 'exiting' or 'swap-exiting', let the active shrink-out finish; completeExitPhase will hide it.
      return;
    }

    // effectiveVisible === true
    if (currPhase === 'hidden' || currPhase === 'exiting') {
      clearFallbackTimer();
      lastCommittedChangeKeyRef.current = changeKey;
      displayedSlotRef.current = columns;
      setDisplayedSlot(columns);
      setEnterKey((k) => k + 1);
      phaseRef.current = 'showing';
      setPhase('showing');
      return;
    }

    if (currPhase === 'swap-exiting') {
      // Already shrinking out the outgoing slot; latestTargetRef holds the newest slot so it pops in as soon as shrink completes.
      lastCommittedChangeKeyRef.current = changeKey;
      return;
    }

    // currPhase === 'showing' while already visible: check if user switched columns or re-tapped the active slot
    const slotChanged = columns !== displayedSlotRef.current;
    const tapChanged = changeKey !== lastCommittedChangeKeyRef.current;

    if (!slotChanged && !tapChanged) return;

    lastCommittedChangeKeyRef.current = changeKey;

    if (noMotion) {
      clearFallbackTimer();
      displayedSlotRef.current = columns;
      setDisplayedSlot(columns);
      setEnterKey((k) => k + 1);
      return;
    }

    // Shrink the outgoing pop-up rapidly to zero first, then pop in the newly chosen grid slot cleanly.
    phaseRef.current = 'swap-exiting';
    setPhase('swap-exiting');
    scheduleFallback(SWAP_EXIT_FALLBACK_MS);
  }, [
    popupClosed,
    effectiveVisible,
    suppressDedicatedFourthPopup,
    columns,
    changeKey,
    animationsDisabled,
    clearFallbackTimer,
    scheduleFallback
  ]);

  const handleExitAnimationEnd = useCallback(
    (e: React.AnimationEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      if (e.animationName !== 'npPopupFastShrinkOut') return;
      completeExitPhase();
    },
    [completeExitPhase]
  );

  if (
    popupClosed ||
    phase === 'hidden' ||
    ((activePackId === 'jiraiya' || activePackId === 'sung-jinwoo') && displayedSlot === 4)
  ) {
    return null;
  }

  const activeSlot = displayedSlot;
  const colLabel = activeSlot === 1 ? '1 Column' : `${activeSlot} Columns`;
  const isExiting = phase === 'exiting' || phase === 'swap-exiting';

  const outerExitClass = animationsDisabled
    ? ''
    : phase === 'exiting'
    ? 'np-grid-popup-exit'
    : phase === 'swap-exiting'
    ? 'np-grid-popup-exit-fast'
    : '';

  const innerEnterClass = animationsDisabled ? '' : 'np-grid-popup-enter';

  if (activePack) {
    const imgSrc = activePack.images[activeSlot];
    const isOpaque = isOpaqueGridAsset(imgSrc);
    const powerTier = getCustomGridPowerTier(activePack, activeSlot);
    const isPeakTier = powerTier === 4;
    const showFxOverlay = !(activePack.fxCleanBase && powerTier === 1);
    const activeKey = `custom-grid-${activePack.id}-${activeSlot}-${enterKey}`;

    const getImageClass = (opaque: boolean) =>
      opaque
        ? 'w-28 h-28 sm:w-32 sm:h-32 object-cover rounded-2xl shadow-xl ring-1 ring-black/10 dark:ring-white/15'
        : 'w-28 h-28 sm:w-32 sm:h-32 object-contain np-grid-char-crisp';

    const fxSizeClass = getFxLayerSizeClass(activePack);

    const renderFxNode = () => {
      if (!showFxOverlay) return null;

      const fxImg = (
        <img
          src={activePack.fxUrl}
          alt=""
          decoding="async"
          referrerPolicy="no-referrer"
          data-fx-polarity={activePack.fxPolarity}
          className={`np-grid-fx-img ${fxSizeClass}`}
        />
      );

      if (activePack.fxMotion === 'katana-slash') {
        if (animationsDisabled) return null;
        return (
          <div
            key={`fx-slash-${activeKey}`}
            aria-hidden="true"
            className="absolute inset-0 -m-8 z-20 flex items-center justify-center pointer-events-none"
          >
            <div className="np-grid-fx-katana-slash">{fxImg}</div>
          </div>
        );
      }

      if (activePack.fxMotion === 'orbital-gentle' || activePack.fxMotion === 'orbital-vortex') {
        const spinClass = animationsDisabled
          ? ''
          : activePack.fxMotion === 'orbital-gentle'
          ? 'np-grid-fx-spin-gentle'
          : 'np-grid-fx-spin-vortex';
        return (
          <div
            aria-hidden="true"
            className="absolute inset-0 -m-10 z-0 flex items-center justify-center pointer-events-none"
          >
            <div className="np-grid-fx-scale">
              <div className={animationsDisabled ? '' : 'np-grid-fx-pop'}>
                <div className={spinClass}>{fxImg}</div>
              </div>
            </div>
          </div>
        );
      }

      if (activePack.fxMotion === 'poof-burst') {
        return (
          <div
            aria-hidden="true"
            className="absolute inset-0 -m-10 z-0 flex items-center justify-center pointer-events-none"
          >
            <div className="np-grid-fx-scale">
              <div
                key={`fx-poof-${activeKey}`}
                className={animationsDisabled ? '' : 'np-grid-fx-poof'}
              >
                <div className={animationsDisabled ? '' : 'np-grid-fx-poof-breathe'}>
                  {fxImg}
                </div>
              </div>
            </div>
          </div>
        );
      }

      if (activePack.fxMotion === 'system-boot') {
        return (
          <div
            aria-hidden="true"
            className="absolute inset-0 -m-10 z-0 flex items-center justify-center pointer-events-none"
          >
            <div className="np-grid-fx-scale">
              <div className={animationsDisabled ? '' : 'np-grid-fx-system-boot'}>{fxImg}</div>
            </div>
          </div>
        );
      }

      // radial-impact (Saitama Speed-Lines / JJK Black Flash)
      return (
        <div
          key={`fx-radial-${activeKey}`}
          aria-hidden="true"
          className="absolute inset-0 -m-12 z-0 flex items-center justify-center pointer-events-none"
        >
          <div className="np-grid-fx-scale">
            <div className={animationsDisabled ? '' : 'np-grid-fx-radial-impact'}>{fxImg}</div>
          </div>
        </div>
      );
    };

    if (typeof document === 'undefined') return null;

    return createPortal(
      <div
        role="status"
        aria-live="polite"
        data-testid="gallery-pinch-hud"
        data-custom-grid-pack={activePack.id}
        data-popup-motion={activePack.popupMotion}
        data-grid-columns={activeSlot}
        data-power-tier={powerTier}
        data-transition-mode={isExiting ? 'exit' : 'enter'}
        style={{ top: `${hudTopPx}px` }}
        className="np-grid-hud-root fixed left-1/2 -translate-x-1/2 z-50 pointer-events-none select-none flex flex-col items-center"
      >
        {/* Dedicated outer exit wrapper: starts un-animated so npPopupFastShrinkOut always plays cleanly from 0% */}
        <div
          key={`hud-exit-${activePack.id}`}
          onAnimationEnd={handleExitAnimationEnd}
          className={`flex items-center justify-center ${outerExitClass}`}
        >
          {/* Inner entry wrapper: replays clean normal spring-in on each newly opened or swapped slot */}
          <div key={`hud-enter-${activePack.id}-${enterKey}`} className={innerEnterClass}>
            <div
              className={`relative w-28 h-28 sm:w-32 sm:h-32 ${
                animationsDisabled ? '' : 'np-grid-popup-float'
              }`}
            >
              {/* Custom anime FX behind character (or foreground katana cut-in for Zoro) */}
              {renderFxNode()}

              {/* Character stage with subtle column-matched zoom scaling */}
              <div className="relative z-10 w-full h-full np-grid-zoom-stage">
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className={isPeakTier && !animationsDisabled ? 'np-grid-popup-peak-punch' : ''}>
                    <img
                      src={imgSrc}
                      alt={`${activePack.name} — ${colLabel}`}
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className={getImageClass(isOpaque)}
                    />
                  </div>
                </div>
              </div>

              {/* Climax-only custom manga SFX stamp tucked across lower edge (travels cleanly with entry & shrink-out exit) */}
              {isPeakTier && (
                <div
                  key={`sfx-${activeKey}`}
                  aria-hidden="true"
                  className="absolute left-1/2 -translate-x-1/2 -bottom-4 sm:-bottom-5 z-30 pointer-events-none flex justify-center w-44 sm:w-48"
                >
                  <img
                    src={activePack.sfxUrl}
                    alt=""
                    decoding="async"
                    referrerPolicy="no-referrer"
                    data-sfx-tilt={activePack.sfxTilt}
                    data-sfx-polarity={activePack.sfxPolarity}
                    className="np-grid-sfx-stamp max-w-[10.5rem] sm:max-w-[12rem] max-h-16 object-contain"
                  />
                </div>
              )}
            </div>
          </div>
        </div>
        <span className="sr-only">{colLabel}</span>
      </div>,
      document.body
    );
  }

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="status"
      aria-live="polite"
      data-testid="gallery-pinch-hud"
      data-custom-grid-pack="default"
      data-grid-columns={activeSlot}
      data-transition-mode={isExiting ? 'exit' : 'enter'}
      style={{ top: `${hudTopPx}px` }}
      className="fixed left-1/2 -translate-x-1/2 z-50 pointer-events-none select-none"
    >
      <div
        key="hud-exit-default"
        onAnimationEnd={handleExitAnimationEnd}
        className={`flex items-center justify-center ${outerExitClass}`}
      >
        <div
          key={`hud-enter-default-${enterKey}`}
          className={`flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-slate-900/90 dark:bg-white/95 text-white dark:text-slate-900 shadow-lg border border-white/15 dark:border-slate-200 backdrop-blur-md ${innerEnterClass}`}
        >
          <span className="inline-flex items-center gap-0.5" aria-hidden="true">
            {Array.from({ length: activeSlot }).map((_, i) => (
              <span
                key={i}
                className="w-2 h-3 rounded-[2px] bg-emerald-400 dark:bg-emerald-600 inline-block"
              />
            ))}
          </span>
          <span className="text-xs font-bold tracking-tight tabular-nums whitespace-nowrap">
            {colLabel}
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
};
