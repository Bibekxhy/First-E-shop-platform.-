import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { centerHorizontalItem } from '../utils/horizontalScrollCenter';

export interface UseCenteredCategoryNavOptions {
  /** Currently active category/tab key, or null/undefined when none is selected. */
  activeKey: string | number | null | undefined;
  /** CSS selector matching the currently active category element inside the container. */
  activeSelector?: string;
  /** CSS selector matching clickable category items inside the container. */
  itemSelector?: string;
  /** Optional signature (e.g., joined IDs or count) when category items are added/removed/reordered. */
  itemsSignature?: string | number;
  /** Scroll behavior for active selection changes and repeat clicks. */
  behavior?: ScrollBehavior;
  /** Re-center when a user clicks an already-active item after manually scrolling away. */
  recenterOnRepeatClick?: boolean;
}

const DEFAULT_ACTIVE_SELECTOR = '[data-cat-active="true"]';
const DEFAULT_ITEM_SELECTOR = 'button, a, [role="tab"], [role="radio"]';

/**
 * Universal horizontal category-navigation hook.
 * Dynamically detects whichever category element is active or clicked,
 * smoothly centers it within the horizontal scroll container's visible area,
 * clamps strictly to `[0, scrollWidth - clientWidth]`, and re-centers cleanly
 * across viewport resizes and dynamic category list updates.
 */
