import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../styles/worlds/saitama.css';
import { getCustomGridPackById } from '../data/customGridPacks';
import {
  applyActiveGridAudioGainCurve,
  getActiveGridAudioStart,
  getGridAudioPlaybackElapsedMs,
  playGridStageAudio,
  preloadGridPackAudio,
  preloadSaitamaCrackSfx,
  stopGridAudio,
  subscribeGridAudioStart,
  triggerSaitamaCrackAudio,
  wasGridAudioRecentlyRequested,
  type AudioGainCurvePoint,
} from '../utils/customGridAudio';
import {
  applyImmediateWorldSurface,
  cancelWorldHaptic,
  clearWholeShowSeismic,
  predecodeWorldImages,
  waitForWorldImagesDecoded,
} from '../utils/worldMotionPrefs';
import {
  cancelWorldBlast,
  getCurrentWorldBlastSnapshot,
  isWorldBlastRunning,
  SAITAMA_BLAST_TOTAL_DURATION_SEC,
  subscribeAtomicWorldSwap,
  subscribeWorldBlastSnapshot,
  triggerWorldBlast,
} from '../utils/worldBlastOrchestrator';
import {
  SaitamaParticleCanvas,
  type SaitamaParticleMode,
} from './SaitamaParticleCanvas';

interface SaitamaWorldOverlayProps {
  isCustomerShop: boolean;
  columns: number;
  customGridPackId: string | undefined;
  accountAnimationsEnabled: boolean;
  accountMusicEnabled: boolean;
  animationsDisabled?: boolean;
  isDrawerOpen?: boolean;
  onRealmSurfaceChange?: (active: boolean) => void;
}

type SaitamaPhase = 'idle' | 'quake' | 'dust-blast' | 'settled';
type QuakeStage = 'approach' | 'impact' | 'tension';

const LIVE_QUAKE_CLASS = 'np-saitama-live-quake';
const LIVE_QUAKE_TENSION_CLASS = 'np-saitama-live-quake--tension';
const LIVE_QUAKE_HEADER_CLASS = 'np-saitama-header-quake';
const LIVE_QUAKE_HEADER_TENSION_CLASS = 'np-saitama-header-quake--tension';

/**
 * Sample-measured acoustic milestones for `/assets/category-audio/saitama/4.mp3` (3330ms):
 *  - 0..50ms   : Pre-strike air silence (-84dB) -> fist accelerates toward viewport
 *  - 50..100ms : Wind-up whoosh (-31dB -> -15dB) -> fist closes in
 *  - 100ms     : Exact Serious Punch impact peak (-8.3dB) -> storefront slams & primary cracks erupt
 *  - 280ms     : Secondary shockwave crunch (-16.1dB) -> corner hairline fissures split outward
 *  - 480..710ms: Dramatic tectonic inhale dip (-24dB..-34.4dB) -> high-frequency pre-detonation tremor
 *  - 710ms     : Exact +14dB dark futuristic bass drop -> manga B&W impact flash & rolling dust storm
 *  - 950ms     : Peak bass crest (-6.8dB) -> 100% opaque dust wall hides atomic Grid 4 swap
 *  - 1380..2660ms: Dust storm parts smoothly revealing the live Grid 4 shop
 *  - 2660..3330ms: Sub-bass aftershock tail fades seamlessly into ambient dust
 */
export const SAITAMA_PUNCH_TIMING = {
  /** Exact ms when Saitama's fist collides with the screen and the punch transient peaks */
  punchImpactMs: 100,
  /** Secondary tectonic shockwave crunch inside the cracking rumble */
  secondaryFractureMs: 280,
  /** Start of the pre-drop vacuum breath / high-frequency pressure tremor */
  preDropTensionMs: 480,
  /** Exact dark futuristic sub-bass drop onset (matches customGridPacks musicSyncDelayMs) */
  bassDropMs: 710,
} as const;

