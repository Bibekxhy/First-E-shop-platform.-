import { SHOP } from '../shopConfig';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { cleanEmail } from '../utils/email';
import { ShopName } from './ShopName';
import { useStore } from '../context/StoreContext';
import { categorySaleLive } from '../utils/pricing';
import {
  X,
  MapPin,
  Phone,
  Moon,
  Sun,
  Package,
  LogOut,
  Percent,
  Tag,
  Trash2,
  Truck,
  Plus,
  Star,
  Heart,
  Smartphone,
  Palette,
  ChevronRight,
  ChevronDown,
  ArrowLeft,
  UserX,
  TicketPercent,
  Globe,
  Play,
  PlayCircle,
  AlertTriangle,
  RotateCcw,
  Lock,
  Sparkles,
  Code2,
  Eye,
  EyeOff,
  LayoutGrid,
  Settings
} from 'lucide-react';
import {
  CustomerSettingsPanel,
  CustomerComingSoonDialog,
  type UpcomingFeatureTarget
} from './CustomerSettingsPanel';
import { getActiveCustomGridLabel, getCustomGridPackById } from '../data/customGridPacks';
import { OWNER_GUIDE_VIDEO } from '../data/guideVideo';
import { useFavourites } from '../hooks/useFavourites';
import { FavouriteProductOverlay } from './FavouriteProductOverlay';
import { ReportProblemForm } from './ReportProblem';
import { PWAInstallButton } from './PWAInstallButton';
import { isCombo } from '../utils/combo';
import { resolvePageDecor } from '../data/pageDecorThemes';
import {
  HeaderDecorTrim,
  HeaderFestiveParticles,
  PageDecorAtmosphere,
} from './PageDecorAtmosphere';

const LEFT_EDGE_SWIPE_ZONE_PX = 30;

const isMobileSwipeDevice = (pointerType: string): boolean => {
  if (pointerType === 'touch') return true;
  if (typeof window !== 'undefined') {
    if (window.innerWidth <= 1024) return true;
    if (window.matchMedia?.('(max-width: 1024px), (pointer: coarse)').matches) return true;
  }
  return false;
};

