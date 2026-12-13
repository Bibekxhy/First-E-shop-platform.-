export interface CenteredScrollInput {
  currentScrollLeft: number;
  containerClientWidth: number;
  containerScrollWidth: number;
  containerLeft: number;
  containerClientLeft?: number;
  itemLeft: number;
  itemWidth: number;
}

export interface CenteredScrollResult {
  targetScrollLeft: number;
  maxScrollLeft: number;
  delta: number;
  canScroll: boolean;
}

export interface CenterHorizontalItemOptions {
  behavior?: ScrollBehavior;
}

const REDUCED_MOTION_ROOT_CLASSES = [
  'np-no-animations',
  'np-no-anim-category-tabs',
  'np-no-anim-transitions'
] as const;

export const prefersReducedCategoryScrollMotion = (): boolean => {
  if (typeof document !== 'undefined') {
    const cls = document.documentElement.classList;
    for (const c of REDUCED_MOTION_ROOT_CLASSES) {
      if (cls.contains(c)) return true;
    }
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  }
  return false;
};

/**
 * Computes the clamped horizontal `scrollLeft` required to place an item's
 * visual center at the visual center of its scrollable container using live
 * rendered geometry (viewport- and zoom-agnostic, no hardcoded widths/indices).
 */
export const computeCenteredHorizontalScrollLeft = (
  input: CenteredScrollInput
): CenteredScrollResult => {
  const {
    currentScrollLeft,
    containerClientWidth,
    containerScrollWidth,
    containerLeft,
    containerClientLeft = 0,
    itemLeft,
    itemWidth
  } = input;

  const safeCurrent = Number.isFinite(currentScrollLeft) ? Math.max(0, currentScrollLeft) : 0;
  const maxScrollLeft = Math.max(0, containerScrollWidth - containerClientWidth);

  if (
    !Number.isFinite(maxScrollLeft) ||
    !Number.isFinite(containerClientWidth) ||
    !Number.isFinite(itemWidth) ||
    !Number.isFinite(containerLeft) ||
    !Number.isFinite(itemLeft) ||
    containerClientWidth <= 0 ||
    itemWidth <= 0 ||
    maxScrollLeft <= 1
  ) {
    const clampedCurrent = Math.max(0, Math.min(Number.isFinite(maxScrollLeft) ? maxScrollLeft : 0, safeCurrent));
    return {
      targetScrollLeft: clampedCurrent,
      maxScrollLeft: Number.isFinite(maxScrollLeft) ? maxScrollLeft : 0,
      delta: 0,
      canScroll: false
    };
  }

  const containerVisualCenter = containerLeft + containerClientLeft + containerClientWidth / 2;
  const itemVisualCenter = itemLeft + itemWidth / 2;
  const rawTarget = safeCurrent + (itemVisualCenter - containerVisualCenter);
  const targetScrollLeft = Math.max(0, Math.min(maxScrollLeft, rawTarget));

  return {
    targetScrollLeft,
    maxScrollLeft,
    delta: targetScrollLeft - safeCurrent,
    canScroll: true
  };
};

/**
 * Smoothly scrolls `container` horizontally so `item` finishes in the visual
 * center of `container` (clamped strictly to `[0, scrollWidth - clientWidth]`).
 */
export const centerHorizontalItem = (
  container: HTMLElement | null | undefined,
  item: HTMLElement | null | undefined,
  options?: CenterHorizontalItemOptions
): CenteredScrollResult | null => {
  if (!container || !item) return null;
  if (typeof item.isConnected === 'boolean' && !item.isConnected) return null;
  if (!container.contains(item)) return null;

  const cRect = container.getBoundingClientRect();
  const iRect = item.getBoundingClientRect();

  const result = computeCenteredHorizontalScrollLeft({
    currentScrollLeft: container.scrollLeft,
    containerClientWidth: container.clientWidth,
    containerScrollWidth: container.scrollWidth,
    containerLeft: cRect.left,
    containerClientLeft: container.clientLeft,
    itemLeft: iRect.left,
    itemWidth: iRect.width
  });

  if (!result.canScroll) {
    if (container.scrollLeft !== 0 && container.scrollWidth <= container.clientWidth + 1) {
      container.scrollLeft = 0;
    }
    return result;
  }

  if (Math.abs(result.delta) < 0.75) {
    return result;
  }

  const requestedBehavior = options?.behavior ?? 'smooth';
  const effectiveBehavior: ScrollBehavior =
    requestedBehavior === 'auto' || requestedBehavior === 'instant' || prefersReducedCategoryScrollMotion()
      ? 'auto'
      : 'smooth';

  if (typeof container.scrollTo === 'function') {
    try {
      container.scrollTo({
        left: result.targetScrollLeft,
        behavior: effectiveBehavior
      });
      return result;
    } catch {
      // Fallback for older webviews that reject ScrollToOptions
    }
  }

  container.scrollLeft = result.targetScrollLeft;
  return result;
};
