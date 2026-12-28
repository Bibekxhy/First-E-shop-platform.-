import React, { useCallback, useEffect, useRef, useState } from 'react';
import '../styles/worlds/jiraiya.css';
import { getCustomGridPackById } from '../data/customGridPacks';
import {
  getActiveGridAudioStart,
  playGridStageAudio,
} from '../utils/customGridAudio';
import {
  JiraiyaParticleCanvas,
  type JiraiyaPhase,
} from './JiraiyaParticleCanvas';
import { isPreviewProxyHost, isRateLimited } from '../utils/rateLimitBackoff';
import {
  applyImmediateWorldSurface,
  cancelWorldHaptic,
  clearWholeShowSeismic,
  getMobileGpuProfile,
  isWorldImageDecoded,
  predecodeWorldImages,
  useModalOrTabPaused,
  useTapToSkipIntro,
  waitForWorldImagesDecoded,
} from '../utils/worldMotionPrefs';
import {
  cancelWorldBlast,
  subscribeAtomicWorldSwap,
  subscribeWorldBlastSnapshot,
  triggerWorldBlast,
} from '../utils/worldBlastOrchestrator';

type HeavenGateStage =
  | 'idle'
  | 'entering'
  | 'open-sequence'
  | 'aborted-closed'
  | 'aborted-open';

type HeavenLightStage = 'idle' | 'glowing' | 'aborting';

interface OriginMetrics {
  x: number;
  y: number;
  maxR: number;
  vw: number;
  vh: number;
  headerBottom: number;
}

interface JiraiyaWorldOverlayProps {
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
  /** Notifies App shell when the Golden Mount Myoboku surface styling should apply */
  onRealmSurfaceChange: (active: boolean) => void;
  /** Notifies App shell while the full-screen 3D Heaven Door is visible so Grid 4 halo stays hidden across re-renders */
  onDoorActiveChange?: (active: boolean) => void;
}

// Synced to public/assets/category-audio/jiraiya/4.mp3 (6.69s):
// 0.00s - 0.69s: Harp rise -> full-screen 3D Heaven's Gate fades in smoothly to 100% opaque closed doors!
// 0.69s: Background + 4-col grid swap invisibly behind the closed opaque doors, then on the next clean frame
//        ONE unbroken 3120ms GPU sequence plays: 1040ms 3D swing open -> 1000ms open hold -> 1080ms smooth fade-out (NO re-close!).
const SPREAD_DURATION_MS = 1440;
const CHOIR_PEAK_BOB_OFFSET_MS = 3650; // ~4.25s peak hold shimmer
const COMEDIC_SETTLE_OFFSET_MS = 5100; // ~5.70s gentle hold release
const CLOSE_DURATION_MS = 380;
const GATE_OPEN_SWING_MS = 1000;
const GATE_OPEN_HOLD_MS = 880;
const GATE_FADE_OUT_MS = 1000;
const GATE_TOTAL_OPEN_SEQUENCE_MS = GATE_OPEN_SWING_MS + GATE_OPEN_HOLD_MS + GATE_FADE_OUT_MS;
const GATE_HEAVEN_LIGHT_TOTAL_MS = 3650;
const GATE_ABORT_FADE_MS = 240;

const HEAVEN_FEATHER_WISPS = [
  { id: 1, left: '26%', top: '12%', delay: '180ms', dur: '3100ms', scale: 0.92, driftX: '22px', rot: '-24deg' },
  { id: 2, left: '62%', top: '8%', delay: '320ms', dur: '3200ms', scale: 0.82, driftX: '-26px', rot: '28deg' },
  { id: 3, left: '44%', top: '18%', delay: '110ms', dur: '2950ms', scale: 1.05, driftX: '18px', rot: '-16deg' },
  { id: 4, left: '72%', top: '24%', delay: '440ms', dur: '3050ms', scale: 0.76, driftX: '-20px', rot: '22deg' },
  { id: 5, left: '34%', top: '28%', delay: '520ms', dur: '2900ms', scale: 0.84, driftX: '24px', rot: '-20deg' },
  { id: 6, left: '54%', top: '14%', delay: '260ms', dur: '3150ms', scale: 0.88, driftX: '-16px', rot: '18deg' },
] as const;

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
    target.classList.remove('np-jiraiya-inhale', 'np-jiraiya-wobble', 'np-jiraiya-settle-bob');
  }
  clearWholeShowSeismic();
  cancelWorldHaptic();
  if (typeof document !== 'undefined') {
    document
      .querySelectorAll<HTMLElement>('.np-jiraiya-card-float, .np-jiraiya-card-bob')
      .forEach((el) => {
        el.classList.remove(
          'np-jiraiya-card-float',
          'np-jiraiya-card-float--no-sheen',
          'np-jiraiya-card-bob'
        );
        el.style.removeProperty('--jiraiya-card-delay');
        el.style.removeProperty('--jiraiya-card-tilt');
        el.style.removeProperty('--jiraiya-bob-delay');
      });
  }
}

