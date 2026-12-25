import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Star, X, Loader2, Trash2, BadgeCheck, Send, EyeOff, Eye } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { ProductItem } from '../types/store';
import { NoChangesNotice } from './NoChangesNotice';
import { isRateLimited, noteRateLimit } from '../utils/rateLimitBackoff';
import { useSheetSwipeGesture } from '../hooks/useSheetSwipeGesture';
import { SheetGrabHandle, SheetFullScreenButton } from './SheetGrabHandle';
import { ListRowsSkeleton, ReviewsSkeleton } from './SkeletonLoaders';
import { getClientSessionToken } from '../utils/authSessionToken';

// Customer feedback: star rating + comment on a product. Stars show on every catalog card; tapping them opens the reviews box
// where a signed-in customer can write (or edit) their review. The owner can remove any review.

const COMMENT_MAX = 500;
const token = (): string | null => getClientSessionToken();
const call = async (path: string, method = 'GET', body?: unknown) => {
  const tok = token();
  const r = await fetch(path, { method, credentials: 'include', cache: 'no-store', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok && d.ok !== false, data: d as any };
};

interface Summary { avg: number; count: number; stars?: number[] }
interface Review { hidden?: boolean; id: string; name: string; rating: number; comment: string; verified: boolean; createdAt: string; updatedAt?: string; mine: boolean }

// ── one shared copy of every product's average + the signed-in customer's own star ratings ──
let SUMMARY: Record<string, Summary> = {};
let MY_RATINGS: Record<string, number> = {};
let STORE_SNAP: { summary: Record<string, Summary>; myRatings: Record<string, number> } = {
  summary: SUMMARY,
  myRatings: MY_RATINGS
};
let LOADED = false;
let LOADED_KEY: string | null = null;
let LOADING = false;
const subs = new Set<() => void>();
const emit = () => {
  STORE_SNAP = { summary: SUMMARY, myRatings: MY_RATINGS };
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const getSummarySnap = () => STORE_SNAP.summary;
const getMyRatingsSnap = () => STORE_SNAP.myRatings;
const setOne = (pid: string, s: Summary, myRating?: number | null) => {
  SUMMARY = { ...SUMMARY };
  if (s.count > 0) SUMMARY[pid] = { avg: s.avg, count: s.count };
  else delete SUMMARY[pid];
  if (myRating !== undefined) {
    MY_RATINGS = { ...MY_RATINGS };
    if (typeof myRating === 'number' && myRating >= 1) MY_RATINGS[pid] = myRating;
    else delete MY_RATINGS[pid];
  }
  emit();
};

export const refreshFeedbackSummary = async (sessionKey?: string) => {
  if (LOADING || isRateLimited()) return;
  LOADING = true;
  try {
    const r = await call('/api/feedback/summary');
    if (r.status === 429) {
      noteRateLimit({ status: 429, headers: new Headers() } as Response);
    } else if (r.ok && r.data.summary) {
      SUMMARY = r.data.summary;
      MY_RATINGS = r.data.myRatings && typeof r.data.myRatings === 'object' ? r.data.myRatings : {};
      LOADED = true;
      if (sessionKey !== undefined) LOADED_KEY = sessionKey;
      emit();
    }
  } catch { /* keep previous summary */ }
  LOADING = false;
};

/** Call where catalog or orders are shown. Refreshes on login switches and real-time feedback updates. */
export const useFeedbackSummary = (enabled: boolean, sessionKey = '') => {
  const snap = useSyncExternalStore(subscribe, getSummarySnap, getSummarySnap);
  useEffect(() => {
    if (!enabled) {
      if (LOADED || Object.keys(SUMMARY).length || Object.keys(MY_RATINGS).length) {
        SUMMARY = {};
        MY_RATINGS = {};
        LOADED = false;
        LOADED_KEY = null;
        emit();
      }
      return;
    }
    let initTimer: ReturnType<typeof setTimeout> | null = null;
    if (!LOADED || LOADED_KEY !== sessionKey) {
      initTimer = setTimeout(() => {
        initTimer = null;
        void refreshFeedbackSummary(sessionKey);
      }, 1200);
    }
    const onSync = () => { void refreshFeedbackSummary(sessionKey); };
    window.addEventListener('np-feedback-updated', onSync);
    return () => {
      if (initTimer) clearTimeout(initTimer);
      window.removeEventListener('np-feedback-updated', onSync);
    };
  }, [enabled, sessionKey]);
  return snap;
};

export const useMyProductRatings = () => useSyncExternalStore(subscribe, getMyRatingsSnap, getMyRatingsSnap);

export const Stars: React.FC<{ value: number; size?: number; className?: string }> = ({ value, size = 14, className = '' }) => (
  <span className={`inline-flex items-center gap-px ${className}`} role="img" aria-label={`${value} out of 5 stars`}>
    {[1, 2, 3, 4, 5].map((n) => (
      <Star key={n} size={size} className={n <= Math.round(value) ? 'fill-amber-400 text-amber-400' : 'text-slate-300 dark:text-slate-600'} />
    ))}
  </span>
);

/** Clean inline rating metric & review trigger on every catalog card. */
export const ProductRatingLine: React.FC<{
  productId: string;
  summary: Record<string, Summary>;
  compact?: boolean;
  canRate?: boolean;
  myRating?: number;
  onOpen: () => void;
}> = ({ productId, summary, compact, canRate = false, myRating, onOpen }) => {
  const s = summary[productId];
  const label = s
    ? `${s.avg.toFixed(1)} (${s.count})${canRate && !myRating && !compact ? ' · Rate' : ''} — ${s.count === 1 ? '1 review' : `${s.count} reviews`}. Open reviews`
    : canRate
      ? `${compact ? 'Rate' : 'Rate product'}. Delivered order ready to rate. Open reviews`
      : `${compact ? 'Reviews' : 'No reviews'}. Open reviews`;

  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="rating-line"
      aria-label={label}
      className={`mt-1 inline-flex items-center gap-1 h-5 max-w-full whitespace-nowrap overflow-hidden leading-none cursor-pointer rounded-md px-1 -mx-1 hover:bg-amber-50/90 dark:hover:bg-amber-500/10 transition-colors ${compact ? 'text-[10.5px] sm:text-[11px]' : 'text-[11px]'} font-semibold text-slate-600 dark:text-slate-300`}
    >
      {s ? (
        <>
          <Star size={compact ? 11 : 13} className="fill-amber-400 text-amber-400 shrink-0" />
          <span className="tabular-nums font-bold text-slate-900 dark:text-white">{s.avg.toFixed(1)}</span>
          <span className="tabular-nums text-slate-600 dark:text-slate-400">({s.count})</span>
          {canRate && !myRating && !compact && (
            <span className="text-amber-700 dark:text-amber-300 font-bold">· Rate</span>
          )}
        </>
      ) : canRate ? (
        <>
          <Star size={compact ? 11 : 13} className="text-amber-500 dark:text-amber-400 shrink-0" />
          <span className="text-amber-700 dark:text-amber-300 font-bold">{compact ? 'Rate' : 'Rate product'}</span>
        </>
      ) : (
        <>
          <Star size={compact ? 11 : 13} className="text-slate-400 dark:text-slate-500 shrink-0" />
          <span className="text-slate-600 dark:text-slate-400">{compact ? 'Reviews' : 'No reviews'}</span>
        </>
      )}
    </button>
  );
};

const RATING_WORDS = ['Poor', 'Fair', 'Good', 'Very good', 'Excellent'];
const RATING_COLOR = ['text-rose-600', 'text-orange-600', 'text-amber-600', 'text-lime-600', 'text-emerald-600'];
const QUICK_TAGS = ['Good quality', 'Perfect fit', 'Value for money', 'Nice colour', 'Fast delivery'];
const AVATAR_BG = ['bg-rose-500', 'bg-orange-500', 'bg-amber-500', 'bg-emerald-500', 'bg-sky-500', 'bg-indigo-500', 'bg-fuchsia-500', 'bg-teal-500'];
const avatarOf = (name: string) => { let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return AVATAR_BG[h % AVATAR_BG.length]; };
const initialOf = (name: string) => (String(name).trim()[0] || '?').toUpperCase();

const ago = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };

