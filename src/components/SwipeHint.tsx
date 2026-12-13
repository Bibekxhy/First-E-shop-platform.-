import React, { useEffect, useRef, useState } from 'react';

const KEY = 'np_swipe_hint_done_v1';
const read = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };

/** Position dots for the swiped sub-categories + a one-time "swipe" tip that disappears after the first swipe. */
export const SwipeHint: React.FC<{ index: number; count: number }> = ({ index, count }) => {
  const [done, setDone] = useState(read);
  const first = useRef(index);
  useEffect(() => {
    if (!done && index !== first.current) {
      setDone(true);
      try { localStorage.setItem(KEY, '1'); } catch { /* ignore */ }
    }
  }, [index, done]);
  if (count < 2) return null;
  const dots = Math.min(count, 12);
  const active = count <= 12 ? index : Math.round((index / (count - 1)) * (dots - 1));
  return (
    <div className="flex flex-col items-center gap-1 select-none pointer-events-none" aria-hidden="true">
      <div className="flex items-center gap-1">
        {Array.from({ length: dots }, (_, i) => (
          <span
            key={i}
            className={`h-1 rounded-full transition-all duration-200 ${i === active ? 'w-4 bg-[#1d6eed]' : 'w-1 bg-slate-300 dark:bg-slate-600'}`}
          />
        ))}
      </div>
      {!done && (
        <p className="text-[11px] font-semibold text-slate-400 dark:text-slate-500">
          ◀ Swipe left or right to change sub-category ▶
        </p>
      )}
    </div>
  );
};