export const JiraiyaWorldOverlay: React.FC<JiraiyaWorldOverlayProps> = ({
  isCustomerShop,
  columns,
  customGridPackId,
  accountAnimationsEnabled = false,
  accountMusicEnabled = false,
  animationsDisabled = false,
  isDrawerOpen = false,
  onRealmSurfaceChange,
  onDoorActiveChange,
}) => {
  const animationsEnabled = Boolean(isCustomerShop && accountAnimationsEnabled);
  const musicEnabled = Boolean(isCustomerShop && accountMusicEnabled);

  const activePack = getCustomGridPackById(customGridPackId);
  const worldAnim =
    activePack?.worldAnimation?.id === 'jiraiya-heaven' ? activePack.worldAnimation : null;
  const triggerSlot = worldAnim?.triggerSlot ?? 4;

  const shouldBeActive = Boolean(
    isCustomerShop && worldAnim && animationsEnabled && columns === triggerSlot
  );

  const [phase, setPhase] = useState<JiraiyaPhase>('idle');
  const [gateStage, setGateStage] = useState<HeavenGateStage>('idle');
  const [lightStage, setLightStage] = useState<HeavenLightStage>('idle');
  const [gateKey, setGateKey] = useState(0);
  const [gateEnterMs, setGateEnterMs] = useState(620);
  const [gateAssetsReady, setGateAssetsReady] = useState(true);
  const [bgRevealed, setBgRevealed] = useState(false);
  const [proudHold, setProudHold] = useState(false);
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

  const phaseRef = useRef<JiraiyaPhase>('idle');
  phaseRef.current = phase;
  const gateStageRef = useRef<HeavenGateStage>('idle');
  gateStageRef.current = gateStage;
  const lightStageRef = useRef<HeavenLightStage>('idle');
  lightStageRef.current = lightStage;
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
  const cachedCardHitsRef = useRef<Array<{ el: HTMLElement; delay: number; tilt: number }>>([]);
  const plumesLayerRef = useRef<HTMLDivElement | null>(null);
  const lastScrollAtRef = useRef<number>(0);
  const waveScrollStartYRef = useRef<number>(0);
  const waveActiveRef = useRef<boolean>(false);
  const waveReadRafRef = useRef<number>(0);
  const waveWriteRafRef = useRef<number>(0);
  const waveCleanupRafRef = useRef<number>(0);
  const pendingCleanupElsRef = useRef<HTMLElement[]>([]);
  const timersRef = useRef<number[]>([]);
  const gateTimersRef = useRef<number[]>([]);
  const openedGateBlastIdRef = useRef<number>(0);
  const audioUnsubRef = useRef<(() => void) | null>(null);
  const lastAtomicSwapAtRef = useRef<number>(0);
  const onSurfaceChangeRef = useRef(onRealmSurfaceChange);
  onSurfaceChangeRef.current = onRealmSurfaceChange;
  const onDoorActiveChangeRef = useRef(onDoorActiveChange);
  onDoorActiveChangeRef.current = onDoorActiveChange;

  const clearGateTimers = useCallback(() => {
    gateTimersRef.current.forEach((id) => window.clearTimeout(id));
    gateTimersRef.current = [];
  }, []);

  const scheduleGate = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      gateTimersRef.current = gateTimersRef.current.filter((t) => t !== id);
      fn();
    }, ms);
    gateTimersRef.current.push(id);
  }, []);

  const abortGateSmoothly = useCallback(() => {
    const cur = gateStageRef.current;
    const curLight = lightStageRef.current;
    const gateNeedsAbort = cur !== 'idle' && cur !== 'aborted-closed' && cur !== 'aborted-open';
    const lightNeedsAbort = curLight === 'glowing';
    if (!gateNeedsAbort && !lightNeedsAbort) return;

    clearGateTimers();
    if (gateNeedsAbort) {
      const nextAbort: HeavenGateStage = cur === 'open-sequence' ? 'aborted-open' : 'aborted-closed';
      gateStageRef.current = nextAbort;
      setGateStage(nextAbort);
    }
    if (lightNeedsAbort) {
      lightStageRef.current = 'aborting';
      setLightStage('aborting');
    }
    scheduleGate(() => {
      gateStageRef.current = 'idle';
      setGateStage('idle');
      lightStageRef.current = 'idle';
      setLightStage('idle');
    }, GATE_ABORT_FADE_MS);
  }, [clearGateTimers, scheduleGate]);

  const startGateOpenSequence = useCallback(
    (blastId: number) => {
      if (blastId > 0 && openedGateBlastIdRef.current === blastId) return;
      if (blastId > 0) openedGateBlastIdRef.current = blastId;
      clearGateTimers();
      if (
        gateStageRef.current === 'idle' ||
        gateStageRef.current === 'aborted-closed' ||
        gateStageRef.current === 'aborted-open'
      ) {
        setGateKey((k) => k + 1);
      }
      // Single unbroken 2880ms 3D gate sequence + lingering 3550ms Heavenly Light & Cathedral Rays reveal
      // Zero mid-animation stage swaps, zero React re-renders during open/fade!
      gateStageRef.current = 'open-sequence';
      setGateStage('open-sequence');
      lightStageRef.current = 'glowing';
      setLightStage('glowing');

      scheduleGate(() => {
        gateStageRef.current = 'idle';
        setGateStage('idle');
      }, GATE_TOTAL_OPEN_SEQUENCE_MS + 40);

      scheduleGate(() => {
        lightStageRef.current = 'idle';
        setLightStage('idle');
      }, GATE_HEAVEN_LIGHT_TOTAL_MS + 40);
    },
    [clearGateTimers, scheduleGate]
  );

  const flushCardWaveClasses = useCallback((els: HTMLElement[]) => {
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      if (!el.isConnected) continue;
      el.classList.remove(
        'np-jiraiya-card-float',
        'np-jiraiya-card-float--no-sheen',
        'np-jiraiya-card-bob'
      );
      el.style.removeProperty('--jiraiya-card-delay');
      el.style.removeProperty('--jiraiya-card-tilt');
      el.style.removeProperty('--jiraiya-bob-delay');
    }
  }, []);

  const cancelCardWave = useCallback(
    (deferToRaf: boolean) => {
      waveActiveRef.current = false;
      if (waveReadRafRef.current) {
        window.cancelAnimationFrame(waveReadRafRef.current);
        waveReadRafRef.current = 0;
      }
      if (waveWriteRafRef.current) {
        window.cancelAnimationFrame(waveWriteRafRef.current);
        waveWriteRafRef.current = 0;
      }
      const hits = cachedCardHitsRef.current;
      cachedCardHitsRef.current = [];

      if (hits.length === 0 && pendingCleanupElsRef.current.length === 0) return;

      const els = pendingCleanupElsRef.current;
      for (let i = 0; i < hits.length; i++) {
        els.push(hits[i].el);
      }

      if (!deferToRaf || typeof window === 'undefined') {
        if (waveCleanupRafRef.current) {
          window.cancelAnimationFrame(waveCleanupRafRef.current);
          waveCleanupRafRef.current = 0;
        }
        const batch = els.splice(0, els.length);
        flushCardWaveClasses(batch);
        return;
      }

      if (!waveCleanupRafRef.current) {
        waveCleanupRafRef.current = window.requestAnimationFrame(() => {
          waveCleanupRafRef.current = 0;
          const batch = pendingCleanupElsRef.current.splice(0, pendingCleanupElsRef.current.length);
          flushCardWaveClasses(batch);
        });
      }
    },
    [flushCardWaveClasses]
  );

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
    cancelCardWave(false);
    if (audioUnsubRef.current) {
      audioUnsubRef.current();
      audioUnsubRef.current = null;
    }
  }, [cancelCardWave]);

  const schedule = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((t) => t !== id);
      fn();
    }, ms);
    timersRef.current.push(id);
  }, []);

  const skipIntroToActive = useCallback(() => {
    clearTimers();
    cancelWorldBlast('jiraiya');
    abortGateSmoothly();
    clearShopMotionClasses();
    applyImmediateWorldSurface('jiraiya', true);
    setProudHold(false);
    setBgRevealed(true);
    onSurfaceChangeRef.current(true);
    setPhase('active');
  }, [clearTimers, abortGateSmoothly]);

  const canvasPaused = useModalOrTabPaused(phase === 'active' && !noMotion);
  useTapToSkipIntro(!noMotion && phase === 'spreading', skipIntroToActive);

  // Zero-React-render, zero-timer-churn passive scroll controller:
  // 1) Dims foreground edge plumes directly via GPU opacity class with ONE lazy self-rescheduling timer per gesture
  // 2) Immediately yields any pending or active card wave on fast flick scrolling (90Hz/120Hz-safe), deferring DOM cleanup to rAF!
  useEffect(() => {
    if (noMotion || (phase !== 'active' && phase !== 'spreading') || typeof window === 'undefined') {
      plumesLayerRef.current?.classList.remove('np-jiraiya-plumes--scrolling');
      return;
    }
    let settleTimer: number | null = null;
    let isDimmed = false;
    let lastY = window.scrollY || 0;

    const checkSettle = () => {
      const remaining = 420 - (performance.now() - lastScrollAtRef.current);
      if (remaining > 20) {
        settleTimer = window.setTimeout(checkSettle, remaining);
        return;
      }
      settleTimer = null;
      isDimmed = false;
      plumesLayerRef.current?.classList.remove('np-jiraiya-plumes--scrolling');
    };

    const onScroll = () => {
      const now = performance.now();
      const curY = window.scrollY || 0;
      const dy = Math.abs(curY - lastY);
      lastY = curY;
      lastScrollAtRef.current = now;

      // Immediately yield any pending or in-flight card wave (float OR comedic bob) on flick scroll
      if (
        (waveActiveRef.current || waveReadRafRef.current !== 0 || waveWriteRafRef.current !== 0) &&
        (dy > 14 || Math.abs(curY - waveScrollStartYRef.current) > 18)
      ) {
        cancelCardWave(true);
      }

      if (phase === 'active') {
        if (!isDimmed) {
          isDimmed = true;
          plumesLayerRef.current?.classList.add('np-jiraiya-plumes--scrolling');
        }
        if (settleTimer === null) {
          settleTimer = window.setTimeout(checkSettle, 420);
        }
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      plumesLayerRef.current?.classList.remove('np-jiraiya-plumes--scrolling');
    };
  }, [phase, noMotion, cancelCardWave]);

  // O(log N + K) strictly read-only viewport card pre-measurement:
  // Skips work entirely if user is scrolling or device is 'lite'. Uses binary search for large catalogs
  // (jumping straight to the visible row with ZERO DOM writes) and caps mid-range Android to 8 GPU layers!
  const premeasureCards = useCallback((strikeOrigin: OriginMetrics) => {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      cachedCardHitsRef.current = [];
      return false;
    }
    const gpu = getMobileGpuProfile();
    if (!gpu.allowPerCardWave) {
      cachedCardHitsRef.current = [];
      return false;
    }
    const cards = document.querySelectorAll<HTMLElement>('[data-product-card-id]');
    const total = cards.length;
    if (total === 0) {
      cachedCardHitsRef.current = [];
      return false;
    }

    const vw = strikeOrigin.vw || window.innerWidth || 390;
    const vh = strikeOrigin.vh || window.innerHeight || 844;
    const maxR = Math.max(1, strikeOrigin.maxR);
    // Mid-range Android ('balanced'): max 8 visible cards (1 layer each, no ::after sheen) for locked 60fps
    const maxCards = gpu.tier === 'high' ? 14 : 8;

    let startIdx = 0;
    if (total > 20) {
      // Binary search for the first card whose bottom is >= -20px (monotonic top-to-bottom catalog flow)
      let lo = 0;
      let hi = total;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (cards[mid].getBoundingClientRect().bottom < -20) {
          lo = mid + 1;
        } else {
          hi = mid;
        }
      }
      // Step back 4 siblings so shorter cards in the same 4-column row are never missed
      startIdx = Math.max(0, lo - 4);
    }

    const invTiltSpan = 1 / Math.max(140, vw * 0.45);
    const hits: Array<{ el: HTMLElement; delay: number; tilt: number }> = [];

    for (let i = startIdx; i < total && hits.length < maxCards; i++) {
      const card = cards[i];
      const rect = card.getBoundingClientRect();
      if (rect.bottom < -20) continue;
      if (rect.top > vh + 20) break; // Immediate early exit below the fold!
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const dx = cx - strikeOrigin.x;
      const dist = Math.hypot(dx, cy - strikeOrigin.y);
      const norm = Math.min(0.95, Math.max(0.04, dist / maxR));
      // Locked tightly to WebGL2 Stage 4's 1 - (1 - revealT)^3.1 radial cloud expansion curve
      const t = 1 - Math.pow(1 - norm, 1 / 3.1);
      const tilt = Number(Math.max(-1.45, Math.min(1.45, dx * invTiltSpan * 1.45)).toFixed(2));
      hits.push({ el: card, delay: Math.round(t * 620), tilt });
    }
    cachedCardHitsRef.current = hits;
    return hits.length > 0;
  }, []);

  // Strict 2-phase READ -> WRITE GPU-composited card float wave:
  // Frame 1 (pure read): measures live 4-col visible cards ONLY if user is stationary (ZERO reads while scrolling!)
  // Frame 2 (pure write): applies all CSS custom properties & classes in one contiguous rAF batch (ZERO layout thrash!)
  const launchCardFloatWave = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (performance.now() - lastScrollAtRef.current < 220) {
      cachedCardHitsRef.current = [];
      return;
    }
    const gpu = getMobileGpuProfile();
    if (!gpu.allowPerCardWave) {
      cachedCardHitsRef.current = [];
      return;
    }

    if (waveReadRafRef.current) {
      window.cancelAnimationFrame(waveReadRafRef.current);
      waveReadRafRef.current = 0;
    }
    if (waveWriteRafRef.current) {
      window.cancelAnimationFrame(waveWriteRafRef.current);
      waveWriteRafRef.current = 0;
    }

    const useLiteLayer = gpu.tier !== 'high';

    waveReadRafRef.current = window.requestAnimationFrame(() => {
      waveReadRafRef.current = 0;
      if (performance.now() - lastScrollAtRef.current < 220) {
        cachedCardHitsRef.current = [];
        return;
      }

      // Phase 1: Pure READ pass (live 4-col grid layout after doors have started parting)
      waveScrollStartYRef.current = window.scrollY || 0;
      if (!premeasureCards(originRef.current)) return;

      const hits = cachedCardHitsRef.current;
      let maxDelay = 0;
      for (let i = 0; i < hits.length; i++) {
        if (hits[i].delay > maxDelay) maxDelay = hits[i].delay;
      }

      waveActiveRef.current = true;

      // Phase 2: Pure WRITE pass on next vsync frame (zero interleaved reads/writes)
      waveWriteRafRef.current = window.requestAnimationFrame(() => {
        waveWriteRafRef.current = 0;
        if (!waveActiveRef.current) return;
        const curY = window.scrollY || 0;
        if (
          performance.now() - lastScrollAtRef.current < 220 ||
          Math.abs(curY - waveScrollStartYRef.current) > 16
        ) {
          waveActiveRef.current = false;
          cachedCardHitsRef.current = [];
          return;
        }
        const liveHits = cachedCardHitsRef.current;
        for (let i = 0; i < liveHits.length; i++) {
          const hit = liveHits[i];
          if (!hit.el.isConnected) continue;
          hit.el.style.setProperty('--jiraiya-card-delay', `${hit.delay}ms`);
          hit.el.style.setProperty('--jiraiya-card-tilt', `${hit.tilt}deg`);
          if (useLiteLayer) {
            hit.el.classList.add('np-jiraiya-card-float', 'np-jiraiya-card-float--no-sheen');
          } else {
            hit.el.classList.add('np-jiraiya-card-float');
          }
        }
      });

      // Batched rAF cleanup after float finishes (preserves cachedCardHitsRef only if user hasn't scrolled)
      schedule(() => {
        waveActiveRef.current = false;
        const liveHits = cachedCardHitsRef.current;
        if (!liveHits.length) return;
        window.requestAnimationFrame(() => {
          for (let i = 0; i < liveHits.length; i++) {
            const el = liveHits[i].el;
            if (!el.isConnected) continue;
            el.classList.remove('np-jiraiya-card-float', 'np-jiraiya-card-float--no-sheen');
            el.style.removeProperty('--jiraiya-card-delay');
            el.style.removeProperty('--jiraiya-card-tilt');
          }
        });
      }, maxDelay + 580);

      // Goofy tiny comedic settle-bob right as the choir fades (~5.70s) — skipped if shopper scrolled at all!
      schedule(() => {
        const liveHits = cachedCardHitsRef.current;
        if (!liveHits.length) return;
        const recentlyScrolled = performance.now() - lastScrollAtRef.current < 650;
        const movedFromWave =
          Math.abs((typeof window !== 'undefined' ? window.scrollY : 0) - waveScrollStartYRef.current) > 48;
        if (recentlyScrolled || movedFromWave) {
          cachedCardHitsRef.current = [];
          return;
        }
        waveScrollStartYRef.current = window.scrollY || 0;
        waveActiveRef.current = true;
        let maxBobDelay = 0;
        for (let i = 0; i < liveHits.length; i++) {
          const bobDelay = Math.min(140, i * 16);
          if (bobDelay > maxBobDelay) maxBobDelay = bobDelay;
        }
        waveWriteRafRef.current = window.requestAnimationFrame(() => {
          waveWriteRafRef.current = 0;
          if (!waveActiveRef.current) return;
          const activeHits = cachedCardHitsRef.current;
          for (let i = 0; i < activeHits.length; i++) {
            const el = activeHits[i].el;
            if (!el.isConnected) continue;
            el.style.setProperty('--jiraiya-bob-delay', `${Math.min(140, i * 16)}ms`);
            el.classList.add('np-jiraiya-card-bob');
          }
        });
        schedule(() => {
          cancelCardWave(true);
        }, maxBobDelay + 440);
      }, COMEDIC_SETTLE_OFFSET_MS);
    });
  }, [schedule, premeasureCards, cancelCardWave]);

  // Lazily preload & GPU-decode all 9 Jiraiya Heavenly Sage Ascension world assets ahead of detonation
  // Prioritize the 3D Heaven's Gate halves & spinning 油 seal FIRST so Frame 0 fade-in has zero decode hitch!
  const worldAnimId = worldAnim?.id ?? '';
  const skyUrl = worldAnim?.assets.heavenSky ?? '';
  const haloUrl = worldAnim?.assets.sageHalo ?? '';
  const toadUrl = worldAnim?.assets.toadAscension ?? '';
  const gateLeftUrl = worldAnim?.assets.heavenGateLeft ?? '';
  const gateRightUrl = worldAnim?.assets.heavenGateRight ?? '';
  const lightRaysUrl = worldAnim?.assets.heavenLightRays ?? '';
  const plumeLeftUrl = worldAnim?.assets.cloudPlumeLeft ?? '';
  const plumeRightUrl = worldAnim?.assets.cloudPlumeRight ?? '';
  const puffSpritesUrl = worldAnim?.assets.puffSprites ?? '';
  const sparklesUrl = worldAnim?.assets.sparkles ?? '';

  useEffect(() => {
    if (!isCustomerShop || !animationsEnabled || !worldAnimId || typeof window === 'undefined') {
      return;
    }
    if (isRateLimited()) return;
    // Immediately parallel-predecode the 5 critical Heaven Door, Cathedral Light & Sky assets so Frame 0 NEVER renders blank!
    const criticalUrls = [gateLeftUrl, gateRightUrl, lightRaysUrl, haloUrl, skyUrl].filter(Boolean);
    const ambientUrls = [
      toadUrl,
      plumeLeftUrl,
      plumeRightUrl,
      puffSpritesUrl,
      sparklesUrl,
    ].filter(Boolean);
    const cancelCritical = predecodeWorldImages(criticalUrls, 0, isRateLimited);
    const spacingMs = isPreviewProxyHost() ? 140 : 50;
    const cancelAmbient = predecodeWorldImages(ambientUrls, spacingMs, isRateLimited);
    return () => {
      cancelCritical();
      cancelAmbient();
    };
  }, [
    isCustomerShop,
    animationsEnabled,
    worldAnimId,
    gateLeftUrl,
    gateRightUrl,
    lightRaysUrl,
    skyUrl,
    haloUrl,
    toadUrl,
    plumeLeftUrl,
    plumeRightUrl,
    puffSpritesUrl,
    sparklesUrl,
  ]);

  // Allow tapping the already-active 4-column button to replay the full synced ascension on demand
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

  // Sync the full-screen 3D Heaven's Gate smoothly to the Web Audio clock:
  // - Frame 0 of buildup: smoothly fade the closed ornate gate IN to 100% opaque right before impactMs
  // - Exact 690ms music drop: background + 4-col grid swap invisibly behind the closed gate, then on the
  //   very next clean frame (opaque-peak) the single unbroken 3D swing -> 1s hold -> fade-out sequence runs!
  useEffect(() => {
    if (!isCustomerShop || !animationsEnabled || !worldAnim || noMotion) {
      clearGateTimers();
      gateStageRef.current = 'idle';
      setGateStage('idle');
      lightStageRef.current = 'idle';
      setLightStage('idle');
      return;
    }
    return subscribeWorldBlastSnapshot((snap) => {
      if (snap.world === 'jiraiya' && snap.phase === 'buildup') {
        clearGateTimers();
        lightStageRef.current = 'idle';
        setLightStage('idle');

        // Measure live headerBottom, viewport, and Grid 4 origin BEFORE the door fades in (zero swap-frame layout thrash!)
        const liveOrigin = measureGridButtonOrigin(triggerSlot);
        originRef.current = liveOrigin;
        setOrigin(liveOrigin);

        const buildupMs =
          typeof snap.buildupDurationMs === 'number' && snap.buildupDurationMs > 0
            ? snap.buildupDurationMs
            : musicEnabled
            ? 690
            : 560;
        // Reach 100% opaque closed doors well ahead of impactMs so the hidden dark swap NEVER leaks through
        const targetEnterMs = Math.max(200, Math.round(buildupMs - 140));
        // Only gate entrance visibility on the two door halves themselves; warm sky/rays/halo in parallel
        const gateDoorUrls = [gateLeftUrl, gateRightUrl].filter(Boolean);
        const auxUrls = [skyUrl, lightRaysUrl, haloUrl, toadUrl].filter(Boolean);
        if (auxUrls.length > 0) {
          void waitForWorldImagesDecoded(auxUrls, 700);
        }
        const alreadyDecoded = gateDoorUrls.every((u) => isWorldImageDecoded(u));

        setGateKey((k) => k + 1);
        gateStageRef.current = 'entering';
        setGateStage('entering');

        if (alreadyDecoded) {
          setGateEnterMs(targetEnterMs);
          setGateAssetsReady(true);
        } else {
          const startedAt = performance.now();
          setGateAssetsReady(false);
          void waitForWorldImagesDecoded(gateDoorUrls, Math.min(360, Math.max(180, targetEnterMs - 40))).then(() => {
            if (gateStageRef.current !== 'entering') return;
            const elapsed = performance.now() - startedAt;
            setGateEnterMs(Math.max(180, Math.round(targetEnterMs - elapsed * 0.6)));
            setGateAssetsReady(true);
          });
        }
        return;
      }
      if (snap.world === 'jiraiya' && snap.phase === 'opaque-peak') {
        setGateAssetsReady(true);
        startGateOpenSequence(snap.id);
        return;
      }
      if (snap.phase === 'idle' && snap.world === null && gateStageRef.current === 'entering') {
        abortGateSmoothly();
      }
    });
  }, [
    isCustomerShop,
    animationsEnabled,
    worldAnim,
    noMotion,
    musicEnabled,
    triggerSlot,
    gateLeftUrl,
    gateRightUrl,
    skyUrl,
    lightRaysUrl,
    haloUrl,
    toadUrl,
    clearGateTimers,
    startGateOpenSequence,
    abortGateSmoothly,
  ]);

  // Keep #np-app-shell's np-jiraiya-door-active synced via BOTH React state (survives every re-render!)
  // and direct DOM class so the Grid 4 spinning halo stays hidden while the door is active and fades in cleanly after.
  useEffect(() => {
    const doorVisible = gateStage !== 'idle' && !noMotion;
    onDoorActiveChangeRef.current?.(doorVisible);
    if (typeof document !== 'undefined') {
      const shell = document.getElementById('np-app-shell');
      shell?.classList.toggle('np-jiraiya-door-active', doorVisible);
    }
    return () => {
      onDoorActiveChangeRef.current?.(false);
      if (typeof document !== 'undefined') {
        document.getElementById('np-app-shell')?.classList.remove('np-jiraiya-door-active');
      }
    };
  }, [gateStage, noMotion]);

  // Commit the Mount Myoboku background + React dark surface IMMEDIATELY behind the 100% opaque closed gate
  // BEFORE the 3D doors begin swinging open on the very next animation frame!
  // Zero synchronous getBoundingClientRect() reads here (originRef was already measured pre-buildup, and card
  // pre-measurement is deferred into a clean 2-phase rAF at 360ms after the 4-col grid commits & paints!).
  useEffect(() => {
    if (!isCustomerShop || !animationsEnabled || !worldAnim || noMotion) return;
    return subscribeAtomicWorldSwap(({ world }) => {
      if (world !== 'jiraiya') return;
      lastAtomicSwapAtRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
      clearTimers();
      clearShopMotionClasses();
      setProudHold(false);

      // Commit BOTH Mount Myoboku backdrop AND React shell surface synchronously behind the closed opaque door!
      setStrikeKey((k) => k + 1);
      setBgRevealed(true);
      onSurfaceChangeRef.current(true);
      setPhase('spreading');

      // Gentle card float wave once the 3D doors have parted past center (~360ms) — zero swap-frame layout thrash!
      schedule(() => {
        launchCardFloatWave();
      }, 360);

      // Smoothly transition particle canvas from burst to ambient loop (surface & backdrop are ALREADY settled!)
      schedule(() => {
        setPhase('active');
      }, SPREAD_DURATION_MS);

      // 4.25s: Glorious proud statue hold highlight
      schedule(() => {
        setProudHold(true);
      }, CHOIR_PEAK_BOB_OFFSET_MS);

      // 5.70s: Release proud hold cleanly (zero screen shake/bob!)
      schedule(() => {
        setProudHold(false);
      }, COMEDIC_SETTLE_OFFSET_MS);
    });
  }, [
    isCustomerShop,
    animationsEnabled,
    worldAnim,
    noMotion,
    clearTimers,
    schedule,
    launchCardFloatWave,
  ]);

  // Main "Fake Serious -> Divine Toot" lifecycle controller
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
      setProudHold(false);
      const initialOrigin = measureGridButtonOrigin(triggerSlot);
      originRef.current = initialOrigin;
      setOrigin(initialOrigin);

      if (noMotion) {
        applyImmediateWorldSurface('jiraiya', true);
        setBgRevealed(true);
        setPhase('active');
        onSurfaceChangeRef.current(true);
        return;
      }

      const pack = activePackRef.current;
      if (!pack) return;

      const syncWithMusic = musicEnabled && (switchedIntoTrigger || isReplay || drawerJustClosed);
      if (!keepRealmDuringReplay) {
        applyImmediateWorldSurface('jiraiya', false);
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
        world: 'jiraiya',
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
    const wasGateEntering = gateStageRef.current === 'entering';
    clearTimers();
    cancelWorldBlast('jiraiya');
    abortGateSmoothly();
    clearShopMotionClasses();
    applyImmediateWorldSurface('jiraiya', false);
    setProudHold(false);
    onSurfaceChangeRef.current(false);

    if (
      wasGateEntering ||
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
    abortGateSmoothly,
  ]);

  // Single debounced Android-safe viewport listener:
  // Ignores pure vertical address-bar height resizes during active & spreading vertical scrolling so scrolling NEVER triggers layout reads or React re-renders!
  useEffect(() => {
    if (phase === 'idle' || typeof window === 'undefined') return;
    let resizeTimer: number | null = null;
    const handleViewportChange = () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        const vwNow = window.innerWidth || 390;
        const vhNow = window.innerHeight || 844;
        // Skip Android Chrome dynamic URL-bar height shifts while browsing or revealing world
        if (
          (phaseRef.current === 'active' || phaseRef.current === 'spreading') &&
          Math.abs(vwNow - originRef.current.vw) < 2 &&
          Math.abs(vhNow - originRef.current.vh) < 160
        ) {
          return;
        }
        const next = measureGridButtonOrigin(triggerSlot);
        const prev = originRef.current;
        if (
          prev.x === next.x &&
          prev.y === next.y &&
          prev.vw === next.vw &&
          prev.vh === next.vh &&
          prev.headerBottom === next.headerBottom
        ) {
          return;
        }
        originRef.current = next;
        setOrigin(next);
      }, 140);
    };
    window.addEventListener('resize', handleViewportChange, { passive: true });
    window.addEventListener('orientationchange', handleViewportChange, { passive: true });
    return () => {
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('orientationchange', handleViewportChange);
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
    };
  }, [phase, triggerSlot]);

  useEffect(() => {
    return () => {
      clearTimers();
      clearGateTimers();
      clearShopMotionClasses();
      applyImmediateWorldSurface('jiraiya', false);
      onSurfaceChangeRef.current(false);
      onDoorActiveChangeRef.current?.(false);
    };
  }, [clearTimers, clearGateTimers]);

  if ((phase === 'idle' && gateStage === 'idle' && lightStage === 'idle') || !worldAnim) return null;

  const headerClearTop = Math.max(68, origin.headerBottom) + 18;
  const stageCenterY = Math.round(
    headerClearTop + Math.max(120, origin.vh - headerClearTop - 28) * 0.46
  );
  const centerShiftX = Math.round(origin.vw * 0.5 - origin.x);
  const centerShiftY = Math.round(stageCenterY - origin.y);
  const waveScale = Math.max(3.2, Number(((origin.maxR * 2) / 320).toFixed(3)));

  const originStyle = {
    '--jiraiya-ox': `${origin.x}px`,
    '--jiraiya-oy': `${origin.y}px`,
    '--jiraiya-max-r': `${origin.maxR}px`,
    '--jiraiya-diameter': `${origin.maxR * 2}px`,
    '--jiraiya-wave-scale': `${waveScale}`,
    '--jiraiya-shift-x': `${centerShiftX}px`,
    '--jiraiya-shift-y': `${centerShiftY}px`,
    '--jiraiya-header-bottom': `${origin.headerBottom}px`,
  } as React.CSSProperties;

  const showBuildup = phase === 'building' || phase === 'inhale';
  const showWorldLayers =
    bgRevealed && (phase === 'spreading' || phase === 'active' || phase === 'closing');
  const clipPhaseClass = phase === 'closing' ? 'np-jiraiya-clip-close' : '';

  const layerRevealClass = phase === 'closing' ? 'np-jiraiya-layer-out' : '';

  return (
    <>
      {/* ACT I: WebGL2 drives the Descending Cathedral God-Ray Pillar, upright 1024px 油 Sage Halo & rising stars at 60fps */}
      {showBuildup && (
        <div
          aria-hidden="true"
          data-testid="jiraiya-harp-gather"
          data-jiraiya-phase={phase}
          className="fixed inset-0 z-[55] pointer-events-none overflow-hidden select-none"
          style={originStyle}
        />
      )}

      {/* ACT II & III BACKDROP: Heavenly God-Rays Sky + Spinning Sage Halo + Proud Gamabunta Hover (z-[2]) */}
      {showWorldLayers && (
        <div
          key="jiraiya-world-backdrop"
          aria-hidden="true"
          data-testid="jiraiya-world-backdrop"
          data-jiraiya-phase={phase}
          className={`fixed inset-0 z-[2] pointer-events-none overflow-hidden select-none ${clipPhaseClass}`}
          style={originStyle}
        >
          <div
            data-world-backdrop="true"
            className="absolute inset-0"
          >
          {/* Luminous Mount Myoboku golden-emerald sky gradient fallback (NEVER a black screen!) */}
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(180deg, #9c7a2c 0%, #6f6226 38%, #34441f 74%, #1e2a13 100%)',
            }}
          />

          {/* Heavenly Sky with golden god-rays above and sneaky emerald mist below */}
          <img
            src={worldAnim.assets.heavenSky}
            alt=""
            loading="eager"
            decoding="sync"
            draggable={false}
            referrerPolicy="no-referrer"
            className="np-jiraiya-sky-drift absolute inset-0 w-full h-full object-cover object-[center_22%] opacity-95"
          />

          {/* Celestial sunbeam glow + gentle sage-gold framing vignette (keeps center sky radiant behind parting doors!) */}
          <div className="np-jiraiya-sunbeam-halo absolute inset-0" />
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at 50% 44%, rgba(254, 240, 138, 0.08) 0%, rgba(36, 44, 16, 0.24) 60%, rgba(16, 22, 9, 0.54) 100%)',
            }}
          />

          {/* Below-header stage: Spinning Mount Myoboku 油 Sage Halo + Proud Floating Gamabunta Toad */}
          <div
            className="absolute inset-x-0"
            style={{
              top: `${headerClearTop}px`,
              bottom: '6%',
            }}
          >
            <div
              className={`np-jiraiya-ambient-halo absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 ${
                proudHold ? 'np-jiraiya-ambient-halo--proud' : ''
              }`}
            >
              <img
                src={worldAnim.assets.sageHalo}
                alt=""
                loading="eager"
                decoding="sync"
                draggable={false}
                referrerPolicy="no-referrer"
                className="w-[min(68vw,380px)] h-[min(68vw,380px)] object-contain opacity-50"
              />
            </div>

            {/* Proud Floating Gamabunta Toad hovering calmly in place behind the parting Heaven Door (zero handoff pop!) */}
            <div
              data-testid="jiraiya-ambient-toad"
              className={`np-jiraiya-toad-ambient absolute inset-0 flex items-center justify-center px-2 ${
                proudHold ? 'np-jiraiya-toad-ambient--proud' : ''
              }`}
            >
              <img
                src={worldAnim.assets.toadAscension}
                alt=""
                loading="eager"
                decoding="sync"
                draggable={false}
                referrerPolicy="no-referrer"
                className="w-[min(96vw,780px)] max-h-full h-auto object-contain opacity-62"
              />
            </div>
          </div>

          {/* Subtle outer edge framing only so center Mount Myoboku sky & Gamabunta stay bright */}
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at 50% 50%, rgba(16, 22, 9, 0) 46%, rgba(16, 22, 9, 0.24) 100%)',
            }}
          />
          </div>
        </div>
      )}

      {/* FOREGROUND ATMOSPHERE: Golden-Lime Shimmer Border & Soft Rising Mist Bands (z-[23]) */}
      {showWorldLayers && (
        <div
          key={`jiraiya-atmo-${strikeKey}`}
          aria-hidden="true"
          className={`fixed inset-0 z-[23] pointer-events-none overflow-hidden select-none np-world-contain ${layerRevealClass}`}
          style={originStyle}
        >
          <div className="np-jiraiya-edge-shimmer absolute inset-0" />
          <div className="np-jiraiya-mist-band np-jiraiya-mist-band--bottom" />
          <div className="np-jiraiya-mist-band np-jiraiya-mist-band--top" />
        </div>
      )}

      {/* BILLOWING GOLDEN-GREEN MOUNT MYOBOKU CLOUD PLUMES (LEFT & RIGHT EDGES) (z-[25], pointer-events-none) */}
      {showWorldLayers && (
        <div
          ref={plumesLayerRef}
          key={`jiraiya-plumes-${strikeKey}`}
          aria-hidden="true"
          data-testid="jiraiya-plumes-layer"
          className={`fixed inset-0 z-[25] pointer-events-none overflow-hidden select-none np-world-contain transition-opacity duration-300 opacity-100 ${layerRevealClass}`}
          style={originStyle}
        >
          {/* Sneaky golden-lime ground fog glow */}
          <div className="np-jiraiya-bottom-fog absolute inset-x-0 bottom-0 h-32 sm:h-40" />

          {/* LEFT Swirling Golden-Green Cloud Plume (dual counter-phase breathing layers) */}
          <div className="np-jiraiya-plume-wrap np-jiraiya-plume-wrap--left">
            <img
              src={worldAnim.assets.cloudPlumeLeft}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="np-jiraiya-plume-back-left absolute inset-0 w-full h-full object-contain object-left opacity-40"
            />
            <img
              src={worldAnim.assets.cloudPlumeLeft}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="np-jiraiya-plume-front-left relative w-full h-full object-contain object-left opacity-84"
            />
          </div>

          {/* RIGHT Mirrored Golden-Green Cloud Plume */}
          <div className="np-jiraiya-plume-wrap np-jiraiya-plume-wrap--right">
            <img
              src={worldAnim.assets.cloudPlumeRight}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="np-jiraiya-plume-back-right absolute inset-0 w-full h-full object-contain object-right opacity-40"
            />
            <img
              src={worldAnim.assets.cloudPlumeRight}
              alt=""
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
              className="np-jiraiya-plume-front-right relative w-full h-full object-contain object-right opacity-84"
            />
          </div>
        </div>
      )}

      {/* REAL-TIME 60FPS CANVAS ENGINE: Angel-Winged Puff Clouds + Stars/Feathers/Mini-Puffs/Notes */}
      <JiraiyaParticleCanvas
        phase={phase}
        originX={origin.x}
        originY={origin.y}
        maxRadius={origin.maxR}
        strikeKey={strikeKey}
        puffSpritesUrl={worldAnim.assets.puffSprites}
        sparklesUrl={worldAnim.assets.sparkles}
        disabled={noMotion}
        paused={canvasPaused}
      />

      {/* HEAVEN'S GATE SOFT GOLDEN GLOW + CATHEDRAL GOD-RAYS + FLOATING FEATHERS (z-[28], BELOW sticky header z-40 & BEHIND 3D doors z-[61]!):
          Mounted as non-isolated root siblings positioned cleanly from the bottom of the sticky header downward so
          the dark Mount Myoboku header is NEVER bleached or washed out while warm golden light pours through the parting doors! */}
      {lightStage !== 'idle' && !noMotion && (
        <>
          {/* Layer A: Soft warm golden atmospheric glow veil (screen-blended, strictly below header!) */}
          <div
            key={`jiraiya-heaven-glow-veil-${gateKey}`}
            aria-hidden="true"
            data-testid="jiraiya-heaven-glow-veil"
            data-light-stage={lightStage}
            style={{ top: `${origin.headerBottom}px` }}
            className={`np-jiraiya-heaven-glow-veil np-jiraiya-heaven-glow-veil--${lightStage} fixed inset-x-0 bottom-0 z-[28] pointer-events-none select-none`}
          />

          {/* Layer A2: Warm golden portal radiance core blooming directly behind the widening door seam */}
          <div
            key={`jiraiya-heaven-portal-core-${gateKey}`}
            aria-hidden="true"
            data-testid="jiraiya-heaven-portal-core"
            data-light-stage={lightStage}
            style={{ top: `${origin.headerBottom}px` }}
            className={`np-jiraiya-heaven-portal-core np-jiraiya-heaven-portal-core--${lightStage} fixed inset-x-0 bottom-0 z-[28] pointer-events-none overflow-hidden select-none`}
          />

          {/* Layer B: User's Cathedral God-Rays, Prismatic Rainbow Halo & Glowing Feathers (screen-blended cleanly below header!) */}
          <div
            key={`jiraiya-heaven-light-rays-${gateKey}`}
            aria-hidden="true"
            data-testid="jiraiya-heaven-light-rays"
            data-light-stage={lightStage}
            style={{ top: `${origin.headerBottom}px` }}
            className={`np-jiraiya-heaven-light-rays np-jiraiya-heaven-light-rays--${lightStage} fixed inset-x-0 bottom-0 z-[28] pointer-events-none overflow-hidden select-none`}
          >
            <img
              src={worldAnim.assets.heavenLightRays}
              alt=""
              loading="eager"
              decoding="sync"
              draggable={false}
              referrerPolicy="no-referrer"
              className="np-jiraiya-heaven-light-rays-img w-full h-full object-cover object-top"
            />
          </div>

          {/* Layer B2: Volumetric drifting golden sunbeam fan radiating downward from behind the parting doors */}
          <div
            key={`jiraiya-heaven-sunbeams-${gateKey}`}
            aria-hidden="true"
            data-testid="jiraiya-heaven-sunbeams"
            data-light-stage={lightStage}
            style={{ top: `${origin.headerBottom}px` }}
            className={`np-jiraiya-heaven-sunbeams np-jiraiya-heaven-sunbeams--${lightStage} fixed inset-x-0 bottom-0 z-[28] pointer-events-none overflow-hidden select-none`}
          />

          {/* Layer C: Delicate drifting golden-ivory heavenly feather wisps floating down through the sunbeams */}
          <div
            key={`jiraiya-heaven-feathers-${gateKey}`}
            aria-hidden="true"
            data-testid="jiraiya-heaven-feathers"
            data-light-stage={lightStage}
            style={{ top: `${origin.headerBottom}px` }}
            className={`np-jiraiya-heaven-feathers np-jiraiya-heaven-feathers--${lightStage} fixed inset-x-0 bottom-0 z-[28] pointer-events-none overflow-hidden select-none`}
          >
            {HEAVEN_FEATHER_WISPS.map((f) => (
              <span
                key={f.id}
                className="np-jiraiya-heaven-feather"
                style={
                  {
                    left: f.left,
                    top: f.top,
                    '--hf-delay': f.delay,
                    '--hf-dur': f.dur,
                    '--hf-scale': f.scale,
                    '--hf-drift-x': f.driftX,
                    '--hf-rot': f.rot,
                  } as React.CSSProperties
                }
              />
            ))}
          </div>
        </>
      )}

      {/* FULL-SCREEN 3D MOUNT MYOBOKU HEAVEN'S GATE (z-[61]):
          Silky golden-emerald aura fade-in to 100% opaque closed doors -> hidden background & 4-col swap ->
          ONE unbroken 2880ms GPU sequence: 1000ms 3D swing open -> 880ms open hold -> 1000ms smooth fade-out (NO re-close!) */}
      {gateStage !== 'idle' && !noMotion && (
        <div
          key={`jiraiya-heaven-gate-${gateKey}`}
          aria-hidden="true"
          data-testid="jiraiya-heaven-gate"
          data-gate-stage={gateStage}
          style={
            {
              ...originStyle,
              '--gate-enter-ms': `${gateEnterMs}ms`,
            } as React.CSSProperties
          }
          className={`np-jiraiya-gate-stage ${
            gateStage === 'entering' && !gateAssetsReady
              ? 'np-jiraiya-gate-stage--preparing'
              : `np-jiraiya-gate-stage--${gateStage}`
          } fixed inset-0 z-[61] pointer-events-none overflow-hidden select-none`}
        >
          {/* Radiant golden cathedral light pouring through the parting doors (strictly below sticky header!) */}
          <div className="np-jiraiya-gate-light-spill" />

          {/* Matching spinning-circle golden-emerald edge aura framing the entrance & fade-out */}
          <div className="np-jiraiya-gate-aura-rim" />

          {/* Left 3D Temple Gate Leaf (hinged left center, swings outward cleanly with flush top/bottom edges) */}
          <div className="np-jiraiya-gate-door np-jiraiya-gate-door--left">
            <img
              src={worldAnim.assets.heavenGateLeft}
              alt=""
              loading="eager"
              decoding="sync"
              draggable={false}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-right"
            />
            <div className="np-jiraiya-gate-door-shade np-jiraiya-gate-door-shade--left" />
            <div className="np-jiraiya-gate-door-bevel np-jiraiya-gate-door-bevel--left" />
          </div>

          {/* Right 3D Temple Gate Leaf (hinged right center, swings outward cleanly with flush top/bottom edges) */}
          <div className="np-jiraiya-gate-door np-jiraiya-gate-door--right">
            <img
              src={worldAnim.assets.heavenGateRight}
              alt=""
              loading="eager"
              decoding="sync"
              draggable={false}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-left"
            />
            <div className="np-jiraiya-gate-door-shade np-jiraiya-gate-door-shade--right" />
            <div className="np-jiraiya-gate-door-bevel np-jiraiya-gate-door-bevel--right" />
          </div>

          {/* Igniting vertical golden-emerald seam crack between the two doors */}
          <div className="np-jiraiya-gate-seam" />

          {/* Central Spinning Mount Myoboku 油 Sage Halo Seal Lock + Matching Golden-Emerald Aura Ring */}
          <div className="np-jiraiya-gate-seal-wrap">
            <div className="np-jiraiya-gate-seal-aura" />
            <div className="np-jiraiya-gate-seal-glow" />
            <img
              src={worldAnim.assets.sageHalo}
              alt=""
              loading="eager"
              decoding="sync"
              draggable={false}
              referrerPolicy="no-referrer"
              className="np-jiraiya-gate-seal-img"
            />
          </div>
        </div>
      )}

      {/* Subtle volumetric light bloom kissing the parting 3D door edges below the header (z-[62], screen-blended!) */}
      {lightStage === 'glowing' && !noMotion && (
        <div
          key={`jiraiya-heaven-door-bloom-${gateKey}`}
          aria-hidden="true"
          data-testid="jiraiya-heaven-door-bloom"
          style={{ top: `${origin.headerBottom}px` }}
          className="np-jiraiya-heaven-door-bloom fixed inset-x-0 bottom-0 z-[62] pointer-events-none select-none"
        />
      )}
    </>
  );
};
