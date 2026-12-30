import React, { useEffect, useMemo, useState } from 'react';
import { useStore } from '../context/StoreContext';
import { AlertTriangle, Check, X, CheckCircle2, Tag, Trash2 } from 'lucide-react';
import { HoldConfirmButton, MorphActionButton } from './CraftMotionPrimitives';
import {
  consumeModalOriginStyle,
  dispatchCardCollapse,
  pushCraftToast
} from '../utils/craftMotion';

export const DeleteConfirmModal: React.FC = () => {
  const { pendingDeleteProduct, setPendingDeleteProduct, confirmDeleteProduct } = useStore();
  const [isConfirmed, setIsConfirmed] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorShakeTick, setErrorShakeTick] = useState<number>(0);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const originStyle = useMemo(
    () => (pendingDeleteProduct ? consumeModalOriginStyle() : undefined),
    [pendingDeleteProduct?.id]
  );

  useEffect(() => {
    setIsConfirmed(false);
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsDeleting(false);
  }, [pendingDeleteProduct?.id]);

  useEffect(() => {
    if (!pendingDeleteProduct) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isDeleting) {
        setIsConfirmed(false);
        setErrorMessage(null);
        setSuccessMessage(null);
        setPendingDeleteProduct(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingDeleteProduct, isDeleting, setPendingDeleteProduct]);

  if (!pendingDeleteProduct) return null;

  const handleCancel = () => {
    setIsConfirmed(false);
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsDeleting(false);
    setPendingDeleteProduct(null);
  };

  const handleConfirmStep = () => {
    setErrorMessage(null);
    setIsConfirmed(true);
  };

  const executeDelete = async () => {
    if (isDeleting || !pendingDeleteProduct) return;

    const targetId = pendingDeleteProduct.id;
    const targetName = pendingDeleteProduct.name;

    setIsDeleting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      try {
        const tok = sessionStorage.getItem('np_session_token');
        if (tok) headers['Authorization'] = `Bearer ${tok}`;
      } catch { /* ignore */ }
      const response = await fetch('/api/products/verify-delete', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          productId: targetId
        })
      });

      const data = await response.json().catch(() => null);

      if (!response.ok || !data?.success) {
        throw new Error(data?.error || 'Server validation failed for product deletion.');
      }

      // Trigger card collapse transition in Owner Hub grid right before removing from store
      dispatchCardCollapse(targetId);
      await new Promise((r) => window.setTimeout(r, 180));

      const res = confirmDeleteProduct();
      if (!res.success) {
        throw new Error(res.error || 'Failed to remove product from inventory database.');
      }

      setSuccessMessage('Product deleted and saved across hubs.');
      pushCraftToast({
        title: 'Product removed',
        message: targetName,
        tone: 'success'
      });
      setTimeout(() => {
        handleCancel();
      }, 520);
    } catch (err: any) {
      console.error('Product deletion error:', err);
      setErrorMessage(err?.message || 'An unexpected error occurred during product deletion.');
      setErrorShakeTick((n) => n + 1);
      setIsDeleting(false);
    }
  };

  const handleSaveDelete = async () => {
    if (!isConfirmed) return;
    await executeDelete();
  };

  return (
    <div
      onClick={() => {
        if (!isDeleting) handleCancel();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-xs animate-in fade-in duration-150 cursor-pointer overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={originStyle}
        className="np-modal-origin-in w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-red-200 dark:border-red-900/60 overflow-hidden cursor-default"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-product-title"
      >
        {/* Header Banner */}
        <div className="bg-red-600 text-white p-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white/20 flex items-center justify-center text-white shrink-0">
              <AlertTriangle className="w-5 h-5 stroke-[2.2]" />
            </div>
            <div>
              <h3 id="delete-product-title" className="font-bold text-sm sm:text-base text-white">
                Delete Product
              </h3>
              <p className="text-[11px] text-red-100">
                {isConfirmed
                  ? 'Step 2 of 2: Click Save to apply deletion (× cancels)'
                  : 'Step 1 of 2: Confirm removal from inventory'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCancel}
            disabled={isDeleting}
            className="p-1 rounded-lg text-red-200 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-4 sm:p-5 space-y-3.5">
          {/* Warning / Confirmed Status Message */}
          {!isConfirmed ? (
            <div className="p-3 bg-red-50 dark:bg-red-950/40 rounded-xl border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                Are you sure you want to delete this product? Click <span className="font-bold">Confirm</span> first, then click <span className="font-bold">Save</span> to apply deletion.
              </p>
            </div>
          ) : (
            <div className="p-3 bg-amber-50 dark:bg-amber-950/40 rounded-xl border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5 animate-in fade-in">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <p className="leading-relaxed font-semibold">
                Deletion confirmed. Click <span className="font-black text-emerald-700 dark:text-emerald-300">Save</span> to remove this product, or click <span className="font-bold">×</span> / <span className="font-bold">Cancel</span> so it will not be applied.
              </p>
            </div>
          )}

          {/* Product Details & Thumbnail Card */}
          <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center gap-3">
            <div className="w-16 h-16 rounded-lg overflow-hidden bg-slate-200 dark:bg-slate-700 shrink-0 border border-slate-300 dark:border-slate-700">
              <img loading="lazy" decoding="async"
                src={pendingDeleteProduct.imageUrl}
                alt={pendingDeleteProduct.name}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
                onError={(e) => {
                  (e.target as HTMLImageElement).src =
                    'https://images.unsplash.com/photo-1523381210434-271e8be1f52b?auto=format&fit=crop&w=400&q=80';
                }}
              />
            </div>
            <div className="min-w-0 flex-1">
              <h4 className="font-bold text-sm text-slate-900 dark:text-white truncate">
                {pendingDeleteProduct.name}
              </h4>
              <div className="flex items-center gap-2 mt-1">
                <span className="text-xs font-mono font-bold text-slate-700 dark:text-slate-300">
                  Rs. {pendingDeleteProduct.price?.toLocaleString()}
                </span>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1">
                  <Tag size={10} />
                  {pendingDeleteProduct.category}
                </span>
              </div>
              <p className="text-[11px] font-mono text-slate-400 truncate mt-1">
                ID: {pendingDeleteProduct.id}
              </p>
            </div>
          </div>

          {/* Error Message if Deletion Failed */}
          {errorMessage && (
            <div
              key={`del-err-${errorShakeTick}`}
              className="np-owner-error-shake p-3 bg-red-100 dark:bg-red-950 border border-red-300 dark:border-red-800 rounded-xl text-xs text-red-700 dark:text-red-300 font-semibold"
            >
              {errorMessage}
            </div>
          )}

          {/* Success Message */}
          {successMessage && (
            <div className="p-3 bg-emerald-100 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 rounded-xl text-xs text-emerald-800 dark:text-emerald-200 font-bold flex items-center gap-2 animate-in fade-in">
              <CheckCircle2 size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{successMessage}</span>
            </div>
          )}

          {/* Action Buttons: Cancel · Hold to Delete (fast path) · Confirm -> Save */}
          <div className="pt-2 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleCancel}
              disabled={isDeleting}
              className="px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-xl cursor-pointer transition-colors"
            >
              Cancel
            </button>

            {!isConfirmed ? (
              <>
                <HoldConfirmButton
                  label="Hold to Delete"
                  holdingLabel="Keep holding…"
                  confirmingLabel="Deleting…"
                  icon={<Trash2 size={13} />}
                  onConfirm={executeDelete}
                  disabled={isDeleting}
                  data-testid="delete-hold-confirm-btn"
                  className="px-3.5 py-2 text-xs shadow-sm"
                />
                <button
                  type="button"
                  onClick={handleConfirmStep}
                  data-testid="delete-confirm-step-btn"
                  className="px-3.5 py-2 text-xs font-bold text-red-700 dark:text-red-300 bg-red-50 hover:bg-red-100 dark:bg-red-950/60 dark:hover:bg-red-900/60 border border-red-200 dark:border-red-800 active:scale-95 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <Check size={14} />
                  <span>Confirm</span>
                </button>
              </>
            ) : (
              <MorphActionButton
                phase={successMessage ? 'success' : isDeleting ? 'loading' : 'idle'}
                idleLabel="Save"
                loadingLabel="Saving…"
                successLabel="Deleted"
                idleIcon={<Check size={14} />}
                onClick={handleSaveDelete}
                disabled={isDeleting}
                data-testid="delete-save-step-btn"
                className="px-4 py-2 text-xs text-white bg-emerald-600 hover:bg-emerald-700 shadow-sm ring-2 ring-emerald-500/30"
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
