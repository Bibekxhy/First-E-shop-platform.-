import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ShoppingBag,
  Minus,
  Plus,
  Trash2,
  MessageCircle,
  MapPin,
  Pencil,
  CheckCircle2,
  AlertCircle,
  Key,
  ArrowRight,
  Tag,
  X,
  Loader2
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import {
  addManyToBag,
  bagEntryToOrderItem,
  buildBagWhatsAppLink,
  clearBag,
  clearBagPromoDraft,
  getSavedBagPromoDraft,
  MAX_BAG_ITEM_QTY,
  removeBagKeys,
  removeFromBag,
  resolveBagEntries,
  saveBagPromoDraft,
  updateBagItemQty,
  useShoppingBag,
  type AddToBagInput
} from '../utils/shoppingBag';
import { attachOutboxBagRollback } from '../utils/pendingOrderQueue';
import { deliveryFeeOf } from '../utils/delivery';
import { dispatchFlyToBag } from '../utils/flyToBag';
import { RollingNumber } from './CraftMotionPrimitives';
import DeliveryPinCard from './DeliveryPinCard';
import { requestEditProfileIntent } from './EditProfileModal';

interface ShoppingBagTabProps {
  onCloseModal: () => void;
  onOrderSuccessView: () => void;
  onOpenPinPicker: () => void;
  onUseGpsPin: () => void;
  pinBusy: boolean;
  pinError: string;
}

