import { SHOP } from '../shopConfig';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSwipeNav } from '../hooks/useSwipeNav';
import { useHeaderToastOffset } from '../hooks/useHeaderToastOffset';
import { useGalleryPinchGrid, type GalleryPinchCommitMeta } from '../hooks/useGalleryPinchGrid';
import {
  computeFocalAnchor,
  computePinchScrollTarget,
  findBestFocalCandidate,
  type FocalCardCandidate,
  type GridColumnCount,
  type PinchFocalPoint
} from '../utils/galleryPinchMath';
import { isAnimationRemoved } from '../utils/animations';
import { SwipeHint } from './SwipeHint';
import { useStore } from '../context/StoreContext';
import {
  Truck,
  Search,
  Phone,
  MapPin,
  Clock,
  FileText,
  ChevronRight,
  ChevronDown,
  CheckCircle2,
  XCircle,
  X,
  Check,
  Plus,
  Key,
  PackageX,
  PackageCheck,
  Loader2,
  RotateCcw,
  Package,
  Copy
} from 'lucide-react';
import { CustomerOrder } from '../types/store';
import { usePersistedState } from '../utils/viewState';
import { orderStatusInfo, isOpenOrderStatus } from '../utils/orderStatus';
import { ordersAlsoDeclined } from '../utils/stockCascade';
import { groupOrdersIntoBatches, type OrderBatch } from '../utils/orderBatch';
import { StockPendingTools } from './StockPendingTools';
import { OrderMoreMenu, isStockPending } from './StockActions';
import { StaffPayBadge } from '../payments/StaffPayBadge'; // [payments]
import { DISTRICT_NAMES } from '../data/nepalLocations';
import { telHref, openRoute } from '../utils/dispatchLinks';
import { copyText } from '../utils/clipboard';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { DeliveryProgressBar } from './DeliveryProgressBar';
import { StaffAvatar } from './ProfilePhoto';
import { OrdersGridSkeleton } from './SkeletonLoaders';
import ManagerLiveTrackPanel from './ManagerLiveTrackPanel';
import { ManagerDispatchSummary, formatOrderWaitTime } from './ManagerDispatchSummary';

const OrderThumb: React.FC<{ src?: string; alt: string; iconSize?: number }> = ({ src, alt, iconSize = 18 }) => {
  const [failed, setFailed] = useState(false);
  const cleanSrc = (src || '').trim();
  if (!cleanSrc || failed) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-100 dark:bg-slate-800/90 text-slate-400 dark:text-slate-500">
        <Package size={iconSize} strokeWidth={1.8} aria-hidden="true" />
      </div>
    );
  }
  return (
    <img
      src={cleanSrc}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      onError={() => setFailed(true)}
      className="w-full h-full object-cover"
    />
  );
};

