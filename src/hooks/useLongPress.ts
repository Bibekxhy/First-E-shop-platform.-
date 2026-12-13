import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

export interface UseLongPressOptions {
  /** Hold duration in milliseconds before triggering (default: 420ms). */
  delayMs?: number;
  /** Pointer movement tolerance in px before cancelling the hold (default: 10px). */
  moveTolerancePx?: number;
  /** Grace delay before showing visual holding feedback so quick taps don't flicker (default: 90ms). */
  feedbackDelayMs?: number;
  /** Ignore pointerdowns originating inside interactive controls like buttons/links/inputs. */
  ignoreInteractiveChildren?: boolean;
  /** Whether long-press is currently enabled. */
  enabled?: boolean;
}

const INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, label, [role="button"], [role="menuitem"], [data-no-long-press="true"]';
const STRICT_INTERACTIVE_SELECTOR =
  'a, input, select, textarea, label, [role="menuitem"], [data-no-long-press="true"]';

/**
 * Multi-pointer-safe, scroll/swipe/pinch-aware long-press manager for product cards and viewers.
 * Supports holding on any keyed item (e.g. product ID) with smooth visual feedback, automatic
 * cancellation on movement or second-finger pinch, and trailing-click / context-menu suppression.
 */
export function useLongPress<K extends string = string>(
  onLongPress: (key: K) => void,
  options: UseLongPressOptions = {}
) {
  const {
    delayMs = 420,
    moveTolerancePx = 10,
    feedbackDelayMs = 90,
    ignoreInteractiveChildren = true,
    enabled = true
  } = options;

  const [holdingKey, setHoldingKey] = useState<K | null>(null);

  const onLongPressRef = useRef(onLongPress);
  onLongPressRef.current = onLongPress;

  const timerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const activePointersRef = useRef<Set<number>>(new Set());
  const longPressedPointerIdRef = useRef<number | null>(null);
  const pressStateRef = useRef<{
    key: K;
    pointerId: number;
    startX: number;
    startY: number;
    pointerType: string;
  } | null>(null);
  const suppressClickUntilRef = useRef<number>(0);

  const clearTimers = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
  }, []);

  const cancel = useCallback(() => {
    clearTimers();
    pressStateRef.current = null;
    setHoldingKey(null);
  }, [clearTimers]);

  useEffect(() => {
    if (!enabled) {
      cancel();
      longPressedPointerIdRef.current = null;
    }
  }, [enabled, cancel]);

  useEffect(() => {
    const onWindowBlur = () => {
      activePointersRef.current.clear();
      longPressedPointerIdRef.current = null;
      cancel();
    };
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('blur', onWindowBlur);
      clearTimers();
    };
  }, [clearTimers, cancel]);

  const getHandlers = useCallback(
    (key: K) => ({
      onPointerDown: (e: React.PointerEvent) => {
        if (!enabled) return;
        // Mouse: only primary button
        if (e.pointerType === 'mouse' && e.button !== 0) return;

        activePointersRef.current.add(e.pointerId);
        // Second finger down (e.g. pinch-to-zoom) immediately cancels any long-press
        if (activePointersRef.current.size > 1) {
          cancel();
          return;
        }

        if (ignoreInteractiveChildren) {
          const target = e.target as Element | null;
          const interactiveEl = target?.closest(INTERACTIVE_SELECTOR) ?? null;
          if (interactiveEl) {
            const allowExplicit =
              interactiveEl.matches('[data-allow-long-press="true"]') &&
              !target?.closest(
                `${STRICT_INTERACTIVE_SELECTOR}, button:not([data-allow-long-press="true"])`
              );
            if (!allowExplicit) {
              return;
            }
          }
        }

        clearTimers();
        longPressedPointerIdRef.current = null;
        pressStateRef.current = {
          key,
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          pointerType: e.pointerType
        };

        feedbackTimerRef.current = window.setTimeout(() => {
          if (pressStateRef.current?.key === key && activePointersRef.current.size <= 1) {
            setHoldingKey(key);
          }
        }, feedbackDelayMs);

        timerRef.current = window.setTimeout(() => {
          const current = pressStateRef.current;
          if (!current || current.key !== key || activePointersRef.current.size > 1) return;
          longPressedPointerIdRef.current = current.pointerId;
          suppressClickUntilRef.current = Date.now() + 600;
          pressStateRef.current = null;
          setHoldingKey(null);
          try {
            if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
              navigator.vibrate(12);
            }
          } catch {
            /* ignore unsupported vibration */
          }
          onLongPressRef.current(key);
        }, delayMs);
      },

      onPointerMove: (e: React.PointerEvent) => {
        const current = pressStateRef.current;
        if (!current || current.pointerId !== e.pointerId) return;
        if (Math.hypot(e.clientX - current.startX, e.clientY - current.startY) > moveTolerancePx) {
          cancel();
        }
      },

      onPointerUp: (e: React.PointerEvent) => {
        activePointersRef.current.delete(e.pointerId);
        if (longPressedPointerIdRef.current === e.pointerId) {
          suppressClickUntilRef.current = Date.now() + 450;
          longPressedPointerIdRef.current = null;
        }
        if (pressStateRef.current?.pointerId === e.pointerId) {
          cancel();
        }
      },

      onPointerCancel: (e: React.PointerEvent) => {
        activePointersRef.current.delete(e.pointerId);
        if (longPressedPointerIdRef.current === e.pointerId) {
          longPressedPointerIdRef.current = null;
        }
        if (pressStateRef.current?.pointerId === e.pointerId) {
          cancel();
        }
      },

      onPointerLeave: (e: React.PointerEvent) => {
        if (e.pointerType === 'mouse' && pressStateRef.current?.pointerId === e.pointerId) {
          activePointersRef.current.delete(e.pointerId);
          cancel();
        }
      },

      onClickCapture: (e: React.MouseEvent) => {
        if (Date.now() < suppressClickUntilRef.current) {
          e.preventDefault();
          e.stopPropagation();
          suppressClickUntilRef.current = 0;
        }
      },

      onContextMenu: (e: React.MouseEvent) => {
        // Prevent browser long-press context menu ("Save image / Copy link") on mobile while holding
        if (
          pressStateRef.current ||
          longPressedPointerIdRef.current !== null ||
          Date.now() < suppressClickUntilRef.current
        ) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    }),
    [enabled, ignoreInteractiveChildren, clearTimers, cancel, feedbackDelayMs, delayMs, moveTolerancePx]
  );

  return {
    holdingKey,
    getHandlers,
    cancel
  };
}
