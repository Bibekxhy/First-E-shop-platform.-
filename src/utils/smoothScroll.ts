import { prefersReducedMotionNow } from './craftMotion';

export type ScrollTarget = Window | HTMLElement;

export interface SmoothScrollOptions {
  /** Target vertical scroll offset in pixels. Defaults to 0 (top). */
  top?: number;
  /** Target horizontal scroll offset in pixels (optional, used for horizontal strips). */
  left?: number;
  /** Maximum duration in ms for a long finger-flick deceleration. Defaults to 520ms. */
  maxDurationMs?: number;
  /** Minimum duration in ms for short scrolls so micro-climbs stay crisp. Defaults to 240ms. */
  minDurationMs?: number;
  /** Distance threshold (px) below which we snap directly without an animation loop. Defaults to 10px. */
  thresholdPx?: number;
  /** Cancel automatically if user touches, wheels, or presses pointer. Defaults to true. */
  cancelOnUserInput?: boolean;
}

export interface SmoothScrollResult {
  completed: boolean;
  cancelled: boolean;
  scrolled: boolean;
}

export interface SmoothScrollHandle {
  cancel: () => void;
  finished: Promise<SmoothScrollResult>;
}

const activeCancels = new WeakMap<object, () => void>();

/**
 * Quintic ease-out curve: fast, natural finger-flick launch with a long,
 * friction-like deceleration tail that settles silently to zero velocity.
 */
export function easeOutFingerFlick(t: number): number {
  const clamped = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const inv = 1 - clamped;
  return 1 - inv * inv * inv * inv * inv;
}

function isWindowTarget(target: ScrollTarget): target is Window {
  return typeof window !== 'undefined' && target === window;
}

function getCurrentScrollTop(target: ScrollTarget): number {
  if (isWindowTarget(target)) {
    return window.scrollY || window.pageYOffset || document.documentElement?.scrollTop || 0;
  }
  return target.scrollTop || 0;
}

function getCurrentScrollLeft(target: ScrollTarget): number {
  if (isWindowTarget(target)) {
    return window.scrollX || window.pageXOffset || document.documentElement?.scrollLeft || 0;
  }
  return target.scrollLeft || 0;
}

function getMaxScrollTop(target: ScrollTarget): number {
  if (isWindowTarget(target)) {
    const doc = document.documentElement;
    return Math.max(0, (doc?.scrollHeight || 0) - window.innerHeight);
  }
  return Math.max(0, target.scrollHeight - target.clientHeight);
}

function getMaxScrollLeft(target: ScrollTarget): number {
  if (isWindowTarget(target)) {
    const doc = document.documentElement;
    return Math.max(0, (doc?.scrollWidth || 0) - window.innerWidth);
  }
  return Math.max(0, target.scrollWidth - target.clientWidth);
}

function applyScrollInstant(target: ScrollTarget, top: number | null, left: number | null): void {
  if (isWindowTarget(target)) {
    const nextTop = top !== null ? top : getCurrentScrollTop(target);
    const nextLeft = left !== null ? left : getCurrentScrollLeft(target);
    try {
      window.scrollTo({ top: nextTop, left: nextLeft, behavior: 'instant' as ScrollBehavior });
    } catch {
      window.scrollTo(nextLeft, nextTop);
    }
    return;
  }
  if (top !== null) target.scrollTop = top;
  if (left !== null) target.scrollLeft = left;
}

function computeFlickDuration(distancePx: number, minMs: number, maxMs: number): number {
  if (distancePx <= 0) return 0;
  const scaled = Math.round(minMs + Math.sqrt(distancePx) * 10.5);
  return Math.max(minMs, Math.min(maxMs, scaled));
}

/**
 * Cancels any running programmatic smooth scroll on a Window or HTMLElement.
 */
export function cancelSmoothScroll(target: ScrollTarget | null | undefined): void {
  if (!target) return;
  const existing = activeCancels.get(target);
  if (existing) {
    activeCancels.delete(target);
    existing();
  }
}

