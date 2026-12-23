import {
  isPreviewProxyHost,
  isRateLimited,
  noteProxyRateLimit,
  rateLimitRemainingMs,
  wasRecentlyRateLimited
} from './rateLimitBackoff';

/**
 * Adaptive concurrency + pacing limiter for image network requests.
 * - On normal production domains: fast 4-way concurrency with 35ms spacing.
 * - On AI Studio preview proxy hosts (ais-dev/ais-pre): gentle 2-way concurrency
 *   with 240ms spacing + short boot settle so initial HTML/JS/CSS/API requests
 *   never collide and trigger upstream "Rate exceeded." (429) responses.
 * - Automatically steps down to cautious pacing whenever a 429 or burst of image errors occurs.
 */

const MAX_CONCURRENT_NORMAL = 4;
const MIN_DISPATCH_NORMAL_MS = 35;
const MAX_CONCURRENT_PREVIEW = 2;
const MIN_DISPATCH_PREVIEW_MS = 280;
const MAX_CONCURRENT_CAUTIOUS = 1;
const MIN_DISPATCH_CAUTIOUS_MS = 650;
const SLOT_SAFETY_TIMEOUT_MS = 8_000;
const MAX_KNOWN_LOADED_URLS = 600;
const BOOT_SETTLE_PREVIEW_MS = 650;
const bootTimestamp = Date.now();

const recentErrorTimestamps: number[] = [];

export const noteImageLoadError = (src: string): boolean => {
  if (!src || (!src.includes('/api/img/') && !src.includes('/assets/'))) return false;
  const now = Date.now();
  recentErrorTimestamps.push(now);
  while (recentErrorTimestamps.length > 0 && now - recentErrorTimestamps[0] > 4_000) {
    recentErrorTimestamps.shift();
  }
  // Two or more image load errors within 4 seconds strongly indicates an upstream 429 proxy throttle
  if (recentErrorTimestamps.length >= 2) {
    recentErrorTimestamps.length = 0;
    noteProxyRateLimit(isPreviewProxyHost() ? 12_000 : 8_000);
    return true;
  }
  return false;
};

const getQueueLimits = () => {
  if (wasRecentlyRateLimited(60_000)) {
    return { maxConcurrent: MAX_CONCURRENT_CAUTIOUS, minIntervalMs: MIN_DISPATCH_CAUTIOUS_MS };
  }
  if (isPreviewProxyHost()) {
    return { maxConcurrent: MAX_CONCURRENT_PREVIEW, minIntervalMs: MIN_DISPATCH_PREVIEW_MS };
  }
  return { maxConcurrent: MAX_CONCURRENT_NORMAL, minIntervalMs: MIN_DISPATCH_NORMAL_MS };
};

interface QueueEntry {
  id: number;
  src: string;
  priority: boolean;
  cancelled: boolean;
  granted: boolean;
  released: boolean;
  timeoutId?: ReturnType<typeof setTimeout>;
  onGranted: () => void;
}

const loadedUrls = new Set<string>();
const pendingQueue: QueueEntry[] = [];
let activeCount = 0;
let lastDispatchAt = 0;
let nextEntryId = 1;
let drainTimer: ReturnType<typeof setTimeout> | null = null;

export const isInstantImageUrl = (src: string): boolean => {
  if (!src) return true;
  if (src.startsWith('data:') || src.startsWith('blob:')) return true;
  if (src === '/assets/product-fallback.svg') return true;
  return loadedUrls.has(src);
};

export const markImageUrlLoaded = (src: string): void => {
  if (!src || src.startsWith('data:') || src.startsWith('blob:')) return;
  if (loadedUrls.size >= MAX_KNOWN_LOADED_URLS) {
    const first = loadedUrls.values().next().value;
    if (first !== undefined) loadedUrls.delete(first);
  }
  loadedUrls.add(src);
};

const scheduleDrain = (delayMs: number) => {
  if (drainTimer !== null) return;
  drainTimer = setTimeout(() => {
    drainTimer = null;
    drainQueue();
  }, Math.max(0, delayMs));
};

