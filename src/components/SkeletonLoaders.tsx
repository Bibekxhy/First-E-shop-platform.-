import React from 'react';

/**
 * Reusable shimmer skeleton building blocks for every loading surface across
 * the storefront, customer hub, manager orders hub, owner hub, shared pages, and modals.
 * Respects prefers-reduced-motion and the app's Disable Animations setting via `.np-skeleton`.
 */

export const SkeletonBlock: React.FC<{
  className?: string;
  style?: React.CSSProperties;
}> = ({ className = '', style }) => (
  <div aria-hidden="true" className={`np-skeleton ${className}`} style={style} />
);

/** Skeleton matching the top StoreHeader bar while its chunk loads. */
export const HeaderSkeleton: React.FC = () => (
  <div
    role="status"
    aria-busy="true"
    aria-label="Loading header"
    className="sticky top-0 z-40 h-14 sm:h-16 w-full bg-white dark:bg-[#0f172a] border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 flex items-center justify-between gap-3"
  >
    <div className="flex items-center gap-2">
      <SkeletonBlock className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg" />
      <SkeletonBlock className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg" />
    </div>
    <SkeletonBlock className="h-7 sm:h-8 w-36 sm:w-52 rounded-xl" />
    <div className="flex items-center gap-1.5 sm:gap-2">
      <SkeletonBlock className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg" />
      <SkeletonBlock className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg" />
      <SkeletonBlock className="hidden md:block w-24 h-8 rounded-lg" />
    </div>
  </div>
);

/** Full-page app boot / portal transition skeleton (Storefront / Customer Hub / Homepage). */
export const StorefrontPageSkeleton: React.FC<{ withHeader?: boolean }> = ({ withHeader = false }) => (
  <div
    role="status"
    aria-busy="true"
    aria-label="Loading storefront"
    className="flex-1 flex flex-col min-h-[70vh] w-full"
  >
    {withHeader && <HeaderSkeleton />}
    <div className="w-full max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-5">
      {/* Search + filter toolbar skeleton */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <SkeletonBlock className="h-10 flex-1 rounded-xl" />
        <div className="flex gap-2">
          <SkeletonBlock className="h-10 w-24 rounded-xl" />
          <SkeletonBlock className="h-10 w-24 rounded-xl" />
        </div>
      </div>

      {/* Category tabs strip skeleton */}
      <div className="flex items-center gap-2 overflow-hidden">
        {Array.from({ length: 6 }, (_, i) => (
          <SkeletonBlock
            key={i}
            className="h-9 rounded-xl shrink-0"
            style={{ width: `${78 + (i % 3) * 20}px` }}
          />
        ))}
      </div>

      {/* Product cards grid skeleton */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div
            key={i}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-2.5 sm:p-3 space-y-2.5"
          >
            <SkeletonBlock className="w-full aspect-square rounded-xl" />
            <div className="space-y-1.5">
              <SkeletonBlock className="h-3.5 w-4/5 rounded-md" />
              <SkeletonBlock className="h-3 w-1/2 rounded-md" />
            </div>
            <div className="flex items-center justify-between pt-0.5">
              <SkeletonBlock className="h-4 w-20 rounded-md" />
              <SkeletonBlock className="h-6 w-12 rounded-lg" />
            </div>
            <SkeletonBlock className="h-9 w-full rounded-xl" />
          </div>
        ))}
      </div>
    </div>
  </div>
);

