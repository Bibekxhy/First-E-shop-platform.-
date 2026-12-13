import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, Users, Search, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { isRateLimited, noteRateLimit } from '../utils/rateLimitBackoff';
import { useSheetSwipeGesture } from '../hooks/useSheetSwipeGesture';
import { SheetGrabHandle, SheetFullScreenButton } from './SheetGrabHandle';
import { ListRowsSkeleton } from './SkeletonLoaders';

export interface ActiveCustomerEntry {
  customerNumber: string;
  name: string;
  since: number;
  lastSeen: number;
  tabs: number;
}

interface ActiveCustomersModalProps {
  isOpen: boolean;
  onClose: () => void;
  totalActiveCount: number;
}

const PAGE_SIZE = 50;

export const ActiveCustomersModal: React.FC<ActiveCustomersModalProps> = ({
  isOpen,
  onClose,
  totalActiveCount
}) => {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<ActiveCustomerEntry[]>([]);
  const [totalMatching, setTotalMatching] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [liveCount, setLiveCount] = useState(totalActiveCount);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLiveCount(totalActiveCount);
  }, [totalActiveCount]);

  useEffect(() => {
    if (!isOpen) return;
    const t = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
      setPage(1);
    }, 220);
    return () => window.clearTimeout(t);
  }, [query, isOpen]);

  const lastFetchAtRef = useRef(0);
  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const fetchPage = useCallback(async (targetPage: number, searchText: string, force = false) => {
    if (isRateLimited()) return;
    const now = Date.now();
    if (!force && now - lastFetchAtRef.current < 2500) return;
    lastFetchAtRef.current = now;
    const seq = ++reqSeqRef.current;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    try {
      let tok: string | null = null;
      try { tok = sessionStorage.getItem('np_session_token'); } catch { /* ignore */ }
      const params = new URLSearchParams({
        page: String(targetPage),
        limit: String(PAGE_SIZE)
      });
      if (searchText) params.set('q', searchText);

      const res = await fetch(`/api/owner/customers-live?${params.toString()}`, {
        headers: tok ? { Authorization: `Bearer ${tok}` } : {},
        credentials: 'include',
        cache: 'no-store',
        signal: ctrl.signal
      });
      if (seq !== reqSeqRef.current) return;
      if (res.status === 429) {
        noteRateLimit(res);
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      if (seq !== reqSeqRef.current) return;
      if (data?.ok) {
        setItems(Array.isArray(data.activeList) ? data.activeList : []);
        setLiveCount(Number(data.activeCustomers) || 0);
        setTotalMatching(Number(data.totalMatching) || 0);
        setTotalPages(Math.max(1, Number(data.totalPages) || 1));
        if (typeof data.page === 'number' && data.page !== targetPage) {
          setPage(data.page);
        }
      }
    } catch {
      /* ignore aborted or network hiccup */
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void fetchPage(page, debouncedQuery, true);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchPage(page, debouncedQuery);
      }
    }, 15_000);
    const onPresence = () => {
      if (document.visibilityState === 'visible') {
        void fetchPage(page, debouncedQuery);
      }
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('np-presence-updated', onPresence);
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('np-presence-updated', onPresence);
      window.removeEventListener('keydown', onKey);
    };
  }, [isOpen, page, debouncedQuery, fetchPage, onClose]);

  useEffect(() => {
    if (!isOpen) {
      abortRef.current?.abort();
      reqSeqRef.current++;
      setQuery('');
      setDebouncedQuery('');
      setPage(1);
      setLoading(false);
    }
  }, [isOpen]);

  const sheet = useSheetSwipeGesture({ onClose, isOpen });

  if (!isOpen) return null;

  const startIdx = totalMatching === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const endIdx = Math.min(totalMatching, page * PAGE_SIZE);

  return createPortal(
    <div
      onClick={onClose}
      className={`fixed inset-0 z-[75] flex items-center justify-center bg-black/65 backdrop-blur-xs p-3 sm:p-4 animate-in fade-in duration-150 ${sheet.backdropFullScreenClass}`}
      data-testid="active-customers-modal"
    >
      <div
        ref={sheet.sheetRef}
        style={sheet.sheetStyle}
        role="dialog"
        aria-label="Active Customers List"
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 flex flex-col max-h-[82vh] overflow-hidden ${sheet.dialogFullScreenClass}`}
      >
        <SheetGrabHandle
          isFullScreen={sheet.isFullScreen}
          onToggleFullScreen={sheet.toggleFullScreen}
          gestureHint={sheet.gestureHint}
          className="bg-emerald-50/70 dark:bg-emerald-950/25"
        />
        {/* Sticky Header */}
        <div
          data-sheet-drag-zone="true"
          className="px-4 pt-1 pb-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0 bg-emerald-50/70 dark:bg-emerald-950/25"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <Users size={18} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white truncate">
                  Active Customers
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-xs font-mono font-black tabular-nums">
                  {liveCount.toLocaleString('en-IN')}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Online right now
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <SheetFullScreenButton isFullScreen={sheet.isFullScreen} onToggle={sheet.toggleFullScreen} />
            <button
              type="button"
              onClick={() => void fetchPage(page, debouncedQuery)}
              aria-label="Refresh active customers"
              className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
              title="Refresh"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close active customers list"
              className="p-1.5 rounded-lg bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-700 cursor-pointer"
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {/* Search Input */}
        <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 shrink-0 bg-white dark:bg-slate-900">
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search customer name or NP number..."
              aria-label="Search active customers"
              className="w-full pl-9 pr-8 py-2 text-xs sm:text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {/* Table Column Labels */}
        <div className="px-4 py-1.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 shrink-0">
          <span>Customer Name</span>
          <span>NP Number</span>
        </div>

        {/* Bounded Scrollable List Viewport */}
        <div className="flex-1 min-h-[220px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {items.length === 0 ? (
            loading ? (
              <div className="p-3">
                <ListRowsSkeleton rows={6} label="Loading active customers" />
              </div>
            ) : (
              <div className="py-12 px-4 text-center text-xs sm:text-sm font-semibold text-slate-500 dark:text-slate-400">
                {debouncedQuery
                  ? 'No matching active customers found.'
                  : 'No customers are currently online.'}
              </div>
            )
          ) : (
            items.map((c) => (
              <div
                key={c.customerNumber}
                className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                    {c.name}
                  </span>
                </div>
                <span className="shrink-0 font-mono text-xs font-black px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 tabular-nums">
                  {c.customerNumber}
                </span>
              </div>
            ))
          )}
        </div>

        {/* Sticky Pagination Footer */}
        <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between gap-2 text-xs shrink-0">
          <span className="text-slate-600 dark:text-slate-400 font-semibold tabular-nums">
            {totalMatching > 0
              ? `${startIdx.toLocaleString('en-IN')}–${endIdx.toLocaleString('en-IN')} of ${totalMatching.toLocaleString('en-IN')}`
              : '0 active'}
          </span>

          {totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed flex items-center gap-0.5"
              >
                <ChevronLeft size={14} />
                <span>Prev</span>
              </button>
              <span className="px-2 font-mono font-bold text-slate-700 dark:text-slate-200 tabular-nums">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed flex items-center gap-0.5"
              >
                <span>Next</span>
                <ChevronRight size={14} />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