export function useCenteredCategoryNav<T extends HTMLElement = HTMLDivElement>({
  activeKey,
  activeSelector = DEFAULT_ACTIVE_SELECTOR,
  itemSelector = DEFAULT_ITEM_SELECTOR,
  itemsSignature,
  behavior = 'smooth',
  recenterOnRepeatClick = true
}: UseCenteredCategoryNavOptions) {
  const nodeRef = useRef<T | null>(null);
  const [containerNode, setContainerNode] = useState<T | null>(null);

  const containerRef = useCallback((node: T | null) => {
    nodeRef.current = node;
    setContainerNode(node);
  }, []);

  const liveRef = useRef({
    activeKey,
    activeSelector,
    itemSelector,
    behavior,
    recenterOnRepeatClick
  });
  liveRef.current = {
    activeKey,
    activeSelector,
    itemSelector,
    behavior,
    recenterOnRepeatClick
  };

  const hasMountedForNodeRef = useRef(false);
  const prevNodeRef = useRef<T | null>(null);
  const prevActiveKeyRef = useRef<string | number | null | undefined>(activeKey);
  const lastCenteredStampRef = useRef(0);
  const repeatClickRafRef = useRef<number | null>(null);
  const resizeRafRef = useRef<number | null>(null);

  const findActiveElement = useCallback(
    (container: T | null): HTMLElement | null => {
      if (!container) return null;
      return container.querySelector<HTMLElement>(liveRef.current.activeSelector);
    },
    []
  );

  const centerElement = useCallback(
    (el: HTMLElement | null, scrollBehavior: ScrollBehavior = liveRef.current.behavior) => {
      const container = nodeRef.current;
      if (!container || !el) return null;
      return centerHorizontalItem(container, el, { behavior: scrollBehavior });
    },
    []
  );

  const centerActive = useCallback(
    (scrollBehavior: ScrollBehavior = liveRef.current.behavior) => {
      const container = nodeRef.current;
      if (!container) return null;
      if (liveRef.current.activeKey === null || liveRef.current.activeKey === undefined) {
        return null;
      }
      const activeEl = findActiveElement(container);
      if (!activeEl) return null;
      return centerHorizontalItem(container, activeEl, { behavior: scrollBehavior });
    },
    [findActiveElement]
  );

  // Center immediately after React commits active styling / dynamic item updates
  useLayoutEffect(() => {
    if (prevNodeRef.current !== containerNode) {
      prevNodeRef.current = containerNode;
      hasMountedForNodeRef.current = false;
      prevActiveKeyRef.current = activeKey;
    }

    if (!containerNode) return;

    const isInitialMount = !hasMountedForNodeRef.current;
    hasMountedForNodeRef.current = true;
    prevActiveKeyRef.current = activeKey;

    if (activeKey === null || activeKey === undefined) return;

    const activeEl = containerNode.querySelector<HTMLElement>(activeSelector);
    if (!activeEl) return;

    lastCenteredStampRef.current = typeof performance !== 'undefined' ? performance.now() : Date.now();
    // Instant alignment when a strip mounts with an already-selected item; smooth on every interaction afterward
    const effectiveBehavior: ScrollBehavior = isInitialMount ? 'auto' : behavior;
    centerHorizontalItem(containerNode, activeEl, { behavior: effectiveBehavior });
  }, [containerNode, activeKey, activeSelector, itemsSignature, behavior]);

  // Delegated click listener handles tapping an already-active category after manual swipe/scroll,
  // dynamically inspecting whichever element inside the strip was clicked.
  // Also enables smooth horizontal mouse drag-scrolling when the strip overflows on desktop.
  useEffect(() => {
    if (!containerNode) return;

    let suppressClickUntil = 0;
    let dragActive = false;
    let didDrag = false;
    let dragPointerId = -1;
    let startX = 0;
    let startScrollLeft = 0;

    const cleanupDrag = () => {
      if (!dragActive) return;
      dragActive = false;
      dragPointerId = -1;
      containerNode.style.cursor = '';
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragActive || e.pointerId !== dragPointerId) return;
      const dx = e.clientX - startX;
      if (!didDrag) {
        if (Math.abs(dx) < 6) return;
        didDrag = true;
        containerNode.style.cursor = 'grabbing';
      }
      containerNode.scrollLeft = startScrollLeft - dx;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!dragActive || e.pointerId !== dragPointerId) return;
      if (didDrag) {
        suppressClickUntil = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + 120;
      }
      cleanupDrag();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      if (containerNode.scrollWidth <= containerNode.clientWidth + 1) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, select, textarea')) return;

      dragActive = true;
      didDrag = false;
      dragPointerId = e.pointerId;
      startX = e.clientX;
      startScrollLeft = containerNode.scrollLeft;
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    };

    const onClickCapture = (e: MouseEvent) => {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now < suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const onClick = (e: MouseEvent) => {
      if (!liveRef.current.recenterOnRepeatClick) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const clickedItem = target.closest<HTMLElement>(liveRef.current.itemSelector);
      if (!clickedItem || !containerNode.contains(clickedItem)) return;

      const clickStamp = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (repeatClickRafRef.current !== null) {
        cancelAnimationFrame(repeatClickRafRef.current);
      }
      repeatClickRafRef.current = requestAnimationFrame(() => {
        repeatClickRafRef.current = null;
        if (!containerNode.isConnected) return;
        // If React's activeKey effect already centered this interaction, skip duplicate work
        if (lastCenteredStampRef.current >= clickStamp - 4) return;
        if (liveRef.current.activeKey === null || liveRef.current.activeKey === undefined) return;
        if (clickedItem.matches(liveRef.current.activeSelector)) {
          centerHorizontalItem(containerNode, clickedItem, { behavior: liveRef.current.behavior });
        }
      });
    };

    containerNode.addEventListener('pointerdown', onPointerDown);
    containerNode.addEventListener('click', onClickCapture, true);
    containerNode.addEventListener('click', onClick);
    return () => {
      cleanupDrag();
      containerNode.removeEventListener('pointerdown', onPointerDown);
      containerNode.removeEventListener('click', onClickCapture, true);
      containerNode.removeEventListener('click', onClick);
      if (repeatClickRafRef.current !== null) {
        cancelAnimationFrame(repeatClickRafRef.current);
        repeatClickRafRef.current = null;
      }
    };
  }, [containerNode]);

  // Keep the selected category centered across viewport resizes, orientation flips, and zoom changes
  useEffect(() => {
    if (!containerNode) return;
    let prevWidth = containerNode.clientWidth;

    const scheduleResizeRecenter = () => {
      if (resizeRafRef.current !== null) {
        cancelAnimationFrame(resizeRafRef.current);
      }
      resizeRafRef.current = requestAnimationFrame(() => {
        resizeRafRef.current = null;
        if (!containerNode.isConnected) return;
        const nextWidth = containerNode.clientWidth;
        if (Math.abs(nextWidth - prevWidth) < 1) return;
        prevWidth = nextWidth;

        // If resized up to a non-scrollable desktop grid, ensure no stale scrollLeft remains
        if (containerNode.scrollWidth <= containerNode.clientWidth + 1) {
          if (containerNode.scrollLeft !== 0) containerNode.scrollLeft = 0;
          return;
        }

        if (liveRef.current.activeKey === null || liveRef.current.activeKey === undefined) return;
        const activeEl = containerNode.querySelector<HTMLElement>(liveRef.current.activeSelector);
        if (activeEl) {
          centerHorizontalItem(containerNode, activeEl, { behavior: liveRef.current.behavior });
        }
      });
    };

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(scheduleResizeRecenter)
        : null;
    ro?.observe(containerNode);
    window.addEventListener('resize', scheduleResizeRecenter, { passive: true });

    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', scheduleResizeRecenter);
      if (resizeRafRef.current !== null) {
        cancelAnimationFrame(resizeRafRef.current);
        resizeRafRef.current = null;
      }
    };
  }, [containerNode]);

  return {
    containerRef,
    nodeRef,
    centerElement,
    centerActive
  };
}
