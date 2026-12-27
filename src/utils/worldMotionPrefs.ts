import { useEffect, useState } from 'react';

/**
 * Reactively reads the customer's OS/browser `prefers-reduced-motion: reduce` preference.
 * Kept available for non-opt-in subtle chrome transitions; explicitly opted-in customer
 * Grid 4 world animations remain governed by the customer's Settings -> Animations switch
 * and store-level animation toggles so Android Battery Saver / OS reduced-motion flags
 * never silently break an animation the customer deliberately turned ON.
 */
export function useReducedMotionPref(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    let mql: MediaQueryList;
    try {
      mql = window.matchMedia('(prefers-reduced-motion: reduce)');
    } catch {
      return;
    }
    const update = () => setReduced(mql.matches);
    update();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', update);
      return () => mql.removeEventListener('change', update);
    }
    // Legacy Safari fallback
    mql.addListener?.(update);
    return () => mql.removeListener?.(update);
  }, []);

  return reduced;
}

function isBlockingModalOpen(): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  const ds = document.body.dataset;
  return (
    ds.npAppModalOpen === 'true' ||
    ds.npFullViewOpen === 'true' ||
    ds.npOwnerToolOpen === 'true'
  );
}

/**
 * Returns true whenever the browser tab is hidden OR a tracked full-screen app modal
 * is actively covering the storefront. Observes explicit modal dataset flags rather than
 * generic `overflow-hidden` classes so lingering drawer transitions or third-party styles
 * can never leave particle canvases permanently frozen.
 */
export function useModalOrTabPaused(enabled: boolean): boolean {
  const [paused, setPaused] = useState<boolean>(() => {
    if (!enabled || typeof document === 'undefined') return false;
    return document.hidden || isBlockingModalOpen();
  });

  useEffect(() => {
    if (!enabled || typeof document === 'undefined') {
      setPaused(false);
      return;
    }

    const sync = () => {
      const next = document.hidden || isBlockingModalOpen();
      setPaused((prev) => (prev === next ? prev : next));
    };

    sync();
    document.addEventListener('visibilitychange', sync);

    let observer: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined' && document.body) {
      observer = new MutationObserver(sync);
      observer.observe(document.body, {
        attributes: true,
        attributeFilter: [
          'data-np-app-modal-open',
          'data-np-full-view-open',
          'data-np-owner-tool-open',
        ],
      });
    }

    return () => {
      document.removeEventListener('visibilitychange', sync);
      observer?.disconnect();
    };
  }, [enabled]);

  return paused;
}

/**
 * Returns true while the customer is actively scrolling the catalog, settling back
 * to false shortly after scroll stops so foreground world edge effects (flames, tails,
 * clouds) softly yield visibility to bottom-row product cards and prices.
 */
export function useActiveScrollDim(enabled: boolean, settleMs = 460): boolean {
  const [scrolling, setScrolling] = useState(false);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      setScrolling(false);
      return;
    }

    let timer: number | null = null;
    const onScroll = () => {
      setScrolling((prev) => (prev ? prev : true));
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        setScrolling(false);
      }, settleMs);
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [enabled, settleMs]);

  return scrolling;
}

/**
 * Attaches a non-blocking tap-to-skip listener during foreground world intro cinematics
 * so shoppers who want to browse products immediately can tap anywhere on the catalog
 * (after a short grace period so the Grid 4 tap itself never skips the intro).
 */
export function useTapToSkipIntro(
  active: boolean,
  onSkip: () => void,
  gracePeriodMs = 480
): void {
  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    const armedAt = performance.now() + gracePeriodMs;
    const onPointerDown = (ev: PointerEvent) => {
      if (performance.now() < armedAt) return;
      const target = ev.target as HTMLElement | null;
      // Ignore taps on header controls (grid buttons, menu, search) so switching/replaying works normally
      if (target?.closest('header, [data-grid-col-btn], [role="dialog"]')) return;
      onSkip();
    };
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [active, onSkip, gracePeriodMs]);
}

/**
 * Loads a canvas sprite sheet image with `referrerPolicy="no-referrer"` and automatic
 * retry on transient network / preview-proxy 429 failures so sprites never stay permanently blank.
 */