export const CustomerServicePortal: React.FC = () => {
  const {
    orders,
    groups,
    updateOrderStatus,
    batchUpdateOrderStatus,
    batchMarkOrderPacking,
    markOutOfStock,
    restockProduct,
    settings,
    updateSetting,
    setZoomedImage,
    managerGridColumns: cols,
    setManagerGridColumns,
    catalogLoading
  } = useStore();

  const [searchQuery, setSearchQuery] = usePersistedState<string>('mgr_q', '', (v) => typeof v === 'string');
  const [orderSort, setOrderSort] = usePersistedState<'latest' | 'oldest' | 'common'>('mgr_sort', 'latest', (v) =>
    ['latest', 'oldest', 'common'].includes(String(v))
  );
  const [selectedDistrict, setSelectedDistrict] = usePersistedState<string>('mgr_dist', '', (v) => typeof v === 'string');
  const [isDistrictListOpen, setIsDistrictListOpen] = useState(false);
  const [districtSearch, setDistrictSearch] = useState('');
  const districtMenuRef = useRef<HTMLDivElement>(null);
  const [stockNote, setStockNote] = useState<string | null>(null);
  const [stockSelecting, setStockSelecting] = useState(false);
  const [statusFilter, setStatusFilter] = usePersistedState<'all' | 'pending' | 'completed' | 'cancelled' | 'stock'>(
    'mgr_status',
    'all',
    (v) => ['all', 'pending', 'completed', 'cancelled', 'stock'].includes(String(v))
  );
  const [acceptedSubStage, setAcceptedSubStage] = usePersistedState<'all' | 'to_pack' | 'packing' | 'on_way'>(
    'mgr_substage',
    'all',
    (v) => ['all', 'to_pack', 'packing', 'on_way'].includes(String(v))
  );
  const [codSummaryOpen, setCodSummaryOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const searchInputRef = useRef<HTMLInputElement>(null);
  const opsToolbarRef = useRef<HTMLElement>(null);
  const orderListAnchorRef = useRef<HTMLDivElement>(null);
  const [scrollToListSeq, setScrollToListSeq] = useState(0);

  const requestScrollToOrderList = useCallback(() => {
    setScrollToListSeq((n) => n + 1);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (statusFilter !== 'stock') setStockSelecting(false);
  }, [statusFilter]);

  const [selectedBatch, setSelectedBatch] = useState<OrderBatch | null>(null);
  const [itemStockAsk, setItemStockAsk] = useState<{ kind: 'oos' | 'restock'; orderId: string; productId: string; name: string } | null>(null);
  const [itemStockBusy, setItemStockBusy] = useState(false);
  const [itemStockErr, setItemStockErr] = useState('');

  const allBatches = useMemo(() => groupOrdersIntoBatches(orders), [orders]);
  const activeBatch = useMemo(() => {
    if (!selectedBatch) return null;
    return (
      allBatches.find((b) => b.key === selectedBatch.key) ||
      allBatches.find((b) => b.orderIds.some((id) => selectedBatch.orderIds.includes(id))) ||
      null
    );
  }, [allBatches, selectedBatch]);
  const activeOrder = activeBatch?.leadOrder || null;

  const detailDialogRef = useRef<HTMLDivElement | null>(null);
  const confirmDialogRef = useRef<HTMLDivElement | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleStaffCopy = async (key: string, text: string) => {
    if (!text.trim()) return;
    if (await copyText(text.trim())) {
      setCopiedField(key);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedField(null);
      }, 1800);
    }
  };

  useEffect(() => {
    setItemStockAsk(null);
    setItemStockErr('');
  }, [selectedBatch?.key]);

  const flaggedOutProductIds = useMemo(() => {
    const out = new Set<string>();
    for (const g of groups || []) {
      for (const it of g.items || []) {
        if (it?.isOutOfStock) out.add(it.id);
      }
    }
    if (activeBatch) {
      for (const bo of activeBatch.orders) {
        if (isStockPending(bo)) {
          for (const p of bo.stockHold?.products || []) {
            if (p?.id) out.add(p.id);
          }
        }
      }
    }
    return out;
  }, [groups, activeBatch]);

  useEffect(() => {
    if (!isDistrictListOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (districtMenuRef.current && !districtMenuRef.current.contains(e.target as Node)) {
        setIsDistrictListOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [isDistrictListOpen]);

  // Smooth 1..4 column zoom synced with StoreHeader (via pinch, trackpad, or header 1-4 buttons)
  const multi = cols > 1;
  const animationsDisabled = isAnimationRemoved(settings, 'pageTransitions');
  const [confirm, setConfirm] = useState<{
    kind: 'accept' | 'pack' | 'dispatch' | 'complete' | 'reject';
    ids: string[];
    nums: (number | string)[];
    name: string;
  } | null>(null);

  useDialogA11y({
    isOpen: Boolean(activeBatch && activeOrder),
    containerRef: detailDialogRef,
    onClose: () => setSelectedBatch(null),
    disabled: Boolean(confirm)
  });

  useDialogA11y({
    isOpen: Boolean(confirm),
    containerRef: confirmDialogRef,
    onClose: () => setConfirm(null)
  });

  // Desktop "/" shortcut to jump directly to order search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (activeBatch || confirm) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeBatch, confirm]);

  const chooseCols = useCallback(
    (n: number) => {
      setManagerGridColumns(n);
    },
    [setManagerGridColumns]
  );

  // Focal card scroll anchor across 4 <-> 3 <-> 2 <-> 1 zoom steps
  const gestureFocalRef = useRef<{
    id: string;
    anchorRatio: number;
    targetClientY: number;
    headerClearance: number;
  } | null>(null);
  const pendingScrollAnchorRef = useRef<{
    id: string;
    anchorRatio: number;
    targetClientY: number;
    headerClearance: number;
  } | null>(null);

  const getStickyHeaderClearance = useCallback((): number => {
    if (typeof document === 'undefined') return 72;
    const header = document.querySelector<HTMLElement>('header');
    if (!header) return 72;
    const bottom = header.getBoundingClientRect().bottom;
    return Number.isFinite(bottom) ? Math.max(0, Math.min(180, bottom)) : 72;
  }, []);

  // Auto-scroll smoothly down to the order list whenever a Manager Hub filter/tab is clicked
  useEffect(() => {
    if (scrollToListSeq <= 0 || typeof window === 'undefined') return;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        const anchor = orderListAnchorRef.current;
        if (!anchor) return;
        const headerClearance = getStickyHeaderClearance();
        const toolbar = opsToolbarRef.current;
        const isToolbarSticky =
          toolbar !== null && window.getComputedStyle(toolbar).position === 'sticky';
        const toolbarClearance = isToolbarSticky
          ? Math.min(200, toolbar.getBoundingClientRect().height)
          : 0;
        const topOffset = headerClearance + toolbarClearance + 10;
        const targetY = Math.max(0, anchor.getBoundingClientRect().top + window.scrollY - topOffset);
        const prefersReduced =
          animationsDisabled ||
          (typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        window.scrollTo({
          top: targetY,
          behavior: prefersReduced ? 'auto' : 'smooth'
        });
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [scrollToListSeq, animationsDisabled, getStickyHeaderClearance]);

  const lockFocalCard = useCallback(
    (focalPoint: PinchFocalPoint, container: HTMLDivElement, meta?: GalleryPinchCommitMeta) => {
      const cards = container.querySelectorAll<HTMLElement>('[data-mgr-batch-id]');
      if (!cards.length) return null;

      const candidates: FocalCardCandidate[] = [];
      cards.forEach((card) => {
        const id = card.dataset.mgrBatchId;
        if (!id) return;
        const rect = card.getBoundingClientRect();
        candidates.push({
          id,
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom
        });
      });

      const best = findBestFocalCandidate(candidates, focalPoint);
      if (!best) return null;

      const headerClearance = getStickyHeaderClearance();
      const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 800;
      const effectiveClientY = meta?.isSyntheticCenter
        ? Math.max(headerClearance + 24, Math.min(viewportHeight - 24, (best.top + best.bottom) / 2))
        : focalPoint.clientY;
      const { anchorRatio, targetClientY } = computeFocalAnchor(
        { top: best.top, height: best.bottom - best.top },
        effectiveClientY,
        { headerClearance, viewportHeight }
      );

      const locked = {
        id: best.id,
        anchorRatio,
        targetClientY,
        headerClearance
      };
      gestureFocalRef.current = locked;
      return locked;
    },
    [getStickyHeaderClearance]
  );

  const handlePinchStart = useCallback(
    (focalPoint: PinchFocalPoint, container: HTMLDivElement, meta?: GalleryPinchCommitMeta) => {
      lockFocalCard(focalPoint, container, meta);
    },
    [lockFocalCard]
  );

  const captureFocalCard = useCallback(
    (focalPoint: PinchFocalPoint, container: HTMLDivElement, meta?: GalleryPinchCommitMeta) => {
      const currentLock = gestureFocalRef.current;
      if (currentLock) {
        const escapedId = currentLock.id.replace(/["\\]/g, '\\$&');
        const stillMounted = container.querySelector<HTMLElement>(`[data-mgr-batch-id="${escapedId}"]`);
        if (stillMounted) {
          const headerClearance = getStickyHeaderClearance();
          const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 800;
          const minY = Math.min(viewportHeight - 24, headerClearance + 16);
          const maxY = Math.max(minY, viewportHeight - 24);
          const nextTargetY = meta?.isSyntheticCenter
            ? currentLock.targetClientY
            : Math.max(minY, Math.min(maxY, focalPoint.clientY));
          const updated = {
            id: currentLock.id,
            anchorRatio: currentLock.anchorRatio,
            targetClientY: nextTargetY,
            headerClearance
          };
          gestureFocalRef.current = updated;
          pendingScrollAnchorRef.current = updated;
          return;
        }
      }

      const fresh = lockFocalCard(focalPoint, container, meta);
      if (fresh) {
        pendingScrollAnchorRef.current = fresh;
      }
    },
    [getStickyHeaderClearance, lockFocalCard]
  );

  const handlePinchEnd = useCallback(() => {
    gestureFocalRef.current = null;
  }, []);

  const {
    gridContainerRef,
    setGridContainerRef,
    isPinching,
    previewScale,
    previewOrigin,
    syncPreviewOrigin,
    hudVisible,
    hudColumns
  } = useGalleryPinchGrid<HTMLDivElement>({
    columns: cols,
    onColumnsChange: chooseCols,
    enabled: !activeBatch && !confirm && !isDistrictListOpen && !(statusFilter === 'stock' && stockSelecting),
    reducedMotion: animationsDisabled,
    onPinchStart: handlePinchStart,
    onBeforeColumnChange: captureFocalCard,
    onPinchEnd: handlePinchEnd
  });

  const [btnHud, setBtnHud] = useState<{ visible: boolean; cols: GridColumnCount }>({ visible: false, cols });
  const isMgrHudVisible = Boolean(hudVisible || btnHud.visible);
  const mgrHudTopPx = useHeaderToastOffset(isMgrHudVisible);
  const btnHudTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (btnHudTimerRef.current !== null) window.clearTimeout(btnHudTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onHeaderColsChange = (ev: Event) => {
      const nextCols = (ev as CustomEvent<GridColumnCount>).detail;
      const container = gridContainerRef.current;
      if (container && typeof window !== 'undefined') {
        const focal = { clientX: window.innerWidth / 2, clientY: window.innerHeight * 0.45 };
        const locked = lockFocalCard(focal, container, { isSyntheticCenter: true });
        if (locked) pendingScrollAnchorRef.current = locked;
      }
      gestureFocalRef.current = null;
      if (nextCols >= 1 && nextCols <= 4) {
        setBtnHud({ visible: true, cols: nextCols });
        if (btnHudTimerRef.current !== null) window.clearTimeout(btnHudTimerRef.current);
        btnHudTimerRef.current = window.setTimeout(() => {
          setBtnHud((prev) => ({ ...prev, visible: false }));
          btnHudTimerRef.current = null;
        }, 950);
      }
    };
    window.addEventListener('np:mgr-cols-before', onHeaderColsChange);
    return () => window.removeEventListener('np:mgr-cols-before', onHeaderColsChange);
  }, [gridContainerRef, lockFocalCard]);

  useLayoutEffect(() => {
    const anchor = pendingScrollAnchorRef.current;
    if (!anchor) return;
    pendingScrollAnchorRef.current = null;
    const container = gridContainerRef.current;
    if (!container) return;
    const escapedId = anchor.id.replace(/["\\]/g, '\\$&');
    const card = container.querySelector<HTMLElement>(`[data-mgr-batch-id="${escapedId}"]`);
    if (!card) return;
    const newRect = card.getBoundingClientRect();
    if (newRect.height <= 0) return;

    const maxScrollY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const { nextScrollY, delta } = computePinchScrollTarget({
      currentScrollY: window.scrollY,
      maxScrollY,
      newCardTop: newRect.top,
      newCardHeight: newRect.height,
      anchorRatio: anchor.anchorRatio,
      targetClientY: anchor.targetClientY,
      headerClearance: anchor.headerClearance,
      viewportHeight: window.innerHeight
    });

    if (Math.abs(delta) > 1) {
      const docEl = document.documentElement;
      const prevBehavior = docEl.style.scrollBehavior;
      docEl.style.scrollBehavior = 'auto';
      window.scrollTo({ top: nextScrollY, behavior: 'instant' as ScrollBehavior });
      docEl.style.scrollBehavior = prevBehavior;
    }

    const updatedRect = card.getBoundingClientRect();
    syncPreviewOrigin({
      clientX: updatedRect.left + updatedRect.width / 2,
      clientY: updatedRect.top + updatedRect.height * anchor.anchorRatio
    });
  }, [cols, gridContainerRef, syncPreviewOrigin]);

  // Grid density is driven directly by the selected column count (1, 2, 3, or 4)
  // so every viewport gets a tailored layout without horizontal clipping.

  // Swipe left/right to move between the order filters
  const STATUS_ORDER = ['all', 'pending', 'completed', 'cancelled', 'stock'] as const;
  const swipeRef = useSwipeNav<HTMLDivElement>({
    index: Math.max(0, STATUS_ORDER.indexOf(statusFilter)),
    count: STATUS_ORDER.length,
    wrap: true,
    onChange: (i) => setStatusFilter(STATUS_ORDER[i])
  });

  // Delivery driver phones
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

  // Metrics counts
  const incompleteOrders = orders.filter((o) => o.status === 'pending');
  const totalCount = incompleteOrders.length;
  const completedCount = orders.filter((o) => o.status === 'completed').length;
  // everything that did not end as a delivered sale: cancelled by the customer, rejected by the shop (also after stock), returned after delivery
  const NOT_ACCEPTED = ['cancelled', 'rejected', 'returned'];
  const stockPendingCount = orders.filter(isStockPending).length;
  const cancelledCount = orders.filter((o) => NOT_ACCEPTED.includes(o.status) && !isStockPending(o)).length;
  const pendingCount = orders.filter((o) => o.status === 'accepted' || o.status === 'out_for_delivery').length;
  const toPackCount = orders.filter((o) => o.status === 'accepted' && !o.packingAt).length;
  const packingCount = orders.filter((o) => o.status === 'accepted' && Boolean(o.packingAt)).length;
  const onWayCount = orders.filter((o) => o.status === 'out_for_delivery').length;

  // Filter orders based on status, accepted sub-stage & search query
  const baseFilteredOrders = orders.filter((order) => {
    const hasSearch = Boolean(searchQuery.trim());
    const q = searchQuery.toLowerCase().trim();
    const qClean = q.replace(/[\s\-_+]/g, '');

    if (hasSearch) {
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

      const itemMatch = Boolean(
        Array.isArray(order.items) && order.items.some((it) => (it.name || '').toLowerCase().includes(q))
      );

      const matchesSearch =
        tokenMatch ||
        itemMatch ||
        Boolean(order.orderNumber && String(order.orderNumber).includes(q)) ||
        Boolean(order.id && order.id.toLowerCase().includes(q)) ||
        Boolean(order.customerName && order.customerName.toLowerCase().includes(q)) ||
        Boolean(order.customerNumber && order.customerNumber.toLowerCase().includes(q)) ||
        Boolean(order.phone && order.phone.includes(q)) ||
        Boolean(order.district && order.district.toLowerCase().includes(q)) ||
        Boolean(order.municipality && order.municipality.toLowerCase().includes(q)) ||
        Boolean(order.wardNo && order.wardNo.includes(q)) ||
        Boolean(order.place && order.place.toLowerCase().includes(q)) ||
        Boolean(order.assignedRider && order.assignedRider.toLowerCase().includes(q));

      if (!matchesSearch) return false;
    }

    if (statusFilter === 'all') {
      if (!hasSearch) return order.status === 'pending';
      return true;
    } else if (statusFilter === 'completed') {
      return order.status === 'completed';
    } else if (statusFilter === 'cancelled') {
      return NOT_ACCEPTED.includes(order.status) && !isStockPending(order);
    } else if (statusFilter === 'stock') {
      return isStockPending(order);
    } else if (statusFilter === 'pending') {
      if (acceptedSubStage === 'to_pack') return order.status === 'accepted' && !order.packingAt;
      if (acceptedSubStage === 'packing') return order.status === 'accepted' && Boolean(order.packingAt);
      if (acceptedSubStage === 'on_way') return order.status === 'out_for_delivery';
      return order.status === 'accepted' || order.status === 'out_for_delivery';
    }

    return true;
  });

  // Live incoming order counts per district
  const { districtCounts, totalIncomingDistrictOrders } = useMemo(() => {
    const map = new Map<string, number>();
    let total = 0;
    for (const o of orders) {
      if (!isOpenOrderStatus(o.status)) continue;
      const d = (o.district || '').trim().toLowerCase();
      if (d) map.set(d, (map.get(d) || 0) + 1);
      total++;
    }
    return { districtCounts: map, totalIncomingDistrictOrders: total };
  }, [orders]);

  const districtOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const d of DISTRICT_NAMES) {
      byKey.set(d.toLowerCase(), d);
    }
    for (const o of orders) {
      const raw = (o.district || '').trim();
      if (raw && !byKey.has(raw.toLowerCase())) {
        byKey.set(raw.toLowerCase(), raw);
      }
    }
    const q = districtSearch.trim().toLowerCase();
    return Array.from(byKey.values())
      .filter((name) => !q || name.toLowerCase().includes(q))
      .sort((a, b) => {
        const ca = districtCounts.get(a.toLowerCase()) || 0;
        const cb = districtCounts.get(b.toLowerCase()) || 0;
        if ((ca > 0) !== (cb > 0)) return ca > 0 ? -1 : 1;
        return a.localeCompare(b);
      });
  }, [orders, districtCounts, districtSearch]);

  // Apply Common -> District filter and Latest / Oldest / Common sorting
  const filteredOrders = useMemo(() => {
    const distNorm = selectedDistrict.trim().toLowerCase();
    const list =
      orderSort === 'common' && distNorm
        ? baseFilteredOrders.filter((o) => (o.district || '').trim().toLowerCase() === distNorm)
        : [...baseFilteredOrders];

    const timeOf = (o: CustomerOrder) => {
      const t = o.createdAt ? Date.parse(o.createdAt) : NaN;
      return Number.isFinite(t) ? t : 0;
    };

    list.sort((a, b) => {
      if (orderSort === 'oldest') {
        return timeOf(a) - timeOf(b) || (a.orderNumber || 0) - (b.orderNumber || 0);
      }
      if (orderSort === 'common' && !distNorm) {
        const da = (a.district || '').trim().toLowerCase();
        const db = (b.district || '').trim().toLowerCase();
        if (da !== db) return da.localeCompare(db);
      }
      return timeOf(b) - timeOf(a) || (b.orderNumber || 0) - (a.orderNumber || 0);
    });

    return list;
  }, [baseFilteredOrders, orderSort, selectedDistrict]);

  const batchedOrders = useMemo(() => groupOrdersIntoBatches(filteredOrders), [filteredOrders]);

  const runItemStock = async () => {
    if (!activeBatch || !itemStockAsk || itemStockBusy) return;
    setItemStockBusy(true);
    setItemStockErr('');
    if (itemStockAsk.kind === 'oos') {
      const targetOrderIds = Array.from(
        new Set(
          activeBatch.items
            .filter((r) => r.item.productId === itemStockAsk.productId && !r.item.outOfStock)
            .map((r) => r.orderId)
        )
      );
      const idsToUpdate = targetOrderIds.length > 0 ? targetOrderIds : [itemStockAsk.orderId];
      let lastRes: { ok: boolean; error?: string; partial?: boolean; remainingCount?: number; alsoDeclined?: number; alsoPartial?: number } = {
        ok: false
      };
      // the server declines every other PENDING order with this product in the same call; asking again for one of them would be refused ("already finished")
      const statusOf = (id: string) => orders.find((o) => o.id === id)?.status;
      const pendingIds = idsToUpdate.filter((id) => statusOf(id) === 'pending');
      const callIds = [...(pendingIds.length > 0 ? [pendingIds[0]] : []), ...idsToUpdate.filter((id) => statusOf(id) !== 'pending')];
      for (const oid of callIds) {
        const res = await markOutOfStock(oid, [itemStockAsk.productId]);
        if (!res.ok) {
          setItemStockBusy(false);
          setItemStockErr(res.error || 'Could not update stock. Please try again.');
          return;
        }
        lastRes = res;
      }
      setItemStockBusy(false);
      const remAfterCount = activeBatch.items.filter(
        (r) => !r.item.outOfStock && r.item.productId !== itemStockAsk.productId
      ).length;
      const more = (Number(lastRes.alsoDeclined) || 0) + (Number(lastRes.alsoPartial) || 0);
      const moreText = more ? `, and ${more} other pending order${more > 1 ? 's were' : ' was'} updated too` : '';
      const labelNums = activeBatch.orderNumbers.join(', #');
      if (remAfterCount > 0) {
        setStockNote(
          `${itemStockAsk.name} marked out of stock on #${labelNums}. ${remAfterCount} remaining item${remAfterCount === 1 ? '' : 's'} stay active${moreText}.`
        );
      } else {
        setSelectedBatch(null);
        setStockNote(`${itemStockAsk.name} marked out of stock. #${labelNums} moved to Stock pending${moreText}.`);
      }
    } else {
      const res = await restockProduct(itemStockAsk.productId);
      setItemStockBusy(false);
      if (!res.ok) {
        setItemStockErr(res.error || 'Could not update stock. Please try again.');
        return;
      }
      setStockNote(
        `${itemStockAsk.name} restocked. ${Number(res.orders) || 0} waiting order(s) updated, ${Number(res.customersTold) || 0} customer(s) informed.`
      );
    }
    setItemStockAsk(null);
    setItemStockErr('');
  };

  const formatOrderDate = (isoString?: string): string => {
    if (!isoString) return '—';
    try {
      const d = new Date(isoString);
      if (isNaN(d.getTime())) return '—';
      return d.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      });
    } catch {
      return '—';
    }
  };

  const handleBatchAccept = (orderIds: string[]) => {
    batchUpdateOrderStatus(orderIds, 'accepted');
    if (selectedBatch && orderIds.some((id) => selectedBatch.orderIds.includes(id))) {
      setSelectedBatch({
        ...selectedBatch,
        key: `${selectedBatch.customerKey}::accepted`,
        stageKey: 'accepted',
        status: 'accepted',
        isPacking: false,
        assignedRider: undefined
      });
    }
    setIsDriverSelectorOpen(false);
    setIsCustomDriverOpen(false);
  };

  const handleBatchPack = (orderIds: string[]) => {
    batchMarkOrderPacking(orderIds);
    if (selectedBatch && orderIds.some((id) => selectedBatch.orderIds.includes(id))) {
      setSelectedBatch({
        ...selectedBatch,
        key: `${selectedBatch.customerKey}::packing`,
        stageKey: 'packing',
        status: 'accepted',
        isPacking: true
      });
    }
  };

  const handleBatchDispatch = (orderIds: string[], customPhone?: string) => {
    const driverPhone = customPhone || chosenDriverPhone || settings.defaultDeliveryPhone || driverPhonesList[0] || SHOP.defaultDeliveryPhone;
    batchUpdateOrderStatus(orderIds, 'out_for_delivery', driverPhone);
    if (selectedBatch && orderIds.some((id) => selectedBatch.orderIds.includes(id))) {
      setSelectedBatch({
        ...selectedBatch,
        key: `${selectedBatch.customerKey}::out_for_delivery:${driverPhone.trim()}`,
        stageKey: `out_for_delivery:${driverPhone.trim()}`,
        status: 'out_for_delivery',
        assignedRider: driverPhone
      });
    }
    setIsDriverSelectorOpen(false);
    setIsCustomDriverOpen(false);
  };

  const handleBatchDeliver = (orderIds: string[]) => {
    batchUpdateOrderStatus(orderIds, 'completed');
    setSelectedBatch(null);
  };

  const getNextStepMeta = (batch: OrderBatch) => {
    const n = batch.orders.length;
    if (batch.status === 'pending') {
      return {
        kind: 'accept' as const,
        label: n > 1 ? `Accept All (${n})` : 'Accept',
        shortLabel: 'Accept',
        btnCls: 'bg-emerald-600 hover:bg-emerald-700',
        title: n > 1 ? `Accept all ${n} orders of this customer together` : 'Accept this order'
      };
    }
    if (batch.status === 'accepted' && !batch.isPacking) {
      return {
        kind: 'pack' as const,
        label: n > 1 ? `Packing All (${n})` : 'Packing',
        shortLabel: 'Packing',
        btnCls: 'bg-indigo-600 hover:bg-indigo-700',
        title: n > 1 ? `Mark all ${n} orders as packing` : 'Mark this order as packing'
      };
    }
    if (batch.status === 'accepted' && batch.isPacking) {
      return {
        kind: 'dispatch' as const,
        label: n > 1 ? `On the Way (${n})` : 'On the Way',
        shortLabel: 'On Way',
        btnCls: 'bg-sky-600 hover:bg-sky-700',
        title: n > 1 ? `Select driver and dispatch ${n} orders` : 'Select driver and send on the way'
      };
    }
    if (batch.status === 'out_for_delivery') {
      return {
        kind: 'complete' as const,
        label: n > 1 ? `Delivered (${n})` : 'Delivered',
        shortLabel: 'Delivered',
        btnCls: 'bg-[#1d6eed] hover:bg-blue-700',
        title: n > 1 ? `Mark all ${n} orders delivered` : 'Mark this order delivered'
      };
    }
    return null;
  };

  const askConfirmBatch = (batch: OrderBatch) => {
    const next = getNextStepMeta(batch);
    if (!next) return;
    setCustomDriverError('');
    setIsDriverSelectorOpen(false);
    setConfirm({
      kind: next.kind,
      ids: batch.orderIds,
      nums: batch.orderNumbers,
      name: batch.leadOrder.customerName
    });
  };
  const askRejectOrderOrBatch = (order: CustomerOrder, batch?: OrderBatch) => {
    if (batch && batch.orders.length > 1) {
      setConfirm({
        kind: 'reject',
        ids: batch.orderIds,
        nums: batch.orderNumbers,
        name: batch.leadOrder.customerName
      });
      return;
    }
    setConfirm({ kind: 'reject', ids: [order.id], nums: [order.orderNumber || '?'], name: order.customerName });
  };
  const runConfirmed = () => {
    if (!confirm) return;
    if (confirm.kind === 'accept') {
      handleBatchAccept(confirm.ids);
    } else if (confirm.kind === 'pack') {
      handleBatchPack(confirm.ids);
    } else if (confirm.kind === 'dispatch') {
      let driverToUse = chosenDriverPhone;
      if (isCustomDriverOpen && customDriverInput.trim()) {
        const applied = applyCustomDriver();
        if (!applied) return;
        driverToUse = applied;
      }
      handleBatchDispatch(confirm.ids, driverToUse);
    } else if (confirm.kind === 'reject') {
      if (confirm.ids.length === 1) updateOrderStatus(confirm.ids[0], 'rejected');
      else batchUpdateOrderStatus(confirm.ids, 'rejected');
      if (activeBatch && confirm.ids.every((id) => activeBatch.orderIds.includes(id))) {
        setSelectedBatch(null);
      }
    } else {
      handleBatchDeliver(confirm.ids);
    }
    setConfirm(null);
  };

  const actionButton = (batch: OrderBatch, cls: string) => {
    const next = getNextStepMeta(batch);
    if (!next) return null;
    return (
      <button
        type="button"
        onClick={() => askConfirmBatch(batch)}
        className={`${cls} ${next.btnCls} active:scale-[0.98] text-white font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap`}
        title={next.title}
      >
        {next.kind === 'dispatch' ? (
          <Truck size={14} strokeWidth={2.5} />
        ) : next.kind === 'pack' ? (
          <Package size={14} strokeWidth={2.5} />
        ) : (
          <Check size={14} strokeWidth={2.75} />
        )}
        <span>{next.label}</span>
      </button>
    );
  };

  const renderStatusPill = (batch: OrderBatch) => {
    const st = batch.status;
    if (st === 'completed') {
      return (
        <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300 font-semibold text-xs whitespace-nowrap">
          <CheckCircle2 size={14} strokeWidth={2.25} className="shrink-0" />
          <span>{orderStatusInfo('completed').label}</span>
        </span>
      );
    }
    if (st === 'rejected' || st === 'returned') {
      return (
        <span
          className={`inline-flex items-center gap-1.5 font-semibold text-xs whitespace-nowrap ${
            st === 'rejected'
              ? 'text-rose-700 dark:text-rose-300'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          {st === 'rejected' ? (
            <XCircle size={14} strokeWidth={2.25} className="shrink-0" />
          ) : (
            <RotateCcw size={14} strokeWidth={2.25} className="shrink-0" />
          )}
          <span>{orderStatusInfo(st).label}</span>
        </span>
      );
    }
    if (st === 'cancelled') {
      return (
        <span className="inline-flex items-center gap-1.5 text-rose-700 dark:text-rose-300 font-semibold text-xs whitespace-nowrap">
          <XCircle size={14} strokeWidth={2.25} className="shrink-0" />
          <span>{orderStatusInfo('cancelled').label}</span>
        </span>
      );
    }
    if (st === 'out_for_delivery') {
      return (
        <span className="inline-flex items-center gap-1.5 text-sky-700 dark:text-sky-300 font-semibold text-xs whitespace-nowrap">
          <Truck size={14} strokeWidth={2.25} className="shrink-0" />
          <span>{orderStatusInfo('out_for_delivery').short}</span>
        </span>
      );
    }
    if (st === 'accepted') {
      return (
        <span
          data-testid="status-accepted"
          className={`inline-flex items-center gap-1.5 font-semibold text-xs whitespace-nowrap ${
            batch.isPacking ? 'text-indigo-700 dark:text-indigo-300' : 'text-teal-700 dark:text-teal-300'
          }`}
        >
          {batch.isPacking ? (
            <Package size={14} strokeWidth={2.25} className="shrink-0" />
          ) : (
            <CheckCircle2 size={14} strokeWidth={2.25} className="shrink-0" />
          )}
          <span>{batch.isPacking ? 'Packing' : orderStatusInfo('accepted').label}</span>
        </span>
      );
    }
    if (st === 'pending' || !st) {
      return (
        <span
          data-testid="status-pending"
          className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-300 font-semibold text-xs whitespace-nowrap"
        >
          <Clock size={14} strokeWidth={2.25} className="shrink-0" />
          <span>{orderStatusInfo('pending').label}</span>
        </span>
      );
    }
    return (
      <span
        data-testid="status-other"
        className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-semibold text-xs whitespace-nowrap"
      >
        <span>{orderStatusInfo(st).label}</span>
      </span>
    );
  };

  const pipelineTotal = totalCount + pendingCount + completedCount;
  const placedPct = pipelineTotal > 0 ? (totalCount / pipelineTotal) * 100 : 0;
  const transitPct = pipelineTotal > 0 ? (pendingCount / pipelineTotal) * 100 : 0;
  const donePct = pipelineTotal > 0 ? (completedCount / pipelineTotal) * 100 : 0;
  const completionRate = pipelineTotal > 0 ? Math.round(donePct) : 0;

  const filterTiles = [
    {
      id: 'all' as const,
      label: 'New Orders',
      count: totalCount,
      dotCls: 'bg-amber-500',
      activeCls: 'bg-slate-900 dark:bg-sky-600 text-white border-slate-900 dark:border-sky-500',
      badgeCls: 'text-sky-700 dark:text-sky-300'
    },
    {
      id: 'pending' as const,
      label: 'Accepted',
      count: pendingCount,
      dotCls: 'bg-sky-500',
      activeCls: 'bg-slate-900 dark:bg-sky-600 text-white border-slate-900 dark:border-sky-500',
      badgeCls: 'text-amber-700 dark:text-amber-300'
    },
    {
      id: 'completed' as const,
      label: 'Completed',
      count: completedCount,
      dotCls: 'bg-emerald-500',
      activeCls: 'bg-slate-900 dark:bg-sky-600 text-white border-slate-900 dark:border-sky-500',
      badgeCls: 'text-emerald-700 dark:text-emerald-300'
    },
    {
      id: 'cancelled' as const,
      label: 'Cancelled',
      count: cancelledCount,
      dotCls: 'bg-rose-500',
      activeCls: 'bg-slate-900 dark:bg-sky-600 text-white border-slate-900 dark:border-sky-500',
      badgeCls: 'text-rose-700 dark:text-rose-300'
    },
    {
      id: 'stock' as const,
      label: 'Stock Pending',
      count: stockPendingCount,
      dotCls: 'bg-rose-500',
      activeCls: 'bg-slate-900 dark:bg-sky-600 text-white border-slate-900 dark:border-sky-500',
      badgeCls: 'text-rose-700 dark:text-rose-300'
    }
  ];

  const activeFilterLabel = filterTiles.find((t) => t.id === statusFilter)?.label || 'Orders';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090d16] text-slate-900 dark:text-slate-100 py-3.5 sm:py-5 px-3 sm:px-6 max-w-7xl mx-auto w-full space-y-4 font-sans">
      {/* 1. Clean Manager Hub Operations Bar */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200/90 dark:border-slate-800 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <Truck size={18} strokeWidth={2.2} className="text-sky-600 dark:text-sky-400 shrink-0" />
              <h1 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white truncate">
                Manager Hub
              </h1>
            </div>
            <span className="sm:hidden text-xs font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400 shrink-0">
              {completionRate}% done
            </span>
          </div>

          <div
            className="flex flex-col sm:items-end gap-1.5 min-w-0 sm:w-72"
            aria-label="Overall delivery pipeline progress"
            data-testid="dashboard-delivery-pipeline"
          >
            <div className="hidden sm:flex items-center justify-end gap-2.5 text-xs font-medium">
              <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                {totalCount} new · {pendingCount} transit · {completedCount} done
              </span>
              <span className="font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                {completionRate}%
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
              <div
                style={{ width: `${donePct}%` }}
                title={`Delivered: ${completedCount}`}
                className="h-full bg-emerald-500 transition-[width] duration-500 ease-out"
              />
              <div
                style={{ width: `${transitPct}%` }}
                title={`In Transit: ${pendingCount}`}
                className="h-full bg-sky-500 transition-[width] duration-500 ease-out"
              />
              <div
                style={{ width: `${placedPct}%` }}
                title={`New Orders: ${totalCount}`}
                className="h-full bg-amber-400 transition-[width] duration-500 ease-out"
              />
            </div>
          </div>
        </div>

        {/* Clean Compact Status Filter Tabs */}
        <div className="flex flex-wrap items-center gap-2">
          {filterTiles.map((tile) => {
            const active = statusFilter === tile.id;
            return (
              <button
                key={tile.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setStatusFilter(tile.id);
                  requestScrollToOrderList();
                }}
                className={`min-h-9 rounded-lg px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-2 border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? tile.activeCls
                    : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span>{tile.label}</span>
                <span
                  className={`font-mono font-bold tabular-nums text-xs ${
                    active ? 'text-white/95' : tile.badgeCls
                  }`}
                >
                  {tile.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Today's Dispatch & Rider COD Reconciliation Snapshot */}
        <ManagerDispatchSummary
          batches={allBatches}
          nowMs={nowMs}
          expanded={codSummaryOpen}
          onToggle={() => setCodSummaryOpen((v) => !v)}
          copiedField={copiedField}
          onCopy={(key, text) => void handleStaffCopy(key, text)}
          onFilterRider={(riderPhone) => {
            setStatusFilter('pending');
            setAcceptedSubStage('on_way');
            setSearchQuery(riderPhone);
            setCodSummaryOpen(false);
            requestScrollToOrderList();
          }}
        />
      </section>

      {stockNote && (
        <div
          role="status"
          className="flex items-start justify-between gap-2.5 p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 text-xs sm:text-sm font-medium"
        >
          <span className="min-w-0 break-words">{stockNote}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setStockNote(null)} className="cursor-pointer shrink-0 p-1">
            <X size={15} />
          </button>
        </div>
      )}

      {/* 2. Unified Operations Toolbar (sticky on desktop, normal flow on mobile) */}
      <section
        ref={opsToolbarRef}
        className="space-y-2.5 sm:sticky sm:top-16 z-20 sm:bg-slate-50/95 sm:dark:bg-[#090d16]/95 sm:backdrop-blur-xs sm:py-1.5 sm:-mx-1 sm:px-1 rounded-xl"
      >
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
          {/* Search */}
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  if (searchQuery) {
                    setSearchQuery('');
                  } else {
                    searchInputRef.current?.blur();
                  }
                }
              }}
              placeholder="Search token, customer, phone, location, rider, or product..."
              className="w-full h-10 pl-10 pr-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-sm text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-600"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-lg cursor-pointer"
              >
                <X size={15} />
              </button>
            ) : (
              <kbd
                aria-hidden="true"
                className="hidden sm:inline-flex items-center justify-center absolute right-3 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[11px] font-mono font-semibold text-slate-400 dark:text-slate-500 border border-slate-200 dark:border-slate-700 rounded bg-slate-50 dark:bg-slate-800 pointer-events-none"
              >
                /
              </kbd>
            )}
          </div>

          {/* Sort */}
          <div
            role="group"
            aria-label="Order sort"
            className="h-10 grid grid-cols-3 sm:inline-flex items-stretch gap-1 p-1 bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-xl select-none shrink-0"
          >
            {(
              [
                { id: 'latest', label: 'Latest' },
                { id: 'oldest', label: 'Oldest' },
                { id: 'common', label: 'Common' }
              ] as const
            ).map((opt) => {
              const active = orderSort === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setOrderSort(opt.id);
                    if (opt.id !== 'common') {
                      setSelectedDistrict('');
                      setIsDistrictListOpen(false);
                      setDistrictSearch('');
                      requestScrollToOrderList();
                    }
                  }}
                  className={`px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center ${
                    active
                      ? 'bg-slate-900 dark:bg-sky-600 text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Accepted Sub-Stage Filter Bar (separates To Pack, Packing, and On the Way) */}
        {statusFilter === 'pending' && (
          <div
            className="flex flex-wrap items-center justify-between gap-2"
            data-testid="mgr-accepted-substages"
          >
            <div
              role="group"
              aria-label="Accepted workflow stage"
              className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-xl"
            >
              {(
                [
                  { id: 'all', label: 'All Active', count: pendingCount },
                  { id: 'to_pack', label: 'To Pack', count: toPackCount },
                  { id: 'packing', label: 'Packing', count: packingCount },
                  { id: 'on_way', label: 'On the Way', count: onWayCount }
                ] as const
              ).map((stage) => {
                const active = acceptedSubStage === stage.id;
                return (
                  <button
                    key={stage.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setAcceptedSubStage(stage.id);
                      requestScrollToOrderList();
                    }}
                    className={`min-h-8 px-2.5 sm:px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <span>{stage.label}</span>
                    <span
                      className={`font-mono text-[11px] font-bold tabular-nums ${
                        active ? 'text-sky-700 dark:text-sky-300' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {stage.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {acceptedSubStage === 'packing' && driverPhonesList.length > 0 && (
              <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 overflow-x-auto max-w-full">
                <span className="font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                  Active rider:
                </span>
                {driverPhonesList.slice(0, 4).map((ph) => {
                  const selected = ph === chosenDriverPhone;
                  return (
                    <button
                      key={ph}
                      type="button"
                      onClick={() => {
                        setChosenDriverPhone(ph);
                        updateSetting('defaultDeliveryPhone', ph);
                      }}
                      className={`min-h-8 px-2.5 rounded-lg font-mono text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        selected
                          ? 'bg-sky-600 text-white border-sky-600'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {ph}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Common District Filter */}
        {orderSort === 'common' && (
          <div ref={districtMenuRef} className="relative max-w-md">
            <div className="flex items-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <button
                type="button"
                onClick={() => setIsDistrictListOpen((v) => !v)}
                aria-expanded={isDistrictListOpen}
                className="flex-1 min-h-11 flex items-center justify-between gap-2 px-3.5 py-2 text-xs sm:text-sm cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors min-w-0"
              >
                <span className="flex items-center gap-2 shrink-0 font-bold text-slate-700 dark:text-slate-200">
                  <MapPin size={15} className="text-[#0369a1] dark:text-sky-400 shrink-0" />
                  <span>District</span>
                </span>
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className={`truncate font-bold ${
                      selectedDistrict ? 'text-[#0369a1] dark:text-sky-300' : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {selectedDistrict || 'All Districts'}
                  </span>
                  <span className="text-xs font-mono font-bold text-[#0369a1] dark:text-sky-300 tabular-nums shrink-0">
                    ({selectedDistrict ? districtCounts.get(selectedDistrict.trim().toLowerCase()) || 0 : totalIncomingDistrictOrders})
                  </span>
                  <ChevronDown
                    size={15}
                    className={`text-slate-400 shrink-0 transition-transform ${isDistrictListOpen ? 'rotate-180' : ''}`}
                  />
                </span>
              </button>

              {selectedDistrict && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDistrict('');
                    setDistrictSearch('');
                  }}
                  aria-label="Clear district"
                  className="min-h-11 px-3 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 border-l border-slate-200 dark:border-slate-800 cursor-pointer shrink-0"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {isDistrictListOpen && (
              <div className="absolute left-0 right-0 z-30 mt-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg overflow-hidden">
                <div className="relative p-2 border-b border-slate-100 dark:border-slate-800">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-4.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={districtSearch}
                    onChange={(e) => setDistrictSearch(e.target.value)}
                    placeholder="Search district..."
                    className="w-full pl-8 pr-7 py-1.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                  {districtSearch && (
                    <button
                      type="button"
                      onClick={() => setDistrictSearch('')}
                      aria-label="Clear district search"
                      className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>

                <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60">
                  {!districtSearch.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDistrict('');
                        setIsDistrictListOpen(false);
                        setDistrictSearch('');
                        requestScrollToOrderList();
                      }}
                      className={`w-full flex items-center justify-between px-3.5 py-2.5 text-xs sm:text-sm text-left cursor-pointer transition-colors ${
                        !selectedDistrict
                          ? 'bg-sky-50 dark:bg-sky-950/40 text-[#0369a1] dark:text-sky-300 font-bold'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 font-semibold'
                      }`}
                    >
                      <span>All Districts</span>
                      <span className="font-mono text-xs font-bold tabular-nums">{totalIncomingDistrictOrders}</span>
                    </button>
                  )}

                  {districtOptions.map((district) => {
                    const count = districtCounts.get(district.toLowerCase()) || 0;
                    const active = selectedDistrict.toLowerCase() === district.toLowerCase();
                    return (
                      <button
                        key={district}
                        type="button"
                        onClick={() => {
                          setSelectedDistrict(district);
                          setIsDistrictListOpen(false);
                          setDistrictSearch('');
                          requestScrollToOrderList();
                        }}
                        className={`w-full flex items-center justify-between px-3.5 py-2.5 text-xs sm:text-sm text-left cursor-pointer transition-colors ${
                          active
                            ? 'bg-sky-50 dark:bg-sky-950/40 text-[#0369a1] dark:text-sky-300 font-bold'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <span className={count > 0 ? 'font-bold' : 'font-medium'}>{district}</span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`font-mono text-xs font-bold tabular-nums ${
                              count > 0 ? 'text-[#0369a1] dark:text-sky-300' : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {count}
                          </span>
                          {active && <Check size={14} className="text-[#0369a1] dark:text-sky-300" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 3. Order List */}
      <div ref={swipeRef} className="space-y-3 min-h-[50vh] touch-pan-y">
        <div ref={orderListAnchorRef} className="flex items-center justify-between gap-2 px-0.5 scroll-mt-24">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
            <span className="text-slate-800 dark:text-slate-200 font-bold">{activeFilterLabel}</span>
            <span aria-hidden="true"> · </span>
            <span>
              {batchedOrders.length} {batchedOrders.length === 1 ? 'customer' : 'customers'}
            </span>
            {filteredOrders.length !== batchedOrders.length && (
              <>
                <span aria-hidden="true"> · </span>
                <span>{filteredOrders.length} orders</span>
              </>
            )}
          </div>
          <SwipeHint index={Math.max(0, STATUS_ORDER.indexOf(statusFilter))} count={STATUS_ORDER.length} />
        </div>

        {statusFilter === 'stock' && (
          <StockPendingTools waiting={orders.filter(isStockPending)} onNote={(t) => setStockNote(t)} onSelecting={setStockSelecting} />
        )}

        <div
          ref={setGridContainerRef}
          data-testid="mgr-orders-grid"
          hidden={statusFilter === 'stock' && stockSelecting}
          className={`${multi ? 'grid items-stretch' : 'space-y-3 min-w-0 max-w-full'} ${
            cols === 4
              ? 'gap-1.5 sm:gap-2.5'
              : cols === 3
              ? 'gap-2 sm:gap-2.5 lg:gap-3'
              : cols === 2
              ? 'gap-2.5 sm:gap-3'
              : ''
          } ${
            isPinching ? 'will-change-transform' : animationsDisabled ? '' : 'transition-transform duration-150 ease-out'
          }`}
          style={{
            ...(multi ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` } : {}),
            transformOrigin: previewOrigin,
            transform: previewScale !== 1 ? `scale(${previewScale})` : undefined,
            overflowAnchor: isPinching ? 'none' : undefined
          }}
        >
          {catalogLoading && batchedOrders.length === 0 ? (
            <OrdersGridSkeleton columns={cols} />
          ) : batchedOrders.length === 0 ? (
            <div
              style={multi ? { gridColumn: '1 / -1' } : undefined}
              className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 sm:p-10 text-center"
            >
              <p className="text-sm font-bold text-slate-800 dark:text-slate-200">No orders found matching this filter.</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Try switching status filters above or clearing your search query.
              </p>
            </div>
          ) : (
            batchedOrders.map((batch, idx) => {
              const order = batch.leadOrder;
              const isMultiBatch = batch.orders.length > 1;
              const orderNum = order.orderNumber || orders.length - idx;
              const total = batch.toPay;
              const dateStr = formatOrderDate(batch.latestCreatedAt || order.createdAt);
              const waitMeta = formatOrderWaitTime(
                batch.earliestCreatedAt || order.createdAt,
                nowMs,
                batch.status === 'pending'
              );
              const waitCls =
                waitMeta.urgency === 'overdue'
                  ? 'text-rose-700 dark:text-rose-400 font-bold'
                  : waitMeta.urgency === 'warn'
                  ? 'text-amber-700 dark:text-amber-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400';
              const activeLines = batch.items.filter((r) => !r.item.outOfStock);
              const displayLines = activeLines.length > 0 ? activeLines : batch.items;
              const activeItemQty = activeLines.reduce((n, r) => n + (r.item.quantity || 1), 0);
              const leadItem = displayLines[0]?.item;
              const leadImg = leadItem?.imageUrl?.trim() || '';
              const leadProductName = leadItem?.name?.trim() || 'Order item';
              const extraLinesCount = Math.max(0, displayLines.length - 1);
              const qLower = searchQuery.toLowerCase().trim();
              const qClean = qLower.replace(/[\s\-_+]/g, '');
              const matchedTokens = qLower
                ? batch.tokens.filter((tok) => {
                    const tl = tok.toLowerCase();
                    return tl.includes(qLower) || tl.replace(/[\s\-_+]/g, '').includes(qClean);
                  })
                : [];
              const tokHit = matchedTokens.length > 0;
              const nextStep = getNextStepMeta(batch);
              const isActionable = Boolean(nextStep);

              const statusMeta =
                batch.status === 'accepted' && batch.isPacking
                  ? { short: 'Packing', textCls: 'text-indigo-700 dark:text-indigo-300', barCls: 'bg-indigo-500' }
                  : batch.status === 'completed'
                  ? { short: orderStatusInfo('completed').short, textCls: 'text-emerald-700 dark:text-emerald-300', barCls: 'bg-emerald-500' }
                  : batch.status === 'out_for_delivery'
                  ? { short: orderStatusInfo('out_for_delivery').short, textCls: 'text-sky-700 dark:text-sky-300', barCls: 'bg-sky-500' }
                  : batch.status === 'cancelled' || batch.status === 'rejected'
                  ? { short: orderStatusInfo(batch.status).short, textCls: 'text-rose-700 dark:text-rose-300', barCls: 'bg-rose-500' }
                  : batch.status === 'returned'
                  ? { short: orderStatusInfo('returned').short, textCls: 'text-slate-600 dark:text-slate-400', barCls: 'bg-slate-400' }
                  : batch.status === 'accepted'
                  ? { short: orderStatusInfo('accepted').short, textCls: 'text-teal-700 dark:text-teal-300', barCls: 'bg-teal-500' }
                  : { short: orderStatusInfo(batch.status || 'pending').short, textCls: 'text-amber-700 dark:text-amber-300', barCls: 'bg-amber-400 dark:bg-amber-500' };

              const openDetailsOnKey = (e: React.KeyboardEvent<HTMLElement>) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedBatch(batch);
                }
              };

              /* ==================== TIER 4: 4-COLUMN VISUAL TILE ==================== */
              if (cols === 4) {
                return (
                  <article
                    key={`srv-ord-card-${batch.key}-${idx}`}
                    data-testid={`mgr-batch-card-${idx}`}
                    data-mgr-batch-id={batch.key}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedBatch(batch)}
                    onKeyDown={openDetailsOnKey}
                    aria-label={`Order #${orderNum}, ${leadProductName} for ${order.customerName}, ${statusMeta.short}, Rs. ${total.toLocaleString()}`}
                    className={`bg-white dark:bg-slate-900 rounded-xl border transition-colors flex flex-col min-w-0 overflow-hidden cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                      tokHit
                        ? 'border-amber-500 ring-2 ring-amber-400/70'
                        : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className={`h-1 w-full shrink-0 ${statusMeta.barCls}`} aria-hidden="true" />
                    <div className="relative w-full aspect-square bg-slate-100 dark:bg-slate-800 overflow-hidden shrink-0">
                      <OrderThumb src={leadImg} alt={leadProductName} iconSize={18} />
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-1.5 pt-4 pb-1 flex items-end justify-between gap-1 min-w-0">
                        <span className="font-mono text-[10px] sm:text-xs font-bold text-white tabular-nums truncate">
                          #{orderNum}
                        </span>
                        {(extraLinesCount > 0 || activeItemQty > 1) && (
                          <span className="font-mono text-[10px] sm:text-[11px] font-bold text-white/95 tabular-nums shrink-0">
                            {extraLinesCount > 0 ? `+${extraLinesCount}` : `×${activeItemQty}`}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="p-1.5 sm:p-2.5 flex-1 flex flex-col justify-between gap-1 min-w-0">
                      <div className="space-y-0.5 min-w-0">
                        <h3
                          className="text-[11px] sm:text-xs font-bold text-slate-900 dark:text-white leading-tight truncate"
                          title={leadProductName}
                        >
                          {leadProductName}
                        </h3>
                        <p
                          className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 leading-tight truncate"
                          title={order.customerName}
                        >
                          {order.customerName}
                        </p>
                        {tokHit && (
                          <p className="text-[10px] font-mono font-bold text-amber-700 dark:text-amber-300 truncate">
                            {matchedTokens[0]}
                          </p>
                        )}
                      </div>

                      <div className="pt-1 border-t border-slate-100 dark:border-slate-800/80 space-y-0.5 min-w-0">
                        <div className="flex items-center justify-between gap-1 text-[10px] sm:text-[11px] leading-tight min-w-0 tabular-nums">
                          <span className={`font-semibold truncate ${statusMeta.textCls}`}>
                            {statusMeta.short}
                          </span>
                          <span className={`font-mono shrink-0 ${waitCls}`}>
                            {waitMeta.shortLabel}
                          </span>
                        </div>
                        <span className="block text-[10px] sm:text-xs font-mono font-extrabold tabular-nums text-slate-900 dark:text-white leading-tight truncate">
                          Rs.{total.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  </article>
                );
              }

              /* ==================== TIER 3: 3-COLUMN QUICK-SCAN CARD ==================== */
              if (cols === 3) {
                return (
                  <article
                    key={`srv-ord-card-${batch.key}-${idx}`}
                    data-testid={`mgr-batch-card-${idx}`}
                    data-mgr-batch-id={batch.key}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedBatch(batch)}
                    onKeyDown={openDetailsOnKey}
                    aria-label={`Order #${orderNum}, ${leadProductName} for ${order.customerName}, ${statusMeta.short}, Rs. ${total.toLocaleString()}`}
                    className={`bg-white dark:bg-slate-900 rounded-xl border transition-colors flex flex-col min-w-0 overflow-hidden cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                      tokHit
                        ? 'border-amber-500 ring-2 ring-amber-400/70'
                        : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className={`h-1 w-full shrink-0 ${statusMeta.barCls}`} aria-hidden="true" />
                    <div className="relative w-full aspect-[4/3] bg-slate-100 dark:bg-slate-800 overflow-hidden shrink-0">
                      <OrderThumb src={leadImg} alt={leadProductName} iconSize={20} />
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-2 pt-5 pb-1.5 flex items-end justify-between gap-1 min-w-0">
                        <span className="font-mono text-[10px] sm:text-xs font-bold text-white tabular-nums truncate">
                          #{orderNum}
                          {isMultiBatch ? `+${batch.orders.length - 1}` : ''}
                        </span>
                        {(extraLinesCount > 0 || activeItemQty > 1) && (
                          <span className="font-mono text-[10px] sm:text-[11px] font-bold text-white/95 tabular-nums shrink-0">
                            {extraLinesCount > 0 ? `+${extraLinesCount}` : `×${activeItemQty}`}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="p-2 sm:p-3 flex-1 flex flex-col justify-between gap-2 min-w-0">
                      <div className="space-y-0.5 min-w-0">
                        <h3
                          className="text-[11px] sm:text-xs font-bold text-slate-900 dark:text-white leading-snug line-clamp-1 sm:line-clamp-2 break-words"
                          title={leadProductName}
                        >
                          {leadProductName}
                        </h3>
                        <p
                          className="text-[11px] sm:text-xs font-medium text-slate-600 dark:text-slate-300 leading-tight truncate"
                          title={order.customerName}
                        >
                          {order.customerName}
                        </p>
                        <div className="flex items-center gap-1 text-[10px] sm:text-[11px] leading-tight min-w-0 tabular-nums pt-0.5">
                          <span className={`font-semibold truncate ${statusMeta.textCls}`}>{statusMeta.short}</span>
                          <span className="text-slate-300 dark:text-slate-600 shrink-0" aria-hidden="true">·</span>
                          <span className="text-slate-500 dark:text-slate-400 shrink-0">
                            {activeItemQty} {activeItemQty === 1 ? 'pc' : 'pcs'}
                          </span>
                          <span className="text-slate-300 dark:text-slate-600 shrink-0" aria-hidden="true">·</span>
                          <span className={`font-mono shrink-0 ${waitCls}`} title={`Placed ${waitMeta.label}`}>
                            {waitMeta.shortLabel}
                          </span>
                        </div>
                        {tokHit && (
                          <p className="text-[10px] sm:text-[11px] font-mono font-bold text-amber-700 dark:text-amber-300 truncate pt-0.5">
                            {matchedTokens[0]}
                          </p>
                        )}
                      </div>

                      <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5 min-w-0">
                        <span className="block text-xs sm:text-sm font-extrabold font-mono tabular-nums text-slate-900 dark:text-white truncate">
                          Rs.{total.toLocaleString()}
                        </span>
                        {nextStep ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              askConfirmBatch(batch);
                            }}
                            onKeyDown={(e) => e.stopPropagation()}
                            title={nextStep.title}
                            className={`w-full min-h-8 px-1.5 sm:px-2.5 rounded-lg text-[11px] sm:text-xs font-bold text-white cursor-pointer truncate whitespace-nowrap transition-all active:scale-[0.98] ${nextStep.btnCls}`}
                          >
                            {nextStep.shortLabel}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedBatch(batch);
                            }}
                            onKeyDown={(e) => e.stopPropagation()}
                            className="w-full min-h-8 px-1.5 sm:px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] sm:text-xs font-semibold cursor-pointer truncate whitespace-nowrap transition-colors"
                          >
                            Details
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              }

              /* ==================== TIER 2: 2-COLUMN BALANCED WORKING CARD ==================== */
              if (cols === 2) {
                return (
                  <article
                    key={`srv-ord-card-${batch.key}-${idx}`}
                    data-testid={`mgr-batch-card-${idx}`}
                    data-mgr-batch-id={batch.key}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedBatch(batch)}
                    onKeyDown={openDetailsOnKey}
                    aria-label={`Order #${orderNum}, ${leadProductName} for ${order.customerName}, ${statusMeta.short}, Rs. ${total.toLocaleString()}`}
                    className={`bg-white dark:bg-slate-900 rounded-2xl border transition-colors flex flex-col justify-between min-w-0 max-w-full overflow-hidden p-2.5 sm:p-4 gap-2.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                      tokHit
                        ? 'border-amber-500 ring-2 ring-amber-400/70'
                        : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="space-y-2.5 min-w-0">
                      {/* Row 1: Order number + status (never squeezes customer name) */}
                      <div className="flex items-center justify-between gap-1.5 min-w-0">
                        <span className="font-mono text-xs font-bold text-sky-700 dark:text-sky-300 tabular-nums truncate">
                          #{orderNum}
                          {isMultiBatch ? ` +${batch.orders.length - 1}` : ''}
                        </span>
                        <span className={`text-[11px] sm:text-xs font-semibold whitespace-nowrap shrink-0 ${statusMeta.textCls}`}>
                          {statusMeta.short}
                        </span>
                      </div>

                      {/* Row 2: Customer identity with full card width */}
                      <div className="flex items-center gap-2 min-w-0">
                        <StaffAvatar
                          customerNumber={order.customerNumber}
                          name={order.customerName}
                          size={30}
                        />
                        <div className="min-w-0 flex-1">
                          <h3
                            className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white leading-snug truncate"
                            title={order.customerName}
                          >
                            {order.customerName}
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                            <span>{order.district || dateStr}</span>
                            <span aria-hidden="true"> · </span>
                            <span className={`font-mono ${waitCls}`}>
                              {waitMeta.urgencyLabel ? `${waitMeta.urgencyLabel} ${waitMeta.shortLabel}` : waitMeta.label}
                            </span>
                          </p>
                        </div>
                      </div>

                      {/* Row 3: Product thumbnail + product name + quantity */}
                      <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 min-w-0">
                        <div className="relative w-10 h-10 sm:w-11 sm:h-11 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 shrink-0">
                          <OrderThumb src={leadImg} alt={leadProductName} iconSize={16} />
                          {extraLinesCount > 0 && (
                            <span className="absolute inset-x-0 bottom-0 bg-black/70 text-white text-[10px] font-mono font-bold text-center leading-tight py-0.5 tabular-nums">
                              +{extraLinesCount}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p
                            className="text-xs sm:text-[13px] font-semibold text-slate-800 dark:text-slate-100 leading-snug line-clamp-2 break-words"
                            title={leadProductName}
                          >
                            {leadProductName}
                            {extraLinesCount > 0 ? ` +${extraLinesCount} more` : ''}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate mt-0.5">
                            {isMultiBatch ? `${batch.orders.length} orders · ` : ''}
                            {activeItemQty} item{activeItemQty === 1 ? '' : 's'}
                            {batch.oosItemsCount > 0 ? ` · ${batch.oosItemsCount} OOS` : ''}
                          </p>
                        </div>
                      </div>

                      {/* Row 4: Quick phone + copy + payment + matched token */}
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center justify-between gap-1.5 min-w-0">
                          <a
                            href={telHref(order.phone)}
                            onClick={(e) => e.stopPropagation()}
                            onKeyDown={(e) => e.stopPropagation()}
                            title="Call this customer"
                            data-testid="call-link"
                            className="inline-flex items-center gap-1.5 min-w-0 font-mono text-[11px] sm:text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline"
                          >
                            <Phone size={12} className="shrink-0" />
                            <span className="truncate">{order.phone}</span>
                          </a>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleStaffCopy(`card2-ph-${batch.key}`, order.phone);
                            }}
                            onKeyDown={(e) => e.stopPropagation()}
                            aria-label="Copy customer phone"
                            title="Copy phone"
                            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0 transition-colors"
                          >
                            {copiedField === `card2-ph-${batch.key}` ? (
                              <Check size={12} className="text-emerald-600" />
                            ) : (
                              <Copy size={12} />
                            )}
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 empty:hidden">
                          <StaffPayBadge order={order} orders={batch.orders} compact /> {/* [payments] */}
                        </div>

                        {tokHit && (
                          <div className="flex flex-wrap items-center gap-1">
                            {matchedTokens.map((tok, tIdx) => (
                              <span
                                key={`${batch.key}-tok2-${tIdx}`}
                                className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-amber-200 dark:bg-amber-500 text-amber-950 max-w-full truncate"
                              >
                                <Key size={10} className="shrink-0" />
                                <span className="truncate">{tok}</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Row 5: Price + Full-width Primary Action (never clipped) */}
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2 min-w-0">
                      <div className="flex items-baseline justify-between gap-1.5 min-w-0">
                        <span className="text-sm sm:text-base font-extrabold font-mono tabular-nums text-slate-900 dark:text-white truncate">
                          Rs. {total.toLocaleString()}
                        </span>
                        <span className="text-[11px] font-semibold text-slate-400 dark:text-slate-500 inline-flex items-center shrink-0">
                          Details
                          <ChevronRight size={12} />
                        </span>
                      </div>

                      {nextStep ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            askConfirmBatch(batch);
                          }}
                          onKeyDown={(e) => e.stopPropagation()}
                          title={nextStep.title}
                          className={`w-full min-h-9 px-2.5 sm:px-3 rounded-xl text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all active:scale-[0.98] whitespace-nowrap truncate ${nextStep.btnCls}`}
                        >
                          {nextStep.kind === 'dispatch' ? (
                            <Truck size={13} strokeWidth={2.5} className="shrink-0" />
                          ) : nextStep.kind === 'pack' ? (
                            <Package size={13} strokeWidth={2.5} className="shrink-0" />
                          ) : (
                            <Check size={13} strokeWidth={2.75} className="shrink-0" />
                          )}
                          <span className="sm:hidden truncate">
                            {nextStep.shortLabel}
                            {isMultiBatch ? ` (${batch.orders.length})` : ''}
                          </span>
                          <span className="hidden sm:inline truncate">{nextStep.label}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedBatch(batch);
                          }}
                          onKeyDown={(e) => e.stopPropagation()}
                          className="w-full min-h-9 px-2.5 sm:px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <FileText size={13} className="shrink-0" />
                          <span>Details</span>
                        </button>
                      )}
                    </div>
                  </article>
                );
              }

              /* ==================== TIER 1: 1-COLUMN FULL DISPATCH CARD ==================== */
              return (
                <article
                  key={`srv-ord-card-${batch.key}-${idx}`}
                  data-testid={`mgr-batch-card-${idx}`}
                  data-mgr-batch-id={batch.key}
                  className={`bg-white dark:bg-slate-900 rounded-2xl border transition-colors flex flex-col justify-between min-w-0 max-w-full overflow-hidden p-4 sm:p-5 gap-3.5 ${
                    tokHit
                      ? 'border-amber-500 ring-2 ring-amber-400/70'
                      : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {/* Card Header: Avatar + Name + Unboxed Order Metadata + Status */}
                  <div className="flex items-start justify-between gap-3 min-w-0">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <StaffAvatar
                        customerNumber={order.customerNumber}
                        name={order.customerName}
                        size={44}
                        previewable
                      />
                      <div className="min-w-0 flex-1">
                        <h3 className="text-base font-bold text-slate-900 dark:text-white leading-snug truncate">
                          {order.customerName}
                        </h3>
                        <div className="flex items-center gap-1.5 flex-wrap text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                          <span className="font-mono font-bold text-sky-700 dark:text-sky-300">
                            #{orderNum}
                            {isMultiBatch ? ` +${batch.orders.length - 1}` : ''}
                          </span>
                          {order.customerNumber && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">{order.customerNumber}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className={`font-mono ${waitCls}`} title={`Placed ${dateStr}`}>
                            {waitMeta.urgencyLabel ? `${waitMeta.urgencyLabel} · ${waitMeta.label}` : waitMeta.label}
                          </span>
                          <span aria-hidden="true" className="hidden sm:inline">·</span>
                          <span className="hidden sm:inline">{dateStr}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      {renderStatusPill(batch)}
                      <StaffPayBadge order={order} orders={batch.orders} /> {/* [payments] */}
                    </div>
                  </div>

                  {/* Contact, Address & Order Summary */}
                  <div className="grid gap-2.5 text-xs sm:text-[13px] grid-cols-1 md:grid-cols-2">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <a
                          href={telHref(order.phone)}
                          onClick={(e) => e.stopPropagation()}
                          title="Call this customer"
                          data-testid="call-link"
                          className="inline-flex items-center gap-1.5 font-mono font-semibold text-sky-700 dark:text-sky-400 hover:underline w-fit"
                        >
                          <Phone size={13} className="shrink-0" />
                          <span>{order.phone}</span>
                        </a>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleStaffCopy(`card-ph-${batch.key}`, order.phone);
                          }}
                          aria-label="Copy customer phone"
                          title="Copy customer phone"
                          className="h-6 px-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          {copiedField === `card-ph-${batch.key}` ? (
                            <Check size={11} className="text-emerald-600" />
                          ) : (
                            <Copy size={11} />
                          )}
                          <span>{copiedField === `card-ph-${batch.key}` ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>

                      <div className="flex items-start gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openRoute(order);
                          }}
                          title="Show the way on the map"
                          data-testid="map-link"
                          className="flex items-start gap-1.5 min-w-0 flex-1 text-left text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                        >
                          <MapPin
                            size={13}
                            className={`${order.pin ? 'text-sky-600 dark:text-sky-400' : 'text-rose-500'} shrink-0 mt-0.5`}
                          />
                          <span className="line-clamp-1 min-w-0 break-words">
                            {order.district}, {order.municipality} (Ward {order.wardNo})
                            {order.place ? ` · ${order.place}` : ''}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleStaffCopy(
                              `card-addr-${batch.key}`,
                              [
                                order.place?.trim(),
                                order.municipality,
                                `Ward No. ${order.wardNo}`,
                                order.district
                              ]
                                .filter(Boolean)
                                .join(', ')
                            );
                          }}
                          aria-label="Copy delivery address"
                          title="Copy delivery address"
                          className="h-6 px-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                        >
                          {copiedField === `card-addr-${batch.key}` ? (
                            <Check size={11} className="text-emerald-600" />
                          ) : (
                            <Copy size={11} />
                          )}
                          <span className="hidden sm:inline">
                            {copiedField === `card-addr-${batch.key}` ? 'Copied' : 'Copy'}
                          </span>
                        </button>
                      </div>

                      {batch.assignedRider && (
                        <div className="flex items-center gap-1.5 text-xs text-sky-700 dark:text-sky-300 font-medium">
                          <Truck size={12} className="shrink-0" />
                          <span>Rider:</span>
                          <a
                            href={telHref(batch.assignedRider)}
                            onClick={(e) => e.stopPropagation()}
                            className="font-mono font-bold hover:underline tabular-nums"
                          >
                            {batch.assignedRider}
                          </a>
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5 min-w-0">
                      {batch.items.length > 0 && (
                        <div className="flex items-center gap-2.5 min-w-0 text-slate-600 dark:text-slate-300">
                          <div className="relative w-10 h-10 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 shrink-0">
                            <OrderThumb src={leadImg} alt={leadProductName} iconSize={16} />
                            {extraLinesCount > 0 && (
                              <span className="absolute inset-x-0 bottom-0 bg-black/70 text-white text-[10px] font-mono font-bold text-center leading-tight py-0.5 tabular-nums">
                                +{extraLinesCount}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                              {isMultiBatch ? `${batch.orders.length} orders · ` : ''}
                              {activeItemQty} item{activeItemQty === 1 ? '' : 's'}
                              {batch.oosItemsCount > 0 ? ` · ${batch.oosItemsCount} OOS` : ''}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {displayLines
                                .slice(0, 3)
                                .map((r) => `${r.item.name}${(r.item.quantity || 1) > 1 ? ` ×${r.item.quantity}` : ''}`)
                                .join(', ')}
                              {displayLines.length > 3 ? ` +${displayLines.length - 3} more` : ''}
                            </p>
                          </div>
                        </div>
                      )}

                      {batch.tokens.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {batch.tokens.map((tok, tIdx) => {
                            const tl = tok.toLowerCase();
                            const isMatched =
                              Boolean(qLower) && (tl.includes(qLower) || tl.replace(/[\s\-_+]/g, '').includes(qClean));
                            return (
                              <span
                                key={`${batch.key}-tok-${tIdx}`}
                                className={`inline-flex items-center gap-1 text-xs font-mono font-semibold px-2 py-0.5 rounded-md border ${
                                  isMatched
                                    ? 'bg-amber-300 dark:bg-amber-500 text-amber-950 border-amber-600'
                                    : 'text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/60'
                                }`}
                              >
                                <Key size={11} className="shrink-0" />
                                <span>{tok}</span>
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Single Unified Filling Progress Bar */}
                  <DeliveryProgressBar
                    status={batch.status}
                    assignedRider={batch.assignedRider}
                    packing={batch.isPacking}
                    orders={batch.orders}
                    variant="dots"
                  />

                  {/* Card Footer: Total + Aligned Actions */}
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                    <div className="min-w-0">
                      <span className="text-base sm:text-lg font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
                        Rs. {total.toLocaleString()}
                      </span>
                      {batch.deliveryCharge > 0 && (
                        <span className="block text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                          incl. Rs. {batch.deliveryCharge} delivery{isMultiBatch ? ' (once)' : ''}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto sm:justify-end">
                      <button
                        type="button"
                        onClick={() => setSelectedBatch(batch)}
                        className={`${
                          isActionable ? 'flex-1 sm:flex-none' : 'w-full sm:w-auto'
                        } min-h-10 sm:min-h-9 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap`}
                      >
                        <FileText size={13} />
                        <span>Details</span>
                        <ChevronRight size={13} />
                      </button>
                      {isActionable && actionButton(batch, 'flex-1 sm:flex-none min-h-10 sm:min-h-9 px-3.5 rounded-xl text-xs')}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>

      {/* 4. Combined Batch Order Details Modal */}
      {activeBatch && activeOrder && (
        <div
          onClick={() => setSelectedBatch(null)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
        >
          <div
            ref={detailDialogRef}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Order details and fulfillment"
            className="bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-2xl max-w-xl w-full p-4 sm:p-6 shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col max-h-[92vh] focus:outline-none"
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3.5 border-b border-slate-200 dark:border-slate-800 gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300 border border-sky-200/80 dark:border-sky-800/70 font-bold text-xs font-mono shrink-0">
                  {activeBatch.orders.length > 1 ? `#${activeBatch.orderNumbers.join(', #')}` : `#${activeOrder.orderNumber || 'ORDER'}`}
                </span>
                <h3 className="font-bold text-base text-slate-900 dark:text-white truncate">
                  Order Details &amp; Fulfillment
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setSelectedBatch(null)}
                aria-label="Close order details"
                className="min-w-9 min-h-9 inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Scroll Body */}
            <div className="flex-1 overflow-y-auto py-4 space-y-4 pr-1">
              <DeliveryProgressBar
                status={activeBatch.status}
                assignedRider={activeBatch.assignedRider}
                packing={activeBatch.isPacking}
                orders={activeBatch.orders}
              />

              {/* Single Customer Info Block (no duplicate name field) */}
              <div className="p-3.5 sm:p-4 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3 text-xs sm:text-[13px]">
                <div className="flex items-center justify-between gap-2.5 pb-3 border-b border-slate-200/80 dark:border-slate-700/80">
                  <div className="flex items-center gap-3 min-w-0">
                    <StaffAvatar customerNumber={activeOrder.customerNumber} name={activeOrder.customerName} size={42} previewable />
                    <div className="min-w-0">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400 block">
                        Customer{activeBatch.orders.length > 1 ? ` · ${activeBatch.orders.length} Orders Combined` : ''}
                      </span>
                      <span className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate block">
                        {activeOrder.customerName}
                      </span>
                    </div>
                  </div>
                  <span className="font-mono text-xs font-bold text-slate-600 dark:text-slate-300 shrink-0 tabular-nums">
                    {activeOrder.customerNumber}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 text-xs block">Phone Number</span>
                    <div className="flex items-center gap-2 mt-0.5">
                      <a href={telHref(activeOrder.phone)} data-testid="call-link" className="font-mono font-bold text-sky-600 dark:text-sky-400 hover:underline">
                        {activeOrder.phone}
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleStaffCopy('phone', activeOrder.phone)}
                        className="h-6 px-1.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer transition-colors"
                        aria-label="Copy customer phone"
                      >
                        {copiedField === 'phone' ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
                        <span>{copiedField === 'phone' ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 text-xs block">Placed Date</span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                      {formatOrderDate(activeBatch.latestCreatedAt || activeOrder.createdAt)}
                    </span>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400 text-xs block">Delivery Location</span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleStaffCopy(
                          'address',
                          [
                            activeOrder.place?.trim(),
                            activeOrder.municipality,
                            `Ward No. ${activeOrder.wardNo}`,
                            activeOrder.district
                          ]
                            .filter(Boolean)
                            .join(', ')
                        )
                      }
                      className="h-6 px-2 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer transition-colors"
                      aria-label="Copy delivery address"
                    >
                      {copiedField === 'address' ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
                      <span>{copiedField === 'address' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => openRoute(activeOrder)}
                    data-testid="map-link"
                    title="Show the way on the map"
                    className="font-medium text-left text-sky-700 dark:text-sky-300 hover:underline cursor-pointer mt-0.5"
                  >
                    {activeOrder.district}, {activeOrder.municipality} (Ward No. {activeOrder.wardNo})
                    {activeOrder.place ? ` · ${activeOrder.place}` : ''}
                  </button>
                  <span className="block text-xs mt-0.5 font-medium" data-testid="pin-note">
                    {activeOrder.pin ? (
                      <span className="text-sky-600 dark:text-sky-400">Exact location pin shared by customer</span>
                    ) : (
                      <span className="text-slate-400">Using written delivery address on map</span>
                    )}
                  </span>
                </div>

                {activeBatch.tokens.length > 0 && (
                  <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center gap-1.5">
                    <span className="text-amber-700 dark:text-amber-400 font-bold flex items-center gap-1">
                      <Key size={12} className="shrink-0" />
                      Token{activeBatch.tokens.length > 1 ? 's' : ''}:
                    </span>
                    {activeBatch.tokens.map((tok, mIdx) => {
                      const tokKey = `tok-${tok}`;
                      return (
                        <button
                          key={mIdx}
                          type="button"
                          onClick={() => void handleStaffCopy(tokKey, tok)}
                          title="Tap to copy token"
                          className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-amber-100 hover:bg-amber-200/80 dark:bg-amber-950/80 dark:hover:bg-amber-950 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-700 inline-flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <span>{tok}</span>
                          {copiedField === tokKey ? (
                            <Check size={11} className="text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy size={10} className="opacity-65" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                {activeBatch.assignedRider && (
                  <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 text-sky-700 dark:text-sky-300 font-semibold">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Truck size={14} className="shrink-0" />
                      <span>Assigned Rider:</span>
                      <a href={telHref(activeBatch.assignedRider)} className="font-mono font-bold hover:underline tabular-nums">
                        {activeBatch.assignedRider}
                      </a>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleStaffCopy('rider', activeBatch.assignedRider || '')}
                      className="h-6 px-2 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer transition-colors shrink-0"
                    >
                      {copiedField === 'rider' ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
                      <span>{copiedField === 'rider' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Embedded Live Delivery Map + Rider GPS Sharing */}
              <ManagerLiveTrackPanel
                order={activeOrder}
                orderIds={activeBatch.orders.map((o) => o.id)}
                senderName={settings.serviceId || 'Manager'}
              />

              {/* Unified Ordered Items */}
              <div>
                {(() => {
                  const itemsList = activeBatch.items;
                  const activeCount = activeBatch.activeItemsCount;
                  const oosCount = activeBatch.oosItemsCount;
                  const isOpenOrder = isOpenOrderStatus(activeBatch.status);
                  const isMultiBatch = activeBatch.orders.length > 1;
                  return (
                    <>
                      <div className="flex items-center justify-between gap-2 mb-2.5">
                        <span className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                          {oosCount > 0
                            ? `Ordered Items (${activeCount} active · ${oosCount} out of stock)`
                            : `Ordered Items (${itemsList.length})`}
                        </span>
                        {activeBatch.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => askRejectOrderOrBatch(activeOrder, activeBatch)}
                            className="text-xs font-bold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer whitespace-nowrap"
                          >
                            {isMultiBatch ? `Reject All (${activeBatch.orders.length})` : 'Reject Order'}
                          </button>
                        )}
                      </div>
                      <div className="space-y-2.5">
                        {itemsList.map((ref, flatIdx) => {
                          const item = ref.item;
                          const isItemOos = Boolean(item.outOfStock);
                          const isFlaggedOut = flaggedOutProductIds.has(item.productId);
                          const canMarkOos = isOpenOrder && !isItemOos;
                          const canRestock = isItemOos || isFlaggedOut;
                          const lineAmount = (item.price || 0) * (item.quantity || 1);
                          const parentOrder = activeBatch.orders.find((o) => o.id === ref.orderId);
                          return (
                            <div
                              key={`${ref.orderId}-${ref.itemIndex}-${flatIdx}`}
                              data-testid={`mgr-order-item-${flatIdx}`}
                              className={`p-3 rounded-xl border transition-colors ${
                                isItemOos
                                  ? 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-200 dark:border-rose-900/60'
                                  : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <button
                                  type="button"
                                  onClick={() =>
                                    item.imageUrl &&
                                    setZoomedImage({
                                      url: item.imageUrl,
                                      title: item.name,
                                      images: [item.imageUrl],
                                      currentIndex: 0,
                                      viewOnly: true
                                    })
                                  }
                                  className="shrink-0 cursor-zoom-in rounded-lg active:scale-95 transition-transform"
                                  aria-label={`View photo of ${item.name}`}
                                >
                                  <img loading="lazy" decoding="async"
                                    src={item.imageUrl}
                                    alt={item.name}
                                    className={`w-12 h-12 rounded-lg object-cover border border-slate-200 dark:border-slate-700 ${
                                      isItemOos ? 'opacity-60 grayscale-[35%]' : ''
                                    }`}
                                  />
                                </button>
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <p
                                      className={`text-xs sm:text-sm font-bold truncate ${
                                        isItemOos ? 'text-slate-500 dark:text-slate-400 line-through' : 'text-slate-900 dark:text-white'
                                      }`}
                                    >
                                      {item.name}
                                    </p>
                                    {isMultiBatch && ref.orderNumber && (
                                      <span className="font-mono text-[11px] font-semibold text-slate-400 dark:text-slate-500 shrink-0">
                                        #{ref.orderNumber}
                                      </span>
                                    )}
                                    {isItemOos && (
                                      <span
                                        data-testid={`mgr-item-oos-badge-${flatIdx}`}
                                        className="px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-bold shrink-0"
                                      >
                                        Out of Stock
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                                    Size: {item.selectedSize || 'Free Size'} · Qty: {item.quantity || 1}
                                  </p>
                                  {item.token && (
                                    <p
                                      className={`text-xs font-mono font-bold flex items-center gap-1 mt-0.5 ${
                                        isItemOos ? 'text-slate-400 dark:text-slate-500' : 'text-amber-700 dark:text-amber-400'
                                      }`}
                                    >
                                      <Key size={11} className="shrink-0" />
                                      <span>Token: {item.token}</span>
                                    </p>
                                  )}
                                </div>
                                <div className="shrink-0 text-right space-y-1.5">
                                  <span
                                    className={`block text-xs sm:text-sm font-mono tabular-nums font-bold ${
                                      isItemOos ? 'line-through text-slate-400 dark:text-slate-500' : 'text-slate-900 dark:text-white'
                                    }`}
                                  >
                                    Rs. {lineAmount.toLocaleString()}
                                  </span>
                                  <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                    {canMarkOos ? (
                                      <button
                                        type="button"
                                        data-testid={`mgr-item-oos-btn-${flatIdx}`}
                                        onClick={() => {
                                          setItemStockErr('');
                                          setItemStockAsk({ kind: 'oos', orderId: ref.orderId, productId: item.productId, name: item.name });
                                        }}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap"
                                        title={`Mark ${item.name} out of stock`}
                                      >
                                        <PackageX size={12} />
                                        <span>Out of stock</span>
                                      </button>
                                    ) : canRestock ? (
                                      <button
                                        type="button"
                                        data-testid={`mgr-item-restock-btn-${flatIdx}`}
                                        onClick={() => {
                                          setItemStockErr('');
                                          setItemStockAsk({
                                            kind: 'restock',
                                            orderId: ref.orderId,
                                            productId: item.productId,
                                            name: item.name
                                          });
                                        }}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap"
                                        title={`Restock ${item.name}`}
                                      >
                                        <PackageCheck size={12} />
                                        <span>Restock</span>
                                      </button>
                                    ) : null}
                                    {isMultiBatch && ref.orderStatus === 'pending' && parentOrder && (
                                      <button
                                        type="button"
                                        onClick={() => askRejectOrderOrBatch(parentOrder)}
                                        className="px-2.5 py-1 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-semibold cursor-pointer whitespace-nowrap"
                                        title={`Reject Order #${parentOrder.orderNumber}`}
                                      >
                                        Reject #{parentOrder.orderNumber}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  );
                })()}

                {itemStockAsk &&
                  (() => {
                    const remAfter = activeBatch.items.filter(
                      (r) => !r.item.outOfStock && r.item.productId !== itemStockAsk.productId
                    );
                    const nextProductsTotal = remAfter.reduce((sum, r) => sum + (r.item.price || 0) * (r.item.quantity || 1), 0);
                    const nextTotal = remAfter.length > 0 ? nextProductsTotal + activeBatch.deliveryCharge : 0;
                    const batchIdSet = new Set(activeBatch.orderIds);
                    const alsoOthers =
                      itemStockAsk.kind === 'oos'
                        ? ordersAlsoDeclined(orders, itemStockAsk.orderId, itemStockAsk.productId).filter(
                            (o) => !batchIdSet.has(o.id)
                          )
                        : [];
                    return (
                      <div
                        data-testid="mgr-item-stock-confirm"
                        role="alertdialog"
                        aria-label={itemStockAsk.kind === 'oos' ? 'Confirm out of stock' : 'Confirm restock'}
                        className={`mt-2.5 p-3 rounded-xl border space-y-2 ${
                          itemStockAsk.kind === 'oos'
                            ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800'
                            : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800'
                        }`}
                      >
                        <p className="text-xs text-slate-800 dark:text-slate-100 leading-relaxed">
                          {itemStockAsk.kind === 'oos' ? (
                            <>
                              Mark <b>{itemStockAsk.name}</b> out of stock?{' '}
                              {remAfter.length > 0 ? (
                                <>
                                  Your remaining <b>{remAfter.length} item{remAfter.length === 1 ? '' : 's'}</b> stay active with updated
                                  total <span className="font-mono font-bold tabular-nums">Rs. {nextTotal.toLocaleString()}</span>, and the
                                  customer gets an apology naming <b>{itemStockAsk.name}</b>.
                                </>
                              ) : (
                                <>No active items remain, so this batch moves to <b>Stock pending</b> and the customer gets an apology.</>
                              )}{' '}
                              {alsoOthers.length > 0
                                ? `${alsoOthers.length} other pending order${alsoOthers.length > 1 ? 's' : ''} (${alsoOthers
                                    .slice(0, 4)
                                    .map((o) => `#${o.orderNumber}`)
                                    .join(', ')}${alsoOthers.length > 4 ? ` +${alsoOthers.length - 4}` : ''}) containing this product will also be updated.`
                                : 'No other pending order is affected.'}
                            </>
                          ) : (
                            <>
                              Restock <b>{itemStockAsk.name}</b>? Every waiting customer will be informed that it is back in stock.
                            </>
                          )}
                        </p>
                        {itemStockErr && (
                          <p role="alert" className="text-xs font-bold text-rose-700 dark:text-rose-300">
                            {itemStockErr}
                          </p>
                        )}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={itemStockBusy}
                            onClick={() => {
                              setItemStockAsk(null);
                              setItemStockErr('');
                            }}
                            className="flex-1 min-h-9 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={itemStockBusy}
                            data-testid="mgr-item-stock-confirm-btn"
                            onClick={runItemStock}
                            className={`flex-1 min-h-9 py-1.5 rounded-lg text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer ${
                              itemStockAsk.kind === 'oos' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700'
                            }`}
                          >
                            {itemStockBusy && <Loader2 size={13} className="animate-spin" />}
                            <span>Confirm</span>
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                <div className="pt-3 mt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                  {activeBatch.deliveryCharge > 0 && (
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      <span>Products Rs. {activeBatch.productsTotal.toLocaleString()} + Delivery (once)</span>
                      <span>Rs. {activeBatch.deliveryCharge.toLocaleString()}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between text-sm font-bold">
                    <span className="text-slate-600 dark:text-slate-400">
                      {activeBatch.deliveryCharge > 0 ? 'Total Payable:' : 'Total Order Value:'}
                    </span>
                    <span data-testid="mgr-order-total" className="text-base font-mono tabular-nums font-extrabold text-sky-600 dark:text-sky-400">
                      Rs. {activeBatch.toPay.toLocaleString()}
                    </span>
                  </div>
                </div>
                <StaffPayBadge order={activeOrder} orders={activeBatch.orders} detail /> {/* [payments] */}
              </div>

              {/* Delivery Driver Assignment — interactive ONLY at Packing -> On the Way */}
              {((activeBatch.status === 'accepted' && activeBatch.isPacking) ||
                activeBatch.status === 'out_for_delivery' ||
                activeBatch.status === 'completed') && (
                <div className="p-3 bg-sky-50/70 dark:bg-sky-950/30 rounded-xl border border-sky-200 dark:border-sky-900/60 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
                      <Truck size={14} className="text-sky-600" />
                      <span>Delivery Driver</span>
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {driverPhonesList.length} saved
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 p-2.5 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 min-w-0">
                    {activeBatch.status === 'out_for_delivery' || activeBatch.status === 'completed' ? (
                      <div className="flex items-center gap-2">
                        <Phone size={13} className="text-sky-600 shrink-0" />
                        <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">Driver Contact:</span>
                        <span className="text-xs font-mono font-bold text-slate-900 dark:text-white select-all tabular-nums">
                          {activeBatch.assignedRider || chosenDriverPhone}
                        </span>
                      </div>
                    ) : (
                      <div className="relative w-full">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-semibold text-slate-600 dark:text-slate-400 shrink-0">Driver:</span>
                          <button
                            type="button"
                            onClick={() => setIsDriverSelectorOpen(!isDriverSelectorOpen)}
                            className="min-h-9 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 font-mono font-bold text-xs text-slate-900 dark:text-white flex items-center gap-1.5 cursor-pointer transition-colors"
                            title="Click to choose another driver number"
                          >
                            <Phone size={12} className="text-sky-600 shrink-0" />
                            <span>{chosenDriverPhone}</span>
                            <ChevronDown size={13} className={`text-slate-500 transition-transform ${isDriverSelectorOpen ? 'rotate-180' : ''}`} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsCustomDriverOpen((v) => !v);
                              setCustomDriverError('');
                            }}
                            className="w-9 h-9 rounded-lg bg-sky-600 hover:bg-sky-700 text-white flex items-center justify-center cursor-pointer shrink-0"
                            title="Enter a new driver number"
                            aria-label="Add new driver number"
                            data-testid="custom-driver-plus"
                          >
                            <Plus size={14} strokeWidth={2.75} />
                          </button>
                        </div>
                        {isCustomDriverOpen && (
                          <div className="mt-2 space-y-1.5" data-testid="custom-driver-box">
                            <div className="flex items-center gap-1.5">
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
                                    applyCustomDriver();
                                  }
                                }}
                                placeholder="98XXXXXXXX"
                                className="w-36 min-h-9 px-2.5 py-1.5 text-xs font-mono font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                                data-testid="custom-driver-input"
                              />
                              <button
                                type="button"
                                onClick={applyCustomDriver}
                                className="min-h-9 px-3 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-bold cursor-pointer"
                              >
                                Use
                              </button>
                            </div>
                            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={saveCustomDriver}
                                onChange={(e) => setSaveCustomDriver(e.target.checked)}
                                className="rounded border-slate-300"
                              />
                              <span>Save number to driver list</span>
                            </label>
                            {customDriverError && <p className="text-[11px] text-rose-600 font-semibold">{customDriverError}</p>}
                          </div>
                        )}

                        {isDriverSelectorOpen && (
                          <div className="absolute left-0 bottom-full mb-1.5 z-40 w-52 bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 p-1.5 space-y-0.5">
                            <span className="text-[11px] font-bold text-slate-400 px-2 py-0.5 block">Choose Driver Number</span>
                            {driverPhonesList.map((ph) => {
                              const isSelected = ph === chosenDriverPhone;
                              return (
                                <button
                                  key={ph}
                                  type="button"
                                  onClick={() => {
                                    setChosenDriverPhone(ph);
                                    updateSetting('defaultDeliveryPhone', ph);
                                    setIsDriverSelectorOpen(false);
                                  }}
                                  className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-mono font-bold flex items-center justify-between transition-colors cursor-pointer ${
                                    isSelected
                                      ? 'bg-sky-600 text-white'
                                      : 'text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                                  }`}
                                >
                                  <span>{ph}</span>
                                  {isSelected && <Check size={12} strokeWidth={3} className="shrink-0" />}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Clean Unified Modal Footer */}
            <div className="pt-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2.5 flex-wrap">
              <OrderMoreMenu
                variant="button"
                order={activeOrder}
                orders={activeBatch.orders}
                onDone={(n, res) => {
                  if (!res?.partial) setSelectedBatch(null);
                  setStockNote(n || null);
                }}
                className="min-h-10"
              />
              <div className="flex items-center gap-2 ml-auto shrink-0">
                {activeBatch.status === 'out_for_delivery' && (
                  <span className="px-2.5 py-1.5 bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 font-semibold text-xs rounded-lg border border-sky-200 dark:border-sky-800 hidden sm:inline-flex whitespace-nowrap">
                    On the Way
                  </span>
                )}
                {actionButton(activeBatch, 'min-h-10 px-4 py-2 rounded-xl text-xs sm:text-sm')}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialog */}
      {confirm && (
        <div
          className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setConfirm(null)}
        >
          <div
            ref={confirmDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Confirm"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-5 space-y-3 focus:outline-none"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {confirm.kind === 'accept'
                ? 'Accept'
                : confirm.kind === 'pack'
                ? 'Start Packing'
                : confirm.kind === 'dispatch'
                ? 'Send On the Way'
                : confirm.kind === 'reject'
                ? 'Reject'
                : 'Mark Delivered'}{' '}
              {confirm.ids.length > 1 ? `${confirm.ids.length} orders` : 'this order'}?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {confirm.name} · order{confirm.ids.length > 1 ? 's' : ''} #{confirm.nums.join(', #')}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {confirm.kind === 'accept'
                ? 'Moves to Accepted and alerts the customer on Customer Hub.'
                : confirm.kind === 'pack'
                ? 'Marks as Packing and alerts the customer that items are being packed.'
                : confirm.kind === 'dispatch'
                ? `Select the delivery driver (${chosenDriverPhone}) and notify the customer that the order is on the way.`
                : confirm.kind === 'reject'
                ? 'The order moves to "Not accepted". The customer sees that it was not accepted.'
                : 'Marks as Delivered and notifies the customer that delivery is completed.'}
            </p>

            {confirm.kind === 'dispatch' && (
              <div className="p-3 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900/60 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-bold text-sky-900 dark:text-sky-200">
                  <span className="flex items-center gap-1.5">
                    <Truck size={13} className="text-sky-600" />
                    <span>Select Driver Number</span>
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {driverPhonesList.length} saved
                  </span>
                </div>

                {/* 1-tap saved driver selector */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {driverPhonesList.slice(0, 6).map((ph) => {
                    const isSelected = ph === chosenDriverPhone;
                    return (
                      <button
                        key={ph}
                        type="button"
                        onClick={() => {
                          setChosenDriverPhone(ph);
                          updateSetting('defaultDeliveryPhone', ph);
                          setIsDriverSelectorOpen(false);
                        }}
                        className={`min-h-9 px-2.5 py-1.5 rounded-lg font-mono font-bold text-xs inline-flex items-center gap-1.5 border transition-colors cursor-pointer whitespace-nowrap ${
                          isSelected
                            ? 'bg-sky-600 text-white border-sky-600'
                            : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Phone size={11} className={isSelected ? 'text-white shrink-0' : 'text-sky-600 shrink-0'} />
                        <span>{ph}</span>
                        {isSelected && <Check size={11} strokeWidth={3} className="shrink-0" />}
                      </button>
                    );
                  })}
                  {driverPhonesList.length > 6 && (
                    <button
                      type="button"
                      onClick={() => setIsDriverSelectorOpen((v) => !v)}
                      className="min-h-9 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>More</span>
                      <ChevronDown size={13} className={`transition-transform ${isDriverSelectorOpen ? 'rotate-180' : ''}`} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setIsCustomDriverOpen((v) => !v);
                      setCustomDriverError('');
                    }}
                    className="w-9 h-9 rounded-lg bg-sky-600 hover:bg-sky-700 text-white flex items-center justify-center cursor-pointer shrink-0"
                    title="Enter a new driver number"
                    aria-label="Add new driver number"
                    data-testid="custom-driver-plus"
                  >
                    <Plus size={14} strokeWidth={2.75} />
                  </button>
                </div>

                <div className="relative">
                  {isDriverSelectorOpen && driverPhonesList.length > 6 && (
                    <div className="mt-1 bg-white dark:bg-slate-900 rounded-xl shadow-lg border border-slate-200 dark:border-slate-700 p-1.5 space-y-0.5 max-h-40 overflow-y-auto">
                      {driverPhonesList.slice(6).map((ph) => {
                        const isSelected = ph === chosenDriverPhone;
                        return (
                          <button
                            key={ph}
                            type="button"
                            onClick={() => {
                              setChosenDriverPhone(ph);
                              updateSetting('defaultDeliveryPhone', ph);
                              setIsDriverSelectorOpen(false);
                            }}
                            className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-mono font-bold flex items-center justify-between cursor-pointer ${
                              isSelected
                                ? 'bg-sky-600 text-white'
                                : 'text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            <span>{ph}</span>
                            {isSelected && <Check size={12} strokeWidth={3} className="shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {isCustomDriverOpen && (
                    <div className="mt-2 space-y-1.5" data-testid="custom-driver-box">
                      <div className="flex items-center gap-1.5">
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
                              applyCustomDriver();
                            }
                          }}
                          placeholder="98XXXXXXXX"
                          className="flex-1 min-w-0 min-h-9 px-2.5 py-1.5 text-xs font-mono font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                          data-testid="custom-driver-input"
                        />
                        <button
                          type="button"
                          onClick={applyCustomDriver}
                          className="min-h-9 px-3 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-bold cursor-pointer shrink-0"
                        >
                          Use
                        </button>
                      </div>
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={saveCustomDriver}
                          onChange={(e) => setSaveCustomDriver(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        <span>Save number to driver list</span>
                      </label>
                      {customDriverError && <p className="text-[11px] text-rose-600 font-semibold">{customDriverError}</p>}
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirm(null)}
                className="flex-1 min-h-10 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-sm font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={runConfirmed}
                className={`flex-1 min-h-10 rounded-xl text-white text-sm font-bold cursor-pointer ${
                  confirm.kind === 'accept'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : confirm.kind === 'pack'
                    ? 'bg-indigo-600 hover:bg-indigo-700'
                    : confirm.kind === 'dispatch'
                    ? 'bg-sky-600 hover:bg-sky-700'
                    : confirm.kind === 'reject'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-[#1d6eed] hover:bg-blue-700'
                }`}
              >
                {confirm.kind === 'accept'
                  ? 'Yes, accept'
                  : confirm.kind === 'pack'
                  ? 'Yes, packing'
                  : confirm.kind === 'dispatch'
                  ? 'Send On the Way'
                  : confirm.kind === 'reject'
                  ? 'Yes, reject'
                  : 'Yes, delivered'}
              </button>
            </div>
          </div>
        </div>
      )}
      {isMgrHudVisible &&
        typeof document !== 'undefined' &&
        (() => {
          const displayCols = hudVisible ? hudColumns : btnHud.cols;
          return createPortal(
            <div
              role="status"
              aria-live="polite"
              data-testid="mgr-pinch-hud"
              style={{ top: `${mgrHudTopPx}px` }}
              className={`fixed left-1/2 -translate-x-1/2 z-[95] pointer-events-none flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-white/95 dark:bg-slate-900/95 text-slate-900 dark:text-slate-100 shadow-[0_14px_34px_-10px_rgba(15,23,42,0.24)] dark:shadow-[0_18px_40px_-10px_rgba(0,0,0,0.65)] border border-slate-200/90 dark:border-slate-700/80 backdrop-blur-md select-none ${
                animationsDisabled ? '' : 'animate-in fade-in zoom-in-95 duration-150'
              }`}
            >
              <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                {Array.from({ length: displayCols }).map((_, i) => (
                  <span key={i} className="w-2 h-3 rounded-[2px] bg-sky-600 dark:bg-sky-400 inline-block" />
                ))}
              </span>
              <span className="text-xs font-bold tracking-tight tabular-nums whitespace-nowrap">
                {displayCols === 1 ? '1 Column' : `${displayCols} Columns`}
              </span>
            </div>,
            document.body
          );
        })()}
    </div>
  );
};
