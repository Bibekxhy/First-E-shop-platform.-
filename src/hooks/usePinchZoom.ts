import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

export interface UsePinchZoomOptions {
  /** Maximum zoom factor (default: 4.5). */
  maxScale?: number;
  /** Zoom level applied on double-tap / single-tap zoom toggle (default: 2.5). */
  doubleTapScale?: number;
  /** Pinch sensitivity exponent (>1 feels faster and more effortless on mobile, default: 1.18). */
  pinchGain?: number;
  /** Whether to enable wheel zoom on desktop/trackpad (default: true). */
  enableWheel?: boolean;
  /** Whether to enable 1-finger swipe callbacks when at 1x zoom (default: true). */
  enableHorizontalSwipe?: boolean;
  /** Whether single-tap triggers `onSingleTap` immediately (no 300ms double-tap wait when at 1x). */
  preferSingleTapAt1x?: boolean;
  /** Called on 1-finger swipe left/right at 1x zoom. */
  onSwipe?: (direction: -1 | 1) => void;
  /** Called on a clean tap when `preferSingleTapAt1x` is true (at 1x). */
  onSingleTap?: (clientX: number, clientY: number) => void;
  /** Called immediately when a 2-finger pinch or drag begins (useful to cancel long-press timers). */
  onGestureStart?: () => void;
  /** Change this key (e.g. product id or frame index) to reset zoom immediately. */
  resetKey?: string | number;
}

interface RectCache {
  left: number;
  top: number;
  width: number;
  height: number;
}

const SNAP_EASE = 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)';
const WHEEL_EASE = 'transform 130ms cubic-bezier(0.22, 1, 0.36, 1)';
const ZOOM_THRESHOLD = 1.04;
const MIN_RUBBER_SCALE = 0.85;
const RUBBER_OVER_MAX = 0.7;

const rubberBand = (val: number, min: number, max: number): number => {
  if (val < min) {
    const over = min - val;
    return Math.max(MIN_RUBBER_SCALE, min - over * 0.32);
  }
  if (val > max) {
    const over = val - max;
    return max + (RUBBER_OVER_MAX * over) / (over + RUBBER_OVER_MAX * 2.2);
  }
  return val;
};

/**
 * 120fps GPU-composited pinch-zoom, focal pan, momentum inertia, trackpad pinch,
 * mouse wheel, and double-tap engine.
 *
 * Updates `contentRef.current.style.transform` directly inside `requestAnimationFrame`
 * so active pinch/pan gestures cause ZERO React re-renders and ZERO layout thrashing.
 */
export function usePinchZoom<
  StageEl extends HTMLElement = HTMLDivElement,
  ContentEl extends HTMLElement = HTMLDivElement
