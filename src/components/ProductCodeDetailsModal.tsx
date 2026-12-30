import React, { useEffect, useMemo } from 'react';
import { X } from 'lucide-react';
import type { ProductItem } from '../types/store';
import { copyText } from '../utils/clipboard';
import { CopyTickButton } from './CraftMotionPrimitives';
import { consumeModalOriginStyle } from '../utils/craftMotion';

/**
 * OWNER HUB ONLY (opened from the product card's 3-dot menu -> Details).
 * Shows the product's code and name, each with a Copy-to-Clipboard Tick Morph button.
 * Never render this for managers or customers.
 */
export const ProductCodeDetailsModal: React.FC<{ product: ProductItem; onClose: () => void }> = ({ product, onClose }) => {
  const originStyle = useMemo(() => consumeModalOriginStyle(), [product.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const row = (what: 'code' | 'name', label: string, value: string, mono: boolean) => (
    <div className="space-y-1">
      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</div>
      <div className="flex items-center gap-2">
        <div className={`flex-1 min-w-0 px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white select-all break-words ${mono ? 'font-mono text-xl font-black tracking-wider' : 'text-sm font-semibold'}`}>
          {value || '-'}
        </div>
        <CopyTickButton
          value={value}
          onCopy={copyText}
          label="Copy"
          copiedLabel="Copied"
          ariaLabel={`Copy ${label}`}
          data-testid={`product-copy-${what}-btn`}
          iconSize={15}
          className="min-h-11 px-3 text-xs font-black bg-[#1d6eed] hover:bg-[#1558c7] text-white"
        />
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4 animate-in fade-in duration-150" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Product details"
        style={originStyle}
        onClick={(e) => e.stopPropagation()}
        className="np-modal-origin-in w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-black text-slate-900 dark:text-white">Product details</h3>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        {(() => {
          const imgs = Array.isArray(product.images) && product.images.length > 0
            ? product.images.filter(Boolean)
            : (product.imageUrl ? [product.imageUrl] : []);
          if (imgs.length <= 1) return null;
          return (
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Linked photos ({imgs.length})
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {imgs.map((u, idx) => (
                  <div
                    key={`${u}-${idx}`}
                    style={{ '--thumb-idx': idx } as React.CSSProperties}
                    className="np-thumb-settle w-11 h-11 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 overflow-hidden shrink-0 p-0.5 flex items-center justify-center"
                  >
                    <img loading="lazy" decoding="async" src={u} alt={`${product.name} ${idx + 1}`} className="w-full h-full object-contain" />
                  </div>
                ))}
              </div>
            </div>
          );
        })()}
        {row('code', 'Product code', product.code || '', true)}
        {row('name', 'Item name', product.name || '', false)}
        <p className="text-[11px] text-slate-500 dark:text-slate-400">Customers and managers can find this item by typing its code in search. They never see the code on screen.</p>
      </div>
    </div>
  );
};
