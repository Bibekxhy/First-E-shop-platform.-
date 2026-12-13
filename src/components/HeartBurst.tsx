import React, { useEffect, useState } from 'react';

const PARTICLES = [
  { x: '-16px', y: '-14px', d: '0ms', c: '#f43f5e' },
  { x: '16px', y: '-14px', d: '30ms', c: '#fb7185' },
  { x: '-20px', y: '2px', d: '45ms', c: '#10b981' },
  { x: '20px', y: '2px', d: '20ms', c: '#f59e0b' },
  { x: '-11px', y: '16px', d: '50ms', c: '#f43f5e' },
  { x: '12px', y: '16px', d: '35ms', c: '#38bdf8' }
];

export const HeartBurst: React.FC<{ burstKey: number; tone?: 'rose' | 'emerald' }> = ({
  burstKey,
  tone = 'rose'
}) => {
  const [completedKey, setCompletedKey] = useState<number>(0);
  const completedDotsRef = React.useRef<number>(0);

  useEffect(() => {
    completedDotsRef.current = 0;
    if (!burstKey) return;
    const fallback = window.setTimeout(() => setCompletedKey(burstKey), 700);
    return () => window.clearTimeout(fallback);
  }, [burstKey]);

  if (!burstKey || completedKey === burstKey) return null;
  return (
    <span
      key={burstKey}
      aria-hidden="true"
      className="np-heart-burst-wrap pointer-events-none absolute inset-0 flex items-center justify-center overflow-visible"
    >
      <span
        onAnimationEnd={(e) => {
          if (e.target === e.currentTarget && e.animationName === 'npHeartBurstRing') {
            e.currentTarget.style.opacity = '0';
            e.currentTarget.classList.remove('np-heart-burst-ring');
          }
        }}
        className={`np-heart-burst-ring absolute w-7 h-7 rounded-full border-2 ${
          tone === 'emerald' ? 'border-emerald-400' : 'border-rose-400'
        }`}
      />
      {PARTICLES.map((p, idx) => (
        <span
          key={idx}
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget && e.animationName === 'npHeartBurstDot') {
              e.currentTarget.style.opacity = '0';
              e.currentTarget.classList.remove('np-heart-burst-dot');
              completedDotsRef.current += 1;
              if (completedDotsRef.current >= PARTICLES.length) {
                setCompletedKey(burstKey);
              }
            }
          }}
          className="np-heart-burst-dot absolute w-1.5 h-1.5 rounded-full"
          style={{
            backgroundColor: p.c,
            animationDelay: p.d,
            ['--hx' as string]: p.x,
            ['--hy' as string]: p.y
          }}
        />
      ))}
    </span>
  );
};