/**
 * Precision Web Audio gain envelope curve sculpted specifically for Saitama's Grid 4 punch + bass drop:
 * - Lifts the punch impact transient (100ms) through the soft limiter (+3.5dB) so the fist slam
 *   hits with genuine One Punch Man weight rather than sitting ~5dB below the bass drop.
 * - Sustains tectonic cracking rumble across 160..480ms while the live shop shakes.
 * - Gently carves a dramatic pre-drop tension dip (480..690ms) right before snapping cleanly
 *   into the 710ms dark futuristic bass drop & rolling dust wall.
 * - Tapers smoothly across 1420..3310ms in exact lockstep with the parting sandstone dust clouds.
 */
export const SAITAMA_PUNCH_AUDIO_CURVE: readonly AudioGainCurvePoint[] = [
  { atMs: 0, gain: 0.78, ramp: 'set' },
  { atMs: 50, gain: 0.94, ramp: 'linear' },
  { atMs: 100, gain: 1.34, ramp: 'exponential' },
  { atMs: 160, gain: 1.16, ramp: 'linear' },
  { atMs: 290, gain: 0.96, ramp: 'linear' },
  { atMs: 480, gain: 0.86, ramp: 'linear' },
  { atMs: 690, gain: 0.56, ramp: 'exponential' },
  { atMs: 712, gain: 1.08, ramp: 'linear' },
  { atMs: 950, gain: 1.0, ramp: 'linear' },
  { atMs: 1420, gain: 0.9, ramp: 'linear' },
  { atMs: 2640, gain: 0.62, ramp: 'linear' },
  { atMs: 3310, gain: 0.001, ramp: 'exponential' },
];

function setLiveFrontendQuake(mode: 'off' | 'impact' | 'tension'): void {
  if (typeof document === 'undefined') return;
  const target = document.querySelector<HTMLElement>('[data-tsukuyomi-shake-target="true"]');
  const header = document.querySelector<HTMLElement>('#np-app-shell > header');

  if (mode === 'off') {
    target?.classList.remove(LIVE_QUAKE_CLASS, LIVE_QUAKE_TENSION_CLASS);
    header?.classList.remove(LIVE_QUAKE_HEADER_CLASS, LIVE_QUAKE_HEADER_TENSION_CLASS);
    return;
  }

  if (mode === 'impact') {
    if (target) {
      target.classList.remove(LIVE_QUAKE_CLASS, LIVE_QUAKE_TENSION_CLASS);
      void target.offsetWidth;
      target.classList.add(LIVE_QUAKE_CLASS);
    }
    if (header) {
      header.classList.remove(LIVE_QUAKE_HEADER_CLASS, LIVE_QUAKE_HEADER_TENSION_CLASS);
      void header.offsetWidth;
      header.classList.add(LIVE_QUAKE_HEADER_CLASS);
    }
    return;
  }

  // 'tension': high-frequency tectonic pressure tremor right before the 710ms bass drop
  if (target) {
    target.classList.remove(LIVE_QUAKE_CLASS);
    target.classList.add(LIVE_QUAKE_TENSION_CLASS);
  }
  if (header) {
    header.classList.remove(LIVE_QUAKE_HEADER_CLASS);
    header.classList.add(LIVE_QUAKE_HEADER_TENSION_CLASS);
  }
}

/**
 * Resolves the visible viewport center (%) of the live product grid so the punch,
 * earthquake cracks, and expanding shockwave ripple rings radiate straight from the grid center.
 */
