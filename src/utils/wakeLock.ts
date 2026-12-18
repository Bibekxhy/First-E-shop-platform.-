// Reference-counted Screen Wake Lock helper so driver/customer live GPS tabs
// stay awake during active delivery tracking without throwing on unsupported browsers.

type WakeLockSentinelLike = {
  released?: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
};

const holders = new Set<string>();
const listeners = new Set<() => void>();
let sentinel: WakeLockSentinelLike | null = null;
let visibilityBound = false;

const emit = () => {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      /* ignore */
    }
  });
};

async function requestLockIfNeeded(): Promise<void> {
  if (holders.size === 0) return;
  if (typeof navigator === 'undefined' || typeof document === 'undefined') return;
  if (document.visibilityState !== 'visible') return;
  if (sentinel && !sentinel.released) return;
  const wl = (navigator as any).wakeLock;
  if (!wl || typeof wl.request !== 'function') return;
  try {
    const next: WakeLockSentinelLike = await wl.request('screen');
    if (holders.size === 0) {
      await next.release().catch(() => undefined);
      return;
    }
    sentinel = next;
    next.addEventListener?.('release', () => {
      if (sentinel === next) {
        sentinel = null;
        emit();
      }
    });
    emit();
  } catch {
    // Low battery or browser policy declined wake lock; GPS still runs while screen is on.
  }
}

function bindVisibility() {
  if (visibilityBound || typeof document === 'undefined') return;
  visibilityBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && holders.size > 0) {
      void requestLockIfNeeded();
    }
  });
}

export function acquireWakeLock(tag: string): void {
  if (!tag) return;
  holders.add(tag);
  bindVisibility();
  void requestLockIfNeeded();
}

export function releaseWakeLock(tag: string): void {
  if (!holders.delete(tag)) return;
  if (holders.size === 0 && sentinel) {
    const prev = sentinel;
    sentinel = null;
    void prev.release().catch(() => undefined);
    emit();
  }
}

export function isWakeLockActive(): boolean {
  return Boolean(sentinel && !sentinel.released);
}

export function subscribeWakeLock(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
