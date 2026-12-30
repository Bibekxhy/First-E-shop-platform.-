import { usePersistedState } from '../utils/viewState';
import '../styles/ownerEditModal.css';
import React, { Suspense, useState, useEffect, useMemo, useRef, startTransition } from 'react';
import { createPortal } from 'react-dom';
import { useSwipeNav } from '../hooks/useSwipeNav';
import { useCenteredCategoryNav } from '../hooks/useCenteredCategoryNav';
import { computeNewArrivalRanks } from '../utils/newArrivals';
import { SwipeHint } from './SwipeHint';
import { useStore, type OwnerApprovalPending } from '../context/StoreContext';
import { OwnerApprovalPanel } from './OwnerApprovalPanel';
import { isRateLimited, noteRateLimit } from '../utils/rateLimitBackoff';
import { vibrateOnWrongCredentials } from '../utils/authHaptics';
import {
  Shield,
  Plus,
  Edit3,
  Lock,
  Search,
  User,
  Package,
  MoreVertical,
  QrCode,
  KeyRound,
  LogOut,
  Eye,
  EyeOff,
  AlertTriangle,
  RotateCcw,
  FileText,
  Trash2,
  ChevronRight,
  ChevronDown,
  TrendingUp,
  Activity,
  Layers,
  X,
  ArrowUpDown,
  Clock,
  ArrowDownNarrowWide,
  ArrowUpWideNarrow,
  ArrowDownAZ,
  Check,
  CheckSquare
} from 'lucide-react';
import { useInputDissolveClear } from '../hooks/useInputDissolveClear';
import {
  HoldConfirmButton,
  MagneticSegmentedControl,
  RollingNumber
} from './CraftMotionPrimitives';
import {
  CARD_COLLAPSE_EVENT,
  pushCraftToast,
  recordModalOrigin
} from '../utils/craftMotion';
import { OwnerBottomNav } from './OwnerBottomNav';
import { ApparelCategory, GenderMode, ProductItem } from '../types/store';
import { getCategoryById, itemCategoryId, itemMatchesCategory, itemMatchesSubcategory } from '../data/categories';
import { ProductCardImageGallery } from './ProductCardImageGallery';
import { ComboCardMedia } from './ComboCardShowcase';
import { normalizeGender, getGenderLabel } from '../utils/gender';
import { isOpenOrderStatus } from '../utils/orderStatus';
import { comboTotal, isCombo } from '../utils/combo';
import { totalSales, vanishedSales, isAfterSalesReset, shopDay, type SalesRange, type SaleLine } from '../utils/sales';
import { effectiveLowStockCount } from '../utils/pricing';
import { isAnimationClassDisabled } from '../utils/animations';
import { matchesProductCode, normalizeCodeQuery } from '../utils/productCode';
import { lazyNamed as lazyModal } from '../utils/lazyRetry';
import { OPEN_SALES_INSIGHTS_EVENT, CLOSE_ALL_OWNER_TOOLS_EVENT } from './OwnerToolShell';
import { ModalLoadingSkeleton, SkeletonBlock } from './SkeletonLoaders';

const SalesInsightsModal = lazyModal(() => import('./SalesInsightsModal'), 'SalesInsightsModal');
const ProductCodeDetailsModal = lazyModal(() => import('./ProductCodeDetailsModal'), 'ProductCodeDetailsModal');
const ProductQrModal = lazyModal(() => import('./ProductQrModal'), 'ProductQrModal');
const ComboUploadModal = lazyModal(() => import('./ComboUploadModal'), 'ComboUploadModal');
const SalesResetModal = lazyModal(() => import('./SalesResetModal'), 'SalesResetModal');
const NepalTrendsModal = lazyModal(() => import('./NepalTrendsModal'), 'NepalTrendsModal');
const RemoveAnimationModal = lazyModal(() => import('./RemoveAnimationModal'), 'RemoveAnimationModal');
const AnimationDebugConsoleModal = lazyModal(() => import('./AnimationDebugConsoleModal'), 'AnimationDebugConsoleModal');
const ActiveCustomersModal = lazyModal(() => import('./ActiveCustomersModal'), 'ActiveCustomersModal');
const CustomGridModal = lazyModal(() => import('./CustomGridModal'), 'CustomGridModal');

