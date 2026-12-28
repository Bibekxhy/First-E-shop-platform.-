import React, { useCallback, useEffect, useRef, useState } from 'react';
import '../styles/worlds/hinata.css';
import { getCustomGridPackById } from '../data/customGridPacks';
import {
  getActiveGridAudioStart,
  playGridStageAudio,
} from '../utils/customGridAudio';
import {
  HinataParticleCanvas,
  type HinataPhase,
} from './HinataParticleCanvas';
import { HinataChromaVideoStage } from './HinataChromaVideoStage';
import { isPreviewProxyHost, isRateLimited } from '../utils/rateLimitBackoff';
import {
  applyImmediateWorldSurface,
  cancelWorldHaptic,
  clearWholeShowSeismic,
  getMobileGpuProfile,
  predecodeWorldImages,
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

interface HinataWorldOverlayProps {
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
  /** True while SlideMenuDrawer / Settings is covering the viewport so the sequence waits until it closes */
  isDrawerOpen?: boolean;
  /** Notifies App shell when the Merged Rose-Gold Romantic Lobby surface styling should apply */
  onRealmSurfaceChange: (active: boolean) => void;
}

// Synced to public/assets/category-audio/hinata-hyuga/4.mp3 (6.53s):
// 0.00s - 1.70s: Acapella "NARUTO-KUUUUN~!!" -> Spinning Crest from Grid 4 + Pink (Left) & Gold (Right) Split Approach
// 1.70s - 2.90s: Wah-wah guitar drop -> Pink x Gold Clash + Center Embrace + Merged Rose-Gold Romantic Lobby!
// 2.90s - 6.45s: "I've been really tryin', baby..." -> Kiba & Akamaru Animated Reaction tossing sakura petals!
// 6.45s+       : Clean Merged Rose-Gold Romantic Twilight Lobby stays active while on Grid 4.
const EMBRACE_TO_CELEBRATE_MS = 1200; // 1.70s -> 2.90s exact vocal entrance
const CELEBRATE_DURATION_MS = 3550;   // 2.90s -> 6.45s graceful exit into clean active lobby
const CLASH_SHAKE_DURATION_MS = 640;
const CLOSE_DURATION_MS = 380;

function measureGridButtonOrigin(slot: number): OriginMetrics {
  if (typeof window === 'undefined') {
    return { x: 200, y: 88, maxR: 1200, vw: 390, vh: 844, headerBottom: 98 };
  }
  const vw = window.innerWidth || 390;
  const vh = window.innerHeight || 844;
  const btn =
    document.querySelector<HTMLElement>(`[data-grid-col-btn="${slot}"]`) ||
    document.querySelector<HTMLElement>(`[data-testid="cust-cols-btn-${slot}"]`);
  const hdr = document.querySelector<HTMLElement>('#np-app-shell > header');

  let x = vw * 0.5;
  let y = 88;
  if (btn) {
    const rect = btn.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      x = Math.round(rect.left + rect.width / 2);
      y = Math.round(rect.top + rect.height / 2);
    }
  }

  let headerBottom = vw >= 640 ? 56 : 98;
  if (hdr) {
    const hRect = hdr.getBoundingClientRect();
    if (hRect.bottom > 24 && hRect.bottom < vh * 0.35) {
      headerBottom = Math.round(hRect.bottom);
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
    target.classList.remove('np-hinata-clash-pulse');
  }
  clearWholeShowSeismic();
  cancelWorldHaptic();
  if (typeof document !== 'undefined') {
    document
      .querySelectorAll<HTMLElement>('.np-hinata-card-shimmer')
      .forEach((el) => el.classList.remove('np-hinata-card-shimmer'));
  }
}

export const HinataWorldOverlay: React.FC<HinataWorldOverlayProps> = ({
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
    activePack?.worldAnimation?.id === 'hinata-love' ? activePack.worldAnimation : null;
  const triggerSlot = worldAnim?.triggerSlot ?? 4;

  const shouldBeActive = Boolean(
    isCustomerShop && worldAnim && animationsEnabled && columns === triggerSlot
  );

  const [phase, setPhase] = useState<HinataPhase>('idle');
  const [bgRevealed, setBgRevealed] = useState(false);
  const [origin, setOrigin] = useState<OriginMetrics>(() => ({
    x: 200,
    y: 88,
    maxR: 1400,
    vw: 390,
    vh: 844,
    headerBottom: 98,
  }));
  const [approachDurationMs, setApproachDurationMs] = useState(1700);
  const [approachKey, setApproachKey] = useState(0);
  const [strikeKey, setStrikeKey] = useState(0);
  const [replayNonce, setReplayNonce] = useState(0);

  const phaseRef = useRef<HinataPhase>('idle');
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
    cancelWorldBlast('hinata');
    clearShopMotionClasses();
    applyImmediateWorldSurface('hinata', true);
    setBgRevealed(true);
    onSurfaceChangeRef.current(true);
    setPhase('active');
  }, [clearTimers]);

  const canvasPaused = useModalOrTabPaused(phase === 'active' && !noMotion);
  useTapToSkipIntro(
    !noMotion && (phase === 'approach' || phase === 'embrace' || phase === 'celebrate'),
    skipIntroToActive
  );

  // Pre-measure visible product cards during calm approach so Frame 0 of the clash has ZERO layout reflows
  const premeasureCards = useCallback(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      cachedCardHitsRef.current = [];
      return;
    }
    if (!getMobileGpuProfile().allowPerCardWave) {
      cachedCardHitsRef.current = [];
      return;
    }
    const cards = document.querySelectorAll<HTMLElement>('[data-product-card-id]');
    const vw = window.innerWidth || 390;
    const vh = window.innerHeight || 844;
    const cx = vw * 0.5;
    const cy = vh * 0.46;
    const maxDist = Math.max(1, Math.hypot(cx, cy));

    const hits: Array<{ el: HTMLElement; delay: number }> = [];
    for (let i = 0; i < cards.length && hits.length < 18; i++) {
      const card = cards[i];
      const rect = card.getBoundingClientRect();
      if (rect.bottom < -20 || rect.top > vh + 20) continue;
      const mx = rect.left + rect.width / 2;
      const my = rect.top + rect.height / 2;
      const dist = Math.hypot(mx - cx, my - cy);
      const norm = Math.min(0.95, Math.max(0.05, dist / maxDist));
      hits.push({ el: card, delay: Math.round(norm * 680) });
    }
    cachedCardHitsRef.current = hits;
  }, []);

  // Dreamy romantic rose-gold wave rippling outward using pre-measured card rects (ZERO Frame-0 getBoundingClientRect!)
  const triggerCardRomanceWave = useCallback(() => {
    const hits = cachedCardHitsRef.current;
    if (!hits.length) return;
    for (const hit of hits) {
      schedule(() => {
        if (!hit.el.isConnected) return;
        hit.el.classList.add('np-hinata-card-shimmer');
        schedule(() => {
          hit.el.classList.remove('np-hinata-card-shimmer');
        }, 720);
      }, hit.delay);
    }
  }, [schedule]);

  // Lazily preload & GPU-decode Hinata Romantic Fusion world assets ahead of clash
  const worldAnimId = worldAnim?.id ?? '';
  const mergedSkyUrl = worldAnim?.assets.mergedSky ?? '';
  const pinkBgUrl = worldAnim?.assets.pinkBg ?? '';
  const goldBgUrl = worldAnim?.assets.goldBg ?? '';
  const crestUrl = worldAnim?.assets.crest ?? '';
  const embraceUrl = worldAnim?.assets.embrace ?? '';
  const embraceVideoUrl = worldAnim?.assets.embraceVideo ?? '';
  const lightRaysUrl = worldAnim?.assets.lightRays ?? '';
  const sakuraBranchLeftUrl = worldAnim?.assets.sakuraBranchLeft ?? '';
  const sakuraBranchRightUrl = worldAnim?.assets.sakuraBranchRight ?? '';
  const hinataWalkUrl = worldAnim?.assets.hinataWalk ?? '';
  const narutoWalkUrl = worldAnim?.assets.narutoWalk ?? '';
  const kibaAkamaruUrl = worldAnim?.assets.kibaAkamaru ?? '';
  const particlesUrl = worldAnim?.assets.particles ?? '';
  const useLiveVideo = Boolean(embraceVideoUrl);

  useEffect(() => {
    if (!isCustomerShop || !animationsEnabled || !worldAnimId || typeof window === 'undefined') {
      return;
    }
    if (isRateLimited()) return;
    const urls = [
      pinkBgUrl,
      goldBgUrl,
      mergedSkyUrl,
      lightRaysUrl,
      sakuraBranchLeftUrl,
      sakuraBranchRightUrl,
      crestUrl,
      kibaAkamaruUrl,
      particlesUrl,
      ...(useLiveVideo ? [] : [hinataWalkUrl, narutoWalkUrl, embraceUrl]),
    ].filter(Boolean);
    const spacingMs = isPreviewProxyHost() ? 380 : 70;
    return predecodeWorldImages(urls, spacingMs, isRateLimited);
  }, [
    isCustomerShop,
    animationsEnabled,
    worldAnimId,
    mergedSkyUrl,
    pinkBgUrl,
    goldBgUrl,
    crestUrl,
    embraceUrl,
    lightRaysUrl,
    sakuraBranchLeftUrl,
    sakuraBranchRightUrl,
    hinataWalkUrl,
    narutoWalkUrl,
    kibaAkamaruUrl,
    particlesUrl,
    useLiveVideo,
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

  // Allow tapping the already-active 4-column button to replay the full synced approach & embrace on demand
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

  // Start Hinata's signature Pink x Gold split approach immediately when Grid 4 is tapped — and cancel immediately if user taps Grid 1, 2, or 3!
  useEffect(() => {
    if (!isCustomerShop || !animationsEnabled || !worldAnim || noMotion || typeof window === 'undefined') {
      return;
    }
    const onDeferredTap = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ slot?: number; sameSlot?: boolean; deferredCommit?: boolean }>
      ).detail;
      const tappedSlot = Number(detail?.slot);
      if ([1, 2, 3, 4].includes(tappedSlot) && tappedSlot !== triggerSlot) {
        clearTimers();
        cancelWorldBlast('hinata');
        clearShopMotionClasses();
        applyImmediateWorldSurface('hinata', false);
        onSurfaceChangeRef.current(false);
        if (phaseRef.current === 'approach' || phaseRef.current === 'embrace') {
          setBgRevealed(false);
          setPhase('idle');
        }
        return;
      }
      if (tappedSlot !== triggerSlot) return;
      if (!detail?.deferredCommit && !detail?.sameSlot) return;
      const freshOrigin = measureGridButtonOrigin(triggerSlot);
      originRef.current = freshOrigin;
      setOrigin(freshOrigin);
      const durMs = musicEnabled
        ? (worldAnim.musicSyncDelayMs ?? 1700)
        : (worldAnim.silentDelayMs ?? 1150);
      setApproachDurationMs(Math.max(480, Math.round(durMs)));
      setApproachKey((k) => k + 1);
      setPhase('approach');
    };
    window.addEventListener('np-grid-slot-tap', onDeferredTap);
    return () => window.removeEventListener('np-grid-slot-tap', onDeferredTap);
  }, [isCustomerShop, animationsEnabled, worldAnim, noMotion, triggerSlot, musicEnabled, clearTimers]);

  // Listen for the exact atomic swap moment (44ms inside the 100% opaque WebGL2 Sakuga impact flash!)
  useEffect(() => {
    if (!isCustomerShop || !animationsEnabled || !worldAnim || noMotion) return;
    return subscribeAtomicWorldSwap(({ world }) => {
      if (world !== 'hinata') return;
      lastAtomicSwapAtRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
      clearTimers();
      clearShopMotionClasses();
      const freshOrigin = measureGridButtonOrigin(triggerSlot);
      originRef.current = freshOrigin;
      setOrigin(freshOrigin);
      premeasureCards();

      // Mount Merged Rose-Gold Romantic Lobby at 100% readiness behind the opaque flash (zero visible snap!)
      setStrikeKey((k) => k + 1);
      setBgRevealed(true);
      setPhase('embrace');

      // Fire clash pulse + romantic card shimmer right as the opaque flash parts (~60ms later)
      schedule(() => {
        const target = getShakeTarget();
        if (target) {
          target.classList.remove('np-hinata-clash-pulse');
          window.requestAnimationFrame(() => {
            target.classList.add('np-hinata-clash-pulse');
          });
          schedule(() => {
            target.classList.remove('np-hinata-clash-pulse');
          }, CLASH_SHAKE_DURATION_MS + 40);
        }
        triggerCardRomanceWave();
      }, 60);

      // ACT III (2.90s vocal drop): Sync React surface state cleanly + Kiba & Akamaru pop in!
      schedule(() => {
        onSurfaceChangeRef.current(true);
        setPhase('celebrate');
      }, EMBRACE_TO_CELEBRATE_MS);

      // ACT IV (~6.45s): Foreground embrace & cameos gracefully fade out into clean romantic lobby
      schedule(() => {
        setPhase('active');
      }, EMBRACE_TO_CELEBRATE_MS + CELEBRATE_DURATION_MS);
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
    triggerCardRomanceWave,
  ]);

  // Main Hinata lifecycle controller (handles non-header entry like pinch-to-zoom, drawer close, reduced motion & clean exit)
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
        applyImmediateWorldSurface('hinata', true);
        setBgRevealed(true);
        setPhase('active');
        onSurfaceChangeRef.current(true);
        return;
      }

      const pack = activePackRef.current;
      if (!pack) return;

      const syncWithMusic = musicEnabled && (switchedIntoTrigger || isReplay || drawerJustClosed);
      if (!keepRealmDuringReplay) {
        applyImmediateWorldSurface('hinata', false);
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

      const durMs = syncWithMusic
        ? (worldAnim?.musicSyncDelayMs ?? 1700)
        : (worldAnim?.silentDelayMs ?? 1150);
      setApproachDurationMs(Math.max(480, Math.round(durMs)));
      setApproachKey((k) => k + 1);
      setPhase('approach');

      triggerWorldBlast({
        world: 'hinata',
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
    cancelWorldBlast('hinata');
    clearShopMotionClasses();
    applyImmediateWorldSurface('hinata', false);
    onSurfaceChangeRef.current(false);

    if (
      phaseRef.current === 'idle' ||
      phaseRef.current === 'waiting' ||
      phaseRef.current === 'approach' ||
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
    worldAnim,
    clearTimers,
    schedule,
  ]);

  useEffect(() => {
    return () => {
      clearTimers();
      clearShopMotionClasses();
      applyImmediateWorldSurface('hinata', false);
      onSurfaceChangeRef.current(false);
    };
  }, [clearTimers]);

  if (!worldAnim) return null;

  const isIdlePhase = phase === 'idle';
  const centerShiftX = Math.round(origin.vw * 0.5 - origin.x);
  const centerShiftY = Math.round(origin.vh * 0.44 - origin.y);
  const waveScale = Math.max(3.2, Number(((origin.maxR * 2) / 320).toFixed(3)));

  const originStyle = {
    '--hinata-ox': `${origin.x}px`,
    '--hinata-oy': `${origin.y}px`,
    '--hinata-max-r': `${origin.maxR}px`,
    '--hinata-diameter': `${origin.maxR * 2}px`,
    '--hinata-wave-scale': `${waveScale}`,
    '--hinata-shift-x': `${centerShiftX}px`,
    '--hinata-shift-y': `${centerShiftY}px`,
    '--hinata-approach-ms': `${approachDurationMs}ms`,
    '--hinata-header-bottom': `${origin.headerBottom}px`,
  } as React.CSSProperties;

  const showWorldLayers =
    !isIdlePhase &&
    bgRevealed &&
    (phase === 'embrace' || phase === 'celebrate' || phase === 'active' || phase === 'closing');
  const showForegroundEmbrace = !isIdlePhase && (phase === 'embrace' || phase === 'celebrate');

  const clipPhaseClass = phase === 'closing' ? 'np-hinata-clip-close' : '';

  const layerRevealClass = phase === 'closing' ? 'np-hinata-layer-out' : '';

  return (
    <>
      {/* INSTANT AUDIO-WAIT FEEDBACK: Glowing Rose-Gold Crest Pulse on Button 4 (zero dead pause on slow connections!) */}
      {phase === 'waiting' && (
        <div
          aria-hidden="true"
          data-testid="hinata-btn-wait"
          data-hinata-phase={phase}
          className="fixed inset-0 z-[55] pointer-events-none overflow-hidden select-none"
          style={originStyle}
        >
          <div className="np-hinata-btn-wait-ring" />
          <div className="np-hinata-btn-wait-crest">
            <img
              src={worldAnim.assets.crest}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="w-11 h-11 sm:w-12 sm:h-12 object-contain"
            />
          </div>
        </div>
      )}

      {/* ACT I: Split-Screen Pink (Left) x Gold (Right) Romantic Curtain Clash + Spinning Crest Launch from Button 4 */}
      {phase === 'approach' && (
        <div
          key={`hinata-approach-${approachKey}`}
          aria-hidden="true"
          data-testid="hinata-split-approach"
          data-hinata-phase={phase}
          className="fixed inset-0 z-[55] pointer-events-none overflow-hidden select-none"
          style={originStyle}
        >
          {/* LEFT HALF: Hinata's Sakura-Pink Romantic Backdrop sliding in from the LEFT */}
          <div className="np-hinata-curtain-left">
            <img
              src={worldAnim.assets.pinkBg}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-left"
            />
            <div className="np-hinata-speed-sheen np-hinata-speed-sheen--pink" />
            <div className="np-hinata-runway-half np-hinata-runway-half--pink" />
            <div className="np-hinata-curtain-edge-pink" />
          </div>

          {/* RIGHT HALF: Naruto's Golden Love Backdrop sliding in from the RIGHT */}
          <div className="np-hinata-curtain-right">
            <img
              src={worldAnim.assets.goldBg}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-right"
            />
            <div className="np-hinata-speed-sheen np-hinata-speed-sheen--gold" />
            <div className="np-hinata-runway-half np-hinata-runway-half--gold" />
            <div className="np-hinata-curtain-edge-gold" />
          </div>

          {/* Luminous Twilight Horizon Glow anchoring Naruto & Hinata's sprint ground plane */}
          <div className="np-hinata-runway-horizon" />

          {/* Glowing Rose-Gold Center Collision Seam building right before 1.70s */}
          <div className="np-hinata-center-seam" />

          {/* Spinning Romantic Crest launching directly out of the Grid 4 button into the meeting center */}
          <div className="np-hinata-crest-launch">
            <img
              src={worldAnim.assets.crest}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="w-20 h-20 sm:w-28 sm:h-28 object-contain"
            />
          </div>
        </div>
      )}

      {/* ACT II–IV BACKDROP: Merged Rose-Gold Romantic Twilight Lobby Sky + Ambient Crest Halo (z-[2]) */}
      {showWorldLayers && (
        <div
          key={`hinata-world-${strikeKey}`}
          aria-hidden="true"
          data-testid="hinata-world-backdrop"
          data-hinata-phase={phase}
          className={`fixed inset-0 z-[2] pointer-events-none overflow-hidden select-none ${clipPhaseClass}`}
          style={originStyle}
        >
          <div
            data-world-backdrop="true"
            className="absolute inset-0"
          >
          <div className="absolute inset-0 bg-[#1a0f18]" />

          {/* Merged Moonlit Sakura-Pink x Sunset-Gold Makoto Shinkai Twilight Sky */}
          <img
            src={worldAnim.assets.mergedSky}
            alt=""
            decoding="sync"
            draggable={false}
            referrerPolicy="no-referrer"
            className="np-hinata-sky-drift absolute inset-0 w-full h-full object-cover object-top opacity-95"
          />

          {/* Soft blended rose-pink (left) & warm gold (right) ambient aura wash */}
          <div className="np-hinata-dual-wash absolute inset-0" />

          {/* Slowly rotating Romantic Crest watermark glowing softly in upper sky */}
          <div className="np-hinata-ambient-crest absolute left-1/2 top-[24%] -translate-x-1/2 -translate-y-1/2">
            <img
              src={worldAnim.assets.crest}
              alt=""
              decoding="sync"
              draggable={false}
              referrerPolicy="no-referrer"
              className="w-[min(64vw,360px)] h-[min(64vw,360px)] object-contain opacity-28"
            />
          </div>

          {/* Balanced deep rose-plum & warm amber vignette keeping every product card crystal readable */}
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at 50% 24%, rgba(251, 207, 232, 0.06) 0%, rgba(36, 15, 32, 0.36) 54%, rgba(18, 8, 17, 0.72) 100%)',
            }}
          />
          </div>
        </div>
      )}

      {/* FOREGROUND ATMOSPHERE: Soft Rose-Gold Edge Shimmer & Dreamy Blush Mist (z-[23]) */}
      {showWorldLayers && (
        <div
          key={`hinata-atmo-${strikeKey}`}
          aria-hidden="true"
          className={`fixed inset-0 z-[23] pointer-events-none overflow-hidden select-none np-world-contain ${layerRevealClass}`}
          style={originStyle}
        >
          <div className="np-hinata-edge-shimmer absolute inset-0" />
          <div className="np-hinata-mist-band np-hinata-mist-band--bottom" />
          <div className="np-hinata-mist-band np-hinata-mist-band--top" />
        </div>
      )}

      {/* PERSISTENT EDGE FRAMING: Moonlit Sakura Blossom Branches softly framing left & right edges while shopping (z-[24], below header!) */}
      {showWorldLayers && sakuraBranchLeftUrl && sakuraBranchRightUrl && (
        <div
          key={`hinata-branches-${strikeKey}`}
          aria-hidden="true"
          data-testid="hinata-sakura-branches"
          className={`fixed inset-x-0 bottom-0 z-[24] pointer-events-none overflow-hidden select-none np-world-contain ${layerRevealClass}`}
          style={{ ...originStyle, top: `${origin.headerBottom}px` }}
        >
          <img
            src={sakuraBranchLeftUrl}
            alt=""
            decoding="sync"
            draggable={false}
            referrerPolicy="no-referrer"
            className="np-hinata-branch np-hinata-branch--left"
          />
          <img
            src={sakuraBranchRightUrl}
            alt=""
            decoding="sync"
            draggable={false}
            referrerPolicy="no-referrer"
            className="np-hinata-branch np-hinata-branch--right"
          />
        </div>
      )}

      {/* BELOW-HEADER VOLUMETRIC LIGHT RAYS: Rose-Pink x Sunset-Gold Sunburst & Bokeh (z-[28], strictly below StoreHeader z-40!) */}
      {showWorldLayers && lightRaysUrl && (
        <div
          key={`hinata-rays-${strikeKey}`}
          aria-hidden="true"
          data-testid="hinata-light-rays"
          className={`fixed inset-x-0 bottom-0 z-[28] pointer-events-none overflow-hidden select-none np-world-contain ${layerRevealClass}`}
          style={{ ...originStyle, top: `${origin.headerBottom}px` }}
        >
          <img
            src={lightRaysUrl}
            alt=""
            decoding="sync"
            draggable={false}
            referrerPolicy="no-referrer"
            className={`np-hinata-light-rays-img ${
              showForegroundEmbrace ? 'np-hinata-light-rays-img--bloom' : 'np-hinata-light-rays-img--ambient'
            }`}
          />
        </div>
      )}

      {/* REAL-TIME 60FPS CANVAS ENGINE:
          - ACT I: Rose-pink & gold atmospheric trails + pre-clash center heart spark (live video owns characters)
          - ACT II: Expanding Heart-Shaped Clash Wave + Sakura/Gold Sunburst
          - ACT III: Kiba & Akamaru Animated 3-Frame Reaction tossing real sakura petals!
          - ACT IV: Drifting Sakura Petals, Glossy Rose-Gold Hearts & Golden Sparkles */}
      {!isIdlePhase && (
        <HinataParticleCanvas
          phase={phase}
          originX={origin.x}
          originY={origin.y}
          maxRadius={origin.maxR}
          strikeKey={strikeKey}
          approachKey={approachKey}
          approachDurationMs={approachDurationMs}
          hinataWalkUrl={worldAnim.assets.hinataWalk}
          narutoWalkUrl={worldAnim.assets.narutoWalk}
          kibaAkamaruUrl={worldAnim.assets.kibaAkamaru}
          particlesUrl={worldAnim.assets.particles}
          useLiveVideo={useLiveVideo}
          disabled={noMotion}
          paused={canvasPaused}
        />
      )}

      {/* ACT II & III HERO HALO: Heartbeat aura & spinning crest glowing behind the live-motion MP4 embrace */}
      {showForegroundEmbrace && (
        <div
          key={`hinata-embrace-${strikeKey}`}
          aria-hidden="true"
          data-testid="hinata-embrace-stage"
          className="fixed inset-0 z-[56] pointer-events-none overflow-hidden select-none np-world-contain"
          style={originStyle}
        >
          {/* Warm Pulsing Rose-Gold Heartbeat Halo blooming softly behind their MP4 embrace */}
          <div className="np-hinata-embrace-heartbeat" />

          {/* Giant Spinning Romantic Crest glowing behind their Center Embrace */}
          <div className="np-hinata-embrace-crest">
            <img
              src={worldAnim.assets.crest}
              alt=""
              decoding="sync"
              draggable={false}
              referrerPolicy="no-referrer"
              className="w-[min(82vw,440px)] h-[min(82vw,440px)] object-contain"
            />
          </div>

          {/* Static Embrace fallback strictly ONLY when no MP4 URL exists */}
          {!useLiveVideo && (
            <div className="np-hinata-embrace-wrap absolute inset-0 flex items-center justify-center">
              <img
                src={worldAnim.assets.embrace}
                alt=""
                decoding="sync"
                draggable={false}
                referrerPolicy="no-referrer"
                className="w-[min(86vw,440px)] max-h-[68vh] object-contain"
              />
            </div>
          )}
        </div>
      )}

      {/* ACT I–III LIVE-MOTION GPU CHROMA-KEY VIDEO STAGE:
          Stays mounted in same tree slot across idle -> approach -> embrace -> celebrate so MP4 preloads cleanly with zero cold-start delay! */}
      {useLiveVideo && (
        <HinataChromaVideoStage
          key="hinata-chroma-video-stage"
          videoUrl={embraceVideoUrl}
          phase={phase}
          approachKey={approachKey}
          strikeKey={strikeKey}
          approachDurationMs={approachDurationMs}
          warmPreload={Boolean(isCustomerShop && animationsEnabled && !noMotion)}
          disabled={noMotion}
          paused={canvasPaused}
        />
      )}

      {/* ACT V CLOSING RIPPLE: Smooth petal retract back into Grid 4 button */}
      {phase === 'closing' && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[55] pointer-events-none overflow-hidden select-none"
          style={originStyle}
        >
          <div className="np-hinata-wave-retract" />
        </div>
      )}
    </>
  );
};
