import React, { Suspense } from 'react';
import {
  lazyDefault,
  lazyNamed
} from './utils/lazyRetry';
import { smartAgent } from './services/SmartAgent';
import { startCoreModalIdlePreload } from './utils/preloadCoreModals';
import { installGlobalAnimationEndCleanup } from './utils/animations';
import {
  HeaderSkeleton,
  ModalLoadingSkeleton,
  OrdersHubSkeleton,
  OwnerHubSkeleton,
  SharedCollectionSkeleton,
  StorefrontPageSkeleton,
} from './components/SkeletonLoaders';
import { CraftToastHost, PullToRefreshIndicator } from './components/CraftMotionPrimitives';
import { usePullToRefresh } from './hooks/usePullToRefresh';
import { pushCraftToast } from './utils/craftMotion';

const StaffModals = lazyDefault(() => import('./components/StaffModals'));

const StoreHeader = lazyNamed(() => import('./components/StoreHeader'), 'StoreHeader');
const ProductCatalog = lazyNamed(() => import('./components/ProductCatalog'), 'ProductCatalog');
const SharedProductView = lazyNamed(() => import('./components/SharedProductView'), 'SharedProductView');
const SharedCategoryView = lazyNamed(() => import('./components/SharedCategoryView'), 'SharedCategoryView');
const OwnerHubPortal = lazyNamed(() => import('./components/OwnerHubPortal'), 'OwnerHubPortal');
const CustomerServicePortal = lazyNamed(() => import('./components/CustomerServicePortal'), 'CustomerServicePortal');
const PayReturnNotice = lazyNamed(() => import('./payments/PayReturnNotice'), 'PayReturnNotice');
const OrderConfirmModal = lazyNamed(() => import('./components/OrderConfirmModal'), 'OrderConfirmModal');
const OrderManagementModal = lazyNamed(() => import('./components/OrderManagementModal'), 'OrderManagementModal');
const ImageZoomModal = lazyNamed(() => import('./components/ImageZoomModal'), 'ImageZoomModal');
const SlideMenuDrawer = lazyNamed(() => import('./components/SlideMenuDrawer'), 'SlideMenuDrawer');
const CustomerDirectChatModal = lazyNamed(() => import('./components/DirectMessageModal'), 'CustomerDirectChatModal');
const ManagerMessageBoxModal = lazyNamed(() => import('./components/DirectMessageModal'), 'ManagerMessageBoxModal');
const EditProfileModal = lazyNamed(() => import('./components/EditProfileModal'), 'EditProfileModal');
const EditProductModal = lazyNamed(() => import('./components/EditProductModal'), 'EditProductModal');
const CustomerOrdersModal = lazyNamed(() => import('./components/CustomerOrdersModal'), 'CustomerOrdersModal');
const DeleteConfirmModal = lazyNamed(() => import('./components/DeleteConfirmModal'), 'DeleteConfirmModal');
const AddProductModal = lazyNamed(() => import('./components/AddProductModal'), 'AddProductModal');
const AddGroupProductModal = lazyNamed(() => import('./components/AddGroupProductModal'), 'AddGroupProductModal');
const GroupFloatingModal = lazyNamed(() => import('./components/GroupFloatingModal'), 'GroupFloatingModal');
const OrderNotificationBanner = lazyNamed(() => import('./components/OrderNotificationBanner'), 'OrderNotificationBanner');
const SessionReplacedNotice = lazyNamed(() => import('./components/SessionReplacedNotice'), 'SessionReplacedNotice');
const SessionBlacklistedNotice = lazyNamed(() => import('./components/SessionBlacklistedNotice'), 'SessionBlacklistedNotice');
const GuideVideoModal = lazyNamed(() => import('./components/GuideVideoModal'), 'GuideVideoModal');

class ChunkErrorBoundary extends React.Component<
  { children: React.ReactNode; silent?: boolean; storageKey?: string },
  { hasError: boolean }
