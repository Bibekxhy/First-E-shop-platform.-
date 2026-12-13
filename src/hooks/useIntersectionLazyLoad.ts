import { RefObject, useEffect, useState } from 'react';

type VisibleCallback = () => void;

interface ObserverBucket {
  observer: IntersectionObserver;
  callbacks: Map<Element, VisibleCallback>;
}

const observerBuckets = new Map<string, ObserverBucket>();

function getObserverBucket(rootMargin: string, threshold: number): ObserverBucket | null {
  if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
    return null;
  }

  const key = `${rootMargin}::${threshold}`;
  const existing = observerBuckets.get(key);
  if (existing) return existing;

  const callbacks = new Map<Element, VisibleCallback>();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting && entry.intersectionRatio <= 0) continue;
        const cb = callbacks.get(entry.target);
        if (cb) {
          callbacks.delete(entry.target);
          observer.unobserve(entry.target);
          cb();
        }
      }
    },
    { rootMargin, threshold }
  );

  const bucket: ObserverBucket = { observer, callbacks };
  observerBuckets.set(key, bucket);
  return bucket;
}

export function observeLazyElement(
  el: Element,
  onVisible: VisibleCallback,
  rootMargin = '250px 0px',
  threshold = 0.01
): () => void {
  const bucket = getObserverBucket(rootMargin, threshold);
  if (!bucket) {
    onVisible();
    return () => {};
  }

  bucket.callbacks.set(el, onVisible);
  bucket.observer.observe(el);

  return () => {
    bucket.callbacks.delete(el);
    bucket.observer.unobserve(el);
  };
}

export interface UseIntersectionLazyLoadOptions {
  enabled?: boolean;
  rootMargin?: string;
  threshold?: number;
}

/**
 * Observes a DOM element with a shared IntersectionObserver and latches `true`
 * as soon as the element enters (or approaches within `rootMargin`) the viewport.
 */
export function useIntersectionLazyLoad(
  ref: RefObject<Element | null>,
  options: UseIntersectionLazyLoadOptions = {}
): boolean {
  const { enabled = true, rootMargin = '250px 0px', threshold = 0.01 } = options;
  const [isInView, setIsInView] = useState<boolean>(
    () => !enabled || typeof IntersectionObserver === 'undefined'
  );

  useEffect(() => {
    if (!enabled) {
      setIsInView(true);
      return;
    }
    if (isInView) return;

    const el = ref.current;
    if (!el) return;

    return observeLazyElement(
      el,
      () => setIsInView(true),
      rootMargin,
      threshold
    );
  }, [enabled, isInView, ref, rootMargin, threshold]);

  return isInView;
}