/** Product reviews modal. Verified buyers (customers with a delivered order containing this product) can submit or edit their rating & comment. */
export const FeedbackModal: React.FC<{ product: ProductItem; canWrite?: boolean; onClose: () => void }> = ({ product, onClose }) => {
  const { currentCustomer, isOwnerLoggedIn, isCustomerAuthenticated, customerOrders, activePortal, currentScreen } = useStore();
  const isActiveOwner = currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn;
  const isCustomer = isCustomerAuthenticated && Boolean(currentCustomer?.customerNumber) && !isActiveOwner;
  const hasDeliveredOrder = useMemo(
    () =>
      Boolean(
        isCustomer &&
          currentCustomer?.customerNumber &&
          (customerOrders || []).some(
            (o) =>
              o?.status === 'completed' &&
              Array.isArray(o.items) &&
              o.items.some((it) => !it?.outOfStock && String(it?.productId || '').trim() === product.id)
          )
      ),
    [customerOrders, currentCustomer?.customerNumber, product.id]
  );
  const [canReview, setCanReview] = useState(false); // true when the server confirms a delivered (completed) order or an existing review
  const [summary, setSummary] = useState<Summary>({ avg: 0, count: 0 });
  const [reviews, setReviews] = useState<Review[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [rating, setRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [askDelete, setAskDelete] = useState<string | null>(null);
  const filled = useRef(false);
  const loadedOnceRef = useRef(false);

  const apply = useCallback((d: any, prefill: boolean) => {
    const list: Review[] = Array.isArray(d.reviews) ? d.reviews : [];
    setReviews(list);
    const sm = d.summary || { avg: 0, count: 0 };
    setSummary(sm);
    const mine = list.find((r) => r.mine);
    setOne(product.id, sm, mine ? mine.rating : null);
    if (typeof d.canReview === 'boolean') setCanReview(d.canReview);
    if (mine && (prefill || !filled.current)) { setRating(mine.rating); setComment(mine.comment); filled.current = true; }
    else if (!mine && prefill) { setRating(0); setComment(''); filled.current = false; }
  }, [product.id]);

  const load = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent && loadedOnceRef.current);
    if (!silent) setState('loading');
    try {
      const r = await call(`/api/feedback/${encodeURIComponent(product.id)}`);
      if (r.ok) {
        loadedOnceRef.current = true;
        apply(r.data, !silent);
        setState('ready');
      } else if (!silent) {
        setState('error');
      }
    } catch {
      if (!silent) setState('error');
    }
  }, [product.id, apply]);

  useEffect(() => {
    loadedOnceRef.current = false;
    filled.current = false;
    setRating(0);
    setComment('');
    setNote(null);
    setAskDelete(null);
    void load();
  }, [product.id, load]);

  useEffect(() => {
    if (!loadedOnceRef.current) return;
    void load({ silent: true });
  }, [isCustomerAuthenticated, currentCustomer?.customerNumber, hasDeliveredOrder, load]);

  useEffect(() => {
    const onFeedbackUpdated = () => {
      if (loadedOnceRef.current) void load({ silent: true });
    };
    window.addEventListener('np-feedback-updated', onFeedbackUpdated);
    return () => window.removeEventListener('np-feedback-updated', onFeedbackUpdated);
  }, [load]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);

  const mine = reviews.find((r) => r.mine);
  const hasReviewChanges = !mine || rating !== mine.rating || comment.trim() !== (mine.comment || '').trim();
  const submit = async () => {
    if (!isCustomer) { setNote({ ok: false, text: 'Please sign in as a customer first.' }); return; }
    if (rating < 1) { setNote({ ok: false, text: 'Please choose 1 to 5 stars.' }); return; }
    if (mine && !hasReviewChanges) return;
    setBusy(true); setNote(null);
    try {
      const r = await call('/api/feedback', 'POST', { productId: product.id, rating, comment: comment.trim() });
      if (r.ok) {
        apply(r.data, true);
        setNote({ ok: true, text: mine ? 'Your review was updated. Thank you!' : 'Thank you! Your review is live.' });
        window.dispatchEvent(new CustomEvent('np-feedback-updated'));
      }
      else setNote({ ok: false, text: r.data?.error || (r.status === 401 ? 'Please sign in as a customer first.' : 'Could not send. Please try again.') });
    } catch { setNote({ ok: false, text: 'No internet. Please try again.' }); }
    setBusy(false);
  };
  const remove = async (id: string) => {
    if (!isCustomer && !isActiveOwner) { setNote({ ok: false, text: 'Please sign in first.' }); return; }
    setBusy(true); setNote(null);
    try {
      const r = await call(`/api/feedback/${encodeURIComponent(id)}`, 'DELETE');
      if (r.ok) {
        setAskDelete(null);
        filled.current = false;
        apply(r.data, true);
        window.dispatchEvent(new CustomEvent('np-feedback-updated'));
      } else setNote({ ok: false, text: r.data?.error || 'Could not delete. Please try again.' });
    }
    catch { setNote({ ok: false, text: 'No internet. Please try again.' }); }
    setBusy(false);
  };

  const sheet = useSheetSwipeGesture({ onClose, isOpen: true });

  const displayStar = hoverRating || rating;
  const max = Math.max(1, ...(summary.stars || [0]));
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className={`fixed inset-0 z-[90] bg-black/60 flex items-end sm:items-center justify-center ${sheet.backdropFullScreenClass}`} data-testid="feedback-modal" onClick={onClose}>
      <div ref={sheet.sheetRef} style={sheet.sheetStyle} role="dialog" aria-modal="true" aria-label={`Reviews for ${product.name}`} onClick={(e) => e.stopPropagation()}
        className={`w-full sm:max-w-lg max-h-[92vh] bg-white dark:bg-slate-900 text-slate-900 dark:text-white rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden ${sheet.dialogFullScreenClass}`}>
        <SheetGrabHandle
          isFullScreen={sheet.isFullScreen}
          onToggleFullScreen={sheet.toggleFullScreen}
          gestureHint={sheet.gestureHint}
        />
        <div data-sheet-drag-zone="true" className="flex items-center gap-3 px-4 pt-1 pb-4 border-b border-slate-200 dark:border-slate-800">
          {(product.imageUrl || product.images?.[0]) && <img loading="lazy" decoding="async" src={product.imageUrl || product.images?.[0]} alt="" className="w-12 h-12 rounded-xl object-cover bg-slate-100 dark:bg-slate-800 shrink-0" />}
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">Customer reviews</p>
            <h3 className="text-base font-black truncate">{product.name}</h3>
          </div>
          <SheetFullScreenButton isFullScreen={sheet.isFullScreen} onToggle={sheet.toggleFullScreen} />
          <button type="button" onClick={onClose} aria-label="Close reviews" data-testid="feedback-close" className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center cursor-pointer"><X size={18} /></button>
        </div>

        <div className="overflow-y-auto p-4 space-y-4">
          {state === 'loading' && <ReviewsSkeleton testId="feedback-loading" />}
          {state === 'error' && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 p-3 text-xs text-rose-700 dark:text-rose-300" data-testid="feedback-error">
              Could not load the reviews. <button type="button" onClick={() => void load()} className="font-black underline cursor-pointer">Try again</button>
            </div>
          )}

          {state === 'ready' && (
            <>
              <div className="flex items-center gap-4 rounded-2xl bg-amber-50 dark:bg-amber-500/10 border border-amber-100 dark:border-amber-500/20 p-4" data-testid="feedback-summary">
                <div className="text-center shrink-0">
                  <p className="text-4xl font-black tabular-nums leading-none">{summary.count ? summary.avg.toFixed(1) : '–'}</p>
                  <Stars value={summary.avg} size={14} className="mt-1.5" />
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 tabular-nums">{summary.count} {summary.count === 1 ? 'review' : 'reviews'}</p>
                </div>
                <div className="flex-1 space-y-1.5">
                  {[5, 4, 3, 2, 1].map((n) => (
                    <div key={n} className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                      <span className="w-2 tabular-nums font-bold">{n}</span>
                      <div className="flex-1 h-2 rounded-full bg-white/80 dark:bg-slate-800 overflow-hidden"><div className="h-full rounded-full bg-amber-400 transition-all duration-500" style={{ width: `${((summary.stars?.[n - 1] || 0) / max) * 100}%` }} /></div>
                      <span className="w-5 text-right tabular-nums">{summary.stars?.[n - 1] || 0}</span>
                    </div>
                  ))}
                  {summary.count > 0 && <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 pt-0.5 tabular-nums">{Math.round((((summary.stars?.[3] || 0) + (summary.stars?.[4] || 0)) / summary.count) * 100)}% of customers rated 4 or 5 stars</p>}
                </div>
              </div>

              {isCustomer && canReview ? (
                <div className="rounded-2xl border-2 border-amber-300 dark:border-amber-500/40 bg-white dark:bg-slate-900 p-4 space-y-3 shadow-xs" data-testid="feedback-form">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-black">{mine ? 'Your review (you can edit it)' : 'Delivered! Rate & review this product'}</p>
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 shrink-0"><BadgeCheck size={12} />Verified order</span>
                  </div>
                  <div>
                    <div role="radiogroup" aria-label="Your rating" onMouseLeave={() => setHoverRating(0)} className="flex items-center justify-center gap-1">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          role="radio"
                          aria-checked={rating === n}
                          aria-label={`${n} star${n > 1 ? 's' : ''}`}
                          data-testid={`star-${n}`}
                          onMouseEnter={() => setHoverRating(n)}
                          onClick={() => setRating(n)}
                          className="min-w-[44px] min-h-[44px] flex items-center justify-center cursor-pointer transition-transform active:scale-90 hover:scale-110"
                        >
                          <Star size={34} className={n <= displayStar ? 'fill-amber-400 text-amber-400 drop-shadow-sm' : 'text-slate-300 dark:text-slate-600'} />
                        </button>
                      ))}
                    </div>
                    <p aria-live="polite" data-testid="rating-word" className={`text-center text-sm font-black mt-0.5 h-5 ${displayStar ? RATING_COLOR[displayStar - 1] : 'text-slate-400 font-semibold'}`}>{displayStar ? RATING_WORDS[displayStar - 1] : 'Tap a star'}</p>
                  </div>
                  <div className="flex flex-wrap gap-1.5" aria-label="Quick comments">
                    {QUICK_TAGS.map((t) => {
                      const on = comment.includes(t);
                      return (
                        <button key={t} type="button" aria-pressed={on} onClick={() => setComment((c) => on ? c.replace(t, '').replace(/\s{2,}/g, ' ').replace(/^[,.\s]+|[,\s]+$/g, '') : (c ? `${c.replace(/[,\s]+$/, '')}, ${t}` : t).slice(0, COMMENT_MAX))}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${on ? 'bg-amber-500 border-amber-500 text-white' : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:border-amber-400'}`}>{t}</button>
                      );
                    })}
                  </div>
                  <textarea value={comment} onChange={(e) => setComment(e.target.value.slice(0, COMMENT_MAX))} rows={3} placeholder="Share your experience with this product (optional)…" aria-label="Your comment" data-testid="feedback-comment"
                    className="w-full rounded-xl bg-white dark:bg-[#161B24] border border-slate-300 dark:border-white/15 text-sm p-3 resize-none focus:outline-none focus:ring-2 focus:ring-amber-400" />
                  <NoChangesNotice show={Boolean(mine) && !hasReviewChanges} />
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px] text-slate-500 tabular-nums">{comment.length}/{COMMENT_MAX}</span>
                    <button type="button" onClick={submit} disabled={busy || rating < 1 || !hasReviewChanges} data-testid="feedback-submit"
                      className={`min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-black flex items-center gap-1.5 transition-all ${
                        !busy && rating >= 1 && hasReviewChanges
                          ? 'bg-amber-500 hover:bg-amber-600 text-white cursor-pointer shadow-xs'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-300 dark:border-slate-700 cursor-not-allowed'
                      }`}>
                      {busy ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}{mine ? 'Update review' : 'Submit review'}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 rounded-xl px-3.5 py-2.5" data-testid="feedback-signin">
                  {isActiveOwner
                    ? 'Only customers can write reviews. As the owner you can hide or remove any review.'
                    : isCustomer
                      ? 'You can submit a rating and comment after your order containing this product is marked as delivered.'
                      : 'Sign in to write a review after your order is delivered.'}
                </p>
              )}
              {note && <p role="status" data-testid="feedback-note" className={`text-xs font-bold rounded-xl px-3 py-2 ${note.ok ? 'bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300' : 'bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-300'}`}>{note.ok ? '✓ ' : ''}{note.text}</p>}

              <ul className="space-y-3" data-testid="feedback-list">
                {reviews.length === 0 && <li className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-5 text-center text-sm text-slate-500 dark:text-slate-400">No reviews yet. Reviews appear once a delivered customer leaves feedback.</li>}
                {reviews.map((r) => (
                  <li key={r.id} data-testid="feedback-item" className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700/60 p-3.5">
                    <div className="flex items-center gap-2.5">
                      <span aria-hidden="true" className={`w-9 h-9 rounded-full ${avatarOf(r.mine ? 'You' : r.name)} text-white text-sm font-black flex items-center justify-center shrink-0`}>{initialOf(r.mine ? 'You' : r.name)}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-black truncate">{r.mine ? 'You' : r.name}</span>
                          {r.verified && <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300"><BadgeCheck size={12} />Verified buyer</span>}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5"><Stars value={r.rating} size={13} /><span className="text-[11px] text-slate-500 dark:text-slate-400">{ago(r.updatedAt || r.createdAt)}</span></div>
                      </div>
                    </div>
                    {r.hidden && <p data-testid="feedback-hidden-note" className="mt-1 text-[11px] font-bold text-amber-700 dark:text-amber-300">Hidden by the shop. Other customers cannot see it.</p>}
                    {r.comment && <p className="mt-2 text-sm leading-snug whitespace-pre-wrap break-words text-slate-800 dark:text-slate-100">{r.comment}</p>}
                    {(isActiveOwner || r.mine) && (
                      askDelete === r.id ? (
                        <div className="mt-2 flex items-center gap-2 text-[11px]">
                          <span className="font-bold text-rose-700 dark:text-rose-300">Delete this review?</span>
                          <button type="button" disabled={busy} onClick={() => remove(r.id)} data-testid="feedback-delete-yes" className="px-2 py-1 rounded-lg bg-rose-600 text-white font-black cursor-pointer disabled:opacity-60">Yes, delete</button>
                          <button type="button" onClick={() => setAskDelete(null)} className="px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 font-bold cursor-pointer">Cancel</button>
                        </div>
                      ) : (
                        <button type="button" onClick={() => setAskDelete(r.id)} data-testid="feedback-delete" className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-rose-600 dark:text-rose-400 cursor-pointer"><Trash2 size={12} />Delete</button>
                      )
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};


interface OwnerReview { id: string; productId: string; product: string; name: string; rating: number; comment: string; verified: boolean; hidden: boolean; createdAt: string; updatedAt?: string }
type Filter = 'all' | 'low' | 'unverified' | 'hidden';
const FILTERS: { id: Filter; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'low', label: '1-2 stars' }, { id: 'unverified', label: 'Not verified' }, { id: 'hidden', label: 'Hidden' }];
export const filterOwnerReviews = (list: OwnerReview[], f: Filter): OwnerReview[] =>
  f === 'low' ? list.filter((r) => r.rating <= 2) : f === 'unverified' ? list.filter((r) => !r.verified) : f === 'hidden' ? list.filter((r) => r.hidden) : list;

/** Owner Hub header button: every review of every product in one list, with Hide / Show and Delete. */
export const OwnerReviewsButton: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<OwnerReview[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const load = useCallback(async () => {
    setLoading(true);
    try { const r = await call('/api/owner/feedback'); if (r.ok) { setList(r.data.reviews || []); setErr(null); } else setErr(r.data?.error || 'Could not load the reviews.'); }
    catch { setErr('No internet. Could not load the reviews.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { if (!open) return; void load(); const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [open, load]);
  const act = async (id: string, kind: 'hide' | 'show' | 'delete') => {
    setBusy(id); setErr(null);
    try {
      const r = kind === 'delete' ? await call(`/api/feedback/${encodeURIComponent(id)}`, 'DELETE') : await call(`/api/owner/feedback/${encodeURIComponent(id)}/hide`, 'POST', { hidden: kind === 'hide' });
      if (!r.ok) setErr(r.data?.error || 'Could not do that. Please try again.');
      setAsk(null); await load();
      void refreshFeedbackSummary(); // card averages follow
    } catch { setErr('No internet. Please try again.'); }
    setBusy(null);
  };
  const sheet = useSheetSwipeGesture({ onClose: () => setOpen(false), isOpen: open });
  const shown = filterOwnerReviews(list, filter);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Customer reviews" title="Customer reviews" data-testid="owner-reviews-btn"
        className="relative w-8 h-8 sm:w-9 sm:h-9 before:content-[''] before:absolute before:-inset-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 dark:hover:bg-amber-900/60 border border-amber-200 dark:border-amber-800/80 text-amber-600 dark:text-amber-400 flex items-center justify-center cursor-pointer shadow-2xs shrink-0 transition-colors"><Star size={16} className="fill-amber-500 dark:fill-amber-400" /></button>
      {open && createPortal(
        <div className={`fixed inset-0 z-[90] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-3 ${sheet.backdropFullScreenClass}`} onClick={() => setOpen(false)} data-testid="owner-reviews">
          <div ref={sheet.sheetRef} style={sheet.sheetStyle} role="dialog" aria-modal="true" aria-label="Customer reviews" onClick={(e) => e.stopPropagation()} className={`w-full sm:max-w-lg h-[92vh] sm:h-[85vh] flex flex-col bg-white dark:bg-slate-900 text-slate-900 dark:text-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden ${sheet.dialogFullScreenClass}`}>
            <SheetGrabHandle
              isFullScreen={sheet.isFullScreen}
              onToggleFullScreen={sheet.toggleFullScreen}
              gestureHint={sheet.gestureHint}
            />
            <div data-sheet-drag-zone="true" className="flex items-center gap-3 px-4 pt-1 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex-1 min-w-0"><h3 className="text-base font-black">Customer reviews</h3><p className="text-[11px] text-slate-500 dark:text-slate-400">{list.length} in total · newest first</p></div>
              <SheetFullScreenButton isFullScreen={sheet.isFullScreen} onToggle={sheet.toggleFullScreen} />
              <button type="button" onClick={() => setOpen(false)} aria-label="Close" data-testid="owner-reviews-close" className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center cursor-pointer"><X size={18} /></button>
            </div>
            <div className="px-3 pt-3"><div role="tablist" aria-label="Filter reviews" className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
              {FILTERS.map((o) => <button key={o.id} type="button" role="tab" aria-selected={filter === o.id} data-testid={`rf-${o.id}`} onClick={() => setFilter(o.id)} className={`py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${filter === o.id ? 'bg-white dark:bg-slate-900 shadow-xs' : 'text-slate-500 dark:text-slate-400'}`}>{o.label}</button>)}
            </div></div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-2.5">
              {err && <p role="alert" data-testid="owner-reviews-err" className="text-xs font-bold text-rose-600">{err}</p>}
              {loading && list.length === 0 && !err && <ListRowsSkeleton rows={5} label="Loading customer reviews" />}
              {!loading && !err && shown.length === 0 && <p className="text-xs text-slate-500 text-center py-8">{list.length === 0 ? 'No reviews yet.' : 'No reviews match this filter.'}</p>}
              {shown.map((r) => (
                <div key={r.id} data-testid="owner-review" className={`rounded-xl p-3 ${r.hidden ? 'bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900' : 'bg-slate-50 dark:bg-slate-800/60'}`}>
                  <p className="text-[11px] font-black text-[#1d6eed] dark:text-blue-400 truncate">{r.product}</p>
                  <div className="mt-0.5 flex items-center gap-2 flex-wrap">
                    <Stars value={r.rating} size={12} />
                    <span className="text-xs font-bold">{r.name}</span>
                    {r.verified ? <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-[#1d6eed] dark:text-blue-400"><BadgeCheck size={12} />Verified</span> : <span className="text-[11px] font-bold text-slate-400">Not verified</span>}
                    {r.hidden && <span className="text-[11px] font-black text-amber-700 dark:text-amber-300">HIDDEN</span>}
                    <span className="ml-auto text-[11px] text-slate-500">{ago(r.updatedAt || r.createdAt)}</span>
                  </div>
                  {r.comment && <p className="mt-1 text-xs leading-snug whitespace-pre-wrap break-words">{r.comment}</p>}
                  {ask === r.id ? (
                    <div className="mt-2 flex items-center gap-2 text-[11px]"><span className="font-bold text-rose-700 dark:text-rose-300">Delete for good?</span>
                      <button type="button" disabled={busy === r.id} onClick={() => act(r.id, 'delete')} data-testid="owner-review-delete-yes" className="px-2 py-1 rounded-lg bg-rose-600 text-white font-black cursor-pointer disabled:opacity-60">Yes, delete</button>
                      <button type="button" onClick={() => setAsk(null)} className="px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 font-bold cursor-pointer">Cancel</button></div>
                  ) : (
                    <div className="mt-2 flex items-center gap-3">
                      <button type="button" disabled={busy === r.id} onClick={() => act(r.id, r.hidden ? 'show' : 'hide')} data-testid="owner-review-hide" className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-60">{r.hidden ? <><Eye size={12} />Show</> : <><EyeOff size={12} />Hide</>}</button>
                      <button type="button" onClick={() => setAsk(r.id)} data-testid="owner-review-delete" className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600 dark:text-rose-400 cursor-pointer"><Trash2 size={12} />Delete</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>, document.body)}
    </>
  );
};
