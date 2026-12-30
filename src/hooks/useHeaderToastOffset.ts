import { useCallback, useEffect, useState } from 'react';

/**
 * Measures the visible bottom edge of the sticky `<header>` (whether 1-row desktop,
 * 2-row mobile, or with promotional banners) and returns a safe `top` offset in pixels
 * so floating notifications never overlap or clip behind the navigation bar.
 */
export function measureHeaderToastTop(gapPx = 10): number {
  if (typeof document === 'undefined') return 76;
  const header = document.querySelector<HTMLElement>('header');
  if (!header) return 16;
  const rect = header.getBoundingClientRect();
  const bottom = Number.isFinite(rect.bottom) ? Math.max(0, rect.bottom) : 0;
  return Math.max(12, Math.min(220, Math.round(bottom + gapPx)));
}

/**
 * Tracks the live header clearance offset only while a notification is active.
 */
export function useHeaderToastOffset(active: boolean, gapPx = 10): number {
  const [topPx, setTopPx] = useState<number>(() => (active ? measureHeaderToastTop(gapPx) : 76));

  const sync = useCallback(() => {
    setTopPx(measureHeaderToastTop(gapPx));
  }, [gapPx]);

  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    sync();
    window.addEventListener('resize', sync, { passive: true });
    window.addEventListener('scroll', sync, { passive: true });

    let ro: ResizeObserver | null = null;
    const header = document.querySelector<HTMLElement>('header');
    if (header && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(sync);
      ro.observe(header);
    }

    return () => {
      window.removeEventListener('resize', sync);
      window.removeEventListener('scroll', sync);
      ro?.disconnect();
    };
  }, [active, sync]);

  return topPx;
}

/**
 * Coordinates top-of-screen notifications so secondary alerts shift down cleanly
 * whenever a high-priority order update banner or customer inbox popup is visible.
 */
export function useTopBannerBusy(): boolean {
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let bannerOpen = false;
    let inboxOpen = false;
    const sync = () => setBusy(bannerOpen || inboxOpen);
    const onBanner = (e: Event) => {
      bannerOpen = Boolean((e as CustomEvent).detail);
      sync();
    };
    const onInbox = (e: Event) => {
      inboxOpen = Boolean((e as CustomEvent).detail);
      sync();
    };
    window.addEventListener('np-order-banner-open', onBanner);
    window.addEventListener('np-inbox-toast-open', onInbox);
    return () => {
      window.removeEventListener('np-order-banner-open', onBanner);
      window.removeEventListener('np-inbox-toast-open', onInbox);
    };
  }, []);

  return busy;
}