function resolveLiveGridCenter(): { cx: string; cy: string; xRatio: number; yRatio: number } {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { cx: '50%', cy: '50%', xRatio: 0.5, yRatio: 0.5 };
  }
  const vw = Math.max(1, window.innerWidth || 390);
  const vh = Math.max(1, window.innerHeight || 844);
  const header = document.querySelector<HTMLElement>('#np-app-shell > header');
  const headerBottom = header ? Math.max(0, Math.min(vh * 0.35, header.getBoundingClientRect().bottom)) : 64;
  const grid =
    document.querySelector<HTMLElement>('[data-testid="customer-product-grid"]') ??
    document.querySelector<HTMLElement>('[data-tsukuyomi-shake-target="true"]');
  if (!grid) {
    const yRatio = Math.max(0.32, Math.min(0.64, ((headerBottom + vh) * 0.5) / vh));
    return { cx: '50%', cy: `${(yRatio * 100).toFixed(1)}%`, xRatio: 0.5, yRatio };
  }
  const rect = grid.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return { cx: '50%', cy: '50%', xRatio: 0.5, yRatio: 0.5 };
  }
  const visibleLeft = Math.max(0, rect.left);
  const visibleRight = Math.min(vw, rect.right);
  const visibleTop = Math.max(headerBottom, rect.top);
  const visibleBottom = Math.min(vh, rect.bottom);

  const rawX = visibleRight > visibleLeft ? (visibleLeft + visibleRight) * 0.5 : vw * 0.5;
  const rawY = visibleBottom > visibleTop ? (visibleTop + visibleBottom) * 0.5 : (headerBottom + vh) * 0.5;
  const xRatio = Math.max(0.25, Math.min(0.75, rawX / vw));
  const yRatio = Math.max(0.32, Math.min(0.64, rawY / vh));
  return { cx: `${(xRatio * 100).toFixed(1)}%`, cy: `${(yRatio * 100).toFixed(1)}%`, xRatio, yRatio };
}

/**
 * Saitama Grid 4 "Live Earthquake Shatter" World Transition:
 * 1. Works 100% live on top of ANY current or future frontend (Grid 1, 2, or 3) with zero screenshots.
 * 2. Phase 'quake' (0..710ms, audio-clock synced):
 *    - 0..100ms   : Serious Punch fist hurtles toward the live shop while punch audio ramps up.
 *    - 100..480ms : Fist collides on exact -8.3dB punch peak (+3.5dB sculpted boost) -> live shop
 *                   violently quakes, spiderweb fissures rip open, concrete shards burst outward.
 *    - 480..710ms : Audio carves a tense pre-drop breath while shop locks into rapid tectonic tremor.
 * 3. Phase 'dust-blast' (710ms..2660ms, exact dark bass drop):
 *    - Manga B&W impact frame -> 3-layer sandstone dust storm hits 100% coverage at 950ms (peak bass) ->
 *      atomic Grid 4 swap commits invisibly -> swirling dust clouds part as audio tapers cleanly out.
 */