>(options: UsePinchZoomOptions = {}) {
  const {
    maxScale = 4.5,
    doubleTapScale = 2.5,
    pinchGain = 1.18,
    enableWheel = true,
    enableHorizontalSwipe = true,
    preferSingleTapAt1x = false,
    onSwipe,
    onSingleTap,
    onGestureStart,
    resetKey
  } = options;

  const stageNodeRef = useRef<StageEl | null>(null);
  const [stageNode, setStageNode] = useState<StageEl | null>(null);
  const stageRef = useCallback((node: StageEl | null) => {
    stageNodeRef.current = node;
    setStageNode(node);
  }, []);
  const contentRef = useRef<ContentEl | null>(null);
  const zoomLabelRef = useRef<HTMLElement | null>(null);

  // Lightweight React state synced ONLY when crossing 1x <-> zoomed or on gesture settle
  const [zoom, setZoom] = useState<number>(1);
  const [isZoomed, setIsZoomed] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  // Live mutable physics state (never triggers re-renders mid-gesture)
  const scaleRef = useRef<number>(1);
  const panRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const isZoomedRef = useRef<boolean>(false);
  const isInteractingRef = useRef<boolean>(false);
  const stageRectRef = useRef<RectCache | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const inertiaRafRef = useRef<number | null>(null);
  const wheelSettleTimerRef = useRef<number | null>(null);
  const settleTimerRef = useRef<number | null>(null);
  const suppressClickUntilRef = useRef<number>(0);

  // Keep latest callbacks/options in a ref so native listeners stay bound once
  const optRef = useRef({
    maxScale,
    doubleTapScale,
    pinchGain,
    enableWheel,
    enableHorizontalSwipe,
    preferSingleTapAt1x,
    onSwipe,
    onSingleTap,
    onGestureStart
  });
  optRef.current = {
    maxScale,
    doubleTapScale,
    pinchGain,
    enableWheel,
    enableHorizontalSwipe,
    preferSingleTapAt1x,
    onSwipe,
    onSingleTap,
    onGestureStart
  };

  const measureStage = useCallback((): RectCache => {
    const el = stageNodeRef.current;
    if (!el) return { left: 0, top: 0, width: 1, height: 1 };
    const r = el.getBoundingClientRect();
    const cached: RectCache = {
      left: r.left,
      top: r.top,
      width: Math.max(1, r.width),
      height: Math.max(1, r.height)
    };
    stageRectRef.current = cached;
    return cached;
  }, []);

  const getRect = useCallback((): RectCache => {
    return stageRectRef.current || measureStage();
  }, [measureStage]);

  const clampPan = useCallback(
    (x: number, y: number, s: number, rect?: RectCache): { x: number; y: number } => {
      if (s <= ZOOM_THRESHOLD) return { x: 0, y: 0 };
      const r = rect || getRect();
      const maxPanX = Math.max(0, (r.width * (s - 1)) / 2);
      const maxPanY = Math.max(0, (r.height * (s - 1)) / 2);
      return {
        x: Math.max(-maxPanX, Math.min(maxPanX, x)),
        y: Math.max(-maxPanY, Math.min(maxPanY, y))
      };
    },
    [getRect]
  );

  const stopInertia = useCallback(() => {
    if (inertiaRafRef.current !== null) {
      window.cancelAnimationFrame(inertiaRafRef.current);
      inertiaRafRef.current = null;
    }
  }, []);

  const applyTransformNow = useCallback((transition: string = 'none') => {
    const el = contentRef.current;
    const s = scaleRef.current;
    const { x, y } = panRef.current;
    if (el) {
      el.style.transition = transition;
      if (s === 1 && x === 0 && y === 0) {
        el.style.transform = 'translate3d(0px, 0px, 0px) scale3d(1, 1, 1)';
      } else {
        el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0px) scale3d(${s.toFixed(4)}, ${s.toFixed(4)}, 1)`;
      }
    }
    if (zoomLabelRef.current) {
      zoomLabelRef.current.textContent = `${Math.round(Math.max(1, s) * 100)}%`;
    }
    const nextIsZoomed = s > ZOOM_THRESHOLD;
    if (nextIsZoomed !== isZoomedRef.current) {
      isZoomedRef.current = nextIsZoomed;
      setIsZoomed(nextIsZoomed);
    }
  }, []);

  const scheduleRender = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      applyTransformNow('none');
    });
  }, [applyTransformNow]);

  const flushRender = useCallback(
    (transition: string = 'none', syncReactState: boolean = false) => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      applyTransformNow(transition);
      if (syncReactState) {
        const clamped = Math.max(1, Math.min(optRef.current.maxScale, scaleRef.current));
        setZoom(clamped <= ZOOM_THRESHOLD ? 1 : Number(clamped.toFixed(2)));
        const nextIsZoomed = clamped > ZOOM_THRESHOLD;
        isZoomedRef.current = nextIsZoomed;
        setIsZoomed(nextIsZoomed);
      }
    },
    [applyTransformNow]
  );

  const resetZoom = useCallback(
    (animate: boolean = true) => {
      stopInertia();
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
      scaleRef.current = 1;
      panRef.current = { x: 0, y: 0 };
      flushRender(animate ? SNAP_EASE : 'none', true);
    },
    [flushRender, stopInertia]
  );

  const zoomToPoint = useCallback(
    (
      targetScaleRaw: number,
      clientX: number,
      clientY: number,
      animate: boolean = true,
      ease: string = SNAP_EASE
    ) => {
      stopInertia();
      const rect = measureStage();
      const s0 = Math.max(1, scaleRef.current);
      const s1 = Math.min(optRef.current.maxScale, Math.max(1, targetScaleRaw));
      if (s1 <= ZOOM_THRESHOLD) {
        scaleRef.current = 1;
        panRef.current = { x: 0, y: 0 };
        flushRender(animate ? ease : 'none', true);
        return;
      }
      const focalX = clientX - (rect.left + rect.width / 2);
      const focalY = clientY - (rect.top + rect.height / 2);
      const p0 = panRef.current;
      const ratio = s1 / s0;
      const nextPan = clampPan(
        focalX - (focalX - p0.x) * ratio,
        focalY - (focalY - p0.y) * ratio,
        s1,
        rect
      );
      scaleRef.current = s1;
      panRef.current = nextPan;
      flushRender(animate ? ease : 'none', true);
    },
    [clampPan, flushRender, measureStage, stopInertia]
  );

  const zoomIn = useCallback(() => {
    const rect = measureStage();
    const cur = scaleRef.current;
    const next = Math.min(optRef.current.maxScale, Number((cur * 1.45).toFixed(2)));
    zoomToPoint(
      next < cur + 0.45 ? Math.min(optRef.current.maxScale, +(cur + 0.5).toFixed(2)) : next,
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
      true
    );
  }, [measureStage, zoomToPoint]);

  const zoomOut = useCallback(() => {
    const rect = measureStage();
    const cur = scaleRef.current;
    const next = Math.max(1, Number((cur / 1.45).toFixed(2)));
    zoomToPoint(
      next <= 1.12 ? 1 : next,
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
      true
    );
  }, [measureStage, zoomToPoint]);

  // Reset immediately when product / frame changes
  const prevResetKeyRef = useRef(resetKey);
  useEffect(() => {
    if (prevResetKeyRef.current !== resetKey) {
      prevResetKeyRef.current = resetKey;
      resetZoom(false);
    }
  }, [resetKey, resetZoom]);

  // Bind native high-frequency touch, gesture, wheel, and mouse listeners directly to stageNode
  useEffect(() => {
    const stage = stageNode;
    if (!stage) return;

    let pinchState: {
      startDist: number;
      startScale: number;
      startPan: { x: number; y: number };
      startMid: { x: number; y: number };
      lastScale: number;
      lastTime: number;
      scaleVel: number;
    } | null = null;

    let panState: {
      startX: number;
      startY: number;
      startPanX: number;
      startPanY: number;
      lastX: number;
      lastY: number;
      lastTime: number;
      vx: number;
      vy: number;
      moved: boolean;
      lockedSwipe: boolean;
    } | null = null;

    let mouseDrag: {
      startX: number;
      startY: number;
      startPanX: number;
      startPanY: number;
      moved: boolean;
    } | null = null;

    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    let gestureBaseScale = 1;

    const getMid = (t1: Touch, t2: Touch, rect: RectCache) => ({
      x: (t1.clientX + t2.clientX) / 2 - (rect.left + rect.width / 2),
      y: (t1.clientY + t2.clientY) / 2 - (rect.top + rect.height / 2)
    });

    const startInertia = (initVx: number, initVy: number) => {
      stopInertia();
      const speed = Math.hypot(initVx, initVy);
      if (speed < 0.12 || scaleRef.current <= ZOOM_THRESHOLD) return;
      let vx = Math.max(-2.8, Math.min(2.8, initVx));
      let vy = Math.max(-2.8, Math.min(2.8, initVy));
      let lastTs = performance.now();
      const rect = getRect();

      const step = (now: number) => {
        const dt = Math.min(32, Math.max(4, now - lastTs));
        lastTs = now;
        const decay = Math.pow(0.915, dt / 16.67);
        vx *= decay;
        vy *= decay;

        const prevX = panRef.current.x;
        const prevY = panRef.current.y;
        const next = clampPan(prevX + vx * dt, prevY + vy * dt, scaleRef.current, rect);
        panRef.current = next;
        applyTransformNow('none');

        const hitX = Math.abs(next.x - prevX) < 0.05;
        const hitY = Math.abs(next.y - prevY) < 0.05;
        if (hitX) vx = 0;
        if (hitY) vy = 0;

        if (Math.hypot(vx, vy) > 0.03) {
          inertiaRafRef.current = window.requestAnimationFrame(step);
        } else {
          inertiaRafRef.current = null;
        }
      };

      inertiaRafRef.current = window.requestAnimationFrame(step);
    };

    const onTouchStart = (e: TouchEvent) => {
      // Ignore touches originating on overlay buttons (prev/next, zoom buttons, dots)
      const target = e.target as Element | null;
      if (target && target.closest('button, a, input, [data-no-pinch="true"]')) {
        return;
      }

      stopInertia();
      const rect = measureStage();

      if (e.touches.length === 2) {
        // Instantly seize 2-finger pinch before browser can hijack for page zoom/scroll
        if (e.cancelable) e.preventDefault();
        optRef.current.onGestureStart?.();
        suppressClickUntilRef.current = performance.now() + 450;
        isInteractingRef.current = true;
        setIsDragging(true);

        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = Math.max(8, Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY));
        const startScale = Math.max(1, scaleRef.current);
        pinchState = {
          startDist: dist,
          startScale,
          startPan: { ...panRef.current },
          startMid: getMid(t1, t2, rect),
          lastScale: startScale,
          lastTime: performance.now(),
          scaleVel: 0
        };
        panState = null;
        return;
      }

      if (e.touches.length === 1) {
        const t = e.touches[0];
        const now = performance.now();
        panState = {
          startX: t.clientX,
          startY: t.clientY,
          startPanX: panRef.current.x,
          startPanY: panRef.current.y,
          lastX: t.clientX,
          lastY: t.clientY,
          lastTime: now,
          vx: 0,
          vy: 0,
          moved: false,
          lockedSwipe: false
        };
        if (scaleRef.current > ZOOM_THRESHOLD) {
          isInteractingRef.current = true;
          setIsDragging(true);
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        if (e.cancelable) e.preventDefault();
        const rect = getRect();
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const curDist = Math.max(8, Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY));

        if (!pinchState) {
          optRef.current.onGestureStart?.();
          isInteractingRef.current = true;
          setIsDragging(true);
          const startScale = Math.max(1, scaleRef.current);
          pinchState = {
            startDist: curDist,
            startScale,
            startPan: { ...panRef.current },
            startMid: getMid(t1, t2, rect),
            lastScale: startScale,
            lastTime: performance.now(),
            scaleVel: 0
          };
          panState = null;
        }

        const ps = pinchState;
        const rawRatio = curDist / ps.startDist;
        const boostedRatio = Math.pow(rawRatio, optRef.current.pinchGain);
        const unclamped = ps.startScale * boostedRatio;
        const nextScale = rubberBand(unclamped, 1, optRef.current.maxScale);

        const now = performance.now();
        const dt = Math.max(4, now - ps.lastTime);
        const instVel = (nextScale - ps.lastScale) / dt;
        ps.scaleVel = ps.scaleVel * 0.6 + instVel * 0.4;
        ps.lastScale = nextScale;
        ps.lastTime = now;

        const mid = getMid(t1, t2, rect);
        const effRatio = nextScale / ps.startScale;
        const rawX = mid.x - (ps.startMid.x - ps.startPan.x) * effRatio;
        const rawY = mid.y - (ps.startMid.y - ps.startPan.y) * effRatio;

        scaleRef.current = nextScale;
        if (nextScale <= 1) {
          // Slight damped follow when rubber-banding below 1x so it feels alive
          panRef.current = { x: rawX * 0.25, y: rawY * 0.25 };
        } else {
          const maxPanX = (rect.width * (nextScale - 1)) / 2;
          const maxPanY = (rect.height * (nextScale - 1)) / 2;
          // Soft elastic resistance past edges during active pinch
          const clampElastic = (val: number, max: number) => {
            if (val > max) return max + (val - max) * 0.28;
            if (val < -max) return -max + (val + max) * 0.28;
            return val;
          };
          panRef.current = {
            x: clampElastic(rawX, maxPanX),
            y: clampElastic(rawY, maxPanY)
          };
        }

        suppressClickUntilRef.current = now + 450;
        scheduleRender();
        return;
      }

      if (e.touches.length === 1 && panState) {
        const t = e.touches[0];
        const dx = t.clientX - panState.startX;
        const dy = t.clientY - panState.startY;
        if (!panState.moved && Math.hypot(dx, dy) > 6) {
          panState.moved = true;
          optRef.current.onGestureStart?.();
        }

        if (scaleRef.current > ZOOM_THRESHOLD) {
          if (e.cancelable) e.preventDefault();
          const now = performance.now();
          const dt = Math.max(4, now - panState.lastTime);
          const stepVx = (t.clientX - panState.lastX) / dt;
          const stepVy = (t.clientY - panState.lastY) / dt;
          panState.vx = panState.vx * 0.55 + stepVx * 0.45;
          panState.vy = panState.vy * 0.55 + stepVy * 0.45;
          panState.lastX = t.clientX;
          panState.lastY = t.clientY;
          panState.lastTime = now;

          const rect = getRect();
          panRef.current = clampPan(
            panState.startPanX + dx,
            panState.startPanY + dy,
            scaleRef.current,
            rect
          );
          suppressClickUntilRef.current = now + 350;
          scheduleRender();
        } else if (
          optRef.current.enableHorizontalSwipe &&
          Math.abs(dx) > Math.abs(dy) * 1.15 &&
          Math.abs(dx) > 12
        ) {
          panState.lockedSwipe = true;
          if (e.cancelable) e.preventDefault();
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      // One finger lifted after 2-finger pinch -> hand off seamlessly to 1-finger pan
      if (e.touches.length === 1 && pinchState) {
        const releasedScale = scaleRef.current;
        const wasPinchingOutFast = pinchState.scaleVel < -0.0018 && releasedScale < 1.2;
        pinchState = null;

        if (releasedScale <= 1.06 || wasPinchingOutFast) {
          scaleRef.current = 1;
          panRef.current = { x: 0, y: 0 };
          flushRender(SNAP_EASE, true);
          panState = null;
          return;
        }

        if (releasedScale > optRef.current.maxScale) {
          scaleRef.current = optRef.current.maxScale;
        }
        const rect = getRect();
        panRef.current = clampPan(panRef.current.x, panRef.current.y, scaleRef.current, rect);
        flushRender('none', true);

        const t = e.touches[0];
        const now = performance.now();
        panState = {
          startX: t.clientX,
          startY: t.clientY,
          startPanX: panRef.current.x,
          startPanY: panRef.current.y,
          lastX: t.clientX,
          lastY: t.clientY,
          lastTime: now,
          vx: 0,
          vy: 0,
          moved: true,
          lockedSwipe: false
        };
        return;
      }

      if (e.touches.length === 0) {
        const endedPinch = pinchState;
        const endedPan = panState;
        pinchState = null;
        panState = null;
        isInteractingRef.current = false;
        setIsDragging(false);

        // Settle scale & pan bounds cleanly with spring animation if elastic
        if (endedPinch) {
          const fastOut = endedPinch.scaleVel < -0.0018 && scaleRef.current < 1.18;
          if (scaleRef.current <= 1.08 || fastOut) {
            scaleRef.current = 1;
            panRef.current = { x: 0, y: 0 };
            flushRender(SNAP_EASE, true);
          } else {
            const clampedScale = Math.min(optRef.current.maxScale, scaleRef.current);
            const rect = getRect();
            const clampedPan = clampPan(panRef.current.x, panRef.current.y, clampedScale, rect);
            const needsSnap =
              Math.abs(clampedScale - scaleRef.current) > 0.002 ||
              Math.abs(clampedPan.x - panRef.current.x) > 0.5 ||
              Math.abs(clampedPan.y - panRef.current.y) > 0.5;
            scaleRef.current = clampedScale;
            panRef.current = clampedPan;
            flushRender(needsSnap ? SNAP_EASE : 'none', true);
          }
          return;
        }

        if (endedPan) {
          if (scaleRef.current > ZOOM_THRESHOLD) {
            // Apply momentum inertia if user flicked while zoomed
            if (endedPan.moved && performance.now() - endedPan.lastTime < 90) {
              startInertia(endedPan.vx, endedPan.vy);
            } else {
              const rect = getRect();
              panRef.current = clampPan(panRef.current.x, panRef.current.y, scaleRef.current, rect);
              flushRender('none', true);
            }
            return;
          }

          // Horizontal swipe at 1x -> next/prev angle
          if (
            optRef.current.enableHorizontalSwipe &&
            optRef.current.onSwipe &&
            e.changedTouches.length === 1
          ) {
            const ct = e.changedTouches[0];
            const dx = ct.clientX - endedPan.startX;
            const dy = ct.clientY - endedPan.startY;
            if (Math.abs(dx) > 38 && Math.abs(dx) > Math.abs(dy) * 1.15) {
              suppressClickUntilRef.current = performance.now() + 350;
              optRef.current.onSwipe(dx < 0 ? 1 : -1);
              return;
            }
          }
        }
      }
    };

    // Safari / WebKit native gesture events (prevents browser page zoom on iOS & macOS trackpad)
    const onGestureStart = (e: Event) => {
      if (e.cancelable) e.preventDefault();
      gestureBaseScale = Math.max(1, scaleRef.current);
      measureStage();
    };
    const onGestureChange = (e: Event) => {
      if (e.cancelable) e.preventDefault();
      if (pinchState) return; // Touch handler already tracks fingers directly
      const ge = e as Event & { scale?: number; clientX?: number; clientY?: number };
      const gScale = Number(ge.scale ?? 1);
      if (!Number.isFinite(gScale) || gScale <= 0) return;
      const rect = getRect();
      const cx = Number.isFinite(ge.clientX) ? (ge.clientX as number) : rect.left + rect.width / 2;
      const cy = Number.isFinite(ge.clientY) ? (ge.clientY as number) : rect.top + rect.height / 2;
      const next = Math.min(
        optRef.current.maxScale,
        Math.max(1, gestureBaseScale * Math.pow(gScale, optRef.current.pinchGain))
      );
      zoomToPoint(next, cx, cy, false);
    };

    // Wheel & laptop trackpad pinch (ctrlKey + wheel)
    const onWheel = (e: WheelEvent) => {
      if (!optRef.current.enableWheel) return;
      if (e.cancelable) e.preventDefault();
      stopInertia();
      const rect = measureStage();

      const normY =
        e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 120 : e.deltaY;

      const s0 = Math.max(1, scaleRef.current);
      // Trackpad pinch (ctrlKey) uses smooth exponential scale; mouse wheel uses crisp step factor
      const factor = e.ctrlKey
        ? Math.exp(-normY * 0.015)
        : Math.exp(-Math.max(-140, Math.min(140, normY)) * 0.0032);
      const s1 = Math.min(optRef.current.maxScale, Math.max(1, s0 * factor));

      if (s1 <= ZOOM_THRESHOLD) {
        scaleRef.current = 1;
        panRef.current = { x: 0, y: 0 };
      } else {
        const focalX = e.clientX - (rect.left + rect.width / 2);
        const focalY = e.clientY - (rect.top + rect.height / 2);
        const ratio = s1 / s0;
        panRef.current = clampPan(
          focalX - (focalX - panRef.current.x) * ratio,
          focalY - (focalY - panRef.current.y) * ratio,
          s1,
          rect
        );
        scaleRef.current = s1;
      }

      if (e.ctrlKey) {
        scheduleRender();
      } else {
        flushRender(WHEEL_EASE, false);
      }

      if (wheelSettleTimerRef.current !== null) {
        window.clearTimeout(wheelSettleTimerRef.current);
      }
      wheelSettleTimerRef.current = window.setTimeout(() => {
        wheelSettleTimerRef.current = null;
        flushRender('none', true);
      }, 120);
    };

    // Desktop mouse drag panning when zoomed
    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const target = e.target as Element | null;
      if (target && target.closest('button, a, input, [data-no-pinch="true"]')) {
        return;
      }
      if (scaleRef.current <= ZOOM_THRESHOLD) return;
      stopInertia();
      measureStage();
      isInteractingRef.current = true;
      setIsDragging(true);
      mouseDrag = {
        startX: e.clientX,
        startY: e.clientY,
        startPanX: panRef.current.x,
        startPanY: panRef.current.y,
        moved: false
      };
    };

    const onWindowMouseMove = (e: MouseEvent) => {
      if (!mouseDrag) return;
      const dx = e.clientX - mouseDrag.startX;
      const dy = e.clientY - mouseDrag.startY;
      if (!mouseDrag.moved && Math.hypot(dx, dy) > 4) {
        mouseDrag.moved = true;
        optRef.current.onGestureStart?.();
      }
      const rect = getRect();
      panRef.current = clampPan(
        mouseDrag.startPanX + dx,
        mouseDrag.startPanY + dy,
        scaleRef.current,
        rect
      );
      scheduleRender();
    };

    const onWindowMouseUp = () => {
      if (!mouseDrag) return;
      if (mouseDrag.moved) {
        suppressClickUntilRef.current = performance.now() + 260;
      }
      mouseDrag = null;
      isInteractingRef.current = false;
      setIsDragging(false);
    };

    // Click / Double-tap handling (clean separation from drag/pinch/swipe)
    const onClick = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target && target.closest('button, a, input, [data-no-pinch="true"]')) {
        return;
      }
      if (performance.now() < suppressClickUntilRef.current) {
        return;
      }

      if (optRef.current.preferSingleTapAt1x && scaleRef.current <= ZOOM_THRESHOLD && optRef.current.onSingleTap) {
        optRef.current.onSingleTap(e.clientX, e.clientY);
        return;
      }

      const now = performance.now();
      const nearLast = Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) < 42;
      if (now - lastTapTime < 300 && nearLast) {
        lastTapTime = 0;
        if (scaleRef.current > ZOOM_THRESHOLD) {
          resetZoom(true);
        } else {
          zoomToPoint(optRef.current.doubleTapScale, e.clientX, e.clientY, true);
        }
        return;
      }

      lastTapTime = now;
      lastTapX = e.clientX;
      lastTapY = e.clientY;

      if (optRef.current.onSingleTap && optRef.current.preferSingleTapAt1x && scaleRef.current > ZOOM_THRESHOLD) {
        // When zoomed in and single-tap-at-1x mode is active, double-tap still resets cleanly
        return;
      }
    };

    stage.addEventListener('touchstart', onTouchStart, { passive: false });
    stage.addEventListener('touchmove', onTouchMove, { passive: false });
    stage.addEventListener('touchend', onTouchEnd, { passive: true });
    stage.addEventListener('touchcancel', onTouchEnd, { passive: true });
    stage.addEventListener('gesturestart', onGestureStart, { passive: false });
    stage.addEventListener('gesturechange', onGestureChange, { passive: false });
    stage.addEventListener('wheel', onWheel, { passive: false });
    stage.addEventListener('mousedown', onMouseDown);
    stage.addEventListener('click', onClick);
    window.addEventListener('mousemove', onWindowMouseMove);
    window.addEventListener('mouseup', onWindowMouseUp);

    return () => {
      stage.removeEventListener('touchstart', onTouchStart);
      stage.removeEventListener('touchmove', onTouchMove);
      stage.removeEventListener('touchend', onTouchEnd);
      stage.removeEventListener('touchcancel', onTouchEnd);
      stage.removeEventListener('gesturestart', onGestureStart);
      stage.removeEventListener('gesturechange', onGestureChange);
      stage.removeEventListener('wheel', onWheel);
      stage.removeEventListener('mousedown', onMouseDown);
      stage.removeEventListener('click', onClick);
      window.removeEventListener('mousemove', onWindowMouseMove);
      window.removeEventListener('mouseup', onWindowMouseUp);
      if (rafIdRef.current !== null) window.cancelAnimationFrame(rafIdRef.current);
      if (inertiaRafRef.current !== null) window.cancelAnimationFrame(inertiaRafRef.current);
      if (wheelSettleTimerRef.current !== null) window.clearTimeout(wheelSettleTimerRef.current);
      if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
    };
  }, [stageNode, applyTransformNow, clampPan, flushRender, getRect, measureStage, resetZoom, scheduleRender, stopInertia, zoomToPoint]);

  const contentStyle: React.CSSProperties = {
    transformOrigin: 'center center',
    willChange: 'transform',
    backfaceVisibility: 'hidden',
    WebkitBackfaceVisibility: 'hidden'
  };

  return {
    stageRef,
    contentRef,
    zoomLabelRef,
    zoom,
    isZoomed,
    isDragging,
    scaleRef,
    contentStyle,
    zoomIn,
    zoomOut,
    resetZoom,
    zoomToPoint
  };
}
