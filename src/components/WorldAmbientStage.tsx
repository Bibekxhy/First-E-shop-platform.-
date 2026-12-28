import React, { useEffect, useRef } from 'react';
import '../styles/worlds/worldBlast.css';
import {
  sampleGridAudioEnergy,
  type GridAudioEnergySample,
} from '../utils/customGridAudio';
import {
  isWorldBlastRunning,
  subscribeWorldBlastSnapshot,
} from '../utils/worldBlastOrchestrator';
import {
  WorldAmbientEngine,
  type WorldAmbientFrameParams,
} from '../utils/worldAmbientEngine';
import {
  getMobileGpuProfile,
  type WorldSensoryStyle,
} from '../utils/worldMotionPrefs';

interface WorldAmbientStageProps {
  /** Strictly mounted & animating ONLY while a settled Grid 4 world realm is active */
  activeWorld: WorldSensoryStyle | null;
  enabled: boolean;
}

function isAmbientOverlayBlocked(): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  const ds = document.body.dataset;
  return (
    ds.npAppModalOpen === 'true' ||
    ds.npFullViewOpen === 'true' ||
    ds.npOwnerToolOpen === 'true'
  );
}

/**
 * Interactive GPU ambient particle stage layered cleanly over settled 4th-grid worlds.
 * Reacts smoothly and continuously to bidirectional scrolling (up & down), product taps/clicks,
 * pointer/phone tilt parallax, and live Web Audio bass beats—without freezing or blanking
 * during mobile browser scrolling or URL-bar height shifts.
 */