/**
 * Smoothly scrolls a Window or overflow container using a ~500ms natural
 * finger-flick ease-out deceleration curve driven by requestAnimationFrame.
 *
 * - Temporarily neutralizes CSS `scroll-behavior: smooth` so browser smooth
 *   interpolation never fights or stutters our rAF frames.
 * - Immediately yields control if the user touches, wheels, or clicks/drags.
 * - Respects `prefers-reduced-motion` and store animation toggles instantly.
 */
export function smoothScrollTo(
  target: ScrollTarget | null | undefined,
  options: SmoothScrollOptions = {}
): SmoothScrollHandle {
  if (!target || typeof window === 'undefined') {
    return {
      cancel: () => {},
      finished: Promise.resolve({ completed: true, cancelled: false, scrolled: false })
    };
  }

  cancelSmoothScroll(target);

  const {
    top,
    left,
    maxDurationMs = 520,
    minDurationMs = 240,
    thresholdPx = 10,
    cancelOnUserInput = true
  } = options;

  const startTop = getCurrentScrollTop(target);
  const startLeft = getCurrentScrollLeft(target);

  const targetTop =
    typeof top === 'number' && Number.isFinite(top)
      ? Math.max(0, Math.min(getMaxScrollTop(target), top))
      : null;
  const targetLeft =
    typeof left === 'number' && Number.isFinite(left)
      ? Math.max(0, Math.min(getMaxScrollLeft(target), left))
      : null;

  const deltaY = targetTop !== null ? targetTop - startTop : 0;
  const deltaX = targetLeft !== null ? targetLeft - startLeft : 0;
  const distance = Math.max(Math.abs(deltaY), Math.abs(deltaX));

  if (distance <= 1) {
    return {
      cancel: () => {},
      finished: Promise.resolve({ completed: true, cancelled: false, scrolled: false })
    };
  }

  const styleTarget = isWindowTarget(target) ? document.documentElement : target;

  // Respect reduced motion or tiny distance without an unnecessary frame loop
  if (prefersReducedMotionNow() || distance <= thresholdPx) {
    const prevBehavior = styleTarget.style.scrollBehavior;
    styleTarget.style.scrollBehavior = 'auto';
    applyScrollInstant(target, targetTop, targetLeft);
    styleTarget.style.scrollBehavior = prevBehavior;
    return {
      cancel: () => {},
      finished: Promise.resolve({ completed: true, cancelled: false, scrolled: distance > 1 })
    };
  }

  const durationMs = computeFlickDuration(distance, minDurationMs, maxDurationMs);
  let rafId: number | null = null;
  let settled = false;
  let resolveFinished!: (res: SmoothScrollResult) => void;
  const finished = new Promise<SmoothScrollResult>((resolve) => {
    resolveFinished = resolve;
  });

  const prevBehavior = styleTarget.style.scrollBehavior;
  styleTarget.style.scrollBehavior = 'auto';

  const inputTarget: EventTarget = isWindowTarget(target) ? window : target;

  const cleanup = () => {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    styleTarget.style.scrollBehavior = prevBehavior;
    if (cancelOnUserInput) {
      inputTarget.removeEventListener('wheel', onUserInterrupt);
      inputTarget.removeEventListener('touchstart', onUserInterrupt);
      inputTarget.removeEventListener('pointerdown', onUserInterrupt);
    }
    if (activeCancels.get(target) === cancel) {
      activeCancels.delete(target);
    }
  };

  const finish = (completed: boolean, cancelled: boolean) => {
    if (settled) return;
    settled = true;
    cleanup();
    resolveFinished({ completed, cancelled, scrolled: true });
  };

  const cancel = () => {
    finish(false, true);
  };

  const onUserInterrupt = () => {
    cancel();
  };

  activeCancels.set(target, cancel);

  if (cancelOnUserInput) {
    inputTarget.addEventListener('wheel', onUserInterrupt, { passive: true });
    inputTarget.addEventListener('touchstart', onUserInterrupt, { passive: true });
    inputTarget.addEventListener('pointerdown', onUserInterrupt, { passive: true });
  }

  let startTime: number | null = null;

  const step = (now: number) => {
    if (settled) return;
    if (startTime === null) startTime = now;
    const elapsed = now - startTime;
    const progress = durationMs > 0 ? Math.min(1, elapsed / durationMs) : 1;
    const eased = easeOutFingerFlick(progress);

    const nextTop = targetTop !== null ? startTop + deltaY * eased : null;
    const nextLeft = targetLeft !== null ? startLeft + deltaX * eased : null;

    applyScrollInstant(target, nextTop, nextLeft);

    if (progress >= 1) {
      // Ensure exact landing pixel
      applyScrollInstant(target, targetTop, targetLeft);
      finish(true, false);
      return;
    }

    rafId = window.requestAnimationFrame(step);
  };

  rafId = window.requestAnimationFrame(step);

  return { cancel, finished };
}

