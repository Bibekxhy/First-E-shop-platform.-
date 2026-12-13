import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ShoppingBag } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { isAnimationClassDisabled } from '../utils/animations';
import {
  FLY_TO_BAG_EVENT,
  dispatchBagLanded,
  type FlyToBagDetail
} from '../utils/flyToBag';

interface FlyingToken {
  id: number;
  imageUrl?: string;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  arcY: number;
}

interface LandingRing {
  id: number;
  x: number;
  y: number;
}

export const FlyToBagLayer: React.FC = () => {
  const { settings } = useStore();
  const settingsRef = React.useRef(settings);
  settingsRef.current = settings;
  const [tokens, setTokens] = useState<FlyingToken[]>([]);
  const [rings, setRings] = useState<LandingRing[]>([]);

  useEffect(() => {
    let seq = 0;
    const timers: number[] = [];

    const onFly = (e: Event) => {
      if (isAnimationClassDisabled(settingsRef.current, 'np-fly-bag-token', 'flyToBag')) return;

      const detail = (e as CustomEvent<FlyToBagDetail>).detail;
      if (!detail?.fromRect) return;

      const cartBtn = document.querySelector<HTMLElement>('[data-testid="header-cart-button"]');
      if (!cartBtn) return;

      const dest = cartBtn.getBoundingClientRect();
      if (dest.width === 0 && dest.height === 0) return;

      const startX = detail.fromRect.left + detail.fromRect.width / 2 - 22;
      const startY = detail.fromRect.top + detail.fromRect.height / 2 - 22;
      const destX = dest.left + dest.width / 2 - 22;
      const destY = dest.top + dest.height / 2 - 22;

      const dx = destX - startX;
      const dy = destY - startY;
      // Gentle upward arc peak so horizontal or downward flights still arc smoothly
      const arcY = Math.min(dy * 0.42, -56);
      const id = ++seq;

      setTokens((prev) => [
        ...prev.slice(-3),
        { id, imageUrl: detail.imageUrl, startX, startY, dx, dy, arcY }
      ]);

      const landTimer = window.setTimeout(() => {
        dispatchBagLanded();
        setRings((prev) => [
          ...prev.slice(-2),
          { id, x: dest.left + dest.width / 2 - 18, y: dest.top + dest.height / 2 - 18 }
        ]);
      }, 510);

      const cleanTimer = window.setTimeout(() => {
        setTokens((prev) => prev.filter((t) => t.id !== id));
      }, 600);

      const ringCleanTimer = window.setTimeout(() => {
        setRings((prev) => prev.filter((r) => r.id !== id));
      }, 1020);

      timers.push(landTimer, cleanTimer, ringCleanTimer);
    };

    window.addEventListener(FLY_TO_BAG_EVENT, onFly);
    return () => {
      window.removeEventListener(FLY_TO_BAG_EVENT, onFly);
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  if ((tokens.length === 0 && rings.length === 0) || typeof document === 'undefined') return null;

  return createPortal(
    <div
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-[140] overflow-hidden"
    >
      {tokens.map((t) => (
        <div
          key={t.id}
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget && e.animationName === 'npFlyToBagArc') {
              setTokens((prev) => prev.filter((item) => item.id !== t.id));
            }
          }}
          className="np-fly-bag-token fixed w-11 h-11 rounded-xl overflow-hidden bg-white dark:bg-slate-900 border-2 border-emerald-500 shadow-xl flex items-center justify-center"
          style={{
            left: `${t.startX}px`,
            top: `${t.startY}px`,
            ['--fly-dx' as string]: `${t.dx}px`,
            ['--fly-dy' as string]: `${t.dy}px`,
            ['--fly-arc-y' as string]: `${t.arcY}px`
          }}
        >
          {t.imageUrl ? (
            <img loading="lazy" decoding="async"
              src={t.imageUrl}
              alt=""
              className="w-full h-full object-cover"
              draggable={false}
            />
          ) : (
            <ShoppingBag size={18} className="text-emerald-600" />
          )}
        </div>
      ))}
      {rings.map((r) => (
        <span
          key={`ring-${r.id}`}
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget && e.animationName === 'npBagLandRing') {
              setRings((prev) => prev.filter((item) => item.id !== r.id));
            }
          }}
          className="np-bag-land-ring fixed w-9 h-9 rounded-xl border-2 border-emerald-400 shadow-[0_0_16px_rgba(16,185,129,0.55)]"
          style={{ left: `${r.x}px`, top: `${r.y}px` }}
        />
      ))}
    </div>,
    document.body
  );
};
