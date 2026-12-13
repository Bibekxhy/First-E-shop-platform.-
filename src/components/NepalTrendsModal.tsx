import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../context/StoreContext';
import {
  TrendingUp,
  Sparkles,
  X,
  RefreshCw,
  FolderPlus,
  PlusCircle,
  Check,
  AlertCircle,
  Tag
} from 'lucide-react';
import type { ApparelCategory, GenderMode } from '../types/store';

interface SubcategorySuggestion {
  categoryId: string;
  categoryName: string;
  subcategoryName: string;
  demandTag: 'high' | 'rising' | 'seasonal';
  reason: string;
  exampleProducts: string[];
}

interface ProductSuggestion {
  name: string;
  categoryId: string;
  categoryName: string;
  subcategoryName: string;
  gender: GenderMode;
  estimatedPriceNpr: number;
  recommendedSizes: string[];
  reason: string;
}

interface NepalTrendsReport {
  marketPulse: {
    seasonContext: string;
    summary: string;
    keyDrivers: string[];
  };
  subcategorySuggestions: SubcategorySuggestion[];
  productSuggestions: ProductSuggestion[];
  analyzedAt: string;
  catalogStats?: {
    totalProducts: number;
    totalCategories: number;
  };
}

interface NepalTrendsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const DEMAND_BADGE: Record<SubcategorySuggestion['demandTag'], { label: string; cls: string }> = {
  high: {
    label: 'High Demand',
    cls: 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
  },
  rising: {
    label: 'Rising',
    cls: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
  },
  seasonal: {
    label: 'Seasonal',
    cls: 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
  }
};

