import React, { useEffect, useRef } from 'react';
import '../styles/worlds/worldBlast.css';
import { flushSync } from 'react-dom';
import { WebGLBlastEngine, type WebGLBlastFrameParams } from '../utils/webglBlastEngine';
import {
  BLAST_TOTAL_DURATION_SEC,
  cancelWorldBlast,
  fireWorldBlastRecoil,
  getActiveWorldBlastRequest,
  notifyAtomicSwapCommitted,
  OPAQUE_SWAP_COMMIT_SEC,
  publishBlastSnapshot,
  SAITAMA_BLAST_TOTAL_DURATION_SEC,
  SAITAMA_SWAP_COMMIT_SEC,
  sampleBlastAudioElapsedMs,
  setBlastInteractionLock,
  setBlastShellLock,
  SHOCKWAVE_RECOIL_SEC,
  subscribeGridAudioStart,
  subscribeWorldBlastRequest,
  type ActiveWorldBlastRequest,
  type GridAudioStartEvent,
} from '../utils/worldBlastOrchestrator';
import { triggerWorldHaptic, type WorldSensoryStyle } from '../utils/worldMotionPrefs';
import {
  sampleGridAudioEnergy,
  triggerBaryonBlastAudio,
  triggerShadowMonarchAriseDropAudio,
  triggerTsukuyomiCrowBlastAudio,
  triggerTsukuyomiEyeLockAudio,
  type GridAudioEnergySample,
} from '../utils/customGridAudio';

interface WorldBlastStageProps {
  /** Only keep WebGL2 stage mounted/warm when the authenticated customer shop is active */
  enabled: boolean;
  /** Currently active storefront Grid 4 world so only its textures/shaders are preloaded and warmed */
  activeWorld?: WorldSensoryStyle | null;
}

const COLD_AUDIO_MAX_WAIT_MS = 780;
// 60 FPS live frame-budget governor thresholds:
// Steps internal WebGL2 render scale down smoothly on thermally throttled / low-end GPUs
// if 2 consecutive non-swap frames exceed 19.5ms, guaranteeing locked 60fps playback.
const FRAME_BUDGET_SLOW_MS = 19.5;
const FRAME_BUDGET_TAB_SPIKE_CAP_MS = 250;
const SLOW_FRAME_STREAK_TRIGGER = 2;
const DYNAMIC_SCALE_DOWN_FACTOR = 0.8;
const DYNAMIC_SCALE_FLOOR = 0.52;

/**
 * Persistent full-viewport WebGL2 GPU shader blast stage mounted ONCE at storefront root.
 * - Pre-compiles & warms all shader branches during idle (0ms Frame-0 hitch).
 * - Zero requestAnimationFrame loop when idle (0% CPU / 0 GPU draw calls while browsing).
 * - Zero per-frame heap allocations (reuses mutable frame params + cached viewport dimensions).
 * - Live 60 FPS frame-budget governor dynamically steps render scale on low-end/throttled mobile GPUs.
 * - Samples hardware AudioContext.currentTime every frame during buildup for ±2ms audio-visual lock.
 * - Executes the atomic storefront dark-world + 4-column swap strictly behind the 100% opaque Sakuga peak flash.
 */
