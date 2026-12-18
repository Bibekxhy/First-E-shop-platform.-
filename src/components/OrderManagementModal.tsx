import { SHOP } from '../shopConfig';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../context/StoreContext';
import { groupOrdersIntoBatches, type OrderBatch } from '../utils/orderBatch';
import { orderStatusInfo } from '../utils/orderStatus';
import { StaffPayBadge } from '../payments/StaffPayBadge'; // [payments]
import { DeliveryProgressBar } from './DeliveryProgressBar';
import { StaffAvatar } from './ProfilePhoto';
import { useSheetSwipeGesture } from '../hooks/useSheetSwipeGesture';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { SheetGrabHandle, SheetFullScreenButton } from './SheetGrabHandle';
import { telHref, openRoute } from '../utils/dispatchLinks';
import { copyText } from '../utils/clipboard';
import ManagerLiveTrackPanel from './ManagerLiveTrackPanel';
import {
  X,
  CheckCircle,
  Clock,
  Check,
  CheckCheck,
  Package,
  Key,
  Search,
  Truck,
  Phone,
  ChevronDown,
  Plus,
  MapPin
} from 'lucide-react';
import {
  acquireSheetDepth,
  consumeModalOriginStyle,
  pushCraftToast,
  recordModalOrigin
} from '../utils/craftMotion';
import {
  AccordionChevron,
  CopyTickButton,
  MagneticSegmentedControl,
  RollingNumber,
  SmoothAccordion
} from './CraftMotionPrimitives';

type StageFilter = 'all' | 'placed' | 'accepted' | 'packing' | 'on_the_way';

function formatElapsedWait(iso?: string): { label: string; isLongWait: boolean } {
  if (!iso) return { label: '', isLongWait: false };
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return { label: '', isLongWait: false };
  const mins = Math.max(0, Math.floor((Date.now() - t) / 60000));
  if (mins < 1) return { label: 'Just now', isLongWait: false };
  if (mins < 60) return { label: `${mins}m ago`, isLongWait: false };
  const hours = Math.floor(mins / 60);
  if (hours < 24) return { label: `${hours}h ago`, isLongWait: true };
  const days = Math.floor(hours / 24);
  return { label: `${days}d ago`, isLongWait: true };
}

