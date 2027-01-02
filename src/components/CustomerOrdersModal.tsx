import { CustomerAvatar } from './ProfilePhoto';
import React, { useEffect, useMemo, useState } from 'react';
import { groupOrdersIntoBatches, summarizeBatchPayment } from '../utils/orderBatch';
import { orderStatusInfo, isOpenOrderStatus } from '../utils/orderStatus';
import { useCenteredCategoryNav } from '../hooks/useCenteredCategoryNav';
import { useStore } from '../context/StoreContext';
import { queuePendingFeedbackOpen } from '../utils/authSessionToken';
import type { ProductItem } from '../types/store';
import TrackDelivery from './TrackDelivery';
import ShareMyLocation from './ShareMyLocation';
import DeliveryPinCard from './DeliveryPinCard';
import PinPickerModal from './PinPickerModal';
import { requestEditProfileIntent } from './EditProfileModal';
import { askForLocationButton } from '../utils/locationNeeded';
import { OrderPayBox } from '../payments/OrderPayBox'; // [payments]
import { DeliveryProgressBar } from './DeliveryProgressBar';
import { useSheetSwipeGesture } from '../hooks/useSheetSwipeGesture';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { SheetGrabHandle, SheetFullScreenButton } from './SheetGrabHandle';
import {
  X,
  Package,
  CheckCircle2,
  Clock,
  MapPin,
  ShoppingBag,
  ArrowRight,
  Key,
  Truck,
  Phone,
  Bell,
  HeartCrack,
  Star,
  MessageSquare,
  RotateCcw,
  Pencil,
  ZoomIn
} from 'lucide-react';
import { useFeedbackSummary, useMyProductRatings } from './ProductFeedback';
import {
  getNotificationPermission,
  requestNotificationPermission,
  isNotificationSupported
} from '../utils/orderNotifications';
import { acquireSheetDepth } from '../utils/craftMotion';
import {
  AccordionChevron,
  CopyTickButton,
  MagneticSegmentedControl,
  RollingNumber,
  SmoothAccordion
} from './CraftMotionPrimitives';
import { getBagTotalCount, useShoppingBag } from '../utils/shoppingBag';
import { usePendingOrderOutbox } from '../utils/pendingOrderQueue';
import { ShoppingBagTab } from './ShoppingBagTab';

type BagTab = 'bag' | 'pending' | 'completed' | 'cancelled' | 'all';

const PAY_METHOD_LABEL: Record<string, string> = {
  esewa: 'eSewa',
  khalti: 'Khalti'
};

const formatOrderDate = (iso?: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const datePart = d.toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' })
  });
  const timePart = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `${datePart} · ${timePart}`;
};

const isActiveStatus = (status: string): boolean => isOpenOrderStatus(status);