export const WorldBlastStage: React.FC<WorldBlastStageProps> = ({ enabled, activeWorld = null }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const shieldRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<WebGLBlastEngine | null>(null);
  const activeWorldRef = useRef<WorldSensoryStyle | null>(activeWorld);
  activeWorldRef.current = activeWorld;
  const rafRef = useRef<number | null>(null);
  const timersRef = useRef<number[]>([]);
  const audioUnsubRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const engine = engineRef.current;
    if (!engine) return;
    engine.prepareWorld(activeWorld);
    if (
      activeWorld &&
      rafRef.current === null &&
      getActiveWorldBlastRequest() === null &&
      canvasRef.current?.style.visibility !== 'visible'
    ) {
      engine.warmUp(activeWorld);
    }
  }, [enabled, activeWorld]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new WebGLBlastEngine(canvas, activeWorldRef.current);
    engineRef.current = engine;

    // Cache viewport dimensions on resize so the 60fps rAF hot loop never queries window layout properties
    let cachedVw = window.innerWidth || 390;
    let cachedVh = window.innerHeight || 844;

    const handleResize = () => {
      cachedVw = window.innerWidth || 390;
      cachedVh = window.innerHeight || 844;
      engine.resize(cachedVw, cachedVh);
    };
    handleResize();
    window.addEventListener('resize', handleResize, { passive: true });
    window.addEventListener('orientationchange', handleResize, { passive: true });

    // Pre-warm GPU shader pipeline during idle ONLY while no blast is active and canvas is strictly hidden
    const idleWin = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    let idleId: number | null = null;
    let warmTimer: number | null = null;
    const cancelPendingWarmUp = () => {
      if (idleId !== null && typeof idleWin.cancelIdleCallback === 'function') {
        idleWin.cancelIdleCallback(idleId);
        idleId = null;
      }
      if (warmTimer !== null) {
        window.clearTimeout(warmTimer);
        warmTimer = null;
      }
    };
    const runIdleWarmUp = () => {
      idleId = null;
      warmTimer = null;
      if (
        rafRef.current !== null ||
        getActiveWorldBlastRequest() !== null ||
        canvas.style.visibility === 'visible'
      ) {
        return;
      }
      const targetWorld = activeWorldRef.current;
      if (!targetWorld) return;
      engine.warmUp(targetWorld);
      handleResize();
    };
    if (typeof idleWin.requestIdleCallback === 'function') {
      idleId = idleWin.requestIdleCallback(runIdleWarmUp, { timeout: 1400 });
    } else {
      warmTimer = window.setTimeout(runIdleWarmUp, 360);
    }

    // Single reusable mutable frame-params & audio-energy objects (zero GC pressure across the entire blast)
    const audioSample: GridAudioEnergySample = { bass: 0, mid: 0, energy: 0, beat: 0 };
    const frameParams: WebGLBlastFrameParams = {
      world: activeWorldRef.current ?? 'shadow-monarch',
      phaseMode: 0,
      originX: 0.5,
      originY: 0.2,
      buildupProgress: 0,
      blastSec: 0,
      clockSec: 0,
      audioBass: 0,
      audioMid: 0,
      audioEnergy: 0,
      audioBeat: 0,
    };

    const clearAuxTimers = () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
      if (audioUnsubRef.current) {
        audioUnsubRef.current();
        audioUnsubRef.current = null;
      }
    };

    const scheduleAux = (fn: () => void, ms: number) => {
      const id = window.setTimeout(() => {
        timersRef.current = timersRef.current.filter((t) => t !== id);
        fn();
      }, ms);
      timersRef.current.push(id);
    };

    const stopLoop = () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      clearAuxTimers();
    };

    const setShieldVisible = (visible: boolean) => {
      const shield = shieldRef.current;
      if (shield) {
        shield.style.display = visible ? 'block' : 'none';
      }
    };

    const startBlastLoop = (req: ActiveWorldBlastRequest | null) => {
      stopLoop();
      if (!req) {
        engine.clear();
        canvas.style.opacity = '0';
        canvas.style.visibility = 'hidden';
        setShieldVisible(false);
        return;
      }
      setShieldVisible(true);
      // Abort any pending idle shader warm-up immediately so it can never render onto the live visible canvas
      cancelPendingWarmUp();

      const usesCustomOverlay = req.world === 'jiraiya' || req.world === 'saitama';
      if (usesCustomOverlay) {
        // Jiraiya (3D Heaven Door) & Saitama (Live Earthquake Crack + Rolling Dust Cloud) run custom overlay stages with zero generic WebGL flash
        canvas.style.opacity = '0';
        canvas.style.visibility = 'hidden';
      } else {
        handleResize();
        canvas.style.visibility = 'visible';
        canvas.style.opacity = '1';
      }

      const reqStartedPerfMs = performance.now();
      let mode: 'buildup' | 'detonate' = 'buildup';
      let detonateStartPerfMs = 0;
      let inhaleHapticFired = false;
      let swapCommitted = false;
      let jiraiyaGateOpenFramesLeft = 0;
      let jiraiyaWaitOpaqueStartMs = 0;
      let recoilFired = false;
      let audioConfirmed = sampleBlastAudioElapsedMs(req) !== null;

      // Live 60fps governor state (skips Frame 0 and the intentional hidden flushSync commit frame)
      let lastTickMs = 0;
      let slowFrameStreak = 0;
      let skipGovernorNextFrame = true;
      let hadSlowFrameThisBlast = false;

      frameParams.world = req.world;

      if (req.syncToAudio && !audioConfirmed) {
        audioUnsubRef.current = subscribeGridAudioStart((ev: GridAudioStartEvent) => {
          if (ev.packId === req.packId && ev.slot === 4) {
            if (req.audioToken === 0 || ev.token === req.audioToken) {
              audioConfirmed = true;
              if (audioUnsubRef.current) {
                audioUnsubRef.current();
                audioUnsubRef.current = null;
              }
            }
          }
        });
      }

      const tick = (nowMs: number) => {
        // ── LIVE 60 FPS FRAME-BUDGET GOVERNOR ──
        if (lastTickMs > 0) {
          if (skipGovernorNextFrame) {
            skipGovernorNextFrame = false;
            slowFrameStreak = 0;
          } else {
            const frameDtMs = nowMs - lastTickMs;
            if (frameDtMs > FRAME_BUDGET_SLOW_MS && frameDtMs < FRAME_BUDGET_TAB_SPIKE_CAP_MS) {
              slowFrameStreak += 1;
              hadSlowFrameThisBlast = true;
              if (slowFrameStreak >= SLOW_FRAME_STREAK_TRIGGER) {
                slowFrameStreak = 0;
                const currentScale = engine.getDynamicRenderScale();
                if (currentScale > DYNAMIC_SCALE_FLOOR + 0.02) {
                  engine.setDynamicRenderScale(currentScale * DYNAMIC_SCALE_DOWN_FACTOR);
                }
              }
            } else if (frameDtMs <= 17.4) {
              slowFrameStreak = 0;
            }
          }
        }
        lastTickMs = nowMs;

        const originUvX = Math.max(0.02, Math.min(0.98, req.originX / cachedVw));
        const originUvY = Math.max(0.02, Math.min(0.98, req.originY / cachedVh));
        const clockSec = (nowMs - reqStartedPerfMs) * 0.001;

        frameParams.world = req.world;
        frameParams.originX = originUvX;
        frameParams.originY = originUvY;
        frameParams.clockSec = clockSec;
        if (req.syncToAudio) {
          sampleGridAudioEnergy(audioSample);
          frameParams.audioBass = audioSample.bass;
          frameParams.audioMid = audioSample.mid;
          frameParams.audioEnergy = audioSample.energy;
          frameParams.audioBeat = audioSample.beat;
        } else {
          frameParams.audioBass = 0;
          frameParams.audioMid = 0;
          frameParams.audioEnergy = 0;
          frameParams.audioBeat = 0;
        }

        if (mode === 'buildup') {
          let elapsedMs: number;
          const audioElapsed = sampleBlastAudioElapsedMs(req);
          if (audioElapsed !== null) {
            audioConfirmed = true;
            elapsedMs = audioElapsed;
          } else if (req.syncToAudio && !audioConfirmed) {
            // Waiting briefly for cold network audio decode (capped so we NEVER stall for 1.4s!)
            const waitMs = nowMs - reqStartedPerfMs;
            if (waitMs >= COLD_AUDIO_MAX_WAIT_MS) {
              // Audio blocked or very slow network -> fall through smoothly to immediate detonation
              elapsedMs = req.impactMs;
            } else {
              // Gentle pulsing energy buildup while audio starts
              elapsedMs = Math.min(req.impactMs * 0.55, waitMs * 0.65);
            }
          } else {
            elapsedMs = nowMs - reqStartedPerfMs;
          }

          const buildupProgress = Math.max(0, Math.min(1, elapsedMs / Math.max(120, req.impactMs)));

          if (!inhaleHapticFired && buildupProgress >= 0.72) {
            inhaleHapticFired = true;
            if (req.world !== 'jiraiya') {
              triggerWorldHaptic('inhale');
            }
            if (req.world === 'tsukuyomi' && req.syncToAudio) {
              triggerTsukuyomiEyeLockAudio(Math.min(480, req.impactMs * 0.34));
            }
          }

          if (elapsedMs >= req.impactMs) {
            // JIRAIYA ONLY: Strictly interlock the atomic light->dark background & header swap behind
            // a 100% opaque closed Heaven Door (even on cold network image loads), with a 650ms safety cap!
            if (req.world === 'jiraiya') {
              if (jiraiyaWaitOpaqueStartMs === 0) {
                jiraiyaWaitOpaqueStartMs = nowMs;
              }
              const gateEl = document.querySelector<HTMLElement>('[data-testid="jiraiya-heaven-gate"]');
              const gatePreparing = Boolean(
                gateEl && gateEl.classList.contains('np-jiraiya-gate-stage--preparing')
              );
              const gateOpacity = gateEl ? parseFloat(window.getComputedStyle(gateEl).opacity || '0') : 0;
              const isGateSolidOpaque = Boolean(gateEl && !gatePreparing && gateOpacity >= 0.995);
              if (!isGateSolidOpaque && nowMs - jiraiyaWaitOpaqueStartMs < 650) {
                rafRef.current = window.requestAnimationFrame(tick);
                return;
              }

              mode = 'detonate';
              detonateStartPerfMs = nowMs;
              swapCommitted = true;
              // Hold 2 clean compositor frames after flushSync so Mount Myoboku sky & dark header
              // are 100% painted behind the closed opaque doors before the 3D swing starts!
              jiraiyaGateOpenFramesLeft = 2;
              skipGovernorNextFrame = true;
              try {
                flushSync(() => {
                  notifyAtomicSwapCommitted(req.world, req.id, req.isReplay);
                  req.onAtomicSwap?.();
                });
              } catch {
                notifyAtomicSwapCommitted(req.world, req.id, req.isReplay);
                req.onAtomicSwap?.();
              }
              rafRef.current = window.requestAnimationFrame(tick);
              return;
            }

            mode = 'detonate';
            detonateStartPerfMs = nowMs;

            // Fire large blast-slam -> slow-draining haptic pattern right at Frame 0
            triggerWorldHaptic(req.world);
            // Fire world-signature detonation audio at exact Frame 0!
            if (req.world === 'tsukuyomi' && req.syncToAudio) {
              triggerTsukuyomiCrowBlastAudio();
            } else if (req.world === 'baryon' && req.syncToAudio) {
              triggerBaryonBlastAudio();
            } else if (req.world === 'shadow-monarch' && req.syncToAudio) {
              triggerShadowMonarchAriseDropAudio();
            }
            // Render Frame 0 of detonation immediately (100% opaque Sakuga impact frame!)
            if (req.world !== 'saitama') {
              frameParams.phaseMode = 2;
              frameParams.buildupProgress = 1;
              frameParams.blastSec = 0.001;
              engine.render(frameParams);
            }
            publishBlastSnapshot({
              id: req.id,
              world: req.world,
              phase: 'opaque-peak',
              originX: req.originX,
              originY: req.originY,
              buildupProgress: 1,
              blastSec: 0.001,
            });
          } else if (req.world !== 'jiraiya' && req.world !== 'saitama') {
            frameParams.phaseMode = 1;
            frameParams.buildupProgress = buildupProgress;
            frameParams.blastSec = 0;
            engine.render(frameParams);
          }

          rafRef.current = window.requestAnimationFrame(tick);
          return;
        }

        // JIRAIYA ONLY: Start the 3D Heaven's Gate swing only after 2 clean painted frames post-swap!
        if (jiraiyaGateOpenFramesLeft > 0) {
          jiraiyaGateOpenFramesLeft -= 1;
          if (jiraiyaGateOpenFramesLeft > 0) {
            rafRef.current = window.requestAnimationFrame(tick);
            return;
          }
          detonateStartPerfMs = nowMs;
          publishBlastSnapshot({
            id: req.id,
            world: req.world,
            phase: 'opaque-peak',
            originX: req.originX,
            originY: req.originY,
            buildupProgress: 1,
            blastSec: 0.001,
          });
        }

        // ── DETONATE PHASE (OPAQUE SAKUGA PEAK -> ATOMIC HIDDEN SWAP -> VOLUMETRIC SHOCKWAVE REVEAL) ──
        const blastSec = Math.max(0.001, (nowMs - detonateStartPerfMs) * 0.001);

        // Synchronized large blast-time slam -> slow exponential damped drain on the WebGL2 blast layer
        // (shifts shader origin instead of translating the canvas so the full-bleed opaque flash never shows edge gaps)
        const shakeAmp =
          req.world === 'baryon'
            ? 22
            : req.world === 'shadow-monarch'
            ? 21
            : req.world === 'hinata'
            ? 14
            : 20;
        const shakeDecay = Math.exp(-blastSec * 2.15);
        const shakeFreq = 38 - Math.min(18, blastSec * 14);
        const shakePxX = -shakeAmp * shakeDecay * Math.sin(blastSec * shakeFreq + 0.52);
        const shakePxY = shakeAmp * 0.72 * shakeDecay * Math.cos(blastSec * (shakeFreq * 0.87) + 0.24);
        frameParams.originX = Math.max(0.01, Math.min(0.99, originUvX + shakePxX / cachedVw));
        frameParams.originY = Math.max(0.01, Math.min(0.99, originUvY + shakePxY / cachedVh));

        // Render the WebGL2 frame FIRST so the GPU canvas is guaranteed 100% opaque before any DOM mutation!
        if (req.world !== 'jiraiya' && req.world !== 'saitama') {
          frameParams.phaseMode = 2;
          frameParams.buildupProgress = 1;
          frameParams.blastSec = blastSec;
          engine.render(frameParams);
        }

        const swapCommitSec = req.world === 'saitama' ? SAITAMA_SWAP_COMMIT_SEC : OPAQUE_SWAP_COMMIT_SEC;
        // Commit the entire world + 4-column storefront switch strictly ONCE behind the 100% opaque flash/dust cloud!
        if (!swapCommitted && blastSec >= swapCommitSec) {
          swapCommitted = true;
          // Exclude the single intentional flushSync DOM commit frame from GPU frame-budget throttling
          skipGovernorNextFrame = true;
          try {
            // Apply world class + notify world overlay + commit 4 columns atomically in one synchronous beat
            notifyAtomicSwapCommitted(req.world, req.id, req.isReplay);
            if (req.onAtomicSwap) {
              flushSync(() => {
                req.onAtomicSwap?.();
              });
            }
          } catch {
            // Fallback without flushSync if React is mid-commit
            req.onAtomicSwap?.();
          }
        }

        const recoilAtSec = req.world === 'saitama' ? SAITAMA_SWAP_COMMIT_SEC + 0.025 : SHOCKWAVE_RECOIL_SEC;
        // Fire synchronized whole-viewport seismic recoil right as the opaque flash/dust wave parts (disabled for Jiraiya!)
        if (!recoilFired && blastSec >= recoilAtSec) {
          recoilFired = true;
          if (req.world !== 'jiraiya') {
            fireWorldBlastRecoil(req.world, scheduleAux);
          }
          publishBlastSnapshot({
            id: req.id,
            world: req.world,
            phase: 'reveal',
            originX: req.originX,
            originY: req.originY,
            buildupProgress: 1,
            blastSec,
          });
        }

        const totalBlastSec =
          req.world === 'saitama' ? SAITAMA_BLAST_TOTAL_DURATION_SEC : BLAST_TOTAL_DURATION_SEC;
        if (blastSec >= totalBlastSec) {
          if (req.world !== 'jiraiya' && req.world !== 'saitama') {
            engine.clear();
          }
          canvas.style.opacity = '0';
          canvas.style.visibility = 'hidden';
          setShieldVisible(false);
          setBlastShellLock(false);
          setBlastInteractionLock(false);
          rafRef.current = null;
          // If the entire blast finished at a rock-solid 60fps on balanced/high tier after a transient dip,
          // gently recover render resolution for the next tap (lite tier keeps its learned fast scale).
          if (
            !hadSlowFrameThisBlast &&
            engine.getGpuTier() !== 'lite' &&
            engine.getDynamicRenderScale() < 0.98
          ) {
            engine.setDynamicRenderScale(engine.getDynamicRenderScale() + 0.08);
          }
          publishBlastSnapshot({
            id: req.id,
            world: req.world,
            phase: 'settled',
            originX: req.originX,
            originY: req.originY,
            buildupProgress: 1,
            blastSec: totalBlastSec,
          });
          req.onComplete?.();
          return;
        }

        rafRef.current = window.requestAnimationFrame(tick);
      };

      rafRef.current = window.requestAnimationFrame(tick);
    };

    const unsub = subscribeWorldBlastRequest(startBlastLoop);
    const active = getActiveWorldBlastRequest();
    if (active) {
      startBlastLoop(active);
    }

    return () => {
      unsub();
      stopLoop();
      cancelPendingWarmUp();
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      setShieldVisible(false);
      setBlastShellLock(false);
      setBlastInteractionLock(false);
      if (getActiveWorldBlastRequest()) {
        cancelWorldBlast();
      }
      engine.dispose();
      engineRef.current = null;
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <>
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        data-testid="webgl2-world-blast-stage"
        className="fixed inset-0 w-full h-full z-[62] pointer-events-none select-none"
        style={{ opacity: 0, visibility: 'hidden', contain: 'strict', willChange: 'opacity' }}
      />
      <div
        ref={shieldRef}
        aria-hidden="true"
        data-testid="world-blast-interaction-shield"
        className="fixed inset-0 z-[9999] bg-transparent select-none touch-none"
        style={{ display: 'none', pointerEvents: 'auto' }}
      />
    </>
  );
};
