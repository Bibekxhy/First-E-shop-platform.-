import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clampGridColumns,
  computePinchTransformOrigin,
  evaluateTouchPinchStep,
  evaluateTrackpadPinchStep,
  type GridColumnCount,
  type PinchFocalPoint
} from '../utils/galleryPinchMath';

export interface GalleryPinchCommitMeta {
  isSyntheticCenter?: boolean;
}

export interface GalleryPinchOptions<T extends HTMLElement = HTMLElement> {
  columns: number;
  onColumnsChange: (nextCols: GridColumnCount) => void;
  enabled?: boolean;
  reducedMotion?: boolean;
  /** When false (e.g. homepage guest mode or Close Grid Pop-up), pinch switches columns silently with zero HUD pop-up */
  showHudEnabled?: boolean;
  onPinchStart?: (focalPoint: PinchFocalPoint, container: T, meta?: GalleryPinchCommitMeta) => void;
  onBeforeColumnChange?: (
    focalPoint: PinchFocalPoint,
    container: T,
    meta?: GalleryPinchCommitMeta
  ) => void;
  onPinchEnd?: () => void;
  getHudDurationMs?: (nextCols: GridColumnCount) => number;
}

const touchPairDistance = (a: Touch, b: Touch): number =>
  Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

const touchPairMidpoint = (a: Touch, b: Touch): PinchFocalPoint => ({
  clientX: (a.clientX + b.clientX) / 2,
  clientY: (a.clientY + b.clientY) / 2
});

