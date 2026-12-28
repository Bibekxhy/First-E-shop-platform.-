import React, { useCallback, useEffect, useRef, useState } from 'react';
import '../styles/worlds/baryon.css';
import { getCustomGridPackById } from '../data/customGridPacks';
import {
  getActiveGridAudioStart,
  playGridStageAudio,
  preloadBaryonBlastSfx,
} from '../utils/customGridAudio';
import {
  BaryonParticleCanvas,
  type BaryonPhase,
} from './BaryonParticleCanvas';
import { isPreviewProxyHost, isRateLimited } from '../utils/rateLimitBackoff';
import {
  applyImmediateWorldSurface,
  cancelWorldHaptic,
  clearWholeShowSeismic,
  getMobileGpuProfile,
  predecodeWorldImages,
  useActiveScrollDim,
  useModalOrTabPaused,
  useTapToSkipIntro,
} from '../utils/worldMotionPrefs';
import {
  cancelWorldBlast,
  subscribeAtomicWorldSwap,
  triggerWorldBlast,
} from '../utils/worldBlastOrchestrator';

interface OriginMetrics {
  x: number;
  y: number;
  maxR: number;
  vw: number;
  vh: number;
}

interface BaryonWorldOverlayProps {
  /** True only when the Customer Shop portal is actively mounted for a signed-in customer */
  isCustomerShop: boolean;
  /** Current grid column count (1..4) */
  columns: number;
  /** Active store customGridPackId */
  customGridPackId?: string;
  /** True only when the signed-in customer account has enabled Animations */
  accountAnimationsEnabled?: boolean;
  /** True only when the signed-in customer account has enabled Music */
  accountMusicEnabled?: boolean;
  /** Store-level animation kill switch */
  animationsDisabled?: boolean;
  /** True while SlideMenuDrawer / Settings is covering the viewport so the strike waits until it closes */
  isDrawerOpen?: boolean;
  /** Notifies App shell when the dark molten Baryon Mode surface styling should apply */
  onRealmSurfaceChange: (active: boolean) => void;
}

const SPREAD_DURATION_MS = 1220;
const PEAK_PULSE_OFFSET_MS = 300;
const SHAKE_DURATION_MS = 1680;
const CLOSE_DURATION_MS = 380;

function measureGridButtonOrigin(slot: number): OriginMetrics {
  if (typeof window === 'undefined') {
    return { x: 200, y: 88, maxR: 1200, vw: 390, vh: 844 };
  }
  const vw = window.innerWidth || 390;
  const vh = window.innerHeight || 844;
  const btn =
    document.querySelector<HTMLElement>(`[data-grid-col-btn="${slot}"]`) ||
    document.querySelector<HTMLElement>(`[data-testid="cust-cols-btn-${slot}"]`);

  let x = vw * 0.5;
  let y = 88;
  if (btn) {
    const rect = btn.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      x = Math.round(rect.left + rect.width / 2);
      y = Math.round(rect.top + rect.height / 2);
    }
  }

  const dx = Math.max(x, vw - x);
  const dy = Math.max(y, vh - y);
  const maxR = Math.ceil(Math.hypot(dx, dy)) + 84;
  return { x, y, maxR, vw, vh };
}

function getShakeTarget(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector<HTMLElement>('[data-tsukuyomi-shake-target="true"]');
}

function clearShopMotionClasses(): void {
  const target = getShakeTarget();
  if (target) {
    target.classList.remove('np-baryon-inhale', 'np-baryon-shake');
  }
  clearWholeShowSeismic();
  cancelWorldHaptic();
  if (typeof document !== 'undefined') {
    document
      .querySelectorAll<HTMLElement>('.np-baryon-card-hit, .np-baryon-card-peak')
      .forEach((el) => el.classList.remove('np-baryon-card-hit', 'np-baryon-card-peak'));
  }
}

