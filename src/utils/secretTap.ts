export interface ExactTripleTapOptions {
  /** Maximum gap (ms) allowed between consecutive taps in the same sequence. Default: 600ms. */
  maxTapGapMs?: number;
  /** Required pause (ms) after the 3rd tap with no 4th tap before unlocking. Default: 650ms. */
  pauseDelayMs?: number;
  /** Optional clock override for deterministic unit tests. */
  now?: () => number;
}

export interface ExactTripleTapTrigger {
  tap: () => void;
  reset: () => void;
  getCount: () => number;
}

/**
 * Unlocks ONLY when the user taps exactly 3 times in a row and then pauses.
 * Tapping 1 or 2 times does not unlock, and continuous tapping (4, 5, 6+ times
 * without pausing after the 3rd tap) cancels unlocking and stays locked until
 * the user stops tapping and starts a clean 3-tap + pause sequence later.
 */
export function createExactTripleTapTrigger(
  onUnlock: () => void,
  opts: ExactTripleTapOptions = {}
): ExactTripleTapTrigger {
  const maxTapGapMs = Math.max(100, opts.maxTapGapMs ?? 600);
  const pauseDelayMs = Math.max(maxTapGapMs, opts.pauseDelayMs ?? 650);
  const nowFn = opts.now ?? Date.now;

  let count = 0;
  let lastTapAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearPending = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const reset = () => {
    clearPending();
    count = 0;
    lastTapAt = 0;
  };

  const tap = () => {
    const now = nowFn();
    clearPending();

    if (lastTapAt === 0 || now - lastTapAt > maxTapGapMs) {
      count = 1;
    } else {
      count += 1;
    }
    lastTapAt = now;

    timer = setTimeout(() => {
      timer = null;
      const shouldUnlock = count === 3;
      count = 0;
      lastTapAt = 0;
      if (shouldUnlock) {
        onUnlock();
      }
    }, pauseDelayMs);
  };

  return {
    tap,
    reset,
    getCount: () => count
  };
}
