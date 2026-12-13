import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw, X, Clock, AlertTriangle, CheckCircle2 } from 'lucide-react';

interface SalesResetModalProps {
  isOpen: boolean;
  currentTotal: string;
  currentRangeLabel: string;
  onClose: () => void;
  onConfirmReset: () => Promise<{ ok: boolean; error?: string }>;
}

const RESET_WAIT_SECONDS = 10;

export const SalesResetModal: React.FC<SalesResetModalProps> = ({
  isOpen,
  currentTotal,
  currentRangeLabel,
  onClose,
  onConfirmReset
}) => {
  const [secondsLeft, setSecondsLeft] = useState(RESET_WAIT_SECONDS);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setSecondsLeft(RESET_WAIT_SECONDS);
      setSubmitting(false);
      setError('');
      return;
    }
    setSecondsLeft(RESET_WAIT_SECONDS);
    setError('');
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const ready = secondsLeft === 0;
  const progressPct = Math.min(100, Math.max(0, ((RESET_WAIT_SECONDS - secondsLeft) / RESET_WAIT_SECONDS) * 100));

  const handleConfirm = async () => {
    if (!ready || submitting) return;
    setSubmitting(true);
    setError('');
    const res = await onConfirmReset();
    if (!res.ok) {
      setError(res.error || 'Could not reset total sales right now. Please try again.');
      setSubmitting(false);
      return;
    }
    setSubmitting(false);
    onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[95] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
      onClick={() => { if (!submitting) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="sales-reset-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900/70 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
              <RotateCcw className="w-4 h-4 stroke-[2.2]" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3 id="sales-reset-title" className="text-base font-bold text-slate-900 dark:text-white leading-snug">
                Reset total sales
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Affects Total sales and Sales insights
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close"
            className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50 shrink-0 transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          This resets Total sales (Today, This month, and All time) to <span className="font-mono font-semibold text-slate-900 dark:text-white">Rs. 0</span> and clears Sales insights (best sellers, category totals, and out-of-stock history). Existing customer orders remain untouched.
        </p>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
          <span className="text-slate-500 dark:text-slate-400 truncate">
            Current ({currentRangeLabel})
          </span>
          <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white shrink-0">
            Rs. {currentTotal} → Rs. 0
          </span>
        </div>

        <div className="space-y-2" aria-live="polite">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className={`inline-flex items-center gap-1.5 font-medium ${ready ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
              {ready ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {ready ? 'Ready to confirm reset' : `Please wait ${secondsLeft}s before confirming`}
              </span>
            </span>
            <span className="font-mono tabular-nums text-xs font-semibold text-slate-700 dark:text-slate-300">
              {secondsLeft}s
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-500 ${ready ? 'bg-rose-600' : 'bg-amber-500'}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 flex items-start gap-2 text-xs text-rose-700 dark:text-rose-300">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!ready || submitting}
            data-testid="confirm-reset-sales-btn"
            className={`min-h-[40px] px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
              ready && !submitting
                ? 'bg-rose-600 hover:bg-rose-700 text-white cursor-pointer active:scale-[0.98]'
                : 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-not-allowed'
            }`}
          >
            {submitting
              ? 'Resetting...'
              : ready
                ? 'Confirm Reset'
                : `Confirm Reset (${secondsLeft}s)`}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
