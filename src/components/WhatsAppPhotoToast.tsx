import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Download, Image as ImageIcon, X } from 'lucide-react';
import {
  canShareProductImageFile,
  downloadSelectedProductImage,
  shareProductImageWithWhatsApp,
  type ProductWhatsAppOptions,
  type WhatsAppOpenResult
} from '../utils/whatsapp';

export type SendOrSavePhotoResult = 'shared' | 'saved' | 'cancelled' | 'failed';

/**
 * Shares the selected product image file through Web Share API Level 2 (native mobile share sheet)
 * or saves the image file locally when file-sharing is unavailable — zero manual screenshots needed.
 */
export const sendOrSaveProductPhoto = async (
  waOpts: ProductWhatsAppOptions
): Promise<SendOrSavePhotoResult> => {
  if (canShareProductImageFile()) {
    const res = await shareProductImageWithWhatsApp(waOpts);
    if (res === 'shared') return 'shared';
    if (res === 'cancelled') return 'cancelled';
  }
  const saved = await downloadSelectedProductImage(waOpts);
  return saved ? 'saved' : 'failed';
};

export interface WhatsAppPhotoToastState {
  result: WhatsAppOpenResult;
  waOpts: ProductWhatsAppOptions;
  id: number;
}

interface WhatsAppPhotoToastProps {
  toast: WhatsAppPhotoToastState | null;
  onDismiss: () => void;
  bottomClassName?: string;
  zIndexClassName?: string;
}

export const WhatsAppPhotoToast: React.FC<WhatsAppPhotoToastProps> = ({
  toast,
  onDismiss,
  bottomClassName = 'bottom-[76px] sm:bottom-6',
  zIndexClassName = 'z-[95]'
}) => {
  const [busy, setBusy] = useState(false);
  const [statusOverride, setStatusOverride] = useState<string | null>(null);

  useEffect(() => {
    setBusy(false);
    setStatusOverride(null);
    if (!toast) return;
    const ms = toast.result === 'opened_with_copied_image' ? 4500 : 7000;
    const timer = window.setTimeout(onDismiss, ms);
    return () => window.clearTimeout(timer);
  }, [toast?.id, onDismiss]);

  if (!toast || typeof document === 'undefined') return null;

  const canShareFile = canShareProductImageFile();
  const isCopied = toast.result === 'opened_with_copied_image';
  const titleText = statusOverride
    ? statusOverride
    : isCopied
      ? 'Photo copied'
      : 'WhatsApp opened';
  const subText = statusOverride
    ? ''
    : isCopied
      ? 'Paste directly in your WhatsApp chat'
      : 'Attach the product photo in 1 tap';

  const handleAction = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const outcome = await sendOrSaveProductPhoto(toast.waOpts);
      if (outcome === 'shared') {
        setStatusOverride('Photo sent via share sheet');
        window.setTimeout(onDismiss, 1800);
      } else if (outcome === 'saved') {
        setStatusOverride('Photo saved — attach it in WhatsApp');
        window.setTimeout(onDismiss, 2400);
      } else if (outcome === 'failed') {
        setStatusOverride('Could not load photo. Try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      role="status"
      aria-live="polite"
      data-testid="wa-photo-toast"
      className={`fixed inset-x-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-md ${bottomClassName} ${zIndexClassName} flex items-center gap-3 px-3.5 py-2.5 rounded-2xl bg-white/95 dark:bg-slate-900/95 text-slate-900 dark:text-slate-100 border border-slate-200/90 dark:border-slate-700/80 shadow-[0_14px_34px_-10px_rgba(15,23,42,0.24)] dark:shadow-[0_18px_40px_-10px_rgba(0,0,0,0.65)] backdrop-blur-md animate-in fade-in slide-in-from-bottom-2 duration-150`}
    >
      <div
        aria-hidden="true"
        className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0"
      >
        {statusOverride || isCopied ? (
          <Check size={17} strokeWidth={2.3} />
        ) : canShareFile ? (
          <ImageIcon size={17} strokeWidth={2.2} />
        ) : (
          <Download size={17} strokeWidth={2.2} />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-slate-900 dark:text-white leading-tight truncate">
          {titleText}
        </p>
        {subText && (
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-tight mt-0.5 truncate">
            {subText}
          </p>
        )}
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {!statusOverride && (
          <button
            type="button"
            onClick={() => void handleAction()}
            disabled={busy}
            data-testid="wa-toast-send-photo-btn"
            className="min-h-9 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#128C43] hover:bg-[#0F7537] active:scale-[0.98] text-white text-xs font-semibold whitespace-nowrap transition-all cursor-pointer disabled:opacity-60"
          >
            {canShareFile ? <ImageIcon size={14} strokeWidth={2.2} /> : <Download size={14} strokeWidth={2.2} />}
            <span>{busy ? 'Loading…' : canShareFile ? 'Send Photo' : 'Save Photo'}</span>
          </button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="min-w-8 min-h-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <X size={15} />
        </button>
      </div>
    </div>,
    document.body
  );
};