export function loadSpriteImageWithRetry(
  url: string,
  onImage: (img: HTMLImageElement) => void,
  maxRetries = 3
): () => void {
  if (!url || typeof window === 'undefined') return () => {};
  let cancelled = false;
  let retryTimer: number | null = null;
  let attempts = 0;

  const attemptLoad = () => {
    if (cancelled) return;
    const img = new window.Image();
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => {
      if (cancelled || attempts >= maxRetries) return;
      attempts += 1;
      const delayMs = 700 * attempts;
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        attemptLoad();
      }, delayMs);
    };
    const sep = url.includes('?') ? '&' : '?';
    img.src = attempts === 0 ? url : `${url}${sep}retry=${attempts}`;
    onImage(img);
  };

  attemptLoad();

  return () => {
    cancelled = true;
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
  };
}

export type WorldSensoryStyle =
  | 'tsukuyomi'
  | 'baryon'
  | 'jiraiya'
  | 'hinata'
  | 'shadow-monarch'
  | 'saitama';
export type WorldHapticProfile = 'inhale' | WorldSensoryStyle;

const HAPTIC_PATTERNS: Record<WorldHapticProfile, number | number[]> = {
  inhale: [16, 48, 24],
  // Massive Mangekyo blast slam (260ms) -> slow exponential PWM vibration drain (~1.55s total)
  tsukuyomi: [260, 24, 175, 32, 130, 42, 96, 52, 70, 64, 50, 76, 36, 90, 24, 106, 16, 122, 10],
  // Heavy Baryon nuclear slam (290ms) -> deep slow-draining Kurama seismic tail (~1.62s total)
  baryon: [290, 24, 190, 32, 140, 42, 102, 54, 74, 66, 52, 78, 36, 92, 24, 108, 15, 124, 10],
  // Big heavenly blast pop (230ms) -> slow rolling bouncy vibration drain (~1.42s total)
  jiraiya: [230, 28, 155, 36, 112, 46, 80, 56, 56, 68, 38, 82, 24, 96, 15, 110, 10],
  // Strong twin-lion blast bloom (200ms) -> gentle warm slow-draining pulse (~1.30s total)
  hinata: [200, 30, 138, 38, 98, 48, 68, 60, 46, 74, 30, 88, 18, 102, 10],
  // Abyssal Shadow Monarch ARISE drop (250ms) -> deep resonant dark-mana drain (~1.48s total)
  'shadow-monarch': [250, 26, 170, 34, 125, 44, 88, 56, 62, 68, 42, 82, 26, 98, 14],
  // One Punch Man tectonic shockwave slam (310ms) -> rolling earthquake aftershock rumble (~1.52s total)
  saitama: [310, 22, 195, 30, 145, 40, 105, 52, 74, 64, 48, 78, 30, 92, 16],
};

/**
 * Triggers a tailored tactile haptic pulse on supported mobile browsers (Android Chrome, etc.)
 * without ever throwing on iOS Safari or desktop browsers.
 */
export function triggerWorldHaptic(profile: WorldHapticProfile): void {
  if (profile === 'jiraiya') return;
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(HAPTIC_PATTERNS[profile]);
  } catch {
    // Ignore browser autoplay/haptic policy rejections silently
  }
}

export function cancelWorldHaptic(): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(0);
  } catch {
    // Ignore
  }
}

const SEISMIC_HEADER_CLASSES = [
  'np-world-header-jolt',
  'np-world-header-jolt--tsukuyomi',
  'np-world-header-jolt--baryon',
  'np-world-header-jolt--jiraiya',
  'np-world-header-jolt--hinata',
  'np-world-header-jolt--shadow-monarch',
  'np-world-header-jolt--saitama',
] as const;

const SEISMIC_BACKDROP_CLASSES = [
  'np-world-backdrop-punch',
  'np-world-backdrop-punch--tsukuyomi',
  'np-world-backdrop-punch--baryon',
  'np-world-backdrop-punch--jiraiya',
  'np-world-backdrop-punch--hinata',
  'np-world-backdrop-punch--shadow-monarch',
  'np-world-backdrop-punch--saitama',
] as const;

/**
 * Clears all whole-show header & backdrop seismic classes safely.
 * Note: We intentionally animate `header`, `[data-tsukuyomi-shake-target]`, and `[data-world-backdrop]`
 * independently instead of transforming `#np-app-shell`, so `position: sticky` on the header NEVER breaks.
 */
export function clearWholeShowSeismic(): void {
  if (typeof document === 'undefined') return;
  const header = document.querySelector<HTMLElement>('#np-app-shell > header');
  if (header) {
    header.classList.remove(...SEISMIC_HEADER_CLASSES);
  }
  document
    .querySelectorAll<HTMLElement>('[data-world-backdrop="true"]')
    .forEach((el) => el.classList.remove(...SEISMIC_BACKDROP_CLASSES));
}

