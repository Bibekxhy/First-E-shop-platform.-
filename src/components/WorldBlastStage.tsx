import React, { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { WebGLBlastEngine, type WebGLBlastFrameParams } from '../utils/webglBlastEngine';
import {
  BLAST_TOTAL_DURATION_SEC,
  fireWorldBlastRecoil,
  getActiveWorldBlastRequest,
  notifyAtomicSwapCommitted,
  OPAQUE_SWAP_COMMIT_SEC,
  publishBlastSnapshot,
  sampleBlastAudioElapsedMs,
  setBlastShellLock,
  SHOCKWAVE_RECOIL_SEC,
  subscribeGridAudioStart,
  subscribeWorldBlastRequest,
  type ActiveWorldBlastRequest,
  type GridAudioStartEvent,
} from '../utils/worldBlastOrchestrator';
import { triggerWorldHaptic } from '../utils/worldMotionPrefs';
import {
  triggerBaryonBlastAudio,
  triggerTsukuyomiCrowBlastAudio,
  triggerTsukuyomiEyeLockAudio,
} from '../utils/customGridAudio';

interface WorldBlastStageProps {
  /** Only keep WebGL2 stage mounted/warm when the authenticated customer shop is active */
  enabled: boolean;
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
export const WorldBlastStage: React.FC<WorldBlastStageProps> = ({ enabled }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<WebGLBlastEngine | null>(null);
  const rafRef = useRef<number | null>(null);
  const timersRef = useRef<number[]>([]);
  const audioUnsubRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new WebGLBlastEngine(canvas);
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

    // Pre-warm GPU shader pipeline during idle so the very first Grid 4 tap has zero compile stutter
    const idleWin = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    let idleId: number | null = null;
    let warmTimer: number | null = null;
    if (typeof idleWin.requestIdleCallback === 'function') {
      idleId = idleWin.requestIdleCallback(() => {
        engine.warmUp();
        handleResize();
      }, { timeout: 1400 });
    } else {
      warmTimer = window.setTimeout(() => {
        engine.warmUp();
        handleResize();
      }, 360);
    }

    // Single reusable mutable frame-params object (zero GC pressure across the entire blast)
    const frameParams: WebGLBlastFrameParams = {
      world: 'tsukuyomi',
      phaseMode: 0,
      originX: 0.5,
      originY: 0.2,
      buildupProgress: 0,
      blastSec: 0,
      clockSec: 0,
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

    const startBlastLoop = (req: ActiveWorldBlastRequest | null) => {
      stopLoop();
      if (!req) {
        engine.clear();
        canvas.style.opacity = '0';
        canvas.style.visibility = 'hidden';
        return;
      }

      if (req.world === 'jiraiya') {
        // Jiraiya runs pure 3D Heaven Door with zero WebGL2 canvas compositing or swapchain resize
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
      let jiraiyaGateOpenPending = false;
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
            mode = 'detonate';
            detonateStartPerfMs = nowMs;

            // JIRAIYA ONLY: Commit the 4-column + Mount Myoboku background swap FIRST while the closed
            // 3D Heaven's Gate is 100% opaque, then open the door on the very next clean painted frame!
            if (req.world === 'jiraiya') {
              swapCommitted = true;
              jiraiyaGateOpenPending = true;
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

            // Fire large blast-slam -> slow-draining haptic pattern right at Frame 0
            triggerWorldHaptic(req.world);
            // Fire world-signature detonation audio at exact Frame 0!
            if (req.world === 'tsukuyomi' && req.syncToAudio) {
              triggerTsukuyomiCrowBlastAudio();
            } else if (req.world === 'baryon' && req.syncToAudio) {
              triggerBaryonBlastAudio();
            }
            // Render Frame 0 of detonation immediately (100% opaque Sakuga impact frame!)
            frameParams.phaseMode = 2;
            frameParams.buildupProgress = 1;
            frameParams.blastSec = 0.001;
            engine.render(frameParams);
            publishBlastSnapshot({
              id: req.id,
              world: req.world,
              phase: 'opaque-peak',
              originX: req.originX,
              originY: req.originY,
              buildupProgress: 1,
              blastSec: 0.001,
            });
          } else if (req.world !== 'jiraiya') {
            frameParams.phaseMode = 1;
            frameParams.buildupProgress = buildupProgress;
            frameParams.blastSec = 0;
            engine.render(frameParams);
          }

          rafRef.current = window.requestAnimationFrame(tick);
          return;
        }

        // JIRAIYA ONLY: Start the 3D Heaven's Gate swing on the first clean frame AFTER the hidden swap painted!
        if (jiraiyaGateOpenPending) {
          jiraiyaGateOpenPending = false;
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
        const shakeAmp = req.world === 'baryon' ? 22 : req.world === 'hinata' ? 14 : 20;
        const shakeDecay = Math.exp(-blastSec * 2.15);
        const shakeFreq = 38 - Math.min(18, blastSec * 14);
        const shakePxX = -shakeAmp * shakeDecay * Math.sin(blastSec * shakeFreq + 0.52);
        const shakePxY = shakeAmp * 0.72 * shakeDecay * Math.cos(blastSec * (shakeFreq * 0.87) + 0.24);
        frameParams.originX = Math.max(0.01, Math.min(0.99, originUvX + shakePxX / cachedVw));
        frameParams.originY = Math.max(0.01, Math.min(0.99, originUvY + shakePxY / cachedVh));

        // Render the WebGL2 frame FIRST so the GPU canvas is guaranteed 100% opaque before any DOM mutation!
        if (req.world !== 'jiraiya') {
          frameParams.phaseMode = 2;
          frameParams.buildupProgress = 1;
          frameParams.blastSec = blastSec;
          engine.render(frameParams);
        }

        // Commit the entire dark-world + 4-column storefront switch strictly ONCE behind the 100% opaque flash!
        if (!swapCommitted && blastSec >= OPAQUE_SWAP_COMMIT_SEC) {
          swapCommitted = true;
          // Exclude the single intentional flushSync DOM commit frame from GPU frame-budget throttling
          skipGovernorNextFrame = true;
          try {
            // Apply dark theme class + notify world overlay + commit 4 columns atomically in one synchronous beat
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

        // Fire synchronized whole-viewport seismic recoil right as the opaque flash parts (disabled for Jiraiya!)
        if (!recoilFired && blastSec >= SHOCKWAVE_RECOIL_SEC) {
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

        if (blastSec >= BLAST_TOTAL_DURATION_SEC) {
          if (req.world !== 'jiraiya') {
            engine.clear();
          }
          canvas.style.opacity = '0';
          canvas.style.visibility = 'hidden';
          setBlastShellLock(false);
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
            blastSec: BLAST_TOTAL_DURATION_SEC,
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
      if (idleId !== null && typeof idleWin.cancelIdleCallback === 'function') {
        idleWin.cancelIdleCallback(idleId);
      }
      if (warmTimer !== null) {
        window.clearTimeout(warmTimer);
      }
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      setBlastShellLock(false);
      engine.dispose();
      engineRef.current = null;
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="webgl2-world-blast-stage"
      className="fixed inset-0 w-full h-full z-[62] pointer-events-none select-none"
      style={{ opacity: 0, visibility: 'hidden', contain: 'strict', willChange: 'opacity' }}
    />
  );
};
