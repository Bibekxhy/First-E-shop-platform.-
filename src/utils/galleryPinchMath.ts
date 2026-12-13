/**
 * Pure gesture math for Customer Hub gallery pinch-to-grid scaling.
 *
 * Confirmed gesture mapping:
 * - Pinch two fingers INWARD (distance shrinks / ratio <= 0.78) -> smaller cards (+1 column: 1 -> 2 -> 3 -> 4)
 * - Spread two fingers OUTWARD (distance grows / ratio >= 1.28) -> larger cards (-1 column: 4 -> 3 -> 2 -> 1)
 * - Continuous stepping: resetting/advancing the anchor at each transition allows traversing 1 <-> 2 <-> 3 <-> 4 in one unbroken pinch.
 */

export const MIN_GRID_COLUMNS = 1 as const;
export const MAX_GRID_COLUMNS = 4 as const;
export type GridColumnCount = 1 | 2 | 3 | 4;

export const PINCH_INWARD_RATIO_STEP = 0.78;
export const PINCH_OUTWARD_RATIO_STEP = 1.28;
export const TRACKPAD_PINCH_DELTA_THRESHOLD = 42;
export const PINCH_STEP_COOLDOWN_MS = 110;

export const clampGridColumns = (cols: number): GridColumnCount => {
  const num = Number(cols);
  const rounded = Number.isFinite(num) ? Math.round(num) : 2;
  if (rounded <= 1) return 1;
  if (rounded === 2) return 2;
  if (rounded === 3) return 3;
  return 4;
};

export const stepGridColumns = (
  current: number,
  delta: -1 | 1
): { next: GridColumnCount; changed: boolean } => {
  const cur = clampGridColumns(current);
  const next = clampGridColumns(cur + delta);
  return { next, changed: next !== cur };
};

export interface TouchPinchEvaluationInput {
  currentCols: number;
  anchorDistance: number;
  currentDistance: number;
  now: number;
  lastStepAt: number;
  stepCooldownMs?: number;
}

export interface TouchPinchEvaluationResult {
  nextCols: GridColumnCount;
  changed: boolean;
  nextAnchorDistance: number;
  nextLastStepAt: number;
  previewScale: number;
}

export const evaluateTouchPinchStep = ({
  currentCols,
  anchorDistance,
  currentDistance,
  now,
  lastStepAt,
  stepCooldownMs = PINCH_STEP_COOLDOWN_MS
}: TouchPinchEvaluationInput): TouchPinchEvaluationResult => {
  const cur = clampGridColumns(currentCols);
  const safeAnchor = Math.max(1, anchorDistance);
  const safeCurrent = Math.max(1, currentDistance);
  const ratio = safeCurrent / safeAnchor;
  const cooldownReady = now - lastStepAt >= stepCooldownMs;

  if (cooldownReady && ratio <= PINCH_INWARD_RATIO_STEP) {
    if (cur < MAX_GRID_COLUMNS) {
      const nextCols = clampGridColumns(cur + 1);
      return {
        nextCols,
        changed: true,
        nextAnchorDistance: safeCurrent,
        nextLastStepAt: now,
        previewScale: 1
      };
    }
    // Already at 4 columns: keep anchor up to date so reversing outward responds immediately
    return {
      nextCols: cur,
      changed: false,
      nextAnchorDistance: safeCurrent,
      nextLastStepAt: lastStepAt,
      previewScale: 0.97
    };
  }

  if (cooldownReady && ratio >= PINCH_OUTWARD_RATIO_STEP) {
    if (cur > MIN_GRID_COLUMNS) {
      const nextCols = clampGridColumns(cur - 1);
      return {
        nextCols,
        changed: true,
        nextAnchorDistance: safeCurrent,
        nextLastStepAt: now,
        previewScale: 1
      };
    }
    // Already at 1 column: keep anchor up to date so reversing inward responds immediately
    return {
      nextCols: cur,
      changed: false,
      nextAnchorDistance: safeCurrent,
      nextLastStepAt: lastStepAt,
      previewScale: 1.03
    };
  }

  // Gentle rubber-band feedback at boundaries, slightly broader feedback between steps
  const maxStretch =
    (ratio < 1 && cur >= MAX_GRID_COLUMNS) || (ratio > 1 && cur <= MIN_GRID_COLUMNS)
      ? 0.03
      : 0.06;
  const rawShift = (ratio - 1) * 0.22;
  const clampedShift = Math.max(-maxStretch, Math.min(maxStretch, rawShift));
  const previewScale = Number((1 + clampedShift).toFixed(4));

  return {
    nextCols: cur,
    changed: false,
    nextAnchorDistance: safeAnchor,
    nextLastStepAt: lastStepAt,
    previewScale
  };
};