export const CustomerOrdersModal: React.FC = () => {
  const {
    isCustomerOrdersOpen,
    setIsCustomerOrdersOpen,
    customerOrders,
    currentCustomer,
    groups,
    isCustomerAuthOpen,
    setIsCustomerAuthOpen,
    isEditProfileOpen,
    setIsEditProfileOpen,
    setZoomedImage,
    setOrderTargetItem,
    cancelOrder,
    cancelOrderItem,
    cancelAllOrders,
    batchUpdateOrderStatus,
    setCurrentScreen,
    openCustomerChat,
    canCustomerDirectChat,
    directChatThread,
    chatUnreadCount,
    updateCustomerProfile
  } = useStore();

  const bagEntries = useShoppingBag();
  const bagUnitCount = getBagTotalCount(bagEntries);

  const [viewFilter, setViewFilter] = useState<BagTab>(bagUnitCount > 0 ? 'bag' : 'all');
  const [tabDrift, setTabDrift] = useState<'left' | 'right'>('right');
  const [tabDriftTick, setTabDriftTick] = useState(0);
  const [orderPinPickerOpen, setOrderPinPickerOpen] = useState(false);
  const [orderPinBusy, setOrderPinBusy] = useState(false);
  const [orderPinError, setOrderPinError] = useState('');

  const handleOrderGpsPin = () => {
    setOrderPinError('');
    if (!navigator.geolocation) {
      setOrderPinError('This browser cannot read GPS location.');
      return;
    }
    setOrderPinBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const res = await updateCustomerProfile({
          pin: {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            at: new Date().toISOString()
          }
        });
        setOrderPinBusy(false);
        if (!res.ok) setOrderPinError(res.error || 'Could not update your delivery pin.');
      },
      (err) => {
        setOrderPinBusy(false);
        if (err.code === 1) askForLocationButton();
        setOrderPinError(
          err.code === 1
            ? 'Location is blocked in browser settings. Use Pick on Map instead.'
            : 'Could not read GPS signal. Try Pick on Map or step near a window.'
        );
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };
  const { containerRef: tabsNavRef } = useCenteredCategoryNav<HTMLDivElement>({
    activeKey: isCustomerOrdersOpen ? viewFilter : null
  });
  const [expandedBatchKeys, setExpandedBatchKeys] = useState<Record<string, boolean>>({});
  const [confirmCancelAll, setConfirmCancelAll] = useState(false);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [confirmCancelItem, setConfirmCancelItem] = useState<{ orderId: string; itemIndex: number } | null>(null);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission()
  );

  useEffect(() => {
    if (!isCustomerOrdersOpen) return;
    return acquireSheetDepth();
  }, [isCustomerOrdersOpen]);

  const handleTabSelect = (next: BagTab) => {
    const order: BagTab[] = ['bag', 'pending', 'completed', 'cancelled', 'all'];
    setTabDrift(order.indexOf(next) >= order.indexOf(viewFilter) ? 'right' : 'left');
    setTabDriftTick((t) => t + 1);
    setViewFilter(next);
  };

  const pendingOutbox = usePendingOrderOutbox();
  const queuedOutboxById = useMemo(() => {
    const map = new Map<string, (typeof pendingOutbox)[number]>();
    for (const entry of pendingOutbox) {
      if (entry.attempts > 0) map.set(entry.orderId, entry);
    }
    return map;
  }, [pendingOutbox]);

  const pendingOrders = useMemo(
    () => customerOrders.filter((o) => o.status === 'pending'),
    [customerOrders]
  );

  const activeOrders = useMemo(
    () => customerOrders.filter((o) => isActiveStatus(o.status)),
    [customerOrders]
  );

  const deliveredOrders = useMemo(
    () => customerOrders.filter((o) => o.status === 'completed'),
    [customerOrders]
  );

  const cancelledOrders = useMemo(
    () => customerOrders.filter((o) => o.status === 'cancelled' || o.status === 'rejected' || o.status === 'returned'),
    [customerOrders]
  );

  const countItems = (list: typeof customerOrders) =>
    list.reduce(
      (sum, o) =>
        sum +
        (Array.isArray(o.items)
          ? o.items.reduce((s, it) => (it?.outOfStock ? s : s + Math.max(1, Number(it?.quantity) || 1)), 0)
          : 0),
      0
    );

  const totalProductCount = useMemo(
    () =>
      customerOrders.reduce(
        (sum, o) =>
          sum +
          (Array.isArray(o.items)
            ? o.items.reduce((s, it) => s + Math.max(1, Number(it.quantity) || 1), 0)
            : 0),
        0
      ),
    [customerOrders]
  );

  const activeSummary = useMemo(() => {
    const batches = groupOrdersIntoBatches(activeOrders);
    let activeItems = 0;
    let totalDue = 0;
    let totalPaid = 0;
    for (const b of batches) {
      activeItems += b.items.reduce((s, r) => (r.item.outOfStock ? s : s + Math.max(1, Number(r.item.quantity) || 1)), 0);
      const pay = summarizeBatchPayment(b.orders);
      totalPaid += pay.paidAmount;
      if (!pay.allPaid) {
        totalDue += Math.max(0, b.toPay - pay.paidAmount);
      }
    }
    return {
      batchCount: batches.length,
      itemCount: activeItems,
      totalDue,
      totalPaid
    };
  }, [activeOrders]);

  const tabCounts = useMemo(
    () => ({
      pending: countItems(activeOrders),
      completed: deliveredOrders.length,
      cancelled: cancelledOrders.length,
      all: totalProductCount
    }),
    [activeOrders, deliveredOrders.length, cancelledOrders.length, totalProductCount]
  );

  const filteredCustomerOrders = useMemo(() => {
    if (viewFilter === 'all') return customerOrders;
    if (viewFilter === 'pending') return activeOrders;
    if (viewFilter === 'completed') return deliveredOrders;
    return cancelledOrders;
  }, [customerOrders, activeOrders, deliveredOrders, cancelledOrders, viewFilter]);

  const batchedCustomerOrders = useMemo(
    () => groupOrdersIntoBatches(filteredCustomerOrders),
    [filteredCustomerOrders]
  );

  const wasOrdersModalOpenRef = React.useRef(false);
  useEffect(() => {
    const wasOpen = wasOrdersModalOpenRef.current;
    wasOrdersModalOpenRef.current = isCustomerOrdersOpen;
    if (isCustomerOrdersOpen && !wasOpen) {
      setViewFilter(bagUnitCount > 0 ? 'bag' : activeOrders.length > 0 ? 'pending' : 'all');
      setExpandedBatchKeys({});
      setConfirmCancelAll(false);
      setConfirmCancelId(null);
      setConfirmCancelItem(null);
    }
  }, [isCustomerOrdersOpen, activeOrders.length, bagUnitCount]);

  useEffect(() => {
    if (!isCustomerOrdersOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsCustomerOrdersOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isCustomerOrdersOpen, setIsCustomerOrdersOpen]);

  useFeedbackSummary(Boolean(currentCustomer?.customerNumber), currentCustomer?.customerNumber || '');
  const myRatings = useMyProductRatings();

  const catalogProductMap = useMemo(() => {
    const map = new Map<string, ProductItem>();
    for (const g of groups || []) {
      for (const it of g.items || []) {
        if (it?.id) map.set(it.id, it);
      }
    }
    return map;
  }, [groups]);

  const handleToggleNotification = async () => {
    const res = await requestNotificationPermission();
    setNotifPermission(res);
  };

  const handleReorderItem = (productId: string | undefined, selectedSize?: string, imageUrl?: string) => {
    const pid = String(productId || '').trim();
    if (!pid) return;
    const liveProduct = catalogProductMap.get(pid);
    if (!liveProduct || liveProduct.isOutOfStock) return;
    const chosenImg =
      (imageUrl && imageUrl.trim()) ||
      (liveProduct.imageUrl && liveProduct.imageUrl.trim()) ||
      (Array.isArray(liveProduct.images) && liveProduct.images[0] ? liveProduct.images[0].trim() : '') ||
      liveProduct.imageUrl;
    setIsCustomerOrdersOpen(false);
    setCurrentScreen('store');
    setOrderTargetItem({
      ...liveProduct,
      imageUrl: chosenImg,
      selectedImageUrl: chosenImg,
      ...(selectedSize ? { selectedSize } : {})
    });
  };

  const handleZoomItem = (imageUrl: string, name: string, productId?: string) => {
    const cleanUrl = (imageUrl || '').trim();
    if (!cleanUrl) return;
    const liveProduct = productId ? catalogProductMap.get(productId) : undefined;
    setZoomedImage({
      url: cleanUrl,
      title: name,
      product: liveProduct,
      viewOnly: true
    });
  };

  const toggleBatchExpand = (batchKey: string) => {
    setExpandedBatchKeys((prev) => ({ ...prev, [batchKey]: !prev[batchKey] }));
  };

  const sheetSwipe = useSheetSwipeGesture({
    onClose: () => setIsCustomerOrdersOpen(false),
    isOpen: isCustomerOrdersOpen
  });

  useDialogA11y({
    isOpen: isCustomerOrdersOpen,
    containerRef: sheetSwipe.sheetRef,
    disabled: isEditProfileOpen || isCustomerAuthOpen
  });

  if (!isCustomerOrdersOpen) return null;

  return (
    <div
      onClick={() => setIsCustomerOrdersOpen(false)}
      className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-xs sm:p-4 animate-in fade-in duration-150 cursor-pointer ${sheetSwipe.backdropFullScreenClass}`}
    >
      <div
        ref={sheetSwipe.sheetRef}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="My Bag and Orders"
        data-fullscreen={sheetSwipe.isFullScreen ? 'true' : undefined}
        style={sheetSwipe.sheetStyle}
        className={`relative w-full max-w-2xl bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-2xl shadow-2xl border-t sm:border border-slate-200 dark:border-slate-800 flex flex-col max-h-[92dvh] sm:max-h-[88vh] overflow-hidden cursor-default ${sheetSwipe.dialogFullScreenClass}`}
      >
        {/* Interactive Drag Handle (Swipe down to close · Swipe up for full screen) */}
        <SheetGrabHandle
          isFullScreen={sheetSwipe.isFullScreen}
          onToggleFullScreen={sheetSwipe.toggleFullScreen}
          gestureHint={sheetSwipe.gestureHint}
        />

        {/* Clean Header */}
        <div
          data-sheet-drag-zone="true"
          className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-5 pt-1 sm:pt-1.5 pb-3 border-b border-slate-200 dark:border-slate-800"
        >
          <div className="flex items-center gap-3 min-w-0">
            {currentCustomer ? (
              <CustomerAvatar size={38} />
            ) : (
              <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <ShoppingBag size={18} />
              </div>
            )}
            <div className="min-w-0">
              <h2 className="text-base font-bold tracking-tight text-slate-900 dark:text-white leading-tight truncate">
                My Bag &amp; Orders
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                {currentCustomer ? (
                  <>
                    <span className="font-semibold text-slate-700 dark:text-slate-200">{currentCustomer.name}</span>
                    <span className="mx-1.5 text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{currentCustomer.customerNumber}</span>
                  </>
                ) : (
                  'Sign in to view and track your orders'
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <SheetFullScreenButton
              isFullScreen={sheetSwipe.isFullScreen}
              onToggle={sheetSwipe.toggleFullScreen}
              className="w-9 h-9 rounded-xl"
            />
            <button
              type="button"
              onClick={() => setIsCustomerOrdersOpen(false)}
              className="w-10 h-10 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              aria-label="Close Customer Orders"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Customer not logged in view (still shows saved Shopping Bag if items exist) */}
        {!currentCustomer && bagUnitCount > 0 ? (
          <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-3.5">
            <ShoppingBagTab
              onCloseModal={() => setIsCustomerOrdersOpen(false)}
              onOrderSuccessView={() => handleTabSelect('pending')}
              onOpenPinPicker={() => {
                setOrderPinError('');
                setOrderPinPickerOpen(true);
              }}
              onUseGpsPin={handleOrderGpsPin}
              pinBusy={orderPinBusy}
              pinError={orderPinError}
            />
          </div>
        ) : !currentCustomer ? (
          <div className="text-center py-12 px-5 space-y-3 my-auto">
            <div className="w-14 h-14 bg-slate-100 dark:bg-slate-800 rounded-2xl flex items-center justify-center mx-auto text-slate-400">
              <ShoppingBag size={26} />
            </div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Sign in to open your bag
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
              Log in or register your Nepal delivery details to place orders, track deliveries, and view past receipts.
            </p>
            <button
              type="button"
              onClick={() => {
                setIsCustomerOrdersOpen(false);
                setIsCustomerAuthOpen(true);
              }}
              className="mt-2 px-5 py-2.5 min-h-[42px] bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer shadow-xs inline-flex items-center gap-1.5"
            >
              <span>Customer Sign In / Register</span>
              <ArrowRight size={14} />
            </button>
          </div>
        ) : customerOrders.length === 0 && bagUnitCount === 0 ? (
          /* Logged in but no orders yet */
          <div className="text-center py-12 px-5 space-y-3 my-auto">
            <div className="w-14 h-14 bg-slate-100 dark:bg-slate-800 rounded-2xl flex items-center justify-center mx-auto text-slate-400">
              <ShoppingBag size={26} />
            </div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Your bag is empty
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
              Explore the catalog and tap the ORDER button on any item to get started.
            </p>
            <button
              type="button"
              onClick={() => {
                setIsCustomerOrdersOpen(false);
                setCurrentScreen('store');
              }}
              className="mt-2 px-5 py-2.5 min-h-[42px] bg-slate-900 hover:bg-black text-white dark:bg-white dark:text-slate-900 rounded-xl text-xs font-bold cursor-pointer transition-colors"
            >
              Browse Catalog
            </button>
          </div>
        ) : (
          <div className="flex flex-col flex-1 min-h-0">
            {/* Pinned Summary + Filter Tabs */}
            <div className="shrink-0 px-4 sm:px-5 pt-3 pb-2.5 border-b border-slate-100 dark:border-slate-800 space-y-2.5 bg-white dark:bg-slate-900">
              {/* At-a-glance Active Bag Summary Strip */}
              {activeSummary.batchCount > 0 && (
                <div
                  data-testid="bag-active-summary"
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70"
                >
                  <div className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 min-w-0">
                    <Package size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="font-semibold">
                      <RollingNumber value={activeSummary.itemCount} /> {activeSummary.itemCount === 1 ? 'active item' : 'active items'}
                    </span>
                    <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {activeSummary.batchCount === 1 ? '1 active delivery' : `${activeSummary.batchCount} deliveries`}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs tabular-nums">
                    {activeSummary.totalDue > 0 ? (
                      <>
                        <span className="text-slate-500 dark:text-slate-400">To pay</span>
                        <span className="font-mono font-extrabold text-slate-900 dark:text-white">
                          <RollingNumber value={activeSummary.totalDue} prefix="Rs. " />
                        </span>
                      </>
                    ) : activeSummary.totalPaid > 0 ? (
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 size={13} />
                        <RollingNumber value={activeSummary.totalPaid} prefix="Paid Rs. " />
                      </span>
                    ) : null}
                  </div>
                </div>
              )}

              {/* Magnetic Sliding Segmented Filter Tabs (#1 + #2 Rolling Counts) */}
              <div
                ref={tabsNavRef}
                className="overflow-x-auto max-w-full [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                <MagneticSegmentedControl
                  ariaLabel="Filter bag and orders"
                  value={viewFilter}
                  onChange={handleTabSelect}
                  options={[
                    { value: 'bag', label: 'Bag', badge: <RollingNumber value={bagUnitCount} />, testId: 'orders-tab-bag' },
                    { value: 'pending', label: 'Active', badge: <RollingNumber value={tabCounts.pending} />, testId: 'orders-tab-pending' },
                    { value: 'completed', label: 'Delivered', badge: <RollingNumber value={tabCounts.completed} />, testId: 'orders-tab-completed' },
                    { value: 'cancelled', label: 'Cancelled', badge: <RollingNumber value={tabCounts.cancelled} />, testId: 'orders-tab-cancelled' },
                    { value: 'all', label: 'All', badge: <RollingNumber value={tabCounts.all} />, testId: 'orders-tab-all' }
                  ]}
                  className="bg-slate-100 dark:bg-slate-800 text-xs font-semibold"
                  pillClassName="bg-white dark:bg-slate-900 shadow-xs"
                  activeTextClassName="text-slate-900 dark:text-white font-bold"
                  inactiveTextClassName="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                  buttonClassName="px-3 py-1.5 min-h-[34px] text-xs"
                />
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="space-y-3.5 overflow-y-auto px-4 sm:px-5 py-3.5 flex-1 min-h-0">
              {viewFilter === 'bag' ? (
                <ShoppingBagTab
                  onCloseModal={() => setIsCustomerOrdersOpen(false)}
                  onOrderSuccessView={() => handleTabSelect('pending')}
                  onOpenPinPicker={() => {
                    setOrderPinError('');
                    setOrderPinPickerOpen(true);
                  }}
                  onUseGpsPin={handleOrderGpsPin}
                  pinBusy={orderPinBusy}
                  pinError={orderPinError}
                />
              ) : (
              <>
              {/* Notification Permission Banner (only when not granted) */}
              {isNotificationSupported() && notifPermission !== 'granted' && (
                <div className="p-3 rounded-xl border flex items-center justify-between gap-3 text-xs bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200/80 dark:border-emerald-800/60">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        notifPermission === 'denied'
                          ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                          : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      <Bell className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <span className="font-bold text-slate-800 dark:text-slate-100 block">
                        {notifPermission === 'denied' ? 'Order alerts are blocked' : 'Get instant delivery alerts'}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block leading-snug">
                        {notifPermission === 'denied'
                          ? 'Open browser Site settings next to the web address and allow Notifications.'
                          : 'Know immediately when your order is packed and out for delivery.'}
                      </span>
                    </div>
                  </div>

                  {notifPermission === 'default' && (
                    <button
                      type="button"
                      onClick={handleToggleNotification}
                      className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white rounded-lg text-xs font-bold shrink-0 transition-all cursor-pointer"
                    >
                      Allow
                    </button>
                  )}
                </div>
              )}

              {/* Customer Delivery Address Strip with Quick Edit */}
              <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/55 rounded-xl border border-slate-200/80 dark:border-slate-700/70 text-xs flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <MapPin size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-slate-800 dark:text-slate-100 font-semibold leading-snug">
                      {currentCustomer.district}, {currentCustomer.municipality}, Ward {currentCustomer.wardNo}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                      {currentCustomer.phone}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    requestEditProfileIntent({ tab: 'edit' });
                    setIsCustomerOrdersOpen(false);
                    setIsEditProfileOpen(true);
                  }}
                  data-testid="bag-edit-address-btn"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[32px] rounded-lg text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 shrink-0 transition-colors cursor-pointer"
                >
                  <Pencil size={11} />
                  <span>Edit</span>
                </button>
              </div>

              {/* Order List or Empty Filter State */}
              <div
                key={`co-tab-${tabDriftTick}`}
                className={`space-y-3.5 ${
                  tabDriftTick > 0 ? (tabDrift === 'right' ? 'np-tab-drift-right' : 'np-tab-drift-left') : ''
                }`}
              >
              {batchedCustomerOrders.length === 0 ? (
                <div className="text-center py-10 px-4 bg-slate-50/70 dark:bg-slate-800/35 rounded-xl border border-slate-200/80 dark:border-slate-800 space-y-2.5">
                  <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                    {viewFilter === 'pending'
                      ? 'No active deliveries right now'
                      : viewFilter === 'completed'
                      ? 'No delivered orders yet'
                      : viewFilter === 'cancelled'
                      ? 'No cancelled orders'
                      : 'No orders found'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {viewFilter === 'pending' && deliveredOrders.length > 0
                      ? 'Your past delivered orders are saved in the Delivered tab.'
                      : 'Switch tabs or browse the shop to place a new order.'}
                  </p>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleTabSelect('all')}
                      className="px-4 py-2 bg-slate-900 dark:bg-white text-white dark:text-slate-900 rounded-lg text-xs font-bold cursor-pointer"
                    >
                      Show All Orders
                    </button>
                  </div>
                </div>
              ) : (
                batchedCustomerOrders.map((batch, batchIdx) => {
                  const order = batch.leadOrder;
                  const isMultiBatch = batch.orders.length > 1;
                  const isActive = isActiveStatus(batch.status);
                  const isDone = batch.status === 'completed';
                  const isOos = batch.isOutOfStockRejected;
                  const isHalted =
                    batch.status === 'cancelled' || batch.status === 'rejected' || batch.status === 'returned';

                  // Active orders always stay expanded; past orders start compact unless it's the only card in view or toggled open
                  const isExpanded =
                    isActive ||
                    batchedCustomerOrders.length === 1 ||
                    Boolean(expandedBatchKeys[batch.key]);

                  const paySummary = summarizeBatchPayment(batch.orders);
                  const orderHeading = isMultiBatch
                    ? `Orders #${batch.orderNumbers.join(', #')}`
                    : `Order #${order.orderNumber}`;
                  const orderCopyText = isMultiBatch
                    ? batch.orderNumbers.map((n) => `#${n}`).join(', ')
                    : `#${order.orderNumber}`;

                  // Gross items total before promo discount for clean receipt rows
                  const grossProductsTotal = batch.productsTotal + batch.promoDiscount;

                  // Clean, calm, single-line status label & semantic color derived from canonical orderStatusInfo
                  const statusInfo = orderStatusInfo(batch.status);
                  const statusMeta = isDone
                    ? {
                        label: 'Delivered',
                        cls: 'text-emerald-700 dark:text-emerald-400',
                        icon: <CheckCircle2 size={14} className="shrink-0" />
                      }
                    : batch.status === 'out_for_delivery'
                    ? {
                        label: 'On the Way',
                        cls: 'text-sky-700 dark:text-sky-400',
                        icon: <Truck size={14} className="shrink-0" />
                      }
                    : batch.status === 'accepted'
                    ? {
                        label: batch.isPacking ? 'Packing' : statusInfo.label,
                        cls: batch.isPacking
                          ? 'text-indigo-700 dark:text-indigo-400'
                          : 'text-emerald-700 dark:text-emerald-400',
                        icon: <Package size={14} className="shrink-0" />
                      }
                    : isOos
                    ? {
                        label: 'Out of Stock',
                        cls: 'text-amber-700 dark:text-amber-400',
                        icon: <HeartCrack size={14} className="shrink-0" />
                      }
                    : {
                        label: statusInfo.label,
                        cls:
                          statusInfo.tone === 'bad'
                            ? 'text-rose-700 dark:text-rose-400'
                            : statusInfo.tone === 'wait'
                            ? 'text-amber-700 dark:text-amber-400'
                            : statusInfo.tone === 'good'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : statusInfo.tone === 'info'
                            ? 'text-sky-700 dark:text-sky-400'
                            : 'text-slate-600 dark:text-slate-300',
                        icon:
                          batch.status === 'returned' ? (
                            <RotateCcw size={14} className="shrink-0" />
                          ) : batch.status === 'cancelled' ? (
                            <X size={14} className="shrink-0" />
                          ) : (
                            <Clock size={14} className="shrink-0" />
                          )
                      };

                  const formattedDate = formatOrderDate(batch.latestCreatedAt || order.createdAt);

                  // Compact preview summary for collapsed past orders
                  const previewNames = batch.items
                    .slice(0, 2)
                    .map((r) => r.item.name)
                    .join(', ');
                  const extraItemCount = Math.max(0, batch.items.length - 2);

                  return (
                    <article
                      key={`co-batch-${batch.key}-${batchIdx}`}
                      data-testid={`customer-order-batch-${batchIdx}`}
                      className="relative overflow-hidden p-4 bg-white dark:bg-slate-800/75 rounded-2xl border border-slate-200 dark:border-slate-700/80 space-y-3.5"
                    >
                      {isOos && isExpanded && (
                        <div
                          data-testid="oos-sorry-sticker"
                          aria-hidden="true"
                          style={{ right: 14, bottom: 12, transform: 'rotate(-6deg)' }}
                          className="pointer-events-none absolute z-10 flex items-center gap-1.5 pl-2 pr-2.5 py-1 rounded-full bg-amber-100 border-2 border-dashed border-amber-500 text-amber-800 shadow-sm"
                        >
                          <HeartCrack size={16} strokeWidth={2.2} className="shrink-0" />
                          <span className="flex flex-col leading-none">
                            <span className="text-[11px] font-black">Sorry!</span>
                            <span className="text-[10px] font-bold">out of stock</span>
                          </span>
                        </div>
                      )}

                      {/* Card Header: Order #, Copy Tick Morph, Date, Status Pill Morph, and Smooth Accordion Toggle */}
                      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-700/70">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-bold text-sm text-slate-900 dark:text-white tabular-nums">
                              {orderHeading}
                            </span>
                            <CopyTickButton
                              text={orderCopyText}
                              iconSize={11}
                              copiedLabel=""
                              title="Copy order number"
                              ariaLabel={`Copy ${orderHeading}`}
                              className="px-1.5 py-0.5 rounded text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/60"
                            />
                          </div>
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex-wrap tabular-nums">
                            {formattedDate && <span>{formattedDate}</span>}
                            <span aria-hidden="true">·</span>
                            <span>
                              {batch.items.length} {batch.items.length === 1 ? 'item' : 'items'}
                            </span>
                            {isMultiBatch && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Combined delivery</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className={`np-status-pill-morph inline-flex items-center gap-1 text-xs font-bold whitespace-nowrap ${statusMeta.cls}`}>
                            <span key={`co-st-${batch.status}-${batch.isPacking}`} className="np-status-icon-pop inline-flex items-center">
                              {statusMeta.icon}
                            </span>
                            <span>{statusMeta.label}</span>
                          </span>

                          {!isActive && batchedCustomerOrders.length > 1 && (
                            <button
                              type="button"
                              onClick={() => toggleBatchExpand(batch.key)}
                              aria-expanded={isExpanded}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-700/70 hover:bg-slate-200/80 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                            >
                              <span>{isExpanded ? 'Hide' : 'Details'}</span>
                              <AccordionChevron open={isExpanded} size={13} />
                            </button>
                          )}
                        </div>
                      </div>

                      {(() => {
                        const queuedEntry = batch.orders.map((bo) => queuedOutboxById.get(bo.id)).find(Boolean);
                        if (!queuedEntry) return null;
                        return (
                          <div className="flex items-center justify-between gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/70 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                            <span className="font-medium leading-snug">
                              Saved on this device · {queuedEntry.lastError || 'Will send automatically once connected'}
                            </span>
                            <button
                              type="button"
                              onClick={() => window.dispatchEvent(new CustomEvent('np-retry-pending-orders'))}
                              className="shrink-0 px-2.5 py-1 rounded-lg font-bold bg-amber-600 text-white hover:bg-amber-700 transition-colors cursor-pointer"
                            >
                              Retry
                            </button>
                          </div>
                        );
                      })()}

                      {/* Collapsed Compact Preview for Older Delivered / Cancelled Orders */}
                      {!isExpanded && (
                        <div className="flex items-center justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => toggleBatchExpand(batch.key)}
                            className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer group"
                          >
                            <div className="flex items-center -space-x-2 shrink-0">
                              {batch.items.slice(0, 3).map((r, idx) => (
                                <div
                                  key={`${r.orderId}-thumb-${r.itemIndex}-${idx}`}
                                  className="w-10 h-10 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 overflow-hidden flex items-center justify-center shrink-0"
                                >
                                  {r.item.imageUrl && r.item.imageUrl.trim() ? (
                                    <img
                                      loading="lazy"
                                      decoding="async"
                                      src={r.item.imageUrl}
                                      alt={r.item.name}
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-contain p-0.5"
                                    />
                                  ) : (
                                    <Package size={14} className="text-slate-400" />
                                  )}
                                </div>
                              ))}
                              {batch.items.length > 3 && (
                                <span className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-mono font-bold text-slate-600 dark:text-slate-300 flex items-center justify-center">
                                  +{batch.items.length - 3}
                                </span>
                              )}
                            </div>

                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate group-hover:text-slate-950 dark:group-hover:text-white">
                                {previewNames}
                                {extraItemCount > 0 ? ` +${extraItemCount} more` : ''}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                Tap to view items, receipt{isDone ? ', or reorder' : ''}
                              </p>
                            </div>
                          </button>

                          <div className="text-right shrink-0">
                            <span
                              className="block font-mono font-extrabold text-sm text-slate-900 dark:text-white tabular-nums"
                              data-testid="order-to-pay"
                            >
                              Rs. {batch.toPay}
                            </span>
                            {paySummary.allPaid && (
                              <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                Paid
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      <SmoothAccordion open={isExpanded}>
                        <div className="space-y-3.5">
                          {/* Delivery Progress Bar */}
                          <DeliveryProgressBar
                            status={batch.status}
                            assignedRider={batch.assignedRider}
                            packing={batch.isPacking}
                            orders={batch.orders}
                            variant="customer"
                          />

                          {/* Single Tap-to-Call Driver Bar (duplicate blue box removed) */}
                          {Boolean(batch.assignedRider) && batch.status === 'out_for_delivery' && (
                            <a
                              href={`tel:${(batch.assignedRider || '').replace(/[^0-9+]/g, '')}`}
                              className="px-3.5 py-2.5 bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800/70 rounded-xl flex items-center justify-between gap-2 hover:bg-emerald-100/80 dark:hover:bg-emerald-900/40 transition-colors cursor-pointer group"
                              title="Tap to call delivery driver"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className="w-8 h-8 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                                  <Phone size={14} />
                                </div>
                                <div className="min-w-0">
                                  <span className="block text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                                    Delivery driver
                                  </span>
                                  <span className="block font-mono font-bold text-xs text-emerald-800 dark:text-emerald-300 group-hover:underline truncate">
                                    {batch.assignedRider}
                                  </span>
                                </div>
                              </div>
                              <span className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold text-xs inline-flex items-center gap-1.5 shrink-0">
                                <Phone size={12} />
                                <span>Call</span>
                              </span>
                            </a>
                          )}

                          {batch.status === 'out_for_delivery' && (
                            <TrackDelivery
                              orderId={order.id}
                              orderIds={batch.orders.map((o) => o.id)}
                              driverPhone={batch.assignedRider}
                            />
                          )}
                          {(batch.status === 'accepted' || batch.status === 'out_for_delivery') && (
                            <ShareMyLocation orderId={order.id} orderIds={batch.orders.map((o) => o.id)} />
                          )}
                          {isActiveStatus(batch.status) && (
                            <DeliveryPinCard
                              compact
                              pin={currentCustomer?.pin || order.pin || null}
                              place={currentCustomer?.place || order.place}
                              pinBusy={orderPinBusy}
                              pinError={orderPinError}
                              onPickOnMap={() => {
                                setOrderPinError('');
                                setOrderPinPickerOpen(true);
                              }}
                              onUseGps={handleOrderGpsPin}
                            />
                          )}

                          {/* Order Item List */}
                          <div className="divide-y divide-slate-100 dark:divide-slate-700/60 border-t border-b border-slate-100 dark:border-slate-700/60">
                            {batch.oosItemsCount > 0 && !isOos && (
                              <div className="py-2 flex flex-wrap items-center justify-between gap-1 text-[11px]">
                                <span className="font-semibold text-slate-600 dark:text-slate-300">
                                  {batch.activeItemsCount} active · {batch.oosItemsCount} out of stock
                                </span>
                                <span className="text-rose-600 dark:text-rose-400 font-medium">
                                  Unavailable item not charged
                                </span>
                              </div>
                            )}

                            {batch.items.map((ref, flatIdx) => {
                              const it = ref.item;
                              const itemOos = Boolean(it.outOfStock);
                              const pid = String(it.productId || '');
                              const liveProduct = pid ? catalogProductMap.get(pid) : undefined;
                              const canReorder = !isActive && !itemOos && Boolean(liveProduct && !liveProduct.isOutOfStock);
                              const itemToken = it.token || ref.orderToken;
                              const lineTotal = (Number(it.price) || 0) * Math.max(1, Number(it.quantity) || 1);

                              return (
                                <div
                                  key={`${ref.orderId}-item-${ref.itemIndex}`}
                                  data-testid={`order-item-row-${flatIdx}`}
                                  className={`py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 ${
                                    itemOos ? 'opacity-75' : ''
                                  }`}
                                >
                                  <div className="flex items-center gap-3 min-w-0 flex-1">
                                    {it.imageUrl && it.imageUrl.trim() ? (
                                      <button
                                        type="button"
                                        onClick={() => handleZoomItem(it.imageUrl, it.name, pid)}
                                        className="relative w-14 h-14 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 p-1 shrink-0 overflow-hidden group cursor-pointer"
                                        title={`Preview ${it.name}`}
                                        aria-label={`Preview photo of ${it.name}`}
                                      >
                                        <img
                                          loading="lazy"
                                          decoding="async"
                                          src={it.imageUrl}
                                          alt={it.name}
                                          referrerPolicy="no-referrer"
                                          className={`w-full h-full object-contain transition-transform duration-150 group-hover:scale-105 ${
                                            itemOos ? 'grayscale-[40%]' : ''
                                          }`}
                                        />
                                        <span
                                          aria-hidden="true"
                                          className="absolute bottom-1 right-1 w-4 h-4 rounded bg-slate-900/70 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                                        >
                                          <ZoomIn size={10} />
                                        </span>
                                      </button>
                                    ) : (
                                      <div className="w-14 h-14 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center text-slate-400 shrink-0">
                                        <Package size={18} />
                                      </div>
                                    )}

                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <p
                                          className={`text-xs sm:text-sm font-semibold truncate ${
                                            itemOos
                                              ? 'text-slate-500 dark:text-slate-400 line-through'
                                              : 'text-slate-900 dark:text-white'
                                          }`}
                                        >
                                          {it.name}
                                        </p>
                                        {isMultiBatch && ref.orderNumber && (
                                          <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                                            #{ref.orderNumber}
                                          </span>
                                        )}
                                        {itemOos && (
                                          <span
                                            data-testid={`order-item-oos-badge-${flatIdx}`}
                                            className="text-[11px] font-bold text-rose-600 dark:text-rose-400 shrink-0"
                                          >
                                            · Out of Stock
                                          </span>
                                        )}
                                      </div>

                                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                                        <span>Size {it.selectedSize || 'Standard'}</span>
                                        <span aria-hidden="true">·</span>
                                        {itemOos ? (
                                          <span className="text-rose-600 dark:text-rose-400 font-semibold">
                                            Not charged
                                          </span>
                                        ) : (
                                          <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                                            Rs. {it.price} × {it.quantity}
                                            {Number(it.quantity) > 1 ? ` (Rs. ${lineTotal})` : ''}
                                          </span>
                                        )}
                                      </div>

                                      {itemToken && !itemOos && (
                                        <CopyTickButton
                                          text={itemToken}
                                          label={`Token ${itemToken}`}
                                          copiedLabel={`Token ${itemToken}`}
                                          iconSize={10}
                                          title="Tap to copy delivery token"
                                          ariaLabel={`Copy delivery token ${itemToken}`}
                                          className="mt-1 text-[11px] font-mono text-amber-700 dark:text-amber-300 hover:underline"
                                        />
                                      )}
                                    </div>
                                  </div>

                                  {/* Per-Item Actions: Rate, Order Again, or Cancel Item */}
                                  <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                                    {ref.orderStatus === 'completed' && !itemOos && (() => {
                                      const existingRating = pid ? myRatings[pid] : undefined;
                                      if (!liveProduct) {
                                        return (
                                          <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
                                            Unlisted
                                          </span>
                                        );
                                      }
                                      return (
                                        <button
                                          type="button"
                                          data-testid="order-item-rate"
                                          onClick={() => {
                                            queuePendingFeedbackOpen(pid, true);
                                            setIsCustomerOrdersOpen(false);
                                            setCurrentScreen('store');
                                            window.dispatchEvent(
                                              new CustomEvent('np-open-feedback', {
                                                detail: { productId: pid, write: true }
                                              })
                                            );
                                          }}
                                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[32px] rounded-lg text-[11px] font-bold cursor-pointer transition-colors whitespace-nowrap ${
                                            existingRating
                                              ? 'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70'
                                              : 'bg-amber-500 hover:bg-amber-600 text-white'
                                          }`}
                                          title={existingRating ? 'View or edit your review' : 'Rate this delivered product'}
                                        >
                                          <Star
                                            size={12}
                                            className={existingRating ? 'fill-amber-400 text-amber-400' : 'fill-white text-white'}
                                          />
                                          <span>{existingRating ? `${existingRating}/5` : 'Rate'}</span>
                                        </button>
                                      );
                                    })()}

                                    {canReorder && (
                                      <button
                                        type="button"
                                        data-testid={`order-again-btn-${flatIdx}`}
                                        onClick={() => handleReorderItem(pid, it.selectedSize, it.imageUrl)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[32px] rounded-lg text-[11px] font-bold text-slate-800 dark:text-slate-100 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 transition-colors cursor-pointer whitespace-nowrap"
                                        title={`Order ${it.name} again`}
                                      >
                                        <RotateCcw size={11} />
                                        <span>Order Again</span>
                                      </button>
                                    )}

                                    {ref.orderStatus === 'pending' && !itemOos && (
                                      <>
                                        {confirmCancelItem &&
                                        confirmCancelItem.orderId === ref.orderId &&
                                        confirmCancelItem.itemIndex === ref.itemIndex ? (
                                          <div className="flex items-center gap-1 bg-rose-50 dark:bg-rose-950/60 px-2 py-1 rounded-lg border border-rose-200 dark:border-rose-800 text-[11px]">
                                            <span className="text-rose-700 dark:text-rose-300 font-semibold">Cancel?</span>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                cancelOrderItem(ref.orderId, ref.itemIndex);
                                                setConfirmCancelItem(null);
                                              }}
                                              data-testid={`confirm-cancel-item-${flatIdx}`}
                                              className="px-2 py-0.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded cursor-pointer"
                                            >
                                              Yes
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setConfirmCancelItem(null)}
                                              className="px-2 py-0.5 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded cursor-pointer"
                                            >
                                              No
                                            </button>
                                          </div>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setConfirmCancelItem({
                                                orderId: ref.orderId,
                                                itemIndex: ref.itemIndex
                                              })
                                            }
                                            data-testid={`cancel-item-btn-${flatIdx}`}
                                            className="px-2.5 py-1.5 min-h-[32px] text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap"
                                            title="Cancel this specific item"
                                          >
                                            Remove
                                          </button>
                                        )}
                                      </>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          {/* Online Payment Box (when enabled) */}
                          <OrderPayBox order={order} orders={batch.orders} />

                          {/* Clean Mini-Receipt Price Breakdown */}
                          <div className="rounded-xl bg-slate-50/90 dark:bg-slate-900/50 border border-slate-200/70 dark:border-slate-700/60 px-3.5 py-2.5 text-xs space-y-1.5">
                            <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                              <span>Items subtotal</span>
                              <span className="font-mono tabular-nums">Rs. {grossProductsTotal}</span>
                            </div>

                            {(batch.promoDiscount > 0 || batch.promoCodes.length > 0) && (
                              <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400 font-medium">
                                <span>Promo ({batch.promoCodes.join(', ')})</span>
                                <span className="font-mono tabular-nums">
                                  {batch.promoDiscount > 0 ? `-Rs. ${batch.promoDiscount}` : 'Free delivery'}
                                </span>
                              </div>
                            )}

                            <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                              <span>Delivery fee{isMultiBatch && batch.deliveryCharge > 0 ? ' (once)' : ''}</span>
                              <span className="font-mono tabular-nums">
                                {batch.deliveryCharge > 0 ? `Rs. ${batch.deliveryCharge}` : 'Free'}
                              </span>
                            </div>

                            <div className="pt-1.5 mt-1 border-t border-slate-200/80 dark:border-slate-700/70 flex items-center justify-between">
                              <div>
                                <span className="font-bold text-slate-900 dark:text-white">
                                  {paySummary.allPaid ? 'Total paid' : isHalted ? 'Order total' : 'Total to pay'}
                                </span>
                                {!isHalted && (
                                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                                    {paySummary.allPaid
                                      ? `Paid via ${PAY_METHOD_LABEL[paySummary.paidMethod || ''] || paySummary.paidMethod || 'Online'}`
                                      : 'Cash on delivery'}
                                  </span>
                                )}
                              </div>
                              <span
                                className="font-mono font-extrabold text-base text-slate-900 dark:text-white tabular-nums"
                                data-testid="order-to-pay"
                              >
                                Rs. {batch.toPay}
                              </span>
                            </div>
                          </div>

                          {/* Card Footer Actions */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                            <div>
                              {batch.status === 'pending' && (
                                <>
                                  {confirmCancelId === batch.key ? (
                                    <div className="flex items-center gap-1.5 bg-rose-50 dark:bg-rose-950/50 px-2.5 py-1.5 rounded-xl border border-rose-200 dark:border-rose-900 text-xs">
                                      <span className="text-rose-700 dark:text-rose-300 font-semibold">Cancel order?</span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (batch.orderIds.length > 1) {
                                            batchUpdateOrderStatus(batch.orderIds, 'cancelled');
                                          } else {
                                            cancelOrder(order.id);
                                          }
                                          setConfirmCancelId(null);
                                        }}
                                        className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-md text-[11px] font-bold transition-colors cursor-pointer"
                                      >
                                        Yes, Cancel
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmCancelId(null)}
                                        className="px-2.5 py-1 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 text-slate-700 dark:text-slate-200 rounded-md text-[11px] font-medium transition-colors cursor-pointer"
                                      >
                                        Keep
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmCancelId(batch.key)}
                                      className="px-3 py-2 min-h-[36px] text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
                                    >
                                      Cancel Order
                                    </button>
                                  )}
                                </>
                              )}
                            </div>

                            <div className="flex items-center gap-2 ml-auto">
                              {(canCustomerDirectChat ||
                                batch.status === 'accepted' ||
                                batch.status === 'out_for_delivery' ||
                                batch.status === 'completed' ||
                                Boolean(directChatThread)) && (
                                <button
                                  type="button"
                                  onClick={() => openCustomerChat(order.orderNumber)}
                                  data-testid="order-message-manager-btn"
                                  className="relative px-3.5 py-2 min-h-[36px] bg-[#1d6eed] hover:bg-blue-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                                  title="Direct message with Store Owner or Authorized Manager"
                                >
                                  <MessageSquare size={13} />
                                  <span>Message Manager</span>
                                  {chatUnreadCount > 0 && (
                                    <span className="min-w-[17px] h-[17px] px-1 rounded-full bg-rose-600 text-white text-[11px] font-mono font-extrabold flex items-center justify-center">
                                      {chatUnreadCount > 99 ? '99+' : chatUnreadCount}
                                    </span>
                                  )}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </SmoothAccordion>
                    </article>
                  );
                })
              )}
              </div>

              {/* Calm Bottom Bulk Cancel Zone (away from top tabs to prevent accidental taps) */}
              {pendingOrders.length > 0 && (
                <div className="pt-2 pb-1 flex items-center justify-end">
                  {confirmCancelAll ? (
                    <div className="flex flex-wrap items-center gap-2 bg-rose-50 dark:bg-rose-950/60 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-900 text-xs">
                      <span className="text-rose-700 dark:text-rose-300 font-semibold">
                        Cancel all {pendingOrders.length} pending {pendingOrders.length === 1 ? 'order' : 'orders'}?
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          cancelAllOrders();
                          setConfirmCancelAll(false);
                          setConfirmCancelId(null);
                          setConfirmCancelItem(null);
                        }}
                        data-testid="confirm-cancel-all-orders"
                        className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-bold cursor-pointer"
                      >
                        Yes, Cancel All
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmCancelAll(false)}
                        className="px-3 py-1 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg font-medium cursor-pointer"
                      >
                        Keep
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmCancelAll(true)}
                      data-testid="cancel-all-orders-btn"
                      className="text-xs font-semibold text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 px-2 py-1.5 rounded-lg transition-colors cursor-pointer"
                    >
                      Cancel all pending orders
                    </button>
                  )}
                </div>
              )}
              </>
              )}
            </div>
          </div>
        )}
      </div>
      <PinPickerModal
        open={orderPinPickerOpen}
        initialPin={currentCustomer?.pin || null}
        initialPlace={currentCustomer?.place}
        district={currentCustomer?.district}
        onSave={(pin, landmarkNote) =>
          updateCustomerProfile({
            pin,
            ...(landmarkNote !== undefined ? { place: landmarkNote } : {})
          })
        }
        onClose={() => setOrderPinPickerOpen(false)}
      />
    </div>
  );
};
