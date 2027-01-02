import { askForLocationButton } from '../utils/locationNeeded';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { defaultSizesFor, getCategoryById, itemCategoryId } from '../data/categories';
import { copyText } from '../utils/clipboard';
import { dispatchFlyToBag } from '../utils/flyToBag';
import { useStore } from '../context/StoreContext';
import {
  X,
  ShoppingBag,
  AlertCircle,
  Key,
  Bell,
  Ruler,
  TicketPercent,
  Tag,
  Timer,
  MapPin,
  Crown,
  Pencil,
  Palette,
  Truck,
  Calendar,
  Check
} from 'lucide-react';
import { acquireSheetDepth, consumeModalOriginStyle, prefersReducedMotionNow, pushCraftToast } from '../utils/craftMotion';
import { isAnimationClassDisabled } from '../utils/animations';
import { addManyToBag, addToBag } from '../utils/shoppingBag';
import { CopyTickButton, RollingNumber } from './CraftMotionPrimitives';
import {
  getNotificationPermission,
  requestNotificationPermission,
  isNotificationSupported
} from '../utils/orderNotifications';

import { isCombo } from '../utils/combo';
import { deliveryFeeOf, estimateDeliveryForDistrict } from '../utils/delivery';
import { DISTRICT_NAMES } from '../data/nepalLocations';
import { resolveProductSizeChart } from '../utils/sizeChart';
import { SizeChartModal } from './SizeChartModal';
import { categorySaleLive, categorySaleEndingSoon, formatSaleCountdown, effectiveStockLimit } from '../utils/pricing';
import { useSheetSwipeGesture } from '../hooks/useSheetSwipeGesture';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { SheetGrabHandle, SheetFullScreenButton } from './SheetGrabHandle';
import PinPickerModal from './PinPickerModal';
import DeliveryPinCard from './DeliveryPinCard';
import { requestEditProfileIntent } from './EditProfileModal';

const ORDER_CONFETTI = [
  { cx: '-34px', cy: '-28px', cr: '-45deg', c: '#10b981', d: '40ms' },
  { cx: '34px', cy: '-26px', cr: '52deg', c: '#f59e0b', d: '60ms' },
  { cx: '-46px', cy: '-4px', cr: '-80deg', c: '#38bdf8', d: '90ms' },
  { cx: '46px', cy: '-2px', cr: '75deg', c: '#f43f5e', d: '80ms' },
  { cx: '-28px', cy: '28px', cr: '-110deg', c: '#f59e0b', d: '120ms' },
  { cx: '30px', cy: '26px', cr: '120deg', c: '#10b981', d: '110ms' },
  { cx: '0px', cy: '-38px', cr: '25deg', c: '#34d399', d: '30ms' },
  { cx: '-18px', cy: '-34px', cr: '-30deg', c: '#fbbf24', d: '70ms' },
  { cx: '20px', cy: '-32px', cr: '40deg', c: '#60a5fa', d: '75ms' },
  { cx: '8px', cy: '32px', cr: '95deg', c: '#fb7185', d: '130ms' }
];

