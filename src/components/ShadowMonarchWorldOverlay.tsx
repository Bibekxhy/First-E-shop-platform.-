import React, { useCallback, useEffect, useRef, useState } from 'react';
import '../styles/worlds/shadowMonarch.css';
import { getCustomGridPackById } from '../data/customGridPacks';
import {
  getActiveGridAudioStart,
  playGridStageAudio,
} from '../utils/customGridAudio';
import {
  ShadowMonarchParticleCanvas,
  type ShadowMonarchPhase,
} from './ShadowMonarchParticleCanvas';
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

interface ShadowMonarchWorldOverlayProps {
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
  /** Notifies App shell when the Shadow Monarch dark realm surface styling should apply */
  onRealmSurfaceChange: (active: boolean) => void;
}

// Lean Zero-Video / Zero-Scale Shadow Extraction + Shadow Exchange Choreography
// Total payload ~360 KB compressed WebP (down from 8.5 MB MP4/PNG). Locked to arise_0ea1adc6.mp3 (11.50s):
// 0.00s - 2.95s: Storefront stays visible & unchanged; cold obsidian ink creeps from bottom + card shadows deepen + [ SYSTEM: SHADOW EXTRACTION ] wipes open
// 3.05s - 4.80s: Spoken "ARISE..." -> Razor-sharp horizontal Eye-Slit Panel slices open revealing Jinwoo's blazing cyan eyes + stark "A R I S E" below slit
// 4.85s - 5.92s: Hollow silence drop -> Eye-slit snaps shut into a single blazing 2px cyan-violet horizontal fissure across center
// 5.92s - 5.96s: THE SOUND BLAST (changing part!) -> 2-frame B&W Diagonal Slash Impact + atomic dark throne & Grid 4 swap
// 5.96s - 6.42s: Shadow Exchange Curtain Split -> Diagonal pitch-black curtains part cleanly in opposite directions unveiling the dark Throne Hall
// 6.34s - 7.56s: Surgical Zero-Scale Ink-Wipe Slash Cut-Ins -> Igris (upper left->right) & Beru (lower right->left) with 460ms dual commander glare
// 7.44s - 9.26s: Vertical Shadow Materialization -> Shadow Monarch Jinwoo emerges straight out of bottom ink via vertical clip-path mask, pulses electrically on 8.60s bass thump, dissolves quietly into throne lobby
const ARISE_HERO_DURATION_MS = 3300;
const CLASH_SHAKE_DURATION_MS = 560;
const CLOSE_DURATION_MS = 340;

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
    target.classList.remove('np-monarch-slam-pulse');
  }
  clearWholeShowSeismic();
  cancelWorldHaptic();
  if (typeof document !== 'undefined') {
    document
      .querySelectorAll<HTMLElement>('.np-monarch-card-shimmer, .np-monarch-card-extract')
      .forEach((el) => {
        el.classList.remove('np-monarch-card-shimmer');
        el.classList.remove('np-monarch-card-extract');
      });
  }
}

