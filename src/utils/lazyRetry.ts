import React, { lazy } from 'react';
import {
  isPreviewProxyHost,
  isRateLimited,
  rateLimitRemainingMs,
  wasRecentlyRateLimited
} from './rateLimitBackoff';

const getErrorMessage = (err: unknown): string => {
  if (err instanceof Error) return err.message;
  if (typeof err === 'object' && err !== null && 'message' in err) {
    return String((err as { message?: unknown }).message ?? '');
  }
  return String(err ?? '');
};

export const isReactInstanceMismatchError = (err: unknown): boolean => {
  const msg = getErrorMessage(err);
  return /reading '(useState|useEffect|useContext|useRef|useMemo|useCallback|useLayoutEffect|useReducer|useId)'|Invalid hook call|Minified React error #321/i.test(
    msg
  );
};

export const isChunkOrReactMismatchError = (err: unknown): boolean => {
  if (isReactInstanceMismatchError(err)) return true;
  const msg = getErrorMessage(err);
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk|Unable to preload CSS/i.test(
    msg
  );
};

export const tryRecoverChunkError = (
  error: unknown,
  storageKey = 'np_chunk_reload'
): boolean => {
  if (!isChunkOrReactMismatchError(error)) return false;
  if (isRateLimited() || (isPreviewProxyHost() && wasRecentlyRateLimited(45_000))) return false;
  try {
    const lastReload = Number(sessionStorage.getItem(storageKey) || '0');
    if (!lastReload || Date.now() - lastReload > 15_000) {
      sessionStorage.setItem(storageKey, String(Date.now()));
      window.location.reload();
      return true;
    }
  } catch {
    // ignore storage restrictions
  }
  return false;
};

const RETRY_DELAYS_MS = [800, 2200];

const loadWithRetry = async <T,>(loader: () => Promise<T>): Promise<T> => {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const mod = await loader();
      if (mod == null) {
        throw new Error('Failed to fetch dynamically imported module');
      }
      return mod;
    } catch (err) {
      lastErr = err;
      if (isReactInstanceMismatchError(err) || !isChunkOrReactMismatchError(err)) throw err;
      const delay = RETRY_DELAYS_MS[attempt];
      if (delay === undefined) break;
      const waitMs = Math.max(delay, Math.min(20_000, rateLimitRemainingMs()));
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
  throw lastErr;
};

const failedLazyResetters = new Set<() => void>();

export const resetFailedLazyChunks = (): void => {
  for (const reset of failedLazyResetters) {
    reset();
  }
  failedLazyResetters.clear();
};

const makeRetryableLazy = <T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
): React.FC<React.ComponentProps<T>> => {
  let LazyComp = lazy(() =>
    factory().catch((err) => {
      failedLazyResetters.add(reset);
      throw err;
    })
  );
  const reset = () => {
    LazyComp = lazy(() =>
      factory().catch((err) => {
        failedLazyResetters.add(reset);
        throw err;
      })
    );
  };
  const Wrapper: React.FC<React.ComponentProps<T>> = (props) =>
    React.createElement(LazyComp, props);
  return Wrapper;
};

export const lazyNamed = <
  M extends Record<string, unknown>,
  K extends keyof M & string
>(
  loader: () => Promise<M>,
  exportName: K
) =>
  makeRetryableLazy<M[K] extends React.ComponentType<any> ? M[K] : React.ComponentType<any>>(() =>
    loadWithRetry(async () => {
      const m = await loader();
      const comp = m?.[exportName] ?? (m && 'default' in m ? m.default : undefined);
      if (!comp) {
        throw new Error(`Failed to fetch dynamically imported module: missing export "${exportName}"`);
      }
      return { default: comp as M[K] extends React.ComponentType<any> ? M[K] : React.ComponentType<any> };
    })
  );

export const lazyDefault = <T extends React.ComponentType<any>>(
  loader: () => Promise<{ default: T }>
) => makeRetryableLazy<T>(() => loadWithRetry(loader));