export const OrderConfirmModal: React.FC = () => {
  const {
    orderTargetItem,
    setOrderTargetItem,
    placeOrder,
    checkPromoCode,
    currentCustomer,
    isCustomerAuthenticated,
    updateCustomerProfile,
    isCustomerAuthOpen,
    setIsCustomerAuthOpen,
    isEditProfileOpen,
    setIsEditProfileOpen,
    isOwnerLoggedIn,
    activePortal,
    currentScreen,
    setEditingItem,
    setIsStoreCustomizerOpen,
    setIsCustomerOrdersOpen,
    groups,
    settings,
    getEffectivePrice,
    getPriceInfo
  } = useStore();
  const isActiveOwner = currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn;

  const previewBoxRef = useRef<HTMLDivElement | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [selectedSize, setSelectedSize] = useState<string>('M');
  const [showChart, setShowChart] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState('');
  const [pinPickerOpen, setPinPickerOpen] = useState(false);
  // Optional: share the phone's exact location so the delivery person gets a real pin, not just a written address
  const sharePin = () => {
    setPinError('');
    if (!navigator.geolocation) { setPinError('This phone or browser cannot share its location.'); return; }
    setPinBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const r = await updateCustomerProfile({ pin: { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, at: new Date().toISOString() } });
        setPinBusy(false);
        if (!r.ok) setPinError(r.error || 'The location could not be saved.');
      },
      (err) => { setPinBusy(false); if (err.code === 1) askForLocationButton(); setPinError(err.code === 1 ? 'Location is turned off for this site. Turn it on in your browser settings, then try again.' : 'Could not read your location. Try again outside or near a window.'); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };
  const removePin = async () => { setPinError(''); await updateCustomerProfile({ pin: null as any }); };
  const [orderPlacedSuccess, setOrderPlacedSuccess] = useState(false);
  const [createdOrderId, setCreatedOrderId] = useState<string | null>(null);
  const [assignedToken, setAssignedToken] = useState<string | null>(null);
  const [sizePopTick, setSizePopTick] = useState(0);
  const [promoErrorShakeTick, setPromoErrorShakeTick] = useState(0);
  const [promoCelebrateTick, setPromoCelebrateTick] = useState(0);
  const [addedToBagFeedback, setAddedToBagFeedback] = useState(false);
  const bagCloseTimerRef = useRef<number | null>(null);
  const [originStyle, setOriginStyle] = useState<React.CSSProperties | undefined>(undefined);
  const resolveSavedDistrict = (raw?: string | null): string => {
    const normalized = estimateDeliveryForDistrict(raw)?.district;
    return normalized && DISTRICT_NAMES.includes(normalized) ? normalized : 'Kathmandu';
  };

  const [selectedDeliveryDistrict, setSelectedDeliveryDistrict] = useState<string>(() =>
    resolveSavedDistrict(currentCustomer?.district)
  );
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission()
  );

  useEffect(() => {
    setSelectedDeliveryDistrict(resolveSavedDistrict(currentCustomer?.district));
  }, [currentCustomer?.district, orderTargetItem?.id]);

  const deliveryEstimate = useMemo(
    () => estimateDeliveryForDistrict(selectedDeliveryDistrict),
    [selectedDeliveryDistrict]
  );

  const receiptDeliveryEstimate = useMemo(
    () => estimateDeliveryForDistrict(currentCustomer?.district?.trim() || selectedDeliveryDistrict),
    [currentCustomer?.district, selectedDeliveryDistrict]
  );

  useEffect(() => {
    if (bagCloseTimerRef.current !== null) {
      window.clearTimeout(bagCloseTimerRef.current);
      bagCloseTimerRef.current = null;
    }
    setAddedToBagFeedback(false);
    if (!orderTargetItem) return;
    setOriginStyle(consumeModalOriginStyle());
    const releaseDepth = acquireSheetDepth();
    return () => {
      if (bagCloseTimerRef.current !== null) {
        window.clearTimeout(bagCloseTimerRef.current);
        bagCloseTimerRef.current = null;
      }
      releaseDepth();
    };
  }, [orderTargetItem]);

  const handleRequestNotif = async () => {
    const res = await requestNotificationPermission();
    setNotifPermission(res);
  };

  // Authoritative live product lookup by stable ID across all catalog groups
  const liveProduct = useMemo(() => {
    if (!orderTargetItem?.id) return null;
    const cleanId = String(orderTargetItem.id).trim();
    for (const grp of groups) {
      if (Array.isArray(grp.items)) {
        const found = grp.items.find((it) => it && String(it.id).trim() === cleanId);
        if (found) return found;
      }
    }
    return null;
  }, [groups, orderTargetItem?.id]);

  // Determine active product representation
  const targetProduct = liveProduct || orderTargetItem;

  // When customer selected a specific part OR 2+ picked parts inside a combo, resolve authoritative prices
  const selectedComboPart = useMemo(() => {
    if (!orderTargetItem?.comboPartId) return null;
    const parts = liveProduct?.comboParts || orderTargetItem.comboParts || [];
    return parts.find((p) => p.id === orderTargetItem.comboPartId) || null;
  }, [liveProduct, orderTargetItem]);

  const customBundleParts = useMemo(() => {
    const raw = orderTargetItem?.comboSelectedParts;
    if (!Array.isArray(raw) || raw.length < 2) return [];
    const liveParts = liveProduct?.comboParts || orderTargetItem?.comboParts || [];
    return raw.map((picked, idx) => {
      const live = liveParts.find((p) => p.id === picked.id);
      const src = live || picked;
      return {
        ...src,
        name: src.name?.trim() || `Piece ${idx + 1}`
      };
    });
  }, [liveProduct, orderTargetItem]);
  const isCustomBundle = customBundleParts.length >= 2;

  const effectiveTargetProduct = useMemo(() => {
    if (!targetProduct) return null;
    if (isCustomBundle) {
      const sum = customBundleParts.reduce((s, p) => s + (Number(p.price) || 0), 0);
      return { ...targetProduct, price: sum };
    }
    if (orderTargetItem?.comboPartId) {
      const partPrice = selectedComboPart ? selectedComboPart.price : orderTargetItem.price;
      return { ...targetProduct, price: partPrice };
    }
    return targetProduct;
  }, [targetProduct, orderTargetItem, selectedComboPart, isCustomBundle, customBundleParts]);

  // Find parent group if this product belongs to a group of clothes
  const parentGroup = useMemo(() => {
    if (!orderTargetItem?.id) return null;
    const cleanId = String(orderTargetItem.id).trim();
    return groups.find(
      (g) =>
        (orderTargetItem.groupId && g.id === orderTargetItem.groupId) ||
        (Array.isArray(g.items) && g.items.some((it) => it && String(it.id).trim() === cleanId))
    );
  }, [groups, orderTargetItem?.id, orderTargetItem?.groupId]);

  // All clothing options in this group available for customer selection
  const groupClothingChoices = useMemo(() => {
    if (targetProduct && isCombo(targetProduct)) return [];
    const choices: {
      id: string;
      name: string;
      price: number;
      imageUrl: string;
      item: NonNullable<typeof targetProduct>;
    }[] = [];

    // Single/bulk uploads sit in an auto category bucket (grp-<category>-<gender>);
    // that is NOT a real group, so only the product's own images are choices.
    const isAutoBucket =
      !!orderTargetItem &&
      orderTargetItem.groupId === `grp-${orderTargetItem.category}-${orderTargetItem.gender}`;
    const realGroupItems =
      parentGroup && !isAutoBucket && Array.isArray(parentGroup.items)
        ? parentGroup.items.filter((it) => it.groupId === orderTargetItem?.groupId)
        : [];

    if (realGroupItems.length > 0) {
      realGroupItems.forEach((it) => {
        const itImages = Array.isArray(it.images) && it.images.length > 0
          ? it.images.filter(Boolean)
          : it.imageUrl ? [it.imageUrl] : [];

        if (itImages.length > 1) {
          itImages.forEach((img, idx) => {
            choices.push({
              id: `${it.id}-img-${idx}`,
              name: `${it.name} (${idx + 1})`,
              price: it.price,
              imageUrl: img,
              item: it
            });
          });
        } else if (it.imageUrl) {
          choices.push({
            id: it.id,
            name: it.name,
            price: it.price,
            imageUrl: it.imageUrl,
            item: it
          });
        }
      });
    } else if (targetProduct) {
      const pImages = Array.isArray(targetProduct.images) && targetProduct.images.length > 0
        ? targetProduct.images.filter(Boolean)
        : targetProduct.imageUrl ? [targetProduct.imageUrl] : [];

      pImages.forEach((img, idx) => {
        choices.push({
          id: `${targetProduct.id}-${idx}`,
          name: targetProduct.name,
          price: targetProduct.price,
          imageUrl: img,
          item: targetProduct
        });
      });
    }

    return choices;
  }, [parentGroup, targetProduct, orderTargetItem?.groupId, orderTargetItem?.category, orderTargetItem?.gender]);

  // Prioritize the user's explicitly selected clothes image!
  // The first image of the group is just for reference so people know what type of clothes are in the group.
  const designatedCover = useMemo(() => {
    const userChoice =
      (orderTargetItem?.selectedImageUrl && orderTargetItem.selectedImageUrl.trim()) ||
      (orderTargetItem?.imageUrl && orderTargetItem.imageUrl.trim());
    if (userChoice) return userChoice;

    if (targetProduct) {
      return (
        (targetProduct.imageUrl && targetProduct.imageUrl.trim()) ||
        (Array.isArray(targetProduct.images) && targetProduct.images.length > 0 && targetProduct.images[0]?.trim()) ||
        ''
      );
    }
    return '';
  }, [orderTargetItem, targetProduct]);

  const [chosenImage, setChosenImage] = useState<string>('');
  const [chosenChoiceItemId, setChosenChoiceItemId] = useState<string | null>(null);
  const [promoOpen, setPromoOpen] = useState(false);
  const [promoInput, setPromoInput] = useState('');
  const [promoChecking, setPromoChecking] = useState(false);
  const [promoError, setPromoError] = useState('');
  const [appliedPromo, setAppliedPromo] = useState<{
    code: string;
    label: string;
    promoDiscount: number;
    freeDelivery: boolean;
    subtotalPrice: number;
    productId: string;
  } | null>(null);

  // Fully reset modal state whenever a different product or image variant is selected
  useEffect(() => {
    if (orderTargetItem) {
      const active = liveProduct || orderTargetItem;
      const sizes =
        active.availableSizes && active.availableSizes.length > 0
          ? active.availableSizes
          : defaultSizesFor(itemCategoryId(active));

      setSelectedSize(orderTargetItem.selectedSize || sizes[0] || 'Free Size');
      setChosenImage(designatedCover);
      setChosenChoiceItemId(active.id || null);
      setShowChart(false);
      const initialQty = Number((orderTargetItem as { initialQuantity?: number }).initialQuantity);
      const initialLimit = effectiveStockLimit(active, settings.categorySale);
      const safeInitial = Number.isFinite(initialQty) && initialQty >= 1 ? Math.floor(initialQty) : 1;
      setQuantity(initialLimit !== null && initialLimit > 0 ? Math.min(initialLimit, safeInitial) : safeInitial);
      setOrderPlacedSuccess(false);
      setCreatedOrderId(null);
      setAssignedToken(null);
      setPinError('');
      setPromoOpen(false);
      setPromoInput('');
      setPromoError('');
      setAppliedPromo(null);
      setPromoCelebrateTick(0);
    }
  }, [orderTargetItem?.id, orderTargetItem?.imageUrl, orderTargetItem?.selectedImageUrl, orderTargetItem?.comboPartId, designatedCover]);

  useEffect(() => {
    if (!createdOrderId) return;
    const onRefused = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (d?.id && String(d.id) === String(createdOrderId)) {
        setOrderPlacedSuccess(false);
        setCreatedOrderId(null);
        setAssignedToken(null);
        setAppliedPromo(null);
        setPromoOpen(true);
        if (d.message) setPromoError(String(d.message));
      }
    };
    window.addEventListener('np-order-refused', onRefused);
    return () => window.removeEventListener('np-order-refused', onRefused);
  }, [createdOrderId]);

  const [saleNow, setSaleNow] = useState(() => Date.now());
  useEffect(() => {
    if (!orderTargetItem || !settings.categorySale?.active || !settings.categorySale?.endsAt) return;
    setSaleNow(Date.now());
    const t = window.setInterval(() => setSaleNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [orderTargetItem, settings.categorySale?.active, settings.categorySale?.endsAt]);

  const handleClose = () => {
    setOrderTargetItem(null);
    setShowChart(false);
    setOrderPlacedSuccess(false);
    setCreatedOrderId(null);
    setAssignedToken(null);
    setChosenChoiceItemId(null);
    setPinError('');
    setQuantity(1);
    setPromoOpen(false);
    setPromoInput('');
    setPromoError('');
    setAppliedPromo(null);
  };

  const nestedModalOpen = showChart || isEditProfileOpen || isCustomerAuthOpen;

  const sheet = useSheetSwipeGesture({
    onClose: handleClose,
    isOpen: Boolean(orderTargetItem),
    disabled: nestedModalOpen
  });

  useDialogA11y({
    isOpen: Boolean(orderTargetItem),
    containerRef: sheet.sheetRef,
    onClose: handleClose,
    disabled: nestedModalOpen
  });

  if (!orderTargetItem) return null;

  // If the product is unavailable or was deleted from inventory, show a clear error instead of silently substituting another product
  if (groups.length > 0 && !liveProduct) {
    return (
      <div
        onClick={handleClose}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150 cursor-pointer"
      >
        <div
          ref={sheet.sheetRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="order-unavailable-title"
          onClick={(e) => e.stopPropagation()}
          className="relative w-full max-w-sm bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-rose-200 dark:border-rose-900/60 p-6 text-center cursor-default space-y-3 focus:outline-none"
        >
          <button
            type="button"
            onClick={handleClose}
            className="absolute top-3.5 right-3.5 text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 p-1 rounded-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
            aria-label="Close"
          >
            <X size={20} />
          </button>
          <div className="w-12 h-12 bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 rounded-full flex items-center justify-center mx-auto">
            <AlertCircle size={28} />
          </div>
          <h3 id="order-unavailable-title" className="text-base font-bold text-slate-900 dark:text-white">
            Product Unavailable
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            This product ({orderTargetItem.name || 'Selected product'}) is currently unavailable or has been removed from the inventory.
          </p>
          <button
            type="button"
            onClick={handleClose}
            className="w-full mt-2 py-2 bg-slate-900 hover:bg-black text-white text-xs font-bold rounded-lg cursor-pointer transition-colors"
          >
            Back to Catalog
          </button>
        </div>
      </div>
    );
  }

  if (!targetProduct || !effectiveTargetProduct) return null;

  // If user switched to a different item inside a multi-item group, resolve that item cleanly
  const activeChoiceItem =
    (chosenChoiceItemId && chosenChoiceItemId !== targetProduct.id
      ? groupClothingChoices.find((c) => c.item.id === chosenChoiceItemId)?.item
      : null) || null;
  const activeProduct = activeChoiceItem || targetProduct;
  const activeEffectiveProduct = activeChoiceItem ? activeChoiceItem : effectiveTargetProduct;

  const displayName = activeChoiceItem
    ? activeChoiceItem.name
    : (orderTargetItem?.name || targetProduct.name);
  const finalImage = chosenImage || designatedCover;

  const availableSizes =
    activeProduct.availableSizes && activeProduct.availableSizes.length > 0
      ? activeProduct.availableSizes
      : defaultSizesFor(itemCategoryId(activeProduct));

  const resolvedSizeChart = resolveProductSizeChart(
    activeProduct,
    getCategoryById(itemCategoryId(activeProduct))?.name
  );

  const activePriceInfo = getPriceInfo(activeEffectiveProduct);
  const currentUnitPrice = isCustomBundle
    ? customBundleParts.reduce(
        (sum, part) => sum + getPriceInfo({ ...activeProduct, id: undefined, price: part.price }).price,
        0
      )
    : activePriceInfo.price;
  const bundleOriginalUnitPrice = isCustomBundle
    ? customBundleParts.reduce((sum, part) => sum + (Number(part.price) || 0), 0)
    : activeEffectiveProduct.price;
  const bundleSaleSavingsUnit = isCustomBundle
    ? Math.max(0, bundleOriginalUnitPrice - currentUnitPrice)
    : activePriceInfo.savings;
  const saleLiveNow = categorySaleLive(settings.categorySale, saleNow);
  const saleEndingSoon = categorySaleEndingSoon(settings.categorySale, saleNow);
  const saleTimeLeft = saleLiveNow && settings.categorySale?.endsAt ? Math.max(0, settings.categorySale.endsAt - saleNow) : 0;
  const stockLimit = effectiveStockLimit(activeProduct, settings.categorySale, saleNow);
  const safeQuantity = stockLimit !== null && stockLimit > 0 ? Math.min(quantity, stockLimit) : quantity;
  const currentSubtotal = currentUnitPrice * safeQuantity;
  const saleSavingsTotal = isCustomBundle
    ? bundleSaleSavingsUnit * safeQuantity
    : activePriceInfo.onSale
    ? activePriceInfo.savings * safeQuantity
    : 0;
  const baseDeliveryFee = deliveryFeeOf(settings);
  const appliedDiscountAmount = !isCustomBundle && appliedPromo ? Math.min(currentSubtotal, appliedPromo.promoDiscount) : 0;
  const effectiveDeliveryFee = !isCustomBundle && appliedPromo?.freeDelivery ? 0 : baseDeliveryFee;
  const totalPayable = Math.max(0, currentSubtotal - appliedDiscountAmount) + effectiveDeliveryFee;
  const totalSavingsAll = saleSavingsTotal + appliedDiscountAmount;

  const applyPromoCode = async (rawCode: string, prodId: string, qty: number) => {
    const clean = rawCode.trim().toUpperCase();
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
    setPromoChecking(true);
    setPromoError('');
    const res = await checkPromoCode(clean, {
      productId: prodId,
      ...(orderTargetItem?.comboPartId ? { comboPartId: orderTargetItem.comboPartId } : {}),
      quantity: qty
    });
    setPromoChecking(false);
    if (!res.ok || !res.code) {
      setAppliedPromo(null);
      setPromoError(res.reason || 'That promo code cannot be applied to this order.');
      setPromoErrorShakeTick((t) => t + 1);
      return;
    }
    setAppliedPromo({
      code: res.code,
      label: res.label || res.code,
      promoDiscount: Math.max(0, Number(res.promoDiscount) || 0),
      freeDelivery: Boolean(res.freeDelivery),
      subtotalPrice: currentUnitPrice * qty,
      productId: prodId
    });
    setPromoInput(res.code);
    setPromoError('');
    setPromoCelebrateTick((t) => t + 1);
  };

  const handleAddToBag = () => {
    if (addedToBagFeedback) return;
    if (!currentCustomer || !isCustomerAuthenticated || isActiveOwner) {
      setOrderTargetItem(null);
      if (!isActiveOwner) setIsCustomerAuthOpen(true);
      return;
    }
    if (!activeProduct || activeProduct.isOutOfStock || (stockLimit !== null && stockLimit <= 0)) {
      return;
    }
    const orderQty = stockLimit !== null && stockLimit > 0 ? Math.min(quantity, stockLimit) : quantity;
    const previewRect = previewBoxRef.current?.getBoundingClientRect();

    const result = isCustomBundle
      ? addManyToBag(
          customBundleParts.map((part) => {
            const pName = part.name?.trim() || 'Piece';
            return {
              productId: activeProduct.id,
              name: `${activeProduct.name} — ${pName}`,
              imageUrl: part.imageUrl,
              unitPrice: Number(part.price) || 0,
              quantity: orderQty,
              selectedSize,
              category: activeProduct.category,
              comboPartId: part.id,
              comboPartName: pName
            };
          })
        )
      : addToBag({
          productId: activeProduct.id,
          name: displayName,
          imageUrl: finalImage,
          unitPrice: activeEffectiveProduct.price,
          quantity: orderQty,
          selectedSize,
          category: activeProduct.category,
          ...(orderTargetItem?.comboPartId
            ? { comboPartId: orderTargetItem.comboPartId, comboPartName: orderTargetItem.comboPartName }
            : {})
        });

    if (result.addedUnits > 0 && previewRect && finalImage) {
      dispatchFlyToBag({
        imageUrl: finalImage,
        fromRect: {
          left: previewRect.left,
          top: previewRect.top,
          width: previewRect.width,
          height: previewRect.height
        }
      });
    }

    pushCraftToast({
      title: result.capped ? 'Bag limit reached' : 'Added to bag',
      message: `${displayName} · ${result.totalCount} ${result.totalCount === 1 ? 'item' : 'items'} in bag`,
      tone: result.capped ? 'warning' : 'success',
      durationMs: 2600
    });

    if (result.addedUnits > 0) {
      setAddedToBagFeedback(true);
      const motionDisabled =
        prefersReducedMotionNow() ||
        isAnimationClassDisabled(settings, 'np-add-bag-liquid-bounce', 'flyToBag');
      bagCloseTimerRef.current = window.setTimeout(() => {
        bagCloseTimerRef.current = null;
        setAddedToBagFeedback(false);
        setOrderTargetItem(null);
      }, motionDisabled ? 200 : 600);
      return;
    }

    setOrderTargetItem(null);
  };

  const handleConfirmOrder = () => {
    if (activeProduct?.isOutOfStock || (stockLimit !== null && stockLimit <= 0)) {
      return;
    }
    const orderQty = stockLimit !== null && stockLimit > 0 ? Math.min(quantity, stockLimit) : quantity;
    if (orderQty !== quantity) {
      setQuantity(orderQty);
    }
    if (!currentCustomer) {
      setIsCustomerAuthOpen(true);
      return;
    }

    const previewRect = previewBoxRef.current?.getBoundingClientRect();

    const res = isCustomBundle
      ? placeOrder(
          customBundleParts.map((part) => {
            const pName = part.name?.trim() || 'Piece';
            return {
              productId: activeProduct.id,
              name: `${activeProduct.name} — ${pName}`,
              imageUrl: part.imageUrl,
              price: Number(part.price) || 0,
              quantity: orderQty,
              selectedSize,
              category: activeProduct.category,
              comboPartId: part.id,
              comboPartName: pName
            };
          })
        )
      : placeOrder(
          {
            productId: activeProduct.id,
            name: displayName,
            imageUrl: finalImage,
            price: activeEffectiveProduct.price,
            quantity: orderQty,
            selectedSize,
            category: activeProduct.category,
            ...(orderTargetItem?.comboPartId ? { comboPartId: orderTargetItem.comboPartId, comboPartName: orderTargetItem.comboPartName } : {})
          },
          appliedPromo
            ? {
                promoCode: appliedPromo.code,
                promoDiscount: appliedDiscountAmount,
                promoFreeDelivery: appliedPromo.freeDelivery,
                subtotalPrice: currentSubtotal
              }
            : undefined
        );

    if (res.success) {
      if (previewRect) {
        dispatchFlyToBag({
          imageUrl: finalImage,
          fromRect: {
            left: previewRect.left,
            top: previewRect.top,
            width: previewRect.width,
            height: previewRect.height
          }
        });
      }
      setOrderPlacedSuccess(true);
      setCreatedOrderId(res.orderId || null);
      setAssignedToken(res.token || null);
    }
  };

  return (
    <div
      onClick={handleClose}
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-4 animate-in fade-in duration-150 cursor-pointer overflow-y-auto ${sheet.backdropFullScreenClass}`}
    >
      <div
        ref={sheet.sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-confirm-modal-title"
        style={originStyle ? { ...originStyle, ...(sheet.sheetStyle || {}) } : sheet.sheetStyle}
        onClick={(e) => e.stopPropagation()}
        className={`np-modal-origin-in relative w-full bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col cursor-default focus:outline-none ${
          orderPlacedSuccess ? 'max-w-[340px] sm:max-w-sm max-h-[82vh]' : 'max-w-md max-h-[92vh]'
        } ${sheet.dialogFullScreenClass}`}
      >
        <SheetGrabHandle
          isFullScreen={sheet.isFullScreen}
          onToggleFullScreen={sheet.toggleFullScreen}
          gestureHint={sheet.gestureHint}
        />
        <div className="absolute top-2.5 right-2.5 z-20 flex items-center gap-1">
          <SheetFullScreenButton
            isFullScreen={sheet.isFullScreen}
            onToggle={sheet.toggleFullScreen}
            className="!w-7 !h-7"
          />
          <button
            type="button"
            onClick={handleClose}
            className="text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 p-1 rounded-md cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {isActiveOwner ? (
          /* Owner Viewing Gate */
          <div className="text-center p-5 py-6 space-y-3 overflow-y-auto flex-1 min-h-0">
            <div className="w-12 h-12 bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 rounded-full flex items-center justify-center mx-auto">
              <Crown size={24} aria-hidden="true" />
            </div>
            <h3 id="order-confirm-modal-title" className="text-base font-bold text-slate-900 dark:text-white">
              Owner Mode Active
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              The order section is exclusively for customers who log in through Customer. As the store owner, you cannot place orders.
            </p>
            <p className="text-xs text-slate-500">
              You can edit this item's text, price, and sizes, or customize the global card colors.
            </p>
            <div className="pt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  const itemToEdit = activeProduct;
                  handleClose();
                  setEditingItem(itemToEdit);
                }}
                className="w-full py-2.5 bg-slate-900 hover:bg-black text-white text-xs font-bold rounded-lg cursor-pointer transition-colors flex items-center justify-center gap-1.5"
              >
                <Pencil size={14} aria-hidden="true" />
                <span>Edit Product Details</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  handleClose();
                  setIsStoreCustomizerOpen(true);
                }}
                className="w-full py-2.5 bg-amber-500 hover:bg-amber-600 text-slate-900 text-xs font-bold rounded-lg cursor-pointer transition-colors flex items-center justify-center gap-1.5"
              >
                <Palette size={14} aria-hidden="true" />
                <span>Edit Colors &amp; Text (All Cards)</span>
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="w-full py-1.5 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : orderPlacedSuccess ? (
          /* Compact Order Success View */
          <div
            className="p-4 space-y-3 overflow-y-auto flex-1 min-h-0"
            onAnimationEnd={(e) => {
              const el = e.target;
              if (!(el instanceof HTMLElement)) return;
              if (e.animationName === 'npOrderRingExpand') {
                el.style.opacity = '0';
                el.classList.remove('np-order-ring-expand');
              } else if (e.animationName === 'npOrderConfetti') {
                el.style.opacity = '0';
                el.classList.remove('np-order-confetti');
              } else if (e.animationName === 'npOrderSealPop') {
                el.classList.remove('np-order-seal-pop');
              } else if (e.animationName === 'npOrderCardRise') {
                el.classList.remove('np-order-card-rise');
              }
            }}
          >
            {/* Compact Success Header with Custom Celebration Animation */}
            <div className="flex items-center gap-2.5 pr-6">
              <div className="relative w-10 h-10 flex items-center justify-center shrink-0">
                <span
                  aria-hidden="true"
                  className="np-order-ring-expand pointer-events-none absolute inset-0 rounded-full border-2 border-emerald-400"
                />
                {ORDER_CONFETTI.map((p, idx) => (
                  <span
                    key={idx}
                    aria-hidden="true"
                    className="np-order-confetti pointer-events-none absolute w-1.5 h-2 rounded-[1px]"
                    style={{
                      backgroundColor: p.c,
                      animationDelay: p.d,
                      ['--cx' as string]: p.cx,
                      ['--cy' as string]: p.cy,
                      ['--cr' as string]: p.cr
                    }}
                  />
                ))}
                <div className="np-order-seal-pop relative w-9 h-9 bg-emerald-600 text-white rounded-full flex items-center justify-center shadow-sm">
                  <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M5 12.5l4.5 4.5L19 7.5" className="np-order-check-draw" />
                  </svg>
                </div>
              </div>
              <div className="min-w-0 np-order-card-rise">
                <h3 id="order-confirm-modal-title" className="text-base font-extrabold text-slate-900 dark:text-white leading-tight">
                  Order Placed
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight">
                  Saved in My Orders
                </p>
              </div>
            </div>

            {/* Compact Token Row */}
            {assignedToken && (
              <div className="np-order-card-rise px-3 py-2 bg-amber-50 dark:bg-amber-950/40 rounded-xl border border-amber-300 dark:border-amber-700 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1 text-[11px] font-bold text-amber-800 dark:text-amber-300 uppercase tracking-wider">
                    <Key size={11} className="text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>Order Token</span>
                  </div>
                  <div className="text-lg font-mono font-black text-amber-900 dark:text-amber-100 tracking-widest leading-tight mt-0.5">
                    {assignedToken}
                  </div>
                </div>
                <CopyTickButton
                  text={assignedToken}
                  onCopy={copyText}
                  label="Copy"
                  copiedLabel="Copied"
                  iconSize={13}
                  title="Copy Token"
                  ariaLabel="Copy order token"
                  className="px-2.5 py-1.5 rounded-lg bg-amber-200/80 hover:bg-amber-300 dark:bg-amber-900/70 dark:hover:bg-amber-800 text-amber-900 dark:text-amber-100 text-[11px] font-bold shrink-0"
                />
              </div>
            )}

            {/* Clean Structured Order Summary */}
            <div className="np-order-card-rise rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 divide-y divide-slate-200/80 dark:divide-slate-700/70 text-xs">
              <div className="p-2.5 flex items-center gap-2.5">
                {finalImage && (
                  <img loading="lazy" decoding="async"
                    src={finalImage}
                    alt={displayName}
                    className="w-10 h-10 object-contain rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-0.5 shrink-0"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-slate-900 dark:text-white truncate">{displayName}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Size <span className="font-semibold text-emerald-600 dark:text-emerald-400">{selectedSize}</span> · Qty <span className="font-semibold text-slate-700 dark:text-slate-200 tabular-nums">{quantity}</span>
                  </p>
                </div>
              </div>

              <div className="px-2.5 py-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400 shrink-0">Customer</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200 truncate text-right">
                    {currentCustomer?.name} ({currentCustomer?.customerNumber})
                  </span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400 shrink-0">Deliver to</span>
                  <span className="font-medium text-slate-700 dark:text-slate-300 text-right leading-snug">
                    {currentCustomer?.municipality}, Ward {currentCustomer?.wardNo}, {currentCustomer?.district}
                  </span>
                </div>
                {receiptDeliveryEstimate && (
                  <div data-testid="confirm-delivery-estimate" className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400 shrink-0">Est. Delivery</span>
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400 text-right tabular-nums">
                      {receiptDeliveryEstimate.dateRangeLabel} ({receiptDeliveryEstimate.daysLabel})
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Item Price</span>
                  <span className="font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    Rs. {currentSubtotal}
                  </span>
                </div>
                {saleSavingsTotal > 0 && (
                  <div className="flex items-center justify-between gap-2 text-emerald-700 dark:text-emerald-400">
                    <span>Sale Savings</span>
                    <span className="font-bold font-mono tabular-nums">-Rs. {saleSavingsTotal}</span>
                  </div>
                )}
                {appliedPromo && appliedDiscountAmount > 0 && (
                  <div className="flex items-center justify-between gap-2 text-emerald-700 dark:text-emerald-400">
                    <span>Promo ({appliedPromo.code})</span>
                    <span className="font-bold font-mono tabular-nums">-Rs. {appliedDiscountAmount}</span>
                  </div>
                )}
                <div data-testid="confirm-delivery" className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-slate-400">Delivery</span>
                  <span className="font-semibold font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {appliedPromo?.freeDelivery
                      ? `Free (${appliedPromo.code})`
                      : effectiveDeliveryFee > 0
                      ? `Rs. ${effectiveDeliveryFee}`
                      : 'Free'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/80 dark:border-slate-700/70">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">Total Payable (COD)</span>
                  <span className="font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
                    Rs. {totalPayable}
                  </span>
                </div>
              </div>
            </div>

            {/* Compact Actions */}
            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <button
                onClick={handleClose}
                className="w-full py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold rounded-lg text-xs transition-colors cursor-pointer"
              >
                Close
              </button>
              <button
                onClick={() => {
                  handleClose();
                  setIsCustomerOrdersOpen(true);
                }}
                className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg text-xs transition-colors cursor-pointer flex items-center justify-center gap-1.5 shadow-2xs"
              >
                <ShoppingBag size={13} />
                <span>My Orders</span>
              </button>
            </div>
          </div>
        ) : (
          /* Confirm Order Form with Sticky Header, Scrollable Body, and Always-Visible Pinned Confirm Button */
          <div className="flex flex-col flex-1 min-h-0">
            {/* Fixed Modal Header */}
            <div className="px-5 pt-4 pb-2 shrink-0 border-b border-slate-100 dark:border-slate-800/80 text-center">
              <h3 id="order-confirm-modal-title" className="text-base sm:text-lg font-bold text-slate-900 dark:text-white pr-6">
                Confirm Your Order
              </h3>
            </div>

            {/* Scrollable Product & Options Area */}
            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 flex flex-col items-center">
              {/* Product display in middle of box */}
              <div ref={previewBoxRef} className="w-28 h-32 sm:w-32 sm:h-40 shrink-0 bg-slate-100 dark:bg-slate-800 rounded-lg p-2 flex items-center justify-center mb-2 border border-slate-200 dark:border-slate-700 overflow-hidden">
                {finalImage ? (
                  <img loading="lazy" decoding="async"
                    src={finalImage}
                    alt={displayName}
                    className="max-h-full max-w-full object-contain"
                    onError={(e) => {
                      (e.target as HTMLImageElement).style.opacity = '0.4';
                    }}
                  />
                ) : (
                  <div className="text-xs text-slate-400 text-center p-2">
                    {displayName}
                  </div>
                )}
              </div>

              {/* Thumbnail switcher if multiple clothes exist in this group */}
              {groupClothingChoices.length > 1 && (
                <div className="w-full my-1 shrink-0 flex flex-col items-center">
                  <span className="text-[11px] uppercase font-bold text-slate-400 dark:text-slate-500 mb-1">
                    Clothes in this group ({groupClothingChoices.length}) · Tap to switch choice:
                  </span>
                  <div className="flex items-center gap-1.5 overflow-x-auto max-w-full py-1 px-2 no-scrollbar">
                    {groupClothingChoices.map((choice) => {
                      const isSelected = (finalImage || '').trim() === (choice.imageUrl || '').trim();
                      return (
                        <button
                          key={choice.id}
                          type="button"
                          onClick={() => {
                            setChosenImage(choice.imageUrl);
                            setChosenChoiceItemId(choice.item.id);
                            const nextSizes =
                              choice.item.availableSizes && choice.item.availableSizes.length > 0
                                ? choice.item.availableSizes
                                : defaultSizesFor(itemCategoryId(choice.item));
                            if (!nextSizes.includes(selectedSize)) {
                              setSelectedSize(nextSizes[0] || 'Free Size');
                            }
                            if (appliedPromo && choice.item.id !== appliedPromo.productId) {
                              void applyPromoCode(appliedPromo.code, choice.item.id, quantity);
                            }
                          }}
                          className={`relative w-11 h-13 rounded-lg overflow-hidden border-2 transition-all p-0.5 shrink-0 bg-white dark:bg-slate-800 cursor-pointer ${
                            isSelected
                              ? 'border-[#009b86] ring-2 ring-[#009b86]/40 scale-105 shadow-sm'
                              : 'border-slate-200 dark:border-slate-700 opacity-60 hover:opacity-100'
                          }`}
                          title={choice.name}
                        >
                          <img loading="lazy" decoding="async" src={choice.imageUrl} alt={choice.name} className="w-full h-full object-contain" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Product Title and Price */}
              <p className="font-bold text-sm text-slate-900 dark:text-white text-center mt-0.5">
                {displayName}
              </p>

              {/* Itemized preview when customer picked 2+ pieces from a combo */}
              {isCustomBundle && (
                <div className="w-full mt-2 mb-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/50 divide-y divide-slate-200/70 dark:divide-slate-700/70 overflow-hidden">
                  {customBundleParts.map((part, idx) => {
                    const pInfo = getPriceInfo({ ...activeProduct, id: undefined, price: part.price });
                    return (
                      <div key={part.id || idx} className="px-2.5 py-2 flex items-center gap-2.5">
                        <img
                          src={part.imageUrl}
                          alt={part.name || `Piece ${idx + 1}`}
                          referrerPolicy="no-referrer"
                          className="w-9 h-9 rounded-lg object-contain bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shrink-0 p-0.5"
                        />
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate flex-1">
                          {part.name || `Piece ${idx + 1}`}
                        </span>
                        <span className="text-xs font-mono font-bold tabular-nums text-slate-900 dark:text-white shrink-0">
                          Rs. {(pInfo.price * safeQuantity).toLocaleString()}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {activePriceInfo.onSale || (isCustomBundle && bundleSaleSavingsUnit > 0) ? (
                <div className="flex flex-col items-center mt-1">
                  <div className="flex items-center gap-1.5 flex-wrap justify-center">
                    <p className="text-base font-mono-price font-black text-red-600 dark:text-red-400 tabular-nums">
                      RS. {currentSubtotal}|-
                    </p>
                    {!isCustomBundle && (
                      <span className="bg-red-600 text-white font-black text-[11px] px-1.5 py-0.5 rounded shadow-xs font-mono tabular-nums">
                        {activePriceInfo.percentOff}%° OFF
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 mt-0.5 flex-wrap justify-center">
                    <span className="text-xs font-mono line-through text-slate-400 dark:text-slate-500 tabular-nums">
                      RS. {bundleOriginalUnitPrice * safeQuantity}|-
                    </span>
                    {saleSavingsTotal > 0 && (
                      <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        You save Rs. {saleSavingsTotal}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-base font-mono-price font-extrabold text-[#ef4444] mt-0.5">
                  RS. {currentSubtotal}|-
                </p>
              )}

              {/* Size Selector Chips */}
              <div className={`w-full my-2.5 ${isCombo(activeProduct) ? 'hidden' : ''}`}> {/* combos have no sizes */}
                <div className="flex items-center justify-center gap-2.5 mb-1.5">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Select Your Size:
                  </span>
                  {resolvedSizeChart && (
                    <button
                      type="button"
                      onClick={() => setShowChart(true)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-indigo-200/80 dark:border-indigo-800/80 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Ruler size={12} aria-hidden="true" />
                      <span>Size Guide</span>
                    </button>
                  )}
                </div>
                {showChart && resolvedSizeChart && (
                  <SizeChartModal
                    title={displayName}
                    chart={resolvedSizeChart.chart}
                    highlight={selectedSize}
                    audience={resolvedSizeChart.audience}
                    audienceLabel={resolvedSizeChart.audienceLabel}
                    garmentType={resolvedSizeChart.garmentType}
                    garmentLabel={resolvedSizeChart.garmentLabel}
                    isAuto={resolvedSizeChart.isAuto}
                    availableSizes={availableSizes}
                    onSelectSize={(sz) => {
                      setSelectedSize(sz);
                      setShowChart(false);
                    }}
                    onClose={() => setShowChart(false)}
                  />
                )}
                <div className="flex flex-wrap justify-center gap-1.5" role="group" aria-label="Select your size">
                  {availableSizes.map((sz) => {
                    const isSelected = selectedSize === sz;
                    return (
                      <button
                        key={sz}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => {
                          setSelectedSize(sz);
                          setSizePopTick((t) => t + 1);
                        }}
                        className={`relative min-h-9 min-w-10 px-3 py-1.5 text-xs font-bold rounded-lg border transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                          isSelected
                            ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 border-slate-900 dark:border-white shadow-xs np-size-chip-pop'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {isSelected && sizePopTick > 0 && (
                          <span
                            key={`sz-ring-${sz}-${sizePopTick}`}
                            aria-hidden="true"
                            className="np-size-ink-ring text-slate-900 dark:text-white"
                          />
                        )}
                        {sz}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Quantity Controls (#18 Liquid Stepper + #2 Rolling Number) */}
              <div className="flex flex-col items-center gap-1 my-1.5 shrink-0">
                <div className="np-bag-stepper-morph flex items-center gap-3 bg-slate-100 dark:bg-slate-800 pl-3.5 pr-1.5 py-1 rounded-full text-xs">
                  <span className="text-slate-600 dark:text-slate-300 font-semibold">Quantity</span>
                  <button
                    type="button"
                    aria-label="Decrease quantity"
                    disabled={safeQuantity <= 1}
                    onClick={() => {
                      const nextQ = Math.max(1, safeQuantity - 1);
                      setQuantity(nextQ);
                      if (appliedPromo && nextQ !== safeQuantity) {
                        void applyPromoCode(appliedPromo.code, activeProduct.id, nextQ);
                      }
                    }}
                    className="w-9 h-9 rounded-full bg-white dark:bg-slate-700 flex items-center justify-center font-bold text-sm text-slate-700 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-600 cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    −
                  </button>
                  <span className="font-bold text-sm font-mono tabular-nums min-w-6 text-center text-slate-900 dark:text-white" aria-live="polite">
                    <RollingNumber value={safeQuantity} />
                  </span>
                  <button
                    type="button"
                    aria-label="Increase quantity"
                    disabled={Boolean(activeProduct?.isOutOfStock) || (stockLimit !== null && safeQuantity >= stockLimit)}
                    onClick={() => {
                      const nextQ = stockLimit !== null ? Math.min(stockLimit, safeQuantity + 1) : safeQuantity + 1;
                      setQuantity(nextQ);
                      if (appliedPromo && nextQ !== safeQuantity) {
                        void applyPromoCode(appliedPromo.code, activeProduct.id, nextQ);
                      }
                    }}
                    className="w-9 h-9 rounded-full bg-white dark:bg-slate-700 flex items-center justify-center font-bold text-sm text-slate-700 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-600 cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  >
                    +
                  </button>
                </div>
                {stockLimit !== null && stockLimit > 0 && (
                  <span
                    className={`text-[11px] font-semibold tabular-nums ${
                      stockLimit <= 3 || safeQuantity >= stockLimit
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {safeQuantity >= stockLimit
                      ? `Max available reached (${stockLimit} left in stock)`
                      : `Only ${stockLimit} left in stock`}
                  </span>
                )}
              </div>

              {/* Promo Code (#19 Golden Shimmer Sweep + Confetti / Error Shake Pair) & Cash on Delivery Breakdown */}
              {!activeProduct?.isOutOfStock && !isCustomBundle && (
                <div className="w-full mt-2 space-y-2 shrink-0">
                  {appliedPromo ? (
                    <div
                      key={`promo-ok-${promoCelebrateTick}`}
                      className={`relative px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/35 flex items-center justify-between gap-2 text-xs ${
                        promoCelebrateTick > 0 ? 'np-promo-shimmer-sweep' : ''
                      }`}
                    >
                      {promoCelebrateTick > 0 &&
                        [
                          { tx: '-26px', ty: '-18px', c: '#f59e0b', d: '0ms' },
                          { tx: '24px', ty: '-22px', c: '#10b981', d: '30ms' },
                          { tx: '-34px', ty: '6px', c: '#38bdf8', d: '50ms' },
                          { tx: '34px', ty: '8px', c: '#fbbf24', d: '40ms' },
                          { tx: '0px', ty: '-24px', c: '#34d399', d: '20ms' }
                        ].map((dot, idx) => (
                          <span
                            key={`pdot-${promoCelebrateTick}-${idx}`}
                            aria-hidden="true"
                            className="np-promo-confetti-dot left-1/2 top-1/2"
                            style={{
                              backgroundColor: dot.c,
                              animationDelay: dot.d,
                              ['--tx' as string]: dot.tx,
                              ['--ty' as string]: dot.ty
                            }}
                          />
                        ))}
                      <div className="flex items-center gap-1.5 min-w-0">
                        <TicketPercent size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span className="font-mono font-bold text-emerald-900 dark:text-emerald-200 truncate">
                          {appliedPromo.code}
                        </span>
                        <span aria-hidden="true" className="text-emerald-500">·</span>
                        <span className="text-emerald-700 dark:text-emerald-300 font-semibold truncate">
                          {appliedPromo.label}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAppliedPromo(null);
                          setPromoError('');
                        }}
                        className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-rose-600 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Remove
                      </button>
                    </div>
                  ) : promoOpen ? (
                    <div className="space-y-1.5">
                      <div
                        key={`promo-row-${promoErrorShakeTick}`}
                        className={`flex items-center gap-1.5 ${promoError && promoErrorShakeTick > 0 ? 'np-owner-error-shake' : ''}`}
                      >
                        <input
                          type="text"
                          value={promoInput}
                          onChange={(e) => {
                            setPromoInput(e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''));
                            if (promoError) setPromoError('');
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void applyPromoCode(promoInput, activeProduct.id, quantity);
                            }
                          }}
                          placeholder="Enter promo code"
                          maxLength={24}
                          data-testid="checkout-promo-input"
                          className={`flex-1 min-w-0 min-h-10 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border text-xs font-mono font-bold uppercase text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 ${
                            promoError
                              ? 'border-rose-400 dark:border-rose-600 focus:ring-rose-500'
                              : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-500'
                          }`}
                        />
                        <button
                          type="button"
                          disabled={promoChecking}
                          onClick={() => void applyPromoCode(promoInput, activeProduct.id, quantity)}
                          data-testid="checkout-promo-apply"
                          className="min-h-10 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-black dark:bg-white dark:text-slate-900 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                        >
                          {promoChecking ? 'Checking...' : 'Apply'}
                        </button>
                      </div>
                      {promoError && (
                        <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400" role="alert">
                          {promoError}
                        </p>
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPromoOpen(true)}
                      data-testid="checkout-promo-toggle"
                      className="w-full min-h-9 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <TicketPercent size={14} className="text-emerald-600 dark:text-emerald-400" />
                      <span>Have a promo code?</span>
                    </button>
                  )}

                  {/* Sale Savings & Live Countdown Checkout Banner */}
                  {saleSavingsTotal > 0 && (
                    <div
                      data-testid="checkout-sale-banner"
                      className={`px-3 py-2 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${
                        saleEndingSoon
                          ? 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-100'
                          : 'bg-emerald-50/80 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/80 text-emerald-900 dark:text-emerald-100'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5 font-bold tabular-nums">
                        <Tag size={13} className={saleEndingSoon ? 'text-amber-600 dark:text-amber-400 shrink-0' : 'text-emerald-600 dark:text-emerald-400 shrink-0'} />
                        <span>You save Rs. {totalSavingsAll} on this order</span>
                      </span>
                      {saleTimeLeft > 0 && (
                        <span className="inline-flex items-center gap-1 font-mono font-bold text-[11px] tabular-nums">
                          <Timer size={12} className="shrink-0" />
                          <span>{saleEndingSoon ? 'Ending soon · ' : 'Sale ends in '}{formatSaleCountdown(saleTimeLeft)}</span>
                        </span>
                      )}
                    </div>
                  )}

                  {/* Saved Delivery Address Preview before Order Confirmation */}
                  {currentCustomer && (() => {
                    const hasFullAddress = Boolean(
                      currentCustomer.district?.trim() &&
                        currentCustomer.municipality?.trim() &&
                        currentCustomer.phone?.trim()
                    );
                    const addressParts = [
                      currentCustomer.place?.trim(),
                      currentCustomer.municipality?.trim(),
                      currentCustomer.wardNo ? `Ward ${currentCustomer.wardNo}` : '',
                      currentCustomer.district?.trim()
                    ].filter(Boolean);
                    return (
                      <div
                        data-testid="checkout-address-preview"
                        className={`px-3 py-2 rounded-xl border text-xs ${
                          hasFullAddress
                            ? 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40'
                            : 'border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/35'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2 min-w-0">
                            {hasFullAddress ? (
                              <MapPin size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                            ) : (
                              <AlertCircle size={14} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-slate-900 dark:text-white truncate">
                                  {currentCustomer.name || 'Customer'}
                                </span>
                                {currentCustomer.phone && (
                                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                                    · {currentCustomer.phone}
                                  </span>
                                )}
                              </div>
                              {hasFullAddress ? (
                                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug mt-0.5">
                                  {addressParts.join(', ')}
                                </p>
                              ) : (
                                <p className="text-[11px] font-medium text-amber-800 dark:text-amber-200 leading-snug mt-0.5">
                                  Delivery address incomplete — tap Edit to add your district, ward &amp; phone.
                                </p>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              requestEditProfileIntent({ tab: 'edit' });
                              setIsEditProfileOpen(true);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                          >
                            <Pencil size={11} aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Clear COD Pricing Summary */}
                  <div className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2 text-slate-600 dark:text-slate-300">
                      <span>Items Subtotal</span>
                      <span className="font-mono font-semibold tabular-nums">Rs. {currentSubtotal}</span>
                    </div>
                    {saleSavingsTotal > 0 && (
                      <div className="flex items-center justify-between gap-2 text-emerald-700 dark:text-emerald-400">
                        <span>Sale Discount</span>
                        <span className="font-mono font-bold tabular-nums">-Rs. {saleSavingsTotal}</span>
                      </div>
                    )}
                    {appliedPromo && appliedDiscountAmount > 0 && (
                      <div className="flex items-center justify-between gap-2 text-emerald-700 dark:text-emerald-400">
                        <span>Promo ({appliedPromo.code})</span>
                        <span className="font-mono font-bold tabular-nums">-Rs. {appliedDiscountAmount}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 text-slate-600 dark:text-slate-300">
                      <span>Delivery</span>
                      <span className="font-mono font-semibold tabular-nums">
                        {appliedPromo?.freeDelivery
                          ? 'Free (Promo)'
                          : effectiveDeliveryFee > 0
                          ? `Rs. ${effectiveDeliveryFee}`
                          : 'Free'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/80 dark:border-slate-700/70 text-slate-900 dark:text-white font-bold">
                      <span>Cash on Delivery Total</span>
                      <span className="font-mono tabular-nums" data-testid="checkout-cod-total">
                        <RollingNumber value={totalPayable} prefix="Rs. " />
                      </span>
                    </div>
                    {totalSavingsAll > 0 && appliedDiscountAmount > 0 && (
                      <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                        <span>Total Saved</span>
                        <span className="font-mono tabular-nums">Rs. {totalSavingsAll}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Estimated Delivery Date Range by Selected Nepal District */}
              {!activeProduct?.isOutOfStock && deliveryEstimate && (
                <div
                  data-testid="checkout-delivery-estimate"
                  className="w-full mt-2.5 px-3 py-2.5 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/55 dark:bg-emerald-950/25 text-xs space-y-2 shrink-0"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Truck size={14} className="text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                      <span className="font-bold text-slate-900 dark:text-white">Estimated Delivery</span>
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-md whitespace-nowrap ${
                        deliveryEstimate.isExpress
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {deliveryEstimate.zoneLabel}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Calendar size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                      <span
                        data-testid="checkout-delivery-estimate-range"
                        className="font-extrabold text-slate-900 dark:text-white tabular-nums"
                      >
                        {deliveryEstimate.dateRangeLabel}
                      </span>
                      <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        ({deliveryEstimate.daysLabel})
                      </span>
                    </div>
                    <label className="sr-only" htmlFor="checkout-delivery-district-select">
                      Select Nepal district for delivery estimate
                    </label>
                    <select
                      id="checkout-delivery-district-select"
                      data-testid="checkout-delivery-district-select"
                      value={selectedDeliveryDistrict}
                      onChange={(e) => setSelectedDeliveryDistrict(e.target.value)}
                      className="max-w-[148px] min-h-8 px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-800 dark:text-slate-100 cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    >
                      {DISTRICT_NAMES.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>

                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                    {deliveryEstimate.district}
                    {deliveryEstimate.province ? `, ${deliveryEstimate.province} Province` : ''}
                    {currentCustomer?.district?.trim() &&
                    currentCustomer.district.trim().toLowerCase() !== deliveryEstimate.district.toLowerCase()
                      ? ` · Previewing ETA (saved address: ${currentCustomer.district.trim()})`
                      : ' · Dispatched from Kathmandu (excl. Saturday)'}
                  </p>
                </div>
              )}

              {/* Optional exact delivery pin preview card */}
              {!activeProduct?.isOutOfStock && (
                <div className="w-full mt-2.5 shrink-0">
                  <DeliveryPinCard
                    pin={currentCustomer?.pin}
                    place={currentCustomer?.place}
                    pinBusy={pinBusy}
                    pinError={pinError}
                    onPickOnMap={() => {
                      setPinError('');
                      setPinPickerOpen(true);
                    }}
                    onUseGps={sharePin}
                    onRemove={removePin}
                  />
                </div>
              )}
            </div>

            {/* Pinned Confirm Order Footer (always visible regardless of group image count or viewport height) */}
            <div className="shrink-0 px-5 pb-4 pt-2.5 border-t border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900">
              {activeProduct?.isOutOfStock ? (
                <div className="w-full py-2.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 font-bold text-xs rounded-xl flex items-center justify-center gap-2">
                  <span>This item is currently Out of Stock</span>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="add-to-bag-btn"
                    onClick={handleAddToBag}
                    className={`relative overflow-hidden shrink-0 min-h-11 px-3.5 sm:px-4 font-bold text-xs sm:text-sm rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 whitespace-nowrap ${
                      addedToBagFeedback
                        ? 'bg-emerald-600 text-white border border-emerald-600 np-add-bag-liquid-bounce'
                        : 'bg-white dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-slate-700 text-[#1d6eed] dark:text-blue-400 border border-[#1d6eed]/40 dark:border-blue-500/40'
                    }`}
                  >
                    {addedToBagFeedback && <span aria-hidden="true" className="np-add-bag-liquid-sheen" />}
                    {addedToBagFeedback ? (
                      <Check size={15} aria-hidden="true" className="relative z-10 shrink-0 np-add-bag-icon-liquid" />
                    ) : (
                      <ShoppingBag size={15} aria-hidden="true" className="relative z-10 shrink-0" />
                    )}
                    <span className="relative z-10 inline-grid place-items-center">
                      <span className={`col-start-1 row-start-1 ${addedToBagFeedback ? 'invisible' : ''}`}>Add to Bag</span>
                      <span className={`col-start-1 row-start-1 ${addedToBagFeedback ? '' : 'invisible'}`}>Added</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="confirm-order-btn"
                    onClick={handleConfirmOrder}
                    className="flex-1 min-w-0 min-h-11 px-3 sm:px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs sm:text-sm rounded-xl shadow transition-colors flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900 whitespace-nowrap"
                  >
                    <span>Confirm Order</span>
                    <span aria-hidden="true" className="opacity-70">·</span>
                    <span className="font-mono tabular-nums shrink-0">
                      <RollingNumber value={totalPayable} prefix="Rs. " />
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      <PinPickerModal
        open={pinPickerOpen}
        initialPin={currentCustomer?.pin || null}
        initialPlace={currentCustomer?.place}
        district={currentCustomer?.district}
        onSave={(pin, landmarkNote) =>
          updateCustomerProfile({
            pin,
            ...(landmarkNote !== undefined ? { place: landmarkNote } : {})
          })
        }
        onClose={() => setPinPickerOpen(false)}
      />
    </div>
  );
};
