import React, { useEffect, useState } from 'react';
import { Download, Image as ImageIcon, X } from 'lucide-react';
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
  bottomClassName = 'bottom-6',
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

  if (!toast) return null;

  const canShareFile = canShareProductImageFile();
  const baseMessage =
    toast.result === 'opened_with_copied_image'
      ? 'Photo copied — paste right in WhatsApp chat!'
      : 'WhatsApp opened — attach the exact photo in 1 tap:';

  const handleAction = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const outcome = await sendOrSaveProductPhoto(toast.waOpts);
      if (outcome === 'shared') {
        setStatusOverride('Photo sent via share sheet!');
        window.setTimeout(onDismiss, 1800);
      } else if (outcome === 'saved') {
        setStatusOverride('Photo saved — attach it in WhatsApp!');
        window.setTimeout(onDismiss, 2400);
      } else if (outcome === 'failed') {
        setStatusOverride('Could not load photo. Try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="wa-photo-toast"
      className={`fixed left-1/2 -translate-x-1/2 ${bottomClassName} ${zIndexClassName} max-w-[calc(100vw-1.5rem)] w-max flex items-center gap-2.5 pl-3.5 pr-2 py-2 rounded-2xl bg-slate-900/95 dark:bg-slate-950/95 text-white text-xs font-semibold shadow-2xl border border-white/10 backdrop-blur-md`}
    >
      <span className="leading-snug max-w-[230px] sm:max-w-[320px]">
        {statusOverride || baseMessage}
      </span>
      {!statusOverride && (
        <button
          type="button"
          onClick={() => void handleAction()}
          disabled={busy}
          data-testid="wa-toast-send-photo-btn"
          className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#25D366] hover:bg-[#1ebe5a] active:scale-95 text-white text-[11px] font-extrabold transition-all cursor-pointer disabled:opacity-60"
        >
          {canShareFile ? <ImageIcon size={13} /> : <Download size={13} />}
          <span>{busy ? 'Loading…' : canShareFile ? 'Send Photo' : 'Save Photo'}</span>
        </button>
      )}
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="shrink-0 p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
      >
        <X size={14} />
      </button>
    </div>
  );
};