export const WorldAmbientStage: React.FC<WorldAmbientStageProps> = ({
  activeWorld,
  enabled,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const worldRef = useRef<WorldSensoryStyle | null>(activeWorld);
  worldRef.current = activeWorld;

  const isVisible = Boolean(enabled && activeWorld);

  useEffect(() => {
    if (!isVisible || typeof window === 'undefined') return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new WorldAmbientEngine(canvas);
    const gpuProfile = getMobileGpuProfile();
    const baseMinFrameIntervalMs = gpuProfile.tier === 'lite' ? 33 : 0;

    let cachedVw = window.innerWidth || 390;
    let cachedVh = window.innerHeight || 844;
    let stableVh = cachedVh;
    let resizeDebounceTimer: number | null = null;

    const applyResize = (force = false) => {
      const nextW = window.innerWidth || 390;
      const nextH = window.innerHeight || 844;
      // Ignore mobile Chrome/Safari dynamic URL-bar vertical height shifts during up/down scrolling
      // so the WebGL particle framebuffer NEVER clears or flickers mid-scroll!
      if (!force && nextW === cachedVw && Math.abs(nextH - cachedVh) < 180) {
        return;
      }
      cachedVw = nextW;
      cachedVh = nextH;
      stableVh = Math.max(320, nextH);
      engine.resize(cachedVw, cachedVh);
    };

    const handleResize = () => {
      if (resizeDebounceTimer !== null) window.clearTimeout(resizeDebounceTimer);
      resizeDebounceTimer = window.setTimeout(() => {
        resizeDebounceTimer = null;
        applyResize(false);
      }, 120);
    };

    const handleOrientation = () => {
      if (resizeDebounceTimer !== null) window.clearTimeout(resizeDebounceTimer);
      resizeDebounceTimer = window.setTimeout(() => {
        resizeDebounceTimer = null;
        applyResize(true);
      }, 160);
    };

    applyResize(true);

    let rafId: number | null = null;
    let blastRunning = isWorldBlastRunning();
    let hidden = document.hidden;
    let modalBlocked = isAmbientOverlayBlocked();
    let lastRenderMs = 0;
    let lastTickMs = performance.now();
    let startedAtMs = performance.now();
    let lastScrollActivityMs = -10_000;

    // Continuous position-locked scroll parallax (never jumps or freezes when scrolling up & down)
    const SCROLL_PARALLAX_SCALE = 0.34;
    const getNormalizedScroll = () => (window.scrollY || 0) / Math.max(320, stableVh) * SCROLL_PARALLAX_SCALE;
    let targetScrollOffset = getNormalizedScroll();
    let smoothScrollOffset = targetScrollOffset;
    let scrollVelY = 0;

    let targetParallaxX = 0;
    let targetParallaxY = 0;
    let parallaxX = 0;
    let parallaxY = 0;
    let tapX = 0.5;
    let tapY = 0.5;
    let lastTapMs = -10_000;

    const audioSample: GridAudioEnergySample = { bass: 0, mid: 0, energy: 0, beat: 0 };
    const frameParams: WorldAmbientFrameParams = {
      world: worldRef.current ?? 'shadow-monarch',
      timeSec: 0,
      scrollOffset: smoothScrollOffset,
      scrollVelY: 0,
      parallaxX: 0,
      parallaxY: 0,
      tapX: 0.5,
      tapY: 0.5,
      tapAgeSec: 10,
      audioBass: 0,
      audioBeat: 0,
    };

    const isPaused = () => hidden || blastRunning || modalBlocked;

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const tick = (nowMs: number) => {
      const w = worldRef.current;
      if (!w || isPaused()) {
        rafId = null;
        if (blastRunning) engine.clear();
        return;
      }

      // On lite-tier mobile GPUs only, gently pace to ~30fps during active scrolling (never freeze!)
      const isFastScrolling = nowMs - lastScrollActivityMs < 180;
      const minInterval =
        baseMinFrameIntervalMs > 0
          ? baseMinFrameIntervalMs
          : gpuProfile.tier === 'balanced' && cachedVw < 640 && isFastScrolling
          ? 24
          : 0;

      if (minInterval > 0 && lastRenderMs > 0 && nowMs - lastRenderMs < minInterval) {
        rafId = window.requestAnimationFrame(tick);
        return;
      }
      lastRenderMs = nowMs;

      const dtSec = Math.min(0.05, Math.max(0.004, (nowMs - lastTickMs) * 0.001));
      lastTickMs = nowMs;

      // Read live scrollY directly every frame so iOS momentum bounce & touch scroll stay 100% locked
      targetScrollOffset = getNormalizedScroll();
      const prevOffset = smoothScrollOffset;
      const lerpAlpha = 1 - Math.exp(-dtSec * 14);
      smoothScrollOffset += (targetScrollOffset - smoothScrollOffset) * lerpAlpha;
      const instantVel = (smoothScrollOffset - prevOffset) / dtSec;
      const clampedVel = Math.max(-3.2, Math.min(3.2, instantVel));
      scrollVelY = scrollVelY * 0.72 + clampedVel * 0.28;
      if (Math.abs(scrollVelY) < 0.004) scrollVelY = 0;

      parallaxX += (targetParallaxX - parallaxX) * 0.08;
      parallaxY += (targetParallaxY - parallaxY) * 0.08;

      sampleGridAudioEnergy(audioSample);

      frameParams.world = w;
      frameParams.timeSec = (nowMs - startedAtMs) * 0.001;
      frameParams.scrollOffset = smoothScrollOffset;
      frameParams.scrollVelY = scrollVelY;
      frameParams.parallaxX = parallaxX;
      frameParams.parallaxY = parallaxY;
      frameParams.tapX = tapX;
      frameParams.tapY = tapY;
      frameParams.tapAgeSec = Math.max(0, (nowMs - lastTapMs) * 0.001);
      frameParams.audioBass = audioSample.bass;
      frameParams.audioBeat = audioSample.beat;

      engine.render(frameParams);
      rafId = window.requestAnimationFrame(tick);
    };

    const ensureLoop = () => {
      if (rafId !== null || isPaused() || !worldRef.current) return;
      lastTickMs = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };

    const onScroll = () => {
      lastScrollActivityMs = performance.now();
      targetScrollOffset = getNormalizedScroll();
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (blastRunning || modalBlocked) return;
      tapX = Math.max(0.02, Math.min(0.98, ev.clientX / Math.max(1, cachedVw)));
      tapY = Math.max(0.02, Math.min(0.98, ev.clientY / Math.max(1, cachedVh)));
      lastTapMs = performance.now();
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (ev.pointerType !== 'mouse') return;
      targetParallaxX = Math.max(-1, Math.min(1, (ev.clientX / Math.max(1, cachedVw) - 0.5) * 2));
      targetParallaxY = Math.max(-1, Math.min(1, (ev.clientY / Math.max(1, cachedVh) - 0.5) * 2));
    };

    const onDeviceOrientation = (ev: DeviceOrientationEvent) => {
      if (typeof ev.gamma === 'number' && Number.isFinite(ev.gamma)) {
        targetParallaxX = Math.max(-1, Math.min(1, ev.gamma / 32));
      }
      if (typeof ev.beta === 'number' && Number.isFinite(ev.beta)) {
        targetParallaxY = Math.max(-1, Math.min(1, (ev.beta - 42) / 36));
      }
    };

    const onVisibilityChange = () => {
      hidden = document.hidden;
      if (hidden) {
        stopLoop();
      } else {
        startedAtMs = performance.now() - frameParams.timeSec * 1000;
        smoothScrollOffset = getNormalizedScroll();
        targetScrollOffset = smoothScrollOffset;
        scrollVelY = 0;
        ensureLoop();
      }
    };

    const syncModalState = () => {
      const nextBlocked = isAmbientOverlayBlocked();
      if (nextBlocked === modalBlocked) return;
      modalBlocked = nextBlocked;
      if (modalBlocked) {
        stopLoop();
      } else {
        startedAtMs = performance.now() - frameParams.timeSec * 1000;
        smoothScrollOffset = getNormalizedScroll();
        targetScrollOffset = smoothScrollOffset;
        scrollVelY = 0;
        ensureLoop();
      }
    };

    let bodyObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined' && document.body) {
      bodyObserver = new MutationObserver(syncModalState);
      bodyObserver.observe(document.body, {
        attributes: true,
        attributeFilter: [
          'data-np-app-modal-open',
          'data-np-full-view-open',
          'data-np-owner-tool-open',
        ],
      });
    }

    const unsubBlast = subscribeWorldBlastSnapshot((snap) => {
      const nextRunning =
        snap.phase === 'buildup' || snap.phase === 'opaque-peak' || snap.phase === 'reveal';
      blastRunning = nextRunning;
      if (blastRunning) {
        stopLoop();
        engine.clear();
      } else {
        smoothScrollOffset = getNormalizedScroll();
        targetScrollOffset = smoothScrollOffset;
        scrollVelY = 0;
        ensureLoop();
      }
    });

    window.addEventListener('resize', handleResize, { passive: true });
    window.addEventListener('orientationchange', handleOrientation, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('deviceorientation', onDeviceOrientation, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);

    ensureLoop();

    return () => {
      if (resizeDebounceTimer !== null) window.clearTimeout(resizeDebounceTimer);
      stopLoop();
      bodyObserver?.disconnect();
      unsubBlast();
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleOrientation);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('deviceorientation', onDeviceOrientation);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      engine.clear();
      engine.dispose();
    };
  }, [isVisible]);

  if (!isVisible) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="world-ambient-gpu-stage"
      className="fixed inset-0 w-full h-full z-[26] pointer-events-none select-none"
      style={{ contain: 'strict' }}
    />
  );
};