export const OrderManagementModal: React.FC = () => {
  const {
    isOrderManagerOpen,
    setIsOrderManagerOpen,
    orders,
    batchUpdateOrderStatus,
    batchMarkOrderPacking,
    settings,
    updateSetting
  } = useStore();

  const [searchQuery, setSearchQuery] = useState('');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
  const [stageFilter, setStageFilter] = useState<StageFilter>('all');
  const [selectedBatchKey, setSelectedBatchKey] = useState<string | null>(null);
  const [recentlyAdvanced, setRecentlyAdvanced] = useState<Record<string, number>>({});
  const [confirmAcceptAll, setConfirmAcceptAll] = useState(false);
  const [tabDrift, setTabDrift] = useState<'left' | 'right'>('right');
  const [tabDriftTick, setTabDriftTick] = useState(0);
  const [expandedCardKeys, setExpandedCardKeys] = useState<Record<string, boolean>>({});
  const [newArrivalKeys, setNewArrivalKeys] = useState<Record<string, boolean>>({});
  const [detailOriginStyle, setDetailOriginStyle] = useState<React.CSSProperties | undefined>(undefined);
  const seenOrderIdsRef = useRef<Set<string> | null>(null);
  const advanceTimersRef = useRef<Record<string, number>>({});
  const detailDialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOrderManagerOpen) return;
    return acquireSheetDepth();
  }, [isOrderManagerOpen]);

  useEffect(() => {
    const timers = advanceTimersRef.current;
    return () => {
      Object.values(timers).forEach((t) => window.clearTimeout(t));
    };
  }, []);

  const handleStageChange = (next: StageFilter) => {
    const order: StageFilter[] = ['all', 'placed', 'accepted', 'packing', 'on_the_way'];
    const prevIdx = order.indexOf(stageFilter);
    const nextIdx = order.indexOf(next);
    setTabDrift(nextIdx >= prevIdx ? 'right' : 'left');
    setTabDriftTick((t) => t + 1);
    setStageFilter(next);
    setConfirmAcceptAll(false);
  };

  const markBatchAdvanced = (orderIds: string[]) => {
    const stamp = Date.now();
    setRecentlyAdvanced((prev) => {
      const next = { ...prev };
      for (const id of orderIds) next[id] = stamp;
      return next;
    });
    for (const id of orderIds) {
      if (advanceTimersRef.current[id]) {
        window.clearTimeout(advanceTimersRef.current[id]);
      }
      advanceTimersRef.current[id] = window.setTimeout(() => {
        setRecentlyAdvanced((prev) => {
          if (!prev[id]) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        delete advanceTimersRef.current[id];
      }, 1000);
    }
  };

  const driverPhonesList: string[] =
    Array.isArray(settings.deliveryDriverPhones) && settings.deliveryDriverPhones.length > 0
      ? settings.deliveryDriverPhones
      : [settings.defaultDeliveryPhone || SHOP.defaultDeliveryPhone];

  const [chosenDriverPhone, setChosenDriverPhone] = useState<string>(
    settings.defaultDeliveryPhone || driverPhonesList[0] || SHOP.defaultDeliveryPhone
  );
  const [isDriverSelectorOpen, setIsDriverSelectorOpen] = useState(false);
  const [isCustomDriverOpen, setIsCustomDriverOpen] = useState(false);
  const [customDriverInput, setCustomDriverInput] = useState('');
  const [customDriverError, setCustomDriverError] = useState('');
  const [saveCustomDriver, setSaveCustomDriver] = useState(false);
  const [isEditingActiveDriver, setIsEditingActiveDriver] = useState(false);
  const [showFullJourney, setShowFullJourney] = useState(false);

  const applyCustomDriver = (): string | null => {
    const clean = customDriverInput.trim().replace(/\D/g, '');
    if (clean.length !== 10) {
      setCustomDriverError('Number must be exactly 10 digits.');
      return null;
    }
    if (!/^9[78]/.test(clean)) {
      setCustomDriverError('Number must start with 97 or 98.');
      return null;
    }
    setChosenDriverPhone(clean);
    if (saveCustomDriver) {
      if (!driverPhonesList.includes(clean)) {
        updateSetting('deliveryDriverPhones', [...driverPhonesList, clean]);
      }
      updateSetting('defaultDeliveryPhone', clean);
    }
    setCustomDriverInput('');
    setCustomDriverError('');
    setIsCustomDriverOpen(false);
    setSaveCustomDriver(false);
    return clean;
  };

  // All open active orders across Placed -> Accepted -> Packing -> On the Way
  const activeOrders = useMemo(
    () =>
      orders.filter(
        (o) => o.status === 'pending' || o.status === 'accepted' || o.status === 'out_for_delivery'
      ),
    [orders]
  );

  const allOpenBatches = useMemo(() => {
    const sorted = [...activeOrders].sort((a, b) => {
      const timeA = new Date(a.createdAt).getTime();
      const timeB = new Date(b.createdAt).getTime();
      return sortOrder === 'newest' ? timeB - timeA : timeA - timeB;
    });
    return groupOrdersIntoBatches(sorted);
  }, [activeOrders, sortOrder]);

  // Detect newly arrived open orders while the queue is visible (#10 Live Slide-In Sweep)
  useEffect(() => {
    if (!isOrderManagerOpen) {
      seenOrderIdsRef.current = null;
      setNewArrivalKeys({});
      return;
    }
    const currentIds = new Set(activeOrders.map((o) => o.id));
    if (seenOrderIdsRef.current === null) {
      seenOrderIdsRef.current = currentIds;
      return;
    }
    const arrived: string[] = [];
    currentIds.forEach((id) => {
      if (!seenOrderIdsRef.current?.has(id)) arrived.push(id);
    });
    seenOrderIdsRef.current = currentIds;
    if (arrived.length > 0) {
      setNewArrivalKeys((prev) => {
        const next = { ...prev };
        arrived.forEach((id) => {
          next[id] = true;
        });
        return next;
      });
      pushCraftToast({
        title: arrived.length === 1 ? 'New order arrived' : `${arrived.length} new orders arrived`,
        message: 'Live order queue updated',
        tone: 'info'
      });
      window.setTimeout(() => {
        setNewArrivalKeys((prev) => {
          const next = { ...prev };
          arrived.forEach((id) => {
            delete next[id];
          });
          return next;
        });
      }, 2400);
    }
  }, [isOrderManagerOpen, activeOrders]);

  const stageCounts = useMemo(() => {
    let placed = 0;
    let accepted = 0;
    let packing = 0;
    let onTheWay = 0;
    for (const b of allOpenBatches) {
      if (b.status === 'pending') placed++;
      else if (b.status === 'accepted' && !b.isPacking) accepted++;
      else if (b.status === 'accepted' && b.isPacking) packing++;
      else if (b.status === 'out_for_delivery') onTheWay++;
    }
    return { all: allOpenBatches.length, placed, accepted, packing, onTheWay };
  }, [allOpenBatches]);

  const batchedOrders = useMemo(() => {
    const byStage = allOpenBatches.filter((b) => {
      if (stageFilter === 'placed') return b.status === 'pending';
      if (stageFilter === 'accepted') return b.status === 'accepted' && !b.isPacking;
      if (stageFilter === 'packing') return b.status === 'accepted' && b.isPacking;
      if (stageFilter === 'on_the_way') return b.status === 'out_for_delivery';
      return true;
    });

    if (!searchQuery.trim()) return byStage;

    const q = searchQuery.toLowerCase().trim();
    const qClean = q.replace(/[\s\-_+]/g, '');

    return byStage.filter((batch) =>
      batch.orders.some((order) => {
        const orderTokenNorm = (order.orderToken || '').toLowerCase();
        const orderTokenClean = orderTokenNorm.replace(/[\s\-_+]/g, '');
        const tokenMatch =
          Boolean(orderTokenNorm && orderTokenNorm.includes(q)) ||
          Boolean(orderTokenClean && orderTokenClean.includes(qClean)) ||
          Boolean(
            Array.isArray(order.items) &&
              order.items.some((it) => {
                const itTok = (it.token || '').toLowerCase();
                const itTokClean = itTok.replace(/[\s\-_+]/g, '');
                return (itTok && itTok.includes(q)) || (itTokClean && itTokClean.includes(qClean));
              })
          );

        return (
          tokenMatch ||
          (order.orderNumber && String(order.orderNumber).includes(q)) ||
          (order.id && order.id.toLowerCase().includes(q)) ||
          order.customerName.toLowerCase().includes(q) ||
          order.phone.includes(q) ||
          order.district.toLowerCase().includes(q) ||
          order.municipality.toLowerCase().includes(q) ||
          order.wardNo.includes(q)
        );
      })
    );
  }, [allOpenBatches, stageFilter, searchQuery]);

  const selectedBatch: OrderBatch | null = useMemo(() => {
    if (!selectedBatchKey) return null;
    return allOpenBatches.find((b) => b.key === selectedBatchKey) || null;
  }, [allOpenBatches, selectedBatchKey]);

  const closeDetailModal = () => {
    setSelectedBatchKey(null);
    setIsDriverSelectorOpen(false);
    setIsCustomDriverOpen(false);
    setIsEditingActiveDriver(false);
    setShowFullJourney(false);
    setCustomDriverError('');
  };

  const closeOrderManager = () => {
    setIsOrderManagerOpen(false);
    setSelectedBatchKey(null);
    setIsDriverSelectorOpen(false);
    setIsCustomDriverOpen(false);
    setIsEditingActiveDriver(false);
    setShowFullJourney(false);
    setCustomDriverError('');
    setConfirmAcceptAll(false);
  };

  const sheet = useSheetSwipeGesture({
    onClose: closeOrderManager,
    isOpen: isOrderManagerOpen,
    disabled: Boolean(selectedBatchKey)
  });

  useDialogA11y({
    isOpen: isOrderManagerOpen,
    containerRef: sheet.sheetRef,
    onClose: closeOrderManager,
    disabled: Boolean(selectedBatch)
  });

  useDialogA11y({
    isOpen: Boolean(selectedBatch),
    containerRef: detailDialogRef,
    onClose: closeDetailModal
  });

  const handleAcceptAllPlaced = () => {
    const placedIds = allOpenBatches
      .filter((b) => b.status === 'pending')
      .flatMap((b) => b.orderIds);
    if (placedIds.length === 0) return;
    markBatchAdvanced(placedIds);
    batchUpdateOrderStatus(placedIds, 'accepted');
    setConfirmAcceptAll(false);
    pushCraftToast({
      title: `Accepted ${placedIds.length} placed order${placedIds.length === 1 ? '' : 's'}`,
      tone: 'success'
    });
  };

  if (!isOrderManagerOpen) return null;

  const handleAccept = (batch: OrderBatch) => {
    markBatchAdvanced(batch.orderIds);
    batchUpdateOrderStatus(batch.orderIds, 'accepted');
    if (selectedBatchKey === batch.key) {
      setSelectedBatchKey(`${batch.customerKey}::accepted`);
    }
    pushCraftToast({
      title: `Order #${batch.leadOrder.orderNumber} accepted`,
      message: batch.leadOrder.customerName,
      tone: 'success'
    });
  };

  const handlePacking = (batch: OrderBatch) => {
    markBatchAdvanced(batch.orderIds);
    batchMarkOrderPacking(batch.orderIds);
    if (selectedBatchKey === batch.key) {
      setSelectedBatchKey(`${batch.customerKey}::packing`);
    }
    pushCraftToast({
      title: `Packing Order #${batch.leadOrder.orderNumber}`,
      message: batch.leadOrder.customerName,
      tone: 'info'
    });
  };

  const handleDispatch = (batch: OrderBatch) => {
    let driverPhone = chosenDriverPhone || settings.defaultDeliveryPhone || driverPhonesList[0] || SHOP.defaultDeliveryPhone;
    if (isCustomDriverOpen && customDriverInput.trim()) {
      const applied = applyCustomDriver();
      if (!applied) return;
      driverPhone = applied;
    }
    markBatchAdvanced(batch.orderIds);
    batchUpdateOrderStatus(batch.orderIds, 'out_for_delivery', driverPhone);
    if (selectedBatchKey === batch.key) {
      setSelectedBatchKey(`${batch.customerKey}::out_for_delivery:${driverPhone.trim()}`);
    }
    setIsDriverSelectorOpen(false);
    setIsCustomDriverOpen(false);
    setIsEditingActiveDriver(false);
    pushCraftToast({
      title: `Dispatched #${batch.leadOrder.orderNumber}`,
      message: `Driver ${driverPhone}`,
      tone: 'success'
    });
  };

  const handleUpdateActiveDriverPhone = (batch: OrderBatch, explicitPhone?: string) => {
    let driverPhone = (explicitPhone || '').trim();
    if (!driverPhone) {
      if (customDriverInput.trim()) {
        const applied = applyCustomDriver();
        if (!applied) return;
        driverPhone = applied;
      } else {
        driverPhone = chosenDriverPhone || settings.defaultDeliveryPhone || driverPhonesList[0] || SHOP.defaultDeliveryPhone;
      }
    } else {
      setChosenDriverPhone(driverPhone);
      updateSetting('defaultDeliveryPhone', driverPhone);
    }
    batchUpdateOrderStatus(batch.orderIds, 'out_for_delivery', driverPhone);
    if (selectedBatchKey === batch.key) {
      setSelectedBatchKey(`${batch.customerKey}::out_for_delivery:${driverPhone.trim()}`);
    }
    setIsDriverSelectorOpen(false);
    setIsCustomDriverOpen(false);
    setIsEditingActiveDriver(false);
    pushCraftToast({
      title: `Driver updated for #${batch.leadOrder.orderNumber}`,
      message: `Driver ${driverPhone}`,
      tone: 'success'
    });
  };

  const handleDelivered = (batch: OrderBatch) => {
    markBatchAdvanced(batch.orderIds);
    batchUpdateOrderStatus(batch.orderIds, 'completed');
    closeDetailModal();
    pushCraftToast({
      title: `Order #${batch.leadOrder.orderNumber} delivered`,
      message: batch.leadOrder.customerName,
      tone: 'success'
    });
  };

  const getStepMeta = (batch: OrderBatch) => {
    const n = batch.orders.length;
    if (batch.status === 'pending') {
      return {
        kind: 'accept' as const,
        label: n > 1 ? `Accept All (${n})` : 'Accept',
        btnCls: 'bg-emerald-600 hover:bg-emerald-700',
        badgeLabel: 'Placed',
        badgeCls: 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60'
      };
    }
    if (batch.status === 'accepted' && !batch.isPacking) {
      return {
        kind: 'pack' as const,
        label: n > 1 ? `Packing All (${n})` : 'Packing',
        btnCls: 'bg-indigo-600 hover:bg-indigo-700',
        badgeLabel: orderStatusInfo('accepted').label,
        badgeCls: 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-800/60'
      };
    }
    if (batch.status === 'accepted' && batch.isPacking) {
      return {
        kind: 'dispatch' as const,
        label: n > 1 ? `On the Way (${n})` : 'On the Way',
        btnCls: 'bg-sky-600 hover:bg-sky-700',
        badgeLabel: 'Packing',
        badgeCls: 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800/60'
      };
    }
    return {
      kind: 'complete' as const,
      label: n > 1 ? `Delivered (${n})` : 'Delivered',
      btnCls: 'bg-[#1d6eed] hover:bg-blue-700',
      badgeLabel: orderStatusInfo('out_for_delivery').short,
      badgeCls: 'bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800/60'
    };
  };

  const runBatchStepFromCard = (batch: OrderBatch) => {
    const step = getStepMeta(batch);
    if (step.kind === 'accept') handleAccept(batch);
    else if (step.kind === 'pack') handlePacking(batch);
    else if (step.kind === 'dispatch') {
      // Open detail modal so owner picks existing or new driver number before On the Way
      setCustomDriverError('');
      setIsDriverSelectorOpen(false);
      setIsCustomDriverOpen(false);
      setSelectedBatchKey(batch.key);
    } else handleDelivered(batch);
  };

  const runBatchStepFromModal = (batch: OrderBatch) => {
    const step = getStepMeta(batch);
    if (step.kind === 'accept') handleAccept(batch);
    else if (step.kind === 'pack') handlePacking(batch);
    else if (step.kind === 'dispatch') handleDispatch(batch);
    else handleDelivered(batch);
  };

  const stageTabs: Array<{ id: StageFilter; label: string; count: number }> = [
    { id: 'all', label: 'All Open', count: stageCounts.all },
    { id: 'placed', label: 'Placed', count: stageCounts.placed },
    { id: 'accepted', label: 'Accepted', count: stageCounts.accepted },
    { id: 'packing', label: 'Packing', count: stageCounts.packing },
    { id: 'on_the_way', label: 'On the Way', count: stageCounts.onTheWay }
  ];

  return (
    <div
      onClick={() => {
        setIsOrderManagerOpen(false);
        closeDetailModal();
      }}
      className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-xs p-0 sm:p-4 animate-in fade-in duration-150 cursor-pointer overflow-y-auto ${sheet.backdropFullScreenClass}`}
    >
      <div
        ref={sheet.sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-queue-modal-title"
        style={sheet.sheetStyle}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-5xl bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 px-4 sm:px-6 pb-4 sm:pb-6 pt-1 sm:pt-2 flex flex-col max-h-[92vh] cursor-default focus:outline-none ${sheet.dialogFullScreenClass}`}
      >
        <SheetGrabHandle
          isFullScreen={sheet.isFullScreen}
          onToggleFullScreen={sheet.toggleFullScreen}
          gestureHint={sheet.gestureHint}
        />
        {/* Header */}
        <div
          data-sheet-drag-zone="true"
          className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1 pb-3.5 border-b border-slate-200 dark:border-slate-800"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 id="order-queue-modal-title" className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
                <Package size={19} className="text-emerald-600 shrink-0" />
                <span>Order Queue &amp; Dispatch</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                {allOpenBatches.length} active customer{allOpenBatches.length === 1 ? '' : 's'} · {activeOrders.length} open order
                {activeOrders.length === 1 ? '' : 's'}
              </p>
            </div>

            <div className="sm:hidden flex items-center gap-1 shrink-0">
              <SheetFullScreenButton isFullScreen={sheet.isFullScreen} onToggle={sheet.toggleFullScreen} />
              <button
                type="button"
                onClick={() => {
                  setIsOrderManagerOpen(false);
                  closeDetailModal();
                }}
                className="min-w-10 min-h-10 inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg cursor-pointer"
                aria-label="Close Order Manager"
              >
                <X size={20} />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* Newest / Oldest Magnetic Segmented Pill (#1) */}
            <MagneticSegmentedControl
              ariaLabel="Sort order queue"
              value={sortOrder}
              onChange={(val) => setSortOrder(val)}
              options={[
                { value: 'newest', label: 'Newest' },
                { value: 'oldest', label: 'Oldest' }
              ]}
              className="flex-1 sm:flex-none bg-slate-100 dark:bg-slate-800"
              pillClassName="bg-white dark:bg-slate-700 shadow-xs"
              activeTextClassName="text-slate-900 dark:text-white"
              inactiveTextClassName="text-slate-500 hover:text-slate-900 dark:hover:text-white"
              buttonClassName="min-h-8 px-3 py-1 text-xs font-semibold flex-1 sm:flex-none"
            />

            <SheetFullScreenButton
              isFullScreen={sheet.isFullScreen}
              onToggle={sheet.toggleFullScreen}
              className="hidden sm:inline-flex"
            />
            <button
              type="button"
              onClick={() => {
                setIsOrderManagerOpen(false);
                closeDetailModal();
              }}
              className="hidden sm:inline-flex min-w-10 min-h-10 items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg cursor-pointer"
              aria-label="Close Order Manager"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Stage Tabs (#1 Magnetic Pill + #2 Rolling Counters) + Bulk Accept All Placed */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3">
          <div className="overflow-x-auto max-w-full [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <MagneticSegmentedControl
              ariaLabel="Filter orders by fulfillment stage"
              value={stageFilter}
              onChange={handleStageChange}
              options={stageTabs.map((tab) => ({
                value: tab.id,
                label: tab.label,
                badge: <RollingNumber value={tab.count} />
              }))}
              className="bg-slate-100 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/80"
              pillClassName="bg-slate-900 dark:bg-emerald-600 shadow-xs"
              activeTextClassName="text-white"
              inactiveTextClassName="text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
              buttonClassName="min-h-8 px-2.5 py-1 text-xs font-semibold"
            />
          </div>

          {stageCounts.placed >= 2 && (stageFilter === 'all' || stageFilter === 'placed') && (
            <div className="flex items-center gap-1.5 shrink-0">
              {confirmAcceptAll ? (
                <>
                  <button
                    type="button"
                    data-testid="om-confirm-accept-all"
                    onClick={handleAcceptAllPlaced}
                    className="min-h-8 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <CheckCheck size={14} aria-hidden="true" />
                    <span>Confirm Accept ({stageCounts.placed})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmAcceptAll(false)}
                    className="min-h-8 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  data-testid="om-accept-all-placed"
                  onClick={() => setConfirmAcceptAll(true)}
                  className="min-h-8 px-2.5 py-1 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/70 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <CheckCheck size={14} aria-hidden="true" />
                  <span>Accept All Placed ({stageCounts.placed})</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Search Bar */}
        <div className="relative mt-2.5 mb-2">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by token number, customer, phone, or location..."
            className="w-full min-h-10 pl-10 pr-9 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs sm:text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 rounded-full cursor-pointer"
            >
              <X size={14} />
            </button>
          )}
        </div>

        {/* Main Queue Grid (clean 1 / 2 / 3 columns) */}
        {batchedOrders.length === 0 ? (
          <div className="text-center py-16 space-y-2 my-auto">
            <CheckCircle size={44} className="mx-auto text-emerald-500 opacity-80" />
            <p className="text-base font-bold text-slate-800 dark:text-slate-200">No Active Orders Here</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {stageFilter === 'all'
                ? 'No open customer orders awaiting fulfillment.'
                : 'Switch stage tabs above or clear search to view other orders.'}
            </p>
          </div>
        ) : (
          <div
            key={`om-stage-${tabDriftTick}`}
            className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 py-3 overflow-y-auto ${
              tabDriftTick > 0 ? (tabDrift === 'right' ? 'np-tab-drift-right' : 'np-tab-drift-left') : ''
            }`}
          >
            {batchedOrders.map((batch, idx) => {
              const order = batch.leadOrder;
              const isMulti = batch.orders.length > 1;
              const activeQty = batch.items.reduce((n, r) => (r.item.outOfStock ? n : n + (r.item.quantity || 1)), 0);
              const leadToken = batch.tokens[0];
              const step = getStepMeta(batch);
              // Keep card mounted across status transitions (Placed -> Accepted -> Packing -> On the Way) so progress bar animates
              const stableCardKey = batch.orderIds.slice().sort().join('|') || `${batch.key}-${idx}`;
              const isJustAdvanced = batch.orderIds.some((id) => Boolean(recentlyAdvanced[id]));
              const isNewArrival = batch.orderIds.some((id) => Boolean(newArrivalKeys[id]));
              const isItemsExpanded = Boolean(expandedCardKeys[stableCardKey]);
              return (
                <div
                  key={`om-batch-${stableCardKey}`}
                  data-testid={`om-batch-card-${idx}`}
                  onClick={(e) => {
                    recordModalOrigin(e);
                    setDetailOriginStyle(consumeModalOriginStyle());
                    setCustomDriverError('');
                    setSelectedBatchKey(batch.key);
                  }}
                  className={`p-3.5 rounded-xl border transition-all duration-300 cursor-pointer flex flex-col justify-between gap-3 ${
                    isJustAdvanced ? 'np-order-card-advance' : ''
                  } ${
                    isNewArrival ? 'np-order-slide-in' : ''
                  } ${
                    selectedBatch?.key === batch.key
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 ring-2 ring-emerald-500/20'
                      : 'bg-slate-50/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 hover:bg-slate-100/80 dark:hover:bg-slate-800'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs gap-1.5">
                      <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums inline-flex items-center gap-1.5">
                        {batch.status === 'pending' && (
                          <span className="np-order-beacon text-emerald-500" aria-hidden="true" />
                        )}
                        <span>
                          #{order.orderNumber || idx + 1}
                          {isMulti ? ` · ${batch.orders.length} orders` : ''}
                        </span>
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`np-status-pill-morph inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold ${
                            isJustAdvanced ? 'np-stage-badge-in' : ''
                          } ${step.badgeCls}`}
                        >
                          <span key={`badge-ic-${step.kind}`} className="np-status-icon-pop inline-flex items-center">
                            {step.kind === 'accept' ? (
                              <Clock size={10} />
                            ) : step.kind === 'pack' ? (
                              <Check size={10} />
                            ) : step.kind === 'dispatch' ? (
                              <Package size={10} />
                            ) : (
                              <Truck size={10} />
                            )}
                          </span>
                          <span>{step.badgeLabel}</span>
                        </span>
                        <span
                          className={`text-[11px] flex items-center gap-1 tabular-nums ${
                            batch.status === 'pending' && formatElapsedWait(batch.latestCreatedAt || order.createdAt).isLongWait
                              ? 'text-amber-700 dark:text-amber-400 font-semibold'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                          title={new Date(batch.latestCreatedAt || order.createdAt).toLocaleString()}
                        >
                          <Clock size={11} aria-hidden="true" />
                          {formatElapsedWait(batch.latestCreatedAt || order.createdAt).label ||
                            new Date(batch.latestCreatedAt || order.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit'
                            })}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 min-w-0">
                      <StaffAvatar customerNumber={order.customerNumber} name={order.customerName} size={38} previewable />
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-sm text-slate-900 dark:text-white truncate">{order.customerName}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate tabular-nums">
                          {order.customerNumber} · {order.phone}
                        </p>
                      </div>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                      {order.district}, {order.municipality} (Ward {order.wardNo})
                    </p>

                    {leadToken && (
                      <div className="inline-flex items-center gap-1 text-[11px] font-mono font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 rounded border border-amber-200 dark:border-amber-800/60">
                        <Key size={10} className="shrink-0" />
                        <span>
                          {leadToken}
                          {batch.tokens.length > 1 ? ` +${batch.tokens.length - 1}` : ''}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700 space-y-2.5 text-xs">
                    <DeliveryProgressBar
                      status={batch.status}
                      assignedRider={batch.assignedRider}
                      packing={batch.isPacking}
                      orders={batch.orders}
                      compact
                    />
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="min-w-0">
                        <span
                          className="font-mono font-extrabold text-sm text-slate-900 dark:text-white tabular-nums block"
                          title={
                            batch.deliveryCharge > 0
                              ? `Products Rs. ${batch.productsTotal} + delivery Rs. ${batch.deliveryCharge} (once)`
                              : undefined
                          }
                        >
                          <RollingNumber value={batch.toPay} prefix="Rs. " />
                        </span>
                        {(batch.promoDiscount > 0 || batch.promoCodes.length > 0) && (
                          <span className="block text-[11px] font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums truncate">
                            {batch.promoCodes.join(', ')}{batch.promoDiscount > 0 ? ` (-Rs. ${batch.promoDiscount})` : ' (Free delivery)'}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <StaffPayBadge order={order} orders={batch.orders} compact /> {/* [payments] */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedCardKeys((prev) => ({
                              ...prev,
                              [stableCardKey]: !prev[stableCardKey]
                            }));
                          }}
                          aria-expanded={isItemsExpanded}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 font-semibold tabular-nums hover:border-emerald-400 cursor-pointer transition-colors"
                          title="Preview items in this order"
                        >
                          <span>{activeQty} item{activeQty === 1 ? '' : 's'}</span>
                          <AccordionChevron open={isItemsExpanded} size={11} />
                        </button>
                      </div>
                    </div>

                    {/* Smooth Height Physics Accordion Items Preview (#11) */}
                    <SmoothAccordion open={isItemsExpanded}>
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="rounded-lg bg-white/90 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-700/80 p-2 space-y-1.5 mb-1"
                      >
                        {batch.items.slice(0, 4).map((ref, itemIdx) => (
                          <div
                            key={`${ref.orderId}-acc-${ref.itemIndex}-${itemIdx}`}
                            className="flex items-center gap-2 text-[11px]"
                          >
                            {ref.item.imageUrl ? (
                              <img
                                src={ref.item.imageUrl}
                                alt={ref.item.name}
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                className="w-7 h-7 rounded bg-slate-50 dark:bg-slate-800 object-contain p-0.5 border border-slate-200/70 dark:border-slate-700 shrink-0"
                              />
                            ) : (
                              <div className="w-7 h-7 rounded bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400 shrink-0">
                                <Package size={12} />
                              </div>
                            )}
                            <span className={`truncate flex-1 font-semibold ${ref.item.outOfStock ? 'line-through text-slate-400' : 'text-slate-700 dark:text-slate-200'}`}>
                              {ref.item.name}
                            </span>
                            <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0">
                              {ref.item.selectedSize || 'Std'} ×{ref.item.quantity || 1}
                            </span>
                          </div>
                        ))}
                        {batch.items.length > 4 && (
                          <p className="text-[10px] font-semibold text-slate-400 text-right">
                            +{batch.items.length - 4} more item{batch.items.length - 4 === 1 ? '' : 's'}
                          </p>
                        )}
                      </div>
                    </SmoothAccordion>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        runBatchStepFromCard(batch);
                      }}
                      className={`w-full min-h-9 px-3 rounded-lg text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors duration-300 active:scale-[0.99] cursor-pointer ${step.btnCls}`}
                    >
                      <span
                        key={`card-btn-${step.kind}`}
                        className={`inline-flex items-center gap-1.5 ${isJustAdvanced ? 'np-stage-badge-in' : ''}`}
                      >
                        {step.kind === 'dispatch' ? (
                          <Truck size={14} strokeWidth={2.5} />
                        ) : step.kind === 'pack' ? (
                          <Package size={14} strokeWidth={2.5} />
                        ) : (
                          <Check size={14} strokeWidth={2.75} />
                        )}
                        <span>{step.label}</span>
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Combined Customer Batch Detail Modal */}
        {selectedBatch && (() => {
          const modalStep = getStepMeta(selectedBatch);
          const isModalJustAdvanced = selectedBatch.orderIds.some((id) => Boolean(recentlyAdvanced[id]));
          const isReadyToDispatch = selectedBatch.status === 'accepted' && selectedBatch.isPacking;
          const isOutForDelivery = selectedBatch.status === 'out_for_delivery';
          const showDriverSection = isReadyToDispatch || isOutForDelivery;
          const fullAddress = [
            selectedBatch.leadOrder.place?.trim(),
            selectedBatch.leadOrder.municipality,
            `Ward No. ${selectedBatch.leadOrder.wardNo}`,
            selectedBatch.leadOrder.district
          ]
            .filter(Boolean)
            .join(', ');

          return (
            <div
              onClick={closeDetailModal}
              className="fixed inset-0 z-60 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4 animate-in fade-in duration-150"
            >
              <div
                ref={detailDialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby="order-detail-modal-title"
                style={detailOriginStyle}
                onClick={(e) => e.stopPropagation()}
                className="np-modal-origin-in relative w-full max-w-lg bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col max-h-[90dvh] sm:max-h-[88vh] overflow-hidden focus:outline-none"
              >
                {/* Pinned Compact Header */}
                <div className="shrink-0 px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-white dark:bg-slate-900">
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <h3 id="order-detail-modal-title" className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                      {selectedBatch.orders.length > 1
                        ? `Orders #${selectedBatch.orderNumbers.join(', #')} (${selectedBatch.orders.length})`
                        : `Order #${selectedBatch.leadOrder.orderNumber} Details`}
                    </h3>
                    <span
                      className={`np-status-pill-morph inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold shrink-0 ${
                        isModalJustAdvanced ? 'np-stage-badge-in' : ''
                      } ${modalStep.badgeCls}`}
                    >
                      <span key={`modal-ic-${modalStep.kind}`} className="np-status-icon-pop inline-flex items-center">
                        {modalStep.kind === 'accept' ? (
                          <Clock size={10} />
                        ) : modalStep.kind === 'pack' ? (
                          <Check size={10} />
                        ) : modalStep.kind === 'dispatch' ? (
                          <Package size={10} />
                        ) : (
                          <Truck size={10} />
                        )}
                      </span>
                      <span>{modalStep.badgeLabel}</span>
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={closeDetailModal}
                    className="min-w-9 min-h-9 inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    aria-label="Close Order Detail"
                  >
                    <X size={20} />
                  </button>
                </div>

                {/* Single Unified Scrollable Body (Nothing gets crushed off-screen on mobile) */}
                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-5 py-3.5 space-y-3.5">
                  {/* Priority Section: Delivery Driver Phone Selection / Submission (Packing & Out for Delivery) */}
                  {showDriverSection && (
                    <div
                      data-testid="om-driver-assignment-card"
                      className="p-3.5 bg-sky-50/80 dark:bg-sky-950/35 rounded-xl border border-sky-200 dark:border-sky-900/70 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-sky-950 dark:text-sky-100 flex items-center gap-1.5">
                          <Truck size={14} className="text-sky-600 dark:text-sky-400 shrink-0" />
                          <span>
                            {isOutForDelivery ? 'Delivery Driver Contact' : 'Assign Delivery Driver'}
                          </span>
                        </span>
                        <span className="text-[11px] font-medium text-sky-700/80 dark:text-sky-300/80 tabular-nums">
                          {driverPhonesList.length} saved
                        </span>
                      </div>

                      <div className="p-3 bg-white dark:bg-slate-900 rounded-xl border border-sky-200/80 dark:border-slate-800 space-y-2.5">
                        {isOutForDelivery && !isEditingActiveDriver ? (
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2 min-w-0">
                              <Phone size={14} className="text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
                              <a
                                href={telHref(selectedBatch.assignedRider || chosenDriverPhone)}
                                className="text-sm font-mono font-bold text-sky-700 dark:text-sky-300 hover:underline tabular-nums"
                              >
                                {selectedBatch.assignedRider || chosenDriverPhone}
                              </a>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <CopyTickButton
                                text={selectedBatch.assignedRider || chosenDriverPhone}
                                onCopy={copyText}
                                label="Copy"
                                copiedLabel="Copied"
                                iconSize={11}
                                ariaLabel="Copy driver phone"
                                className="h-8 px-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
                              />
                              <button
                                type="button"
                                data-testid="om-edit-active-driver"
                                onClick={() => {
                                  setChosenDriverPhone(selectedBatch.assignedRider || chosenDriverPhone);
                                  setCustomDriverInput('');
                                  setCustomDriverError('');
                                  setIsDriverSelectorOpen(false);
                                  setIsCustomDriverOpen(true);
                                  setIsEditingActiveDriver(true);
                                }}
                                className="h-8 px-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap"
                              >
                                Change Phone
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-2.5">
                            {/* Saved Driver Dropdown + Add New Toggle */}
                            <div className="flex items-center gap-2 flex-wrap">
                              <button
                                type="button"
                                onClick={() => setIsDriverSelectorOpen((v) => !v)}
                                className="flex-1 min-w-[165px] min-h-10 px-3 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 font-mono font-bold text-xs text-slate-900 dark:text-white flex items-center justify-between gap-2 cursor-pointer transition-colors"
                              >
                                <span className="inline-flex items-center gap-1.5 truncate">
                                  <Phone size={13} className="text-sky-600 dark:text-sky-400 shrink-0" />
                                  <span>{chosenDriverPhone}</span>
                                </span>
                                <ChevronDown size={14} className={`text-slate-500 shrink-0 transition-transform ${isDriverSelectorOpen ? 'rotate-180' : ''}`} />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setIsCustomDriverOpen((v) => !v);
                                  setCustomDriverError('');
                                }}
                                className={`min-h-10 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors whitespace-nowrap ${
                                  isCustomDriverOpen
                                    ? 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100'
                                    : 'bg-sky-600 hover:bg-sky-700 text-white'
                                }`}
                                title="Enter a new driver phone number"
                                aria-label="Add new driver number"
                                data-testid="om-custom-driver-plus"
                              >
                                <Plus size={14} strokeWidth={2.5} />
                                <span>New Number</span>
                              </button>
                            </div>

                            {isDriverSelectorOpen && (
                              <div className="bg-slate-50 dark:bg-slate-800/80 rounded-xl border border-slate-200 dark:border-slate-700 p-1.5 space-y-1 max-h-40 overflow-y-auto">
                                {driverPhonesList.map((ph) => {
                                  const isSelected = ph === chosenDriverPhone;
                                  return (
                                    <button
                                      key={ph}
                                      type="button"
                                      onClick={() => {
                                        if (isOutForDelivery) {
                                          handleUpdateActiveDriverPhone(selectedBatch, ph);
                                        } else {
                                          setChosenDriverPhone(ph);
                                          updateSetting('defaultDeliveryPhone', ph);
                                          setIsDriverSelectorOpen(false);
                                        }
                                      }}
                                      className={`w-full text-left px-3 py-2 rounded-lg text-xs font-mono font-bold flex items-center justify-between cursor-pointer transition-colors ${
                                        isSelected
                                          ? 'bg-sky-600 text-white'
                                          : 'text-slate-800 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                                      }`}
                                    >
                                      <span>{ph}</span>
                                      {isSelected && <Check size={13} strokeWidth={3} className="shrink-0" />}
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            {/* Direct 10-Digit Driver Phone Input & Submit */}
                            {(isCustomDriverOpen || isEditingActiveDriver) && (
                              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                                <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block">
                                  Enter 10-digit driver phone number (97/98...)
                                </label>
                                <div className="flex items-center gap-2">
                                  <input
                                    type="tel"
                                    inputMode="numeric"
                                    maxLength={10}
                                    value={customDriverInput}
                                    onChange={(e) => {
                                      setCustomDriverInput(e.target.value.replace(/\D/g, ''));
                                      setCustomDriverError('');
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        if (isOutForDelivery) {
                                          handleUpdateActiveDriverPhone(selectedBatch);
                                        } else {
                                          applyCustomDriver();
                                        }
                                      }
                                    }}
                                    placeholder="98XXXXXXXX"
                                    className="flex-1 min-w-0 min-h-10 px-3 py-1.5 text-sm font-mono font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                                    data-testid="om-custom-driver-input"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isOutForDelivery) {
                                        handleUpdateActiveDriverPhone(selectedBatch);
                                      } else {
                                        applyCustomDriver();
                                      }
                                    }}
                                    className="min-h-10 px-4 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold cursor-pointer shrink-0 whitespace-nowrap transition-colors"
                                  >
                                    {isOutForDelivery ? 'Submit Phone' : 'Use Number'}
                                  </button>
                                </div>
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                                    <input
                                      type="checkbox"
                                      checked={saveCustomDriver}
                                      onChange={(e) => setSaveCustomDriver(e.target.checked)}
                                      className="rounded border-slate-300"
                                    />
                                    <span>Save to driver list</span>
                                  </label>
                                  {isOutForDelivery && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setIsEditingActiveDriver(false);
                                        setIsCustomDriverOpen(false);
                                        setCustomDriverError('');
                                      }}
                                      className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  )}
                                </div>
                                {customDriverError && (
                                  <p className="text-xs text-rose-600 dark:text-rose-400 font-semibold">{customDriverError}</p>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Compact Order Progress with Optional Expandable Full Timeline */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/45 p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Order Journey
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowFullJourney((v) => !v)}
                        className="text-[11px] font-semibold text-sky-700 dark:text-sky-400 hover:underline cursor-pointer whitespace-nowrap"
                      >
                        {showFullJourney ? 'Compact view' : 'View timestamps'}
                      </button>
                    </div>
                    <DeliveryProgressBar
                      status={selectedBatch.status}
                      assignedRider={selectedBatch.assignedRider}
                      packing={selectedBatch.isPacking}
                      orders={selectedBatch.orders}
                      compact={!showFullJourney}
                    />
                  </div>

                  {/* Customer Info Card — Full Un-Truncated Phone Number + 1-Tap Call / Map / Copy */}
                  <div className="p-3.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl text-xs space-y-2.5 border border-slate-200 dark:border-slate-700/80">
                    <div className="flex items-start justify-between gap-2.5 pb-2.5 border-b border-slate-200/80 dark:border-slate-700/80">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <StaffAvatar
                          customerNumber={selectedBatch.leadOrder.customerNumber}
                          name={selectedBatch.leadOrder.customerName}
                          size={40}
                          previewable
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-sm text-slate-900 dark:text-white truncate">
                            {selectedBatch.leadOrder.customerName}
                          </p>
                          <p className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-200 tabular-nums mt-0.5">
                            {selectedBatch.leadOrder.phone}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                            {selectedBatch.leadOrder.customerNumber}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <a
                          href={telHref(selectedBatch.leadOrder.phone)}
                          className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                          title={`Call ${selectedBatch.leadOrder.phone}`}
                        >
                          <Phone size={13} aria-hidden="true" />
                          <span>Call</span>
                        </a>
                        <CopyTickButton
                          text={selectedBatch.leadOrder.phone}
                          onCopy={copyText}
                          iconSize={13}
                          copiedLabel=""
                          title="Copy phone"
                          ariaLabel="Copy customer phone"
                          className="h-9 w-9 justify-center rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        />
                      </div>
                    </div>

                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => openRoute(selectedBatch.leadOrder)}
                        className="text-left text-slate-700 dark:text-slate-200 hover:text-sky-700 dark:hover:text-sky-300 cursor-pointer flex items-start gap-1.5 min-w-0"
                        title="Open delivery route on map"
                      >
                        <MapPin size={14} className="text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
                        <span className="leading-snug">
                          <span className="font-semibold">Address:</span> {fullAddress}
                        </span>
                      </button>
                      <CopyTickButton
                        text={fullAddress}
                        onCopy={copyText}
                        label="Copy"
                        copiedLabel="Copied"
                        iconSize={11}
                        ariaLabel="Copy delivery address"
                        className="h-8 px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                      />
                    </div>

                    <p className="text-slate-600 dark:text-slate-300 tabular-nums">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">Placed:</span>{' '}
                      {new Date(selectedBatch.latestCreatedAt || selectedBatch.leadOrder.createdAt).toLocaleString()}
                    </p>

                    {selectedBatch.tokens.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                        <span className="font-semibold text-slate-700 dark:text-slate-200">Tokens:</span>
                        {selectedBatch.tokens.map((tok, tIdx) => (
                          <CopyTickButton
                            key={tIdx}
                            text={tok}
                            onCopy={copyText}
                            label={tok}
                            copiedLabel={tok}
                            iconSize={10}
                            title="Tap to copy token"
                            ariaLabel={`Copy token ${tok}`}
                            className="font-mono font-bold text-amber-800 dark:text-amber-200 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 dark:hover:bg-amber-950 px-2 py-0.5 rounded border border-amber-300 dark:border-amber-700 text-xs"
                          />
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Live Delivery Map & Rider GPS Sharing */}
                  <ManagerLiveTrackPanel
                    order={selectedBatch.leadOrder}
                    orderIds={selectedBatch.orders.map((o) => o.id)}
                    senderName={settings.ownerId || 'Owner'}
                  />

                  {/* Ordered Products */}
                  <div>
                    <p className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2 tabular-nums">
                      Ordered Products ({selectedBatch.items.length})
                    </p>

                    <div className="flex gap-2.5 overflow-x-auto pb-1.5 pt-0.5">
                      {selectedBatch.items.map((ref, idx) => {
                        const item = ref.item;
                        return (
                          <div
                            key={`${ref.orderId}-${ref.itemIndex}-${idx}`}
                            className={`min-w-[138px] w-36 rounded-xl p-2.5 flex flex-col items-center text-center shrink-0 border ${
                              item.outOfStock
                                ? 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/60'
                                : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {item.imageUrl && item.imageUrl.trim() ? (
                              <img
                                loading="lazy"
                                decoding="async"
                                src={item.imageUrl}
                                alt={item.name}
                                referrerPolicy="no-referrer"
                                className={`w-20 h-20 object-contain bg-white dark:bg-slate-900 rounded-lg p-1 mb-1.5 ${
                                  item.outOfStock ? 'opacity-60 grayscale-[35%]' : ''
                                }`}
                              />
                            ) : (
                              <div className="w-20 h-20 rounded-lg bg-slate-200/70 dark:bg-slate-700/60 flex items-center justify-center text-slate-400 mb-1.5">
                                <Package size={22} />
                              </div>
                            )}
                            {selectedBatch.orders.length > 1 && ref.orderNumber && (
                              <span className="mb-0.5 text-[11px] font-mono font-semibold text-slate-400 tabular-nums">
                                Order #{ref.orderNumber}
                              </span>
                            )}
                            {item.outOfStock && (
                              <span className="mb-1 px-1.5 py-0.5 rounded bg-rose-600 text-white text-[11px] font-bold">
                                Out of Stock
                              </span>
                            )}
                            <p
                              className={`text-xs font-semibold truncate w-full ${
                                item.outOfStock ? 'text-slate-500 dark:text-slate-400 line-through' : 'text-slate-800 dark:text-slate-200'
                              }`}
                            >
                              {item.name}
                            </p>
                            <p
                              className={`text-xs font-mono font-bold mt-0.5 tabular-nums ${
                                item.outOfStock ? 'line-through text-slate-400' : 'text-slate-900 dark:text-white'
                              }`}
                            >
                              Rs. {item.price}
                            </p>
                            <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">
                              {item.selectedSize || 'Standard'} · Qty {item.quantity}
                            </p>
                            {(item.token || ref.orderToken) && (
                              <p className="text-[11px] font-mono font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 px-1.5 py-0.5 rounded border border-amber-200 dark:border-amber-800/60 mt-1 flex items-center justify-center gap-1 w-full">
                                <Key size={9} className="shrink-0" />
                                <span className="truncate">{item.token || ref.orderToken}</span>
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Pinned Footer — Always Visible & Reachable */}
                <div className="shrink-0 px-4 sm:px-5 pt-3 pb-[max(0.85rem,env(safe-area-inset-bottom))] border-t border-slate-200 dark:border-slate-800 bg-slate-50/85 dark:bg-slate-900/95 flex items-center justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block">
                      {selectedBatch.deliveryCharge > 0 ? 'Collect (products + delivery)' : 'Order Total'}
                    </span>
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-lg font-mono font-extrabold text-slate-900 dark:text-white tabular-nums leading-tight">
                        Rs. {selectedBatch.toPay.toLocaleString()}
                      </p>
                      <StaffPayBadge order={selectedBatch.leadOrder} orders={selectedBatch.orders} compact /> {/* [payments] */}
                    </div>
                    {(selectedBatch.promoDiscount > 0 || selectedBatch.promoCodes.length > 0) && (
                      <p className="text-[11px] font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        Promo {selectedBatch.promoCodes.join(', ')}
                        {selectedBatch.promoDiscount > 0 ? `: -Rs. ${selectedBatch.promoDiscount.toLocaleString()}` : ': Free delivery'}
                      </p>
                    )}
                    {selectedBatch.deliveryCharge > 0 && (
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        Products Rs. {selectedBatch.productsTotal.toLocaleString()} + Delivery Rs. {selectedBatch.deliveryCharge}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 ml-auto shrink-0">
                    <button
                      type="button"
                      onClick={() => runBatchStepFromModal(selectedBatch)}
                      className={`min-h-11 px-5 py-2 active:scale-[0.98] text-white font-bold text-sm rounded-xl transition-colors duration-300 flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${modalStep.btnCls}`}
                    >
                      <span
                        key={`modal-btn-${modalStep.kind}`}
                        className={`inline-flex items-center gap-1.5 ${isModalJustAdvanced ? 'np-stage-badge-in' : ''}`}
                      >
                        {modalStep.kind === 'dispatch' ? (
                          <Truck size={16} />
                        ) : modalStep.kind === 'pack' ? (
                          <Package size={16} />
                        ) : (
                          <Check size={16} />
                        )}
                        <span>{modalStep.label}</span>
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
};

