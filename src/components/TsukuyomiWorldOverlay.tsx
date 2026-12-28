import React, { useCallback, useEffect, useRef, useState } from 'react';
import '../styles/worlds/tsukuyomi.css';
import { getCustomGridPackById } from '../data/customGridPacks';
import {
  getActiveGridAudioStart,
  playGridStageAudio,
  preloadTsukuyomiShatterSfx,
} from '../utils/customGridAudio';
import {
  TsukuyomiParticleCanvas,
  type TsukuyomiPhase,
} from './TsukuyomiParticleCanvas';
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
  headerBottom: number;
}

interface TsukuyomiWorldOverlayProps {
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
  /** Notifies App shell when the dark crimson Tsukuyomi surface styling should apply */
  onRealmSurfaceChange: (active: boolean) => void;
}

const SPREAD_DURATION_MS = 1160;
const SHAKE_DURATION_MS = 1650;
const CLOSE_DURATION_MS = 380;

function measureHeaderBottomPx(vw: number): number {
  if (typeof document === 'undefined') {
    return vw < 768 ? 118 : 78;
  }
  const header = document.querySelector<HTMLElement>('header');
  if (header) {
    const rect = header.getBoundingClientRect();
    if (rect.height > 20 && rect.bottom > 20) {
      return Math.round(rect.bottom);
    }
  }
  return vw < 768 ? 118 : 78;
}

function measureGridButtonOrigin(slot: number): OriginMetrics {
  if (typeof window === 'undefined') {
    return { x: 200, y: 88, maxR: 1200, vw: 390, vh: 844, headerBottom: 118 };
  }
  const vw = window.innerWidth || 390;
  const vh = window.innerHeight || 844;
  const headerBottom = measureHeaderBottomPx(vw);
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
  return { x, y, maxR, vw, vh, headerBottom };
}

function getShakeTarget(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector<HTMLElement>('[data-tsukuyomi-shake-target="true"]');
}

function clearShopMotionClasses(): void {
  const target = getShakeTarget();
  if (target) {
    target.classList.remove('np-tsukuyomi-inhale', 'np-tsukuyomi-shake');
  }
  clearWholeShowSeismic();
  cancelWorldHaptic();
  if (typeof document !== 'undefined') {
    document
      .querySelectorAll<HTMLElement>('.np-tsukuyomi-card-hit')
      .forEach((el) => el.classList.remove('np-tsukuyomi-card-hit'));
  }
}