/**
 * Fires synchronized whole-show recoil across the sticky header and world backdrop
 * (paired with each overlay's main catalog camera shake) for a true full-viewport sensory impact.
 */
export function triggerWholeShowSeismic(
  style: WorldSensoryStyle,
  durationMs: number,
  schedule: (fn: () => void, ms: number) => void
): void {
  if (style === 'jiraiya') return;
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  clearWholeShowSeismic();
  const headerClass = `np-world-header-jolt--${style}`;
  const backdropClass = `np-world-backdrop-punch--${style}`;

  window.requestAnimationFrame(() => {
    const header = document.querySelector<HTMLElement>('#np-app-shell > header');
    if (header) {
      header.classList.add('np-world-header-jolt', headerClass);
    }
    document
      .querySelectorAll<HTMLElement>('[data-world-backdrop="true"]')
      .forEach((el) => el.classList.add('np-world-backdrop-punch', backdropClass));
  });

  schedule(() => {
    clearWholeShowSeismic();
  }, durationMs + 60);
}

export interface MobileGpuProfile {
  tier: 'lite' | 'balanced' | 'high';
  maxDpr: number;
  particleScale: number;
  allowPerCardWave: boolean;
}

let cachedGpuProfile: MobileGpuProfile | null = null;

/**
 * Classifies device GPU headroom once per session so mid-range and budget phones stay
 * locked at 60fps during explosions while flagship phones and desktops run full fidelity.
 */
export function getMobileGpuProfile(): MobileGpuProfile {
  if (cachedGpuProfile) return cachedGpuProfile;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { tier: 'high', maxDpr: 1.35, particleScale: 1, allowPerCardWave: true };
  }

  const nav = navigator as Navigator & { deviceMemory?: number };
  const mem = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 8;
  const cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : 8;
  const isSmallScreen = (window.innerWidth || 390) < 540;

  if (mem <= 3 || (isSmallScreen && cores <= 4)) {
    cachedGpuProfile = {
      tier: 'lite',
      maxDpr: 1.35,
      particleScale: 0.68,
      allowPerCardWave: false,
    };
  } else if (isSmallScreen || mem <= 4 || cores <= 6) {
    cachedGpuProfile = {
      tier: 'balanced',
      maxDpr: 1.75,
      particleScale: 0.86,
      allowPerCardWave: true,
    };
  } else {
    cachedGpuProfile = {
      tier: 'high',
      maxDpr: 2.0,
      particleScale: 1.0,
      allowPerCardWave: true,
    };
  }

  return cachedGpuProfile;
}

const decodedImageCache = new Set<string>();
const decodingPromiseCache = new Map<string, Promise<void>>();
const decodedImageRefs: HTMLImageElement[] = [];

function ensureImageDecoded(src: string, highPriority: boolean): Promise<void> {
  if (!src || typeof window === 'undefined') return Promise.resolve();
  if (decodedImageCache.has(src)) return Promise.resolve();
  const existing = decodingPromiseCache.get(src);
  if (existing) return existing;

  const p = new Promise<void>((resolve) => {
    const img = new window.Image();
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    if (highPriority && 'fetchPriority' in img) {
      try {
        (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = 'high';
      } catch {
        // Ignore browsers without fetchPriority
      }
    }
    const finish = () => {
      decodedImageCache.add(src);
      decodingPromiseCache.delete(src);
      if (decodedImageRefs.length < 48) {
        decodedImageRefs.push(img);
      }
      resolve();
    };
    const fail = () => {
      decodingPromiseCache.delete(src);
      if (img.complete && img.naturalWidth > 0) {
        decodedImageCache.add(src);
      }
      resolve();
    };
    img.src = src;
    if (typeof img.decode === 'function') {
      img.decode().then(finish).catch(fail);
    } else {
      img.onload = finish;
      img.onerror = fail;
    }
  });
  decodingPromiseCache.set(src, p);
  return p;
}

export function isWorldImageDecoded(src: string): boolean {
  return Boolean(src) && decodedImageCache.has(src);
}

export function waitForWorldImagesDecoded(urls: string[], timeoutMs = 450): Promise<void> {
  const list = urls.filter(Boolean);
  if (list.length === 0 || typeof window === 'undefined') return Promise.resolve();
  if (list.every((u) => decodedImageCache.has(u))) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(done, timeoutMs);
    Promise.all(list.map((u) => ensureImageDecoded(u, true))).then(done, done);
  });
}