> {
  private mounted = false;

  constructor(props: { children: React.ReactNode; silent?: boolean; storageKey?: string }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  override componentDidMount() {
    this.mounted = true;
  }

  override componentWillUnmount() {
    this.mounted = false;
    smartAgent.clearBoundaryState(this.props.storageKey || 'np_app_chunk_reload');
  }

  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    const boundaryKey = this.props.storageKey || 'np_app_chunk_reload';
    smartAgent.reportBoundaryError({
      error,
      componentStack: errorInfo?.componentStack || undefined,
      boundaryKey,
      resetBoundary: () => {
        if (this.mounted) {
          this.setState({ hasError: false });
        }
      }
    });
  }

  override render() {
    if (this.state.hasError) {
      if (this.props.silent) return null;
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
          <div className="max-w-sm w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl p-6 text-center space-y-3">
            <h2 className="text-base font-bold">Page failed to load</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              A view could not be fetched right now. Please reload to reconnect cleanly.
            </p>
            <button
              type="button"
              onClick={() => {
                smartAgent.resetPatternForManualReload(this.props.storageKey || 'np_app_chunk_reload');
                window.location.reload();
              }}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer transition-colors"
            >
              Reload Page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

import { StoreProvider, useStore } from './context/StoreContext';
import { WelcomeScreen } from './components/WelcomeScreen';
import { FlyToBagLayer } from './components/FlyToBagLayer';
import { MobileStickyBagBar } from './components/MobileStickyBagBar';
import { InboxToaster, OrderRefusedToast } from './components/CustomerInbox';
import { readView, writeView } from './utils/viewState';
import { extractProductSlugFromPathname } from './utils/productSlug';
import { extractCategorySlugFromPathname } from './utils/categorySlug';
import { resolvePageDecor } from './data/pageDecorThemes';
import { PageDecorAtmosphere } from './components/PageDecorAtmosphere';
import {
  cancelWorldBlastIfLoaded,
  getWorldStyleFromPack,
  stopGridAudioIfLoaded
} from './utils/worldFxBridge';
import type { WorldSensoryStyle } from './utils/worldMotionPrefs';
import { getCustomGridPackById } from './data/customGridPacks';
import { isAnimationRemoved } from './utils/animations';
import { CUSTOMER_GUIDE_VIDEO, OWNER_GUIDE_VIDEO, type GuideVideoVariant } from './data/guideVideo';

const SquareCropHost = lazyNamed(() => import('./components/SquareCropHost'), 'SquareCropHost');
const TsukuyomiWorldOverlay = lazyNamed(() => import('./components/TsukuyomiWorldOverlay'), 'TsukuyomiWorldOverlay');
const BaryonWorldOverlay = lazyNamed(() => import('./components/BaryonWorldOverlay'), 'BaryonWorldOverlay');
const JiraiyaWorldOverlay = lazyNamed(() => import('./components/JiraiyaWorldOverlay'), 'JiraiyaWorldOverlay');
const HinataWorldOverlay = lazyNamed(() => import('./components/HinataWorldOverlay'), 'HinataWorldOverlay');
const ShadowMonarchWorldOverlay = lazyNamed(() => import('./components/ShadowMonarchWorldOverlay'), 'ShadowMonarchWorldOverlay');
const SaitamaWorldOverlay = lazyNamed(() => import('./components/SaitamaWorldOverlay'), 'SaitamaWorldOverlay');
const WorldBlastStage = lazyNamed(() => import('./components/WorldBlastStage'), 'WorldBlastStage');
const WorldAmbientStage = lazyNamed(() => import('./components/WorldAmbientStage'), 'WorldAmbientStage');

const CustomerAuthModal = lazyNamed(() => import('./components/CustomerAuthModal'), 'CustomerAuthModal');
const CustomerSetupGate = lazyNamed(() => import('./components/CustomerSecurity'), 'CustomerSetupGate');
const OwnerAuthModal = lazyNamed(() => import('./components/OwnerAuthModal'), 'OwnerAuthModal');
const ServiceAuthModal = lazyNamed(() => import('./components/ServiceAuthModal'), 'ServiceAuthModal');
const ChatbotWidget = lazyNamed(() => import('./chatbot/ChatbotWidget'), 'ChatbotWidget');

const hasSharedProductRoute = (): boolean => {
  if (typeof window === 'undefined') return false;
  if (extractProductSlugFromPathname(window.location.pathname)) return true;
  try {
    const sp = new URLSearchParams(window.location.search);
    return Boolean((sp.get('p') || sp.get('product') || sp.get('id') || '').trim());
  } catch {
    return false;
  }
};

const hasSharedCategoryRoute = (): boolean => {
  if (typeof window === 'undefined') return false;
  return Boolean(extractCategorySlugFromPathname(window.location.pathname));
};

const hasUnknownStorefrontRoute = (): boolean => {
  if (typeof window === 'undefined') return false;
  const p = String(window.location.pathname || '/').trim() || '/';
  if (p === '/' || p === '/index.html' || /^\/owner-approve\/?$/i.test(p)) return false;
  if (extractProductSlugFromPathname(p) || extractCategorySlugFromPathname(p)) return false;
  return true;
};

const PortalLoadingFallback: React.FC = () => <StorefrontPageSkeleton />;

/** Remembers how far down the page the person was and scrolls back there after a refresh (once the hub is on screen again). */
const ScrollKeeper: React.FC = () => {
  const { currentScreen, activePortal, authChecked } = useStore();
  const key = `scroll_${activePortal}`;
  const restored = React.useRef(false);
  const saveEnabled = React.useRef(false);

  // Prevent browser native scroll restoration from clamping scrollY to the short loading skeleton
  // before lazy hubs & catalog cards mount, which would otherwise clobber ScrollKeeper's target.
  React.useEffect(() => {
    try {
      if ('scrollRestoration' in window.history) {
        window.history.scrollRestoration = 'manual';
      }
    } catch { /* ignore */ }
  }, []);

  React.useEffect(() => {
    if (currentScreen !== 'store' || !authChecked) return;
    let t: number | null = null;
    const flush = () => {
      if (t) { window.clearTimeout(t); t = null; }
      if (!saveEnabled.current) return;
      writeView(key, Math.round(window.scrollY));
    };
    const save = () => {
      if (!saveEnabled.current) return;
      if (t) window.clearTimeout(t);
      t = window.setTimeout(() => {
        t = null;
        if (saveEnabled.current) writeView(key, Math.round(window.scrollY));
      }, 150);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('scroll', save, { passive: true });
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('scroll', save);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      if (t) window.clearTimeout(t);
    };
  }, [currentScreen, authChecked, key]);

  React.useEffect(() => {
    if (restored.current || currentScreen !== 'store' || !authChecked) return;
    const target = readView<number>(key, 0, (v) => typeof v === 'number' && v >= 0);
    if (!target) {
      restored.current = true;
      saveEnabled.current = true;
      return;
    }
    let tries = 0;
    let cancelled = false;
    const finish = () => {
      cancelled = true;
      restored.current = true;
      saveEnabled.current = true;
      window.clearInterval(id);
      cleanupListeners();
    };
    const onUserInteract = () => finish();
    const cleanupListeners = () => {
      window.removeEventListener('wheel', onUserInteract);
      window.removeEventListener('touchstart', onUserInteract);
      window.removeEventListener('pointerdown', onUserInteract);
      window.removeEventListener('keydown', onUserInteract);
    };
    window.addEventListener('wheel', onUserInteract, { passive: true, once: true });
    window.addEventListener('touchstart', onUserInteract, { passive: true, once: true });
    window.addEventListener('pointerdown', onUserInteract, { passive: true, once: true });
    window.addEventListener('keydown', onUserInteract, { passive: true, once: true });
    const tryRestore = (): boolean => {
      if (cancelled) return true;
      tries++;
      const tall = document.documentElement.scrollHeight - window.innerHeight;
      if (tall >= target - 4 || tries > 30) {
        window.scrollTo({ top: Math.min(target, Math.max(0, tall)), left: 0, behavior: 'instant' as ScrollBehavior });
        finish();
        return true;
      }
      return false;
    };
    const id = window.setInterval(tryRestore, 100);
    tryRestore();
    return () => {
      window.clearInterval(id);
      cleanupListeners();
    };
  }, [currentScreen, authChecked, key]);
  return null;
};

// Shared product deep links (/product/:slug, /?p=ID, /?product=ID) are handled by SharedProductView.

// Opens the customer's orders from the "please share your location" notification (/?locate=ORDERID): sign in first if needed
const LocateLinkOpener: React.FC = () => {
  const { isCustomerAuthenticated, setIsCustomerAuthOpen, setActivePortal, setIsCustomerOrdersOpen, isOwnerLoggedIn, isServiceLoggedIn } = useStore();
  const wantedRef = React.useRef<string | null>(null);
  const askedLoginRef = React.useRef(false);
  if (wantedRef.current === null) {
    try { wantedRef.current = new URLSearchParams(window.location.search).get('locate') || ''; } catch { wantedRef.current = ''; }
  }
  React.useEffect(() => {
    if (!wantedRef.current || isOwnerLoggedIn || isServiceLoggedIn) return;
    if (!isCustomerAuthenticated) {
      if (!askedLoginRef.current) { askedLoginRef.current = true; setActivePortal('customer'); setIsCustomerAuthOpen(true); }
      return;
    }
    wantedRef.current = '';
    setActivePortal('customer');
    setIsCustomerOrdersOpen(true);
    try { const u = new URL(window.location.href); u.searchParams.delete('locate'); window.history.replaceState({}, '', u.pathname + u.search + u.hash); } catch { /* ignore */ }
  }, [isCustomerAuthenticated, isOwnerLoggedIn, isServiceLoggedIn]);
  return null;
};

const StoreRoot: React.FC = () => {
  const {
    currentScreen,
    authChecked,
    activePortal,
    settings,
    productGridColumns,
    currentCustomer,
    isCustomerAuthenticated,
    isOwnerLoggedIn,
    isServiceLoggedIn,
    sessionReplaced,
    sessionBlacklisted,
    setCurrentScreen,
    setActivePortal,
    isCustomerAuthOpen,
    isOwnerAuthOpen,
    orderTargetItem,
    isOrderManagerOpen,
    isCustomerOrdersOpen,
    zoomedImage,
    isSlideMenuOpen,
    isCategorySaleOpen,
    isEditProfileOpen,
    editingItem,
    isStoreCustomizerOpen,
    pendingDeleteProduct,
    isAddProductOpen,
    isAddGroupOpen,
    floatingGroup,
    isServiceAuthOpen,
    isManageTitlesOpen,
    isDataResetModalOpen,
    isOwnerProfileOpen,
    isCustomerChatOpen,
    isManagerChatOpen,
    isPromoCodesOpen,
    setOrderTargetItem,
    setIsCustomerAuthOpen,
    setSearchQuery
  } = useStore();

  const [activeGuideVariant, setActiveGuideVariant] = React.useState<GuideVideoVariant | null>(null);
  const isGuideVideoOpen = activeGuideVariant !== null;
  const [tsukuyomiSurfaceActive, setTsukuyomiSurfaceActive] = React.useState(false);
  const [baryonSurfaceActive, setBaryonSurfaceActive] = React.useState(false);
  const [jiraiyaSurfaceActive, setJiraiyaSurfaceActive] = React.useState(false);
  const [jiraiyaDoorActive, setJiraiyaDoorActive] = React.useState(false);
  const [hinataSurfaceActive, setHinataSurfaceActive] = React.useState(false);
  const [shadowMonarchSurfaceActive, setShadowMonarchSurfaceActive] = React.useState(false);
  const [saitamaSurfaceActive, setSaitamaSurfaceActive] = React.useState(false);
  const [hasPayReturn] = React.useState<boolean>(() => {
    try { return new URLSearchParams(window.location.search).has('pay'); } catch { return false; }
  });

  React.useEffect(() => {
    const openGuide = (ev: Event) => {
      const detail = (ev as CustomEvent<{ variant?: GuideVideoVariant }>).detail;
      const requested: GuideVideoVariant = detail?.variant === 'owner' ? 'owner' : 'customer';
      if (requested === 'owner' && !isOwnerLoggedIn) return;
      setActiveGuideVariant(requested);
    };
    window.addEventListener('np-open-guide-video', openGuide);
    return () => window.removeEventListener('np-open-guide-video', openGuide);
  }, [isOwnerLoggedIn]);

  React.useEffect(() => {
    if (activeGuideVariant === 'owner' && !isOwnerLoggedIn) {
      setActiveGuideVariant(null);
    }
  }, [activeGuideVariant, isOwnerLoggedIn]);
  const [isProductRoute, setIsProductRoute] = React.useState<boolean>(() => hasSharedProductRoute());
  const [isCategoryRoute, setIsCategoryRoute] = React.useState<boolean>(() => hasSharedCategoryRoute());
  const [isNotFoundRoute, setIsNotFoundRoute] = React.useState<boolean>(() => hasUnknownStorefrontRoute());

  React.useEffect(() => {
    const syncRoutes = () => {
      setIsProductRoute(hasSharedProductRoute());
      setIsCategoryRoute(hasSharedCategoryRoute());
      setIsNotFoundRoute(hasUnknownStorefrontRoute());
    };
    window.addEventListener('popstate', syncRoutes);
    window.addEventListener('np-product-route-change', syncRoutes);
    window.addEventListener('np-category-route-change', syncRoutes);
    return () => {
      window.removeEventListener('popstate', syncRoutes);
      window.removeEventListener('np-product-route-change', syncRoutes);
      window.removeEventListener('np-category-route-change', syncRoutes);
    };
  }, []);

  // Support Google WebSite SearchAction (/?q=...) seamlessly
  React.useEffect(() => {
    try {
      const q = new URLSearchParams(window.location.search).get('q')?.trim();
      if (q) setSearchQuery(q);
    } catch {
      /* ignore */
    }
  }, [setSearchQuery]);

  const isStaffSession = isOwnerLoggedIn || isServiceLoggedIn;
  const isModalActive = Boolean(
    isCustomerAuthOpen ||
    isOwnerAuthOpen ||
    orderTargetItem ||
    isOrderManagerOpen ||
    isCustomerOrdersOpen ||
    zoomedImage ||
    isSlideMenuOpen ||
    (isCategorySaleOpen && isOwnerLoggedIn) ||
    isEditProfileOpen ||
    editingItem ||
    (isStoreCustomizerOpen && isStaffSession) ||
    pendingDeleteProduct ||
    isAddProductOpen ||
    isAddGroupOpen ||
    floatingGroup ||
    isServiceAuthOpen ||
    (isManageTitlesOpen && isStaffSession) ||
    (isDataResetModalOpen && isStaffSession) ||
    (isOwnerProfileOpen && isStaffSession) ||
    (isCustomerChatOpen && Boolean(currentCustomer)) ||
    isManagerChatOpen ||
    (isPromoCodesOpen && isOwnerLoggedIn) ||
    isGuideVideoOpen
  );

  // Lock body scroll when any modal overlay or portal dialog is active
  React.useEffect(() => {
    const canUnlockBody = () =>
      document.body.dataset.npOwnerToolOpen !== 'true' &&
      document.body.dataset.npFullViewOpen !== 'true' &&
      document.body.dataset.npDrawerOpen !== 'true' &&
      document.body.dataset.npFilterOpen !== 'true';
    if (isModalActive) {
      document.body.dataset.npAppModalOpen = 'true';
      document.body.classList.add('overflow-hidden');
    } else {
      delete document.body.dataset.npAppModalOpen;
      if (canUnlockBody()) {
        document.body.classList.remove('overflow-hidden');
      }
    }
    return () => {
      delete document.body.dataset.npAppModalOpen;
      if (canUnlockBody()) {
        document.body.classList.remove('overflow-hidden');
      }
    };
  }, [isModalActive]);

  // Clear finished entrance animation classes on animationend/animationcancel to free will-change layers
  React.useEffect(() => {
    return installGlobalAnimationEndCleanup();
  }, []);

  // Route Guard: enforce that all portals can never be accessed without genuine authenticated sessions
  React.useEffect(() => {
    if (!authChecked) return; // after a refresh wait for the server to confirm the login before deciding
    if (activePortal === 'customer') {
      if (currentScreen === 'store' && !isCustomerAuthenticated) {
        setCurrentScreen('welcome');
      }
    } else if (activePortal === 'owner') {
      if (!isOwnerLoggedIn) {
        if (currentScreen === 'store') setCurrentScreen('welcome');
        setActivePortal('customer');
      }
    } else if (activePortal === 'service') {
      if (!isServiceLoggedIn) {
        if (currentScreen === 'store') setCurrentScreen('welcome');
        setActivePortal('customer');
      }
    }
  }, [authChecked, currentScreen, activePortal, isCustomerAuthenticated, isOwnerLoggedIn, isServiceLoggedIn, setCurrentScreen, setActivePortal]);

  // If a logged-out visitor clicks Order from any product modal/gallery, prompt standard Sign In
  React.useEffect(() => {
    if (orderTargetItem && !isCustomerAuthenticated && !isOwnerLoggedIn && !isServiceLoggedIn) {
      setOrderTargetItem(null);
      setIsCustomerAuthOpen(true);
    }
  }, [orderTargetItem, isCustomerAuthenticated, isOwnerLoggedIn, isServiceLoggedIn, setOrderTargetItem, setIsCustomerAuthOpen]);

  const isPortalAllowed =
    (activePortal === 'customer' && isCustomerAuthenticated) ||
    (activePortal === 'owner' && isOwnerLoggedIn) ||
    (activePortal === 'service' && isServiceLoggedIn);

  const isCustomerShopMounted =
    !isProductRoute &&
    !isCategoryRoute &&
    authChecked &&
    currentScreen === 'store' &&
    activePortal === 'customer' &&
    isCustomerAuthenticated &&
    Boolean(currentCustomer);

  const accountCloseGridPopup = isCustomerShopMounted
    ? (currentCustomer?.preferences?.closeGridPopup ?? true)
    : true;
  const accountAnimationsEnabled =
    isCustomerShopMounted &&
    !accountCloseGridPopup &&
    Boolean(currentCustomer?.preferences?.gridAnimations);
  const accountMusicEnabled =
    isCustomerShopMounted &&
    !accountCloseGridPopup &&
    Boolean(currentCustomer?.preferences?.gridMusic);

  const activePackWorld = getWorldStyleFromPack(
    getCustomGridPackById(settings?.customGridPackId)
  );
  const pageTransitionsRemoved = isAnimationRemoved(settings, 'pageTransitions');
  const worldFxAllowed =
    isCustomerShopMounted &&
    accountAnimationsEnabled &&
    !pageTransitionsRemoved &&
    activePackWorld !== null;

  React.useEffect(() => {
    if ((!worldFxAllowed || activePackWorld !== 'tsukuyomi') && tsukuyomiSurfaceActive) {
      setTsukuyomiSurfaceActive(false);
    }
    if ((!worldFxAllowed || activePackWorld !== 'baryon') && baryonSurfaceActive) {
      setBaryonSurfaceActive(false);
    }
    if ((!worldFxAllowed || activePackWorld !== 'jiraiya') && jiraiyaSurfaceActive) {
      setJiraiyaSurfaceActive(false);
    }
    if ((!worldFxAllowed || activePackWorld !== 'jiraiya') && jiraiyaDoorActive) {
      setJiraiyaDoorActive(false);
    }
    if ((!worldFxAllowed || activePackWorld !== 'hinata') && hinataSurfaceActive) {
      setHinataSurfaceActive(false);
    }
    if ((!worldFxAllowed || activePackWorld !== 'shadow-monarch') && shadowMonarchSurfaceActive) {
      setShadowMonarchSurfaceActive(false);
    }
    if ((!worldFxAllowed || activePackWorld !== 'saitama') && saitamaSurfaceActive) {
      setSaitamaSurfaceActive(false);
    }
    if (!worldFxAllowed) {
      cancelWorldBlastIfLoaded();
    }
    if (!isCustomerShopMounted || !accountMusicEnabled) {
      stopGridAudioIfLoaded();
    }
  }, [
    isCustomerShopMounted,
    worldFxAllowed,
    activePackWorld,
    tsukuyomiSurfaceActive,
    baryonSurfaceActive,
    jiraiyaSurfaceActive,
    jiraiyaDoorActive,
    hinataSurfaceActive,
    shadowMonarchSurfaceActive,
    saitamaSurfaceActive,
    accountMusicEnabled
  ]);

  const handlePullRefresh = React.useCallback(async () => {
    try {
      window.dispatchEvent(new CustomEvent('np-manual-sync'));
      await new Promise((r) => window.setTimeout(r, 420));
      pushCraftToast({
        title: 'Store refreshed',
        message: 'Catalog and orders are up to date',
        tone: 'info',
        durationMs: 2200
      });
    } catch {
      /* ignore offline pull refresh errors */
    }
  }, []);

  const pullToRefresh = usePullToRefresh({
    enabled: currentScreen === 'store' && isPortalAllowed && !isModalActive,
    onRefresh: handlePullRefresh
  });

  const needsCustomerSetup = Boolean(
    currentCustomer &&
    isCustomerAuthenticated &&
    (!currentCustomer.hasLoginPin || !currentCustomer.email)
  );

  // Quietly preload core product modals (Combo, Full View, Zoom, Order Confirm) when idle
  React.useEffect(() => {
    if (!authChecked) return;
    const isCustomerBrowsing =
      currentScreen === 'welcome' ||
      (currentScreen === 'store' && activePortal === 'customer');
    if (!isCustomerBrowsing) return;
    return startCoreModalIdlePreload();
  }, [authChecked, currentScreen, activePortal]);

  return (
    <div className="min-h-screen bg-[#e5e7eb] dark:bg-[#121316] text-slate-900 dark:text-slate-100 font-sans transition-colors duration-150 flex flex-col relative">
      {/* Pull-to-Refresh Elastic Indicator (#21) */}
      <PullToRefreshIndicator
        pullOffset={pullToRefresh.pullOffset}
        pullProgress={pullToRefresh.pullProgress}
        isRefreshing={pullToRefresh.isRefreshing}
      />
      {/* Global Swipe-to-Dismiss Toast Stack (#12) */}
      <CraftToastHost />
      {/* Real-time Order Notification Banner & Customer Inbox */}
      {isCustomerAuthenticated && (
        <>
          <ChunkErrorBoundary silent storageKey="np_order_banner_chunk_reload">
            <Suspense fallback={null}>
              <OrderNotificationBanner />
            </Suspense>
          </ChunkErrorBoundary>
          <InboxToaster />
        </>
      )}
      {/* Refusal notices (late staff taps, stale catalog saves) are shown to owner and managers too */}
      <OrderRefusedToast />
      {sessionReplaced && (
        <ChunkErrorBoundary silent storageKey="np_session_notice_chunk_reload">
          <Suspense fallback={null}>
            <SessionReplacedNotice />
          </Suspense>
        </ChunkErrorBoundary>
      )}
      {sessionBlacklisted && (
        <ChunkErrorBoundary silent storageKey="np_session_blacklist_chunk_reload">
          <Suspense fallback={null}>
            <SessionBlacklistedNotice />
          </Suspense>
        </ChunkErrorBoundary>
      )}
      <ScrollKeeper />

      {isProductRoute ? (
        <Suspense fallback={<StorefrontPageSkeleton withHeader />}>
          <SharedProductView />
        </Suspense>
      ) : isCategoryRoute ? (
        <Suspense
          fallback={
            <div className="min-h-screen flex flex-col bg-zinc-50 dark:bg-zinc-950">
              <HeaderSkeleton />
              <div className="max-w-6xl w-full mx-auto px-4 py-6 sm:py-8">
                <SharedCollectionSkeleton />
              </div>
            </div>
          }
        >
          <SharedCategoryView />
        </Suspense>
      ) : isNotFoundRoute ? (
        <main
          data-testid="not-found-page"
          className="flex-1 min-h-screen flex items-center justify-center p-6 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
        >
          <div className="max-w-md w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl p-7 text-center space-y-4">
            <div className="inline-flex items-center justify-center px-3 py-1 rounded-full text-xs font-extrabold tracking-wider uppercase bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-300">
              404 — Page Not Found
            </div>
            <h1 className="text-xl font-extrabold tracking-tight">
              We couldn&apos;t find that page
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              The link you opened may have moved or no longer exists. Browse our latest collections on the storefront.
            </p>
            <button
              type="button"
              onClick={() => {
                try {
                  window.history.pushState({}, '', '/');
                  setIsNotFoundRoute(false);
                  window.dispatchEvent(new PopStateEvent('popstate'));
                } catch {
                  window.location.href = '/';
                }
              }}
              className="w-full py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-200 text-white dark:text-slate-900 text-xs sm:text-sm font-bold cursor-pointer transition-colors"
            >
              Browse Storefront
            </button>
          </div>
        </main>
      ) : !authChecked && currentScreen === 'store' ? (
        <StorefrontPageSkeleton withHeader />
      ) : currentScreen === 'welcome' || !isPortalAllowed ? (
        <WelcomeScreen />
      ) : (() => {
        const customerDecor =
          activePortal === 'customer' && isCustomerAuthenticated
            ? resolvePageDecor(settings)
            : null;
        const tsukuyomiApplied =
          tsukuyomiSurfaceActive && activePortal === 'customer' && isCustomerAuthenticated;
        const baryonApplied =
          baryonSurfaceActive && activePortal === 'customer' && isCustomerAuthenticated;
        const jiraiyaApplied =
          jiraiyaSurfaceActive && activePortal === 'customer' && isCustomerAuthenticated;
        const hinataApplied =
          hinataSurfaceActive && activePortal === 'customer' && isCustomerAuthenticated;
        const shadowMonarchApplied =
          shadowMonarchSurfaceActive && activePortal === 'customer' && isCustomerAuthenticated;
        const saitamaApplied =
          saitamaSurfaceActive && activePortal === 'customer' && isCustomerAuthenticated;
        const settledWorldStyle: WorldSensoryStyle | null = tsukuyomiApplied
          ? 'tsukuyomi'
          : baryonApplied
          ? 'baryon'
          : jiraiyaApplied
          ? 'jiraiya'
          : hinataApplied
          ? 'hinata'
          : shadowMonarchApplied
          ? 'shadow-monarch'
          : saitamaApplied
          ? 'saitama'
          : null;
        const worldRealmApplied = settledWorldStyle !== null && settledWorldStyle !== 'saitama';
        const customerEffDark = Boolean(
          worldRealmApplied || customerDecor?.forceDark || settings.theme === 'dark'
        );

        return (
          <div
            id="np-app-shell"
            className={`flex-1 flex flex-col ${
              customerDecor?.forceDark || worldRealmApplied ? 'dark' : ''
            } ${tsukuyomiApplied ? 'np-tsukuyomi-active' : ''} ${
              baryonApplied ? 'np-baryon-active' : ''
            } ${jiraiyaApplied ? 'np-jiraiya-active' : ''} ${
              jiraiyaDoorActive ? 'np-jiraiya-door-active' : ''
            } ${hinataApplied ? 'np-hinata-active' : ''} ${
              shadowMonarchApplied ? 'np-shadow-monarch-active' : ''
            } ${saitamaApplied ? 'np-saitama-active' : ''}`}
          >
            <Suspense fallback={<HeaderSkeleton />}>
              <StoreHeader />
            </Suspense>
            {/* Active Portal Views: Customer, Owner, Customer Service */}
            {activePortal === 'customer' && isCustomerAuthenticated && customerDecor && (
              <main
                className={`relative flex-1 flex flex-col transition-colors ${
                  worldRealmApplied
                    ? 'bg-transparent text-slate-100'
                    : customerDecor.forceDark
                    ? 'bg-[#09090f] text-slate-100'
                    : 'bg-[#f8fafc] dark:bg-[#111827]'
                }`}
                style={
                  !worldRealmApplied && customerDecor.active
                    ? {
                        backgroundImage: customerEffDark
                          ? customerDecor.theme.pageBgDark
                          : customerDecor.theme.pageBgLight,
                      }
                    : undefined
                }
              >
                <PageDecorAtmosphere
                  theme={customerDecor.theme}
                  active={customerDecor.active && !worldRealmApplied}
                  effectLevel={customerDecor.effectLevel}
                  variant="fixed"
                />
                {worldFxAllowed && (
                  <ChunkErrorBoundary silent storageKey="np_world_fx_chunk_reload">
                    <Suspense fallback={null}>
                      {activePackWorld === 'tsukuyomi' && (
                        <TsukuyomiWorldOverlay
                          isCustomerShop={isCustomerShopMounted}
                          columns={productGridColumns}
                          customGridPackId={settings?.customGridPackId}
                          accountAnimationsEnabled={accountAnimationsEnabled}
                          accountMusicEnabled={accountMusicEnabled}
                          animationsDisabled={pageTransitionsRemoved}
                          isDrawerOpen={isSlideMenuOpen}
                          onRealmSurfaceChange={setTsukuyomiSurfaceActive}
                        />
                      )}
                      {activePackWorld === 'baryon' && (
                        <BaryonWorldOverlay
                          isCustomerShop={isCustomerShopMounted}
                          columns={productGridColumns}
                          customGridPackId={settings?.customGridPackId}
                          accountAnimationsEnabled={accountAnimationsEnabled}
                          accountMusicEnabled={accountMusicEnabled}
                          animationsDisabled={pageTransitionsRemoved}
                          isDrawerOpen={isSlideMenuOpen}
                          onRealmSurfaceChange={setBaryonSurfaceActive}
                        />
                      )}
                      {activePackWorld === 'jiraiya' && (
                        <JiraiyaWorldOverlay
                          isCustomerShop={isCustomerShopMounted}
                          columns={productGridColumns}
                          customGridPackId={settings?.customGridPackId}
                          accountAnimationsEnabled={accountAnimationsEnabled}
                          accountMusicEnabled={accountMusicEnabled}
                          animationsDisabled={pageTransitionsRemoved}
                          isDrawerOpen={isSlideMenuOpen}
                          onRealmSurfaceChange={setJiraiyaSurfaceActive}
                          onDoorActiveChange={setJiraiyaDoorActive}
                        />
                      )}
                      {activePackWorld === 'hinata' && (
                        <HinataWorldOverlay
                          isCustomerShop={isCustomerShopMounted}
                          columns={productGridColumns}
                          customGridPackId={settings?.customGridPackId}
                          accountAnimationsEnabled={accountAnimationsEnabled}
                          accountMusicEnabled={accountMusicEnabled}
                          animationsDisabled={pageTransitionsRemoved}
                          isDrawerOpen={isSlideMenuOpen}
                          onRealmSurfaceChange={setHinataSurfaceActive}
                        />
                      )}
                      {activePackWorld === 'shadow-monarch' && (
                        <ShadowMonarchWorldOverlay
                          isCustomerShop={isCustomerShopMounted}
                          columns={productGridColumns}
                          customGridPackId={settings?.customGridPackId}
                          accountAnimationsEnabled={accountAnimationsEnabled}
                          accountMusicEnabled={accountMusicEnabled}
                          animationsDisabled={pageTransitionsRemoved}
                          isDrawerOpen={isSlideMenuOpen}
                          onRealmSurfaceChange={setShadowMonarchSurfaceActive}
                        />
                      )}
                      {activePackWorld === 'saitama' && (
                        <SaitamaWorldOverlay
                          isCustomerShop={isCustomerShopMounted}
                          columns={productGridColumns}
                          customGridPackId={settings?.customGridPackId}
                          accountAnimationsEnabled={accountAnimationsEnabled}
                          accountMusicEnabled={accountMusicEnabled}
                          animationsDisabled={pageTransitionsRemoved}
                          isDrawerOpen={isSlideMenuOpen}
                          onRealmSurfaceChange={setSaitamaSurfaceActive}
                        />
                      )}
                      {settledWorldStyle !== null && (
                        <WorldAmbientStage
                          activeWorld={settledWorldStyle}
                          enabled={worldFxAllowed}
                        />
                      )}
                      <WorldBlastStage
                        enabled={worldFxAllowed}
                        activeWorld={activePackWorld}
                      />
                    </Suspense>
                  </ChunkErrorBoundary>
                )}
                <div
                  data-tsukuyomi-shake-target="true"
                  className="relative z-10 flex-1 flex flex-col"
                >
                  <Suspense fallback={<PortalLoadingFallback />}>
                    <ProductCatalog />
                  </Suspense>
                </div>
              </main>
            )}

          {activePortal === 'owner' && isOwnerLoggedIn && (
            <main className="flex-1 bg-[#f4f6f9] dark:bg-[#090d16] flex flex-col">
              <Suspense fallback={<OwnerHubSkeleton />}>
                <OwnerHubPortal />
              </Suspense>
            </main>
          )}

          {activePortal === 'service' && isServiceLoggedIn && (
            <main className="flex-1 bg-slate-100 dark:bg-slate-950 flex flex-col">
              <Suspense fallback={<OrdersHubSkeleton />}>
                <CustomerServicePortal />
              </Suspense>
            </main>
          )}
        </div>
        );
      })()}

      {/* Global Modals (lazy-loaded on demand to eliminate startup HTTP waterfalls) */}
      {isOwnerLoggedIn && (
        <Suspense fallback={null}>
          <SquareCropHost />
        </Suspense>
      )}
      <LocateLinkOpener />
      {hasPayReturn && (
        <Suspense fallback={null}>
          <PayReturnNotice />
        </Suspense>
      )}
      {isCustomerAuthOpen && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading sign in" />}>
          <CustomerAuthModal />
        </Suspense>
      )}
      {needsCustomerSetup && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading account setup" />}>
          <CustomerSetupGate />
        </Suspense>
      )}
      {isOwnerAuthOpen && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading owner sign in" />}>
          <OwnerAuthModal />
        </Suspense>
      )}
      {orderTargetItem && isCustomerAuthenticated && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading order confirmation" />}>
          <OrderConfirmModal />
        </Suspense>
      )}
      {isOrderManagerOpen && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading order manager" />}>
          <OrderManagementModal />
        </Suspense>
      )}
      {isCustomerOrdersOpen && currentScreen === 'store' && activePortal === 'customer' && isCustomerAuthenticated && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading your orders" />}>
          <CustomerOrdersModal />
        </Suspense>
      )}
      {zoomedImage && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading product preview" />}>
          <ImageZoomModal />
        </Suspense>
      )}
      {currentScreen === 'store' && isPortalAllowed && !isProductRoute && !isCategoryRoute && (
        <Suspense fallback={null}>
          <SlideMenuDrawer />
        </Suspense>
      )}
      {isEditProfileOpen && currentScreen === 'store' && ((activePortal === 'owner' && isOwnerLoggedIn) || (activePortal === 'customer' && isCustomerAuthenticated)) && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading profile settings" />}>
          <EditProfileModal />
        </Suspense>
      )}
      {editingItem && isOwnerLoggedIn && activePortal === 'owner' && currentScreen === 'store' && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading product editor" />}>
          <EditProductModal />
        </Suspense>
      )}
      {pendingDeleteProduct && isOwnerLoggedIn && activePortal === 'owner' && currentScreen === 'store' && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading confirmation" />}>
          <DeleteConfirmModal />
        </Suspense>
      )}
      {isAddProductOpen && isOwnerLoggedIn && activePortal === 'owner' && currentScreen === 'store' && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading product uploader" />}>
          <AddProductModal />
        </Suspense>
      )}
      {isAddGroupOpen && isOwnerLoggedIn && activePortal === 'owner' && currentScreen === 'store' && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading group uploader" />}>
          <AddGroupProductModal />
        </Suspense>
      )}
      {floatingGroup && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading product group" />}>
          <GroupFloatingModal />
        </Suspense>
      )}
      {isServiceAuthOpen && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading manager sign in" />}>
          <ServiceAuthModal />
        </Suspense>
      )}
      {currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn && (
        <ChunkErrorBoundary silent storageKey="np_staff_chunk_reload">
          <Suspense fallback={null}>
            <StaffModals />
          </Suspense>
        </ChunkErrorBoundary>
      )}
      {currentScreen === 'store' && activePortal === 'customer' && isCustomerAuthenticated && !settings.hideChatbot && (
        <Suspense fallback={null}>
          <ChatbotWidget />
        </Suspense>
      )}
      {isCustomerChatOpen && currentScreen === 'store' && activePortal === 'customer' && isCustomerAuthenticated && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading messages" />}>
          <CustomerDirectChatModal />
        </Suspense>
      )}
      {isManagerChatOpen && currentScreen === 'store' && ((activePortal === 'owner' && isOwnerLoggedIn) || (activePortal === 'service' && isServiceLoggedIn)) && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading message box" />}>
          <ManagerMessageBoxModal />
        </Suspense>
      )}
      {activeGuideVariant && (
        <Suspense fallback={<ModalLoadingSkeleton label="Loading guide video" />}>
          <GuideVideoModal
            key={activeGuideVariant}
            guide={activeGuideVariant === 'owner' ? OWNER_GUIDE_VIDEO : CUSTOMER_GUIDE_VIDEO}
            onClose={() => setActiveGuideVariant(null)}
          />
        </Suspense>
      )}
      <MobileStickyBagBar hidden={isModalActive} />
      <FlyToBagLayer />
    </div>
  );
};

export default function App() {
  React.useEffect(() => {
    return smartAgent.start();
  }, []);

  return (
    <ChunkErrorBoundary storageKey="np_app_chunk_reload">
      <StoreProvider>
        <StoreRoot />
      </StoreProvider>
    </ChunkErrorBoundary>
  );
}