export interface TrackpadPinchEvaluationInput {
  currentCols: number;
  accumulatedDeltaY: number;
  wheelDeltaY: number;
  now: number;
  lastStepAt: number;
  stepCooldownMs?: number;
  deltaThreshold?: number;
}

export interface TrackpadPinchEvaluationResult {
  nextCols: GridColumnCount;
  changed: boolean;
  nextAccumulatedDeltaY: number;
  nextLastStepAt: number;
  previewScale: number;
}

export const evaluateTrackpadPinchStep = ({
  currentCols,
  accumulatedDeltaY,
  wheelDeltaY,
  now,
  lastStepAt,
  stepCooldownMs = PINCH_STEP_COOLDOWN_MS,
  deltaThreshold = TRACKPAD_PINCH_DELTA_THRESHOLD
}: TrackpadPinchEvaluationInput): TrackpadPinchEvaluationResult => {
  const cur = clampGridColumns(currentCols);
  // Clamp per-event delta so high-speed trackpad momentum ticks don't skip two steps at once
  const clampedTick = Math.max(-80, Math.min(80, wheelDeltaY));
  let nextAcc = accumulatedDeltaY + clampedTick;

  // Prevent building dead-zone debt when pushing past min/max bounds
  if (cur >= MAX_GRID_COLUMNS && nextAcc > 0) nextAcc = 0;
  if (cur <= MIN_GRID_COLUMNS && nextAcc < 0) nextAcc = 0;

  const cooldownReady = now - lastStepAt >= stepCooldownMs;

  if (cooldownReady && nextAcc >= deltaThreshold && cur < MAX_GRID_COLUMNS) {
    return {
      nextCols: clampGridColumns(cur + 1),
      changed: true,
      nextAccumulatedDeltaY: 0,
      nextLastStepAt: now,
      previewScale: 1
    };
  }

  if (cooldownReady && nextAcc <= -deltaThreshold && cur > MIN_GRID_COLUMNS) {
    return {
      nextCols: clampGridColumns(cur - 1),
      changed: true,
      nextAccumulatedDeltaY: 0,
      nextLastStepAt: now,
      previewScale: 1
    };
  }

  // Positive deltaY (pinch inward) -> slightly smaller scale; negative deltaY (spread outward) -> slightly larger scale
  const norm = Math.max(-1, Math.min(1, -nextAcc / Math.max(1, deltaThreshold)));
  const previewScale = Number((1 + norm * 0.045).toFixed(4));

  return {
    nextCols: cur,
    changed: false,
    nextAccumulatedDeltaY: nextAcc,
    nextLastStepAt: lastStepAt,
    previewScale
  };
};

export interface PinchFocalPoint {
  clientX: number;
  clientY: number;
}