export const NepalTrendsModal: React.FC<NepalTrendsModalProps> = ({ isOpen, onClose }) => {
  const {
    allCategories,
    addSubcategory,
    setProductDraft,
    setUploadCategory,
    setIsAddProductOpen
  } = useStore();

  const selectableCategories = useMemo(
    () => allCategories.filter((c) => !c.deleted && c.id !== 'new_arrivals' && c.id !== 'combo'),
    [allCategories]
  );

  const [focusCategoryId, setFocusCategoryId] = useState<string>('all');
  const [marketNote, setMarketNote] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<NepalTrendsReport | null>(null);
  const [subFeedback, setSubFeedback] = useState<Record<string, string>>({});
  const autoTriggeredRef = useRef<boolean>(false);

  const runAnalysis = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSubFeedback({});
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 75000);
    try {
      let tok: string | null = null;
      try { tok = sessionStorage.getItem('np_session_token'); } catch { /* ignore */ }
      const res = await fetch('/api/owner/nepal-trends', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(tok ? { Authorization: `Bearer ${tok}` } : {})
        },
        credentials: 'include',
        signal: controller.signal,
        body: JSON.stringify({
          focusCategoryId,
          marketNote: marketNote.trim()
        })
      });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok || !data?.ok || !data?.report) {
        const msg =
          data?.error ||
          (res.status === 503
            ? 'Gemini service is temporarily unavailable. Please retry in a few seconds.'
            : res.status === 429
            ? 'AI rate limit reached. Please wait a moment and retry.'
            : 'Could not analyze Nepal trends. Please try again.');
        setError(msg);
        return;
      }
      setReport(data.report as NepalTrendsReport);
    } catch (err: any) {
      setError(
        err?.name === 'AbortError'
          ? 'Trend analysis timed out. Please tap Retry.'
          : 'Network error while contacting Gemini trend analysis. Please try again.'
      );
    } finally {
      window.clearTimeout(timer);
      setLoading(false);
    }
  }, [focusCategoryId, marketNote]);

  useEffect(() => {
    if (!isOpen) {
      autoTriggeredRef.current = false;
      return;
    }
    if (!autoTriggeredRef.current && !report && !loading) {
      autoTriggeredRef.current = true;
      void runAnalysis();
    }
  }, [isOpen, report, loading, runAnalysis]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isSubcategoryPresent = (catId: string, subName: string) => {
    const cat = allCategories.find((c) => c.id === catId);
    if (!cat) return false;
    const target = subName.trim().toLowerCase();
    return cat.subs.some(
      (s) => s.name.toLowerCase() === target || (s.aliases || []).some((a) => a.toLowerCase() === target)
    );
  };

  const handleAddSubcategory = (s: SubcategorySuggestion) => {
    const key = `${s.categoryId}::${s.subcategoryName.toLowerCase()}`;
    const res = addSubcategory(s.categoryId, { name: s.subcategoryName });
    if (res.ok) {
      setSubFeedback((prev) => ({ ...prev, [key]: 'Added to catalog' }));
    } else {
      setSubFeedback((prev) => ({ ...prev, [key]: res.error || 'Already exists' }));
    }
  };

  const handleCreateSuggestedProduct = (p: ProductSuggestion) => {
    const targetCat = (p.categoryId || 'men') as ApparelCategory;
    setUploadCategory(targetCat);
    setProductDraft({
      name: p.name,
      price: p.estimatedPriceNpr,
      category: targetCat,
      subcategory: p.subcategoryName,
      gender: p.gender,
      availableSizes: p.recommendedSizes
    });
    onClose();
    setIsAddProductOpen(true);
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150 cursor-pointer"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="nepal-trends-title"
        data-testid="nepal-trends-modal"
        className="w-full max-w-3xl max-h-[90vh] bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden cursor-default"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-800/40 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0">
              <TrendingUp className="w-5 h-5 stroke-[2.2]" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="nepal-trends-title"
                className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white tracking-tight truncate"
              >
                Nepal Market Trends
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Gemini demand analysis for categories &amp; products
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Focus & Refresh Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!loading) void runAnalysis();
          }}
          className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-1 sm:grid-cols-[170px_1fr_auto] gap-2 shrink-0"
        >
          <select
            value={focusCategoryId}
            onChange={(e) => setFocusCategoryId(e.target.value)}
            aria-label="Focus category"
            className="min-h-[40px] px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-600"
          >
            <option value="all">All Categories</option>
            {selectableCategories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={marketNote}
            onChange={(e) => setMarketNote(e.target.value)}
            maxLength={140}
            placeholder="Optional focus (e.g. winter, festive, streetwear)..."
            aria-label="Optional market focus"
            className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600"
          />

          <button
            type="submit"
            disabled={loading}
            data-testid="nepal-trends-analyze-btn"
            className="min-h-[40px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{loading ? 'Analyzing…' : report ? 'Refresh' : 'Analyze'}</span>
          </button>
        </form>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-5">
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-xs font-bold text-rose-800 dark:text-rose-200">Analysis unavailable</p>
                  <p className="text-xs text-rose-700 dark:text-rose-300 mt-0.5">{error}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void runAnalysis()}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shrink-0 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {loading && (
            <div className="space-y-4" aria-busy="true" aria-label="Analyzing Nepal trends">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-4 space-y-2.5 animate-pulse">
                <div className="h-3.5 w-36 rounded bg-slate-200 dark:bg-slate-700" />
                <div className="h-3 w-full rounded bg-slate-200 dark:bg-slate-700" />
                <div className="h-3 w-4/5 rounded bg-slate-200 dark:bg-slate-700" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 animate-pulse">
                {[0, 1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3.5 space-y-2"
                  >
                    <div className="h-4 w-1/2 rounded bg-slate-200 dark:bg-slate-700" />
                    <div className="h-3 w-full rounded bg-slate-200 dark:bg-slate-700" />
                    <div className="h-8 w-28 rounded-lg bg-slate-200 dark:bg-slate-700" />
                  </div>
                ))}
              </div>
            </div>
          )}

          {!loading && report && (
            <>
              {/* 1. Market Pulse */}
              <section className="rounded-xl border border-teal-200/80 dark:border-teal-800/60 bg-teal-50/60 dark:bg-teal-950/25 p-3.5 sm:p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-teal-800 dark:text-teal-300">
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{report.marketPulse.seasonContext}</span>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {new Date(report.analyzedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
                  {report.marketPulse.summary}
                </p>
                {report.marketPulse.keyDrivers.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {report.marketPulse.keyDrivers.map((driver, i) => (
                      <span
                        key={i}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-teal-200/80 dark:border-teal-800 text-[11px] font-semibold text-teal-900 dark:text-teal-200"
                      >
                        <Tag className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>{driver}</span>
                      </span>
                    ))}
                  </div>
                )}
              </section>

              {/* 2. Suggested New Subcategories */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    Suggested New Subcategories ({report.subcategorySuggestions.length})
                  </h3>
                </div>
                {report.subcategorySuggestions.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Your store already covers the top subcategories for this focus.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {report.subcategorySuggestions.map((s, idx) => {
                      const alreadyAdded = isSubcategoryPresent(s.categoryId, s.subcategoryName);
                      const fb = subFeedback[`${s.categoryId}::${s.subcategoryName.toLowerCase()}`];
                      const badge = DEMAND_BADGE[s.demandTag] || DEMAND_BADGE.rising;
                      return (
                        <div
                          key={`${s.categoryId}-${s.subcategoryName}-${idx}`}
                          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-col justify-between gap-2.5"
                        >
                          <div className="space-y-1.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                                  {s.categoryName}
                                </span>
                                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white leading-snug">
                                  {s.subcategoryName}
                                </h4>
                              </div>
                              <span className={`px-2 py-0.5 rounded-md border text-[11px] font-bold shrink-0 ${badge.cls}`}>
                                {badge.label}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug">
                              {s.reason}
                            </p>
                            {s.exampleProducts.length > 0 && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                Ideas: {s.exampleProducts.join(', ')}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                            <button
                              type="button"
                              disabled={alreadyAdded}
                              onClick={() => handleAddSubcategory(s)}
                              data-testid={`add-suggested-sub-${idx}`}
                              className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors ${
                                alreadyAdded
                                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 cursor-default'
                                  : 'bg-teal-700 hover:bg-teal-800 text-white cursor-pointer'
                              }`}
                            >
                              {alreadyAdded ? (
                                <>
                                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Added</span>
                                </>
                              ) : (
                                <>
                                  <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Add Subcategory</span>
                                </>
                              )}
                            </button>
                            {fb && !alreadyAdded && (
                              <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400 truncate">
                                {fb}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* 3. Suggested Product Additions */}
              <section className="space-y-2.5">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Suggested Product Additions ({report.productSuggestions.length})
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {report.productSuggestions.map((p, idx) => (
                    <div
                      key={`${p.name}-${idx}`}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 flex flex-col justify-between gap-2.5"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                              {p.categoryName}{p.subcategoryName ? ` · ${p.subcategoryName}` : ''}
                            </span>
                            <h4 className="text-sm font-extrabold text-slate-900 dark:text-white leading-snug">
                              {p.name}
                            </h4>
                          </div>
                          <span className="text-xs font-black font-mono tabular-nums text-teal-700 dark:text-teal-300 shrink-0">
                            Rs. {p.estimatedPriceNpr.toLocaleString('en-IN')}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug">
                          {p.reason}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="capitalize">{p.gender}</span> · Sizes: {p.recommendedSizes.join(', ')}
                        </p>
                      </div>

                      <div className="pt-1 border-t border-slate-100 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() => handleCreateSuggestedProduct(p)}
                          data-testid={`create-suggested-prod-${idx}`}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <PlusCircle className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Create Product</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