const releaseEntry = (entry: QueueEntry) => {
  if (entry.released) return;
  entry.released = true;
  if (entry.timeoutId !== undefined) {
    clearTimeout(entry.timeoutId);
    entry.timeoutId = undefined;
  }
  if (entry.granted) {
    activeCount = Math.max(0, activeCount - 1);
    const { minIntervalMs } = getQueueLimits();
    scheduleDrain(minIntervalMs);
  } else {
    entry.cancelled = true;
    const idx = pendingQueue.indexOf(entry);
    if (idx !== -1) pendingQueue.splice(idx, 1);
  }
};

const drainQueue = () => {
  while (pendingQueue.length > 0) {
    if (isPreviewProxyHost()) {
      const bootRemain = BOOT_SETTLE_PREVIEW_MS - (Date.now() - bootTimestamp);
      if (bootRemain > 0) {
        scheduleDrain(bootRemain);
        return;
      }
    }
    const rlWait = rateLimitRemainingMs();
    if (rlWait > 0 || isRateLimited()) {
      scheduleDrain(Math.max(300, rlWait + 300));
      return;
    }

    const head = pendingQueue[0];
    if (!head || head.cancelled || head.released) {
      pendingQueue.shift();
      continue;
    }

    // Already downloaded by another component on screen: grant immediately without consuming a slot
    if (isInstantImageUrl(head.src)) {
      pendingQueue.shift();
      head.granted = false;
      head.released = true;
      head.onGranted();
      continue;
    }

    const { maxConcurrent, minIntervalMs } = getQueueLimits();
    if (activeCount >= maxConcurrent) {
      return;
    }

    const now = Date.now();
    const sinceLast = now - lastDispatchAt;
    if (lastDispatchAt > 0 && sinceLast < minIntervalMs) {
      scheduleDrain(minIntervalMs - sinceLast);
      return;
    }

    pendingQueue.shift();
    lastDispatchAt = now;
    head.granted = true;
    activeCount += 1;
    head.timeoutId = setTimeout(() => {
      releaseEntry(head);
    }, SLOT_SAFETY_TIMEOUT_MS);
    head.onGranted();

    if (pendingQueue.length > 0 && activeCount < maxConcurrent) {
      scheduleDrain(minIntervalMs);
      return;
    }
  }
};

/**
 * Requests a network load slot for an image URL.
 * Returns an idempotent release/cancel callback that should be invoked on load, error, or unmount.
 */
export const acquireImageLoadSlot = (
  src: string,
  priority: boolean,
  onGranted: () => void
): (() => void) => {
  if (isInstantImageUrl(src)) {
    onGranted();
    return () => {};
  }

  const entry: QueueEntry = {
    id: nextEntryId++,
    src,
    priority,
    cancelled: false,
    granted: false,
    released: false,
    onGranted
  };

  if (priority) {
    const firstNonPriority = pendingQueue.findIndex((item) => !item.priority);
    if (firstNonPriority === -1) pendingQueue.push(entry);
    else pendingQueue.splice(firstNonPriority, 0, entry);
  } else {
    pendingQueue.push(entry);
  }

  drainQueue();
  return () => releaseEntry(entry);
};

/**
 * Gently warms a single upcoming gallery or banner frame through the same paced queue
 * so transitions stay smooth without ever spiking proxy requests.
 */
export const warmSingleImageUrl = (src: string): (() => void) => {
  if (!src || isInstantImageUrl(src) || isRateLimited() || isPreviewProxyHost()) {
    return () => {};
  }
  let cancelled = false;
  let img: HTMLImageElement | null = null;
  let releaseSlot: (() => void) | null = null;

  releaseSlot = acquireImageLoadSlot(src, false, () => {
    if (cancelled) {
      releaseSlot?.();
      return;
    }
    if (typeof Image === 'undefined') {
      releaseSlot?.();
      return;
    }
    img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.onload = () => {
      markImageUrlLoaded(src);
      releaseSlot?.();
    };
    img.onerror = () => {
      releaseSlot?.();
    };
    img.src = src;
  });

  return () => {
    cancelled = true;
    if (img) {
      img.onload = null;
      img.onerror = null;
      img = null;
    }
    releaseSlot?.();
  };
};