export interface FocalCardCandidate {
  id: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const findBestFocalCandidate = (
  candidates: FocalCardCandidate[],
  focalPoint: PinchFocalPoint
): FocalCardCandidate | null => {
  let best: FocalCardCandidate | null = null;
  let bestEdgeDist = Infinity;
  let bestCenterDist = Infinity;

  for (const c of candidates) {
    if (c.right <= c.left || c.bottom <= c.top) continue;
    const clampedX = Math.max(c.left, Math.min(c.right, focalPoint.clientX));
    const clampedY = Math.max(c.top, Math.min(c.bottom, focalPoint.clientY));
    const edgeDist = Math.hypot(focalPoint.clientX - clampedX, focalPoint.clientY - clampedY);
    const centerX = (c.left + c.right) / 2;
    const centerY = (c.top + c.bottom) / 2;
    const centerDist = Math.hypot(focalPoint.clientX - centerX, focalPoint.clientY - centerY);

    if (
      edgeDist < bestEdgeDist - 0.5 ||
      (Math.abs(edgeDist - bestEdgeDist) <= 0.5 && centerDist < bestCenterDist)
    ) {
      bestEdgeDist = edgeDist;
      bestCenterDist = centerDist;
      best = c;
    }
  }

  return best;
};

export const computeFocalAnchor = (
  cardRect: { top: number; height: number },
  focalClientY: number,
  options?: { headerClearance?: number; viewportHeight?: number }
): { anchorRatio: number; targetClientY: number } => {
  const safeHeight = Math.max(1, cardRect.height);
  const cardBottom = cardRect.top + safeHeight;
  const headerClearance = Math.max(0, options?.headerClearance ?? 0);
  const viewportHeight = Math.max(headerClearance + 120, options?.viewportHeight ?? 800);
  const minY = Math.min(viewportHeight - 24, headerClearance + 16);
  const maxY = Math.max(minY, viewportHeight - 24);

  const isNearCardY = focalClientY >= cardRect.top - 24 && focalClientY <= cardBottom + 24;
  if (isNearCardY) {
    const rawRatio = (focalClientY - cardRect.top) / safeHeight;
    return {
      anchorRatio: Math.max(0, Math.min(1, rawRatio)),
      targetClientY: Math.max(minY, Math.min(maxY, focalClientY))
    };
  }

  const cardCenterY = cardRect.top + safeHeight * 0.5;
  return {
    anchorRatio: 0.5,
    targetClientY: Math.max(minY, Math.min(maxY, cardCenterY))
  };
};

export const computePinchTransformOrigin = (
  focalPoint: PinchFocalPoint,
  containerRect: { left: number; top: number; width: number; height: number }
): string => {
  const w = Math.max(1, containerRect.width);
  const h = Math.max(1, containerRect.height);
  const x = Math.max(0, Math.min(w, focalPoint.clientX - containerRect.left));
  const y = Math.max(0, Math.min(h, focalPoint.clientY - containerRect.top));
  return `${Math.round(x)}px ${Math.round(y)}px`;
};

export interface PinchScrollTargetInput {
  currentScrollY: number;
  maxScrollY: number;
  newCardTop: number;
  newCardHeight: number;
  anchorRatio: number;
  targetClientY: number;
  headerClearance?: number;
  viewportHeight: number;
}

export const computePinchScrollTarget = ({
  currentScrollY,
  maxScrollY,
  newCardTop,
  newCardHeight,
  anchorRatio,
  targetClientY,
  headerClearance = 0,
  viewportHeight
}: PinchScrollTargetInput): { nextScrollY: number; delta: number } => {
  const safeHeight = Math.max(1, newCardHeight);
  const safeRatio = Math.max(0, Math.min(1, anchorRatio));
  const desiredTop = targetClientY - safeRatio * safeHeight;

  const safeHeader = Math.max(0, headerClearance);
  const minVisibleTop = safeHeader + 8;
  const maxVisibleBottom = Math.max(minVisibleTop + 40, viewportHeight - 12);
  const availableHeight = maxVisibleBottom - minVisibleTop;

  const clampedDesiredTop =
    safeHeight <= availableHeight
      ? Math.max(minVisibleTop, Math.min(maxVisibleBottom - safeHeight, desiredTop))
      : Math.max(maxVisibleBottom - safeHeight, Math.min(minVisibleTop, desiredTop));

  const clampedMaxScroll = Math.max(0, maxScrollY);
  const rawNextScrollY = currentScrollY + (newCardTop - clampedDesiredTop);
  const nextScrollY = Math.max(0, Math.min(clampedMaxScroll, rawNextScrollY));

  return {
    nextScrollY,
    delta: nextScrollY - currentScrollY
  };
};