/** Owner Management Hub skeleton (KPI overview strip + monitoring row + catalog grid). */
export const OwnerHubSkeleton: React.FC = () => (
  <div
    role="status"
    aria-busy="true"
    aria-label="Loading owner hub"
    className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-5"
  >
    {/* Overview KPI card skeleton */}
    <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-hidden">
      <div className="p-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="space-y-2">
            <SkeletonBlock className="h-3 w-20 rounded" />
            <SkeletonBlock className="h-7 w-28 rounded-lg" />
            <SkeletonBlock className="h-3 w-16 rounded" />
          </div>
        ))}
      </div>
      <div className="px-4 py-2.5 border-t border-slate-200/80 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2">
        <SkeletonBlock className="h-10 rounded-xl" />
        <SkeletonBlock className="h-10 rounded-xl" />
      </div>
    </div>

    {/* Category filters */}
    <div className="flex items-center gap-2 overflow-hidden">
      {Array.from({ length: 5 }, (_, i) => (
        <SkeletonBlock key={i} className="h-9 w-24 rounded-xl shrink-0" />
      ))}
    </div>

    {/* Owner compact catalog grid */}
    <div className="grid grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-2 sm:gap-3">
      {Array.from({ length: 12 }, (_, i) => (
        <div
          key={i}
          className="bg-white dark:bg-slate-900 rounded-xl sm:rounded-2xl p-2 border border-slate-200/80 dark:border-slate-800 space-y-2"
        >
          <SkeletonBlock className="w-full aspect-square rounded-lg" />
          <SkeletonBlock className="h-3 w-4/5 rounded" />
          <SkeletonBlock className="h-3.5 w-1/2 rounded" />
          <div className="flex gap-1.5 pt-1">
            <SkeletonBlock className="h-7 flex-1 rounded-lg" />
            <SkeletonBlock className="h-7 w-7 rounded-lg" />
          </div>
        </div>
      ))}
    </div>
  </div>
);