export const TsukuyomiWorldOverlay: React.FC<TsukuyomiWorldOverlayProps> = ({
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
    activePack?.worldAnimation?.id === 'tsukuyomi' ? activePack.worldAnimation : null;
  const triggerSlot = worldAnim?.triggerSlot ?? 4;

  const shouldBeActive = Boolean(
    isCustomerShop && worldAnim && animationsEnabled && columns === triggerSlot
  );

  const [phase, setPhase] = useState<TsukuyomiPhase>('idle');
  const [bgRevealed, setBgRevealed] = useState(false);
  const [origin, setOrigin] = useState<OriginMetrics>(() => ({
    x: 200,
    y: 88,
    maxR: 1400,
    vw: 390,
    vh: 844,
    headerBottom: 118,
  }));
  const [strikeKey, setStrikeKey] = useState(0);
  const [replayNonce, setReplayNonce] = useState(0);

  const phaseRef = useRef<TsukuyomiPhase>('idle');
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
    cancelWorldBlast('tsukuyomi');
    clearShopMotionClasses();
    applyImmediateWorldSurface('tsukuyomi', true);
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
      hits.push({ el: card, delay: Math.round(t * 840) });
    }
    cachedCardHitsRef.current = hits;
  }, []);

  // Trigger a staggered crimson shockwave pulse using pre-measured card rects (ZERO Frame-0 getBoundingClientRect!)
  const triggerCardWaveReaction = useCallback(() => {
    const hits = cachedCardHitsRef.current;
    if (!hits.length) return;
    for (const hit of hits) {
      schedule(() => {
        if (!hit.el.isConnected) return;
        hit.el.classList.add('np-tsukuyomi-card-hit');
        schedule(() => {
          hit.el.classList.remove('np-tsukuyomi-card-hit');
        }, 420);
      }, hit.delay);
    }
  }, [schedule]);

  // Lazily preload & GPU-decode all Tsukuyomi world assets ahead of detonation
  const worldAnimId = worldAnim?.id ?? '';
  const moonSkyUrl = worldAnim?.assets.moonSky ?? '';
  const mangekyoUrl = worldAnim?.assets.mangekyo ?? '';
  const vortexRingUrl = worldAnim?.assets.vortexRing ?? '';
  const crowsUrl = worldAnim?.assets.crows ?? '';
  const crowsSpritesUrl = worldAnim?.assets.crowsSprites ?? '';
  const feathersUrl = worldAnim?.assets.feathers ?? '';
  const amaterasuUrl = worldAnim?.assets.amaterasu ?? '';

  useEffect(() => {
    if (!isCustomerShop || !animationsEnabled || !worldAnimId || typeof window === 'undefined') {
      return;
    }
    if (isRateLimited()) return;
    const urls = [
      crowsSpritesUrl,
      mangekyoUrl,
      vortexRingUrl,
      moonSkyUrl,
      feathersUrl,
      amaterasuUrl,
      crowsUrl,
    ].filter(Boolean);
    const spacingMs = isPreviewProxyHost() ? 240 : 70;
    if (musicEnabled) {
      preloadTsukuyomiShatterSfx();
    }
    return predecodeWorldImages(urls, spacingMs, isRateLimited);
  }, [
    isCustomerShop,
    animationsEnabled,
    musicEnabled,
    worldAnimId,
    moonSkyUrl,
    mangekyoUrl,
    vortexRingUrl,
    crowsUrl,
    crowsSpritesUrl,
    feathersUrl,
    amaterasuUrl,
  ]);

  // Keep button origin fresh on viewport resize while the realm is mounted
  useEffect(() => {
    if (phase === 'idle') return;
    const onResize = () => {
      setOrigin(measureGridButtonOrigin(triggerSlot));
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, [phase, triggerSlot]);

  // Allow tapping the already-active 4-column button to replay the synced Tsukuyomi entrance on demand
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
      if (world !== 'tsukuyomi') return;
      lastAtomicSwapAtRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
      clearTimers();
      clearShopMotionClasses();
      const freshOrigin = measureGridButtonOrigin(triggerSlot);
      originRef.current = freshOrigin;
      setOrigin(freshOrigin);
      premeasureCards(freshOrigin);

      // Mount blood-moon sky at 100% readiness behind the opaque flash (zero visible snap!)
      setStrikeKey((k) => k + 1);
      setBgRevealed(true);
      setPhase('spreading');

      // Fire big blast-time catalog slam + slow-draining recoil right as the opaque flash parts (~20ms after swap)
      schedule(() => {
        const target = getShakeTarget();
        if (target) {
          target.classList.remove('np-tsukuyomi-inhale', 'np-tsukuyomi-shake');
          window.requestAnimationFrame(() => {
            target.classList.add('np-tsukuyomi-shake');
          });
          schedule(() => {
            target.classList.remove('np-tsukuyomi-shake');
          }, SHAKE_DURATION_MS + 60);
        }
        triggerCardWaveReaction();
      }, 20);

      // Sync React surface state cleanly once the WebGL2 shockwave dissipates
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

  // Main Tsukuyomi lifecycle controller (handles non-header entry like pinch-to-zoom, drawer close, reduced motion & clean exit)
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

      // If StoreHeader's atomic WebGL2 blast JUST committed this world behind the opaque flash, let it run!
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
        applyImmediateWorldSurface('tsukuyomi', true);
        setBgRevealed(true);
        setPhase('active');
        onSurfaceChangeRef.current(true);
        return;
      }

      const pack = activePackRef.current;
      if (!pack) return;

      const syncWithMusic = musicEnabled && (switchedIntoTrigger || isReplay || drawerJustClosed);
      if (!keepRealmDuringReplay) {
        applyImmediateWorldSurface('tsukuyomi', false);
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
        world: 'tsukuyomi',
        pack,
        originX: initialOrigin.x,
        originY: initialOrigin.y,
        musicEnabled: syncWithMusic,
        audioToken,
        isReplay: keepRealmDuringReplay,
      });
      return;
    }

    // Deactivation: immediately close when switching to 1/2/3, turning Animations OFF, or leaving shop
    clearTimers();
    cancelWorldBlast('tsukuyomi');
    clearShopMotionClasses();
    applyImmediateWorldSurface('tsukuyomi', false);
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

  // Ensure surface class, shake/inhale classes & timers clean up if unmounted
  useEffect(() => {
    return () => {
      clearTimers();
      clearShopMotionClasses();
      applyImmediateWorldSurface('tsukuyomi', false);
      onSurfaceChangeRef.current(false);
    };
  }, [clearTimers]);

  if (phase === 'idle' || !worldAnim) return null;

  const centerShiftX = Math.round(origin.vw * 0.5 - origin.x);
  const centerShiftY = Math.round(origin.vh * 0.34 - origin.y);
  const waveScale = Math.max(3.2, Number(((origin.maxR * 2) / 320).toFixed(3)));

  const originStyle = {
    '--tsukuyomi-ox': `${origin.x}px`,
    '--tsukuyomi-oy': `${origin.y}px`,
    '--tsukuyomi-max-r': `${origin.maxR}px`,
    '--tsukuyomi-diameter': `${origin.maxR * 2}px`,
    '--tsukuyomi-wave-scale': `${waveScale}`,
    '--tsukuyomi-shift-x': `${centerShiftX}px`,
    '--tsukuyomi-shift-y': `${centerShiftY}px`,
  } as React.CSSProperties;

  const showBuildup = phase === 'building' || phase === 'inhale';
  // Strictly hide the Tsukuyomi blood-moon sky, atmosphere & Amaterasu flames until after the crow burst begins!
  const showWorldLayers =
    bgRevealed && (phase === 'spreading' || phase === 'active' || phase === 'closing');
  const clipPhaseClass = phase === 'closing' ? 'np-tsukuyomi-clip-close' : '';

  const layerRevealClass = phase === 'closing' ? 'np-tsukuyomi-layer-out' : '';

  return (
    <>

      {/* PHASE 1 & BEAT 2: Localized Chakra Gather Rings + Mini Sharingan on Button 4 (original shop BG untouched!) */}
      {showBuildup && (
        <div
          aria-hidden="true"
          data-testid="tsukuyomi-chakra-gather"
          data-tsukuyomi-phase={phase}
          className="fixed inset-0 z-[55] pointer-events-none overflow-hidden select-none"
          style={originStyle}
        >
          {/* Inward-pulling chakra rings right around the 4 button */}
          <div className="np-tsukuyomi-gather-ring" />
          <div className="np-tsukuyomi-gather-ring np-tsukuyomi-gather-ring--inward" />
          <div className="np-tsukuyomi-gather-core" />

          {/* Mini glowing Mangekyō Sharingan igniting directly on top of the 4 button */}
          <div
            className={`np-tsukuyomi-btn-iris ${
              phase === 'inhale' ? 'np-tsukuyomi-btn-iris--flare' : ''
            }`}
          >
            <img
              src={worldAnim.assets.mangekyo}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="w-10 h-10 sm:w-11 sm:h-11 object-contain"
            />
          </div>
        </div>
      )}

      {/* PHASE 2 & 3 & 4: Living Tsukuyomi Blood-Moon Sky & Background Flock (behind products, z-[2]) */}
      {showWorldLayers && (
        <div
          key={`tsukuyomi-world-${strikeKey}`}
          aria-hidden="true"
          data-testid="tsukuyomi-world-backdrop"
          data-tsukuyomi-phase={phase}
          className={`fixed inset-0 z-[2] pointer-events-none overflow-hidden select-none ${clipPhaseClass}`}
          style={originStyle}
        >
          <div
            data-world-backdrop="true"
            className="absolute inset-0"
          >
          {/* Base obsidian-crimson canvas */}
          <div className="absolute inset-0 bg-[#140207]" />

          {/* Giant glowing blood moon & crimson storm clouds — kept vivid behind smoked-crimson cards */}
          <img
            src={worldAnim.assets.moonSky}
            alt=""
            decoding="async"
            draggable={false}
            referrerPolicy="no-referrer"
            className="np-tsukuyomi-moon-sky absolute inset-0 w-full h-full object-cover object-[center_24%] opacity-95"
          />

          {/* Luminous crimson moon halo pulsing gently behind upper catalog */}
          <div className="np-tsukuyomi-moon-halo absolute inset-0" />

          {/* Balanced radial vignette: lets the glowing blood moon shine brightly in the center while anchoring outer contrast */}
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at 50% 24%, rgba(220, 38, 38, 0.08) 0%, rgba(45, 5, 14, 0.36) 54%, rgba(10, 2, 5, 0.72) 100%)',
            }}
          />

          {/* Background silhouette flock actually flapping its wings across the glowing blood moon below the header */}
          <div
            className="np-tsukuyomi-crows-far absolute left-0 w-[min(92vw,760px)] h-[190px] sm:h-[230px] opacity-80"
            style={{ top: `${Math.max(76, origin.headerBottom) + 14}px` }}
          >
            {[
              { left: '4%', top: '18%', size: 84, dur: '0.58s', delay: '-0.08s', bobDur: '2.9s' },
              { left: '24%', top: '4%', size: 64, dur: '0.66s', delay: '-0.34s', bobDur: '3.4s' },
              { left: '44%', top: '34%', size: 96, dur: '0.54s', delay: '-0.21s', bobDur: '2.6s' },
              { left: '66%', top: '12%', size: 72, dur: '0.62s', delay: '-0.47s', bobDur: '3.1s' },
              { left: '82%', top: '42%', size: 80, dur: '0.60s', delay: '-0.15s', bobDur: '2.8s' },
            ].map((bird, idx) => (
              <div
                key={idx}
                className="np-tsukuyomi-far-crow-bob absolute"
                style={{
                  left: bird.left,
                  top: bird.top,
                  width: `${bird.size}px`,
                  height: `${bird.size}px`,
                  animationDuration: bird.bobDur,
                  animationDelay: bird.delay,
                }}
              >
                <div className="w-full h-full overflow-hidden -scale-x-100">
                  <img
                    src={worldAnim.assets.crowsSprites}
                    alt=""
                    decoding="async"
                    draggable={false}
                    referrerPolicy="no-referrer"
                    className="np-tsukuyomi-far-crow-flap block max-w-none"
                    style={{
                      width: '600%',
                      height: '100%',
                      animationDuration: bird.dur,
                      animationDelay: bird.delay,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
          </div>
        </div>
      )}

      {/* FOREGROUND ATMOSPHERE: Rolling Crimson Mist + Pulsing Blood-Red Heartbeat Edge Vignette (z-[23]) */}
      {showWorldLayers && (
        <div
          key={`tsukuyomi-atmo-${strikeKey}`}
          aria-hidden="true"
          className={`fixed inset-0 z-[23] pointer-events-none overflow-hidden select-none np-world-contain ${layerRevealClass}`}
          style={originStyle}
        >
          {/* Pulsing crimson genjutsu edge frame around all 4 borders */}
          <div className="np-tsukuyomi-edge-heartbeat absolute inset-0" />

          {/* Subtle rolling blood-red atmospheric mist drifting near bottom & top edges */}
          <div className="np-tsukuyomi-mist-band np-tsukuyomi-mist-band--bottom" />
          <div className="np-tsukuyomi-mist-band np-tsukuyomi-mist-band--top" />
        </div>
      )}

      {/* FOREGROUND DUAL-LAYER AMATERASU BLACK FLAMES + CORNER CREEP (z-[25], pointer-events-none) */}
      {showWorldLayers && (
        <div
          key={`tsukuyomi-flames-${strikeKey}`}
          aria-hidden="true"
          data-testid="tsukuyomi-amaterasu-layer"
          className={`fixed inset-0 z-[25] pointer-events-none overflow-hidden select-none np-world-contain transition-opacity duration-300 ${
            scrollDimmed ? 'opacity-35' : 'opacity-100'
          } ${layerRevealClass}`}
          style={originStyle}
        >
          {/* Rich crimson fire underglow along bottom edge */}
          <div
            className="absolute inset-x-0 bottom-0 h-32 sm:h-40"
            style={{
              background:
                'linear-gradient(to top, rgba(10, 1, 4, 0.92) 0%, rgba(185, 28, 28, 0.34) 48%, transparent 100%)',
            }}
          />

          {/* Subtle corner flame tongues creeping up bottom-left and bottom-right edges */}
          <div
            className="np-tsukuyomi-corner-flame np-tsukuyomi-corner-flame--left"
            style={{ backgroundImage: `url('${worldAnim.assets.amaterasu}')` }}
          />
          <div
            className="np-tsukuyomi-corner-flame np-tsukuyomi-corner-flame--right"
            style={{ backgroundImage: `url('${worldAnim.assets.amaterasu}')` }}
          />

          {/* Secondary counter-moving Amaterasu layer (depth & organic writhing motion) */}
          <div className="absolute inset-x-0 -bottom-3 flex justify-center">
            <img
              src={worldAnim.assets.amaterasu}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="np-tsukuyomi-amaterasu-back w-full max-w-none min-w-[114%] h-[112px] sm:h-[146px] md:h-[164px] object-cover object-bottom opacity-68 -scale-x-100"
            />
          </div>

          {/* Primary foreground Amaterasu flames */}
          <div className="absolute inset-x-0 -bottom-2 flex justify-center">
            <img
              src={worldAnim.assets.amaterasu}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="np-tsukuyomi-amaterasu-img w-full max-w-none min-w-[106%] h-[96px] sm:h-[128px] md:h-[148px] object-cover object-bottom opacity-92"
            />
          </div>
        </div>
      )}

      {/* REAL-TIME 60FPS CANVAS ENGINE: Vortex buildup + 22-Crow Burst + Liquid Droplets + Foreground Crows, Feathers & Embers */}
      <TsukuyomiParticleCanvas
        phase={phase}
        originX={origin.x}
        originY={origin.y}
        maxRadius={origin.maxR}
        strikeKey={strikeKey}
        crowsSpritesUrl={worldAnim.assets.crowsSprites}
        feathersUrl={worldAnim.assets.feathers}
        disabled={noMotion}
        paused={canvasPaused}
      />

      {/* WebGL2 GPU shader (z-[62]) renders the studio Mangekyō Sharingan + counter-spinning Amaterasu Vortex Ring directly at 60 FPS with zero DOM double-vision */}

      {/* PHASE 4 CLOSING RIPPLE: Fast inward crimson drain back into the 4-column button */}
      {phase === 'closing' && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[55] pointer-events-none overflow-hidden select-none"
          style={originStyle}
        >
          <div className="np-tsukuyomi-liquid-retract" />
        </div>
      )}
    </>
  );
};
