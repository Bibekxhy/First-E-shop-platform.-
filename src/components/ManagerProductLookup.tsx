import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Package, PackageX, Search, X } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { getCategoryById, getItemSubcategory, itemCategoryId } from '../data/categories';
import { computePrice } from '../utils/pricing';
import { findProductByCode, normalizeCodeQuery, PRODUCT_CODE_RE } from '../utils/productCode';

/**
 * MANAGER HUB (header, next to "Manager Portal"): red "Search product" button.
 * Tap it -> a 4:5 card opens over the screen. Type a product code, tap the search icon (or Enter) ->
 * exactly that product appears, READ-ONLY (picture, name, price, discount when on, stock status, sizes).
 * The cross closes the card AND clears the code, so the next time it opens it is empty for a new code.
 * Nothing in the result can be clicked, edited, added to a cart or deleted.
 */
export const ManagerProductLookup: React.FC = () => {
  const { groups, settings } = useStore();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [searched, setSearched] = useState<string | null>(null); // the code that was searched (result shows only after the icon is tapped)
  const [imgFailed, setImgFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const close = () => {
    setOpen(false);
    setCode('');
    setSearched(null);
    setImgFailed(false);
  };
  const clearInput = () => {
    setCode('');
    setSearched(null);
    setImgFailed(false);
    inputRef.current?.focus();
  };
  const run = () => {
    const q = normalizeCodeQuery(code);
    if (q) {
      setImgFailed(false);
      setSearched(q);
    }
  };

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const product = searched ? findProductByCode(groups, searched) : undefined;
  const catId = product ? String(itemCategoryId(product as any)) : '';
  const price = product ? computePrice(product.price, catId, settings as any) : null;
  const sub = product ? getItemSubcategory({ ...(product as any), category: catId }) : '';
  const stockQty = typeof product?.stockQty === 'number' && Number.isFinite(product.stockQty) ? product.stockQty : null;
  const isOos = Boolean(product?.isOutOfStock) || (stockQty !== null && stockQty <= 0);
  const isLowStock = !isOos && stockQty !== null && stockQty <= 5;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="px-2.5 h-8 rounded-lg bg-rose-600 hover:bg-rose-700 active:scale-95 text-white text-[11px] sm:text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-2xs shrink-0 transition-all whitespace-nowrap"
        aria-label="Search product"
      >
        <Search size={14} strokeWidth={2.6} />
        <span>Search product</span>
      </button>

      {open && createPortal(
        <div
          onClick={close}
          className="fixed inset-0 z-[80] bg-black/65 flex items-center justify-center p-4 animate-in fade-in duration-150"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Search product"
            onClick={(e) => e.stopPropagation()}
            className="relative flex flex-col bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-4 gap-3 overflow-hidden"
            style={{ aspectRatio: '4 / 5', width: 'min(92vw, calc(84vh * 0.8), 440px)' }}
          >
            <div className="flex items-center justify-between shrink-0">
              <h3 className="text-base font-black text-slate-900 dark:text-white">Search product</h3>
              <button
                type="button"
                onClick={close}
                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                aria-label="Close and clear code"
                title="Close"
              >
                <X size={18} />
              </button>
            </div>

            <form
              className="relative shrink-0"
              onSubmit={(e) => { e.preventDefault(); run(); }}
            >
              <input
                ref={inputRef}
                type="text"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                value={code}
                onChange={(e) => { setCode(e.target.value.toUpperCase()); setSearched(null); setImgFailed(false); }}
                aria-label="Product code"
                placeholder="Product code (e.g. 104A)"
                className="w-full pl-3 pr-20 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-base font-mono tracking-widest text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500"
              />
              {code && (
                <button
                  type="button"
                  onClick={clearInput}
                  aria-label="Clear code"
                  title="Clear code"
                  className="absolute right-12 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X size={15} />
                </button>
              )}
              <button
                type="submit"
                disabled={!code.trim()}
                className="absolute right-1.5 top-1.5 bottom-1.5 w-10 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white flex items-center justify-center cursor-pointer active:scale-95 transition-all"
                aria-label="Search"
                title="Search"
              >
                <Search size={18} strokeWidth={2.8} />
              </button>
            </form>

            <div className="flex-1 min-h-0 overflow-y-auto">
              {!searched && (
                <p className="text-xs text-slate-500 dark:text-slate-400 text-center pt-8 px-4 leading-relaxed">
                  Enter a product code above and press Enter or tap the search icon to check price, stock status, and sizes.
                </p>
              )}
              {searched && !product && (
                <p role="status" className="text-sm font-semibold text-rose-600 dark:text-rose-400 text-center pt-6">
                  {PRODUCT_CODE_RE.test(searched) ? 'No product has this code.' : 'Type the full code, for example 104A.'}
                </p>
              )}
              {product && price && (() => {
                const allImgs = Array.isArray(product.images) && product.images.length > 0
                  ? product.images.filter(Boolean)
                  : (product.imageUrl ? [product.imageUrl] : []);
                const primaryImg = allImgs[0] || product.imageUrl || '';
                return (
                <div
                  role="group"
                  aria-label="Product (view only)"
                  aria-readonly="true"
                  className="pointer-events-none select-none space-y-2"
                >
                  <div className="w-full h-32 sm:h-40 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center overflow-hidden">
                    {primaryImg && !imgFailed ? (
                      <img
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        src={primaryImg}
                        alt={product.name}
                        draggable={false}
                        onError={() => setImgFailed(true)}
                        className="max-h-full max-w-full object-contain"
                      />
                    ) : (
                      <Package size={28} className="text-slate-400 dark:text-slate-500" aria-hidden="true" />
                    )}
                  </div>
                  {allImgs.length > 1 && (
                    <div className="grid grid-cols-5 gap-1.5">
                      {allImgs.map((u, idx) => (
                        <div key={`${u}-${idx}`} className="aspect-square rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center p-0.5">
                          <img loading="lazy" decoding="async" referrerPolicy="no-referrer" src={u} alt={`${product.name} ${idx + 1}`} draggable={false} className="w-full h-full object-contain" />
                        </div>
                      ))}
                    </div>
                  )}
                  <h3 className="text-base font-black text-slate-900 dark:text-white leading-snug break-words">{product.name}</h3>
                  <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>{getCategoryById(catId)?.name || catId}{sub ? ` › ${sub}` : ''}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      data-testid="mgr-lookup-stock"
                      className={`inline-flex items-center gap-1 font-bold tabular-nums ${
                        isOos
                          ? 'text-rose-600 dark:text-rose-400'
                          : isLowStock
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {isOos ? (
                        <PackageX size={12} className="shrink-0" />
                      ) : isLowStock ? (
                        <AlertTriangle size={12} className="shrink-0" />
                      ) : (
                        <CheckCircle2 size={12} className="shrink-0" />
                      )}
                      <span>
                        {isOos
                          ? 'Out of stock'
                          : isLowStock
                          ? `Low stock (${stockQty} left)`
                          : stockQty !== null
                          ? `In stock (${stockQty})`
                          : 'In stock'}
                      </span>
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <span className="text-xl font-black text-slate-900 dark:text-white font-mono tabular-nums">Rs. {price.price.toLocaleString()}</span>
                    {price.onSale && (
                      <>
                        <span className="text-sm text-slate-400 line-through font-mono tabular-nums">Rs. {price.original.toLocaleString()}</span>
                        <span className="text-xs font-bold text-rose-600 dark:text-rose-400 tabular-nums">{price.percentOff}% OFF</span>
                      </>
                    )}
                  </div>
                  {price.onSale && (
                    <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400">{price.fromCategorySale ? 'Category sale is on' : 'Store discount is on'}</p>
                  )}
                  {Array.isArray(product.availableSizes) && product.availableSizes.length > 0 && (
                    <p className="text-xs text-slate-600 dark:text-slate-300" aria-label="Sizes">
                      <span className="font-semibold text-slate-500 dark:text-slate-400">Sizes: </span>
                      <span className="font-mono font-semibold">{product.availableSizes.join(' · ')}</span>
                    </p>
                  )}
                  {product.description && <p className="text-[11px] text-slate-500 dark:text-slate-400">{product.description}</p>}
                </div>
                );
              })()}
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

