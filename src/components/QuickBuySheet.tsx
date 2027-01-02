import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Minus, Plus, Ruler, ShoppingBag, ShoppingCart, X } from 'lucide-react';
import type { ProductItem } from '../types/store';
import { useStore } from '../context/StoreContext';
import { defaultSizesFor, getCategoryById, itemCategoryId } from '../data/categories';
import { resolveProductSizeChart } from '../utils/sizeChart';
import { effectiveStockLimit } from '../utils/pricing';
import {
  addToBag,
  makeBagEntryKey,
  MAX_BAG_ITEM_QTY,
  useShoppingBag
} from '../utils/shoppingBag';
import { dispatchFlyToBag } from '../utils/flyToBag';
import { isAnimationClassDisabled } from '../utils/animations';
import { prefersReducedMotionNow } from '../utils/craftMotion';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { LazyProductImage } from './LazyProductImage';

interface QuickBuySheetProps {
  item: ProductItem | null;
  activeImageUrl?: string;
  initialSize?: string;
  onClose: () => void;
  onSizeChange?: (itemId: string, size: string) => void;
  onOrderNow: (item: ProductItem, size: string, imageUrl: string) => void;
  onOpenSizeChart?: (item: ProductItem) => void;
}

export const QuickBuySheet: React.FC<QuickBuySheetProps> = ({
  item,
  activeImageUrl,
  initialSize,
  onClose,
  onSizeChange,
  onOrderNow,
  onOpenSizeChart
}) => {
  const { settings, getPriceInfo } = useStore();
  const bagEntries = useShoppingBag();

  const dialogRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  const isOpen = Boolean(item);

  const sizes = useMemo(() => {
    if (!item) return [];
    const raw =
      Array.isArray(item.availableSizes) && item.availableSizes.length > 0
        ? item.availableSizes
        : defaultSizesFor(itemCategoryId(item));
    return raw.map((s) => String(s || '').trim()).filter(Boolean);
  }, [item]);

  const [selectedSize, setSelectedSize] = useState<string>('');
  const [quantity, setQuantity] = useState<number>(1);
  const [addedFeedback, setAddedFeedback] = useState<boolean>(false);

  // Reset state whenever a new item opens the sheet
  useEffect(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (!item) {
      setAddedFeedback(false);
      return;
    }
    const nextSize =
      initialSize && sizes.includes(initialSize)
        ? initialSize
        : sizes[0] || 'Free Size';
    setSelectedSize(nextSize);
    setQuantity(1);
    setAddedFeedback(false);
  }, [item?.id, initialSize, sizes]);

  // Signal to background ambient canvases & body scroll lock while open
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    document.body.dataset.npQuickBuyOpen = 'true';
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      delete document.body.dataset.npQuickBuyOpen;
      document.body.style.overflow = prevOverflow;
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [isOpen]);

  useDialogA11y({
    isOpen,
    containerRef: dialogRef,
    onClose
  });

  if (!item || typeof document === 'undefined') return null;

  const resolvedImage =
    (activeImageUrl && activeImageUrl.trim()) ||
    (item.selectedImageUrl && item.selectedImageUrl.trim()) ||
    (item.imageUrl && item.imageUrl.trim()) ||
    (Array.isArray(item.images) && item.images[0] ? item.images[0].trim() : '');

  const priceInfo = getPriceInfo(item);
  const stockLimit = effectiveStockLimit(item, settings?.categorySale);
  const maxQty =
    stockLimit !== null && stockLimit > 0
      ? Math.min(MAX_BAG_ITEM_QTY, stockLimit)
      : MAX_BAG_ITEM_QTY;
  const clampedQty = Math.min(maxQty, Math.max(1, quantity));
  const lineTotal = priceInfo.price * clampedQty;
  const lineSavings = priceInfo.onSale ? Math.max(0, priceInfo.savings) * clampedQty : 0;

  const currentKey = makeBagEntryKey(item.id, selectedSize || undefined);
  const alreadyInBagQty =
    bagEntries.find((entry) => entry.key === currentKey)?.quantity ?? 0;

  const categoryName = getCategoryById(itemCategoryId(item))?.name;
  const hasSizeChart = Boolean(
    onOpenSizeChart && resolveProductSizeChart(item, categoryName)
  );

  const handleSelectSize = (size: string) => {
    setSelectedSize(size);
    setAddedFeedback(false);
    onSizeChange?.(item.id, size);
  };

  const handleConfirmAddToBag = () => {
    if (addedFeedback) return;
    const res = addToBag({
      productId: item.id,
      name: item.name,
      imageUrl: resolvedImage,
      unitPrice: priceInfo.price,
      quantity: clampedQty,
      selectedSize: selectedSize || undefined,
      category: itemCategoryId(item)
    });

    if (res.addedUnits > 0) {
      const rect = thumbRef.current?.getBoundingClientRect();
      if (rect && rect.width > 0) {
        dispatchFlyToBag({
          imageUrl: resolvedImage,
          fromRect: {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height
          }
        });
      }
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(14);
        } catch {
          /* ignore haptic rejection */
        }
      }
      setAddedFeedback(true);
      const motionDisabled =
        prefersReducedMotionNow() ||
        isAnimationClassDisabled(settings, 'np-add-bag-liquid-bounce', 'flyToBag');
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        onClose();
      }, motionDisabled ? 220 : 620);
    }
  };

  const handleConfirmOrderNow = () => {
    const chosen = selectedSize || sizes[0] || 'Free Size';
    onClose();
    onOrderNow(item, chosen, resolvedImage);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[72] flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
      data-testid="quick-buy-backdrop"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-buy-title"
        data-testid="quick-buy-sheet"
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-t-3xl sm:rounded-2xl shadow-2xl border-t sm:border border-slate-200/80 dark:border-slate-800 overflow-hidden animate-in slide-in-from-bottom-6 sm:zoom-in-95 duration-200"
      >
        {/* Mobile grab affordance */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1" aria-hidden="true">
          <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Product Summary Row */}
        <div className="flex items-start gap-3.5 px-4 pt-3 pb-3.5 sm:pt-4 border-b border-slate-100 dark:border-slate-800">
          <div
            ref={thumbRef}
            className="w-[74px] h-[74px] rounded-xl bg-slate-100 dark:bg-slate-800 overflow-hidden shrink-0 border border-slate-200/70 dark:border-slate-700/70"
          >
            <LazyProductImage
              src={resolvedImage}
              alt={item.name}
              eager
              fetchPriority="high"
              thumbWidth={320}
              className="w-full h-full object-cover"
            />
          </div>

          <div className="flex-1 min-w-0 pt-0.5">
            <h3
              id="quick-buy-title"
              className="text-[15px] font-bold leading-snug text-slate-900 dark:text-white line-clamp-2"
            >
              {item.name}
            </h3>

            <div className="mt-1.5 flex items-baseline flex-wrap gap-x-2 gap-y-0.5 tabular-nums">
              <span className="text-lg font-extrabold text-slate-900 dark:text-white">
                Rs. {priceInfo.price.toLocaleString()}
              </span>
              {priceInfo.onSale && item.price > priceInfo.price && (
                <>
                  <span className="text-xs text-slate-400 dark:text-slate-500 line-through">
                    Rs. {item.price.toLocaleString()}
                  </span>
                  <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                    {priceInfo.percentOff}% off
                  </span>
                </>
              )}
            </div>

            <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span>
                {stockLimit !== null && stockLimit <= 10
                  ? `Only ${stockLimit} left`
                  : 'In stock'}
              </span>
              {alreadyInBagQty > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-[#1d6eed] dark:text-blue-400 tabular-nums">
                    {alreadyInBagQty} in bag
                  </span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick add"
            className="min-w-[44px] min-h-[44px] -mt-1.5 -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d6eed]"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        {/* Size & Quantity Controls */}
        <div className="px-4 py-4 space-y-4">
          {sizes.length > 0 && (
            <div>
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Select size{selectedSize ? ` · ${selectedSize}` : ''}
                </span>
                {hasSizeChart && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSizeChart?.(item);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#1d6eed] dark:text-blue-400 hover:underline cursor-pointer whitespace-nowrap shrink-0 py-1 px-1.5 -mr-1.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d6eed]"
                  >
                    <Ruler size={13} aria-hidden="true" />
                    <span>Size guide</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
                {sizes.map((sz) => {
                  const active = selectedSize === sz;
                  return (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => handleSelectSize(sz)}
                      aria-pressed={active}
                      className={`min-h-[44px] px-2 rounded-xl text-sm font-bold border transition-all cursor-pointer active:scale-[0.97] whitespace-nowrap truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d6eed] ${
                        active
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-950 border-slate-900 dark:border-white shadow-xs'
                          : 'bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
                      }`}
                    >
                      {sz}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Quantity & Live Subtotal */}
          <div className="flex items-center justify-between gap-3 pt-1">
            <div>
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 block">
                Quantity
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Subtotal Rs. {lineTotal.toLocaleString()}
                {lineSavings > 0 ? ` · Save Rs. ${lineSavings.toLocaleString()}` : ''}
              </span>
            </div>

            <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80">
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                disabled={clampedQty <= 1}
                aria-label="Decrease quantity"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-700 dark:text-slate-200 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed transition-colors active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d6eed] rounded-l-xl"
              >
                <Minus size={16} aria-hidden="true" />
              </button>
              <span className="min-w-[32px] text-center text-sm font-bold tabular-nums text-slate-900 dark:text-white select-none">
                {clampedQty}
              </span>
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.min(maxQty, q + 1))}
                disabled={clampedQty >= maxQty}
                aria-label="Increase quantity"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-700 dark:text-slate-200 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed transition-colors active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d6eed] rounded-r-xl"
              >
                <Plus size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {/* Thumb-Zone Action Footer */}
        <div
          className="px-4 pt-2 pb-4 border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-2.5"
          style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
        >
          <button
            type="button"
            onClick={handleConfirmAddToBag}
            data-testid="quick-buy-add-to-bag"
            className={`relative overflow-hidden flex-1 h-12 px-4 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer active:scale-[0.98] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-slate-900 dark:focus-visible:ring-white ${
              addedFeedback
                ? 'bg-emerald-600 text-white np-add-bag-liquid-bounce'
                : 'bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-950'
            }`}
          >
            {addedFeedback && <span aria-hidden="true" className="np-add-bag-liquid-sheen" />}
            {addedFeedback ? (
              <>
                <Check size={17} aria-hidden="true" className="relative z-10 shrink-0 np-add-bag-icon-liquid" />
                <span className="relative z-10">Added to Bag</span>
              </>
            ) : (
              <>
                <ShoppingBag size={17} aria-hidden="true" className="relative z-10 shrink-0" />
                <span className="relative z-10">Add to Bag</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleConfirmOrderNow}
            data-testid="quick-buy-order-now"
            className="flex-1 h-12 px-4 rounded-xl bg-[#1d6eed] hover:bg-[#1558c7] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer active:scale-[0.98] whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[#1d6eed]"
          >
            <ShoppingCart size={17} aria-hidden="true" />
            <span>Order Now</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
