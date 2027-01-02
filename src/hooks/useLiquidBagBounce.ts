import { useCallback, useEffect, useRef, useState } from 'react';

export function useLiquidBagBounce(durationMs = 760) {
  const [bounceTick, setBounceTick] = useState(0);
  const [isBouncing, setIsBouncing] = useState(false);
  const [isAddedVisual, setIsAddedVisual] = useState(false);
  const rafRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);

  const reset = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setIsBouncing(false);
    setIsAddedVisual(false);
  }, []);

  const trigger = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setBounceTick((t) => t + 1);
    setIsAddedVisual(true);
    setIsBouncing(false);
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      setIsBouncing(true);
    });
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setIsBouncing(false);
      setIsAddedVisual(false);
    }, durationMs);
  }, [durationMs]);

  useEffect(() => reset, [reset]);

  return { bounceTick, isBouncing, isAddedVisual, trigger, reset };
}