export const BaryonWorldOverlay: React.FC<BaryonWorldOverlayProps> = ({
  isCustomerShop,
  columns,
  customGridPackId,
  accountAnimationsEnabled = false,
  accountMusicEnabled = false,
  animationsDisabled = false,
  isDrawerOpen = false,
  onRealmSurfaceChange,
}) => {
  const animationsEnabled = Boolean(isCustomerShop && accountAnimationsEnabled);
  const musicEnabled = Boolean(isCustomerShop && accountMusicEnabled);

  const activePack = getCustomGridPackById(customGridPackId);
  const worldAnim =
    activePack?.worldAnimation?.id === 'baryon' ? activePack.worldAnimation : null;
  const triggerSlot = worldAnim?.triggerSlot ?? 4;

  const shouldBeActive = Boolean(
    isCustomerShop && worldAnim && animationsEnabled && columns === triggerSlot
  );

  const [phase, setPhase] = useState<BaryonPhase>('idle');
  const [bgRevealed, setBgRevealed] = useState(false);
  const [origin, setOrigin] = useState<OriginMetrics>(() => ({
    x: 200,
    y: 88,
    maxR: 1400,
    vw: 390,
    vh: 844,
  }));
  const [strikeKey, setStrikeKey] = useState(0);
  const [replayNonce, setReplayNonce] = useState(0);

  const phaseRef = useRef<BaryonPhase>('idle');
  phaseRef.current = phase;
  const bgRevealedRef = useRef<boolean>(false);
  bgRevealedRef.current = bgRevealed;
  const lastReplayAtRef = useRef<number>(0);

  const noMotion = animationsDisabled;

  const prevColumnsRef = useRef<number>(columns);
  const prevShouldBeActiveRef = useRef<boolean>(false);
  const prevDrawerOpenRef = useRef<boolean>(isDrawerOpen);
  const prevReplayNonceRef = useRef<number>(0);
  const activePackRef = useRef(activePack);
  activePackRef.current = activePack;
  const originRef = useRef<OriginMetrics>(origin);
  originRef.current = origin;
  const cachedCardHitsRef = useRef<Array<{ el: HTMLElement; delay: number }>>([]);
  const timersRef = useRef<number[]>([]);
  const audioUnsubRef = useRef<(() => void) | null>(null);
  const lastAtomicSwapAtRef = useRef<number>(0);
  const onSurfaceChangeRef = useRef(onRealmSurfaceChange);
  onSurfaceChangeRef.current = onRealmSurfaceChange;

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
    if (audioUnsubRef.current) {
      audioUnsubRef.current();
      audioUnsubRef.current = null;
    }
  }, []);

  const schedule = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id);
      fn();
    }, ms);
    timersRef.current.push(id);
  }, []);

  const skipIntroToActive = useCallback(() => {
    clearTimers();
    cancelWorldBlast('baryon');
    clearShopMotionClasses();
    applyImmediateWorldSurface('baryon', true);
    setBgRevealed(true);
    onSurfaceChangeRef.current(true);
    setPhase('active');
  }, [clearTimers]);

  const canvasPaused = useModalOrTabPaused(phase === 'active' && !noMotion);
  const scrollDimmed = useActiveScrollDim(phase === 'active' && !noMotion);
  useTapToSkipIntro(!noMotion && phase === 'spreading', skipIntroToActive);

  // Pre-measure visible product cards during calm buildup so Frame 0 of detonation has ZERO layout reflows
  const premeasureCards = useCallback((strikeOrigin: OriginMetrics) => {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      cachedCardHitsRef.current = [];
      return;
    }
    if (!getMobileGpuProfile().allowPerCardWave) {
      cachedCardHitsRef.current = [];
      return;
    }
    const cards = document.querySelectorAll<HTMLElement>('[data-product-card-id]');
    const vh = window.innerHeight || 844;
    const maxR = Math.max(1, strikeOrigin.maxR);

    const hits: Array<{ el: HTMLElement; delay: number }> = [];
    for (let i = 0; i < cards.length && hits.length < 18; i++) {
      const card = cards[i];
      const rect = card.getBoundingClientRect();
      if (rect.bottom < -20 || rect.top > vh + 20) continue;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dist = Math.hypot(cx - strikeOrigin.x, cy - strikeOrigin.y);
      const norm = Math.min(0.95, Math.max(0.05, dist / maxR));
      const t = 1 - Math.pow(1 - norm, 1 / 3.25);
      hits.push({ el: card, delay: Math.round(t * 780) });
    }
    cachedCardHitsRef.current = hits;
  }, []);

  // Trigger a staggered molten-gold shockwave pulse using pre-measured rects (ZERO Frame-0 getBoundingClientRect!)
  const triggerCardWaveReaction = useCallback(
    (includePeakEcho = false) => {
      const hits = cachedCardHitsRef.current;
      if (!hits.length) return;

      for (const hit of hits) {
        schedule(() => {
          if (!hit.el.isConnected) return;
          hit.el.classList.add('np-baryon-card-hit');
          schedule(() => {
            hit.el.classList.remove('np-baryon-card-hit');
          }, 420);
        }, hit.delay);
      }

      // Secondary subtle pulse at +300ms (2.00s audio loudness peak of naruto-uzumaki-2/4.mp3)
      if (includePeakEcho) {
        schedule(() => {
          for (let i = 0; i < hits.length; i++) {
            const el = hits[i].el;
            if (!el.isConnected) continue;
            el.classList.add('np-baryon-card-peak');
            schedule(() => {
              el.classList.remove('np-baryon-card-peak');
            }, 340);
          }
        }, PEAK_PULSE_OFFSET_MS);
      }
    },
    [schedule]
  );

  // Lazily preload & GPU-decode all Baryon Mode world assets ahead of detonation
  const worldAnimId = worldAnim?.id ?? '';
  const skyUrl = worldAnim?.assets.baryonSky ?? '';
  const sealUrl = worldAnim?.assets.baryonSeal ?? '';
  const flameRingUrl = worldAnim?.assets.baryonFlameRing ?? '';
  const spritesUrl = worldAnim?.assets.baryonSprites ?? '';
  const embersUrl = worldAnim?.assets.embers ?? '';
  const tailsLeftUrl = worldAnim?.assets.kuramaTailsLeft ?? '';
  const tailsRightUrl = worldAnim?.assets.kuramaTailsRight ?? '';
  const kuramaAvatarUrl = worldAnim?.assets.kuramaAvatar ?? '';

  useEffect(() => {
    if (!isCustomerShop || !animationsEnabled || !worldAnimId || typeof window === 'undefined') {
      return;
    }
    if (isRateLimited()) return;
    if (musicEnabled) {
      preloadBaryonBlastSfx();
    }
    const urls = [
      sealUrl,
      flameRingUrl,
      skyUrl,
      kuramaAvatarUrl,
      tailsLeftUrl,
      tailsRightUrl,
      spritesUrl,
      embersUrl,
    ].filter(Boolean);
    const spacingMs = isPreviewProxyHost() ? 420 : 80;
    return predecodeWorldImages(urls, spacingMs, isRateLimited);
  }, [
    isCustomerShop,
    animationsEnabled,
    musicEnabled,
    worldAnimId,
    skyUrl,
    sealUrl,
    flameRingUrl,
    kuramaAvatarUrl,
    tailsLeftUrl,
    tailsRightUrl,
    spritesUrl,
    embersUrl,
  ]);

  // Keep origin fresh on resize
  useEffect(() => {
    if (phase === 'idle') return;
    const onResize = () => {
      setOrigin(measureGridButtonOrigin(triggerSlot));
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, [phase, triggerSlot]);

  // Allow tapping the already-active 4-column button to replay the synced Baryon Mode entrance on demand
  useEffect(() => {
    if (!shouldBeActive || typeof window === 'undefined') return;
    const onSlotTap = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ slot?: number; sameSlot?: boolean; atomicBlastTriggered?: boolean }>
      ).detail;
      if (detail?.atomicBlastTriggered) return;
      if (!detail?.sameSlot || Number(detail.slot) !== triggerSlot) return;
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (nowMs - lastReplayAtRef.current < 420) return;
      lastReplayAtRef.current = nowMs;
      setReplayNonce((n) => n + 1);
    };
    window.addEventListener('np-grid-slot-tap', onSlotTap);
    return () => window.removeEventListener('np-grid-slot-tap', onSlotTap);
  }, [shouldBeActive, triggerSlot]);

  // Listen for the exact atomic swap moment (44ms inside the 100% opaque WebGL2 Sakuga impact flash!)
  useEffect(() => {
    if (!isCustomerShop || !animationsEnabled || !worldAnim || noMotion) return;
    return subscribeAtomicWorldSwap(({ world }) => {
      if (world !== 'baryon') return;
      lastAtomicSwapAtRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
      clearTimers();
      clearShopMotionClasses();
      const freshOrigin = measureGridButtonOrigin(triggerSlot);
      originRef.current = freshOrigin;
      setOrigin(freshOrigin);
      premeasureCards(freshOrigin);

      // Mount volcanic Baryon sky at 100% readiness behind the opaque flash (zero visible snap!)
      setStrikeKey((k) => k + 1);
      setBgRevealed(true);
      setPhase('spreading');

      // Fire big blast-time catalog slam + slow-draining recoil right as the opaque flash parts (~20ms after swap)
      schedule(() => {
        const target = getShakeTarget();
        if (target) {
          target.classList.remove('np-baryon-inhale', 'np-baryon-shake');
          window.requestAnimationFrame(() => {
            target.classList.add('np-baryon-shake');
          });
          schedule(() => {
            target.classList.remove('np-baryon-shake');
          }, SHAKE_DURATION_MS + 60);
        }
        triggerCardWaveReaction(true);
      }, 20);

      // Sync React surface state cleanly once the WebGL2 solar plasma shockwave settles
      schedule(() => {
        onSurfaceChangeRef.current(true);
        setPhase('active');
      }, SPREAD_DURATION_MS);
    });
  }, [
    isCustomerShop,
    animationsEnabled,
    worldAnim,
    noMotion,
    triggerSlot,
    clearTimers,
    schedule,
    premeasureCards,
    triggerCardWaveReaction,
  ]);

  // Main Naruto Movie Baryon Mode lifecycle controller
  useEffect(() => {
    const wasActive = prevShouldBeActiveRef.current;
    const switchedIntoTrigger = prevColumnsRef.current !== triggerSlot && columns === triggerSlot;
    const drawerJustClosed = prevDrawerOpenRef.current && !isDrawerOpen;
    const isReplay = replayNonce !== prevReplayNonceRef.current;
    const keepRealmDuringReplay = isReplay && wasActive && bgRevealedRef.current;

    prevColumnsRef.current = columns;
    prevShouldBeActiveRef.current = shouldBeActive;
    prevDrawerOpenRef.current = isDrawerOpen;
    prevReplayNonceRef.current = replayNonce;

    if (shouldBeActive) {
      if (isDrawerOpen && phaseRef.current === 'idle') {
        return;
      }

      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (!isReplay && nowMs - lastAtomicSwapAtRef.current < 1600) {
        return;
      }

      if (
        !isReplay &&
        wasActive &&
        phaseRef.current !== 'idle' &&
        phaseRef.current !== 'closing' &&
        !(noMotion && phaseRef.current !== 'active')
      ) {
        return;
      }

      clearTimers();
      clearShopMotionClasses();
      const initialOrigin = measureGridButtonOrigin(triggerSlot);
      originRef.current = initialOrigin;
      setOrigin(initialOrigin);

      if (noMotion) {
        applyImmediateWorldSurface('baryon', true);
        setBgRevealed(true);
        setPhase('active');
        onSurfaceChangeRef.current(true);
        return;
      }

      const pack = activePackRef.current;
      if (!pack) return;

      const syncWithMusic = musicEnabled && (switchedIntoTrigger || isReplay || drawerJustClosed);
      if (!keepRealmDuringReplay) {
        applyImmediateWorldSurface('baryon', false);
        setBgRevealed(false);
        onSurfaceChangeRef.current(false);
      }

      let audioToken = 0;
      if (drawerJustClosed && musicEnabled) {
        audioToken = playGridStageAudio(pack, triggerSlot, { enabled: true });
      } else if (syncWithMusic) {
        const recent = getActiveGridAudioStart();
        if (recent && recent.packId === pack.id && recent.slot === triggerSlot) {
          audioToken = recent.token;
        }
      }

      triggerWorldBlast({
        world: 'baryon',
        pack,
        originX: initialOrigin.x,
        originY: initialOrigin.y,
        musicEnabled: syncWithMusic,
        audioToken,
        isReplay: keepRealmDuringReplay,
      });
      return;
    }

    // Immediate clean deactivation when leaving 4-column mode, turning Animations OFF, or closing pop-ups
    clearTimers();
    cancelWorldBlast('baryon');
    clearShopMotionClasses();
    applyImmediateWorldSurface('baryon', false);
    onSurfaceChangeRef.current(false);

    if (
      phaseRef.current === 'idle' ||
      phaseRef.current === 'building' ||
      phaseRef.current === 'inhale' ||
      noMotion
    ) {
      setBgRevealed(false);
      setPhase('idle');
      return;
    }

    setOrigin(measureGridButtonOrigin(triggerSlot));
    setPhase('closing');
    schedule(() => {
      setBgRevealed(false);
      setPhase('idle');
    }, CLOSE_DURATION_MS);
  }, [
    shouldBeActive,
    columns,
    triggerSlot,
    musicEnabled,
    noMotion,
    isDrawerOpen,
    replayNonce,
    clearTimers,
    schedule,
  ]);

  useEffect(() => {
    return () => {
      clearTimers();
      clearShopMotionClasses();
      applyImmediateWorldSurface('baryon', false);
      onSurfaceChangeRef.current(false);
    };
  }, [clearTimers]);

  if (phase === 'idle' || !worldAnim) return null;

  const centerShiftX = Math.round(origin.vw * 0.5 - origin.x);
  const centerShiftY = Math.round(origin.vh * 0.34 - origin.y);
  const waveScale = Math.max(3.2, Number(((origin.maxR * 2) / 320).toFixed(3)));

  const originStyle = {
    '--baryon-ox': `${origin.x}px`,
    '--baryon-oy': `${origin.y}px`,
    '--baryon-max-r': `${origin.maxR}px`,
    '--baryon-diameter': `${origin.maxR * 2}px`,
    '--baryon-wave-scale': `${waveScale}`,
    '--baryon-shift-x': `${centerShiftX}px`,
    '--baryon-shift-y': `${centerShiftY}px`,
  } as React.CSSProperties;

  const showBuildup = phase === 'building' || phase === 'inhale';
  // Strictly hide the Baryon background, atmosphere & tails until the blast triggers bgRevealed!
  const showWorldLayers =
    bgRevealed && (phase === 'spreading' || phase === 'active' || phase === 'closing');
  const clipPhaseClass = phase === 'closing' ? 'np-baryon-clip-close' : '';

  const layerRevealClass = phase === 'closing' ? 'np-baryon-layer-out' : '';

  return (
    <>

      {/* ACT I: Localized Chakra Gather Rings + Spinning Kurama Eight-Trigrams Seal on Button 4 (original shop BG untouched!) */}
      {showBuildup && (
        <div
          aria-hidden="true"
          data-testid="baryon-chakra-gather"
          data-baryon-phase={phase}
          className="fixed inset-0 z-[55] pointer-events-none overflow-hidden select-none"
          style={originStyle}
        >
          <div className="np-baryon-gather-ring" />
          <div className="np-baryon-gather-ring np-baryon-gather-ring--inward" />
          <div className="np-baryon-gather-core" />

          <div
            className={`np-baryon-btn-seal ${
              phase === 'inhale' ? 'np-baryon-btn-seal--flare' : ''
            }`}
          >
            <img
              src={worldAnim.assets.baryonSeal}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="w-11 h-11 sm:w-12 sm:h-12 object-contain"
            />
          </div>
        </div>
      )}

      {/* ACT II & III BACKDROP: Living Volcanic Eclipse Sky + Rotating Chakra Rings + Breathing Kurama Presence (z-[2]) */}
      {showWorldLayers && (
        <div
          key={`baryon-world-${strikeKey}`}
          aria-hidden="true"
          data-testid="baryon-world-backdrop"
          data-baryon-phase={phase}
          className={`fixed inset-0 z-[2] pointer-events-none overflow-hidden select-none ${clipPhaseClass}`}
          style={originStyle}
        >
          <div
            data-world-backdrop="true"
            className="absolute inset-0"
          >
          <div className="absolute inset-0 bg-[#120502]" />

          {/* Living Volcanic Eclipse Sky with slow theatrical camera drift */}
          <img
            src={worldAnim.assets.baryonSky}
            alt=""
            decoding="async"
            draggable={false}
            referrerPolicy="no-referrer"
            className="np-baryon-sky-drift absolute inset-0 w-full h-full object-cover object-[center_26%] opacity-95"
          />

          {/* Pulsing molten-gold solar core halo + rotating concentric energy rings */}
          <div className="np-baryon-core-halo absolute inset-0" />
          <div className="np-baryon-solar-ring absolute left-1/2 top-[26%] -translate-x-1/2 -translate-y-1/2" />

          {/* Ghostly Living Kurama Guardian breathing behind the eclipse sky (subtle & 100% readable behind cards) */}
          <div className="np-baryon-kurama-ambient absolute inset-x-0 top-[4%] sm:top-[2%] flex justify-center">
            <img
              src={worldAnim.assets.kuramaAvatar}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="w-[min(110vw,980px)] h-auto object-contain mix-blend-screen"
            />
          </div>

          {/* Balanced dark volcanic vignette anchoring card legibility */}
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at 50% 26%, rgba(251, 146, 60, 0.08) 0%, rgba(44, 11, 4, 0.38) 54%, rgba(12, 3, 1, 0.78) 100%)',
            }}
          />
          </div>
        </div>
      )}

      {/* FOREGROUND ATMOSPHERE: Pulsing Solar-Amber Heartbeat Frame + Rolling Volcanic Heat Haze (z-[23]) */}
      {showWorldLayers && (
        <div
          key={`baryon-atmo-${strikeKey}`}
          aria-hidden="true"
          className={`fixed inset-0 z-[23] pointer-events-none overflow-hidden select-none np-world-contain ${layerRevealClass}`}
          style={originStyle}
        >
          <div className="np-baryon-edge-heartbeat absolute inset-0" />
          <div className="np-baryon-heat-band np-baryon-heat-band--bottom" />
          <div className="np-baryon-heat-band np-baryon-heat-band--top" />
        </div>
      )}

      {/* LIVING WHIPPING NINE-TAILS CHAKRA CLOAK (LEFT & RIGHT SIDES) + BOTTOM BLAZE GLOW (z-[25], pointer-events-none) */}
      {showWorldLayers && (
        <div
          key={`baryon-tails-${strikeKey}`}
          aria-hidden="true"
          data-testid="baryon-tails-layer"
          className={`fixed inset-0 z-[25] pointer-events-none overflow-hidden select-none np-world-contain transition-opacity duration-300 ${
            scrollDimmed ? 'opacity-35' : 'opacity-100'
          } ${layerRevealClass}`}
          style={originStyle}
        >
          {/* Warm molten bottom volcanic fire glow */}
          <div className="np-baryon-bottom-blaze absolute inset-x-0 bottom-0 h-32 sm:h-40" />

          {/* LEFT Nine-Tails Chakra Ribbons (dual counter-phase layers for living billowing cloak motion!) */}
          <div className="np-baryon-tails-wrap np-baryon-tails-wrap--left">
            <img
              src={worldAnim.assets.kuramaTailsLeft}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="np-baryon-tails-back-left absolute inset-0 w-full h-full object-contain object-left mix-blend-screen opacity-45"
            />
            <img
              src={worldAnim.assets.kuramaTailsLeft}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="np-baryon-tails-front-left relative w-full h-full object-contain object-left mix-blend-screen opacity-88"
            />
          </div>

          {/* RIGHT Nine-Tails Chakra Ribbons (dual counter-phase layers mirroring left side!) */}
          <div className="np-baryon-tails-wrap np-baryon-tails-wrap--right">
            <img
              src={worldAnim.assets.kuramaTailsRight}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="np-baryon-tails-back-right absolute inset-0 w-full h-full object-contain object-right mix-blend-screen opacity-45"
            />
            <img
              src={worldAnim.assets.kuramaTailsRight}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="np-baryon-tails-front-right relative w-full h-full object-contain object-right mix-blend-screen opacity-88"
            />
          </div>
        </div>
      )}

      {/* REAL-TIME 60FPS CANVAS ENGINE: Vortex + 5-Frame Fox-Fire Comets + 7 Embers + Kurama Golden Lightning */}
      <BaryonParticleCanvas
        phase={phase}
        originX={origin.x}
        originY={origin.y}
        maxRadius={origin.maxR}
        strikeKey={strikeKey}
        spritesUrl={worldAnim.assets.baryonSprites}
        embersUrl={worldAnim.assets.embers}
        disabled={noMotion}
        paused={canvasPaused}
      />

      {/* ACT II HERO CENTERPIECE: Kurama Roar Emergence surging cleanly behind the WebGL2 Baryon Core + Flame Ring */}
      {phase === 'spreading' && (
        <div
          key={`baryon-strike-${strikeKey}`}
          aria-hidden="true"
          data-testid="baryon-strike-fx"
          className="fixed inset-0 z-[56] pointer-events-none overflow-hidden select-none np-world-contain"
          style={originStyle}
        >
          {/* Fiery Kurama Roar Impact Emergence (the theatrical Naruto movie climax!) */}
          <div className="np-baryon-kurama-roar absolute inset-0 flex items-center justify-center">
            <img
              src={worldAnim.assets.kuramaAvatar}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="w-[min(104vw,920px)] max-h-[82vh] object-contain mix-blend-screen"
            />
          </div>
        </div>
      )}

      {/* ACT IV CLOSING RIPPLE: Fast inward solar-amber drain back into the 4-column button */}
      {phase === 'closing' && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[55] pointer-events-none overflow-hidden select-none"
          style={originStyle}
        >
          <div className="np-baryon-plasma-retract" />
        </div>
      )}
    </>
  );
};
