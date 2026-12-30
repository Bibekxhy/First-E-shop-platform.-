import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, ShoppingCart, MessageCircle, Share2 } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { itemCategoryId, defaultSizesFor } from '../data/categories';
import { productWhatsAppLink, openProductWhatsApp, prewarmProductImage, type ProductWhatsAppOptions } from '../utils/whatsapp';
import { isCombo } from '../utils/combo';
import { ComboDetailModal } from './ComboDetailModal';
import { WhatsAppPhotoToast, sendOrSaveProductPhoto, type WhatsAppPhotoToastState } from './WhatsAppPhotoToast';
import { pushCraftToast } from '../utils/craftMotion';
import type { ProductItem } from '../types/store';

/** 4:5 product card shown from the favourites list: same order options as the shop, no 3-dot menu. */
export const FavouriteProductOverlay: React.FC<{ item: ProductItem; onClose: () => void; onOrder: () => void }> = ({ item, onClose, onOrder }) => {
  const { settings, currentCustomer, getPriceInfo, getEffectivePrice, setOrderTargetItem } = useStore();
  const sizes = item.availableSizes && item.availableSizes.length > 0 ? item.availableSizes : defaultSizesFor(itemCategoryId(item));
  const [size, setSize] = useState<string>(sizes[0] || 'Free Size');
  const [waPhotoToast, setWaPhotoToast] = useState<WhatsAppPhotoToastState | null>(null);
  const [sendingPhoto, setSendingPhoto] = useState(false);
  const dismissWaToast = useCallback(() => setWaPhotoToast(null), []);
  const image = (item.imageUrl && item.imageUrl.trim()) || (Array.isArray(item.images) && item.images[0]) || '';

  useEffect(() => {
    if (image || item) prewarmProductImage(image, item);
  }, [image, item]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  if (isCombo(item)) {
    return <ComboDetailModal product={item} onClose={onClose} />;
  }
  const info = getPriceInfo(item); // live: follows any price change or sale

  const waOpts: ProductWhatsAppOptions = {
    settings,
    product: item,
    price: getEffectivePrice(item.price, item),
    size,
    customerName: currentCustomer?.name,
    selectedImageUrl: image
  };

  const order = () => {
    onOrder(); // closes this card and the menu first so the order window is on top
    setOrderTargetItem({ ...item, imageUrl: image, selectedImageUrl: image, selectedSize: size });
  };

  const handleSendPhoto = async () => {
    if (sendingPhoto) return;
    setSendingPhoto(true);
    try {
      const outcome = await sendOrSaveProductPhoto(waOpts);
      if (outcome === 'shared') {
        pushCraftToast({ title: 'Photo sent', message: 'Selected image attached via share sheet.', tone: 'success', durationMs: 2800 });
      } else if (outcome === 'saved') {
        pushCraftToast({ title: 'Photo saved', message: 'Attach the saved image in WhatsApp — no screenshot needed.', tone: 'success', durationMs: 3600 });
      } else if (outcome === 'failed') {
        pushCraftToast({ title: 'Could not save photo', message: 'Please try again.', tone: 'error', durationMs: 3000 });
      }
    } finally {
      setSendingPhoto(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[80] bg-black/65 flex items-center justify-center p-4 animate-in fade-in duration-150" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Favourite product"
        onClick={(e) => e.stopPropagation()}
        className="relative flex flex-col bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-3 gap-2 overflow-hidden"
        style={{ aspectRatio: '4 / 5', width: 'min(92vw, calc(84vh * 0.8), 440px)' }}
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute top-2 right-2 z-10 p-1.5 rounded-lg bg-white/90 hover:bg-white dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 shadow cursor-pointer"
          aria-label="Close"
        >
          <X size={18} />
        </button>

        <div className="flex-1 min-h-0 rounded-xl bg-slate-100 dark:bg-slate-800 overflow-hidden flex items-center justify-center">
          {image ? <img loading="lazy" decoding="async" src={image} alt={item.name} className="w-full h-full object-contain" draggable={false} /> : null}
        </div>

        <div className="shrink-0 space-y-1.5">
          <h3 className="font-extrabold text-sm text-slate-900 dark:text-white truncate">{item.name}</h3>
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`font-mono font-black text-base ${info.onSale ? 'text-red-600 dark:text-red-400' : 'text-[#1d6eed] dark:text-blue-400'}`}>RS: {info.price}/-</span>
            {info.onSale && (
              <>
                <span className="font-mono text-xs line-through text-slate-400">RS: {item.price}/-</span>
                <span className="bg-red-600 text-white font-black text-[11px] px-1.5 rounded font-mono">{info.percentOff}% OFF</span>
              </>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {sizes.map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => setSize(sz)}
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold cursor-pointer ${size === sz ? 'bg-[#1d6eed] text-white' : 'bg-[#eef2f6] dark:bg-slate-800 text-slate-700 dark:text-slate-300'}`}
              >
                {sz}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 pt-0.5">
            <button type="button" onClick={order} className="flex-1 py-2 bg-[#1d6eed] hover:bg-[#1558c7] active:scale-95 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 cursor-pointer">
              <ShoppingCart size={14} /> Order
            </button>
            <a
              href={productWhatsAppLink(waOpts)}
              target="_blank"
              rel="noopener noreferrer"
              onClick={async (e) => {
                e.preventDefault();
                const res = await openProductWhatsApp(waOpts);
                setWaPhotoToast({ result: res, waOpts, id: Date.now() });
              }}
              className="flex-1 py-2 bg-[#25D366] hover:bg-[#1ebe5a] active:scale-95 text-white text-xs font-bold rounded-xl flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <MessageCircle size={14} /> WhatsApp
            </a>
            <button
              type="button"
              onClick={() => void handleSendPhoto()}
              disabled={sendingPhoto}
              data-testid="fav-send-photo-btn"
              title="Send or save the selected product photo (no screenshot needed)"
              aria-label="Send selected product photo"
              className="shrink-0 p-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 active:scale-95 transition-all cursor-pointer disabled:opacity-60"
            >
              <Share2 size={14} />
            </button>
          </div>
        </div>
      </div>
      <WhatsAppPhotoToast toast={waPhotoToast} onDismiss={dismissWaToast} bottomClassName="bottom-6" zIndexClassName="z-[95]" />
    </div>,
    document.body
  );
};