export const SaitamaWorldOverlay: React.FC<SaitamaWorldOverlayProps> = ({
  isCustomerShop,
  columns,
  customGridPackId,
  accountAnimationsEnabled,
  accountMusicEnabled,
  animationsDisabled = false,
  isDrawerOpen = false,
  onRealmSurfaceChange,
}) => {
  const activePack = useMemo(
    () => getCustomGridPackById(customGridPackId),
    [customGridPackId]
  );
  const saitamaAnim =
    activePack?.worldAnimation?.id === 'saitama-quake' ? activePack.worldAnimation : null;
  const triggerSlot = saitamaAnim?.triggerSlot ?? 4;

  const isEligible = Boolean(
    isCustomerShop &&
      saitamaAnim &&
      accountAnimationsEnabled &&
      !animationsDisabled
  );
  const isAtTriggerSlot = isEligible && columns === triggerSlot;

  const [phase, setPhase] = useState<SaitamaPhase>('idle');
  const [quakeStage, setQuakeStage] = useState<QuakeStage>('approach');
  const [fractureLanded, setFractureLanded] = useState<boolean>(false);
  const [burstKey, setBurstKey] = useState<number>(0);
  const [fractureKey, setFractureKey] = useState<number>(0);
  const [gridCenter, setGridCenter] = useState<{ cx: string; cy: string; xRatio: number; yRatio: number }>({
    cx: '50%',
    cy: '50%',
    xRatio: 0.5,
    yRatio: 0.5,
  });

  const phaseRef = useRef<SaitamaPhase>('idle');
  phaseRef.current = phase;
  const quakeStageRef = useRef<QuakeStage>('approach');
  quakeStageRef.current = quakeStage;
  const isDrawerOpenRef = useRef<boolean>(isDrawerOpen);
  isDrawerOpenRef.current = isDrawerOpen;
  const activePackRef = useRef(activePack);
  activePackRef.current = activePack;
  const musicEnabledRef = useRef<boolean>(accountMusicEnabled);
  musicEnabledRef.current = accountMusicEnabled;
  const surfaceActiveRef = useRef<boolean>(false);
  const prevAtTriggerRef = useRef<boolean>(false);
  const timersRef = useRef<number[]>([]);
  const quakeSyncRafRef = useRef<number | null>(null);
  const audioCurveUnsubRef = useRef<(() => void) | null>(null);

  const stopQuakeSyncLoop = useCallback(() => {
    if (quakeSyncRafRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(quakeSyncRafRef.current);
      quakeSyncRafRef.current = null;
    }
    if (audioCurveUnsubRef.current) {
      audioCurveUnsubRef.current();
      audioCurveUnsubRef.current = null;
    }
  }, []);

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  const schedule = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  }, []);

  const notifySurface = useCallback(
    (next: boolean) => {
      if (surfaceActiveRef.current === next) return;
      surfaceActiveRef.current = next;
      onRealmSurfaceChange?.(next);
    },
    [onRealmSurfaceChange]
  );

  // Arms the sculpted Saitama punch/bass volume curve for the active Grid 4 audio playback
  const armSaitamaAudioCurve = useCallback(() => {
    if (!musicEnabledRef.current) return;
    if (audioCurveUnsubRef.current) {
      audioCurveUnsubRef.current();
      audioCurveUnsubRef.current = null;
    }
    const existing = getActiveGridAudioStart();
    if (existing && existing.packId === 'saitama' && existing.slot === 4) {
      applyActiveGridAudioGainCurve(SAITAMA_PUNCH_AUDIO_CURVE, 'saitama', 4);
      return;
    }
    // Audio is still decoding or resuming AudioContext — lock curve the instant it fires
    audioCurveUnsubRef.current = subscribeGridAudioStart((ev) => {
      if (ev.packId === 'saitama' && ev.slot === 4) {
        applyActiveGridAudioGainCurve(SAITAMA_PUNCH_AUDIO_CURVE, 'saitama', 4);
        if (audioCurveUnsubRef.current) {
          audioCurveUnsubRef.current();
          audioCurveUnsubRef.current = null;
        }
      }
    });
  }, []);

  // Starts an audio-clock-locked rAF loop during the 'quake' phase so fist collision (100ms)
  // and pre-drop tension tremor (480ms) land within ±1 frame of the real punch waveform.
  const startAudioLockedQuakeSync = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (quakeSyncRafRef.current !== null) {
      window.cancelAnimationFrame(quakeSyncRafRef.current);
      quakeSyncRafRef.current = null;
    }
    const fallbackStartMs = performance.now();
    let impactTriggered = false;
    let fractureTriggered = false;
    let tensionTriggered = false;

    const step = (nowMs: number) => {
      if (phaseRef.current !== 'quake') {
        quakeSyncRafRef.current = null;
        return;
      }

      let elapsedMs: number;
      if (musicEnabledRef.current) {
        const audioStart = getActiveGridAudioStart();
        const audioElapsed =
          audioStart && audioStart.packId === 'saitama' && audioStart.slot === 4
            ? getGridAudioPlaybackElapsedMs(audioStart.token)
            : null;
        elapsedMs = audioElapsed !== null ? audioElapsed : nowMs - fallbackStartMs;
      } else {
        elapsedMs = nowMs - fallbackStartMs;
      }

      if (!impactTriggered && elapsedMs >= SAITAMA_PUNCH_TIMING.punchImpactMs) {
        impactTriggered = true;
        setQuakeStage('impact');
        setLiveFrontendQuake('impact');
        // Fire the crisp earth-splitting & concrete-shatter sound strictly as spiderweb cracks ignite
        if (musicEnabledRef.current) {
          triggerSaitamaCrackAudio(0.96);
        }
        // Crisp single-hit punch impact haptic right on the 100ms fist slam (independent of bass drop haptic)
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate([42, 18, 24]);
          } catch {
            /* ignore */
          }
        }
      }

      if (!fractureTriggered && elapsedMs >= SAITAMA_PUNCH_TIMING.secondaryFractureMs) {
        fractureTriggered = true;
        setFractureLanded(true);
        setFractureKey((k) => k + 1);
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate([20]);
          } catch {
            /* ignore */
          }
        }
      }

      if (!tensionTriggered && elapsedMs >= SAITAMA_PUNCH_TIMING.preDropTensionMs) {
        tensionTriggered = true;
        setQuakeStage('tension');
        setLiveFrontendQuake('tension');
      }

      if (!tensionTriggered) {
        quakeSyncRafRef.current = window.requestAnimationFrame(step);
      } else {
        quakeSyncRafRef.current = null;
      }
    };

    quakeSyncRafRef.current = window.requestAnimationFrame(step);
  }, []);

  // Preload & GPU-decode all 4 Saitama WebP world assets cleanly (auto-deferred on mobile!)
  useEffect(() => {
    if (!isEligible || !saitamaAnim) return;
    const urls = [
      saitamaAnim.assets.fist,
      saitamaAnim.assets.cracks,
      saitamaAnim.assets.dustCloud,
      saitamaAnim.assets.debrisSprites,
    ];
    return predecodeWorldImages(urls, 160, () => isDrawerOpenRef.current);
  }, [isEligible, saitamaAnim]);

  // Preload Saitama punch + crack shatter + bass-drop audio when Music is ON
  useEffect(() => {
    if (!isEligible || !accountMusicEnabled || !activePack) return;
    preloadGridPackAudio(activePack);
    preloadSaitamaCrackSfx();
  }, [isEligible, accountMusicEnabled, activePack]);

  // Helper to cleanly exit Saitama world & release all quake classes
  const resetToIdle = useCallback(
    (abortBlast = true) => {
      clearTimers();
      stopQuakeSyncLoop();
      setLiveFrontendQuake('off');
      clearWholeShowSeismic();
      cancelWorldHaptic();
      if (abortBlast) cancelWorldBlast('saitama');
      applyImmediateWorldSurface('saitama', false);
      setQuakeStage('approach');
      setFractureLanded(false);
      setPhase('idle');
      notifySurface(false);
    },
    [clearTimers, stopQuakeSyncLoop, notifySurface]
  );

  // Subscribe to WorldBlastOrchestrator snapshots (handles StoreHeader tap, ProductCatalog pinch, & replays!)
  useEffect(() => {
    if (!isEligible || !saitamaAnim) return;

    const handleSnap = (snap: ReturnType<typeof getCurrentWorldBlastSnapshot>) => {
      if (snap.world !== 'saitama') return;

      if (snap.phase === 'buildup') {
        clearTimers();
        stopQuakeSyncLoop();
        setLiveFrontendQuake('off');
        setQuakeStage('approach');
        setFractureLanded(false);
        setGridCenter(resolveLiveGridCenter());
        // Ensure assets are decoded urgently right as Grid 4 is tapped
        void waitForWorldImagesDecoded([
          saitamaAnim.assets.fist,
          saitamaAnim.assets.cracks,
          saitamaAnim.assets.dustCloud,
          saitamaAnim.assets.debrisSprites,
        ], 180);
        // Sculpt punch impact boost, pre-drop breath, and bass-drop taper onto the live audio track
        armSaitamaAudioCurve();
        setPhase('quake');
        phaseRef.current = 'quake';
        setBurstKey((k) => k + 1);
        startAudioLockedQuakeSync();
      } else if (snap.phase === 'opaque-peak') {
        clearTimers();
        stopQuakeSyncLoop();
        setLiveFrontendQuake('off');
        setPhase('dust-blast');
        phaseRef.current = 'dust-blast';
        setBurstKey((k) => k + 1);
        // Safety fallback to settle cleanly if component ever misses settled snapshot
        schedule(() => {
          if (phaseRef.current === 'dust-blast') {
            setPhase('settled');
          }
        }, Math.ceil(SAITAMA_BLAST_TOTAL_DURATION_SEC * 1000) + 260);
      } else if (snap.phase === 'settled') {
        clearTimers();
        stopQuakeSyncLoop();
        setLiveFrontendQuake('off');
        applyImmediateWorldSurface('saitama', true);
        setPhase('settled');
        notifySurface(true);
      }
    };

    const unsubSnap = subscribeWorldBlastSnapshot(handleSnap);
    const unsubSwap = subscribeAtomicWorldSwap(({ world }) => {
      if (world !== 'saitama') return;
      applyImmediateWorldSurface('saitama', true);
      notifySurface(true);
    });

    // Catch an already-running buildup if mounted mid-tap
    const current = getCurrentWorldBlastSnapshot();
    if (current.world === 'saitama' && current.phase !== 'idle') {
      handleSnap(current);
    }

    return () => {
      unsubSnap();
      unsubSwap();
    };
  }, [
    isEligible,
    saitamaAnim,
    clearTimers,
    stopQuakeSyncLoop,
    armSaitamaAudioCurve,
    startAudioLockedQuakeSync,
    schedule,
    notifySurface,
  ]);

  // Handle entering Grid 4 when NOT already triggered by StoreHeader (e.g. toggling Animations ON while already on Grid 4)
  useEffect(() => {
    const wasAtTrigger = prevAtTriggerRef.current;
    prevAtTriggerRef.current = isAtTriggerSlot;

    if (!isEligible || !saitamaAnim || !activePack) {
      if (phaseRef.current !== 'idle' || surfaceActiveRef.current) {
        resetToIdle(true);
      }
      return;
    }

    if (!isAtTriggerSlot) {
      // Customer switched away from Grid 4 (to Grid 1, 2, or 3) — unless a Saitama blast is actively running toward Grid 4
      const snap = getCurrentWorldBlastSnapshot();
      const saitamaBlastInFlight = snap.world === 'saitama' && isWorldBlastRunning();
      if (!saitamaBlastInFlight && (phaseRef.current !== 'idle' || surfaceActiveRef.current)) {
        resetToIdle(true);
      }
      return;
    }

    // Now at trigger slot (Grid 4)
    if (!wasAtTrigger && phaseRef.current === 'idle') {
      const snap = getCurrentWorldBlastSnapshot();
      if (snap.world === 'saitama' && isWorldBlastRunning()) {
        return; // StoreHeader already started the blast!
      }
      // Start fresh Saitama Live Earthquake Shatter (e.g. when customer toggles Animations ON while on Grid 4)
      const btn = document.querySelector<HTMLElement>('[data-grid-col-btn="4"]');
      const rect = btn?.getBoundingClientRect();
      const ox = rect ? rect.left + rect.width * 0.5 : (window.innerWidth || 390) * 0.5;
      const oy = rect ? rect.top + rect.height * 0.5 : 88;
      let audioToken = 0;
      if (musicEnabledRef.current && !wasGridAudioRecentlyRequested(activePack.id, 4)) {
        audioToken = playGridStageAudio(activePack, 4, { enabled: true });
      }
      triggerWorldBlast({
        world: 'saitama',
        pack: activePack,
        originX: ox,
        originY: oy,
        musicEnabled: musicEnabledRef.current,
        audioToken,
      });
    }
  }, [isEligible, isAtTriggerSlot, saitamaAnim, activePack, resetToIdle]);

  // Replay listener if customer taps Grid 4 again while already settled on Grid 4
  useEffect(() => {
    if (!isEligible || !saitamaAnim || !activePack) return;
    const onReplay = (ev: Event) => {
      const detail = (ev as CustomEvent<{ packId?: string; originX?: number; originY?: number }>).detail;
      if (detail?.packId && detail.packId !== activePack.id) return;
      if (isWorldBlastRunning()) return;
      const ox = detail?.originX ?? (window.innerWidth || 390) * 0.5;
      const oy = detail?.originY ?? 88;
      let audioToken = 0;
      if (musicEnabledRef.current) {
        stopGridAudio();
        audioToken = playGridStageAudio(activePack, 4, { enabled: true });
      }
      triggerWorldBlast({
        world: 'saitama',
        pack: activePack,
        originX: ox,
        originY: oy,
        musicEnabled: musicEnabledRef.current,
        audioToken,
        isReplay: true,
      });
    };
    window.addEventListener('np-replay-world-blast', onReplay);
    return () => window.removeEventListener('np-replay-world-blast', onReplay);
  }, [isEligible, saitamaAnim, activePack]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      clearTimers();
      stopQuakeSyncLoop();
      setLiveFrontendQuake('off');
      applyImmediateWorldSurface('saitama', false);
    };
  }, [clearTimers, stopQuakeSyncLoop]);

  if (!isEligible || !saitamaAnim || phase === 'idle') return null;

  const impactLanded = quakeStage === 'impact' || quakeStage === 'tension';

  // Full 5-stage Canvas2D choreography synced to exact audio waveform milestones
  const particleMode: SaitamaParticleMode =
    phase === 'quake'
      ? quakeStage === 'tension'
        ? 'tension'
        : quakeStage === 'impact'
        ? 'quake'
        : 'approach'
      : phase === 'dust-blast'
      ? 'blast'
      : 'ambient';

  const epicenterVars = {
    '--saitama-cx': gridCenter.cx,
    '--saitama-cy': gridCenter.cy,
  } as React.CSSProperties;

  return (
    <>
      {/* 1. LIVE EARTHQUAKE CRACKING, VACUUM INHALE, SHOCKWAVE RINGS & SERIOUS PUNCH FIST STAGE */}
      {phase === 'quake' && (
        <div
          key={`saitama-quake-${burstKey}`}
          aria-hidden="true"
          data-testid="saitama-earthquake-stage"
          data-quake-stage={quakeStage}
          style={epicenterVars}
          className="fixed inset-0 z-[65] pointer-events-none select-none overflow-hidden"
        >
          {/* Subtle atmospheric tectonic shadow vignette around edges so cracks pop on both Light & Dark themes */}
          <div className="absolute inset-0 np-saitama-quake-vignette" />

          {/* 0..100ms Wind-up air-compression cone converging straight into the live grid center */}
          {quakeStage === 'approach' && <div className="np-saitama-approach-cone" />}

          {/* Spiderweb fissures, hit-stop flash, crater halo & expanding shockwave rings ignite strictly at exact 100ms collision */}
          {impactLanded && (
            <>
              {/* Razor-brief 1-2 frame One Punch Man fist hit-stop flash */}
              <div className="np-saitama-punch-hitflash" />

              {/* Scorched pressure crater ring stamped directly behind the colliding knuckles */}
              <div className="np-saitama-crater-ring" />

              {/* Primary full-viewport spiderweb earthquake cracks over the real live storefront */}
              <img
                src={saitamaAnim.assets.cracks}
                alt=""
                draggable={false}
                decoding="sync"
                className="np-saitama-cracks-primary"
              />

              {/* Secondary counter-rotated hairline fissure web timed to the 280ms secondary audio crunch */}
              <img
                src={saitamaAnim.assets.cracks}
                alt=""
                draggable={false}
                decoding="sync"
                className="np-saitama-cracks-secondary"
              />

              {/* Molten fissure heat surge pulsing right on the 280ms secondary fracture crunch */}
              {fractureLanded && <div className="np-saitama-fracture-flash" />}

              {/* Molten crimson-gold pressure flash bleeding through grid center epicenter */}
              <div className="np-saitama-epicenter-glow" />

              {/* Concentric expanding shockwave ripple rings radiating outward from the live grid center */}
              <div data-testid="saitama-shockwave-ripples" className="absolute inset-0">
                <div className="np-saitama-shockwave-ring np-saitama-shockwave-ring--primary" />
                <div className="np-saitama-shockwave-ring np-saitama-shockwave-ring--pressure" />
                <div className="np-saitama-shockwave-ring np-saitama-shockwave-ring--seismic" />
              </div>
            </>
          )}

          {/* 480..710ms Pre-drop OPM vacuum breath: collapsing pressure halo & compressed crimson-gold core */}
          {quakeStage === 'tension' && (
            <>
              <div className="np-saitama-vacuum-ring" />
              <div className="np-saitama-vacuum-core" />
            </>
          )}

          {/* Saitama's Serious Punch Red-Gloved Fist slamming straight into the live grid center (peaks at 100ms) */}
          <img
            src={saitamaAnim.assets.fist}
            alt=""
            draggable={false}
            decoding="sync"
            data-testid="saitama-serious-fist"
            className="np-saitama-fist-slam"
          />

          {/* Cinematic Serious Series obsidian widescreen letterbox bars */}
          <div className="np-saitama-letterbox-top" />
          <div className="np-saitama-letterbox-bottom" />
        </div>
      )}

      {/* 2. 2-BEAT MANGA SAKUGA IMPACT + SKY-SPLIT BEAM + 3-LAYER ROLLING DUST & SMOKE WALL */}
      {phase === 'dust-blast' && (
        <div
          key={`saitama-dust-${burstKey}`}
          aria-hidden="true"
          data-testid="saitama-dust-wall"
          style={epicenterVars}
          className="fixed inset-0 z-[66] pointer-events-none select-none overflow-hidden"
        >
          {/* Beat 1: High-contrast black & white One Punch Man radial manga speed-line impact frame */}
          <div
            data-testid="saitama-impact-frame"
            className="np-saitama-manga-impact"
          />

          {/* Beat 2: Crimson-ink & blazing gold halftone sakuga flash bridging into the dust detonation */}
          <div className="np-saitama-manga-crimson" />

          {/* Warm dense sandstone opaque core veil (strictly guarantees 100% hidden swap across all aspect ratios) */}
          <div className="np-saitama-dust-veil" />

          {/* Layer 1: Massive central billowing sandstone dust & smoke explosion */}
          <img
            src={saitamaAnim.assets.dustCloud}
            alt=""
            draggable={false}
            decoding="sync"
            className="np-saitama-dust-core"
          />

          {/* Layer 2: Leftward swirling dust gust parting away from center */}
          <img
            src={saitamaAnim.assets.dustCloud}
            alt=""
            draggable={false}
            decoding="sync"
            className="np-saitama-dust-left"
          />

          {/* Layer 3: Rightward counter-rotating dust gust clearing the revealed Grid 4 shop */}
          <img
            src={saitamaAnim.assets.dustCloud}
            alt=""
            draggable={false}
            decoding="sync"
            className="np-saitama-dust-right"
          />

          {/* Iconic One Punch Man Serious Punch "Sky-Split" pressure cleave beam slicing across the parting dust */}
          <div className="np-saitama-sky-split" />

          {/* Supersonic detonation shockwave ring + secondary aftershock echo punching through the dust storm */}
          <div className="np-saitama-shockwave-ring np-saitama-shockwave-ring--detonation" />
          <div className="np-saitama-shockwave-ring np-saitama-shockwave-ring--aftershock" />

          {/* Cinematic letterbox bars smoothly releasing as the dust storm parts */}
          <div className="np-saitama-letterbox-top np-saitama-letterbox-top--release" />
          <div className="np-saitama-letterbox-bottom np-saitama-letterbox-bottom--release" />
        </div>
      )}

      {/* 3. REAL-TIME ANIME SPEED-LINES, VACUUM INHALE, TUMBLING CONCRETE CHUNKS & SCROLL-TRACKED DUST */}
      <SaitamaParticleCanvas
        active
        mode={particleMode}
        burstKey={burstKey}
        fractureKey={fractureKey}
        debrisSpritesUrl={saitamaAnim.assets.debrisSprites}
        epicenterX={gridCenter.xRatio}
        epicenterY={gridCenter.yRatio}
      />
    </>
  );
};