export const ShadowMonarchWorldOverlay: React.FC<ShadowMonarchWorldOverlayProps> = ({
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
    activePack?.worldAnimation?.id === 'shadow-monarch' ? activePack.worldAnimation : null;
  const triggerSlot = worldAnim?.triggerSlot ?? 4;

  const shouldBeActive = Boolean(
    isCustomerShop && worldAnim && animationsEnabled && columns === triggerSlot
  );

  const [phase, setPhase] = useState<ShadowMonarchPhase>('idle');
  const [bgRevealed, setBgRevealed] = useState(false);
  const [origin, setOrigin] = useState<OriginMetrics>(() => ({
    x: 200,
    y: 88,
    maxR: 1400,
    vw: 390,
    vh: 844,
    headerBottom: 98,
  }));
  const [summonDurationMs, setSummonDurationMs] = useState(5920);
  const [summonKey, setSummonKey] = useState(0);
  const [strikeKey, setStrikeKey] = useState(0);
  const [replayNonce, setReplayNonce] = useState(0);

  const phaseRef = useRef<ShadowMonarchPhase>('idle');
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
  const lastAtomicSwapAtRef = useRef<number>(0);
  const onSurfaceChangeRef = useRef(onRealmSurfaceChange);
  onSurfaceChangeRef.current = onRealmSurfaceChange;

  // Act I wall-clock choreography refs (ZERO scale(), pure clip-path & ink shadows)
  const summonPerimeterRef = useRef<HTMLDivElement | null>(null);
  const systemCardRef = useRef<HTMLDivElement | null>(null);
  const eyeSlitRef = useRef<HTMLDivElement | null>(null);
  const ariseCallRef = useRef<HTMLDivElement | null>(null);
  const tensionSlitRef = useRef<HTMLDivElement | null>(null);

  // Act II wall-clock choreography refs (ZERO scale(), pure curtain split + ink-wipe cut-ins + vertical mask emergence)
  const impactFrameRef = useRef<HTMLDivElement | null>(null);
  const curtainTopRef = useRef<HTMLDivElement | null>(null);
  const curtainBotRef = useRef<HTMLDivElement | null>(null);
  const heroCrestRef = useRef<HTMLDivElement | null>(null);
  const igrisCutInRef = useRef<HTMLDivElement | null>(null);
  const beruCutInRef = useRef<HTMLDivElement | null>(null);
  const inkSmokeBankRef = useRef<HTMLDivElement | null>(null);
  const monarchHeroRef = useRef<HTMLDivElement | null>(null);
  const thumpFlashRef = useRef<HTMLDivElement | null>(null);

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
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
    cancelWorldBlast('shadow-monarch');
    clearShopMotionClasses();
    applyImmediateWorldSurface('shadow-monarch', true);
    setBgRevealed(true);
    onSurfaceChangeRef.current(true);
    setPhase('active');
  }, [clearTimers]);

  const canvasPaused = useModalOrTabPaused(phase === 'active' && !noMotion);
  const scrollDimActive = useActiveScrollDim(phase === 'active' && !noMotion);

  useTapToSkipIntro(
    !noMotion && (phase === 'summon' || phase === 'arise'),
    skipIntroToActive
  );

  // Pre-measure visible product cards ahead of detonation so Frame 0 has zero layout thrashing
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
    const cy = vh * 0.44;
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
      hits.push({ el: card, delay: Math.round(norm * 560) });
    }
    cachedCardHitsRef.current = hits;
  }, []);

  const triggerCardManaWave = useCallback(() => {
    const hits = cachedCardHitsRef.current;
    if (!hits.length) return;
    for (const hit of hits) {
      schedule(() => {
        if (!hit.el.isConnected) return;
        hit.el.classList.add('np-monarch-card-shimmer');
        schedule(() => {
          hit.el.classList.remove('np-monarch-card-shimmer');
        }, 660);
      }, hit.delay);
    }
  }, [schedule]);

  // Preload & GPU-decode all ultra-lightweight WebP assets (~360 KB total) lazily while pack is active
  const worldAnimId = worldAnim?.id ?? '';
  const shadowSkyUrl = worldAnim?.assets.shadowSky ?? '';
  const shadowCrestUrl = worldAnim?.assets.shadowCrest ?? '';
  const shadowArmyUrl = worldAnim?.assets.shadowArmy ?? '';
  const jinwooEyesUrl = worldAnim?.assets.jinwooEyes ?? '';
  const monarchHeroUrl = worldAnim?.assets.monarchHero ?? '';
  const igrisUrl = worldAnim?.assets.igrisCommander ?? '';
  const beruUrl = worldAnim?.assets.beruCommander ?? '';

  useEffect(() => {
    if (!isCustomerShop || !animationsEnabled || !worldAnimId || typeof window === 'undefined') {
      return;
    }
    if (isRateLimited()) return;
    const urls = [
      jinwooEyesUrl,
      shadowSkyUrl,
      igrisUrl,
      beruUrl,
      monarchHeroUrl,
      shadowCrestUrl,
      shadowArmyUrl,
    ].filter(Boolean);
    const spacingMs = isPreviewProxyHost() ? 180 : 35;
    return predecodeWorldImages(urls, spacingMs, isRateLimited);
  }, [
    isCustomerShop,
    animationsEnabled,
    worldAnimId,
    jinwooEyesUrl,
    shadowSkyUrl,
    shadowCrestUrl,
    shadowArmyUrl,
    monarchHeroUrl,
    igrisUrl,
    beruUrl,
  ]);

  // Keep origin & headerBottom accurate on orientation/viewport resize
  useEffect(() => {
    if (phase === 'idle') return;
    const onResize = () => {
      setOrigin(measureGridButtonOrigin(triggerSlot));
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, [phase, triggerSlot]);

  // Replay full sequence when tapping already-active Grid 4 button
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

  // Launch Act I Shadow Extraction immediately on Grid 4 header tap — and cancel immediately if user taps Grid 1, 2, or 3!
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
        cancelWorldBlast('shadow-monarch');
        clearShopMotionClasses();
        applyImmediateWorldSurface('shadow-monarch', false);
        onSurfaceChangeRef.current(false);
        if (phaseRef.current === 'summon' || phaseRef.current === 'arise') {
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
        ? (worldAnim.musicSyncDelayMs ?? 5920)
        : (worldAnim.silentDelayMs ?? 920);
      setSummonDurationMs(Math.max(480, Math.round(durMs)));
      setSummonKey((k) => k + 1);
      setPhase('summon');
    };
    window.addEventListener('np-grid-slot-tap', onDeferredTap);
    return () => window.removeEventListener('np-grid-slot-tap', onDeferredTap);
  }, [isCustomerShop, animationsEnabled, worldAnim, noMotion, triggerSlot, musicEnabled, clearTimers]);

  // Listen for exact atomic swap inside 100% opaque obsidian-violet WebGL2 peak flash at 5.96s!
  useEffect(() => {
    if (!isCustomerShop || !animationsEnabled || !worldAnim || noMotion) return;
    return subscribeAtomicWorldSwap(({ world }) => {
      if (world !== 'shadow-monarch') return;
      lastAtomicSwapAtRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
      clearTimers();
      clearShopMotionClasses();
      const freshOrigin = measureGridButtonOrigin(triggerSlot);
      originRef.current = freshOrigin;
      setOrigin(freshOrigin);
      premeasureCards();

      setStrikeKey((k) => k + 1);
      setBgRevealed(true);
      onSurfaceChangeRef.current(true);
      setPhase('arise');

      // Subtle Monarch slam pulse + outward cyan-violet card shadow wave
      schedule(() => {
        const target = getShakeTarget();
        if (target) {
          target.classList.remove('np-monarch-slam-pulse');
          window.requestAnimationFrame(() => {
            target.classList.add('np-monarch-slam-pulse');
          });
          schedule(() => {
            target.classList.remove('np-monarch-slam-pulse');
          }, CLASH_SHAKE_DURATION_MS + 40);
        }
        triggerCardManaWave();
      }, 55);

      // Settle cleanly into ultra-readable Gothic Eclipse Throne Dungeon Lobby
      schedule(() => {
        onSurfaceChangeRef.current(true);
        setPhase('active');
      }, ARISE_HERO_DURATION_MS);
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
    triggerCardManaWave,
  ]);

  // Main lifecycle controller (pinch-to-zoom entry, drawer close, reduced motion & clean exit)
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
        applyImmediateWorldSurface('shadow-monarch', true);
        setBgRevealed(true);
        setPhase('active');
        onSurfaceChangeRef.current(true);
        return;
      }

      const pack = activePackRef.current;
      if (!pack) return;

      const syncWithMusic = musicEnabled && (switchedIntoTrigger || isReplay || drawerJustClosed);
      if (!keepRealmDuringReplay) {
        applyImmediateWorldSurface('shadow-monarch', false);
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
        ? (worldAnim?.musicSyncDelayMs ?? 5920)
        : (worldAnim?.silentDelayMs ?? 920);
      setSummonDurationMs(Math.max(480, Math.round(durMs)));
      setSummonKey((k) => k + 1);
      setPhase('summon');

      triggerWorldBlast({
        world: 'shadow-monarch',
        pack,
        originX: initialOrigin.x,
        originY: initialOrigin.y,
        musicEnabled: syncWithMusic,
        audioToken,
        isReplay: keepRealmDuringReplay,
      });
      return;
    }

    // Clean exit when leaving Grid 4 or disabling Animations
    clearTimers();
    cancelWorldBlast('shadow-monarch');
    clearShopMotionClasses();
    applyImmediateWorldSurface('shadow-monarch', false);
    onSurfaceChangeRef.current(false);

    if (phaseRef.current === 'idle' || phaseRef.current === 'summon' || noMotion) {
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

  // Subtle card under-shadow extraction during Act I (shadows deepen beneath visible product cards; zero scale!)
  useEffect(() => {
    if (phase !== 'summon' || noMotion || typeof document === 'undefined') return;
    if (!getMobileGpuProfile().allowPerCardWave) return;
    const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-product-card-id]')).slice(0, 14);
    const addTimer = window.setTimeout(() => {
      for (const card of cards) {
        if (card.isConnected) card.classList.add('np-monarch-card-extract');
      }
    }, 280);
    return () => {
      window.clearTimeout(addTimer);
      for (const card of cards) {
        card.classList.remove('np-monarch-card-extract');
      }
    };
  }, [phase, summonKey, noMotion]);

  // ACT I WALL-CLOCK CHOREOGRAPHY DRIVER (0.00s -> 5.92s, ZERO scale(), storefront stays visible underneath!):
  // 0.00-0.50: Creeping perimeter darkness + [ SYSTEM: SHADOW EXTRACTION ] vertical clip-path wipe
  // 0.50-0.83 ("ARISE..."): Razor-sharp horizontal Eye-Slit slices open (22KB jinwoo-eyes.webp) + stark "A R I S E" below slit
  // 0.83-1.00 (Silence drop): Eye-slit snaps shut into a blinding 2px cyan-violet horizontal fissure line!
  useEffect(() => {
    if (phase !== 'summon' || noMotion || typeof window === 'undefined') return;
    let rafId = 0;
    const startMs = performance.now();
    const totalMs = Math.max(480, summonDurationMs);
    const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
    const easeOut = (v: number) => 1 - Math.pow(1 - clamp01(v), 3);

    const applySummon = (nowMs: number) => {
      const p = clamp01((nowMs - startMs) / totalMs);

      // 1. Subtle perimeter & bottom obsidian ink shadow (never blocks product readability!)
      if (summonPerimeterRef.current) {
        const op = p < 0.25 ? (p / 0.25) * 0.65 : 0.65 + Math.min(1, (p - 0.25) / 0.6) * 0.28;
        summonPerimeterRef.current.style.opacity = op.toFixed(3);
      }

      // 2. [ SYSTEM // SHADOW EXTRACTION ] hologram (pure vertical clip-path wipe — ZERO scale!)
      if (systemCardRef.current) {
        let op = 0;
        let insetY = 50;
        if (p >= 0.05 && p < 0.13) {
          const e = easeOut((p - 0.05) / 0.08);
          op = e;
          insetY = 50 * (1 - e);
        } else if (p >= 0.13 && p < 0.47) {
          op = 0.98;
          insetY = 0;
        } else if (p >= 0.47 && p < 0.53) {
          // Snaps vertically shut into a laser line right as "ARISE..." vocal enters
          const k = clamp01((p - 0.47) / 0.06);
          op = Math.max(0, 1 - k * 0.85);
          insetY = k * 49;
        }
        systemCardRef.current.style.opacity = op.toFixed(3);
        systemCardRef.current.style.clipPath = `inset(${insetY.toFixed(1)}% 0 ${insetY.toFixed(1)}% 0)`;
      }

      // 3. RAZOR-SHARP HORIZONTAL EYE-SLIT PANEL (0.50 -> 0.87, pure vertical clip-path slice open & shut — ZERO scale!)
      if (eyeSlitRef.current) {
        let op = 0;
        let insetY = 50;
        if (p >= 0.5 && p < 0.58) {
          const e = easeOut((p - 0.5) / 0.08);
          op = Math.min(1, e * 1.35);
          insetY = 50 * (1 - e);
        } else if (p >= 0.58 && p < 0.81) {
          op = 1;
          insetY = 0;
        } else if (p >= 0.81 && p < 0.88) {
          // Snaps coldly shut during the hollow silence drop right before 5.96s blast!
          const k = clamp01((p - 0.81) / 0.07);
          op = Math.max(0, 1 - k * 0.85);
          insetY = k * 49.5;
        }
        eyeSlitRef.current.style.opacity = op.toFixed(3);
        eyeSlitRef.current.style.clipPath = `inset(${insetY.toFixed(1)}% 0 ${insetY.toFixed(1)}% 0)`;
      }

      // 4. Stark "A R I S E" typography directly beneath the eye-slit (pure opacity + letter-spacing — ZERO scale!)
      if (ariseCallRef.current) {
        let op = 0;
        let track = 0.26;
        if (p >= 0.52 && p < 0.6) {
          const e = easeOut((p - 0.52) / 0.08);
          op = e;
          track = 0.26 + e * 0.14;
        } else if (p >= 0.6 && p < 0.8) {
          const k = (p - 0.6) / 0.2;
          op = 1;
          track = 0.4 + k * 0.08;
        } else if (p >= 0.8 && p < 0.87) {
          const k = (p - 0.8) / 0.07;
          op = Math.max(0, 1 - k);
          track = 0.48 + k * 0.1;
        }
        ariseCallRef.current.style.opacity = op.toFixed(3);
        ariseCallRef.current.style.letterSpacing = `${track.toFixed(2)}em`;
      }

      // 5. Blinding 2px horizontal cyan-violet tension fissure line during hollow silence drop (0.84 -> 1.00)
      if (tensionSlitRef.current) {
        const slitP = p < 0.84 ? 0 : clamp01((p - 0.84) / 0.15);
        const insetX = (1 - easeOut(slitP)) * 46;
        tensionSlitRef.current.style.opacity = (slitP * 0.98).toFixed(3);
        tensionSlitRef.current.style.clipPath = `inset(0 ${insetX.toFixed(1)}% 0 ${insetX.toFixed(1)}%)`;
      }

      if (p < 1) {
        rafId = window.requestAnimationFrame(applySummon);
      }
    };

    applySummon(startMs);
    rafId = window.requestAnimationFrame(applySummon);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [phase, summonKey, summonDurationMs, noMotion]);

  // ACT II WALL-CLOCK SHADOW EXCHANGE + ZERO-SCALE INK-WIPE CHOREOGRAPHY (5.96s -> 9.26s, 3300ms total):
  // 0..90ms: 2-frame B&W Manga Diagonal Slash Impact Frame on exact 5.96s sound blast
  // 40..460ms: Shadow Exchange Diagonal Curtain Split (two obsidian halves slide apart cleanly, unveiling dark Throne Hall!)
  // 380..1220ms: Igris Ink-Wipe Diagonal Cut-In (pure horizontal clip-path wipe, ZERO scale!)
  // 760..1600ms: Beru Opposing Ink-Wipe Diagonal Cut-In (460ms dual commander glare, ZERO scale!)
  // 1480..3300ms: Vertical Shadow Monarch Materialization (pure vertical clip-path mask out of bottom ink + 8.60s bass thump electric flash!)
  useEffect(() => {
    if (phase !== 'arise' || noMotion || typeof window === 'undefined') return;
    let rafId = 0;
    const startMs = performance.now();
    const clamp01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
    const easeOutCubic = (v: number) => 1 - Math.pow(1 - clamp01(v), 3);
    const easeInCubic = (v: number) => {
      const c = clamp01(v);
      return c * c * c;
    };

    const applyFrame = (nowMs: number) => {
      const elapsed = nowMs - startMs;

      // 1. 2-FRAME MANGA B&W DIAGONAL SLASH IMPACT FRAME (0..92ms)
      if (impactFrameRef.current) {
        if (elapsed < 46) {
          impactFrameRef.current.style.opacity = '0.94';
          impactFrameRef.current.dataset.polarity = 'white';
        } else if (elapsed < 92) {
          impactFrameRef.current.style.opacity = (0.82 * (1 - (elapsed - 46) / 46)).toFixed(3);
          impactFrameRef.current.dataset.polarity = 'black';
        } else {
          impactFrameRef.current.style.opacity = '0';
        }
      }

      // 2. SHADOW EXCHANGE CURTAIN SPLIT (40ms -> 480ms, pure diagonal translate3d separation — ZERO scale!)
      if (curtainTopRef.current && curtainBotRef.current) {
        if (elapsed < 480) {
          const sp = elapsed < 40 ? 0 : easeOutCubic((elapsed - 40) / 420);
          const op = sp > 0.7 ? Math.max(0, 1 - (sp - 0.7) / 0.3) : 1;
          curtainTopRef.current.style.opacity = op.toFixed(3);
          curtainTopRef.current.style.transform = `translate3d(${(-sp * 14).toFixed(1)}%, ${(-sp * 105).toFixed(1)}%, 0)`;
          curtainBotRef.current.style.opacity = op.toFixed(3);
          curtainBotRef.current.style.transform = `translate3d(${(sp * 14).toFixed(1)}%, ${(sp * 105).toFixed(1)}%, 0)`;
        } else {
          curtainTopRef.current.style.opacity = '0';
          curtainBotRef.current.style.opacity = '0';
        }
      }

      // 3. IGRIS INK-WIPE SLASH CUT-IN (380ms -> 1220ms, pure horizontal clip-path wipe — ZERO scale!)
      if (igrisCutInRef.current) {
        if (elapsed < 380 || elapsed > 1240) {
          igrisCutInRef.current.style.opacity = '0';
        } else if (elapsed < 510) {
          const e = easeOutCubic((elapsed - 380) / 130);
          const r = (1 - e) * 100;
          igrisCutInRef.current.style.opacity = '1';
          igrisCutInRef.current.style.clipPath = `inset(0 ${r.toFixed(1)}% 0 0)`;
        } else if (elapsed < 1090) {
          igrisCutInRef.current.style.opacity = '1';
          igrisCutInRef.current.style.clipPath = 'inset(0 0% 0 0)';
        } else {
          const k = easeInCubic((elapsed - 1090) / 140);
          const l = k * 100;
          igrisCutInRef.current.style.opacity = Math.max(0, 1 - k * 0.4).toFixed(3);
          igrisCutInRef.current.style.clipPath = `inset(0 0 0 ${l.toFixed(1)}%)`;
        }
      }

      // 4. BERU OPPOSING INK-WIPE SLASH CUT-IN (760ms -> 1600ms, 460ms dual commander glare — ZERO scale!)
      if (beruCutInRef.current) {
        if (elapsed < 760 || elapsed > 1620) {
          beruCutInRef.current.style.opacity = '0';
        } else if (elapsed < 890) {
          const e = easeOutCubic((elapsed - 760) / 130);
          const l = (1 - e) * 100;
          beruCutInRef.current.style.opacity = '1';
          beruCutInRef.current.style.clipPath = `inset(0 0 0 ${l.toFixed(1)}%)`;
        } else if (elapsed < 1470) {
          beruCutInRef.current.style.opacity = '1';
          beruCutInRef.current.style.clipPath = 'inset(0 0 0 0%)';
        } else {
          const k = easeInCubic((elapsed - 1470) / 140);
          const r = k * 100;
          beruCutInRef.current.style.opacity = Math.max(0, 1 - k * 0.4).toFixed(3);
          beruCutInRef.current.style.clipPath = `inset(0 ${r.toFixed(1)}% 0 0)`;
        }
      }

      // 5. QUIET ROTATING EXTRACTION RUNE CIRCLE BEHIND MONARCH (1460ms -> 3260ms, pure rotate + opacity — ZERO scale!)
      if (heroCrestRef.current) {
        if (elapsed < 1460 || elapsed > 3280) {
          heroCrestRef.current.style.opacity = '0';
        } else {
          const cp = clamp01((elapsed - 1460) / 1800);
          let op = 0;
          if (cp < 0.16) op = easeOutCubic(cp / 0.16) * 0.78;
          else if (cp < 0.76) op = 0.78 - ((cp - 0.16) / 0.6) * 0.1;
          else op = Math.max(0, (1 - (cp - 0.76) / 0.24) * 0.68);
          const rot = -20 + cp * 72;
          heroCrestRef.current.style.opacity = op.toFixed(3);
          heroCrestRef.current.style.transform = `translate3d(0, 0, 0) rotate(${rot.toFixed(1)}deg)`;
        }
      }

      // 6. PITCH-BLACK BOTTOM INK SMOKE BANK (1460ms -> 3280ms, pure vertical clip-path mask — ZERO scale!)
      if (inkSmokeBankRef.current) {
        if (elapsed < 1460 || elapsed > 3290) {
          inkSmokeBankRef.current.style.opacity = '0';
        } else {
          const sp = clamp01((elapsed - 1460) / 1820);
          let op = 0;
          let topInset = 100;
          if (sp < 0.18) {
            const e = easeOutCubic(sp / 0.18);
            op = e * 0.96;
            topInset = (1 - e) * 65;
          } else if (sp < 0.78) {
            op = 0.96;
            topInset = 0;
          } else {
            const k = (sp - 0.78) / 0.22;
            op = Math.max(0, 0.96 * (1 - k));
            topInset = k * 55;
          }
          inkSmokeBankRef.current.style.opacity = op.toFixed(3);
          inkSmokeBankRef.current.style.clipPath = `inset(${topInset.toFixed(1)}% 0 0 0)`;
        }
      }

      // 7. VERTICAL SHADOW MONARCH MATERIALIZATION (1500ms -> 3300ms, pure vertical clip-path emergence + 8.60s bass thump electric flash — ZERO scale!)
      if (monarchHeroRef.current) {
        if (elapsed < 1500 || elapsed > 3300) {
          monarchHeroRef.current.style.opacity = '0';
        } else {
          let op = 1;
          let insetTop = 0;
          let bright = 1;
          if (elapsed < 1860) {
            // Emerges straight up out of the pitch-black bottom ink (zero scaling, pure vertical shadow reveal!)
            const e = easeOutCubic((elapsed - 1500) / 360);
            op = Math.min(1, e * 1.4);
            insetTop = (1 - e) * 100;
          } else if (elapsed < 2580) {
            op = 1;
            insetTop = 0;
          } else if (elapsed < 2760) {
            // EXACT 8.60s BASS THUMP ELECTRIC MONARCH LUMINANCE SURGE (zero scale!)
            const k = (elapsed - 2580) / 180;
            const pulse = Math.sin(k * Math.PI);
            op = 1;
            insetTop = 0;
            bright = 1 + pulse * 0.42;
          } else if (elapsed < 2880) {
            op = 1;
            insetTop = 0;
          } else {
            // Dissolves quietly back down into the shadow ink leaving the settled Throne Hall
            const k = clamp01((elapsed - 2880) / 420);
            op = Math.max(0, 1 - k);
            insetTop = k * 28;
          }
          monarchHeroRef.current.style.opacity = op.toFixed(3);
          monarchHeroRef.current.style.clipPath = `inset(${insetTop.toFixed(1)}% 0 0 0)`;
          monarchHeroRef.current.style.filter = bright > 1.03 ? `brightness(${bright.toFixed(2)})` : 'none';
        }
      }

      // 8. 2-FRAME CYAN-VIOLET ELECTRIC FLASH ON EXACT 8.60s BASS THUMP (2600ms -> 2720ms)
      if (thumpFlashRef.current) {
        if (elapsed >= 2600 && elapsed <= 2720) {
          const fp = (elapsed - 2600) / 120;
          thumpFlashRef.current.style.opacity = (Math.sin(fp * Math.PI) * 0.42).toFixed(3);
        } else {
          thumpFlashRef.current.style.opacity = '0';
        }
      }

      if (elapsed < ARISE_HERO_DURATION_MS) {
        rafId = window.requestAnimationFrame(applyFrame);
      }
    };

    applyFrame(startMs);
    rafId = window.requestAnimationFrame(applyFrame);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [phase, strikeKey, noMotion]);

  useEffect(() => {
    return () => {
      clearTimers();
      clearShopMotionClasses();
      applyImmediateWorldSurface('shadow-monarch', false);
      onSurfaceChangeRef.current(false);
    };
  }, [clearTimers]);

  if (!worldAnim || phase === 'idle') return null;

  const centerShiftX = Math.round(origin.vw * 0.5 - origin.x);
  const centerShiftY = Math.round(origin.vh * 0.48 - origin.y);

  const originStyle = {
    '--monarch-ox': `${origin.x}px`,
    '--monarch-oy': `${origin.y}px`,
    '--monarch-max-r': `${origin.maxR}px`,
    '--monarch-shift-x': `${centerShiftX}px`,
    '--monarch-shift-y': `${centerShiftY}px`,
    '--monarch-summon-ms': `${summonDurationMs}ms`,
    '--monarch-header-bottom': `${origin.headerBottom}px`,
  } as React.CSSProperties;

  const showWorldLayers =
    bgRevealed && (phase === 'arise' || phase === 'active' || phase === 'closing');
  const showAriseHero = phase === 'arise';
  const layerRevealClass = phase === 'closing' ? 'np-monarch-layer-out' : '';

  return (
    <>
      {/* ACT I SHADOW EXTRACTION HUD (z-[57], storefront stays visible & unchanged until 5.96s blast!):
          Creeping perimeter darkness + [ SYSTEM ] hologram + Razor-sharp 22KB Eye-Slit Panel + "A R I S E" + 2px tension fissure */}
      {phase === 'summon' && (
        <div
          key={`monarch-summon-${summonKey}`}
          aria-hidden="true"
          data-testid="shadow-monarch-summon-stage"
          data-monarch-phase={phase}
          className="fixed inset-0 z-[57] pointer-events-none overflow-hidden select-none"
          style={originStyle}
        >
          {/* Subtle obsidian perimeter & bottom shadow creeping beneath the shop */}
          <div ref={summonPerimeterRef} className="np-monarch-summon-perimeter" />

          {/* Solo Leveling [ SYSTEM: SHADOW EXTRACTION ] hologram */}
          <div
            ref={systemCardRef}
            data-testid="shadow-monarch-system-window"
            className="np-monarch-system-card"
          >
            <div className="np-monarch-system-corner np-monarch-system-corner--tl" />
            <div className="np-monarch-system-corner np-monarch-system-corner--tr" />
            <div className="np-monarch-system-corner np-monarch-system-corner--bl" />
            <div className="np-monarch-system-corner np-monarch-system-corner--br" />
            <div className="np-monarch-system-kicker">SYSTEM // NOTIFICATION</div>
            <div className="np-monarch-system-title">SHADOW EXTRACTION</div>
          </div>

          {/* Razor-sharp Horizontal Eye-Slit Panel (22 KB WebP, zero video, slices open right on "ARISE...") */}
          <div
            ref={eyeSlitRef}
            data-testid="shadow-monarch-eye-slit"
            className="np-monarch-eye-slit"
          >
            <div className="np-monarch-eye-slit-rail np-monarch-eye-slit-rail--top" />
            <div className="np-monarch-eye-slit-inner">
              <img
                src={worldAnim.assets.jinwooEyes}
                alt=""
                decoding="sync"
                draggable={false}
                referrerPolicy="no-referrer"
                className="np-monarch-eye-slit-img"
              />
              <div className="np-monarch-eye-slit-vignette" />
            </div>
            <div className="np-monarch-eye-slit-rail np-monarch-eye-slit-rail--bottom" />
          </div>

          {/* Stark "ARISE" vocal typography directly beneath the horizontal eye-slit */}
          <div ref={ariseCallRef} className="np-monarch-arise-call">
            <span>ARISE</span>
          </div>

          {/* Blinding 2px horizontal cyan-violet tension fissure during hollow silence drop */}
          <div ref={tensionSlitRef} className="np-monarch-tension-slit" />
        </div>
      )}

      {/* ACT II–III BACKDROP: Compressed 32KB Gothic Obsidian Shadow Monarch Throne Hall + Eclipse Portal (z-[2]) */}
      {showWorldLayers && (
        <div
          key={`monarch-world-${strikeKey}`}
          aria-hidden="true"
          data-testid="shadow-monarch-world-backdrop"
          data-monarch-phase={phase}
          className={`fixed inset-0 z-[2] pointer-events-none overflow-hidden select-none ${layerRevealClass}`}
          style={originStyle}
        >
          <div data-world-backdrop="true" className="absolute inset-0">
            <div className="absolute inset-0 bg-[#070814]" />

            <img
              src={worldAnim.assets.shadowSky}
              alt=""
              decoding="sync"
              draggable={false}
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover object-top opacity-95"
            />

            {/* Slowly rotating subtle Shadow Monarch Extraction Circle haloing the eclipse */}
            <div className="np-monarch-ambient-crest absolute left-1/2 top-[20%] -translate-x-1/2 -translate-y-1/2">
              <img
                src={worldAnim.assets.shadowCrest}
                alt=""
                decoding="sync"
                draggable={false}
                referrerPolicy="no-referrer"
                className="w-[min(50vw,280px)] h-[min(50vw,280px)] object-contain opacity-[0.15]"
              />
            </div>

            {/* Balanced obsidian readability scrim keeping every product title, price & button 100% legible */}
            <div
              className="absolute inset-0"
              style={{
                background:
                  'radial-gradient(circle at 50% 18%, rgba(8, 10, 24, 0.16) 0%, rgba(8, 10, 24, 0.44) 54%, rgba(5, 6, 16, 0.78) 100%)',
              }}
            />
          </div>
        </div>
      )}

      {/* AMBIENT SHADOW ARMY HORIZON: Tucked strictly behind cards (z-[3]) */}
      {showWorldLayers && (
        <div
          key={`monarch-army-${strikeKey}`}
          aria-hidden="true"
          data-testid="shadow-monarch-army-layer"
          className={`fixed inset-x-0 bottom-0 pointer-events-none overflow-hidden select-none np-world-contain z-[3] ${layerRevealClass}`}
          style={{
            ...originStyle,
            top: `${origin.headerBottom}px`,
            opacity: showAriseHero ? 0.5 : scrollDimActive ? 0.2 : 0.42,
            transition: 'opacity 360ms ease-out',
          }}
        >
          <img
            src={worldAnim.assets.shadowArmy}
            alt=""
            decoding="sync"
            draggable={false}
            referrerPolicy="no-referrer"
            className="np-monarch-army-img np-monarch-army-img--ambient"
          />
          <div className="np-monarch-bottom-mist" />
        </div>
      )}

      {/* REAL-TIME ADAPTIVE 60FPS CANVAS ENGINE */}
      <ShadowMonarchParticleCanvas
        phase={phase}
        originX={origin.x}
        originY={origin.y}
        maxRadius={origin.maxR}
        strikeKey={strikeKey}
        summonKey={summonKey}
        summonDurationMs={summonDurationMs}
        disabled={noMotion}
        paused={canvasPaused}
      />

      {/* ACT II EXTRACTION RUNE CIRCLE (z-[55], quietly turns BEHIND Shadow Monarch Jinwoo, zero scale!) */}
      {showAriseHero && (
        <div
          key={`monarch-crest-${strikeKey}`}
          aria-hidden="true"
          data-testid="shadow-monarch-hero-crest-layer"
          className="fixed inset-0 z-[55] pointer-events-none overflow-hidden select-none flex items-center justify-center"
          style={originStyle}
        >
          <div ref={heroCrestRef} className="np-monarch-hero-crest">
            <img
              src={worldAnim.assets.shadowCrest}
              alt=""
              decoding="sync"
              draggable={false}
              referrerPolicy="no-referrer"
              className="w-[min(84vw,460px)] h-[min(84vw,460px)] object-contain"
            />
          </div>
        </div>
      )}

      {/* ACT II SHADOW EXCHANGE + INK-WIPE SEQUENCE (z-[57], 5.96s -> 9.26s, ZERO scale() inflation!) */}
      {showAriseHero && (
        <div
          key={`monarch-hero-${strikeKey}`}
          aria-hidden="true"
          data-testid="shadow-monarch-arise-hero"
          className="fixed inset-0 z-[57] pointer-events-none overflow-hidden select-none"
          style={originStyle}
        >
          {/* 1. 2-Frame Manga B&W Diagonal Slash Impact Frame */}
          <div
            ref={impactFrameRef}
            data-testid="shadow-monarch-impact-frame"
            data-polarity="white"
            className="np-monarch-impact-frame"
          >
            <div className="np-monarch-impact-slash" />
          </div>

          {/* 2. SHADOW EXCHANGE CURTAIN SPLIT (Two diagonal obsidian halves slide apart cleanly unveiling the dark Throne Hall!) */}
          <div
            ref={curtainTopRef}
            data-testid="shadow-monarch-curtain-top"
            className="np-monarch-curtain np-monarch-curtain--top"
          />
          <div
            ref={curtainBotRef}
            data-testid="shadow-monarch-curtain-bottom"
            className="np-monarch-curtain np-monarch-curtain--bottom"
          />

          {/* 3. IGRIS INK-WIPE DIAGONAL SLASH CUT-IN (76 KB WebP, pure horizontal clip-path wipe — ZERO scale!) */}
          <div
            ref={igrisCutInRef}
            data-testid="shadow-monarch-igris"
            className="np-monarch-slash-wrap np-monarch-slash-wrap--igris"
          >
            <div className="np-monarch-slash-cutin np-monarch-slash-cutin--igris">
              <div className="np-monarch-slash-inner">
                <img
                  src={worldAnim.assets.igrisCommander}
                  alt=""
                  decoding="sync"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  className="np-monarch-slash-img np-monarch-slash-img--igris"
                />
                <div className="np-monarch-slash-shade" />
              </div>
            </div>
          </div>

          {/* 4. BERU OPPOSING INK-WIPE DIAGONAL SLASH CUT-IN (73 KB WebP, pure horizontal clip-path wipe — ZERO scale!) */}
          <div
            ref={beruCutInRef}
            data-testid="shadow-monarch-beru"
            className="np-monarch-slash-wrap np-monarch-slash-wrap--beru"
          >
            <div className="np-monarch-slash-cutin np-monarch-slash-cutin--beru">
              <div className="np-monarch-slash-inner">
                <img
                  src={worldAnim.assets.beruCommander}
                  alt=""
                  decoding="sync"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  className="np-monarch-slash-img np-monarch-slash-img--beru"
                />
                <div className="np-monarch-slash-shade" />
              </div>
            </div>
          </div>

          {/* 5. DENSE PITCH-BLACK BOTTOM INK SMOKE BANK (grounds Jinwoo's dissolving waist!) */}
          <div ref={inkSmokeBankRef} className="np-monarch-ink-smoke-bank" />

          {/* 6. VERTICAL SHADOW MONARCH MATERIALIZATION (157 KB WebP, emerges straight out of bottom ink via vertical clip-path — ZERO scale!) */}
          <div
            ref={monarchHeroRef}
            data-testid="shadow-monarch-climax"
            className="np-monarch-climax-hero"
          >
            <img
              src={worldAnim.assets.monarchHero}
              alt=""
              decoding="sync"
              draggable={false}
              referrerPolicy="no-referrer"
              className="np-monarch-climax-img"
            />
          </div>

          {/* 7. 2-Frame Cyan-Violet Electric Flash on Exact 8.60s Bass Thump */}
          <div ref={thumpFlashRef} className="np-monarch-thump-flash" />
        </div>
      )}

      {/* ACT IV CLOSING RIPPLE */}
      {phase === 'closing' && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[55] pointer-events-none overflow-hidden select-none"
          style={originStyle}
        >
          <div className="np-monarch-wave-retract" />
        </div>
      )}
    </>
  );
};
