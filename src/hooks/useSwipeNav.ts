import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * PROTECTED FEATURE - do NOT delete or replace (see PROTECTED_FEATURES.md). Used by the shop, owner hub and manager orders;
 * `npm run build` fails if it is unwired.
 *
 * Finger-following horizontal swipe between ordered items (e.g. sub-categories).
 *
 * - Content tracks the finger / mouse 1:1 while dragging (transform only, no re-render per frame).
 * - Fast flick OR drag past ~18% of the width commits; otherwise it springs back.
 * - Rubber-bands at the first/last item (never wraps).
 * - Vertical scrolling stays native (touch-action: pan-y), so it never fights page scroll.
 * - A drag never triggers a click on whatever was under the finger.
 * - Respects prefers-reduced-motion.
 *
 * Attach `ref` to the swiped content wrapper. `index` is the current position, `count` the total.
 */
export interface SwipeNavOptions {
  index: number;
  count: number;
  enabled?: boolean;
  /** go around: swiping past the last item lands on the first, and the other way round (default off) */
  wrap?: boolean;
  onChange: (nextIndex: number) => void;
}

const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const IGNORE = 'input, select, textarea, [data-prevent-subcat-swipe="true"]';

const shouldSkipSwipeMotion = (): boolean => {
  if (typeof document !== 'undefined') {
    const cls = document.documentElement.classList;
    if (
      cls.contains('np-no-animations') ||
      cls.contains('np-no-anim-category-tabs') ||
      cls.contains('np-no-anim-transitions')
    ) {
      return true;
    }
  }
  return false;
};

