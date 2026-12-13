import { useCallback, useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';

const IGNORE_SELECTOR =
  'input, select, textarea, option, [contenteditable="true"], [data-prevent-sheet-swipe="true"]';

const hasScrollableRoomAbove = (startEl: HTMLElement | null, boundaryEl: HTMLElement): boolean => {
  let node: HTMLElement | null = startEl;
  while (node && node !== boundaryEl) {
    if (node.scrollHeight - node.clientHeight > 2 && node.scrollTop > 1) {
      const style = window.getComputedStyle(node);
      if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
        return true;
      }
    }
    node = node.parentElement;
  }
  if (boundaryEl.scrollHeight - boundaryEl.clientHeight > 2 && boundaryEl.scrollTop > 1) {
    return true;
  }
  return false;
};

const hasScrollableOverflow = (startEl: HTMLElement | null, boundaryEl: HTMLElement): boolean => {
  let node: HTMLElement | null = startEl;
  while (node && node !== boundaryEl) {
    if (node.scrollHeight - node.clientHeight > 4) {
      const style = window.getComputedStyle(node);
      if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
        return true;
      }
    }
    node = node.parentElement;
  }
  return false;
};

export interface UseSheetSwipeGestureOptions {
  /** Called when the user completes a swipe-down gesture to close the sheet/tab. */
  onClose: () => void;
  /** Disable closing/gestures (e.g. while an async save/confirm is blocking dismissal). */
  disabled?: boolean;
  /** Whether the sheet is currently mounted/open. Resets full-screen state when closed. */
  isOpen?: boolean;
  /** Allow swipe-up to expand the sheet to full screen (default: true). */
  enableExpand?: boolean;
  /** Optional external ref to the sheet dialog container; if omitted, hook creates one. */
  sheetRef?: RefObject<HTMLDivElement | null>;
}

export interface SheetSwipeGestureResult {
  sheetRef: RefObject<HTMLDivElement | null>;
  isFullScreen: boolean;
  setIsFullScreen: React.Dispatch<React.SetStateAction<boolean>>;
  toggleFullScreen: () => void;
  isDragging: boolean;
  dragY: number;
  gestureHint: 'close' | 'expand' | null;
  /** Inline style to apply to the sheet dialog container for live drag-follow transform. */
  sheetStyle: CSSProperties;
  /** Extra classes to merge onto the fixed backdrop when full-screen is active. */
  backdropFullScreenClass: string;
  /** Extra classes to merge onto the sheet dialog container when full-screen is active. */
  dialogFullScreenClass: string;
}

/**
 * Reusable vertical swipe gesture for modals, bottom sheets, tool panels, and icon tabs:
 * - Swipe down (on the grab handle/header, or when scrolled to top): live drag-follow & close.
 * - Swipe up (on the grab handle/header, or non-scrollable regions): expand to full screen.
 * - Strictly axis-locked so horizontal swipes (e.g. OwnerToolShell tool switcher) and normal
 *   vertical scrolling inside lists/forms are never interrupted.
 */