export const SlideMenuDrawer: React.FC = () => {
  const {
    isSlideMenuOpen,
    setIsSlideMenuOpen,
    settings,
    updateSetting,
    updateSettings,
    isDarkMode,
    toggleTheme,
    groups,
    getPriceInfo,
    currentCustomer,
    setIsCustomerAuthOpen,
    isOwnerLoggedIn,
    categories,
    setIsStoreCustomizerOpen,
    setIsManageTitlesOpen,
    setIsCategorySaleOpen,
    setIsPromoCodesOpen,
    setZoomedImage,
    activePortal,
    exitCurrentPortal
  } = useStore();

  const [activeTab, setActiveTab] = useState<'menu' | 'favourites' | 'location' | 'contact' | 'report' | 'policy' | 'settings'>('menu');
  const [comingSoonTarget, setComingSoonTarget] = useState<UpcomingFeatureTarget | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const { favs, count: favCount, removeFavourite } = useFavourites();
  const [favOpenId, setFavOpenId] = useState<string | null>(null);

  const drawerRef = useRef<HTMLElement | null>(null);
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [isDraggingX, setIsDraggingX] = useState(false);
  const [isOpeningFromEdge, setIsOpeningFromEdge] = useState(false);

  const findItem = (id: string) => {
    for (const g of groups) {
      const hit = (g.items || []).find((it) => it.id === id);
      if (hit) return hit;
    }
    return undefined;
  };

  const closeDrawer = useCallback(() => {
    setIsSlideMenuOpen(false);
    setActiveTab('menu');
    setComingSoonTarget(null);
    setAdvancedOpen(false);
  }, [setIsSlideMenuOpen]);

  // Close drawer on Escape key (yields to Coming Soon dialog when open)
  useEffect(() => {
    if (!isSlideMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (comingSoonTarget !== null) return;
        closeDrawer();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isSlideMenuOpen, comingSoonTarget, closeDrawer]);

  // Carry over legacy store-wide discount into Category Sale once if active
  useEffect(() => {
    if (!isOwnerLoggedIn || !settings.isDiscountActive) return;
    const pct = Math.min(90, Math.max(0, Math.round(Number(settings.discountPercent) || 0)));
    if (pct > 0 && !categorySaleLive(settings.categorySale)) {
      updateSettings({
        categorySale: {
          active: true,
          allCategories: true,
          categoryIds: settings.categorySale?.categoryIds || [],
          discountPercent: pct,
          endsAt: null
        },
        isDiscountActive: false
      });
    }
  }, [isOwnerLoggedIn, settings.isDiscountActive, settings.discountPercent]);

  const currentDriverPhones: string[] = Array.isArray(settings.deliveryDriverPhones) && settings.deliveryDriverPhones.length > 0
    ? settings.deliveryDriverPhones
    : [settings.defaultDeliveryPhone || SHOP.defaultDeliveryPhone];

  const [newDriverPhoneInput, setNewDriverPhoneInput] = useState('');
  const [driverPhoneError, setDriverPhoneError] = useState('');

  const handleAddDriverPhone = (e: React.FormEvent) => {
    e.preventDefault();
    setDriverPhoneError('');
    const clean = newDriverPhoneInput.trim().replace(/\D/g, '');

    if (clean.length !== 10) {
      setDriverPhoneError('Phone number must be exactly 10 digits.');
      return;
    }

    if (!clean.startsWith('98') && !clean.startsWith('97')) {
      setDriverPhoneError('Phone number must start with 97 or 98.');
      return;
    }

    if (currentDriverPhones.includes(clean)) {
      setDriverPhoneError('Number already exists in the list.');
      return;
    }

    const updated = [...currentDriverPhones, clean];
    updateSettings({
      deliveryDriverPhones: updated,
      defaultDeliveryPhone: settings.defaultDeliveryPhone || updated[0]
    });
    setNewDriverPhoneInput('');
  };

  const handleRemoveDriverPhone = (phoneToRemove: string) => {
    const updated = currentDriverPhones.filter((p) => p !== phoneToRemove);
    const finalPhones = updated.length > 0 ? updated : [SHOP.defaultDeliveryPhone];
    const nextDefault = settings.defaultDeliveryPhone === phoneToRemove
      ? finalPhones[0]
      : settings.defaultDeliveryPhone || finalPhones[0];
    updateSettings({
      deliveryDriverPhones: finalPhones,
      defaultDeliveryPhone: nextDefault
    });
  };

  const handleSetDefaultDriverPhone = (phoneToSet: string) => {
    const filtered = currentDriverPhones.filter((p) => p !== phoneToSet);
    const reordered = [phoneToSet, ...filtered];
    updateSettings({
      deliveryDriverPhones: reordered,
      defaultDeliveryPhone: phoneToSet
    });
  };

  const liveGestureStateRef = useRef({
    isSlideMenuOpen,
    favOpenId,
    comingSoonOpen: comingSoonTarget !== null,
    setIsSlideMenuOpen,
    closeDrawer
  });
  liveGestureStateRef.current = {
    isSlideMenuOpen,
    favOpenId,
    comingSoonOpen: comingSoonTarget !== null,
    setIsSlideMenuOpen,
    closeDrawer
  };

  // Mobile horizontal swipe gesture:
  // - Swiping RIGHT from the left edge of the screen (<= 30px) opens the menu at its default size.
  // - Swiping LEFT when the menu is open closes it.
  useEffect(() => {
    let mode: 'pointer' | 'touch' | null = null;
    let activePointerId = -1;
    let intent: 'open' | 'close' | null = null;
    let startX = 0;
    let startY = 0;
    let lastDx = 0;
    let locked: 'x' | 'y' | null = null;
    let samples: Array<{ x: number; t: number }> = [];
    let suppressClick = false;

    const getEstimatedDrawerWidth = () =>
      drawerRef.current?.offsetWidth ||
      Math.min(272, Math.max(236, Math.round((typeof window !== 'undefined' ? window.innerWidth : 360) * 0.72)));

    const resetGestureState = () => {
      mode = null;
      activePointerId = -1;
      intent = null;
      locked = null;
      lastDx = 0;
      setIsDraggingX(false);
      setIsOpeningFromEdge(false);
      setDragOffsetX(0);
    };

    const beginGesture = (clientX: number, clientY: number, target: EventTarget | null, pointerType: string): boolean => {
      if (!isMobileSwipeDevice(pointerType)) return false;
      const { isSlideMenuOpen: menuOpen, favOpenId: favOpen, comingSoonOpen } = liveGestureStateRef.current;
      if (favOpen || comingSoonOpen) return false;

      const elTarget = target instanceof HTMLElement ? target : null;
      if (elTarget?.closest('input, select, textarea, option, [contenteditable="true"]')) {
        return false;
      }

      if (!menuOpen) {
        if (clientX > LEFT_EDGE_SWIPE_ZONE_PX) return false;
        // Do not open the drawer over an already-open modal/dialog tool
        if (document.querySelector('[role="dialog"], [data-sheet-drag-zone="true"]')) {
          return false;
        }
        intent = 'open';
      } else {
        intent = 'close';
      }

      startX = clientX;
      startY = clientY;
      lastDx = 0;
      locked = null;
      samples = [{ x: clientX, t: performance.now() }];
      return true;
    };

    const updateGesture = (clientX: number, clientY: number) => {
      if (!intent) return;
      const mx = clientX - startX;
      const my = clientY - startY;

      if (!locked) {
        if (Math.abs(mx) < 10 && Math.abs(my) < 10) return;
        if (intent === 'open') {
          if (mx > 0 && mx > Math.abs(my) * 1.2) {
            locked = 'x';
            setIsDraggingX(true);
            setIsOpeningFromEdge(true);
          } else {
            locked = 'y';
            mode = null;
            activePointerId = -1;
            intent = null;
            return;
          }
        } else {
          // intent === 'close': only lock when swiping LEFT so vertical drawer scrolling stays native
          if (mx < 0 && Math.abs(mx) > Math.abs(my) * 1.2) {
            locked = 'x';
            setIsDraggingX(true);
          } else {
            locked = 'y';
            mode = null;
            activePointerId = -1;
            intent = null;
            return;
          }
        }
      }

      if (locked !== 'x') return;

      const now = performance.now();
      samples.push({ x: clientX, t: now });
      while (samples.length > 2 && now - samples[0].t > 120) samples.shift();

      const width = getEstimatedDrawerWidth();
      if (intent === 'open') {
        lastDx = Math.max(0, mx);
        setDragOffsetX(Math.min(0, lastDx - width));
      } else {
        lastDx = Math.min(0, mx);
        setDragOffsetX(Math.max(-width, lastDx));
      }
    };

    const completeGesture = (cancelled: boolean) => {
      const wasLockedX = locked === 'x';
      const activeIntent = intent;
      const dx = lastDx;

      if (!wasLockedX || !activeIntent) {
        resetGestureState();
        return;
      }

      if (Math.abs(dx) > 10) {
        suppressClick = true;
        window.setTimeout(() => {
          suppressClick = false;
        }, 80);
      }

      const first = samples[0];
      const last = samples[samples.length - 1];
      const dt = Math.max(1, (last?.t ?? 0) - (first?.t ?? 0));
      const velocityX = ((last?.x ?? 0) - (first?.x ?? 0)) / dt; // px/ms

      resetGestureState();

      if (activeIntent === 'open') {
        const commitOpen = !cancelled && (dx >= 38 || (velocityX >= 0.3 && dx >= 18));
        if (commitOpen) {
          try { navigator.vibrate?.(8); } catch { /* ignore */ }
          liveGestureStateRef.current.setIsSlideMenuOpen(true);
        }
      } else {
        const commitClose = !cancelled && (dx <= -42 || (velocityX <= -0.3 && dx <= -18));
        if (commitClose) {
          try { navigator.vibrate?.(8); } catch { /* ignore */ }
          liveGestureStateRef.current.closeDrawer();
        }
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (mode !== null) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (beginGesture(e.clientX, e.clientY, e.target, e.pointerType)) {
        mode = 'pointer';
        activePointerId = e.pointerId;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (mode !== 'pointer' || e.pointerId !== activePointerId) return;
      updateGesture(e.clientX, e.clientY);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (mode !== 'pointer' || e.pointerId !== activePointerId) return;
      completeGesture(false);
    };

    const onPointerCancel = (e: PointerEvent) => {
      if (mode !== 'pointer' || e.pointerId !== activePointerId) return;
      completeGesture(true);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (mode !== null || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (beginGesture(t.clientX, t.clientY, e.target, 'touch')) {
        mode = 'touch';
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (mode === 'touch' && e.touches.length === 1) {
        const t = e.touches[0];
        updateGesture(t.clientX, t.clientY);
      }
      if (locked === 'x' && e.cancelable) {
        e.preventDefault();
      }
    };

    const onTouchEnd = () => {
      if (mode !== 'touch') return;
      completeGesture(false);
    };

    const onTouchCancel = () => {
      if (mode !== 'touch') return;
      completeGesture(true);
    };

    const onClickCapture = (e: MouseEvent) => {
      if (suppressClick) {
        e.stopPropagation();
        e.preventDefault();
      }
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
    window.addEventListener('touchend', onTouchEnd, true);
    window.addEventListener('touchcancel', onTouchCancel, true);
    window.addEventListener('click', onClickCapture, true);

    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('touchstart', onTouchStart, true);
      window.removeEventListener('touchmove', onTouchMove, true);
      window.removeEventListener('touchend', onTouchEnd, true);
      window.removeEventListener('touchcancel', onTouchCancel, true);
      window.removeEventListener('click', onClickCapture, true);
    };
  }, []);

  if (!isSlideMenuOpen && !isOpeningFromEdge) return null;

  const saleActive = categorySaleLive(settings.categorySale);
  const chatbotHidden = Boolean(settings.hideChatbot);
  const customerDecor = activePortal === 'customer' ? resolvePageDecor(settings) : null;
  const decorActive = Boolean(customerDecor?.active);
  const decorDark = Boolean(customerDecor?.forceDark || isDarkMode);

  const drawerStyle: React.CSSProperties = {
    transform: dragOffsetX !== 0 ? `translate3d(${dragOffsetX}px, 0, 0)` : undefined,
    transition: isDraggingX ? 'none' : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
    ...(decorActive && customerDecor
      ? {
          backgroundImage: decorDark ? customerDecor.theme.pageBgDark : customerDecor.theme.pageBgLight,
          borderColor: decorDark ? customerDecor.theme.surfaceBorderDark : customerDecor.theme.surfaceBorderLight,
        }
      : {}),
  };

  const isOwnerDrawer = activePortal === 'owner' && isOwnerLoggedIn;
  const activeCategoriesCount = Array.isArray(categories)
    ? categories.length
    : 0;
  const guideDurationLabel = `${Math.floor(OWNER_GUIDE_VIDEO.durationSeconds / 60)}:${String(
    OWNER_GUIDE_VIDEO.durationSeconds % 60
  ).padStart(2, '0')}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Navigation menu"
      className="fixed inset-0 z-50 flex"
    >
      {/* Backdrop */}
      <div
        onClick={closeDrawer}
        className="fixed inset-0 bg-slate-950/60 transition-opacity cursor-pointer"
        aria-label="Close menu backdrop"
      />

      {/* Responsive Clean Navigation Drawer */}
      <aside
        ref={drawerRef}
        style={drawerStyle}
        aria-label="Navigation Drawer"
        className={`relative h-full border-r shadow-2xl flex flex-col z-50 overflow-hidden animate-in slide-in-from-left duration-200 ${
          isOwnerDrawer
            ? 'w-[82vw] min-w-[272px] max-w-[304px]'
            : 'w-[72vw] min-w-[236px] max-w-[272px]'
        } ${
          customerDecor?.forceDark
            ? 'dark bg-[#0b0e18] text-slate-100 border-white/10'
            : 'bg-[#FAF9F7] dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 border-slate-200/80 dark:border-white/[0.08]'
        }`}
      >
        {decorActive && customerDecor && (
          <PageDecorAtmosphere
            theme={customerDecor.theme}
            active={true}
            effectLevel={customerDecor.effectLevel}
            variant="contained"
          />
        )}

        {/* Clean Minimal Drawer Header */}
        <div
          className={`relative z-20 overflow-hidden backdrop-blur border-b shrink-0 ${
            customerDecor?.hasHeaderBg ? '' : 'bg-white/95 dark:bg-[#11151E]/95 border-slate-200/80 dark:border-white/[0.08]'
          }`}
          style={
            customerDecor?.hasHeaderBg
              ? {
                  background: customerDecor.theme.headerBg,
                  color: customerDecor.theme.headerText,
                  borderColor: customerDecor.theme.headerBorder,
                }
              : undefined
          }
        >
          {customerDecor && (
            <HeaderFestiveParticles
              theme={customerDecor.theme}
              active={decorActive}
              isDiscountLive={customerDecor.isDiscountLive}
              effectLevel={customerDecor.effectLevel}
              compact
            />
          )}
          <div className="relative z-10 px-4 py-3 flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <ShopName
                name={settings.shopName}
                onDark={Boolean(customerDecor?.hasHeaderBg && !customerDecor.headerIsLight)}
                sizeClass="text-sm font-bold truncate"
              />
              {isOwnerDrawer ? (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  Owner Workspace
                </p>
              ) : (
                customerDecor?.hasHeaderBg && customerDecor.barTitle && (
                  <p
                    className="text-[10px] font-bold tracking-wider uppercase inline-flex items-center gap-1 mt-0.5 truncate"
                    style={{ color: customerDecor.theme.headerMuted }}
                  >
                    <Sparkles size={10} className="shrink-0" aria-hidden="true" />
                    <span>{customerDecor.barTitle}</span>
                  </p>
                )
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {isOwnerDrawer && (
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="w-8 h-8 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition-colors flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                  aria-label={isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'}
                  title={isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'}
                >
                  {isDarkMode ? (
                    <Sun size={16} className="text-amber-400" strokeWidth={2} />
                  ) : (
                    <Moon size={16} className="text-slate-600" strokeWidth={2} />
                  )}
                </button>
              )}
              {activePortal === 'customer' && (
                <button
                  type="button"
                  onClick={() => setActiveTab((prev) => (prev === 'settings' ? 'menu' : 'settings'))}
                  data-testid="customer-drawer-settings-btn"
                  aria-label="Settings"
                  aria-pressed={activeTab === 'settings'}
                  title="Settings"
                  className={`w-8 h-8 rounded-lg transition-colors flex items-center justify-center cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                    customerDecor?.hasHeaderBg
                      ? customerDecor.headerIsLight
                        ? activeTab === 'settings'
                          ? 'bg-white text-slate-900 border border-black/15'
                          : 'bg-white/60 hover:bg-white/85 border border-black/10'
                        : activeTab === 'settings'
                          ? 'bg-white/25 border border-white/30'
                          : 'bg-black/20 hover:bg-white/15 border border-white/15'
                      : activeTab === 'settings'
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400'
                        : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10'
                  }`}
                  style={customerDecor?.hasHeaderBg ? { color: customerDecor.theme.headerText } : undefined}
                >
                  <Settings size={16} strokeWidth={2} />
                </button>
              )}
              <button
                type="button"
                onClick={closeDrawer}
                className={`w-8 h-8 -mr-1 rounded-lg transition-colors flex items-center justify-center cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                  customerDecor?.hasHeaderBg
                    ? customerDecor.headerIsLight
                      ? 'bg-white/60 hover:bg-white/85 border border-black/10'
                      : 'bg-black/20 hover:bg-white/15 border border-white/15'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10'
                }`}
                style={customerDecor?.hasHeaderBg ? { color: customerDecor.theme.headerText } : undefined}
                aria-label="Close Menu"
              >
                <X size={17} strokeWidth={2.2} />
              </button>
            </div>
          </div>
          {customerDecor?.hasHeaderBg && (
            <HeaderDecorTrim theme={customerDecor.theme} active={true} className="relative z-10" />
          )}
        </div>

        <div className="relative z-10 flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col p-3.5 gap-4">
          {/* ==================== MAIN MENU ==================== */}
          {activeTab === 'menu' && (
            <>
              {/* ===== 1. CUSTOMER SHOP HUB ===== */}
              {activePortal === 'customer' && (
                <section className="space-y-2">
                  <h4 className="px-0.5 text-[11px] font-semibold tracking-wide text-slate-500 dark:text-slate-400">Saved &amp; Help</h4>

                  <button
                    type="button"
                    onClick={() => setActiveTab('favourites')}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] hover:border-rose-300 dark:hover:border-rose-500/40 active:scale-[0.98] flex items-center justify-between gap-2 text-left transition-all cursor-pointer shadow-2xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-7 h-7 rounded-lg bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                        <Heart size={15} strokeWidth={2} />
                      </span>
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        Favourites
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="font-mono text-xs font-bold tabular-nums text-slate-600 dark:text-slate-300">
                        {favCount}
                      </span>
                      <ChevronRight size={15} className="text-slate-400" />
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      closeDrawer();
                      window.dispatchEvent(new CustomEvent('np-open-guide-video'));
                    }}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] hover:border-teal-300 dark:hover:border-teal-500/40 transition-colors cursor-pointer flex items-center justify-between gap-2 text-left shadow-2xs"
                    data-testid="menu-guide-video-btn"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-7 h-7 rounded-lg bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
                        <PlayCircle size={15} strokeWidth={2} />
                      </span>
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        Guide Video
                      </p>
                    </div>
                    <ChevronRight size={15} className="text-slate-400 shrink-0" />
                  </button>

                  {(settings?.deliveryInfo || settings?.returnPolicy || settings?.privacyNotice) && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('policy')}
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] hover:border-emerald-300 transition-colors cursor-pointer flex items-center justify-between gap-2 text-left shadow-2xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          <Truck size={15} strokeWidth={2} />
                        </span>
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">{settings?.privacyNotice ? 'Shop policies' : 'Delivery & Returns'}</p>
                      </div>
                      <ChevronRight size={15} className="text-slate-400 shrink-0" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setActiveTab('report')}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] hover:border-amber-300 transition-colors cursor-pointer flex items-center justify-between gap-2 text-left shadow-2xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
                        <AlertTriangle size={15} strokeWidth={2} />
                      </span>
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">Report a problem</p>
                    </div>
                    <ChevronRight size={15} className="text-slate-400 shrink-0" />
                  </button>
                </section>
              )}

              {/* ===== 2. MANAGER HUB (DELIVERY DISPATCH) ===== */}
              {activePortal === 'service' && (
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between px-0.5">
                    <h4 className="text-[11px] font-semibold tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                      <Truck size={13} className="text-teal-700 dark:text-teal-400" />
                      <span>Delivery Dispatch</span>
                    </h4>
                    <span className="text-[11px] font-medium tabular-nums text-slate-500 dark:text-slate-400">
                      {currentDriverPhones.length} {currentDriverPhones.length === 1 ? 'driver' : 'drivers'}
                    </span>
                  </div>

                  <p className="text-[10.5px] text-slate-500 dark:text-slate-400 px-0.5 leading-snug">
                    Tap a number to set the active dispatch line.
                  </p>

                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                    {currentDriverPhones.map((phoneNum) => {
                      const isSelected = phoneNum === (settings.defaultDeliveryPhone || currentDriverPhones[0]);
                      return (
                        <div
                          key={phoneNum}
                          onClick={() => handleSetDefaultDriverPhone(phoneNum)}
                          className={`min-h-[42px] flex items-center justify-between px-2.5 py-1.5 rounded-xl border transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-teal-50/90 dark:bg-teal-500/15 border-teal-500/70 dark:border-teal-400/50 shadow-2xs'
                              : 'bg-white dark:bg-[#161B24] border-slate-200/80 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/20'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSetDefaultDriverPhone(phoneNum);
                              }}
                              className={`w-6 h-6 rounded-md flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                                isSelected
                                  ? 'bg-teal-600 text-white'
                                  : 'bg-slate-100 dark:bg-white/[0.06] text-slate-400 hover:text-amber-500'
                              }`}
                              title="Use this number"
                            >
                              <Star size={12} className={isSelected ? 'fill-white' : ''} />
                            </button>
                            <span className="font-mono font-bold text-xs tabular-nums text-slate-900 dark:text-white truncate">
                              {phoneNum}
                            </span>
                          </div>
                          {currentDriverPhones.length > 1 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRemoveDriverPhone(phoneNum);
                              }}
                              className="w-7 h-7 flex items-center justify-center text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/15 rounded-md transition-colors cursor-pointer shrink-0"
                              title="Remove number"
                              aria-label="Remove number"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <form onSubmit={handleAddDriverPhone} className="pt-2.5 border-t border-slate-200/80 dark:border-white/[0.08] space-y-1.5">
                    <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      Add driver number
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        value={newDriverPhoneInput}
                        onChange={(e) => {
                          const digitsOnly = e.target.value.replace(/\D/g, '').slice(0, 10);
                          setNewDriverPhoneInput(digitsOnly);
                          if (driverPhoneError) setDriverPhoneError('');
                        }}
                        placeholder="98XXXXXXXX"
                        className="flex-1 min-w-0 min-h-[38px] px-2.5 py-1.5 bg-white dark:bg-[#161B24] border border-slate-200 dark:border-white/[0.12] rounded-lg text-xs font-mono font-semibold text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500"
                      />
                      <button
                        type="submit"
                        className="min-h-[38px] px-2.5 py-1.5 bg-teal-600 hover:bg-teal-700 active:scale-95 text-white text-xs font-bold rounded-lg cursor-pointer transition-all flex items-center gap-1 shrink-0 whitespace-nowrap"
                      >
                        <Plus size={14} strokeWidth={2.5} />
                        <span>Add</span>
                      </button>
                    </div>
                    {driverPhoneError && (
                      <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">{driverPhoneError}</p>
                    )}
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">10 digits starting with 97 or 98.</p>
                  </form>
                </section>
              )}

              {/* ===== 3. OWNER HUB (CLEAN GROUPED COMMAND DRAWER) ===== */}
              {isOwnerDrawer && (
                <div className="space-y-4">
                  {/* Group A: Balanced 2x2 Daily Store Controls */}
                  <section className="space-y-2">
                    <h4 className="px-0.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Store Controls
                    </h4>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setIsCategorySaleOpen(true);
                          setIsSlideMenuOpen(false);
                        }}
                        className={`min-h-[80px] p-3 rounded-xl border active:scale-[0.98] flex flex-col justify-between text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                          saleActive
                            ? 'bg-rose-50/75 dark:bg-rose-500/10 border-rose-300/90 dark:border-rose-500/35'
                            : 'bg-white dark:bg-[#161B24] border-slate-200/80 dark:border-white/[0.08] hover:border-emerald-300 dark:hover:border-emerald-500/40'
                        }`}
                      >
                        <div className="flex items-center justify-between w-full gap-1">
                          <span
                            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                              saleActive
                                ? 'bg-rose-100 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400'
                                : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            <Percent size={15} strokeWidth={2} />
                          </span>
                          <span
                            className={`text-[11px] font-semibold tabular-nums whitespace-nowrap ${
                              saleActive
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {saleActive ? 'Live' : 'Off'}
                          </span>
                        </div>
                        <div className="mt-2 min-w-0">
                          <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            Category Sale
                          </span>
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            Deals &amp; stock
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setIsPromoCodesOpen(true);
                          setIsSlideMenuOpen(false);
                        }}
                        data-testid="menu-promo-codes"
                        className="min-h-[80px] p-3 rounded-xl bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] hover:border-emerald-300 dark:hover:border-emerald-500/40 active:scale-[0.98] flex flex-col justify-between text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <span className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          <TicketPercent size={15} strokeWidth={2} />
                        </span>
                        <div className="mt-2 min-w-0">
                          <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            Promo Codes
                          </span>
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            Coupons &amp; perks
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setIsManageTitlesOpen(true);
                          setIsSlideMenuOpen(false);
                        }}
                        className="min-h-[80px] p-3 rounded-xl bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] hover:border-emerald-300 dark:hover:border-emerald-500/40 active:scale-[0.98] flex flex-col justify-between text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <div className="flex items-center justify-between w-full gap-1">
                          <span className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                            <Tag size={15} strokeWidth={2} />
                          </span>
                          {activeCategoriesCount > 0 && (
                            <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                              {activeCategoriesCount}
                            </span>
                          )}
                        </div>
                        <div className="mt-2 min-w-0">
                          <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            Categories
                          </span>
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            Titles &amp; order
                          </span>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setIsStoreCustomizerOpen(true);
                          setIsSlideMenuOpen(false);
                        }}
                        className="min-h-[80px] p-3 rounded-xl bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] hover:border-emerald-300 dark:hover:border-emerald-500/40 active:scale-[0.98] flex flex-col justify-between text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <span className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          <Palette size={15} strokeWidth={2} />
                        </span>
                        <div className="mt-2 min-w-0">
                          <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            Colour &amp; Backup
                          </span>
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            Brand &amp; restore
                          </span>
                        </div>
                      </button>
                    </div>

                    <button
                      type="button"
                      data-testid="menu-custom-grid"
                      onClick={() => {
                        window.dispatchEvent(new Event('np-open-custom-grid'));
                        setIsSlideMenuOpen(false);
                      }}
                      className="w-full min-h-[50px] px-3 py-2.5 rounded-xl bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] hover:border-emerald-300 dark:hover:border-emerald-500/40 active:scale-[0.99] flex items-center justify-between gap-2.5 text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          <LayoutGrid size={14} strokeWidth={2} />
                        </span>
                        <div className="min-w-0">
                          <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            Custom Grid
                          </span>
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            Active: {getActiveCustomGridLabel(settings?.customGridPackId)}
                          </span>
                        </div>
                      </div>
                      <ChevronRight size={15} className="text-slate-400 shrink-0" />
                    </button>
                  </section>

                  {/* Group B: Growth & Access (Clean Hairline List) */}
                  <section className="space-y-2">
                    <h4 className="px-0.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Growth &amp; Access
                    </h4>
                    <div className="rounded-xl bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] divide-y divide-slate-200/70 dark:divide-white/[0.06] overflow-hidden">
                      <button
                        type="button"
                        onClick={() => {
                          window.dispatchEvent(new Event('np-open-owner-seo'));
                          setIsSlideMenuOpen(false);
                        }}
                        data-testid="menu-google-seo"
                        className="w-full min-h-[46px] px-3 py-2.5 hover:bg-slate-50 dark:hover:bg-white/[0.03] flex items-center justify-between gap-2.5 text-left transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                            <Globe size={14} strokeWidth={2} />
                          </span>
                          <div className="min-w-0">
                            <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              Google SEO &amp; Launch
                            </span>
                            <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              Sitemap, Shopping feed &amp; audit
                            </span>
                          </div>
                        </div>
                        <ChevronRight size={15} className="text-slate-400 shrink-0" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          window.dispatchEvent(new Event('np-open-owner-blacklist'));
                          setIsSlideMenuOpen(false);
                        }}
                        className="w-full min-h-[46px] px-3 py-2.5 hover:bg-slate-50 dark:hover:bg-white/[0.03] flex items-center justify-between gap-2.5 text-left transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-lg bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                            <UserX size={14} strokeWidth={2} />
                          </span>
                          <div className="min-w-0">
                            <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              Blacklist &amp; Users
                            </span>
                            <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              Search accounts &amp; block users
                            </span>
                          </div>
                        </div>
                        <ChevronRight size={15} className="text-slate-400 shrink-0" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          window.dispatchEvent(new Event('np-open-android-integration'));
                          setIsSlideMenuOpen(false);
                        }}
                        className="w-full min-h-[46px] px-3 py-2.5 hover:bg-slate-50 dark:hover:bg-white/[0.03] flex items-center justify-between gap-2.5 text-left transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                            <Smartphone size={14} strokeWidth={2} />
                          </span>
                          <div className="min-w-0">
                            <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                              Android Integration
                            </span>
                            <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              Mobile app &amp; API setup
                            </span>
                          </div>
                        </div>
                        <ChevronRight size={15} className="text-slate-400 shrink-0" />
                      </button>
                    </div>
                  </section>

                  {/* Group C: Compact Owner Guide Video Row */}
                  <section className="space-y-2">
                    <h4 className="px-0.5 text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Help &amp; Walkthrough
                    </h4>
                    <button
                      type="button"
                      onClick={() => {
                        setIsSlideMenuOpen(false);
                        window.dispatchEvent(new CustomEvent('np-open-guide-video', { detail: { variant: 'owner' } }));
                      }}
                      data-testid="owner-slider-guide-video-btn"
                      className="w-full min-h-[54px] p-2.5 rounded-xl bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] hover:border-emerald-400/80 dark:hover:border-emerald-500/45 flex items-center justify-between gap-2.5 text-left transition-all cursor-pointer group"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="relative w-12 h-9 rounded-lg overflow-hidden bg-slate-900 shrink-0 border border-slate-200/60 dark:border-white/10">
                          <img
                            src={OWNER_GUIDE_VIDEO.posterUrl}
                            alt={OWNER_GUIDE_VIDEO.title}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                          />
                          <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                            <span className="w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center">
                              <Play size={10} className="fill-current ml-0.5" aria-hidden="true" />
                            </span>
                          </div>
                        </div>
                        <div className="min-w-0">
                          <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            Owner Guide Video
                          </span>
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                            {OWNER_GUIDE_VIDEO.narrationLanguage} · {guideDurationLabel}
                          </span>
                        </div>
                      </div>
                      <ChevronRight
                        size={15}
                        className="text-slate-400 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 shrink-0 transition-colors"
                        aria-hidden="true"
                      />
                    </button>
                  </section>

                  {/* Group D: Collapsible Display & Advanced Accordion */}
                  <section className="rounded-xl bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setAdvancedOpen((v) => !v)}
                      aria-expanded={advancedOpen}
                      className="w-full min-h-[44px] px-3 py-2.5 hover:bg-slate-50 dark:hover:bg-white/[0.03] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <span className="block text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                          Display &amp; Advanced
                        </span>
                        {chatbotHidden && !advancedOpen && (
                          <span className="block text-[11px] font-medium text-amber-600 dark:text-amber-400 truncate">
                            Chatbot hidden
                          </span>
                        )}
                      </div>
                      <ChevronDown
                        size={15}
                        className={`text-slate-400 shrink-0 transition-transform duration-150 ${
                          advancedOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {advancedOpen && (
                      <div className="border-t border-slate-200/70 dark:border-white/[0.06] divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={chatbotHidden}
                          data-testid="hide-chatbot-toggle"
                          onClick={() => updateSetting('hideChatbot', !chatbotHidden)}
                          className="w-full min-h-[42px] px-3 py-2 hover:bg-slate-50 dark:hover:bg-white/[0.03] text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer transition-colors"
                        >
                          <span className="inline-flex items-center gap-2.5 min-w-0">
                            {chatbotHidden ? (
                              <EyeOff size={14} className="text-amber-600 dark:text-amber-400 shrink-0" />
                            ) : (
                              <Eye size={14} className="text-slate-500 dark:text-slate-400 shrink-0" />
                            )}
                            <span className="text-slate-800 dark:text-slate-100 truncate">Hide Chatbot</span>
                          </span>
                          <span
                            className={`text-[11px] font-mono font-bold tabular-nums shrink-0 ${
                              chatbotHidden
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          >
                            {chatbotHidden ? 'ON' : 'OFF'}
                          </span>
                        </button>

                        <button
                          type="button"
                          data-testid="remove-animation-open-btn"
                          onClick={() => {
                            window.dispatchEvent(new Event('np-open-remove-animation'));
                            setIsSlideMenuOpen(false);
                          }}
                          className="w-full min-h-[42px] px-3 py-2 hover:bg-slate-50 dark:hover:bg-white/[0.03] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-2.5 min-w-0">
                            <Sparkles size={14} className="text-emerald-700 dark:text-emerald-400 shrink-0" />
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                              Animations
                            </span>
                          </span>
                          <ChevronRight size={14} className="text-slate-400 shrink-0" />
                        </button>

                        <button
                          type="button"
                          data-testid="animation-debugger-open-btn"
                          onClick={() => {
                            window.dispatchEvent(new Event('np-open-anim-debug'));
                            setIsSlideMenuOpen(false);
                          }}
                          className="w-full min-h-[42px] px-3 py-2 hover:bg-slate-50 dark:hover:bg-white/[0.03] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-2.5 min-w-0">
                            <Code2 size={14} className="text-slate-500 dark:text-slate-400 shrink-0" />
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                              CSS Debug
                            </span>
                          </span>
                          <ChevronRight size={14} className="text-slate-400 shrink-0" />
                        </button>
                      </div>
                    )}
                  </section>
                </div>
              )}

              {/* ===== 4. STORE INFO & APPEARANCE (CUSTOMER & MANAGER HUBS) ===== */}
              {!isOwnerDrawer && (
                <section className="space-y-2.5 pt-3 border-t border-slate-200/80 dark:border-white/[0.08]">
                  <h4 className="px-0.5 text-[11px] font-semibold tracking-wide text-slate-500 dark:text-slate-400">
                    Storefront &amp; Theme
                  </h4>

                  {/* Location and Contact are for shoppers only: the owner and the manager do not need them */}
                  {activePortal === 'customer' && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveTab('location')}
                        className="min-h-[42px] px-2.5 py-2 rounded-xl bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/20 active:scale-[0.98] flex items-center gap-2 text-left transition-all cursor-pointer shadow-2xs"
                      >
                        <MapPin size={14} className="text-slate-500 dark:text-slate-400 shrink-0" />
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">Location</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('contact')}
                        className="min-h-[42px] px-2.5 py-2 rounded-xl bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] hover:border-slate-300 dark:hover:border-white/20 active:scale-[0.98] flex items-center gap-2 text-left transition-all cursor-pointer shadow-2xs"
                      >
                        <Phone size={14} className="text-slate-500 dark:text-slate-400 shrink-0" />
                        <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">Contact</span>
                      </button>
                    </div>
                  )}

                  {/* Tactile Segmented Appearance Toggle */}
                  <div className="p-1 rounded-xl bg-slate-200/70 dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => { if (isDarkMode) toggleTheme(); }}
                      aria-pressed={!isDarkMode}
                      className={`flex-1 min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                        !isDarkMode
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Sun size={13} className={!isDarkMode ? 'text-amber-500' : ''} />
                      <span>Light</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => { if (!isDarkMode) toggleTheme(); }}
                      aria-pressed={isDarkMode}
                      className={`flex-1 min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                        isDarkMode
                          ? 'bg-[#232A38] text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Moon size={13} className={isDarkMode ? 'text-amber-300' : ''} />
                      <span>Dark</span>
                    </button>
                  </div>
                </section>
              )}

              {/* ===== 5. FOOTER ACTIONS (NON-OWNER INLINE) ===== */}
              {!isOwnerDrawer && (
                <div className="pt-2.5 mt-auto space-y-2 border-t border-slate-200/80 dark:border-white/[0.08]">
                  {activePortal === 'customer' && <PWAInstallButton compact />}
                  <button
                    type="button"
                    onClick={() => {
                      exitCurrentPortal();
                      closeDrawer();
                    }}
                    className="w-full min-h-[42px] py-2 px-3 bg-rose-600 hover:bg-rose-700 active:scale-[0.99] text-white text-xs sm:text-sm font-bold rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-all shadow-xs"
                  >
                    <LogOut size={14} />
                    <span>Exit &amp; Lock</span>
                  </button>
                </div>
              )}
            </>
          )}

          {/* ==================== LOCATION SUB-VIEW ==================== */}
          {activeTab === 'location' && (
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => setActiveTab('menu')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer py-1"
              >
                <ArrowLeft size={15} />
                <span>Back to menu</span>
              </button>
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-white/[0.07] text-slate-700 dark:text-slate-200 flex items-center justify-center">
                  <MapPin size={18} />
                </span>
                <h3 className="font-bold text-base text-slate-900 dark:text-white">Store Location</h3>
              </div>
              <div className="p-4 bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] rounded-xl space-y-2.5 text-sm shadow-2xs">
                <p className="font-bold text-base text-slate-900 dark:text-white">{settings.shopName}</p>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">{settings.location}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 pt-2.5 border-t border-slate-100 dark:border-white/[0.06]">
                  Delivery available across all 77 districts of Nepal.
                </p>
              </div>
            </div>
          )}

          {/* ==================== CONTACT SUB-VIEW ==================== */}
          {activeTab === 'contact' && (
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => setActiveTab('menu')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer py-1"
              >
                <ArrowLeft size={15} />
                <span>Back to menu</span>
              </button>
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-white/[0.07] text-slate-700 dark:text-slate-200 flex items-center justify-center">
                  <Phone size={18} />
                </span>
                <h3 className="font-bold text-base text-slate-900 dark:text-white">Contact Details</h3>
              </div>
              <div className="p-4 bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] rounded-xl space-y-3.5 text-sm shadow-2xs">
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Phone</p>
                  <p className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white mt-0.5">{settings.phone}</p>
                </div>
                <div className="pt-2.5 border-t border-slate-100 dark:border-white/[0.06]">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">WhatsApp</p>
                  <p className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white mt-0.5">{settings.whatsapp}</p>
                </div>
                <div className="pt-2.5 border-t border-slate-100 dark:border-white/[0.06]">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Email</p>
                  <p className="text-slate-800 dark:text-slate-200 truncate mt-0.5">{cleanEmail(settings.email) || ''}</p>
                </div>
                <div className="pt-2.5 border-t border-slate-100 dark:border-white/[0.06]">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Social</p>
                  <p className="text-slate-800 dark:text-slate-200 truncate mt-0.5">{settings.tiktokFb}</p>
                </div>
              </div>
            </div>
          )}

          {/* ==================== SETTINGS SUB-VIEW (Customer) ==================== */}
          {activeTab === 'settings' && activePortal === 'customer' && (
            <CustomerSettingsPanel
              activePackId={settings?.customGridPackId}
              onBack={() => setActiveTab('menu')}
              onAttemptEnable={(target) => setComingSoonTarget(target)}
            />
          )}

          {/* ==================== DELIVERY & RETURNS SUB-VIEW (Customer) ==================== */}
          {activeTab === 'policy' && activePortal === 'customer' && (
            <div className="space-y-4 flex-1 flex flex-col">
              <button
                type="button"
                onClick={() => setActiveTab('menu')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer self-start"
              >
                <ArrowLeft size={15} />
                <span>Back to menu</span>
              </button>
              {[
                { icon: <Truck size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />, title: 'Delivery', text: settings?.deliveryInfo },
                { icon: <RotateCcw size={15} className="text-sky-600 dark:text-sky-400 shrink-0" />, title: 'Returns & exchange', text: settings?.returnPolicy },
                { icon: <Lock size={15} className="text-slate-600 dark:text-slate-300 shrink-0" />, title: 'Privacy', text: settings?.privacyNotice }
              ].filter((b) => (b.text || '').trim()).map((b) => (
                <div key={b.title} className="rounded-2xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#161B24] p-3.5">
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2"><span aria-hidden="true">{b.icon}</span><span>{b.title}</span></h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-line break-words">{b.text}</p>
                </div>
              ))}
              {settings?.whatsapp && <p className="text-[11px] text-slate-500 dark:text-slate-400">Questions? Message us on WhatsApp: {settings.whatsapp}</p>}
            </div>
          )}

          {/* ==================== REPORT A PROBLEM SUB-VIEW (Customer) ==================== */}
          {activeTab === 'report' && activePortal === 'customer' && (
            <div className="space-y-4 flex-1 flex flex-col">
              <button
                type="button"
                onClick={() => setActiveTab('menu')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer self-start"
              >
                <ArrowLeft size={15} />
                <span>Back to menu</span>
              </button>
              <h3 className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                <AlertTriangle size={17} className="text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                <span>Report a problem</span>
              </h3>
              {currentCustomer ? <ReportProblemForm /> : (
                <div className="space-y-2">
                  <p className="text-xs text-slate-600 dark:text-slate-300">Please sign in to your account to report a problem.</p>
                  <button type="button" onClick={() => { closeDrawer(); setIsCustomerAuthOpen(true); }} className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer">Sign in</button>
                </div>
              )}
            </div>
          )}

          {/* ==================== FAVOURITES SUB-VIEW (Customer) ==================== */}
          {activeTab === 'favourites' && activePortal === 'customer' && (
            <div className="space-y-4 flex-1 flex flex-col">
              <button
                type="button"
                onClick={() => setActiveTab('menu')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer py-1 self-start"
              >
                <ArrowLeft size={15} />
                <span>Back to menu</span>
              </button>
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                  <Heart size={18} className="text-rose-500" />
                  <span>My Favourites</span>
                </h3>
                <span className="font-mono text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                  {favCount} saved
                </span>
              </div>

              {favCount === 0 ? (
                <div className="p-5 bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] rounded-xl text-center space-y-2 my-auto shadow-2xs">
                  <Heart size={26} className="mx-auto text-slate-300 dark:text-slate-600" />
                  <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">Nothing saved yet</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Tap the three dots on any product and choose &quot;Save to favourites&quot;.
                  </p>
                </div>
              ) : (
                <ul className="space-y-2 overflow-y-auto flex-1 pr-0.5">
                  {Object.keys(favs).map((id) => {
                    const it = findItem(id);
                    if (!it) {
                      return (
                        <li
                          key={id}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] text-xs text-slate-500 dark:text-slate-400"
                        >
                          <span>Item no longer available</span>
                          <button
                            type="button"
                            onClick={() => removeFavourite(id)}
                            className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/15 rounded-lg cursor-pointer"
                            aria-label="Remove from favourites"
                          >
                            <Trash2 size={14} />
                          </button>
                        </li>
                      );
                    }
                    const info = getPriceInfo(it);
                    const dropped = info.price < favs[id];
                    const img = (it.imageUrl && it.imageUrl.trim()) || (Array.isArray(it.images) && it.images[0]) || '';
                    const itemIsCombo = isCombo(it);
                    const openAsInShop = () => {
                      const allImages = itemIsCombo
                        ? [it.imageUrl, ...(it.comboParts || []).map((p) => p.imageUrl)].filter(Boolean)
                        : (Array.isArray(it.images) && it.images.length > 0 ? it.images.filter(Boolean) : [img].filter(Boolean));
                      const parentGroup = groups.find(
                        (g) => g.id === it.groupId || (Array.isArray(g.items) && g.items.some((x) => x.id === it.id))
                      );
                      const isGroup =
                        !itemIsCombo &&
                        Boolean(
                          parentGroup &&
                            it.groupId &&
                            !it.groupId.startsWith('single-') &&
                            it.groupId !== `grp-${it.category}-${it.gender}` &&
                            it.groupId !== parentGroup.id &&
                            parentGroup.items.some((x) => x.id !== it.id && x.groupId === it.groupId)
                        );
                      closeDrawer();
                      setZoomedImage({
                        url: allImages[0] || img,
                        title: it.name,
                        images: allImages,
                        currentIndex: 0,
                        product: it,
                        isGroup
                      });
                    };
                    return (
                      <li
                        key={id}
                        className="flex items-center gap-2.5 p-2 rounded-xl bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] shadow-2xs"
                      >
                        <button
                          type="button"
                          onClick={openAsInShop}
                          className="flex items-center gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
                          aria-label={`Open ${it.name}`}
                        >
                          <span className="w-11 h-11 rounded-lg bg-slate-100 dark:bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
                            {img ? (
                              <img loading="lazy" decoding="async" src={img} alt={it.name} referrerPolicy="no-referrer" className="w-full h-full object-cover" draggable={false} />
                            ) : (
                              <Package size={16} className="text-slate-400" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-semibold text-slate-900 dark:text-white truncate">{it.name}</span>
                            <span className="flex items-center gap-1.5 mt-0.5">
                              <span className="text-xs font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                                Rs. {info.price}
                              </span>
                              {itemIsCombo && (
                                <span className="text-[11px] font-black uppercase px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/60">
                                  Combo
                                </span>
                              )}
                            </span>
                            {dropped && (
                              <span className="block text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                Price dropped from Rs. {favs[id]}
                              </span>
                            )}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => removeFavourite(id)}
                          className="p-2 shrink-0 cursor-pointer rounded-lg hover:bg-rose-50 dark:hover:bg-rose-500/15"
                          aria-label="Remove from favourites"
                          title="Remove"
                        >
                          <Heart size={15} className="text-rose-500 fill-rose-500" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

        </div>

        {/* Sticky Bottom Footer (Owner Hub) */}
        {isOwnerDrawer && (
          <div className="relative z-20 shrink-0 px-3.5 py-3 border-t border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#11151E]/95 backdrop-blur">
            <button
              type="button"
              onClick={() => {
                exitCurrentPortal();
                closeDrawer();
              }}
              className="w-full min-h-[42px] py-2 px-3 bg-rose-600 hover:bg-rose-700 active:scale-[0.99] text-white text-xs sm:text-sm font-bold rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-all shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
            >
              <LogOut size={14} />
              <span>Exit &amp; Lock</span>
            </button>
          </div>
        )}
      </aside>

      {/* Right side click-outside target: closes drawer cleanly without double-tinting */}
      <div
        onClick={closeDrawer}
        className="flex-1 cursor-pointer"
        aria-label="Close sidebar by clicking outside"
      />

      {favOpenId && findItem(favOpenId) && (
        <FavouriteProductOverlay
          item={findItem(favOpenId)!}
          onClose={() => setFavOpenId(null)}
          onOrder={() => {
            setFavOpenId(null);
            closeDrawer();
          }}
        />
      )}

      <CustomerComingSoonDialog
        target={comingSoonTarget}
        activePackName={getCustomGridPackById(settings?.customGridPackId)?.name}
        onClose={() => setComingSoonTarget(null)}
      />
    </div>
  );
};
