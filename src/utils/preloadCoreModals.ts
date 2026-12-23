import { isPreviewProxyHost, isRateLimited } from './rateLimitBackoff';
import { smartAgent } from '../services/SmartAgent';

let hasPreloadedCoreModals = false;

interface NetworkInfoLike {
  saveData?: boolean;
  effectiveType?: string;
}

const shouldSkipBackgroundPreload = (): boolean => {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return true;
  if (navigator.onLine === false) return true;
  if (isPreviewProxyHost() || isRateLimited()) return true;
  const conn = (navigator as Navigator & { connection?: NetworkInfoLike }).connection;
  if (conn?.saveData) return true;
  if (conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') return true;
  return false;
};

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

const scheduleIdle = (fn: () => void): (() => void) => {
  if (typeof window === 'undefined') return () => undefined;
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };
  if (typeof w.requestIdleCallback === 'function') {
    const id = w.requestIdleCallback(fn, { timeout: 3500 });
    return () => {
      try {
        w.cancelIdleCallback?.(id);
      } catch {
        // ignore
      }
    };
  }
  const timer = window.setTimeout(fn, 1800);
  return () => window.clearTimeout(timer);
};

/**
 * Quietly warms the core customer product viewer modals once the storefront is idle
 * so opening products feels instant and already-open tabs survive deployments.
 * Runs sequentially with gentle spacing and skips on Data Saver / slow networks.
 */
export function startCoreModalIdlePreload(): () => void {
  if (hasPreloadedCoreModals || shouldSkipBackgroundPreload()) {
    return () => undefined;
  }

  let cancelled = false;
  const loaders: Array<() => Promise<unknown>> = [
    () => import('../components/ComboDetailModal'),
    () => import('../components/ProductFullViewModal'),
    () => import('../components/ImageZoomModal'),
    () => import('../components/OrderConfirmModal')
  ];

  const cancelIdle = scheduleIdle(() => {
    if (cancelled || hasPreloadedCoreModals || shouldSkipBackgroundPreload()) return;
    hasPreloadedCoreModals = true;

    void (async () => {
      for (let i = 0; i < loaders.length; i++) {
        if (cancelled || shouldSkipBackgroundPreload()) break;
        smartAgent.setBackgroundPreloading(true);
        try {
          await loaders[i]();
        } catch {
          // Never interrupt an active session for an optional idle preload failure
        } finally {
          smartAgent.setBackgroundPreloading(false);
        }
        if (i < loaders.length - 1) {
          await wait(250);
        }
      }
    })();
  });

  return () => {
    cancelled = true;
    cancelIdle();
  };
}
