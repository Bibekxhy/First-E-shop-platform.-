import React from 'react';

/**
 * Grey boxes shaped like the real product cards (picture, name line, price line, size row, button),
 * shown while the catalog is still being fetched for the first time. Same grid, padding and picture
 * proportions as the real cards, so nothing jumps when the products arrive.
 */
export const CatalogSkeleton: React.FC<{ columns: number }> = ({ columns }) => {
  const cols = [1, 2, 3, 4].includes(columns) ? columns : 4;
  const compact = cols >= 3, single = cols === 1;
  const count = single ? 3 : cols === 2 ? 6 : cols === 3 ? 9 : 8;
  const bar = 'np-skeleton rounded-md';
  return (
    <div role="status" aria-busy="true" aria-label="Loading products" data-testid="catalog-skeleton"
      className={`grid ${cols === 4 ? 'gap-1.5 sm:gap-2.5 lg:gap-4' : cols === 3 ? 'gap-2 sm:gap-3 lg:gap-4' : 'gap-3 sm:gap-4'}`}
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} aria-hidden="true"
          className={`bg-white dark:bg-slate-900 rounded-xl sm:rounded-2xl border border-slate-200/90 dark:border-slate-800 ${cols === 4 ? 'p-1.5 sm:p-2.5 lg:p-3' : cols === 3 ? 'p-2 sm:p-2.5 lg:p-3' : 'p-2.5 sm:p-3'} flex flex-col gap-2 min-w-0`}>
          <div className={`np-skeleton w-full rounded-xl ${single ? 'aspect-[4/5] sm:aspect-[16/9]' : compact ? 'aspect-square' : 'aspect-[4/3] sm:aspect-square'}`} />
          <div className="space-y-2 flex-1 flex flex-col">
            <div className="space-y-1">
              <div className={`${bar} h-3 w-4/5`} />
              {!single && <div className={`${bar} h-3 w-3/5`} />}
            </div>
            <div className={`${bar} h-3.5 w-2/5`} />
            <div className={`${compact ? 'hidden lg:flex' : 'flex'} gap-1.5`}><div className={`${bar} h-5 w-7`} /><div className={`${bar} h-5 w-7`} /><div className={`${bar} h-5 w-7`} /></div>
            <div className="mt-auto pt-1 flex flex-col gap-1.5">
              <div className={`${bar} ${compact ? 'h-7 lg:h-9' : 'h-9'} w-full rounded-xl`} />
              <div className={`${bar} ${compact ? 'h-7 lg:h-9' : 'h-9'} w-full rounded-xl opacity-75`} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
};
