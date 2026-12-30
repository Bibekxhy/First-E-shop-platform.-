import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Award, Layers, PackageX, Search, X, Info } from 'lucide-react';
import type { CustomerOrder, ProductGroup } from '../types/store';
import { shopDay, type SalesRange, type SaleLine } from '../utils/sales';
import { salesInsights } from '../utils/insights';
import { OwnerToolShell } from './OwnerToolShell';

const RANGES: Array<{ id: SalesRange; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'month', label: 'This month' },
  { id: 'all', label: 'All time' }
];

type InsightSection = 'overview' | 'best_sellers' | 'categories' | 'restock';

const rs = (n: number) => `Rs. ${Math.round(n).toLocaleString('en-IN')}`;

const ShareBar: React.FC<{ pct: number; color: string }> = ({ pct, color }) => (
  <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
    <div className={`h-full rounded-full transition-all duration-300 ${color}`} style={{ width: `${Math.max(3, Math.min(100, pct))}%` }} />
  </div>
);

/** Owner-only, read-only: best sellers, sales by category and what runs out most. */
export const SalesInsightsModal: React.FC<{
  orders: CustomerOrder[];
  ledger: SaleLine[];
  groups: ProductGroup[];
  categoryName: (id: string) => string;
  range: SalesRange;
  setRange: (r: SalesRange) => void;
  salesResetAt?: string;
  onClose: () => void;
}> = ({ orders, ledger, groups, categoryName, range, setRange, salesResetAt, onClose }) => {
  const [section, setSection] = useState<InsightSection>('overview');
  const [searchQuery, setSearchQuery] = useState('');
  const [shopDayKey, setShopDayKey] = useState(() => shopDay(new Date()));

  useEffect(() => {
    const syncDay = () => {
      const next = shopDay(new Date());
      setShopDayKey((prev) => (prev === next ? prev : next));
    };
    const timer = window.setInterval(syncDay, 60_000);
    document.addEventListener('visibilitychange', syncDay);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', syncDay);
    };
  }, []);

  const ins = useMemo(
    () => salesInsights(orders, ledger, groups, range, new Date(), salesResetAt),
    [orders, ledger, groups, range, salesResetAt, shopDayKey]
  );

  const q = searchQuery.trim().toLowerCase();

  const filteredBestSellers = useMemo(
    () => (q ? ins.bestSellers.filter((b) => b.name.toLowerCase().includes(q)) : ins.bestSellers),
    [ins.bestSellers, q]
  );

  const filteredByCategory = useMemo(
    () =>
      q
        ? ins.byCategory.filter((c) => {
            const label = c.category === 'other' ? 'Other / product removed' : categoryName(c.category);
            return label.toLowerCase().includes(q);
          })
        : ins.byCategory,
    [ins.byCategory, q, categoryName]
  );

  const filteredOutOfStock = useMemo(
    () =>
      q
        ? ins.outOfStock.filter((p) => `${p.name} ${p.code || ''}`.toLowerCase().includes(q))
        : ins.outOfStock,
    [ins.outOfStock, q]
  );

  const totalUnits = useMemo(
    () => ins.byCategory.reduce((sum, c) => sum + c.qty, 0) || ins.bestSellers.reduce((sum, b) => sum + b.qty, 0),
    [ins.byCategory, ins.bestSellers]
  );

  const topCategoryLabel = useMemo(() => {
    if (ins.byCategory.length === 0) return '—';
    const top = ins.byCategory[0];
    return top.category === 'other' ? 'Other' : categoryName(top.category);
  }, [ins.byCategory, categoryName]);

  const outNowCount = useMemo(() => ins.outOfStock.filter((p) => p.outNow).length, [ins.outOfStock]);

  const maxQty = Math.max(1, ...ins.bestSellers.map((b) => b.qty));
  const maxCat = Math.max(1, ...ins.byCategory.map((c) => c.amount));
  const totalCatAmount = Math.max(1, ins.byCategory.reduce((s, c) => s + c.amount, 0));
  const maxOos = Math.max(1, ...ins.outOfStock.map((p) => p.times));

  const empty =
    ins.bestSellers.length === 0 &&
    ins.outOfStock.length === 0 &&
    ins.untrackedAmount === 0 &&
    ins.totalAmount === 0;

  const showBestSellers = (section === 'overview' || section === 'best_sellers') && filteredBestSellers.length > 0;
  const showByCategory = (section === 'overview' || section === 'categories') && filteredByCategory.length > 0;
  const showRestock = (section === 'overview' || section === 'restock') && filteredOutOfStock.length > 0;
  const noMatches = !empty && !showBestSellers && !showByCategory && !showRestock;

  const rangeLabel = RANGES.find((r) => r.id === range)?.label || 'All time';

  return (
    <OwnerToolShell
      toolId="sales_insights"
      title="Sales Insights"
      subtitle={
        <span className="font-mono tabular-nums">
          Completed orders · {rangeLabel} · {rs(ins.totalAmount)}
        </span>
      }
      icon={<BarChart3 size={17} />}
      maxWidthClass="max-w-3xl"
      ariaLabel="Sales insights"
      onClose={onClose}
    >
      <div className="p-4 sm:p-6 space-y-5">
        {/* Range Switcher & Live Search */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div
            className="inline-flex items-center p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 gap-0.5 shrink-0"
            role="tablist"
            aria-label="Sales time range"
          >
            {RANGES.map((r) => {
              const active = range === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setRange(r.id)}
                  className={`min-h-8 px-3 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-emerald-600 text-white shadow-2xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  {r.label}
                </button>
              );
            })}
          </div>

          <div className="relative flex-1 sm:max-w-xs">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search products or categories..."
              aria-label="Filter sales insights"
              className="w-full min-h-9 pl-8 pr-8 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear filter"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Real Computed KPI Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Total Revenue
            </p>
            <p className="font-display text-lg font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-50 mt-1 truncate">
              {rs(ins.totalAmount)}
            </p>
          </div>
          <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Units Sold
            </p>
            <p className="font-display text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">
              {totalUnits.toLocaleString('en-IN')}
            </p>
          </div>
          <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Top Category
            </p>
            <p className="font-display text-base font-bold text-zinc-900 dark:text-zinc-50 mt-1 truncate">
              {topCategoryLabel}
            </p>
          </div>
          <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Restock Alerts
            </p>
            <p className={`font-display text-lg font-bold font-mono tabular-nums mt-1 ${outNowCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-zinc-900 dark:text-zinc-50'}`}>
              {outNowCount > 0 ? `${outNowCount} out now` : `${ins.outOfStock.length}`}
            </p>
          </div>
        </div>

        {/* Section Filter Tabs */}
        {!empty && (
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {(
              [
                { id: 'overview', label: 'Overview' },
                { id: 'best_sellers', label: `Best Sellers (${ins.bestSellers.length})` },
                { id: 'categories', label: `By Category (${ins.byCategory.length})` },
                { id: 'restock', label: `Restock Alerts (${ins.outOfStock.length})` }
              ] as const
            ).map((tab) => {
              const active = section === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSection(tab.id)}
                  className={`min-h-8 px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 tabular-nums cursor-pointer transition-colors ${
                    active
                      ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950'
                      : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        )}

        {/* Empty State */}
        {empty && (
          <div className="py-12 px-4 text-center rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 space-y-1.5">
            <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
              No completed sales in this period yet.
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Completed orders will automatically populate best sellers, category breakdown, and restock tracking here.
            </p>
          </div>
        )}

        {noMatches && (
          <div className="py-8 px-4 text-center rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 space-y-2">
            <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
              No records match your current filter.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSection('overview');
              }}
              className="min-h-8 px-3 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 text-xs font-semibold cursor-pointer"
            >
              Show Overview
            </button>
          </div>
        )}

        {/* Best Sellers */}
        {showBestSellers && (
          <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
            <div className="px-4 py-3 bg-zinc-50/70 dark:bg-zinc-900/50 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                <Award size={14} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span>Best Sellers</span>
              </h4>
              <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                Top {filteredBestSellers.length}
              </span>
            </div>
            <ol className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
              {filteredBestSellers.map((b, i) => (
                <li key={b.key} className="px-4 py-3 space-y-1.5">
                  <div className="flex items-baseline justify-between gap-3 text-xs">
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      <span className="font-mono text-zinc-400 mr-1.5 tabular-nums">{i + 1}.</span>
                      {b.name}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                      <strong className="text-zinc-900 dark:text-zinc-100">{b.qty}</strong> sold · {rs(b.amount)}
                    </span>
                  </div>
                  <ShareBar pct={(b.qty / maxQty) * 100} color="bg-emerald-600" />
                </li>
              ))}
            </ol>
          </section>
        )}

        {/* Sales by Category */}
        {showByCategory && (
          <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
            <div className="px-4 py-3 bg-zinc-50/70 dark:bg-zinc-900/50 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                <Layers size={14} className="text-zinc-600 dark:text-zinc-400" aria-hidden="true" />
                <span>Sales by Category</span>
              </h4>
              <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                {filteredByCategory.length} {filteredByCategory.length === 1 ? 'category' : 'categories'}
              </span>
            </div>
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
              {filteredByCategory.map((c) => {
                const sharePct = Math.round((c.amount / totalCatAmount) * 100);
                return (
                  <li key={c.category} className="px-4 py-3 space-y-1.5">
                    <div className="flex items-baseline justify-between gap-3 text-xs">
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {c.category === 'other' ? 'Other / product removed' : categoryName(c.category)}
                      </span>
                      <span className="shrink-0 font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                        {c.qty} pcs · <strong className="text-zinc-900 dark:text-zinc-100">{rs(c.amount)}</strong> · {sharePct}%
                      </span>
                    </div>
                    <ShareBar pct={(c.amount / maxCat) * 100} color="bg-zinc-900 dark:bg-zinc-200" />
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* Runs Out Most */}
        {showRestock && (
          <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
            <div className="px-4 py-3 bg-zinc-50/70 dark:bg-zinc-900/50 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                <PackageX size={14} className="text-rose-600 dark:text-rose-400" aria-hidden="true" />
                <span>Runs Out Most</span>
              </h4>
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Restock these first
              </span>
            </div>
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
              {filteredOutOfStock.map((p) => (
                <li key={p.id} className="px-4 py-3 space-y-1.5">
                  <div className="flex items-baseline justify-between gap-3 text-xs">
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      {p.name}
                      {p.code ? <span className="font-mono text-zinc-400 font-normal"> ({p.code})</span> : ''}
                    </span>
                    <span
                      className={`shrink-0 font-mono tabular-nums ${
                        p.outNow ? 'text-rose-600 dark:text-rose-400 font-bold' : 'text-zinc-500 dark:text-zinc-400'
                      }`}
                    >
                      {p.times}× {p.outNow ? '· out now' : ''}
                    </span>
                  </div>
                  <ShareBar pct={(p.times / maxOos) * 100} color="bg-rose-500" />
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Untracked Historical Sales Footnote */}
        {ins.untrackedAmount > 0 && (
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 px-3.5 py-2.5 flex items-start gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <Info size={14} className="shrink-0 mt-0.5 text-zinc-400" aria-hidden="true" />
            <p className="leading-relaxed">
              {rs(ins.untrackedAmount)} of earlier sales were saved before product details were kept, so they are included in the total but not listed above.
            </p>
          </div>
        )}
      </div>
    </OwnerToolShell>
  );
};