export function useGalleryPinchGrid<T extends HTMLElement>({
  columns,
  onColumnsChange,
  enabled = true,
  reducedMotion = false,
  showHudEnabled = true,
  onPinchStart,
  onBeforeColumnChange,
  onPinchEnd,
  getHudDurationMs
}: GalleryPinchOptions<T>) {
  const gridContainerRef = useRef<T | null>(null);
  const [gridNode, setGridNode] = useState<T | null>(null);
  const setGridContainerRef = useCallback((node: T | null) => {
    gridContainerRef.current = node;
    setGridNode(node);
  }, []);
  const [isPinching, setIsPinching] = useState(false);
  const [previewScale, setPreviewScale] = useState(1);
  const [previewOrigin, setPreviewOrigin] = useState('center top');
  const [hudVisible, setHudVisible] = useState(false);
  const [hudColumns, setHudColumns] = useState<GridColumnCount>(() => clampGridColumns(columns));

  const liveRef = useRef({
    columns: clampGridColumns(columns),
    onColumnsChange,
    enabled,
    reducedMotion,
    showHudEnabled,
    onPinchStart,
    onBeforeColumnChange,
    onPinchEnd,
    getHudDurationMs
  });
  liveRef.current = {
    columns: clampGridColumns(columns),
    onColumnsChange,
    enabled,
    reducedMotion,
    showHudEnabled,
    onPinchStart,
    onBeforeColumnChange,
    onPinchEnd,
    getHudDurationMs
  };

  const syncPreviewOrigin = useCallback((focalPoint: PinchFocalPoint) => {
    const el = gridContainerRef.current;
    if (!el) return;
    const origin = computePinchTransformOrigin(focalPoint, el.getBoundingClientRect());
    el.style.transformOrigin = origin;
    setPreviewOrigin(origin);
  }, []);

  useEffect(() => {
    setHudColumns(clampGridColumns(columns));
  }, [columns]);

  useEffect(() => {
    if (!showHudEnabled) {
      setHudVisible(false);
    }
  }, [showHudEnabled]);

  useEffect(() => {
    const el = gridNode ?? gridContainerRef.current;
    if (!el) return;

    let pinchActive = false;
    let wheelPinchActive = false;
    let gesturePinchActive = false;
    let anchorDistance = 0;
    let lastStepAt = 0;
    let suppressClickUntil = 0;
    let wheelDeltaAccum = 0;
    let wheelSettleTimer: number | null = null;
    let hudHideTimer: number | null = null;
    let pinchDatasetClearTimer: number | null = null;
    let gestureLastScale = 1;
    let pendingScale = 1;
    let scaleRafId: number | null = null;

    const applyDomPreviewScale = (nextScale: number, immediate: boolean = false) => {
      pendingScale = liveRef.current.reducedMotion ? 1 : nextScale;
      if (immediate) {
        if (scaleRafId !== null) {
          window.cancelAnimationFrame(scaleRafId);
          scaleRafId = null;
        }
        el.style.transform =
          pendingScale !== 1 ? `scale3d(${pendingScale.toFixed(4)}, ${pendingScale.toFixed(4)}, 1)` : '';
        return;
      }
      if (scaleRafId !== null) return;
      scaleRafId = window.requestAnimationFrame(() => {
        scaleRafId = null;
        el.style.transform =
          pendingScale !== 1 ? `scale3d(${pendingScale.toFixed(4)}, ${pendingScale.toFixed(4)}, 1)` : '';
      });
    };

    const showHud = (cols: GridColumnCount) => {
      if (!liveRef.current.showHudEnabled) return;
      setHudColumns(cols);
      setHudVisible(true);
      if (hudHideTimer !== null) window.clearTimeout(hudHideTimer);
      const durationMs = liveRef.current.getHudDurationMs?.(cols) ?? 950;
      hudHideTimer = window.setTimeout(() => {
        setHudVisible(false);
        hudHideTimer = null;
      }, durationMs);
    };

    const markPinchActive = (active: boolean) => {
      if (pinchDatasetClearTimer !== null) {
        window.clearTimeout(pinchDatasetClearTimer);
        pinchDatasetClearTimer = null;
      }
      if (active) {
        el.dataset.pinchActive = 'true';
      } else {
        // Keep the guard slightly past finger lift so staggered 2-finger release doesn't trigger a card tap or swipe
        pinchDatasetClearTimer = window.setTimeout(() => {
          delete el.dataset.pinchActive;
          pinchDatasetClearTimer = null;
        }, 220);
      }
    };

    const isGestureAllowed = () =>
      liveRef.current.enabled && !document.body.classList.contains('overflow-hidden');

    const applyOriginFromFocal = (focalPoint: PinchFocalPoint) => {
      const origin = computePinchTransformOrigin(focalPoint, el.getBoundingClientRect());
      el.style.transformOrigin = origin;
      setPreviewOrigin(origin);
    };

    const commitColumns = (
      nextCols: GridColumnCount,
      focalPoint: PinchFocalPoint,
      meta?: GalleryPinchCommitMeta
    ) => {
      applyDomPreviewScale(1, true);
      liveRef.current.columns = nextCols;
      liveRef.current.onBeforeColumnChange?.(focalPoint, el, meta);
      liveRef.current.onColumnsChange(nextCols);
      showHud(nextCols);
      try {
        navigator.vibrate?.(8);
      } catch {
        // Vibration not supported
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (!isGestureAllowed()) return;
      if (e.touches.length === 2) {
        pinchActive = true;
        wheelPinchActive = false;
        gesturePinchActive = false;
        anchorDistance = Math.max(12, touchPairDistance(e.touches[0], e.touches[1]));
        suppressClickUntil = performance.now() + 300;
        const mid = touchPairMidpoint(e.touches[0], e.touches[1]);
        applyOriginFromFocal(mid);
        liveRef.current.onPinchStart?.(mid, el);
        markPinchActive(true);
        setIsPinching(true);
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!pinchActive) {
        if (e.touches.length === 2 && isGestureAllowed()) {
          pinchActive = true;
          wheelPinchActive = false;
          gesturePinchActive = false;
          anchorDistance = Math.max(12, touchPairDistance(e.touches[0], e.touches[1]));
          const midStart = touchPairMidpoint(e.touches[0], e.touches[1]);
          applyOriginFromFocal(midStart);
          liveRef.current.onPinchStart?.(midStart, el);
          markPinchActive(true);
          setIsPinching(true);
        } else {
          return;
        }
      }

      if (e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();

      suppressClickUntil = performance.now() + 260;
      const dist = touchPairDistance(e.touches[0], e.touches[1]);
      const mid = touchPairMidpoint(e.touches[0], e.touches[1]);
      const res = evaluateTouchPinchStep({
        currentCols: liveRef.current.columns,
        anchorDistance,
        currentDistance: dist,
        now: performance.now(),
        lastStepAt
      });

      anchorDistance = res.nextAnchorDistance;
      lastStepAt = res.nextLastStepAt;

      if (res.changed) {
        commitColumns(res.nextCols, mid);
      } else {
        applyDomPreviewScale(res.previewScale, false);
      }
    };

    const endTouchPinch = (e: TouchEvent) => {
      if (!pinchActive) return;
      if (e.touches.length === 2) {
        // Re-anchor cleanly when going from 3+ fingers back to 2 fingers
        anchorDistance = Math.max(12, touchPairDistance(e.touches[0], e.touches[1]));
        return;
      }
      if (e.touches.length > 2) return;
      pinchActive = false;
      anchorDistance = 0;
      suppressClickUntil = performance.now() + 220;
      markPinchActive(false);
      setIsPinching(false);
      applyDomPreviewScale(1, true);
      setPreviewScale(1);
      liveRef.current.onPinchEnd?.();
    };

    const onWheel = (e: WheelEvent) => {
      // Only intercept pinch-to-zoom on laptop trackpads (browsers encode trackpad pinch as ctrlKey + wheel)
      if (!e.ctrlKey) return;
      if (!isGestureAllowed()) return;
      if (e.cancelable) e.preventDefault();

      const pointerFocal: PinchFocalPoint = { clientX: e.clientX, clientY: e.clientY };
      if (!wheelPinchActive) {
        wheelPinchActive = true;
        applyOriginFromFocal(pointerFocal);
        liveRef.current.onPinchStart?.(pointerFocal, el);
      }

      markPinchActive(true);
      setIsPinching(true);

      const normalizedDeltaY =
        e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 120 : e.deltaY;
      const res = evaluateTrackpadPinchStep({
        currentCols: liveRef.current.columns,
        accumulatedDeltaY: wheelDeltaAccum,
        wheelDeltaY: normalizedDeltaY,
        now: performance.now(),
        lastStepAt
      });

      wheelDeltaAccum = res.nextAccumulatedDeltaY;
      lastStepAt = res.nextLastStepAt;

      if (res.changed) {
        commitColumns(res.nextCols, pointerFocal);
      } else {
        applyDomPreviewScale(res.previewScale, false);
      }

      if (wheelSettleTimer !== null) window.clearTimeout(wheelSettleTimer);
      wheelSettleTimer = window.setTimeout(() => {
        wheelPinchActive = false;
        wheelDeltaAccum = 0;
        markPinchActive(false);
        setIsPinching(false);
        applyDomPreviewScale(1, true);
        setPreviewScale(1);
        liveRef.current.onPinchEnd?.();
        wheelSettleTimer = null;
      }, 180);
    };

    const resolveGestureFocal = (e: Event): { focal: PinchFocalPoint; isSyntheticCenter: boolean } => {
      const ge = e as Event & { clientX?: number; clientY?: number };
      if (
        Number.isFinite(ge.clientX) &&
        Number.isFinite(ge.clientY) &&
        ((ge.clientX ?? 0) > 0 || (ge.clientY ?? 0) > 0)
      ) {
        return {
          focal: { clientX: ge.clientX as number, clientY: ge.clientY as number },
          isSyntheticCenter: false
        };
      }
      return {
        focal: {
          clientX: window.innerWidth / 2,
          clientY: window.innerHeight * 0.45
        },
        isSyntheticCenter: true
      };
    };

    // Safari / WebKit trackpad & touch gesture fallback (prevents browser viewport zoom and steps smoothly)
    const onGestureStart = (e: Event) => {
      if (!isGestureAllowed()) return;
      if (e.cancelable) e.preventDefault();
      gestureLastScale = 1;
      if (!pinchActive) {
        gesturePinchActive = true;
        const { focal, isSyntheticCenter } = resolveGestureFocal(e);
        applyOriginFromFocal(focal);
        liveRef.current.onPinchStart?.(focal, el, { isSyntheticCenter });
      }
      markPinchActive(true);
      setIsPinching(true);
    };

    const onGestureChange = (e: Event) => {
      if (!isGestureAllowed()) return;
      if (e.cancelable) e.preventDefault();
      // When touchmove already tracks 2-finger pinch actively, let touchmove handle distances directly
      if (pinchActive) return;
      const scale = Number((e as Event & { scale?: number }).scale ?? 1);
      if (!Number.isFinite(scale) || scale <= 0) return;

      const res = evaluateTouchPinchStep({
        currentCols: liveRef.current.columns,
        anchorDistance: gestureLastScale * 100,
        currentDistance: scale * 100,
        now: performance.now(),
        lastStepAt
      });

      gestureLastScale = res.nextAnchorDistance / 100;
      lastStepAt = res.nextLastStepAt;

      if (res.changed) {
        const { focal, isSyntheticCenter } = resolveGestureFocal(e);
        commitColumns(res.nextCols, focal, { isSyntheticCenter });
      } else {
        applyDomPreviewScale(res.previewScale, false);
      }
    };

    const onGestureEnd = () => {
      gestureLastScale = 1;
      if (!pinchActive) {
        gesturePinchActive = false;
        markPinchActive(false);
        setIsPinching(false);
        applyDomPreviewScale(1, true);
        setPreviewScale(1);
        liveRef.current.onPinchEnd?.();
      } else if (gesturePinchActive) {
        gesturePinchActive = false;
      }
    };

    const onClickCapture = (e: MouseEvent) => {
      if (performance.now() < suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', endTouchPinch, { passive: true });
    el.addEventListener('touchcancel', endTouchPinch, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart, { passive: false });
    el.addEventListener('gesturechange', onGestureChange, { passive: false });
    el.addEventListener('gestureend', onGestureEnd);
    el.addEventListener('click', onClickCapture, true);

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', endTouchPinch);
      el.removeEventListener('touchcancel', endTouchPinch);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
      el.removeEventListener('click', onClickCapture, true);
      delete el.dataset.pinchActive;
      el.style.transform = '';
      if (scaleRafId !== null) window.cancelAnimationFrame(scaleRafId);
      if (wheelSettleTimer !== null) window.clearTimeout(wheelSettleTimer);
      if (hudHideTimer !== null) window.clearTimeout(hudHideTimer);
      if (pinchDatasetClearTimer !== null) window.clearTimeout(pinchDatasetClearTimer);
      liveRef.current.onPinchEnd?.();
    };
  }, [gridNode]);

  return {
    gridContainerRef,
    setGridContainerRef,
    isPinching,
    previewScale,
    previewOrigin,
    syncPreviewOrigin,
    hudVisible,
    hudColumns
  };
}