export const useSheetSwipeGesture = ({
  onClose,
  disabled = false,
  isOpen = true,
  enableExpand = true,
  sheetRef: externalRef
}: UseSheetSwipeGestureOptions): SheetSwipeGestureResult => {
  const internalRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = externalRef || internalRef;

  const [isFullScreen, setIsFullScreen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [isClosing, setIsClosing] = useState(false);
  const [gestureHint, setGestureHint] = useState<'close' | 'expand' | null>(null);

  const liveRef = useRef({ onClose, disabled, isFullScreen, enableExpand });
  liveRef.current = { onClose, disabled, isFullScreen, enableExpand };

  const closeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setIsFullScreen(false);
      setIsDragging(false);
      setDragY(0);
      setIsClosing(false);
      setGestureHint(null);
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    }
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, []);

  const toggleFullScreen = useCallback(() => {
    if (liveRef.current.disabled || !liveRef.current.enableExpand) return;
    setIsFullScreen((prev) => !prev);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const el = sheetRef.current;
    if (!el) return;

    let pointerId = -1;
    let startX = 0;
    let startY = 0;
    let lastDy = 0;
    let locked: 'x' | 'y' | null = null;
    let inDragZone = false;
    let startTarget: HTMLElement | null = null;
    let samples: Array<{ y: number; t: number }> = [];
    let suppressClick = false;
    let activeHint: 'close' | 'expand' | null = null;

    const resetDragVisuals = () => {
      setIsDragging(false);
      setDragY(0);
      if (activeHint !== null) {
        activeHint = null;
        setGestureHint(null);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (liveRef.current.disabled) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (pointerId !== -1) return;

      const target = e.target as HTMLElement | null;
      if (!target) return;

      const dragZoneEl = target.closest('[data-sheet-drag-zone="true"]');
      inDragZone = Boolean(dragZoneEl);

      // On mouse, only initiate drag from the explicit drag handle / header zone (avoid breaking text selection in body)
      if (e.pointerType === 'mouse' && !inDragZone) return;
      // Don't hijack clicks on interactive buttons inside header unless it's the grab handle itself
      if (
        inDragZone &&
        target.closest('button, a, input, select, textarea') &&
        !target.closest('[data-sheet-grab-handle="true"]')
      ) {
        return;
      }
      if (!inDragZone && target.closest(IGNORE_SELECTOR)) return;

      pointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      lastDy = 0;
      locked = null;
      startTarget = target;
      samples = [{ y: e.clientY, t: performance.now() }];
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const mx = e.clientX - startX;
      const my = e.clientY - startY;

      if (!locked) {
        if (Math.abs(mx) < 10 && Math.abs(my) < 10) return;
        // Require a clear vertical intention so horizontal tool/tab swipes are never interfered with
        if (Math.abs(my) > Math.abs(mx) * 1.3) {
          if (my > 0) {
            // Pulling DOWN: allowed anywhere in drag zone, OR in body only when scrolled to top
            if (!inDragZone && hasScrollableRoomAbove(startTarget, el)) {
              pointerId = -1;
              return;
            }
          } else {
            // Pulling UP: allowed in drag zone (or non-scrollable area) when expand is enabled and not yet full screen
            if (!liveRef.current.enableExpand || liveRef.current.isFullScreen) {
              pointerId = -1;
              return;
            }
            if (!inDragZone && hasScrollableOverflow(startTarget, el)) {
              pointerId = -1;
              return;
            }
          }
          locked = 'y';
          setIsDragging(true);
        } else {
          locked = 'x';
          pointerId = -1;
          return;
        }
      }

      if (locked !== 'y') return;

      lastDy = my;
      const now = performance.now();
      samples.push({ y: e.clientY, t: now });
      while (samples.length > 2 && now - samples[0].t > 120) samples.shift();

      if (my >= 0) {
        setDragY(my);
        const nextHint: 'close' | 'expand' | null = my >= 58 ? 'close' : null;
        if (nextHint !== activeHint) {
          activeHint = nextHint;
          setGestureHint(nextHint);
        }
      } else if (liveRef.current.enableExpand && !liveRef.current.isFullScreen) {
        // Soft rubber-band resistance upward before snapping into full screen
        const damped = Math.max(-52, my * 0.45);
        setDragY(damped);
        const nextHint: 'close' | 'expand' | null = my <= -42 ? 'expand' : null;
        if (nextHint !== activeHint) {
          activeHint = nextHint;
          setGestureHint(nextHint);
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      // Prevent browser pull-to-refresh / background bounce while actively dragging the sheet vertically
      if (locked === 'y' && e.cancelable) {
        e.preventDefault();
      }
    };

    const finish = (e: PointerEvent, cancelled = false) => {
      if (e.pointerId !== pointerId) return;
      const wasY = locked === 'y';
      pointerId = -1;
      locked = null;
      startTarget = null;

      if (!wasY) return;

      if (Math.abs(lastDy) > 10) {
        suppressClick = true;
        window.setTimeout(() => {
          suppressClick = false;
        }, 80);
      }

      const first = samples[0];
      const last = samples[samples.length - 1];
      const dt = Math.max(1, (last?.t ?? 0) - (first?.t ?? 0));
      const velocityY = ((last?.y ?? 0) - (first?.y ?? 0)) / dt; // px/ms

      const commitClose =
        !cancelled &&
        !liveRef.current.disabled &&
        (lastDy >= 76 || (velocityY >= 0.42 && lastDy >= 28));

      const commitExpand =
        !cancelled &&
        liveRef.current.enableExpand &&
        !liveRef.current.isFullScreen &&
        (lastDy <= -52 || (velocityY <= -0.36 && lastDy <= -24));

      if (commitClose) {
        try { navigator.vibrate?.(10); } catch { /* ignore */ }
        activeHint = null;
        setGestureHint(null);
        setIsDragging(false);
        setIsClosing(true);
        setDragY(Math.max(window.innerHeight * 0.55, 360));
        closeTimerRef.current = window.setTimeout(() => {
          closeTimerRef.current = null;
          liveRef.current.onClose();
        }, 170);
        return;
      }

      if (commitExpand) {
        try { navigator.vibrate?.(8); } catch { /* ignore */ }
        resetDragVisuals();
        setIsFullScreen(true);
        return;
      }

      resetDragVisuals();
    };

    const onPointerUp = (e: PointerEvent) => finish(e, false);
    const onPointerCancel = (e: PointerEvent) => finish(e, true);
    const onClickCapture = (e: MouseEvent) => {
      if (suppressClick) {
        e.stopPropagation();
        e.preventDefault();
      }
    };

    el.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('click', onClickCapture, true);

    return () => {
      el.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('click', onClickCapture, true);
    };
  }, [isOpen, sheetRef]);

  const sheetStyle: CSSProperties = {
    transform: dragY !== 0 ? `translate3d(0, ${dragY}px, 0)` : undefined,
    opacity: isClosing ? 0.35 : undefined,
    transition: isDragging
      ? 'none'
      : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 170ms ease-out'
  };

  const backdropFullScreenClass = isFullScreen ? '!p-0 sm:!p-0 !items-stretch' : '';
  const dialogFullScreenClass = isFullScreen
    ? '!w-screen !max-w-none !h-[100dvh] !max-h-[100dvh] !rounded-none !border-0'
    : '';

  return {
    sheetRef,
    isFullScreen,
    setIsFullScreen,
    toggleFullScreen,
    isDragging,
    dragY,
    gestureHint,
    sheetStyle,
    backdropFullScreenClass,
    dialogFullScreenClass
  };
};
