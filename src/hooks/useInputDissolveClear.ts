import { useCallback, useEffect, useRef, useState } from 'react';

export interface UseInputDissolveClearOptions {
  /** Current input value */
  value: string;
  /** Setter that clears the underlying state */
  onClear: () => void;
  /** Optional ref to re-focus the input immediately after clearing */
  inputRef?: React.RefObject<HTMLInputElement | null>;
  /** Duration of the optical dissolve animation in milliseconds (default: 210ms) */
  durationMs?: number;
}

export interface UseInputDissolveClearResult {
  /** Outgoing text currently dissolving out, or null when idle */
  dissolvingText: string | null;
  /** True while the clear button itself is playing its dissolve-out transition */
  isClearing: boolean;
  /** Triggers the clear-with-dissolve transition */
  triggerClear: () => void;
  /** Immediately cancels any in-flight dissolve ghost (call inside onChange when the user starts typing) */
  cancelDissolve: () => void;
}

function isMotionDisabled(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const root = document.documentElement;
  if (root.classList.contains('np-no-animations') || root.classList.contains('np-no-anim-transitions')) {
    return true;
  }
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

/**
 * Coordinates an optical dissolve transition when clearing an input field:
 * captures the outgoing text into a non-interactive ghost overlay, clears the real
 * value immediately so the input stays responsive with zero typing lag, and cleans up
 * the ghost once the dissolve completes.
 */
export function useInputDissolveClear({
  value,
  onClear,
  inputRef,
  durationMs = 210
}: UseInputDissolveClearOptions): UseInputDissolveClearResult {
  const [dissolvingText, setDissolvingText] = useState<string | null>(null);
  const [isClearing, setIsClearing] = useState(false);
  const timerRef = useRef<number | null>(null);

  const cancelDissolve = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setDissolvingText(null);
    setIsClearing(false);
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const triggerClear = useCallback(() => {
    const outgoing = value;
    if (!outgoing) return;

    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    onClear();
    inputRef?.current?.focus();

    if (isMotionDisabled()) {
      setDissolvingText(null);
      setIsClearing(false);
      return;
    }

    setDissolvingText(outgoing);
    setIsClearing(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setDissolvingText(null);
      setIsClearing(false);
    }, durationMs);
  }, [value, onClear, inputRef, durationMs]);

  return {
    dissolvingText,
    isClearing,
    triggerClear,
    cancelDissolve
  };
}