/**
 * Preloads and GPU-decodes (img.decode()) world artwork ahead of detonation so zero images
 * stall the main thread or GPU uploader mid-explosion.
 * Auto-optimizes for mobile phones & Save-Data connections: defers speculative background
 * predecoding so visible catalog thumbnails win initial bandwidth, while leaving urgent
 * on-demand Grid 4 launches (spacingMs <= 0 / waitForWorldImagesDecoded) instant and crisp.
 */
export function predecodeWorldImages(
  urls: string[],
  spacingMs: number,
  isBlocked: () => boolean
): () => void {
  if (typeof window === 'undefined') return () => {};
  let cancelled = false;
  const timers: number[] = [];
  let idleHandle: number | null = null;

  const isUrgent = spacingMs <= 0;
  const conn = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;

  // Respect mobile Data Saver for speculative background prefetches (on-demand Grid 4 blasts still decode cleanly)
  if (!isUrgent && conn?.saveData) {
    return () => {};
  }

  const isMobileViewport = (window.innerWidth || 1024) < 640;
  const isSlowLink = conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g';
  const mobileProfile = getMobileGpuProfile();
  const deferBackground = !isUrgent && (isMobileViewport || isSlowLink || mobileProfile.tier !== 'high');
  const effectiveSpacing = deferBackground ? Math.max(spacingMs, 220) : spacingMs;
  const initialDelayMs = deferBackground ? (isSlowLink ? 2400 : 1400) : 0;

  const loadOne = (src: string) => {
    if (cancelled || isBlocked() || decodedImageCache.has(src)) return;
    void ensureImageDecoded(src, isUrgent);
  };

  const scheduleQueue = () => {
    if (cancelled) return;
    urls.filter(Boolean).forEach((src, index) => {
      if (decodedImageCache.has(src)) return;
      if (effectiveSpacing <= 0) {
        loadOne(src);
        return;
      }
      const id = window.setTimeout(() => {
        loadOne(src);
      }, index * effectiveSpacing);
      timers.push(id);
    });
  };

  if (initialDelayMs > 0) {
    const startTimer = window.setTimeout(() => {
      if (cancelled) return;
      const ric = (window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      }).requestIdleCallback;
      if (typeof ric === 'function') {
        idleHandle = ric(() => {
          idleHandle = null;
          scheduleQueue();
        }, { timeout: 2200 });
      } else {
        scheduleQueue();
      }
    }, initialDelayMs);
    timers.push(startTimer);
  } else {
    scheduleQueue();
  }

  return () => {
    cancelled = true;
    timers.forEach((id) => window.clearTimeout(id));
    if (idleHandle !== null) {
      const cic = (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
      cic?.(idleHandle);
    }
  };
}

const REALM_SURFACE_CLASSES: Record<WorldSensoryStyle, string> = {
  tsukuyomi: 'np-tsukuyomi-active',
  baryon: 'np-baryon-active',
  jiraiya: 'np-jiraiya-active',
  hinata: 'np-hinata-active',
  'shadow-monarch': 'np-shadow-monarch-active',
  saitama: 'np-saitama-active',
};

/**
 * Applies or clears the realm surface class directly on #np-app-shell so the realm styling
 * takes effect behind the passing transition with ZERO mid-blast React tree re-render.
 * Saitama intentionally preserves the customer's live Light/Dark storefront theme so future
 * frontend changes always stay crisp and native.
 */
export function applyImmediateWorldSurface(style: WorldSensoryStyle, active: boolean): void {
  if (typeof document === 'undefined') return;
  const shell = document.getElementById('np-app-shell');
  if (!shell) return;
  const realmClass = REALM_SURFACE_CLASSES[style];
  const forcesDark = style !== 'saitama';
  if (active) {
    if (forcesDark) {
      if (!shell.classList.contains('dark')) {
        shell.dataset.npWorldForcedDark = style;
      }
      shell.classList.add('dark', realmClass, 'np-world-surface-immediate');
    } else {
      shell.classList.add(realmClass, 'np-world-surface-immediate');
    }
  } else {
    shell.classList.remove(realmClass, 'np-world-surface-immediate');
    if (shell.dataset.npWorldForcedDark === style) {
      shell.classList.remove('dark');
      delete shell.dataset.npWorldForcedDark;
    }
  }
}


