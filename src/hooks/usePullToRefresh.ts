import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotionNow } from '../utils/craftMotion';

export interface UsePullToRefreshOptions {
  enabled: boolean;
  onRefresh: () => Promise<void> | void;
  thresholdPx?: number;
  maxPullPx?: number;
}

export interface PullToRefreshState {
  pullOffset: number;
  pullProgress: number;
  isPulling: boolean;
  isRefreshing: boolean;
}

const BLOCKING_MODAL_SELECTOR =
  '[role="dialog"], [aria-modal="true"], [data-prevent-pull-refresh="true"]';

/**
 * Elastic touch pull-to-refresh hook active only when scrolled to the very top of the page
 * and no modal/sheet dialog is open.
 */
export function usePullToRefresh({
  enabled,
  onRefresh,
  thresholdPx = 74,
  maxPullPx = 112
}: UsePullToRefreshOptions): PullToRefreshState {
  const [pullOffset, setPullOffset] = useState(0);
  const [isPulling, setIsPulling] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;
  const refreshingRef = useRef(false);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      setPullOffset(0);
      setIsPulling(false);
      return;
    }

    let startY = 0;
    let startX = 0;
    let tracking = false;
    let lockedVertical = false;
    let currentOffset = 0;

    const isBlocked = (): boolean => {
      if (refreshingRef.current) return true;
      if (window.scrollY > 2) return true;
      if (document.body.classList.contains('overflow-hidden')) return true;
      if (document.documentElement.dataset.npSheetDepth === 'true') return true;
      return Boolean(document.querySelector(BLOCKING_MODAL_SELECTOR));
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || isBlocked()) {
        tracking = false;
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target && target.closest('input, textarea, select, [data-prevent-pull-refresh="true"]')) {
        tracking = false;
        return;
      }
      startY = e.touches[0].clientY;
      startX = e.touches[0].clientX;
      tracking = true;
      lockedVertical = false;
      currentOffset = 0;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking || e.touches.length !== 1) return;
      const dy = e.touches[0].clientY - startY;
      const dx = e.touches[0].clientX - startX;

      if (!lockedVertical) {
        if (Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
        if (dy > 0 && dy > Math.abs(dx) * 1.4 && window.scrollY <= 2) {
          lockedVertical = true;
        } else {
          tracking = false;
          return;
        }
      }

      if (dy <= 0) {
        currentOffset = 0;
        setPullOffset(0);
        setIsPulling(false);
        return;
      }

      // Smooth rubber-band damping
      const damped = Math.min(maxPullPx, Math.round(maxPullPx * (1 - Math.exp(-dy / 160))));
      currentOffset = damped;
      setIsPulling(true);
      setPullOffset(damped);
    };

    const finishPull = async () => {
      if (!tracking) return;
      tracking = false;
      lockedVertical = false;
      const pulled = currentOffset;
      currentOffset = 0;
      setIsPulling(false);

      if (pulled >= thresholdPx && !refreshingRef.current) {
        refreshingRef.current = true;
        setIsRefreshing(true);
        setPullOffset(prefersReducedMotionNow() ? 0 : 52);
        try {
          navigator.vibrate?.(10);
        } catch {
          /* ignore */
        }
        try {
          await Promise.resolve(onRefreshRef.current());
        } finally {
          window.setTimeout(() => {
            refreshingRef.current = false;
            setIsRefreshing(false);
            setPullOffset(0);
          }, prefersReducedMotionNow() ? 120 : 520);
        }
      } else {
        setPullOffset(0);
      }
    };

    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', finishPull, { passive: true });
    window.addEventListener('touchcancel', finishPull, { passive: true });
    return () => {
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', finishPull);
      window.removeEventListener('touchcancel', finishPull);
    };
  }, [enabled, thresholdPx, maxPullPx]);

  const pullProgress = Math.max(0, Math.min(1, pullOffset / thresholdPx));

  return {
    pullOffset,
    pullProgress,
    isPulling,
    isRefreshing
  };
}