export const OwnerHubPortal: React.FC = () => {
  const {
    isOwnerLoggedIn,
    loginOwner,
    logoutOwner,
    groups,
    orders,
    settings,
    setIsAddProductOpen,
    setIsAddGroupOpen,
    setFloatingGroup,
    setUploadCategory,
    setEditingItem,
    setPendingDeleteProduct,
    exitCurrentPortal,
    setIsOrderManagerOpen,
    setZoomedImage,
    allCategories,
    updateItem,
    deleteItem,
    resetTotalSales,
    restockProduct,
    customerLiveStats,
    catalogLoading
  } = useStore();

  const overviewSectionRef = useRef<HTMLElement | null>(null);
  const catalogSectionRef = useRef<HTMLDivElement | null>(null);
  const catalogSearchRef = useRef<HTMLInputElement | null>(null);
  const [activeNavSection, setActiveNavSection] = useState<'overview' | 'catalog'>('overview');

  useEffect(() => {
    if (!isOwnerLoggedIn) return;
    const onShortcut = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.body.dataset.npOwnerToolOpen === 'true' || document.body.dataset.npAppModalOpen === 'true') return;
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
      if (catalogSearchRef.current) {
        e.preventDefault();
        catalogSearchRef.current.focus();
        catalogSearchRef.current.select();
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [isOwnerLoggedIn]);

  const pendingOrdersCount = useMemo(
    () => orders.filter((o) => isOpenOrderStatus(o.status)).length,
    [orders]
  );

  useEffect(() => {
    if (!isOwnerLoggedIn) return;
    const onScroll = () => {
      const el = catalogSectionRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top;
      setActiveNavSection(top <= 140 ? 'catalog' : 'overview');
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, [isOwnerLoggedIn]);

  const [ownerIdInput, setOwnerIdInput] = useState('');
  const ownerIdInputRef = useRef<HTMLInputElement | null>(null);
  const [salesRange, setSalesRange] = usePersistedState<SalesRange>('own_sales', 'all', (v) => ['all', 'month', 'today'].includes(String(v)));
  // money of completed orders the server already deleted (24 hour rule); asked again whenever the orders change
  const [saleLines, setSaleLines] = useState<SaleLine[]>([]);
  const [insightsOpen, setInsightsOpen] = useState(false);

  useEffect(() => {
    const win = window as unknown as { __npPendingSalesInsights?: boolean };
    if (win.__npPendingSalesInsights) {
      win.__npPendingSalesInsights = false;
      setInsightsOpen(true);
    }
    const onOpenInsights = () => setInsightsOpen(true);
    const onCloseTools = () => {
      setInsightsOpen(false);
      setIsCustomGridOpen(false);
    };
    const onOpenRemoveAnim = () => setIsRemoveAnimOpen(true);
    const onOpenAnimDebug = () => setIsAnimDebugOpen(true);
    const onOpenCustomGrid = () => setIsCustomGridOpen(true);
    window.addEventListener(OPEN_SALES_INSIGHTS_EVENT, onOpenInsights);
    window.addEventListener(CLOSE_ALL_OWNER_TOOLS_EVENT, onCloseTools);
    window.addEventListener('np-open-remove-animation', onOpenRemoveAnim);
    window.addEventListener('np-open-anim-debug', onOpenAnimDebug);
    window.addEventListener('np-open-custom-grid', onOpenCustomGrid);
    return () => {
      window.removeEventListener(OPEN_SALES_INSIGHTS_EVENT, onOpenInsights);
      window.removeEventListener(CLOSE_ALL_OWNER_TOOLS_EVENT, onCloseTools);
      window.removeEventListener('np-open-remove-animation', onOpenRemoveAnim);
      window.removeEventListener('np-open-anim-debug', onOpenAnimDebug);
      window.removeEventListener('np-open-custom-grid', onOpenCustomGrid);
    };
  }, []);

  const [salesResetOpen, setSalesResetOpen] = useState(false);
  const [salesResetNotice, setSalesResetNotice] = useState('');
  const [trendsOpen, setTrendsOpen] = useState(false);
  const [shopDayKey, setShopDayKey] = useState(() => shopDay(new Date()));
  const salesResetAt = settings?.salesResetAt;
  const completedNow = useMemo(() => orders.reduce((n, o) => (o?.status === 'completed' ? n + 1 : n), 0), [orders]);
  const loadLedger = useRef<() => void>(() => {});
  useEffect(() => {
    const syncDay = () => {
      const next = shopDay(new Date());
      setShopDayKey((prev) => (prev === next ? prev : next));
    };
    const dayTimer = window.setInterval(syncDay, 60_000);
    document.addEventListener('visibilitychange', syncDay);
    return () => {
      window.clearInterval(dayTimer);
      document.removeEventListener('visibilitychange', syncDay);
    };
  }, []);
  useEffect(() => {
    if (!isOwnerLoggedIn) return;
    let live = true;
    let retry = 0;
    let lastLedgerAt = 0;
    const run = async (force = false) => {
      if (isRateLimited()) return;
      const now = Date.now();
      if (!force && now - lastLedgerAt < 12_000) return;
      lastLedgerAt = now;
      try {
        let tok: string | null = null; try { tok = sessionStorage.getItem('np_session_token'); } catch { /* ignore */ }
        const r = await fetch('/api/sales/ledger', { headers: tok ? { Authorization: `Bearer ${tok}` } : {}, credentials: 'include', cache: 'no-store' });
        if (r.status === 429) { noteRateLimit(r); return; }
        const d = await r.json().catch(() => ({}));
        if (live && r.ok && d?.ok && Array.isArray(d.ledger)) { setSaleLines(d.ledger); return; }
        throw new Error('ledger not loaded');
      } catch {
        // keep the last numbers and ask again soon (a slow phone or a short rate limit must not leave the total short)
        if (live && !isRateLimited() && retry++ < 3) window.setTimeout(() => { if (live) void run(true); }, 4500 * retry);
      }
    };
    loadLedger.current = () => { retry = 0; void run(true); };
    const startTimer = window.setTimeout(() => { if (live) void run(true); }, 350);
    // also when the owner comes back to the app / every minute while it is open, so the total never stays behind
    const onVisible = () => { if (document.visibilityState === 'visible') void run(); };
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(onVisible, 60_000);
    return () => { live = false; window.clearTimeout(startTimer); document.removeEventListener('visibilitychange', onVisible); window.clearInterval(timer); };
  }, [isOwnerLoggedIn, orders.length, completedNow, salesResetAt]);
  // completed orders the 24 hour rule just removed: counted from memory until the ledger above has been fetched again
  const seenSales = useRef<Map<string, SaleLine>>(new Map());
  const bridgedLines = useMemo(() => vanishedSales(seenSales.current, orders, salesResetAt), [orders, salesResetAt]);
  const allSaleLines = useMemo(() => {
    const filteredLedger = saleLines.filter((l) => l && isAfterSalesReset(l.at, salesResetAt));
    const have = new Set(filteredLedger.map((l) => String(l.id)));
    return [...filteredLedger, ...bridgedLines.filter((l) => !have.has(String(l.id)))]; // the server's line (with product details) wins once it has arrived
  }, [saleLines, bridgedLines, salesResetAt]);
  const salesSummary = useMemo(
    () => totalSales(orders, salesRange, new Date(), allSaleLines, salesResetAt),
    [orders, salesRange, allSaleLines, salesResetAt, shopDayKey]
  );
  const [isComboUploadOpen, setIsComboUploadOpen] = useState(false);
  const [isRemoveAnimOpen, setIsRemoveAnimOpen] = useState(false);
  const [isAnimDebugOpen, setIsAnimDebugOpen] = useState(false);
  const [isCustomGridOpen, setIsCustomGridOpen] = useState(false);

  const [passwordInput, setPasswordInput] = useState('');
  const [ownerPending, setOwnerPending] = useState<OwnerApprovalPending | null>(null); // a new device waiting for the owner's e-mail approval
  const [showPassword, setShowPassword] = useState(false);
  // overall health dot on the Operations Center button (checked live on mount, focus, ops updates, and every 30s while visible)
  const [opsLevel, setOpsLevel] = useState<'ok' | 'warn' | 'fail' | null>(null);
  useEffect(() => {
    if (!isOwnerLoggedIn) {
      setOpsLevel(null);
      return;
    }
    let stop = false;
    let lastHealthAt = 0;
    const OPTIONAL_INFO = new Set(['Error tracking (Sentry)', 'Push notifications', 'E-mail sending']);
    const deriveLevel = (j: any): 'ok' | 'warn' | 'fail' | null => {
      if (j?.level === 'fail') return 'fail';
      if (Array.isArray(j?.checks)) {
        if (j.checks.some((c: any) => c?.level === 'fail')) return 'fail';
        if (j.checks.some((c: any) => c?.level === 'warn' && !OPTIONAL_INFO.has(c?.name))) return 'warn';
        return 'ok';
      }
      if (j?.level === 'ok' || j?.level === 'warn' || j?.level === 'fail') return j.level;
      return null;
    };
    const check = async (force = false) => {
      if (isRateLimited()) return;
      const now = Date.now();
      if (!force && now - lastHealthAt < 15_000) return;
      lastHealthAt = now;
      try {
        const t = sessionStorage.getItem('np_session_token');
        const r = await fetch('/api/ops/health', {
          headers: t ? { Authorization: `Bearer ${t}` } : {},
          credentials: 'include',
          cache: 'no-store'
        });
        if (r.status === 429) { noteRateLimit(r); return; }
        if (!r.ok) return;
        const j = await r.json();
        const lv = deriveLevel(j);
        if (!stop && lv) setOpsLevel(lv);
      } catch { /* the dot just stays grey */ }
    };
    const onOpsUpdated = (e: Event) => {
      const lv = (e as CustomEvent)?.detail?.level;
      if (!stop && (lv === 'ok' || lv === 'warn' || lv === 'fail')) {
        setOpsLevel(lv);
      } else {
        void check();
      }
    };
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    const initTimer = window.setTimeout(() => { if (!stop) void check(true); }, 850);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void check();
    }, 60_000);
    window.addEventListener('np-ops-updated', onOpsUpdated);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      stop = true;
      window.clearTimeout(initTimer);
      window.clearInterval(id);
      window.removeEventListener('np-ops-updated', onOpsUpdated);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [isOwnerLoggedIn]);

  // 24/7 Live View: active customers currently using the shop + total registered customers
  const [liveCustomers, setLiveCustomers] = useState<{
    activeCustomers: number;
    totalRegisteredCustomers: number;
    liveOk: boolean;
  }>({
    activeCustomers: customerLiveStats.activeCustomers,
    totalRegisteredCustomers: customerLiveStats.totalRegisteredCustomers,
    liveOk: true
  });
  const [isActiveListModalOpen, setIsActiveListModalOpen] = useState(false);
  const [recentlySavedId, setRecentlySavedId] = useState<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onProductEdited = (ev: Event) => {
      const id = (ev as CustomEvent<{ id?: string }>).detail?.id;
      if (!id) return;
      if (timer) clearTimeout(timer);
      setRecentlySavedId(id);
      timer = setTimeout(() => setRecentlySavedId(null), 1700);
    };
    window.addEventListener('np-product-edited', onProductEdited);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('np-product-edited', onProductEdited);
    };
  }, []);

  useEffect(() => {
    setLiveCustomers((prev) => ({
      ...prev,
      activeCustomers: customerLiveStats.activeCustomers,
      totalRegisteredCustomers: customerLiveStats.totalRegisteredCustomers
    }));
  }, [customerLiveStats.activeCustomers, customerLiveStats.totalRegisteredCustomers]);

  useEffect(() => {
    if (!isOwnerLoggedIn) return;
    let stop = false;
    let lastLiveAt = 0;
    const fetchLiveCustomers = async (force = false) => {
      if (isRateLimited()) return;
      const now = Date.now();
      if (!force && now - lastLiveAt < 12_000) return;
      lastLiveAt = now;
      try {
        let tok: string | null = null;
        try { tok = sessionStorage.getItem('np_session_token'); } catch { /* ignore */ }
        const r = await fetch('/api/owner/customers-live?limit=1', {
          headers: tok ? { Authorization: `Bearer ${tok}` } : {},
          credentials: 'include',
          cache: 'no-store'
        });
        if (r.status === 429) {
          noteRateLimit(r);
          return;
        }
        if (!r.ok) {
          if (!stop) setLiveCustomers((prev) => ({ ...prev, liveOk: false }));
          return;
        }
        const j = await r.json();
        if (!stop && j?.ok) {
          setLiveCustomers({
            activeCustomers: Number(j.activeCustomers) || 0,
            totalRegisteredCustomers: Number(j.totalRegisteredCustomers) || 0,
            liveOk: true
          });
        }
      } catch {
        if (!stop) setLiveCustomers((prev) => ({ ...prev, liveOk: false }));
      }
    };
    const onPresence = () => { if (document.visibilityState === 'visible') void fetchLiveCustomers(); };
    const onVisible = () => { if (document.visibilityState === 'visible') void fetchLiveCustomers(); };
    const initTimer = window.setTimeout(() => { if (!stop) void fetchLiveCustomers(true); }, 1350);
    // Live polling while visible (plus debounced SSE triggers via np-presence-updated)
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void fetchLiveCustomers();
    }, 30_000);
    window.addEventListener('np-presence-updated', onPresence);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stop = true;
      window.clearTimeout(initTimer);
      window.clearInterval(id);
      window.removeEventListener('np-presence-updated', onPresence);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isOwnerLoggedIn]);
  const [authError, setAuthError] = useState('');
  const [authErrorShakeTick, setAuthErrorShakeTick] = useState(0);
  const [searchQuery, setSearchQuery] = usePersistedState<string>('own_q', '', (v) => typeof v === 'string');
  const [searchErrorShakeTick, setSearchErrorShakeTick] = useState(0);
  const [searchNoMatchFlash, setSearchNoMatchFlash] = useState(false);
  const searchNoMatchTimerRef = useRef<number | null>(null);

  const searchDissolve = useInputDissolveClear({
    value: searchQuery,
    onClear: () => {
      setSearchQuery('');
      setSearchNoMatchFlash(false);
    },
    inputRef: catalogSearchRef
  });

  const ownerIdDissolve = useInputDissolveClear({
    value: ownerIdInput,
    onClear: () => {
      setOwnerIdInput('');
      setAuthError('');
    },
    inputRef: ownerIdInputRef
  });

  useEffect(() => {
    return () => {
      if (searchNoMatchTimerRef.current !== null) window.clearTimeout(searchNoMatchTimerRef.current);
    };
  }, []);

  const [catalogSort, setCatalogSort] = usePersistedState<'default' | 'newest' | 'price_asc' | 'price_desc' | 'name_asc'>(
    'own_sort',
    'default',
    (v) => ['default', 'newest', 'price_asc', 'price_desc', 'name_asc'].includes(String(v))
  );
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const sortMenuWrapRef = useRef<HTMLDivElement | null>(null);
  const sortMenuTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!sortMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (sortMenuWrapRef.current && e.target instanceof Node && !sortMenuWrapRef.current.contains(e.target)) {
        setSortMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSortMenuOpen(false);
        sortMenuTriggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [sortMenuOpen]);

  const [qrProduct, setQrProduct] = useState<any>(null);
  const [cardMenuFor, setCardMenuFor] = useState<string | null>(null); // product id whose 3-dot menu is open
  // Menu is fixed-positioned and clamped to the viewport so it can never be cut off at a screen edge.
  const [cardMenuPos, setCardMenuPos] = useState<{ top: number; left: number; placement: 'top' | 'bottom' } | null>(null);
  const cardMenuElRef = useRef<HTMLDivElement | null>(null);
  const cardMenuTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!cardMenuFor) return;
    const closeMenu = () => {
      setCardMenuFor(null);
      cardMenuTriggerRef.current = null;
    };
    const isInsideMenuOrTrigger = (target: EventTarget | null) => {
      if (!(target instanceof Node)) return false;
      if (cardMenuElRef.current?.contains(target)) return true;
      if (cardMenuTriggerRef.current?.contains(target)) return true;
      return false;
    };
    const onPointerDown = (e: PointerEvent) => {
      if (isInsideMenuOrTrigger(e.target)) return;
      closeMenu();
    };
    const onClickCapture = (e: MouseEvent) => {
      const target = e.target;
      if (isInsideMenuOrTrigger(target)) return;
      if (target instanceof Element && target.closest('[data-card-menu-trigger="true"]')) return;
      closeMenu();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const trigger = cardMenuTriggerRef.current;
        closeMenu();
        trigger?.focus();
      }
    };
    const onViewportChange = () => closeMenu();

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('click', onClickCapture, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onViewportChange, { passive: true });
    window.addEventListener('resize', onViewportChange, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('click', onClickCapture, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onViewportChange);
      window.removeEventListener('resize', onViewportChange);
    };
  }, [cardMenuFor]);
  const [detailsProduct, setDetailsProduct] = useState<ProductItem | null>(null); // product code/name popup (owner only)
  const [stockTargetProduct, setStockTargetProduct] = useState<ProductItem | null>(null); // product pending Out of Stock / Restock confirmation
  const [restockQtyInput, setRestockQtyInput] = useState<string>(''); // optional limited stock count (empty = unlimited)
  const showStockToast = (msg: string) => {
    pushCraftToast({
      title: 'Inventory updated',
      message: msg,
      tone: 'success'
    });
  };

  // Card Collapse & Reflow (#5) + Bulk Select Floating Action Bar (#7) + Directional Tab Drift (#15)
  const [collapsingIds, setCollapsingIds] = useState<Set<string>>(() => new Set());
  const [bulkSelectMode, setBulkSelectMode] = useState(false);
  const [selectedBulkIds, setSelectedBulkIds] = useState<Set<string>>(() => new Set());
  const [gridDriftDir, setGridDriftDir] = useState<'left' | 'right' | null>(null);
  const [gridDriftTick, setGridDriftTick] = useState(0);

  useEffect(() => {
    const onCollapse = (e: Event) => {
      const id = (e as CustomEvent<{ productId?: string }>)?.detail?.productId;
      if (!id) return;
      setCollapsingIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        return next;
      });
      window.setTimeout(() => {
        setCollapsingIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, 650);
    };
    window.addEventListener(CARD_COLLAPSE_EVENT, onCollapse);
    return () => window.removeEventListener(CARD_COLLAPSE_EVENT, onCollapse);
  }, []);

  const triggerGridDrift = (dir: 'left' | 'right') => {
    setGridDriftDir(dir);
    setGridDriftTick((t) => t + 1);
  };

  const toggleBulkCard = (id: string) => {
    setSelectedBulkIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const [categoryFilter, setCategoryFilter] = usePersistedState<ApparelCategory | 'all'>('own_cat', 'all', (v) => typeof v === 'string');
  const [genderFilter, setGenderFilter] = usePersistedState<GenderMode | 'all'>('own_gender', 'all', (v) => typeof v === 'string');
  const [subcategoryFilter, setSubcategoryFilter] = usePersistedState<string>('own_sub', 'all', (v) => typeof v === 'string');
  const [stockFilter, setStockFilter] = useState<'all' | 'in_stock' | 'low_stock' | 'out_of_stock'>('all');

  // The 7 sticker categories (same ones customers browse)
  // (the owner sees every category that has not been removed, including hidden ones, marked as hidden)
  const ownerCategories = allCategories.filter((c) => !c.deleted);
  const allCategoryTabs: { id: ApparelCategory | 'all'; label: string; sticker?: string; emoji?: string }[] = [
    { id: 'all', label: 'All' },
    ...ownerCategories.map((c) => ({ id: c.id as ApparelCategory, label: c.hidden ? `${c.name} (hidden)` : c.name, sticker: c.stickerUrl, emoji: c.emoji }))
  ];

  // Flatten all products across groups
  const allProducts: ProductItem[] = groups.flatMap((g) => g.items || []);
  const stockCounts = useMemo(() => {
    let inStock = 0;
    let lowStock = 0;
    let outOfStock = 0;
    for (const p of allProducts) {
      if (p.isOutOfStock) {
        outOfStock++;
      } else {
        inStock++;
        if (effectiveLowStockCount(p, settings.categorySale) !== null) {
          lowStock++;
        }
      }
    }
    return { all: allProducts.length, inStock, lowStock, outOfStock };
  }, [allProducts, settings.categorySale]);

  // Products needing gender review (missing or unparseable gender)
  const unreviewedProducts = allProducts.filter(
    (p) => p.needsGenderReview || !normalizeGender(p.gender)
  );

  // New Arrivals tab = the latest 10 products of every category (same rule customers see, utils/newArrivals.ts)
  const newArrivalIds = new Set(
    computeNewArrivalRanks(allProducts.map((p) => ({ id: p.id, category: String(itemCategoryId(p)), createdAt: p.createdAt }))).keys()
  );
  const inCategory = (p: ProductItem, tabId: string) => (tabId === 'new_arrivals' ? newArrivalIds.has(p.id) : itemMatchesCategory(p, undefined, tabId));

  // Category counts based on normalized gender selection and catalog
  const getCategoryCount = (tabId: ApparelCategory | 'all') => {
    return allProducts.filter((p) => {
      const matchesCat = tabId === 'all' || inCategory(p, tabId);
      const pGender = normalizeGender(p.gender);
      const matchesGen = genderFilter === 'all' || pGender === genderFilter;
      return matchesCat && matchesGen;
    }).length;
  };

  // Swipe left/right to move between sub-categories (same behaviour as the customer shop)
  const subSequence = useMemo(() => {
    if (categoryFilter === 'all') return [] as string[];
    return ['all', ...(categoryFilter === 'new_arrivals' ? ownerCategories.filter((c) => c.id !== 'new_arrivals').map((c) => c.name) : getCategoryById(categoryFilter)?.subs.map((x) => x.name) || [])];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryFilter, allCategories]);
  const swipeRef = useSwipeNav<HTMLDivElement>({
    index: Math.max(0, subSequence.indexOf(subcategoryFilter)),
    count: subSequence.length,
    enabled: categoryFilter !== 'all',
    onChange: (i) => { const n = subSequence[i]; if (n !== undefined) startTransition(() => setSubcategoryFilter(n)); },
  });
  const { containerRef: mainCategoryNavRef } = useCenteredCategoryNav<HTMLDivElement>({
    activeKey: categoryFilter,
    itemsSignature: ownerCategories.map((c) => `${c.id}:${c.name}`).join('|')
  });
  const { containerRef: subStripRef } = useCenteredCategoryNav<HTMLDivElement>({
    activeKey: categoryFilter === 'all' ? null : `${categoryFilter}::${subcategoryFilter}`,
    activeSelector: '[data-active-sub="true"]',
    itemsSignature: subSequence.join('|')
  });

  // Filtered products strictly matching normalized gender
  const filteredProducts = allProducts.filter((product) => {
    const matchesCat = categoryFilter === 'all' || inCategory(product, categoryFilter);
    const matchesSub =
      categoryFilter === 'all' || subcategoryFilter === 'all' ||
      (categoryFilter === 'new_arrivals'
        ? getCategoryById(itemCategoryId(product))?.name === subcategoryFilter
        : itemMatchesSubcategory(product, undefined, subcategoryFilter));
    const pGender = normalizeGender(product.gender);
    const matchesGen = genderFilter === 'all' || pGender === genderFilter;
    const query = searchQuery.toLowerCase().trim();
    const normCode = normalizeCodeQuery(searchQuery);
    const matchesQuery =
      !query ||
      matchesProductCode(searchQuery, product.code) ||
      product.name.toLowerCase().includes(query) ||
      (product.subcategory || '').toLowerCase().includes(query) ||
      (getCategoryById(itemCategoryId(product))?.name || '').toLowerCase().includes(query) ||
      product.id.toLowerCase().includes(query) ||
      (Boolean(normCode) && (product.code || '').toUpperCase().includes(normCode));

    const matchesStock =
      stockFilter === 'all'
        ? true
        : stockFilter === 'out_of_stock'
          ? Boolean(product.isOutOfStock)
          : stockFilter === 'low_stock'
            ? !product.isOutOfStock && effectiveLowStockCount(product, settings.categorySale) !== null
            : !product.isOutOfStock;

    return matchesCat && matchesSub && matchesGen && matchesQuery && matchesStock;
  });
  const itemEffectivePrice = (p: ProductItem) =>
    isCombo(p) ? comboTotal(p.comboParts) || p.price : p.price;
  if (catalogSort === 'newest' || (catalogSort === 'default' && categoryFilter === 'new_arrivals')) {
    const stamp = (p: ProductItem) => new Date(p.createdAt || 0).getTime() || 0;
    filteredProducts.sort((x, y) => stamp(y) - stamp(x));
  } else if (catalogSort === 'price_asc') {
    filteredProducts.sort((x, y) => itemEffectivePrice(x) - itemEffectivePrice(y));
  } else if (catalogSort === 'price_desc') {
    filteredProducts.sort((x, y) => itemEffectivePrice(y) - itemEffectivePrice(x));
  } else if (catalogSort === 'name_asc') {
    filteredProducts.sort((x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: 'base' }));
  }

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    if (!ownerIdInput.trim() || !passwordInput.trim()) {
      setAuthError('Please enter both your Owner ID and Password.');
      setAuthErrorShakeTick((n) => n + 1);
      return;
    }
    const res = await loginOwner(passwordInput, ownerIdInput);
    if (res.pending) { setOwnerPending(res.pending); return; }
    if (!res.success) {
      const msg = res.error || 'Incorrect Owner ID or Password. Please verify your credentials.';
      setAuthError(msg);
      setAuthErrorShakeTick((n) => n + 1);
      vibrateOnWrongCredentials(msg);
    } else {
      setAuthError('');
      setPasswordInput('');
      setOwnerIdInput('');
      setOwnerPending(null);
    }
  };

  // If not logged in, show Owner Login Portal Gate
  if (!isOwnerLoggedIn) {
    return (
      <div className="w-full max-w-md mx-auto px-4 py-12 sm:py-16">
        <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-lg border border-slate-200/90 dark:border-slate-800 p-6 sm:p-8 text-center">
          <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/90 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-400 mx-auto flex items-center justify-center mb-4">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight mb-1">
            Owner Management Hub
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-6">
            Enter your Owner ID and Password to manage store inventory.
          </p>

          {ownerPending ? (
            <OwnerApprovalPanel
              pending={ownerPending}
              onApproved={() => { setOwnerPending(null); setPasswordInput(''); setOwnerIdInput(''); }}
              onCancel={() => setOwnerPending(null)}
              onBackupCode={async (code) => {
                const r = await loginOwner(passwordInput, ownerIdInput, code);
                if (r.success) { setOwnerPending(null); setPasswordInput(''); setOwnerIdInput(''); return null; }
                return r.error || 'Could not sign in with that code.';
              }}
            />
          ) : (
          <form onSubmit={handleLogin} noValidate autoComplete="off" className="space-y-4 text-left">
            {authError && (
              <div
                key={`owner-auth-err-${authErrorShakeTick}`}
                role="alert"
                data-testid="owner-login-error-banner"
                className="np-owner-error-shake p-3 text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{authError}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Owner ID
              </label>
              <div
                key={`owner-id-wrap-${authError ? authErrorShakeTick : 0}`}
                className={`relative ${authError ? 'np-owner-error-shake' : ''}`}
              >
                <input
                  ref={ownerIdInputRef}
                  type="text"
                  required
                  value={ownerIdInput}
                  onChange={(e) => {
                    ownerIdDissolve.cancelDissolve();
                    setOwnerIdInput(e.target.value);
                    setAuthError('');
                  }}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  data-lpignore="true"
                  placeholder={ownerIdDissolve.dissolvingText ? '' : 'Enter Owner ID'}
                  aria-invalid={Boolean(authError)}
                  className={`w-full h-10 px-3 pl-9 pr-9 text-sm bg-slate-50 dark:bg-slate-800 border rounded-xl focus:outline-none focus:ring-2 text-slate-900 dark:text-white font-mono transition-colors ${
                    authError
                      ? 'border-rose-400 dark:border-rose-500/80 focus:ring-rose-500/25 focus:border-rose-500'
                      : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                  }`}
                />
                {ownerIdDissolve.dissolvingText && (
                  <span
                    aria-hidden="true"
                    className="np-input-dissolve-ghost pointer-events-none select-none absolute inset-y-0 left-9 right-9 flex items-center text-sm font-mono text-slate-900 dark:text-white truncate"
                  >
                    {ownerIdDissolve.dissolvingText}
                  </span>
                )}
                <User className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                {(ownerIdInput || ownerIdDissolve.isClearing) && (
                  <button
                    type="button"
                    onClick={ownerIdDissolve.triggerClear}
                    aria-label="Clear Owner ID"
                    className={`absolute right-2.5 top-2 w-6 h-6 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 cursor-pointer transition-colors ${
                      ownerIdDissolve.isClearing ? 'np-clear-btn-dissolve pointer-events-none' : 'np-clear-btn-in'
                    }`}
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Owner Password
              </label>
              <div
                key={`owner-pw-wrap-${authError ? authErrorShakeTick : 0}`}
                className={`relative ${authError ? 'np-owner-error-shake' : ''}`}
              >
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={passwordInput}
                  onChange={(e) => {
                    setPasswordInput(e.target.value);
                    setAuthError('');
                  }}
                  autoComplete="new-password"
                  data-lpignore="true"
                  placeholder="Enter owner password"
                  aria-invalid={Boolean(authError)}
                  className={`w-full h-10 px-3 pl-9 pr-10 text-sm bg-slate-50 dark:bg-slate-800 border rounded-xl focus:outline-none focus:ring-2 text-slate-900 dark:text-white transition-colors ${
                    authError
                      ? 'border-rose-400 dark:border-rose-500/80 focus:ring-rose-500/25 focus:border-rose-500'
                      : 'border-slate-200 dark:border-slate-700 focus:ring-emerald-600/30 focus:border-emerald-600'
                  }`}
                />
                <Lock className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors focus:outline-none cursor-pointer"
                  title={showPassword ? 'Hide password' : 'Show password'}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="w-full h-10 px-4 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 rounded-xl shadow-xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <Shield className="w-4 h-4" />
              Unlock Owner Portal
            </button>

            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={exitCurrentPortal}
                className="text-xs font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 underline cursor-pointer"
              >
                Back to Welcome Selection
              </button>
            </div>
          </form>
          )}
        </div>
      </div>
    );
  }

  const openUploadWithCategory = (mode: 'single' | 'group' | 'combo') => {
    if (mode === 'combo') {
      setIsComboUploadOpen(true);
      return;
    }
    const defaultCat = ownerCategories.find((c) => c.id !== 'new_arrivals')?.id || 'new_arrivals';
    setUploadCategory(categoryFilter === 'all' || categoryFilter === 'new_arrivals' ? defaultCat : categoryFilter);
    if (mode === 'group') {
      setIsAddGroupOpen(true);
    } else {
      setIsAddProductOpen(true);
    }
  };

  const scrollToOverview = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const scrollToCatalog = () => {
    const el = catalogSectionRef.current;
    if (!el) return;
    const y = el.getBoundingClientRect().top + window.scrollY - 68;
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
  };

  const hasActiveCatalogFilter =
    categoryFilter !== 'all' ||
    genderFilter !== 'all' ||
    subcategoryFilter !== 'all' ||
    stockFilter !== 'all' ||
    catalogSort !== 'default' ||
    searchQuery.trim().length > 0;

  return (
    <div className="min-h-screen bg-[#f4f6f9] dark:bg-[#090d16] text-slate-900 dark:text-slate-100 pb-24 md:pb-24">
      <div className="w-full max-w-[1500px] mx-auto px-3 sm:px-6 py-3.5 sm:py-5 space-y-4 sm:space-y-5">
        {/* ================= 1. EXECUTIVE OVERVIEW & STORE CONTROLS ================= */}
        <section
          ref={overviewSectionRef}
          className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-2xs overflow-hidden"
        >
          {/* Tier 1: Unified KPI Strip (Total Sales + 4 Live Store Metrics separated by crisp hairlines) */}
          {(() => {
            const range = salesRange === 'today' ? 'Today' : salesRange === 'month' ? 'This month' : 'All time';
            const rawAmount = Math.round(salesSummary.amount);
            const amount = rawAmount.toLocaleString('en-IN');
            const orderCountLabel = `${salesSummary.count.toLocaleString('en-IN')} ${salesSummary.count === 1 ? 'order' : 'orders'}`;
            const size = amount.length <= 8 ? 'text-2xl sm:text-[26px]' : amount.length <= 11 ? 'text-xl sm:text-2xl' : 'text-lg sm:text-xl';
            return (
              <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800">
                {/* Primary Sales KPI */}
                <div className="lg:col-span-5 bg-emerald-50/55 dark:bg-emerald-950/25 px-4 py-3.5 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setSalesRange((r) => (r === 'all' ? 'today' : r === 'today' ? 'month' : 'all'))}
                    className="flex-1 min-w-0 text-left hover:opacity-90 cursor-pointer active:scale-[0.99] transition flex flex-col justify-between rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                    title="Completed orders only. Tap to switch Today / This month / All time"
                    aria-label={`Total sales, ${range}: Rs. ${amount} across ${orderCountLabel}. Tap to change the period`}
                    data-testid="total-sales"
                  >
                    <span className="flex items-center justify-between gap-2 w-full">
                      <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 truncate">
                        Total sales <span className="font-mono font-normal text-emerald-700/80 dark:text-emerald-400/80 tabular-nums">· {orderCountLabel}</span>
                      </span>
                      <span className="shrink-0 px-2 py-0.5 rounded-lg bg-white/95 dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800/80 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                        {range} ⇄
                      </span>
                    </span>
                    <span className={`mt-1.5 block ${size} font-extrabold font-mono tabular-nums leading-none whitespace-nowrap overflow-hidden text-ellipsis text-slate-900 dark:text-white`}>
                      <span className="text-xs sm:text-sm font-bold text-emerald-700 dark:text-emerald-400 mr-1">Rs.</span>
                      <RollingNumber value={rawAmount} format={(n) => Math.round(n).toLocaleString('en-IN')} />
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSalesResetOpen(true)}
                    aria-label="Reset total sales"
                    title="Reset total sales"
                    data-testid="reset-total-sales-btn"
                    className="w-10 h-10 shrink-0 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200/90 dark:border-emerald-800/80 text-slate-500 hover:text-rose-600 hover:border-rose-300 hover:bg-rose-50/60 dark:text-slate-400 dark:hover:text-rose-400 dark:hover:border-rose-800 dark:hover:bg-rose-950/40 flex items-center justify-center cursor-pointer active:scale-95 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600"
                  >
                    <RotateCcw className="w-4 h-4 stroke-[2.2]" aria-hidden="true" />
                  </button>
                </div>

                {/* 4 Live Store Counters (rolling odometer tabular numerals) */}
                <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 divide-x divide-y sm:divide-y-0 divide-slate-200/80 dark:divide-slate-800">
                  {/* Products */}
                  <div className="px-3.5 py-3 flex flex-col justify-between gap-1.5 min-w-0">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                      Products
                    </span>
                    <span className="text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-none">
                      <RollingNumber value={allProducts.length} format={(n) => Math.round(n).toLocaleString('en-IN')} />
                    </span>
                  </div>

                  {/* Categories */}
                  <div className="px-3.5 py-3 flex flex-col justify-between gap-1.5 min-w-0">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                      Categories
                    </span>
                    <span className="text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-none">
                      <RollingNumber value={ownerCategories.length} />
                    </span>
                  </div>

                  {/* Active Customers (24h Live) */}
                  <div className="px-3.5 py-3 flex flex-col justify-between gap-1.5 min-w-0" data-testid="live-active-customers">
                    <div className="flex items-center justify-between gap-1 min-w-0">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                        Active 24h
                      </span>
                      <span
                        className={`text-[10px] font-semibold shrink-0 ${
                          liveCustomers.liveOk ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {liveCustomers.liveOk ? 'Live' : 'Sync'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-lg sm:text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-300 leading-none">
                        <RollingNumber value={liveCustomers.activeCustomers} format={(n) => Math.round(n).toLocaleString('en-IN')} />
                      </span>
                      <button
                        type="button"
                        onClick={() => setIsActiveListModalOpen(true)}
                        data-testid="open-active-customers-btn"
                        className="h-7 px-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-emerald-300 dark:hover:border-emerald-700 hover:text-emerald-700 dark:hover:text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-0.5 cursor-pointer active:scale-95 transition-colors whitespace-nowrap"
                      >
                        <span>View</span>
                        <ChevronRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* Registered Accounts */}
                  <div className="px-3.5 py-3 flex flex-col justify-between gap-1.5 min-w-0">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                      Registered
                    </span>
                    <span
                      className="text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-none"
                      data-testid="total-registered-customers"
                    >
                      <RollingNumber value={liveCustomers.totalRegisteredCustomers} format={(n) => Math.round(n).toLocaleString('en-IN')} />
                    </span>
                  </div>
                </div>
              </div>
            );
          })()}

          {isActiveListModalOpen && (
            <Suspense fallback={<ModalLoadingSkeleton label="Loading active customers" />}>
              <ActiveCustomersModal
                isOpen={isActiveListModalOpen}
                onClose={() => setIsActiveListModalOpen(false)}
                totalActiveCount={liveCustomers.activeCustomers}
              />
            </Suspense>
          )}

          {/* Tier 2: Focused Monitoring Strip (Operations Center & Nepal Trends — Upload/Insights live in Bottom Dock, Settings live in Slide Menu) */}
          <div className="px-3.5 sm:px-4 py-2.5 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event('np-open-ops-center'))}
              className="h-10 px-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-700 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100/80 dark:hover:bg-slate-800 cursor-pointer flex items-center justify-between gap-2 whitespace-nowrap transition-colors"
            >
              <span className="inline-flex items-center gap-2 truncate">
                <Activity className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                <span className="truncate">Operations Center</span>
              </span>
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-semibold shrink-0 ${
                  opsLevel === 'fail'
                    ? 'text-rose-600 dark:text-rose-400'
                    : opsLevel === 'warn'
                      ? 'text-amber-600 dark:text-amber-400'
                      : opsLevel === 'ok'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    opsLevel === 'fail'
                      ? 'bg-rose-500'
                      : opsLevel === 'warn'
                        ? 'bg-amber-500'
                        : opsLevel === 'ok'
                          ? 'bg-emerald-500'
                          : 'bg-slate-300 dark:bg-slate-600'
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {opsLevel === 'fail'
                    ? 'Needs attention'
                    : opsLevel === 'warn'
                      ? 'Warnings'
                      : opsLevel === 'ok'
                        ? 'Healthy'
                        : 'Checking'}
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => setTrendsOpen(true)}
              data-testid="open-nepal-trends-btn"
              className="h-10 px-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-700 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100/80 dark:hover:bg-slate-800 cursor-pointer flex items-center justify-between gap-2 whitespace-nowrap transition-colors"
            >
              <span className="inline-flex items-center gap-2 truncate">
                <TrendingUp className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                <span className="truncate">Nepal Trends</span>
              </span>
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                Demand pulse
              </span>
            </button>
          </div>

          {salesResetNotice && (
            <p role="status" className="px-4 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-400 border-t border-slate-200/80 dark:border-slate-800">
              {salesResetNotice}
            </p>
          )}
          {insightsOpen && (
            <Suspense fallback={<ModalLoadingSkeleton label="Loading sales insights" />}>
              <SalesInsightsModal
                orders={orders}
                ledger={allSaleLines}
                groups={groups}
                categoryName={(id: string) => getCategoryById(id)?.name || allCategories.find((c) => c.id === id)?.name || id}
                range={salesRange}
                setRange={setSalesRange}
                salesResetAt={salesResetAt}
                onClose={() => setInsightsOpen(false)}
              />
            </Suspense>
          )}
          {salesResetOpen && (
            <Suspense fallback={<ModalLoadingSkeleton label="Loading sales reset" />}>
              <SalesResetModal
                isOpen={salesResetOpen}
                currentTotal={Math.round(salesSummary.amount).toLocaleString('en-IN')}
                currentRangeLabel={salesRange === 'today' ? 'Today' : salesRange === 'month' ? 'This month' : 'All time'}
                onClose={() => setSalesResetOpen(false)}
                onConfirmReset={async () => {
                  const res = await resetTotalSales();
                  if (res.ok) {
                    setSaleLines([]);
                    seenSales.current.clear();
                    setSalesResetNotice('Total sales and sales insights reset to Rs. 0.');
                    window.setTimeout(() => setSalesResetNotice(''), 4000);
                  }
                  return res;
                }}
              />
            </Suspense>
          )}
          {trendsOpen && (
            <Suspense fallback={<ModalLoadingSkeleton label="Loading Nepal trends" />}>
              <NepalTrendsModal
                isOpen={trendsOpen}
                onClose={() => setTrendsOpen(false)}
              />
            </Suspense>
          )}
        </section>

        {/* Legacy Data Review Banner if any items need review */}
        {unreviewedProducts.length > 0 && (
          <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl p-3 sm:p-3.5 flex items-center justify-between text-amber-900 dark:text-amber-200 text-xs gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold truncate">
                  {unreviewedProducts.length} product{unreviewedProducts.length === 1 ? '' : 's'} need gender review
                </p>
                <p className="text-[11px] text-amber-700 dark:text-amber-300 truncate">
                  Assign Men, Women, or Unisex.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setEditingItem(unreviewedProducts[0])}
              className="h-8 px-3 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-xl shrink-0 cursor-pointer transition-colors whitespace-nowrap"
            >
              Review Item
            </button>
          </div>
        )}

        {/* ================= 2. CATALOG WORKSPACE TOOLBAR ================= */}
        <div ref={catalogSectionRef} id="owner-catalog-section" className="space-y-3">
          {/* Catalog Header + Live Count + Magnetic Sliding Stock Filter */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
            <div className="flex items-baseline gap-2 min-w-0">
              <h2 className="text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-white">
                Catalog
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                <RollingNumber value={filteredProducts.length} format={(n) => Math.round(n).toLocaleString('en-IN')} /> of{' '}
                <RollingNumber value={allProducts.length} format={(n) => Math.round(n).toLocaleString('en-IN')} /> items
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(() => {
                const stockOptions = [
                  { id: 'all' as const, label: 'All Stock', tone: 'neutral' as const, testId: 'owner-stock-filter-all', show: true },
                  { id: 'in_stock' as const, label: 'In Stock', count: stockCounts.inStock, tone: 'emerald' as const, testId: 'owner-stock-filter-in_stock', show: true },
                  { id: 'low_stock' as const, label: 'Low Stock', count: stockCounts.lowStock, tone: 'amber' as const, testId: 'owner-stock-filter-low_stock', show: stockCounts.lowStock > 0 || stockFilter === 'low_stock' },
                  { id: 'out_of_stock' as const, label: 'Out of Stock', count: stockCounts.outOfStock, tone: 'rose' as const, testId: 'owner-stock-filter-out_of_stock', show: stockCounts.outOfStock > 0 || stockFilter === 'out_of_stock' }
                ].filter((o) => o.show);

                return (
                  <MagneticSegmentedControl
                    options={stockOptions}
                    value={stockFilter}
                    onChange={(next) => {
                      const prevIdx = stockOptions.findIndex((o) => o.id === stockFilter);
                      const nextIdx = stockOptions.findIndex((o) => o.id === next);
                      if (nextIdx !== prevIdx) triggerGridDrift(nextIdx > prevIdx ? 'right' : 'left');
                      setStockFilter(next);
                    }}
                    ariaLabel="Filter by stock status"
                    dataTestId="owner-stock-segmented"
                  />
                );
              })()}
              {hasActiveCatalogFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setCategoryFilter('all');
                    setGenderFilter('all');
                    setSubcategoryFilter('all');
                    setStockFilter('all');
                    setCatalogSort('default');
                    if (searchQuery) searchDissolve.triggerClear();
                  }}
                  className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer whitespace-nowrap ml-1"
                >
                  Reset filters
                </button>
              )}
            </div>
          </div>

          {/* Search Bar (with Dissolve Clear & Empty-Match Error Shake) + Sort Morph Dropdown + Gender Segmented Filter */}
          <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
            <div
              key={`owner-search-box-${searchErrorShakeTick}`}
              data-testid="owner-catalog-search-box"
              className={`flex-1 bg-white dark:bg-slate-900 border rounded-xl px-3.5 h-10 flex items-center gap-2.5 shadow-2xs transition-colors ${
                searchNoMatchFlash
                  ? 'np-owner-error-shake border-rose-400 dark:border-rose-500/80 ring-2 ring-rose-500/20'
                  : 'border-slate-200/90 dark:border-slate-800 focus-within:ring-2 focus-within:ring-emerald-600/20 focus-within:border-emerald-500'
              }`}
            >
              <Search
                className={`w-4 h-4 shrink-0 transition-colors ${
                  searchNoMatchFlash ? 'text-rose-500 dark:text-rose-400' : 'text-slate-400'
                }`}
              />
              <div className="relative flex-1 min-w-0 h-full flex items-center">
                <input
                  ref={catalogSearchRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    searchDissolve.cancelDissolve();
                    setSearchNoMatchFlash(false);
                    setSearchQuery(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && searchQuery.trim().length > 0 && filteredProducts.length === 0) {
                      e.preventDefault();
                      setSearchNoMatchFlash(true);
                      setSearchErrorShakeTick((n) => n + 1);
                      if (searchNoMatchTimerRef.current !== null) window.clearTimeout(searchNoMatchTimerRef.current);
                      searchNoMatchTimerRef.current = window.setTimeout(() => {
                        searchNoMatchTimerRef.current = null;
                        setSearchNoMatchFlash(false);
                      }, 750);
                    } else if (e.key === 'Escape' && searchQuery) {
                      e.preventDefault();
                      searchDissolve.triggerClear();
                    }
                  }}
                  placeholder={searchDissolve.dissolvingText ? '' : 'Search products, codes, categories, or keywords...'}
                  aria-invalid={searchNoMatchFlash}
                  data-testid="owner-catalog-search-input"
                  className="w-full bg-transparent text-xs sm:text-sm font-medium text-slate-900 dark:text-white placeholder:text-slate-400 outline-none"
                />
                {searchDissolve.dissolvingText && (
                  <span
                    aria-hidden="true"
                    data-testid="owner-search-dissolve-ghost"
                    className="np-input-dissolve-ghost pointer-events-none select-none absolute inset-0 flex items-center text-xs sm:text-sm font-medium text-slate-900 dark:text-white truncate"
                  >
                    {searchDissolve.dissolvingText}
                  </span>
                )}
              </div>
              {searchQuery || searchDissolve.isClearing ? (
                <button
                  type="button"
                  onClick={searchDissolve.triggerClear}
                  data-testid="owner-search-clear-btn"
                  className={`text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 p-1.5 rounded-lg cursor-pointer transition-colors shrink-0 ${
                    searchDissolve.isClearing ? 'np-clear-btn-dissolve pointer-events-none' : 'np-clear-btn-in'
                  }`}
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              ) : (
                <kbd
                  aria-hidden="true"
                  title="Press / to search catalog"
                  className="hidden lg:inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[10px] font-mono font-semibold text-slate-400 shrink-0"
                >
                  /
                </kbd>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Catalog Sort Drop-Down Menu Morph with Icon */}
              {(() => {
                const sortOptions = [
                  { id: 'default' as const, label: 'Default order', short: 'Sort', Icon: ArrowUpDown },
                  { id: 'newest' as const, label: 'Newest first', short: 'Newest', Icon: Clock },
                  { id: 'price_asc' as const, label: 'Price: Low to High', short: 'Price ↑', Icon: ArrowDownNarrowWide },
                  { id: 'price_desc' as const, label: 'Price: High to Low', short: 'Price ↓', Icon: ArrowUpWideNarrow },
                  { id: 'name_asc' as const, label: 'Name: A to Z', short: 'A–Z', Icon: ArrowDownAZ }
                ];
                const activeSort = sortOptions.find((o) => o.id === catalogSort) || sortOptions[0];
                const ActiveSortIcon = activeSort.Icon;
                return (
                  <div ref={sortMenuWrapRef} className="relative shrink-0">
                    <button
                      ref={sortMenuTriggerRef}
                      type="button"
                      onClick={() => setSortMenuOpen((o) => !o)}
                      aria-haspopup="menu"
                      aria-expanded={sortMenuOpen}
                      aria-label={`Sort catalog: ${activeSort.label}`}
                      data-testid="owner-sort-menu-trigger"
                      className={`h-10 px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 shadow-2xs cursor-pointer transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600/35 ${
                        sortMenuOpen
                          ? 'bg-slate-900 dark:bg-emerald-600 text-white border-slate-900 dark:border-emerald-600'
                          : catalogSort !== 'default'
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/80 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/70'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200/90 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="np-morph-icon-stack w-3.5 h-3.5 shrink-0" aria-hidden="true">
                        <ActiveSortIcon
                          className={`np-morph-icon-layer w-3.5 h-3.5 ${
                            sortMenuOpen ? 'opacity-0 scale-50 -rotate-90' : 'opacity-100 scale-100 rotate-0'
                          }`}
                        />
                        <X
                          className={`np-morph-icon-layer w-3.5 h-3.5 absolute inset-0 ${
                            sortMenuOpen ? 'opacity-100 scale-100 rotate-0' : 'opacity-0 scale-50 rotate-90'
                          }`}
                        />
                      </span>
                      <span>{activeSort.short}</span>
                      <ChevronDown
                        className={`np-morph-icon-layer w-3.5 h-3.5 shrink-0 ${
                          sortMenuOpen ? 'rotate-180 opacity-90' : 'rotate-0 opacity-65'
                        }`}
                        aria-hidden="true"
                      />
                    </button>

                    {sortMenuOpen && (
                      <div
                        role="menu"
                        aria-label="Sort catalog items"
                        data-testid="owner-sort-menu"
                        className="np-menu-morph-down absolute right-0 sm:left-0 lg:left-auto lg:right-0 top-[calc(100%+6px)] z-40 w-52 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700/90 shadow-xl p-1.5 space-y-0.5"
                      >
                        {sortOptions.map((opt, idx) => {
                          const OptIcon = opt.Icon;
                          const isSelected = catalogSort === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              role="menuitemradio"
                              aria-checked={isSelected}
                              style={{ '--menu-idx': idx } as React.CSSProperties}
                              onClick={() => {
                                setCatalogSort(opt.id);
                                setSortMenuOpen(false);
                              }}
                              className={`np-menu-morph-item w-full min-h-[38px] px-2.5 py-2 rounded-xl text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer transition-colors whitespace-nowrap ${
                                isSelected
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              <span className="inline-flex items-center gap-2 min-w-0">
                                <OptIcon
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    isSelected ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                                  }`}
                                  aria-hidden="true"
                                />
                                <span className="truncate">{opt.label}</span>
                              </span>
                              {isSelected && <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Bulk Select Mode Toggle */}
              <button
                type="button"
                onClick={() => {
                  setBulkSelectMode((m) => {
                    if (m) setSelectedBulkIds(new Set());
                    return !m;
                  });
                }}
                aria-pressed={bulkSelectMode}
                data-testid="owner-bulk-select-toggle"
                className={`h-10 px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  bulkSelectMode
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200/90 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{bulkSelectMode ? 'Done' : 'Select'}</span>
              </button>

              {(() => {
                const genderOpts = [
                  { id: 'all' as const, label: 'All', tone: 'emerald' as const },
                  { id: 'men' as const, label: 'Men', tone: 'emerald' as const },
                  { id: 'women' as const, label: 'Women', tone: 'emerald' as const },
                  { id: 'unisex' as const, label: 'Unisex', tone: 'emerald' as const }
                ];
                return (
                  <MagneticSegmentedControl
                    options={genderOpts}
                    value={genderFilter}
                    onChange={(next) => {
                      const prevIdx = genderOpts.findIndex((o) => o.id === genderFilter);
                      const nextIdx = genderOpts.findIndex((o) => o.id === next);
                      if (nextIdx !== prevIdx) triggerGridDrift(nextIdx > prevIdx ? 'right' : 'left');
                      setGenderFilter(next);
                    }}
                    ariaLabel="Filter catalog by gender"
                    dataTestId="owner-gender-segmented"
                    className="flex-1 lg:flex-initial bg-white dark:bg-slate-900 shadow-2xs"
                  />
                );
              })()}
            </div>
          </div>

          {/* Product Category Tabs (Single horizontal line with swipe support) */}
          <div ref={mainCategoryNavRef} className="flex flex-nowrap items-center gap-2 overflow-x-auto no-scrollbar select-none py-0.5 touch-pan-x touch-pan-y overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {allCategoryTabs.map((tab, idx) => {
              const isActive = categoryFilter === tab.id;
              const count = getCategoryCount(tab.id);
              return (
                <button
                  key={`own-tab-${tab.id}-${idx}`}
                  type="button"
                  data-cat-active={isActive ? 'true' : undefined}
                  onClick={() => {
                    const prevIdx = allCategoryTabs.findIndex((t) => t.id === categoryFilter);
                    if (idx !== prevIdx) triggerGridDrift(idx > prevIdx ? 'right' : 'left');
                    setCategoryFilter(tab.id as any);
                    setSubcategoryFilter('all');
                  }}
                  className={`px-3.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-1.5 sm:gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-emerald-700 dark:bg-emerald-600 text-white shadow-xs'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200/90 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {tab.sticker ? (
                    <img loading="lazy" decoding="async" draggable={false} src={tab.sticker} alt="" width={190} height={240} className="w-6 h-8 object-contain" />
                  ) : (
                    <span className="text-sm sm:text-base leading-none">{tab.emoji || '📦'}</span>
                  )}
                  <span>{tab.label}</span>
                  <span className={`text-xs font-mono tabular-nums ${isActive ? 'text-emerald-100' : 'text-slate-400 dark:text-slate-500'}`}>
                    ({count})
                  </span>
                </button>
              );
            })}
          </div>

          {/* Subcategories of the selected category */}
          {categoryFilter !== 'all' && (
            <div ref={subStripRef} data-prevent-subcat-swipe="true" className="flex items-center gap-1.5 overflow-x-auto no-scrollbar select-none touch-pan-x touch-pan-y overscroll-x-contain py-0.5" aria-label="Subcategories">
              {['all', ...(categoryFilter === 'new_arrivals' ? ownerCategories.filter((c) => c.id !== 'new_arrivals').map((c) => c.name) : getCategoryById(categoryFilter)?.subs.map((x) => x.name) || [])].map((sub, sIdx) => (
                <button
                  key={`own-sub-${sub}-${sIdx}`}
                  type="button"
                  data-active-sub={subcategoryFilter === sub ? 'true' : undefined}
                  onClick={() => setSubcategoryFilter(sub)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer border transition-all ${
                    subcategoryFilter === sub
                      ? 'bg-emerald-700 dark:bg-emerald-600 text-white border-emerald-700 dark:border-emerald-600'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {sub === 'all' ? 'All' : sub}
                </button>
              ))}
            </div>
          )}

          {/* Combo only: primary Upload button right below the subcategories */}
          {categoryFilter === 'combo' && (
            <button
              type="button"
              onClick={() => setIsComboUploadOpen(true)}
              className="w-full sm:w-auto px-5 h-10 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-xs cursor-pointer transition-all whitespace-nowrap"
              data-testid="combo-upload-button"
            >
              <Layers className="w-4 h-4" />
              <span>Upload Combo</span>
            </button>
          )}
        </div>

        {/* ================= 3. RESPONSIVE PRODUCT GRID ================= */}
        <div ref={swipeRef} className="min-h-[50vh] touch-pan-y space-y-3">
          {categoryFilter !== 'all' && <SwipeHint index={Math.max(0, subSequence.indexOf(subcategoryFilter))} count={subSequence.length} />}
        {catalogLoading && filteredProducts.length === 0 ? (
          <div
            role="status"
            aria-busy="true"
            aria-label="Loading products"
            className="grid grid-cols-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-1.5 sm:gap-3"
          >
            {Array.from({ length: 12 }, (_, idx) => (
              <div
                key={idx}
                aria-hidden="true"
                className="bg-white dark:bg-slate-900 rounded-xl sm:rounded-2xl p-1.5 sm:p-2.5 border border-slate-200/90 dark:border-slate-800 space-y-2"
              >
                <SkeletonBlock className="w-full aspect-square rounded-lg" />
                <SkeletonBlock className="h-3 w-4/5 rounded" />
                <SkeletonBlock className="h-3.5 w-1/2 rounded" />
                <div className="flex gap-1.5 pt-0.5">
                  <SkeletonBlock className="h-7 flex-1 rounded-lg" />
                  <SkeletonBlock className="h-7 w-7 rounded-lg" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-10 sm:p-12 text-center border border-slate-200/90 dark:border-slate-800 shadow-2xs">
            <Package className="w-11 h-11 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
            <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 mb-1">
              No products found
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              Try adjusting your category filter or search query.
            </p>
            <button
              type="button"
              onClick={() => {
                setCategoryFilter('all');
                setGenderFilter('all');
                setSubcategoryFilter('all');
                setStockFilter('all');
                setCatalogSort('default');
                if (searchQuery) searchDissolve.triggerClear();
              }}
              className="h-9 px-4 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div
            key={`owner-grid-${gridDriftTick}`}
            className={`grid grid-cols-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-1.5 sm:gap-3 ${
              gridDriftDir === 'right'
                ? 'np-tab-drift-right'
                : gridDriftDir === 'left'
                  ? 'np-tab-drift-left'
                  : ''
            }`}
          >
            {filteredProducts.map((product, idx) => {
              const parentGroup = groups.find(
                (g) => g.id === product.groupId || g.items.some((it) => it.id === product.id)
              );
              const allImages = (Array.isArray(product.images) && product.images.length > 0)
                ? product.images.filter(Boolean)
                : [product.imageUrl || 'https://images.unsplash.com/photo-1523381210434-271e8be1f52b?auto=format&fit=crop&w=400&q=80'];

              // Single products or single uploads never show +N badge
              const isSingleItem =
                !product.groupId ||
                product.groupId.startsWith('single-') ||
                product.groupId.startsWith('grp-') ||
                product.groupId === parentGroup?.id ||
                allImages.length <= 1;

              const additionalCount = !isSingleItem && allImages.length > 1 ? allImages.length - 1 : 0;

              const isJustSaved = recentlySavedId === product.id;
              const isCollapsing = collapsingIds.has(product.id);
              const isBulkSelected = selectedBulkIds.has(product.id);

              return (
                <div
                  key={`own-prod-${product.id}-${idx}`}
                  onClick={bulkSelectMode ? () => toggleBulkCard(product.id) : undefined}
                  onAnimationEnd={(e) => {
                    if (e.target === e.currentTarget && e.animationName === 'ownerCardSavedGlow') {
                      setRecentlySavedId(null);
                    }
                  }}
                  className={`bg-white dark:bg-slate-900 rounded-xl sm:rounded-2xl p-1.5 sm:p-2.5 border shadow-2xs flex flex-col justify-between min-w-0 hover:border-slate-300 dark:hover:border-slate-700 transition-colors group relative overflow-hidden ${
                    bulkSelectMode ? 'cursor-pointer select-none' : ''
                  } ${
                    isCollapsing
                      ? 'np-card-collapse-out'
                      : isBulkSelected
                        ? 'np-card-bulk-selected border-emerald-500 ring-2 ring-emerald-500/25 z-10'
                        : isJustSaved
                          ? 'owner-card-saved-flash border-emerald-500 z-10'
                          : 'border-slate-200/90 dark:border-slate-800'
                  }`}
                >
                  {bulkSelectMode && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleBulkCard(product.id);
                      }}
                      aria-label={isBulkSelected ? `Deselect ${product.name}` : `Select ${product.name}`}
                      aria-pressed={isBulkSelected}
                      data-testid={`owner-bulk-check-${product.id}`}
                      className={`absolute top-2 right-2 z-30 w-6 h-6 rounded-lg border flex items-center justify-center transition-all cursor-pointer shadow-xs ${
                        isBulkSelected
                          ? 'bg-emerald-600 border-emerald-600 text-white scale-105'
                          : 'bg-white/95 dark:bg-slate-900/95 border-slate-300 dark:border-slate-600 text-transparent hover:border-emerald-500'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    </button>
                  )}
                  {isJustSaved && (
                    <span
                      aria-hidden="true"
                      onAnimationEnd={(e) => {
                        if (e.target === e.currentTarget && e.animationName === 'ownerCardSheen') {
                          e.currentTarget.style.opacity = '0';
                          e.currentTarget.classList.remove('owner-card-sheen');
                        }
                      }}
                      className="owner-card-sheen pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-emerald-300/35 to-transparent z-30"
                    />
                  )}
                  <div>
                    {/* Image Container: Editorial Split-Collage for Combos vs Swipe Gallery for Single Products */}
                    <div className="relative">
                      {isCombo(product) ? (
                        <ComboCardMedia
                          product={product}
                          aspectRatioClassName="aspect-square"
                          autoFlip={!isAnimationClassDisabled(settings, 'np-product-autoflip', 'productAutoFlip')}
                          onOpenSet={(partIdx) => {
                            setZoomedImage({
                              url: allImages[0],
                              title: product.name,
                              images: allImages,
                              currentIndex: 0,
                              product,
                              isGroup: false,
                              initialComboPartIndex: partIdx
                            });
                          }}
                        />
                      ) : (
                        <ProductCardImageGallery
                          product={product}
                          aspectRatioClassName="aspect-square"
                          autoFlip={!isAnimationClassDisabled(settings, 'np-product-autoflip', 'productAutoFlip')}
                          onOpenGallery={(idx) => {
                            const isGroup = Boolean(
                              parentGroup &&
                                product.groupId !== `grp-${product.category}-${product.gender}` &&
                                parentGroup.items.some((it) => it.id !== product.id && it.groupId === product.groupId)
                            );
                            setZoomedImage({
                              url: allImages[idx] || allImages[0],
                              title: product.name,
                              images: allImages,
                              currentIndex: idx,
                              product,
                              isGroup
                            });
                          }}
                        />
                      )}

                      {/* Additional gallery photo count badge (non-combo grouped products) */}
                      {!isCombo(product) && additionalCount > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (parentGroup) {
                              // Only open the product's real group-mates, never the whole category bucket
                              const isAutoBucket = product.groupId === `grp-${product.category}-${product.gender}`;
                              setFloatingGroup(
                                isAutoBucket
                                  ? { ...parentGroup, items: parentGroup.items.filter((it) => it.id === product.id) }
                                  : { ...parentGroup, items: parentGroup.items.filter((it) => it.groupId === product.groupId) }
                              );
                            } else {
                              setZoomedImage({
                                url: allImages[0],
                                title: product.name,
                                images: allImages,
                                currentIndex: 0,
                                product,
                                isGroup: true
                              });
                            }
                          }}
                          className="absolute top-1 right-1 sm:top-2 sm:right-2 bg-slate-900/85 hover:bg-slate-950 text-white border border-white/15 text-[10px] sm:text-[11px] font-bold tabular-nums px-1 sm:px-2 py-0.5 rounded-md sm:rounded-lg flex items-center gap-0.5 shadow-xs cursor-pointer z-20 transition-transform active:scale-95"
                          title={`${additionalCount} additional gallery photos (${allImages.length} total) - click to manage group`}
                        >
                          <span className="text-[10px] sm:text-[11px] leading-none">↗</span>
                          <span>+{additionalCount}</span>
                        </button>
                      )}

                      {/* Out of Stock or Low Stock status indicator on Owner Hub Card */}
                      {product.isOutOfStock ? (
                        <div className="absolute top-1 left-1 sm:top-2 sm:left-2 bg-rose-600 text-white text-[10px] sm:text-[11px] font-semibold px-1 sm:px-1.5 py-0.5 rounded-md shadow-xs z-20 flex items-center gap-0.5 sm:gap-1">
                          <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                          <span>Out of stock</span>
                        </div>
                      ) : (() => {
                        const lowQty = effectiveLowStockCount(product, settings.categorySale);
                        if (lowQty === null) return null;
                        return (
                          <div className="absolute top-1 left-1 sm:top-2 sm:left-2 bg-amber-600 text-white text-[10px] sm:text-[11px] font-semibold px-1 sm:px-1.5 py-0.5 rounded-md shadow-xs z-20 flex items-center gap-0.5 sm:gap-1 tabular-nums">
                            <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                            <span>Only {lowQty} left</span>
                          </div>
                        );
                      })()}
                    </div>

                    {/* Product Name */}
                    <h3 className="text-[11px] sm:text-sm font-semibold text-slate-900 dark:text-white line-clamp-2 min-h-[1.85rem] sm:min-h-[2.125rem] leading-tight sm:leading-snug mt-1.5 sm:mt-2.5">
                      {product.name}
                    </h3>

                    {/* Price in NPR & clean gender text (rolling odometer digits) */}
                    <div className="mt-0.5 sm:mt-1 flex flex-wrap items-baseline justify-between gap-x-1 gap-y-0.5">
                      <span className="text-[11px] sm:text-sm font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        <RollingNumber
                          prefix="Rs. "
                          value={isCombo(product) ? (comboTotal(product.comboParts) || product.price) : product.price}
                        />
                      </span>
                      <span className="text-[10px] sm:text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {getGenderLabel(normalizeGender(product.gender) || 'men')}
                      </span>
                    </div>
                  </div>

                  {/* Card Bottom Actions: Edit & More (uniform color and layout across all cards) */}
                  <div className="flex items-center gap-1 sm:gap-1.5 mt-1.5 sm:mt-2.5 pt-1.5 sm:pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        recordModalOrigin(e);
                        setEditingItem(product);
                      }}
                      className="flex-1 min-w-0 h-7 sm:h-9 px-1.5 sm:px-2 bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] sm:text-xs font-semibold rounded-lg flex items-center justify-center gap-1 sm:gap-1.5 border border-slate-200/80 dark:border-slate-700 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Edit3 className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                      <span>Edit</span>
                    </button>

                    {/* 3-dot menu: Details, QR, Out of Stock / Restock, and Delete (Drop-Down Menu Morph with Icon) */}
                    <div className="relative shrink-0">
                      <button
                        type="button"
                        data-card-menu-trigger="true"
                        onClick={(e) => {
                          if (cardMenuFor === product.id) {
                            setCardMenuFor(null);
                            cardMenuTriggerRef.current = null;
                            return;
                          }
                          cardMenuTriggerRef.current = e.currentTarget;
                          const r = e.currentTarget.getBoundingClientRect();
                          const W = 160, H = isCombo(product) ? 184 : 148, pad = 8;
                          const left = Math.max(pad, Math.min(r.right - W, window.innerWidth - W - pad));
                          const opensAbove = r.top - H - 6 >= pad;
                          const rawTop = opensAbove ? r.top - H - 6 : r.bottom + 6;
                          const top = Math.max(pad, Math.min(rawTop, window.innerHeight - H - pad));
                          setCardMenuPos({ top, left, placement: opensAbove ? 'top' : 'bottom' });
                          setCardMenuFor(product.id);
                        }}
                        className={`h-7 w-7 sm:h-9 sm:w-9 ${
                          cardMenuFor === product.id
                            ? 'bg-slate-900 dark:bg-emerald-600 text-white border-slate-900 dark:border-emerald-600 shadow-xs'
                            : product.isOutOfStock
                              ? 'bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 text-rose-600 dark:text-rose-400 border-rose-200/90 dark:border-rose-800/80'
                              : 'bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700'
                        } rounded-lg border transition-colors cursor-pointer flex items-center justify-center`}
                        title={cardMenuFor === product.id ? 'Close options' : 'More options'}
                        aria-label={cardMenuFor === product.id ? 'Close options' : 'More options'}
                        aria-haspopup="menu"
                        aria-expanded={cardMenuFor === product.id}
                      >
                        <span className="np-morph-icon-stack w-3.5 h-3.5" aria-hidden="true">
                          <MoreVertical
                            className={`np-morph-icon-layer w-3.5 h-3.5 ${
                              cardMenuFor === product.id ? 'opacity-0 scale-50 rotate-90' : 'opacity-100 scale-100 rotate-0'
                            }`}
                          />
                          <X
                            className={`np-morph-icon-layer w-3.5 h-3.5 absolute inset-0 ${
                              cardMenuFor === product.id ? 'opacity-100 scale-100 rotate-0' : 'opacity-0 scale-50 -rotate-90'
                            }`}
                          />
                        </span>
                      </button>
                      {cardMenuFor === product.id && (() => {
                        const morphClass = cardMenuPos?.placement === 'top' ? 'np-menu-morph-up' : 'np-menu-morph-down';
                        let menuIdx = 0;
                        const menuNode = (
                          <div
                            ref={cardMenuElRef}
                            role="menu"
                            data-testid="owner-card-menu"
                            style={{ top: cardMenuPos?.top ?? 0, left: cardMenuPos?.left ?? 0 }}
                            className={`fixed z-[61] w-40 bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 p-1 ${morphClass}`}
                          >
                            {isCombo(product) && (
                              <button
                                type="button"
                                role="menuitem"
                                style={{ '--menu-idx': menuIdx++ } as React.CSSProperties}
                                onClick={() => {
                                  setCardMenuFor(null);
                                  cardMenuTriggerRef.current = null;
                                  setZoomedImage({
                                    url: allImages[0],
                                    title: product.name,
                                    images: allImages,
                                    currentIndex: 0,
                                    product,
                                    isGroup: false
                                  });
                                }}
                                className="np-menu-morph-item w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer flex items-center gap-2 transition-colors"
                              >
                                <Layers className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                <span>View Set</span>
                              </button>
                            )}
                            <button
                              type="button"
                              role="menuitem"
                              style={{ '--menu-idx': menuIdx++ } as React.CSSProperties}
                              onClick={(e) => { recordModalOrigin(e); setCardMenuFor(null); cardMenuTriggerRef.current = null; setDetailsProduct(product); }}
                              className="np-menu-morph-item w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer flex items-center gap-2 transition-colors"
                            >
                              <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span>Details</span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              style={{ '--menu-idx': menuIdx++ } as React.CSSProperties}
                              onClick={(e) => { recordModalOrigin(e); setCardMenuFor(null); cardMenuTriggerRef.current = null; setQrProduct(product); }}
                              className="np-menu-morph-item w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer flex items-center gap-2 transition-colors"
                            >
                              <QrCode className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span>QR code</span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              style={{ '--menu-idx': menuIdx++ } as React.CSSProperties}
                              onClick={(e) => { recordModalOrigin(e); setCardMenuFor(null); cardMenuTriggerRef.current = null; setStockTargetProduct(product); }}
                              className={`np-menu-morph-item w-full text-left px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer flex items-center gap-2 transition-colors ${
                                product.isOutOfStock
                                  ? 'text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                                  : 'text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                              }`}
                            >
                              {product.isOutOfStock ? (
                                <>
                                  <RotateCcw className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                  <span>Restock</span>
                                </>
                              ) : (
                                <>
                                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                  <span>Out of Stock</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              style={{ '--menu-idx': menuIdx++ } as React.CSSProperties}
                              onClick={(e) => { recordModalOrigin(e); setCardMenuFor(null); cardMenuTriggerRef.current = null; setPendingDeleteProduct(product); }}
                              className="np-menu-morph-item w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer flex items-center gap-2 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                              <span>Delete</span>
                            </button>
                          </div>
                        );
                        return typeof document !== 'undefined' ? createPortal(menuNode, document.body) : menuNode;
                      })()}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        </div>
      </div>

      {qrProduct && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading QR code" />}>
          <ProductQrModal product={qrProduct} onClose={() => setQrProduct(null)} />
        </Suspense>
      )}
      {detailsProduct && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading product details" />}>
          <ProductCodeDetailsModal product={detailsProduct} onClose={() => setDetailsProduct(null)} />
        </Suspense>
      )}

      {/* Out of Stock / Restock Confirmation Modal */}
      {stockTargetProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-start gap-3">
              <div className={`p-2.5 rounded-xl ${stockTargetProduct.isOutOfStock ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400' : 'bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400'}`}>
                {stockTargetProduct.isOutOfStock ? <RotateCcw className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  {stockTargetProduct.isOutOfStock ? 'Restock this product?' : 'Mark as Out of Stock?'}
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 line-clamp-1">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">{stockTargetProduct.name}</span>
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {stockTargetProduct.isOutOfStock
                ? 'This will remove the Out of Stock badge and allow customers to order this product again.'
                : 'This will display the Out of Stock badge in the customer shop and prevent customers from adding it to cart until restocked.'}
            </p>

            {stockTargetProduct.isOutOfStock && (
              <div className="space-y-2 pt-1">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Stock quantity <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { label: 'Unlimited', val: '' },
                    { label: '3', val: '3' },
                    { label: '5', val: '5' },
                    { label: '10', val: '10' },
                  ].map((opt) => {
                    const active = restockQtyInput === opt.val;
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => setRestockQtyInput(opt.val)}
                        className={`h-8 px-2.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                          active
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={3}
                    value={restockQtyInput}
                    onChange={(e) => {
                      const clean = e.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 3);
                      setRestockQtyInput(clean);
                    }}
                    placeholder="Custom"
                    aria-label="Custom restock quantity"
                    className="w-20 h-8 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono font-semibold text-center text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setStockTargetProduct(null);
                  setRestockQtyInput('');
                }}
                className="flex-1 h-10 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = stockTargetProduct;
                  const newStatus = !target.isOutOfStock;
                  const rawQty = restockQtyInput.trim();
                  const parsedQty = rawQty ? Math.min(999, Math.max(1, parseInt(rawQty, 10) || 0)) : null;
                  setStockTargetProduct(null);
                  setRestockQtyInput('');
                  if (newStatus) {
                    updateItem(target.id, { isOutOfStock: true, autoOutOfStock: false });
                    showStockToast(`"${target.name}" is now Out of Stock.`);
                  } else {
                    // restocking goes through the server so every customer waiting for this product is told (a plain catalog save would leave them waiting)
                    void restockProduct(target.id, parsedQty).then((r) => {
                      if (!r.ok) {
                        updateItem(target.id, {
                          isOutOfStock: false,
                          autoOutOfStock: false,
                          ...(parsedQty !== null ? { stockQty: parsedQty } : { stockQty: undefined })
                        });
                      }
                      const qtyText = parsedQty !== null ? ` (${parsedQty} in stock)` : '';
                      showStockToast(
                        r.ok
                          ? `"${target.name}" restocked${qtyText}. ${r.customersTold || 0} waiting customer(s) informed.`
                          : `"${target.name}" restocked${qtyText} and available.`
                      );
                    });
                  }
                }}
                className={`flex-1 h-10 px-3 text-xs font-semibold text-white rounded-xl shadow-xs transition-colors cursor-pointer ${
                  stockTargetProduct.isOutOfStock
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {stockTargetProduct.isOutOfStock ? 'Confirm Restock' : 'Confirm Out of Stock'}
              </button>
            </div>
          </div>
        </div>
      )}

      {isComboUploadOpen && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading combo uploader" />}>
          <ComboUploadModal
            isOpen={isComboUploadOpen}
            onClose={() => setIsComboUploadOpen(false)}
            defaultSubcategory={subcategoryFilter !== 'all' ? subcategoryFilter : undefined}
          />
        </Suspense>
      )}

      {isRemoveAnimOpen && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading animation settings" />}>
          <RemoveAnimationModal
            isOpen={isRemoveAnimOpen}
            onClose={() => setIsRemoveAnimOpen(false)}
            onOpenDebugConsole={() => {
              setIsRemoveAnimOpen(false);
              setIsAnimDebugOpen(true);
            }}
          />
        </Suspense>
      )}

      {isAnimDebugOpen && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading animation console" />}>
          <AnimationDebugConsoleModal
            isOpen={isAnimDebugOpen}
            onClose={() => setIsAnimDebugOpen(false)}
          />
        </Suspense>
      )}

      {isCustomGridOpen && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading custom grid settings" />}>
          <CustomGridModal
            isOpen={isCustomGridOpen}
            onClose={() => setIsCustomGridOpen(false)}
          />
        </Suspense>
      )}

      {/* Bulk Select Floating Action Bar (#7 + #4 Hold-to-Delete + #5 Card Collapse) */}
      {bulkSelectMode && selectedBulkIds.size > 0 && (
        <div
          data-testid="owner-bulk-action-bar"
          className="np-bulk-bar-rise fixed bottom-[76px] md:bottom-20 left-1/2 -translate-x-1/2 z-[45] w-[calc(100%-24px)] max-w-xl rounded-2xl bg-slate-900/95 dark:bg-slate-100/95 text-white dark:text-slate-900 border border-white/15 dark:border-slate-300 shadow-2xl backdrop-blur-md px-3 py-2.5 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-lg bg-emerald-600 text-white text-xs font-mono font-bold tabular-nums">
              <RollingNumber value={selectedBulkIds.size} />
            </span>
            <span className="text-xs font-bold whitespace-nowrap">selected</span>
            <button
              type="button"
              onClick={() => {
                if (selectedBulkIds.size === filteredProducts.length) {
                  setSelectedBulkIds(new Set());
                } else {
                  setSelectedBulkIds(new Set(filteredProducts.map((p) => p.id)));
                }
              }}
              className="text-[11px] font-semibold underline opacity-80 hover:opacity-100 cursor-pointer whitespace-nowrap"
            >
              {selectedBulkIds.size === filteredProducts.length ? 'Clear' : 'Select all'}
            </button>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => {
                const ids = Array.from(selectedBulkIds);
                ids.forEach((id) => updateItem(id, { isOutOfStock: true }));
                setSelectedBulkIds(new Set());
                setBulkSelectMode(false);
                pushCraftToast({
                  title: 'Marked Out of Stock',
                  message: `${ids.length} item${ids.length === 1 ? '' : 's'} updated`,
                  tone: 'warning'
                });
              }}
              className="h-8 px-2.5 rounded-xl bg-amber-500/90 hover:bg-amber-500 text-slate-950 text-[11px] font-bold cursor-pointer transition-colors whitespace-nowrap"
            >
              Out of Stock
            </button>
            <button
              type="button"
              onClick={() => {
                const ids = Array.from(selectedBulkIds);
                ids.forEach((id) => updateItem(id, { isOutOfStock: false }));
                setSelectedBulkIds(new Set());
                setBulkSelectMode(false);
                pushCraftToast({
                  title: 'Restocked',
                  message: `${ids.length} item${ids.length === 1 ? '' : 's'} back in stock`,
                  tone: 'success'
                });
              }}
              className="h-8 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer transition-colors whitespace-nowrap"
            >
              Restock
            </button>
            <HoldConfirmButton
              label="Hold Delete"
              holdingLabel="Holding…"
              confirmingLabel="Removing…"
              icon={<Trash2 size={12} />}
              data-testid="owner-bulk-hold-delete"
              onConfirm={async () => {
                const ids = Array.from(selectedBulkIds);
                setCollapsingIds((prev) => {
                  const next = new Set(prev);
                  ids.forEach((id) => next.add(id));
                  return next;
                });
                await new Promise((r) => window.setTimeout(r, 200));
                ids.forEach((id) => deleteItem(id));
                setSelectedBulkIds(new Set());
                setBulkSelectMode(false);
                pushCraftToast({
                  title: 'Bulk delete complete',
                  message: `${ids.length} product${ids.length === 1 ? '' : 's'} removed`,
                  tone: 'success'
                });
              }}
              className="h-8 px-2.5 text-[11px]"
            />
          </div>
        </div>
      )}

      <OwnerBottomNav
        activeSection={activeNavSection}
        pendingOrdersCount={pendingOrdersCount}
        onJumpOverview={scrollToOverview}
        onJumpCatalog={scrollToCatalog}
        onOpenOrders={() => setIsOrderManagerOpen(true)}
        onOpenSingleUpload={() => openUploadWithCategory('single')}
        onOpenGroupUpload={() => openUploadWithCategory('group')}
        onOpenComboUpload={() => openUploadWithCategory('combo')}
        onOpenInsights={() => setInsightsOpen(true)}
      />
    </div>
  );
};