/** Manager Orders Hub skeleton (status tabs + order cards grid). */
export const OrdersHubSkeleton: React.FC<{ columns?: number }> = ({ columns = 2 }) => {
  const cols = [1, 2, 3, 4].includes(columns) ? columns : 2;
  const count = cols === 1 ? 3 : cols === 2 ? 4 : cols === 3 ? 6 : 8;
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading orders"
      className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 py-4 space-y-4"
    >
      {/* Status filter pills */}
      <div className="flex items-center gap-2 overflow-hidden">
        {Array.from({ length: 5 }, (_, i) => (
          <SkeletonBlock key={i} className="h-9 w-24 rounded-xl shrink-0" />
        ))}
      </div>

      {/* Order cards grid */}
      <div
        className="grid gap-3"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: count }, (_, i) => (
          <div
            key={i}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SkeletonBlock className="h-6 w-16 rounded-lg" />
                <SkeletonBlock className="h-5 w-20 rounded-md" />
              </div>
              <SkeletonBlock className="h-5 w-16 rounded-md" />
            </div>
            <div className="flex items-center gap-3">
              <SkeletonBlock className="w-12 h-12 rounded-xl shrink-0" />
              <div className="flex-1 space-y-1.5">
                <SkeletonBlock className="h-3.5 w-3/4 rounded" />
                <SkeletonBlock className="h-3 w-1/2 rounded" />
              </div>
            </div>
            <div className="flex gap-2 pt-1">
              <SkeletonBlock className="h-9 flex-1 rounded-xl" />
              <SkeletonBlock className="h-9 w-20 rounded-xl" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

/** Orders grid-only skeleton (for use inside CustomerServicePortal when syncing). */
export const OrdersGridSkeleton: React.FC<{ columns?: number }> = ({ columns = 2 }) => {
  const cols = [1, 2, 3, 4].includes(columns) ? columns : 2;
  const count = cols === 1 ? 3 : cols === 2 ? 4 : cols === 3 ? 6 : 8;
  const gapCls =
    cols === 4
      ? 'gap-1.5 sm:gap-2.5'
      : cols === 3
      ? 'gap-2 sm:gap-2.5 lg:gap-3'
      : cols === 2
      ? 'gap-2.5 sm:gap-3'
      : 'gap-3';
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading orders"
      style={cols > 1 ? { gridColumn: '1 / -1' } : undefined}
      className="grid"
    >
      <div
        className={`grid ${gapCls}`}
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: count }, (_, i) => {
          if (cols === 4) {
            return (
              <div
                key={i}
                className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-hidden flex flex-col"
              >
                <SkeletonBlock className="w-full aspect-square rounded-none" />
                <div className="p-1.5 sm:p-2.5 space-y-1.5">
                  <SkeletonBlock className="h-3 w-4/5 rounded" />
                  <SkeletonBlock className="h-2.5 w-3/5 rounded" />
                  <SkeletonBlock className="h-3 w-1/2 rounded mt-1" />
                </div>
              </div>
            );
          }
          if (cols === 3) {
            return (
              <div
                key={i}
                className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-hidden flex flex-col"
              >
                <SkeletonBlock className="w-full aspect-[4/3] rounded-none" />
                <div className="p-2 sm:p-3 space-y-2">
                  <SkeletonBlock className="h-3.5 w-4/5 rounded" />
                  <SkeletonBlock className="h-3 w-3/5 rounded" />
                  <SkeletonBlock className="h-3.5 w-1/2 rounded" />
                  <SkeletonBlock className="h-8 w-full rounded-lg" />
                </div>
              </div>
            );
          }
          if (cols === 2) {
            return (
              <div
                key={i}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-2.5 sm:p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <SkeletonBlock className="h-3.5 w-12 rounded" />
                  <SkeletonBlock className="h-3.5 w-14 rounded" />
                </div>
                <div className="flex items-center gap-2">
                  <SkeletonBlock className="w-7 h-7 rounded-full shrink-0" />
                  <div className="flex-1 space-y-1">
                    <SkeletonBlock className="h-3.5 w-3/4 rounded" />
                    <SkeletonBlock className="h-2.5 w-1/2 rounded" />
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <SkeletonBlock className="w-10 h-10 rounded-lg shrink-0" />
                  <div className="flex-1 space-y-1">
                    <SkeletonBlock className="h-3.5 w-5/6 rounded" />
                    <SkeletonBlock className="h-2.5 w-2/5 rounded" />
                  </div>
                </div>
                <SkeletonBlock className="h-9 w-full rounded-xl" />
              </div>
            );
          }
          return (
            <div
              key={i}
              className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-3 flex-1">
                  <SkeletonBlock className="w-11 h-11 rounded-full shrink-0" />
                  <div className="flex-1 space-y-1.5">
                    <SkeletonBlock className="h-4 w-40 rounded" />
                    <SkeletonBlock className="h-3 w-28 rounded" />
                  </div>
                </div>
                <SkeletonBlock className="h-6 w-20 rounded-md" />
              </div>
              <div className="flex items-center gap-3">
                <SkeletonBlock className="w-10 h-10 rounded-lg shrink-0" />
                <div className="flex-1 space-y-1.5">
                  <SkeletonBlock className="h-3.5 w-3/4 rounded" />
                  <SkeletonBlock className="h-3 w-1/2 rounded" />
                </div>
              </div>
              <div className="flex gap-2 pt-1">
                <SkeletonBlock className="h-9 flex-1 sm:flex-none sm:w-28 rounded-xl" />
                <SkeletonBlock className="h-9 flex-1 sm:flex-none sm:w-28 rounded-xl" />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/** Shared Collection / Category Page skeleton (breadcrumbs + header + product grid). */
export const SharedCollectionSkeleton: React.FC = () => (
  <div role="status" aria-busy="true" aria-label="Loading collection" className="space-y-6">
    <div className="space-y-3">
      <SkeletonBlock className="h-3.5 w-44 rounded" />
      <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 sm:p-6 space-y-2.5">
        <SkeletonBlock className="h-6 w-52 rounded-lg" />
        <SkeletonBlock className="h-3.5 w-full max-w-xl rounded" />
        <SkeletonBlock className="h-3.5 w-2/3 max-w-md rounded" />
      </div>
    </div>
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
      {Array.from({ length: 8 }, (_, i) => (
        <div
          key={i}
          className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-2.5 space-y-2.5"
        >
          <SkeletonBlock className="w-full aspect-square rounded-xl" />
          <SkeletonBlock className="h-3.5 w-4/5 rounded" />
          <SkeletonBlock className="h-4 w-24 rounded" />
        </div>
      ))}
    </div>
  </div>
);

/** Modal/dialog Suspense fallback skeleton so opening any lazy modal never flashes blank. */
export const ModalLoadingSkeleton: React.FC<{ label?: string }> = ({ label = 'Loading dialog' }) => (
  <div
    role="status"
    aria-busy="true"
    aria-label={label}
    className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
  >
    <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4">
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200/80 dark:border-slate-800">
        <div className="flex items-center gap-3 flex-1 min-w-0">
          <SkeletonBlock className="w-9 h-9 rounded-xl shrink-0" />
          <div className="space-y-1.5 flex-1">
            <SkeletonBlock className="h-4 w-40 rounded" />
            <SkeletonBlock className="h-3 w-28 rounded" />
          </div>
        </div>
        <SkeletonBlock className="w-8 h-8 rounded-lg shrink-0" />
      </div>
      <div className="space-y-3">
        <SkeletonBlock className="h-11 w-full rounded-xl" />
        <div className="grid grid-cols-2 gap-3">
          <SkeletonBlock className="h-24 rounded-xl" />
          <SkeletonBlock className="h-24 rounded-xl" />
        </div>
        <SkeletonBlock className="h-20 w-full rounded-xl" />
      </div>
      <div className="flex justify-end gap-2 pt-1">
        <SkeletonBlock className="h-10 w-24 rounded-xl" />
        <SkeletonBlock className="h-10 w-28 rounded-xl" />
      </div>
    </div>
  </div>
);

/** Reviews & ratings section skeleton (summary box + 3 review cards). */
export const ReviewsSkeleton: React.FC<{ compact?: boolean; testId?: string }> = ({
  compact = false,
  testId,
}) => (
  <div
    role="status"
    aria-busy="true"
    aria-label="Loading reviews"
    data-testid={testId}
    className="space-y-3"
  >
    {/* Rating summary card skeleton */}
    <div className="flex items-center gap-4 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 p-4">
      <div className="flex flex-col items-center gap-2 shrink-0 min-w-[72px]">
        <SkeletonBlock className="h-9 w-12 rounded-lg" />
        <SkeletonBlock className="h-3 w-16 rounded" />
        <SkeletonBlock className="h-2.5 w-14 rounded" />
      </div>
      <div className="flex-1 space-y-1.5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex items-center gap-2">
            <SkeletonBlock className="h-2.5 w-3 rounded" />
            <SkeletonBlock className="h-2 flex-1 rounded-full" />
            <SkeletonBlock className="h-2.5 w-5 rounded" />
          </div>
        ))}
      </div>
    </div>

    {!compact && (
      <div className="space-y-2.5">
        {Array.from({ length: 3 }, (_, i) => (
          <div
            key={i}
            className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-800 p-3 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SkeletonBlock className="h-3 w-20 rounded" />
                <SkeletonBlock className="h-3 w-24 rounded" />
              </div>
              <SkeletonBlock className="h-3 w-12 rounded" />
            </div>
            <SkeletonBlock className="h-3.5 w-full rounded" />
            <SkeletonBlock className="h-3.5 w-3/4 rounded" />
          </div>
        ))}
      </div>
    )}
  </div>
);

/** List rows skeleton (used for Active Customers, Recycle Bin, Owner Reviews, etc.). */
export const ListRowsSkeleton: React.FC<{
  rows?: number;
  withThumb?: boolean;
  testId?: string;
  label?: string;
}> = ({ rows = 5, withThumb = false, testId, label = 'Loading items' }) => (
  <div
    role="status"
    aria-busy="true"
    aria-label={label}
    data-testid={testId}
    className="space-y-2.5"
  >
    {Array.from({ length: rows }, (_, i) => (
      <div
        key={i}
        className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-2.5 sm:p-3 flex items-center justify-between gap-3"
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {withThumb ? (
            <SkeletonBlock className="w-11 h-11 rounded-lg shrink-0" />
          ) : (
            <SkeletonBlock className="w-2.5 h-2.5 rounded-full shrink-0" />
          )}
          <div className="space-y-1.5 flex-1 min-w-0">
            <SkeletonBlock className="h-3.5 w-2/3 max-w-[200px] rounded" />
            <SkeletonBlock className="h-2.5 w-1/2 max-w-[140px] rounded" />
          </div>
        </div>
        <SkeletonBlock className="h-7 w-20 rounded-lg shrink-0" />
      </div>
    ))}
  </div>
);