export function useSwipeNav<T extends HTMLElement>({ index, count, enabled = true, wrap = false, onChange }: SwipeNavOptions) {
  const ref = useRef<T | null>(null);
  const [node, setNode] = useState<T | null>(null);
  // callback ref: the swiped element may mount later (e.g. after login), so listeners attach when it appears
  const setRef = useCallback((n: T | null) => { ref.current = n; setNode(n); }, []);
  const live = useRef({ index, count, enabled, wrap, onChange });
  live.current = { index, count, enabled, wrap, onChange };
  const enterDir = useRef<0 | 1 | -1>(0);
  const prevIndex = useRef(index);

  // Enter animation when the index changes (by swipe or by tapping a pill): new content slides in quickly.
  useLayoutEffect(() => {
    const el = ref.current;
    const from = prevIndex.current;
    prevIndex.current = index;
    if (!el || from === index) return;
    if (shouldSkipSwipeMotion()) return;
    const dir = enterDir.current || (index > from ? 1 : -1); // 1 = came from the right
    enterDir.current = 0;
    el.getAnimations?.().forEach((a) => a.cancel());
    el.animate?.(
      [
        { transform: `translate3d(${dir * 56}px,0,0)`, opacity: 0.35 },
        { transform: 'translate3d(0,0,0)', opacity: 1 },
      ],
      { duration: 200, easing: EASE }
    );
  }, [index]);

  useEffect(() => {
    const el = node;
    if (!el) return;
    el.style.touchAction = 'pan-y';

    let id = -1;
    let startX = 0, startY = 0, dx = 0;
    let locked: 'x' | 'y' | null = null;
    let samples: { x: number; t: number }[] = [];
    let raf = 0;
    let suppressClick = false;
    let gestureChecked = false;
    const activeTouchIds = new Set<number>();

    const isPinchActive = () =>
      activeTouchIds.size > 1 ||
      el.dataset.pinchActive === 'true' ||
      Boolean(el.querySelector('[data-pinch-active="true"]'));

    const apply = () => {
      raf = 0;
      const { index: i, count: c, wrap: w } = live.current;
      let x = dx;
      // rubber band past the ends (not when the list goes around)
      if (!w && ((x > 0 && i <= 0) || (x < 0 && i >= c - 1))) x *= 0.3;
      el.style.transform = `translate3d(${x}px,0,0)`;
      el.style.opacity = String(Math.max(0.55, 1 - Math.abs(x) / (el.clientWidth * 1.4 || 1)));
    };

    const reset = (animate: boolean) => {
      if (raf) cancelAnimationFrame(raf), (raf = 0);
      const from = el.style.transform || 'translate3d(0,0,0)';
      const fromOpacity = el.style.opacity || '1';
      el.style.transform = '';
      el.style.opacity = '';
      el.style.willChange = '';
      el.style.userSelect = '';
      if (animate && el.animate && !shouldSkipSwipeMotion()) {
        el.animate(
          [{ transform: from, opacity: fromOpacity }, { transform: 'translate3d(0,0,0)', opacity: '1' }],
          { duration: 180, easing: EASE }
        );
      }
    };

    const down = (e: PointerEvent) => {
      if (e.pointerType === 'touch') activeTouchIds.add(e.pointerId);
      if (isPinchActive()) {
        if (id !== -1) {
          const pid = id;
          id = -1;
          locked = null;
          try { el.releasePointerCapture(pid); } catch { /* ignore */ }
          reset(false);
        }
        return;
      }
      if (!live.current.enabled || live.current.count <= 1) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (id !== -1) return;
      if ((e.target as HTMLElement | null)?.closest(IGNORE)) return;
      if (e.clientX <= 30 && (e.pointerType === 'touch' || (typeof window !== 'undefined' && window.innerWidth <= 1024))) return;
      id = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      dx = 0;
      locked = null;
      gestureChecked = false;
      samples = [{ x: e.clientX, t: performance.now() }];
    };

    const move = (e: PointerEvent) => {
      if (isPinchActive()) {
        if (id !== -1) {
          const pid = id;
          id = -1;
          locked = null;
          try { el.releasePointerCapture(pid); } catch { /* ignore */ }
          reset(false);
        }
        return;
      }
      if (e.pointerId !== id) return;
      const mx = e.clientX - startX;
      const my = e.clientY - startY;
      if (!locked) {
        if (Math.abs(mx) < 10 && Math.abs(my) < 10) return;
        locked = Math.abs(mx) > Math.abs(my) * 1.5 ? 'x' : 'y';
      }
      if (locked === 'x' && !gestureChecked) {
        gestureChecked = true;
        // A picture gallery owns the swipe while it still has a picture in that direction; at its first/last picture the sub-category swipe takes over.
        const g = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-gallery-count]');
        if (g) {
          const gi = Number(g.dataset.galleryIndex), gc = Number(g.dataset.galleryCount);
          if (mx < 0 ? gi < gc - 1 : gi > 0) { id = -1; locked = null; try { el.releasePointerCapture(e.pointerId); } catch { /* ignore */ } return; }
        }
        el.getAnimations?.().forEach((a) => a.cancel());
        el.style.willChange = 'transform, opacity';
        el.style.userSelect = 'none';
        if (e.pointerType === 'mouse') {
          try { el.setPointerCapture(id); } catch { /* ignore */ }
        }
      }
      if (locked !== 'x') return;
      dx = mx;
      const now = performance.now();
      samples.push({ x: e.clientX, t: now });
      while (samples.length > 2 && now - samples[0].t > 100) samples.shift();
      if (!raf) raf = requestAnimationFrame(apply);
    };

    const end = (e: PointerEvent, cancelled = false) => {
      if (e.pointerType === 'touch') activeTouchIds.delete(e.pointerId);
      if (e.pointerId !== id) return;
      const wasX = locked === 'x';
      const pid = id;
      id = -1;
      locked = null;
      try { el.releasePointerCapture(pid); } catch { /* ignore */ }
      if (!wasX) return;

      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 60);

      const { index: i, count: c, wrap: w, onChange: cb } = live.current;
      const first = samples[0];
      const last = samples[samples.length - 1];
      const dt = Math.max(1, last.t - first.t);
      const v = (last.x - first.x) / dt; // px per ms, negative = flicking left
      const width = el.clientWidth || window.innerWidth;
      const commit = !cancelled && (Math.abs(dx) > width * 0.15 || Math.abs(v) > 0.35) && Math.abs(dx) > 14;
      const dir = (dx < 0 || (dx === 0 && v < 0)) ? 1 : -1; // 1 = go to next item
      const target = w ? (i + dir + c) % c : i + dir;

      if (commit && target >= 0 && target <= c - 1) {
        enterDir.current = dir === 1 ? 1 : -1;
        if (raf) cancelAnimationFrame(raf), (raf = 0);
        el.style.transform = '';
        el.style.opacity = '';
        el.style.willChange = '';
        el.style.userSelect = '';
        try { navigator.vibrate?.(8); } catch { /* ignore */ }
        cb(target);
      } else {
        reset(true);
      }
    };

    const up = (e: PointerEvent) => end(e);
    const cancel = (e: PointerEvent) => end(e, true);
    const click = (e: MouseEvent) => {
      if (suppressClick) { e.stopPropagation(); e.preventDefault(); }
    };

    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', cancel);
    el.addEventListener('click', click, true);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', cancel);
      el.removeEventListener('click', click, true);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [node]);

  return setRef;
}