export const ShoppingBagTab: React.FC<ShoppingBagTabProps> = ({
  onCloseModal,
  onOrderSuccessView,
  onOpenPinPicker,
  onUseGpsPin,
  pinBusy,
  pinError
}) => {
  const {
    groups,
    settings,
    currentCustomer,
    isCustomerAuthenticated,
    isOwnerLoggedIn,
    activePortal,
    currentScreen,
    getPriceInfo,
    placeOrder,
    checkPromoCode,
    setIsCustomerAuthOpen,
    setIsEditProfileOpen,
    setIsCustomerOrdersOpen,
    updateCustomerProfile,
    setCurrentScreen
  } = useStore();

  const rawEntries = useShoppingBag();
  const [confirmClear, setConfirmClear] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [promoInput, setPromoInput] = useState('');
  const [promoChecking, setPromoChecking] = useState(false);
  const [promoError, setPromoError] = useState('');
  const [promoErrorShakeTick, setPromoErrorShakeTick] = useState(0);
  const [promoCelebrateTick, setPromoCelebrateTick] = useState(0);
  const [appliedPromo, setAppliedPromo] = useState<{
    code: string;
    label: string;
    promoDiscount: number;
    freeDelivery: boolean;
    subtotalPrice: number;
    bagSignature: string;
  } | null>(null);
  const [placedReceipt, setPlacedReceipt] = useState<{
    orderId: string;
    token: string;
    itemCount: number;
    total: number;
  } | null>(null);

  const submittedSnapshotRef = useRef<{ orderId: string; entries: AddToBagInput[] } | null>(null);

  useEffect(() => {
    if (!placedReceipt?.orderId) return;
    const onRefused = (e: Event) => {
      const detail = (e as CustomEvent)?.detail || {};
      const refusedId = detail?.id ? String(detail.id) : '';
      if (refusedId && refusedId !== String(placedReceipt.orderId)) return;
      const snap = submittedSnapshotRef.current;
      if (!detail?.restoredBagByQueue && snap && snap.orderId === placedReceipt.orderId && snap.entries.length > 0) {
        addManyToBag(snap.entries);
      }
      submittedSnapshotRef.current = null;
      setPlacedReceipt(null);
      setOrderError(
        String(detail?.message || 'The shop could not accept this order. Your items were returned to your bag.')
      );
    };
    window.addEventListener('np-order-refused', onRefused);
    return () => window.removeEventListener('np-order-refused', onRefused);
  }, [placedReceipt?.orderId]);

  const isOwnerSession = currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn;

  const resolvedEntries = useMemo(
    () => resolveBagEntries(rawEntries, groups, getPriceInfo, settings?.categorySale),
    [rawEntries, groups, getPriceInfo, settings?.categorySale]
  );

  const availableEntries = useMemo(
    () => resolvedEntries.filter((e) => !e.isOutOfStock),
    [resolvedEntries]
  );

  const unavailableCount = resolvedEntries.length - availableEntries.length;

  const effectiveQtyOf = (e: (typeof availableEntries)[number]) =>
    e.availableStock !== null && e.availableStock > 0 ? Math.min(e.quantity, e.availableStock) : e.quantity;

  const totalUnits = useMemo(
    () => availableEntries.reduce((sum, e) => sum + effectiveQtyOf(e), 0),
    [availableEntries]
  );

  const subtotal = useMemo(
    () => availableEntries.reduce((sum, e) => sum + e.lineTotal, 0),
    [availableEntries]
  );

  const saleSavings = useMemo(
    () =>
      availableEntries.reduce(
        (sum, e) =>
          sum + (e.onSale ? Math.max(0, e.liveOriginalPrice - e.liveUnitPrice) * effectiveQtyOf(e) : 0),
        0
      ),
    [availableEntries]
  );

  const baseDeliveryFee = useMemo(
    () => (availableEntries.length > 0 ? deliveryFeeOf(settings) : 0),
    [availableEntries.length, settings]
  );

  const bagSignature = useMemo(
    () =>
      availableEntries
        .map((e) => `${e.productId}:${e.comboPartId || ''}:${effectiveQtyOf(e)}:${e.liveUnitPrice}`)
        .join('|'),
    [availableEntries]
  );

  // Hydrate persisted promo draft matching this exact bag signature, or clear if bag contents changed
  useEffect(() => {
    if (!bagSignature) {
      if (appliedPromo) setAppliedPromo(null);
      return;
    }
    if (appliedPromo) {
      if (appliedPromo.bagSignature !== bagSignature) {
        setAppliedPromo(null);
        setPromoError('');
        clearBagPromoDraft();
      }
      return;
    }
    const restored = getSavedBagPromoDraft(bagSignature);
    if (restored) {
      setAppliedPromo({
        code: restored.code,
        label: restored.label,
        promoDiscount: restored.promoDiscount,
        freeDelivery: restored.freeDelivery,
        subtotalPrice: restored.subtotalPrice,
        bagSignature: restored.bagSignature
      });
      setPromoInput(restored.code);
    }
  }, [appliedPromo, bagSignature]);

  const appliedDiscountAmount = appliedPromo
    ? Math.min(subtotal, Math.max(0, Math.round(appliedPromo.promoDiscount)))
    : 0;
  const deliveryFee = appliedPromo?.freeDelivery ? 0 : baseDeliveryFee;
  const grandTotal = Math.max(0, subtotal - appliedDiscountAmount) + deliveryFee;

  const handleApplyBagPromo = async () => {
    const clean = promoInput.trim().toUpperCase();
    if (!clean) {
      setPromoError('Please enter a promo code.');
      setPromoErrorShakeTick((t) => t + 1);
      return;
    }
    if (!currentCustomer || !isCustomerAuthenticated) {
      setPromoError('Sign in to apply a promo code.');
      setPromoErrorShakeTick((t) => t + 1);
      return;
    }
    if (availableEntries.length === 0) {
      setPromoError('No in-stock items in your bag.');
      setPromoErrorShakeTick((t) => t + 1);
      return;
    }
    setPromoChecking(true);
    setPromoError('');
    const res = await checkPromoCode(clean, {
      items: availableEntries.map((e) => ({
        productId: e.productId,
        ...(e.comboPartId ? { comboPartId: e.comboPartId } : {}),
        quantity: effectiveQtyOf(e)
      }))
    });
    setPromoChecking(false);
    if (!res.ok || !res.code) {
      clearBagPromoDraft();
      setAppliedPromo(null);
      setPromoError(res.reason || 'That promo code cannot be applied to this bag.');
      setPromoErrorShakeTick((t) => t + 1);
      return;
    }
    const nextPromo = {
      code: res.code,
      label: res.label || res.code,
      promoDiscount: Math.max(0, Number(res.promoDiscount) || 0),
      freeDelivery: Boolean(res.freeDelivery),
      subtotalPrice: subtotal,
      bagSignature
    };
    setAppliedPromo(nextPromo);
    saveBagPromoDraft(nextPromo);
    setPromoInput(res.code);
    setPromoError('');
    setPromoCelebrateTick((t) => t + 1);
  };

  const waHref = useMemo(
    () =>
      buildBagWhatsAppLink({
        settings,
        entries: availableEntries,
        subtotal,
        deliveryFee: baseDeliveryFee,
        customerName: currentCustomer?.name,
        ...(appliedPromo
          ? {
              promoCode: appliedPromo.code,
              promoDiscount: appliedDiscountAmount,
              promoFreeDelivery: appliedPromo.freeDelivery
            }
          : {})
      }),
    [settings, availableEntries, subtotal, baseDeliveryFee, currentCustomer?.name, appliedPromo, appliedDiscountAmount]
  );

  const handlePlaceCombinedOrder = () => {
    setOrderError(null);
    if (availableEntries.length === 0) {
      setOrderError('No in-stock items left in your bag.');
      return;
    }
    if (isOwnerSession) {
      setOrderError('Switch to the customer store to place an order.');
      return;
    }
    if (!currentCustomer || !isCustomerAuthenticated) {
      setIsCustomerOrdersOpen(false);
      setIsCustomerAuthOpen(true);
      return;
    }
    const addressReady = Boolean(
      currentCustomer.district?.trim() &&
        currentCustomer.municipality?.trim() &&
        currentCustomer.phone?.trim()
    );
    if (!addressReady) {
      requestEditProfileIntent({
        tab: 'edit',
        notice: 'Please add your phone number, district, and municipality to place your order.'
      });
      setIsCustomerOrdersOpen(false);
      setIsEditProfileOpen(true);
      return;
    }

    const orderItems = availableEntries.map(bagEntryToOrderItem);
    const res = placeOrder(
      orderItems,
      appliedPromo
        ? {
            promoCode: appliedPromo.code,
            promoDiscount: appliedDiscountAmount,
            promoFreeDelivery: appliedPromo.freeDelivery,
            subtotalPrice: subtotal
          }
        : undefined
    );
    if (!res.success) {
      if (res.reason === 'wait') {
        setOrderError('Please wait a few seconds before placing another order.');
      } else if (res.reason === 'not_logged_in') {
        setIsCustomerOrdersOpen(false);
        setIsCustomerAuthOpen(true);
      } else if (res.reason === 'owner_cannot_order') {
        setOrderError('Owner accounts cannot place customer orders.');
      } else {
        setOrderError('Could not place your order right now. Please try again.');
      }
      return;
    }

    const firstImg = availableEntries[0]?.imageUrl;
    if (firstImg) {
      dispatchFlyToBag({
        imageUrl: firstImg,
        fromRect: {
          left: typeof window !== 'undefined' ? window.innerWidth / 2 - 40 : 120,
          top: typeof window !== 'undefined' ? window.innerHeight / 2 - 40 : 200,
          width: 80,
          height: 80
        }
      });
    }

    const submittedOrderId = res.orderId || '';
    const rollbackEntries: AddToBagInput[] = availableEntries.map((e) => ({
      productId: e.productId,
      name: e.name,
      imageUrl: e.imageUrl,
      unitPrice: e.liveUnitPrice,
      quantity: effectiveQtyOf(e),
      ...(e.selectedSize ? { selectedSize: e.selectedSize } : {}),
      ...(e.category ? { category: e.category } : {}),
      ...(e.comboPartId ? { comboPartId: e.comboPartId } : {}),
      ...(e.comboPartName ? { comboPartName: e.comboPartName } : {})
    }));
    submittedSnapshotRef.current = {
      orderId: submittedOrderId,
      entries: rollbackEntries
    };
    if (submittedOrderId) {
      attachOutboxBagRollback(submittedOrderId, rollbackEntries);
    }

    removeBagKeys(availableEntries.map((e) => e.key));
    clearBagPromoDraft();
    setAppliedPromo(null);
    setPromoInput('');
    setPlacedReceipt({
      orderId: submittedOrderId,
      token: res.token || '',
      itemCount: totalUnits,
      total: grandTotal
    });
  };

  if (placedReceipt) {
    return (
      <div
        data-testid="bag-order-success"
        className="text-center py-8 px-4 space-y-4 np-smooth-reveal-in"
      >
        <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
          <CheckCircle2 size={30} />
        </div>
        <div className="space-y-1">
          <h3 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
            Combined Order Placed!
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {placedReceipt.itemCount} {placedReceipt.itemCount === 1 ? 'item' : 'items'} · Total Rs.{' '}
            {placedReceipt.total.toLocaleString('en-US')} (1 delivery)
          </p>
        </div>

        {placedReceipt.token && (
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
            <Key size={14} className="text-emerald-600 dark:text-emerald-400" />
            <span className="text-slate-500 dark:text-slate-400 font-semibold">Passkey:</span>
            <span className="font-mono font-extrabold text-slate-900 dark:text-white tracking-wider">
              {placedReceipt.token}
            </span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-2">
          <button
            type="button"
            onClick={() => {
              setPlacedReceipt(null);
              onOrderSuccessView();
            }}
            className="w-full sm:w-auto min-h-11 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <span>Track My Order</span>
            <ArrowRight size={14} />
          </button>
          <button
            type="button"
            onClick={() => {
              setPlacedReceipt(null);
              onCloseModal();
            }}
            className="w-full sm:w-auto min-h-11 px-5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold cursor-pointer transition-colors"
          >
            Continue Shopping
          </button>
        </div>
      </div>
    );
  }

  if (resolvedEntries.length === 0) {
    return (
      <div
        data-testid="bag-empty-state"
        className="text-center py-10 px-4 space-y-3"
      >
        <div className="w-14 h-14 bg-slate-100 dark:bg-slate-800 rounded-2xl flex items-center justify-center mx-auto text-slate-400">
          <ShoppingBag size={26} />
        </div>
        <div className="space-y-1">
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Your shopping bag is empty
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
            Tap &ldquo;Add to Bag&rdquo; on any outfits you like to combine them into one order with a single delivery fee.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            onCloseModal();
            setCurrentScreen('store');
          }}
          className="mt-1 px-5 py-2.5 min-h-[42px] bg-[#1d6eed] hover:bg-blue-700 text-white rounded-xl text-xs font-bold cursor-pointer transition-colors"
        >
          Browse Outfits
        </button>
      </div>
    );
  }

  const hasFullAddress = Boolean(
    currentCustomer?.district?.trim() &&
      currentCustomer?.municipality?.trim() &&
      currentCustomer?.phone?.trim()
  );

  return (
    <div className="space-y-3.5" data-testid="shopping-bag-panel">
      {/* Header strip: count + 2-tap clear */}
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-bold text-slate-700 dark:text-slate-200 tabular-nums">
          {totalUnits} {totalUnits === 1 ? 'item' : 'items'} ready · 1 combined delivery
        </span>
        {confirmClear ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                clearBag();
                setConfirmClear(false);
              }}
              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold text-[11px] cursor-pointer"
            >
              Confirm Clear
            </button>
            <button
              type="button"
              onClick={() => setConfirmClear(false)}
              className="px-2 py-1 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 font-semibold text-[11px] cursor-pointer"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmClear(true)}
            className="text-[11px] font-semibold text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 cursor-pointer transition-colors"
          >
            Clear bag
          </button>
        )}
      </div>

      {/* Bag Items List */}
      <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200/80 dark:border-slate-800 rounded-2xl bg-white dark:bg-slate-900 overflow-hidden">
        {resolvedEntries.map((entry) => (
          <div
            key={entry.key}
            data-testid={`bag-item-${entry.productId}`}
            className={`p-3 flex items-start gap-3 transition-colors ${
              entry.isOutOfStock ? 'bg-rose-50/40 dark:bg-rose-950/15 opacity-80' : ''
            }`}
          >
            <div className="w-16 h-16 sm:w-18 sm:h-18 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700 overflow-hidden shrink-0 flex items-center justify-center p-1">
              {entry.imageUrl ? (
                <img
                  src={entry.imageUrl}
                  alt={entry.name}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              ) : (
                <ShoppingBag size={20} className="text-slate-400" />
              )}
            </div>

            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white leading-snug line-clamp-2">
                    {entry.name}
                  </p>
                  {entry.selectedSize && (
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                      Size: <span className="font-semibold text-slate-700 dark:text-slate-200">{entry.selectedSize}</span>
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => removeFromBag(entry.key)}
                  aria-label={`Remove ${entry.name}`}
                  className="w-7 h-7 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                >
                  <Trash2 size={14} />
                </button>
              </div>

              {entry.isOutOfStock ? (
                <p className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-600 dark:text-rose-400">
                  <AlertCircle size={12} />
                  <span>{entry.isMissing ? 'No longer available' : 'Out of stock'} — excluded from order</span>
                </p>
              ) : (
                <div className="space-y-1 pt-0.5">
                  {(() => {
                    const maxAllowed =
                      entry.availableStock !== null && entry.availableStock > 0
                        ? Math.min(MAX_BAG_ITEM_QTY, entry.availableStock)
                        : MAX_BAG_ITEM_QTY;
                    const shownQty = Math.min(entry.quantity, maxAllowed);
                    return (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          {/* Quantity Stepper */}
                          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 overflow-hidden">
                            <button
                              type="button"
                              onClick={() => updateBagItemQty(entry.key, shownQty - 1)}
                              aria-label={`Decrease quantity of ${entry.name}`}
                              className="w-8 h-8 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer active:scale-95 transition-all"
                            >
                              <Minus size={13} />
                            </button>
                            <span className="min-w-[26px] text-center text-xs font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                              {shownQty}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateBagItemQty(entry.key, Math.min(maxAllowed, shownQty + 1))}
                              disabled={shownQty >= maxAllowed}
                              aria-label={`Increase quantity of ${entry.name}`}
                              className="w-8 h-8 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer active:scale-95 transition-all"
                            >
                              <Plus size={13} />
                            </button>
                          </div>

                          {/* Line Price */}
                          <div className="text-right">
                            <div className="flex items-baseline justify-end gap-1.5">
                              {entry.onSale && (
                                <span className="text-[11px] font-mono line-through text-slate-400 tabular-nums">
                                  Rs. {(entry.liveOriginalPrice * shownQty).toLocaleString('en-US')}
                                </span>
                              )}
                              <span className="text-sm font-mono font-extrabold tabular-nums text-[#1d6eed] dark:text-blue-400">
                                Rs. {entry.lineTotal.toLocaleString('en-US')}
                              </span>
                            </div>
                          </div>
                        </div>
                        {entry.availableStock !== null && entry.availableStock > 0 && (
                          <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
                            {entry.quantity > entry.availableStock
                              ? `Adjusted to ${entry.availableStock} left in stock`
                              : `Only ${entry.availableStock} left in stock`}
                          </p>
                        )}
                      </>
                    );
                  })()}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {unavailableCount > 0 && (
        <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 px-1">
          {unavailableCount} unavailable {unavailableCount === 1 ? 'item is' : 'items are'} skipped from checkout.
        </p>
      )}

      {/* Delivery Address Summary & Optional Map Pin (when signed in) */}
      {currentCustomer && (
        <div className="space-y-2.5">
          <div className="px-3 py-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-start justify-between gap-2 text-xs">
            <div className="flex items-start gap-2 min-w-0">
              <MapPin size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-bold text-slate-900 dark:text-white truncate">
                  {currentCustomer.name || 'Customer'}
                  {currentCustomer.phone ? ` · ${currentCustomer.phone}` : ''}
                </p>
                {hasFullAddress ? (
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug mt-0.5">
                    {[
                      currentCustomer.place?.trim(),
                      currentCustomer.municipality?.trim(),
                      currentCustomer.wardNo ? `Ward ${currentCustomer.wardNo}` : '',
                      currentCustomer.district?.trim()
                    ]
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                ) : (
                  <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300 mt-0.5">
                    Add your delivery address before placing your order.
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                requestEditProfileIntent({ tab: 'edit' });
                setIsCustomerOrdersOpen(false);
                setIsEditProfileOpen(true);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer shrink-0"
            >
              <Pencil size={11} />
              <span>Edit</span>
            </button>
          </div>

          <DeliveryPinCard
            pin={currentCustomer.pin}
            place={currentCustomer.place}
            pinBusy={pinBusy}
            pinError={pinError}
            onPickOnMap={onOpenPinPicker}
            onUseGps={onUseGpsPin}
            onRemove={async () => {
              await updateCustomerProfile({ pin: null as any });
            }}
          />
        </div>
      )}

      {/* Promo Code Input (Combined Bag) */}
      {availableEntries.length > 0 && currentCustomer && isCustomerAuthenticated && !isOwnerSession && (
        <div
          key={`bag-promo-box-${promoErrorShakeTick}`}
          className={`px-3 py-2.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 space-y-2 ${
            promoErrorShakeTick > 0 && promoError ? 'np-owner-error-shake' : ''
          }`}
          data-testid="bag-promo-section"
        >
          {appliedPromo ? (
            <div
              key={`bag-promo-applied-${promoCelebrateTick}`}
              className="relative overflow-hidden flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/45 border border-emerald-200/80 dark:border-emerald-800/70 np-promo-shimmer-sweep"
              data-testid="bag-promo-applied-chip"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Tag size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-emerald-800 dark:text-emerald-200 truncate">
                    {appliedPromo.code} applied
                  </p>
                  <p className="text-[11px] font-semibold text-emerald-700/90 dark:text-emerald-300/90 truncate">
                    {appliedDiscountAmount > 0 && appliedPromo.freeDelivery
                      ? `Save Rs. ${appliedDiscountAmount.toLocaleString('en-US')} + Free delivery`
                      : appliedDiscountAmount > 0
                      ? `Save Rs. ${appliedDiscountAmount.toLocaleString('en-US')} on this bag`
                      : 'Free delivery unlocked'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  clearBagPromoDraft();
                  setAppliedPromo(null);
                  setPromoInput('');
                  setPromoError('');
                }}
                aria-label="Remove promo code"
                className="w-7 h-7 rounded-lg text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              >
                <X size={14} />
              </button>
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleApplyBagPromo();
              }}
              className="flex items-center gap-2"
            >
              <div className="relative flex-1 min-w-0">
                <Tag
                  size={13}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                />
                <input
                  type="text"
                  value={promoInput}
                  onChange={(e) => {
                    setPromoInput(e.target.value.toUpperCase());
                    if (promoError) setPromoError('');
                  }}
                  placeholder="Have a promo code?"
                  autoComplete="off"
                  autoCapitalize="characters"
                  data-testid="bag-promo-input"
                  className="w-full min-h-10 pl-8 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-xs font-semibold tracking-wide text-slate-900 dark:text-white placeholder:font-normal placeholder:tracking-normal placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500"
                />
              </div>
              <button
                type="submit"
                disabled={promoChecking || !promoInput.trim()}
                data-testid="bag-promo-apply-btn"
                className="shrink-0 min-h-10 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                {promoChecking ? <Loader2 size={13} className="animate-spin" /> : null}
                <span>Apply</span>
              </button>
            </form>
          )}
          {promoError && (
            <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 px-1" role="alert">
              {promoError}
            </p>
          )}
        </div>
      )}

      {/* Combined Order Totals */}
      <div className="px-3.5 py-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 space-y-1.5 text-xs">
        <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
          <span>Items Subtotal ({totalUnits})</span>
          <span className="font-mono font-semibold tabular-nums">Rs. {subtotal.toLocaleString('en-US')}</span>
        </div>
        {saleSavings > 0 && (
          <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400">
            <span>Sale Savings</span>
            <span className="font-mono font-bold tabular-nums">-Rs. {saleSavings.toLocaleString('en-US')}</span>
          </div>
        )}
        {appliedPromo && appliedDiscountAmount > 0 && (
          <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400">
            <span>Promo ({appliedPromo.code})</span>
            <span className="font-mono font-bold tabular-nums">
              -Rs. {appliedDiscountAmount.toLocaleString('en-US')}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
          <span>Single Delivery Fee</span>
          <span className="font-mono font-semibold tabular-nums">
            {appliedPromo?.freeDelivery && baseDeliveryFee > 0 ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="line-through text-slate-400">Rs. {baseDeliveryFee.toLocaleString('en-US')}</span>
                <span className="text-emerald-600 dark:text-emerald-400 font-bold">Free</span>
              </span>
            ) : deliveryFee > 0 ? (
              `Rs. ${deliveryFee.toLocaleString('en-US')}`
            ) : (
              'Free'
            )}
          </span>
        </div>
        <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-700 text-sm font-extrabold text-slate-900 dark:text-white">
          <span>Total to Pay (COD)</span>
          <span className="font-mono tabular-nums" data-testid="bag-grand-total">
            <RollingNumber value={grandTotal} prefix="Rs. " />
          </span>
        </div>
      </div>

      {orderError && (
        <p className="text-xs font-semibold text-rose-600 dark:text-rose-400 px-1" role="alert">
          {orderError}
        </p>
      )}

      {/* Primary Combined Checkout Actions (sticky at sheet bottom on mobile for thumb-zone reach) */}
      <div className="sticky bottom-0 -mx-1 px-1 pt-2 pb-1 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border-t border-slate-100/80 dark:border-slate-800/80 flex items-center gap-2">
        <button
          type="button"
          data-testid="bag-checkout-btn"
          disabled={availableEntries.length === 0}
          onClick={handlePlaceCombinedOrder}
          className={`flex-1 min-w-0 min-h-11 px-4 rounded-xl text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 shadow-sm transition-all whitespace-nowrap ${
            availableEntries.length === 0
              ? 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
              : currentCustomer && isCustomerAuthenticated && !hasFullAddress
              ? 'bg-amber-600 hover:bg-amber-700 active:scale-[0.98] text-white cursor-pointer'
              : 'bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white cursor-pointer'
          }`}
        >
          {currentCustomer && isCustomerAuthenticated && !hasFullAddress ? (
            <MapPin size={16} className="shrink-0" />
          ) : (
            <ShoppingBag size={16} className="shrink-0" />
          )}
          <span className="truncate">
            {currentCustomer && isCustomerAuthenticated
              ? hasFullAddress
                ? `Place Order · Rs. ${grandTotal.toLocaleString('en-US')}`
                : 'Add Delivery Address'
              : 'Sign In & Order Bag'}
          </span>
        </button>

        {availableEntries.length > 0 && (
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="bag-whatsapp-btn"
            aria-label="Order bag on WhatsApp"
            title="Order bag on WhatsApp"
            className="shrink-0 min-h-11 px-3.5 rounded-xl bg-[#25D366] hover:bg-[#1ebe5a] active:scale-[0.98] text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer"
          >
            <MessageCircle size={17} className="shrink-0" />
            <span className="hidden sm:inline">WhatsApp</span>
          </a>
        )}
      </div>
    </div>
  );
};