/**
 * Smoothly scrolls one or more overflow containers to top in parallel.
 * Returns a single combined handle that resolves once all active glides settle.
 */
export function smoothScrollContainersToTop(
  containers: Array<HTMLElement | null | undefined>,
  options: Omit<SmoothScrollOptions, 'top' | 'left'> = {}
): SmoothScrollHandle {
  const handles: SmoothScrollHandle[] = [];
  for (const el of containers) {
    if (!el) continue;
    if ((el.scrollTop || 0) <= 1) continue;
    handles.push(smoothScrollTo(el, { ...options, top: 0 }));
  }

  if (handles.length === 0) {
    return {
      cancel: () => {},
      finished: Promise.resolve({ completed: true, cancelled: false, scrolled: false })
    };
  }

  return {
    cancel: () => {
      handles.forEach((h) => h.cancel());
    },
    finished: Promise.all(handles.map((h) => h.finished)).then((results) => ({
      completed: results.every((r) => r.completed),
      cancelled: results.some((r) => r.cancelled),
      scrolled: results.some((r) => r.scrolled)
    }))
  };
}

/**
 * Smoothly centers a horizontal child element inside a scrollable strip
 * using the same natural finger-flick deceleration curve.
 */
export function smoothCenterHorizontalChild(
  strip: HTMLElement | null | undefined,
  child: HTMLElement | null | undefined,
  options: { maxDurationMs?: number; minDurationMs?: number } = {}
): SmoothScrollHandle {
  if (!strip || !child || typeof window === 'undefined') {
    return {
      cancel: () => {},
      finished: Promise.resolve({ completed: true, cancelled: false, scrolled: false })
    };
  }
  const stripRect = strip.getBoundingClientRect();
  const childRect = child.getBoundingClientRect();
  if (stripRect.width <= 0 || childRect.width <= 0) {
    return {
      cancel: () => {},
      finished: Promise.resolve({ completed: true, cancelled: false, scrolled: false })
    };
  }

  const desiredLeft =
    strip.scrollLeft + (childRect.left - stripRect.left) - (stripRect.width - childRect.width) / 2;

  return smoothScrollTo(strip, {
    left: desiredLeft,
    maxDurationMs: options.maxDurationMs ?? 380,
    minDurationMs: options.minDurationMs ?? 200,
    thresholdPx: 6,
    cancelOnUserInput: true
  });
}

/**
 * Measures the live sticky storefront header height + breathing margin so
 * smooth category scrolls align cleanly right below the sticky header.
 */
export function getStickyHeaderClearance(extraMarginPx = 10): number {
  if (typeof document === 'undefined') return 72;
  const header = document.querySelector<HTMLElement>('header.sticky, header');
  const h = header ? header.getBoundingClientRect().height : 0;
  return Math.max(0, Math.round(h)) + extraMarginPx;
}
