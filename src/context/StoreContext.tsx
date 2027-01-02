import { flushSync } from 'react-dom';
import { usePersistedState, clearViewState } from '../utils/viewState';
import { isExpired as isOrderExpired, isHiddenFromStaff } from '../server/orderExpiry';
import React, { createContext, useContext, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { getClientSessionToken, setClientSessionToken } from '../utils/authSessionToken';
import { clampGridColumns, type GridColumnCount } from '../utils/galleryPinchMath';
import { stopGridAudioIfLoaded } from '../utils/worldFxBridge';
import { addManyToBag, setShoppingBagScope } from '../utils/shoppingBag';
import {
  dequeuePendingOrders,
  getPendingOrderOutboxSnapshot,
  mergeOrdersWithPendingOutbox,
  recordPendingOrderSyncFailure,
  safeWriteLocalStorage,
  setPendingOrderOutboxScope
} from '../utils/pendingOrderQueue';
import {
  ApparelCategory,
  CustomerOrder,
  CustomerPreferences,
  CustomerProfile,
  GenderMode,
  OrderItem,
  ProductGroup,
  ProductItem,
  StoreSettings,
  StorePortal,
  CustomCategoryTile,
  ZoomedImageState,
  OrderStatus,
  DirectChatChannel,
  DirectChatThread,
  PromoDiscountType
} from '../types/store';
import { INITIAL_STORE_SETTINGS } from '../data/initialCatalog';
import { INITIAL_SAMPLE_ORDERS } from '../data/initialOrders';
import { itemCategoryId, normalizeLegacyCategory, inferSubcategory, canonicalSubcategory, autoGroupName, resolveCategories, setActiveCategories, visibleCategories, categoriesToTree, sanitizeCategoryTree, newCategoryId, newSubcategoryId, getCategoryById } from '../data/categories';
import type { ResolvedCategory } from '../data/categories';
import { normalizeGender, isValidGender } from '../utils/gender';
import { migrateLegacySides, hasBack, withoutBackAt, sanitizeExtraAngles, withoutAnglesAt } from '../utils/sides';
import type { SmartSizeChartInput } from '../utils/sizeChart';
import type { GeminiSizeChartInference } from '../services/sizeChartAiService';
import { computePrice } from '../utils/pricing';
import type { PriceInfo } from '../utils/pricing';
import { assignProductCodes, isValidProductCode, normalizeCodeQuery } from '../utils/productCode';
import { assignProductSlugs } from '../utils/productSlug';
import { buildAnimationOverrideCss } from '../utils/animations';
import {
  installHiddenAnimationGuardian,
  type AnimationSettingsSnapshot,
  type HiddenAnimationGuardianController
} from '../utils/animationGuardian';
import { queueOrderNotification, setNotificationBrand, playNotificationChime } from '../utils/orderNotifications';
import { isPreviewProxyHost, isRateLimited, rateLimitRemainingMs, noteRateLimit, noteProxyRateLimit, clearRateLimit } from '../utils/rateLimitBackoff';
import type {
  InboxMessage,
  SizeChartAiStatus,
  BlacklistedSessionNotice,
  AppliedPromoSummary,
  PromoCheckResponse,
  OwnerApprovalPending,
  CategoryResult,
  StoreContextType
} from './storeTypes';
import {
  STORAGE_KEYS,
  DEFAULT_FALLBACK_IMAGE,
  DEFAULT_TEST_CUSTOMER,
  SAMPLE_ORDER_IDS,
  TWENTY_FOUR_HOURS_MS,
  sanitizeProductGroups,
  sanitizeOrders,
  isOrderExpired24Hours,
  isOrderGone
} from './storeSanitizers';
import {
  createCatalogActions,
  preloadOwnerSizeChart,
  type SizeChartInferenceTask
} from './storeCatalogActions';
import { createCategoryActions } from './storeCategoryActions';
import { createAuthActions } from './storeAuthActions';
import { createOrderActions } from './storeOrderActions';
import { createDirectChatActions } from './storeDirectChatActions';
import { getBootData } from '../utils/bootData';

export type {
  InboxMessage,
  SizeChartAiStatus,
  BlacklistedSessionNotice,
  AppliedPromoSummary,
  PromoCheckResponse,
  OwnerApprovalPending,
  CategoryResult,
  StoreContextType
};
export {
  DEFAULT_TEST_CUSTOMER,
  TWENTY_FOUR_HOURS_MS,
  isOrderExpired24Hours,
  isOrderGone
};

const CLIENT_TAB_ID = `tab_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;

export const StoreContext = createContext<StoreContextType | undefined>(undefined);

// Shared between the live-update link and the backup 4-second check
const liveLink = { open: false, lastPoll: 0 };

export const StoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const bootData = getBootData();

  // Settings (prefer authoritative server-injected settings so deleted private keys from a prior staff session in localStorage never leak back)
  const [settings, setSettings] = useState<StoreSettings>(() => {
    try {
      if (bootData?.settings && typeof bootData.settings === 'object') {
        const mergedBoot = {
          ...INITIAL_STORE_SETTINGS,
          ...bootData.settings
        };
        return {
          ...mergedBoot,
          logoUrl: mergedBoot.logoUrl && String(mergedBoot.logoUrl).trim() ? mergedBoot.logoUrl : undefined,
          homeBannerUrl: mergedBoot.homeBannerUrl && String(mergedBoot.homeBannerUrl).trim() ? mergedBoot.homeBannerUrl : undefined
        };
      }
      const saved = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      const localParsed = saved ? JSON.parse(saved) : null;
      const merged = {
        ...INITIAL_STORE_SETTINGS,
        ...(localParsed && typeof localParsed === 'object' ? localParsed : {})
      };
      return {
        ...merged,
        logoUrl: merged.logoUrl && String(merged.logoUrl).trim() ? merged.logoUrl : undefined,
        homeBannerUrl: merged.homeBannerUrl && String(merged.homeBannerUrl).trim() ? merged.homeBannerUrl : undefined
      };
    } catch {
      return bootData?.settings ? { ...INITIAL_STORE_SETTINGS, ...bootData.settings } : INITIAL_STORE_SETTINGS;
    }
  });

  // Staging & Catalog Groups (hydrate immediately from HTML boot payload when available so products paint at 0ms)
  const [publishedGroups, setPublishedGroups] = useState<ProductGroup[]>(() => {
    try {
      if (Array.isArray(bootData?.groups)) {
        return sanitizeProductGroups(bootData.groups);
      }
      const saved = localStorage.getItem(STORAGE_KEYS.GROUPS);
      if (saved !== null) {
        const parsed = sanitizeProductGroups(JSON.parse(saved));
        return parsed; // the catalog belongs to the owner: nothing is ever added back
      }
      return [];
    } catch {
      return [];
    }
  });

  const [groups, setGroups] = useState<ProductGroup[]>(() => {
    try {
      const ownerSessionHint = localStorage.getItem(STORAGE_KEYS.OWNER_SESSION) === 'true';
      if (ownerSessionHint) {
        const saved = localStorage.getItem(STORAGE_KEYS.STAGED_GROUPS);
        if (saved !== null) {
          const parsedStaged = sanitizeProductGroups(JSON.parse(saved));
          const savedPub = localStorage.getItem(STORAGE_KEYS.GROUPS);
          // Preserve genuine owner staged drafts if local staged differs from local published; otherwise use freshest server boot catalog
          if (savedPub !== null && saved !== savedPub && parsedStaged.length > 0) {
            return parsedStaged;
          }
        }
      }
      return publishedGroups;
    } catch {
      return publishedGroups;
    }
  });
  const groupsRef = useRef<ProductGroup[]>(groups);
  groupsRef.current = groups;

  const [sizeChartAiStatus, setSizeChartAiStatus] = useState<SizeChartAiStatus>({
    pendingCount: 0,
    lastInferred: null
  });

  const [hasStagedChanges, setHasStagedChanges] = useState<boolean>(false);

  // Check if staged != published (persist STAGED_GROUPS only while an owner session is active)
  useEffect(() => {
    const isDifferent = JSON.stringify(groups) !== JSON.stringify(publishedGroups);
    setHasStagedChanges(isDifferent);
    try {
      if (localStorage.getItem(STORAGE_KEYS.OWNER_SESSION) === 'true') {
        localStorage.setItem(STORAGE_KEYS.STAGED_GROUPS, JSON.stringify(groups));
      }
    } catch (e) {
      console.warn("Storage quota exceeded", e);
    }
  }, [groups, publishedGroups]);

  // Real-time & Cross-tab Synchronization: ensures Owner Hub and Customer Hub always reflect live catalog state
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === STORAGE_KEYS.GROUPS || e.key === STORAGE_KEYS.STAGED_GROUPS) {
        if (e.newValue) {
          try {
            const parsed = sanitizeProductGroups(JSON.parse(e.newValue));
            setGroups(parsed);
            setPublishedGroups(parsed);
            setHasStagedChanges(false);
          } catch (err) {
            console.error("Storage event sync error:", err);
          }
        }
      }
    };

    const handleCustomSync = (e: Event) => {
      const customEvt = e as CustomEvent<{ groups: ProductGroup[] }>;
      if (customEvt.detail?.groups) {
        setGroups(customEvt.detail.groups);
        setPublishedGroups(customEvt.detail.groups);
        setHasStagedChanges(false);
      }
    };

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('np_catalog_sync', handleCustomSync);
    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('np_catalog_sync', handleCustomSync);
    };
  }, []);

  // Dark Mode Theme
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.THEME);
      if (saved) return saved === 'dark';
      return settings.theme === 'dark';
    } catch {
      return false;
    }
  });

  const themeTransitionTimerRef = useRef<number | null>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDarkMode);
    const metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.content = isDarkMode ? '#0a0f18' : '#f8fafc';
    }
    try {
      localStorage.setItem(STORAGE_KEYS.THEME, isDarkMode ? 'dark' : 'light');
    } catch { /* storage blocked: the switch still works for this visit */ }
  }, [isDarkMode]);

  useEffect(() => {
    return () => {
      if (themeTransitionTimerRef.current !== null) {
        window.clearTimeout(themeTransitionTimerRef.current);
      }
      document.documentElement.classList.remove('theme-transitioning');
    };
  }, []);

  const animationsRemoved = Boolean(settings.removeAnimation);
  const removedAnims = settings.removedAnimations || {};
  const disabledAnimClasses = settings.disabledAnimationClasses || {};
  const disabledAnimClassesKey = useMemo(() => Object.keys(disabledAnimClasses).filter((k) => disabledAnimClasses[k]).sort().join(','), [disabledAnimClasses]);
  const latestAnimSnapshotRef = useRef<AnimationSettingsSnapshot>({
    removeAnimation: animationsRemoved,
    removedAnimations: removedAnims,
    disabledAnimationClasses: disabledAnimClasses
  });
  latestAnimSnapshotRef.current = {
    removeAnimation: animationsRemoved,
    removedAnimations: removedAnims,
    disabledAnimationClasses: disabledAnimClasses
  };
  const animGuardianRef = useRef<HiddenAnimationGuardianController | null>(null);

  useEffect(() => {
    const guardian = installHiddenAnimationGuardian(() => latestAnimSnapshotRef.current);
    animGuardianRef.current = guardian;
    return () => {
      guardian.destroy();
      if (animGuardianRef.current === guardian) {
        animGuardianRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement.classList;
    root.toggle('np-no-animations', animationsRemoved);
    root.toggle('np-no-anim-shop-board', !animationsRemoved && Boolean(removedAnims.shopNameBoard));
    root.toggle('np-no-anim-welcome', !animationsRemoved && Boolean(removedAnims.welcomeScreen));
    root.toggle('np-no-anim-sale', !animationsRemoved && Boolean(removedAnims.saleEffects));
    root.toggle('np-no-anim-ui', !animationsRemoved && Boolean(removedAnims.cartAndAssistant));
    root.toggle('np-no-anim-transitions', !animationsRemoved && Boolean(removedAnims.pageTransitions));
    root.toggle('np-no-anim-order-celebration', !animationsRemoved && Boolean(removedAnims.orderCelebration));
    root.toggle('np-no-anim-fly-to-bag', !animationsRemoved && Boolean(removedAnims.flyToBag));
    root.toggle('np-no-anim-favourite-heart', !animationsRemoved && Boolean(removedAnims.favouriteHeartPop));
    root.toggle('np-no-anim-category-tabs', !animationsRemoved && Boolean(removedAnims.categoryTabSlide));
    root.toggle('np-no-anim-card-reveal', !animationsRemoved && Boolean(removedAnims.productCardReveal));
    root.toggle('np-no-anim-delivery-tracker', !animationsRemoved && Boolean(removedAnims.deliveryTrackerPulse));
    root.toggle('np-no-anim-product-autoflip', !animationsRemoved && Boolean(removedAnims.productAutoFlip));

    const styleId = 'np-anim-debug-overrides';
    const cssText = buildAnimationOverrideCss({
      removeAnimation: animationsRemoved,
      removedAnimations: removedAnims,
      disabledAnimationClasses: disabledAnimClasses
    });
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    if (cssText) {
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = styleId;
        document.head.appendChild(styleEl);
      }
      if (styleEl.textContent !== cssText) {
        styleEl.textContent = cssText;
      }
    } else if (styleEl) {
      styleEl.remove();
    }

    animGuardianRef.current?.syncSettings(latestAnimSnapshotRef.current);
  }, [
    animationsRemoved,
    removedAnims.shopNameBoard,
    removedAnims.welcomeScreen,
    removedAnims.saleEffects,
    removedAnims.cartAndAssistant,
    removedAnims.pageTransitions,
    removedAnims.orderCelebration,
    removedAnims.flyToBag,
    removedAnims.favouriteHeartPop,
    removedAnims.categoryTabSlide,
    removedAnims.productCardReveal,
    removedAnims.deliveryTrackerPulse,
    removedAnims.productAutoFlip,
    disabledAnimClassesKey
  ]);

  const toggleTheme = () => {
    // One cheap cross-fade of a picture of the page (the browser does it on the graphics chip) instead of
    // animating the colours of every element on the page, which is what made the switch slow and heavy.
    const root = document.documentElement;
    const next = !isDarkMode;
    const apply = () => {
      root.classList.toggle('dark', next); // paint the new colours right now, inside the transition
      flushSync(() => setIsDarkMode(next));
    };
    const start = (document as any).startViewTransition as undefined | ((cb: () => void) => { finished: Promise<unknown> });
    const calm = animationsRemoved || removedAnims.pageTransitions || (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (typeof start === 'function' && !calm) {
      try {
        const t = start.call(document, apply);
        root.classList.add('theme-vt');
        t.finished.catch(() => undefined).then(() => root.classList.remove('theme-vt'));
        return;
      } catch { /* fall through to the plain switch */ }
    }
    apply(); // older browsers: an instant switch (smooth enough, and light)
  };

  // Screen & Navigation
  // After a refresh the app returns to the screen (shop or a hub) the person was on; the server login check below decides if that is still allowed
  const [currentScreen, setCurrentScreen] = useState<'welcome' | 'store'>(() => {
    try { return localStorage.getItem('np_screen_v1') === 'store' ? 'store' : 'welcome'; } catch { return 'welcome'; }
  });
  const [authChecked, setAuthChecked] = useState(false); // true once the server has answered "who is signed in" (or could not be reached)
  const authNetworkFailed = useRef(false);
  const [gender, setGender] = usePersistedState<GenderMode>('shop_gender', 'men', (v) => ['men', 'women', 'unisex'].includes(String(v)));
  const [selectedCategory, setSelectedCategoryState] = usePersistedState<ApparelCategory | 'all'>('shop_cat', 'all', (v) => typeof v === 'string');
  const [selectedSubcategory, setSelectedSubcategory] = usePersistedState<string | 'all'>('shop_sub', 'all', (v) => typeof v === 'string');

  const setSelectedCategory = useCallback((cat: ApparelCategory | 'all') => {
    setSelectedCategoryState(cat);
    setSelectedSubcategory('all');
  }, [setSelectedCategoryState, setSelectedSubcategory]);

  const [searchQuery, setSearchQuery] = usePersistedState<string>('shop_q', '', (v) => typeof v === 'string');

  useEffect(() => {
    try {
      if (currentScreen === 'store') {
        localStorage.setItem('np_screen_v1', 'store');
      } else if (authChecked && !authNetworkFailed.current) {
        localStorage.removeItem('np_screen_v1');
        clearViewState(); // left on purpose (logout) or the login is gone
        setGender('men');
        setSelectedCategoryState('all');
        setSelectedSubcategory('all');
        setSearchQuery('');
      }
    } catch { /* ignore */ }
  }, [currentScreen, authChecked, setGender, setSelectedCategoryState, setSelectedSubcategory, setSearchQuery]);

  // Product Grid View Layout (1, 2, 3, 4 columns) — strictly scoped per signed-in customer account.
  // Never written to global shared keys and never applied to the public Home Page (WelcomeScreen / guestMode).
  const readCustomerScopedGridCols = (customerNumber: string | null | undefined): 1 | 2 | 3 | 4 | null => {
    const cleanNum = String(customerNumber || '').trim();
    if (!cleanNum) return null;
    try {
      const saved = parseInt(localStorage.getItem(`np_cust_cols_v1:${cleanNum}`) || '', 10);
      if (saved === 1 || saved === 2 || saved === 3 || saved === 4) return saved;
    } catch {}
    return null;
  };

  const [productGridColumns, setProductGridColumnsState] = useState<number>(() => {
    try {
      if (localStorage.getItem('np_screen_v1') !== 'store') return 4;
      const savedCustRaw = localStorage.getItem(STORAGE_KEYS.CURRENT_CUSTOMER);
      if (savedCustRaw) {
        const parsed = JSON.parse(savedCustRaw);
        const prefCols = Number(parsed?.preferences?.gridColumns);
        if (prefCols === 1 || prefCols === 2 || prefCols === 3 || prefCols === 4) return prefCols;
        const scoped = readCustomerScopedGridCols(parsed?.customerNumber);
        if (scoped) return scoped;
      }
    } catch {}
    return 4;
  });

  const gridColsSyncRef = useRef<{
    customerNumber: string;
    cols: 1 | 2 | 3 | 4;
    timer: number | null;
    inFlight: boolean;
  } | null>(null);
  const updateCustomerPrefsRef = useRef<
    ((prefs: Partial<CustomerPreferences>) => Promise<{ ok: boolean; error?: string }>) | null
  >(null);

  const setProductGridColumns = useCallback((cols: number) => {
    const valid: 1 | 2 | 3 | 4 =
      cols === 1 || cols === 2 || cols === 3 || cols === 4 ? cols : 4;
    const L = liveRef.current;
    // Public Home Page (welcome screen) has its own independent guest grid state and must never mutate account grid state
    if (!L || L.currentScreen !== 'store') return;

    const isStaff = Boolean(L.isOwnerLoggedIn || L.isServiceLoggedIn);
    if (isStaff) {
      setProductGridColumnsState(valid);
      try {
        localStorage.setItem('np_staff_cols_v1', String(valid));
      } catch {}
      return;
    }

    const custNum =
      L.customerSessionOk && L.currentCustomer?.customerNumber
        ? String(L.currentCustomer.customerNumber)
        : '';
    if (!custNum) return;

    setProductGridColumnsState(valid);
    try {
      localStorage.setItem(`np_cust_cols_v1:${custNum}`, String(valid));
    } catch {}

    // Debounce server persistence so rapid taps or continuous pinch gestures send one clean per-account update
    if (gridColsSyncRef.current?.timer != null) {
      window.clearTimeout(gridColsSyncRef.current.timer);
    }
    const timer = window.setTimeout(() => {
      const pending = gridColsSyncRef.current;
      if (!pending || pending.customerNumber !== custNum || pending.cols !== valid) return;
      pending.timer = null;
      pending.inFlight = true;
      void updateCustomerPrefsRef.current?.({ gridColumns: valid }).finally(() => {
        if (
          gridColsSyncRef.current &&
          gridColsSyncRef.current.customerNumber === custNum &&
          gridColsSyncRef.current.cols === valid &&
          gridColsSyncRef.current.timer === null
        ) {
          gridColsSyncRef.current = null;
        }
      });
    }, 220);

    gridColsSyncRef.current = {
      customerNumber: custNum,
      cols: valid,
      timer,
      inFlight: false
    };
  }, []);

  // Manager Hub Order Grid Columns (1..4, persisted on this device)
  const [managerGridColumns, setManagerGridColumnsState] = useState<GridColumnCount>(() => {
    try {
      const v = parseInt(localStorage.getItem('np_mgr_cols_v2') || '', 10);
      if (v >= 1 && v <= 4) return clampGridColumns(v);
    } catch {}
    const w = typeof window !== 'undefined' ? window.innerWidth : 1280;
    return w >= 1280 ? 3 : w >= 1024 ? 2 : 1;
  });

  const setManagerGridColumns = useCallback((nextCols: number) => {
    const valid = clampGridColumns(nextCols);
    setManagerGridColumnsState(valid);
    try {
      localStorage.setItem('np_mgr_cols_v2', String(valid));
    } catch {}
  }, []);

  // Modals & UI Triggers
  const [zoomedImage, setZoomedImage] = useState<ZoomedImageState | null>(null);
  const [orderTargetItem, setOrderTargetItem] = useState<ProductItem | null>(null);
  const [cartPulseCount, setCartPulseCount] = useState(0);
  const [editingItem, setEditingItem] = useState<ProductItem | null>(null);
  const [isOrderManagerOpen, setIsOrderManagerOpen] = useState(false);
  const [isStoreCustomizerOpen, setIsStoreCustomizerOpen] = useState(false);
  const [isCustomerAuthOpen, setIsCustomerAuthOpen] = useState(false);
  const [isOwnerAuthOpen, setIsOwnerAuthOpen] = useState(false);
  const [isSlideMenuOpen, setIsSlideMenuOpen] = useState(false);
  const [isOwnerProfileOpen, setIsOwnerProfileOpen] = useState(false);
  const [isEditProfileOpen, setIsEditProfileOpen] = useState(false);
  const [isCustomerOrdersOpen, setIsCustomerOrdersOpen] = useState(false);
  const [isAddProductOpen, setIsAddProductOpen] = useState(false);
  const [productDraft, setProductDraft] = useState<{
    name?: string;
    price?: number;
    category?: ApparelCategory;
    subcategory?: string;
    gender?: GenderMode;
    availableSizes?: string[];
  } | null>(null);
  const [isAddGroupOpen, setIsAddGroupOpen] = useState(false);
  const [floatingGroup, setFloatingGroup] = useState<ProductGroup | null>(null);
  const [uploadCategory, setUploadCategory] = useState<ApparelCategory>('men');
  const [pendingDeleteProduct, setPendingDeleteProduct] = useState<ProductItem | null>(null);
  const [isServiceAuthOpen, setIsServiceAuthOpen] = useState(false);
  const [isManageTitlesOpen, setIsManageTitlesOpen] = useState(false);
  const [isCategorySaleOpen, setIsCategorySaleOpen] = useState(false);
  const [isDataResetModalOpen, setIsDataResetModalOpen] = useState(false);
  const [isPromoCodesOpen, setIsPromoCodesOpen] = useState(false);

  // Active Portal: customer | owner | service
  const [activePortal, setActivePortal] = useState<StorePortal>(() => {
    try {
      const saved = localStorage.getItem('np_active_portal_v1');
      if (saved === 'owner' || saved === 'service') return saved as StorePortal;
      return 'customer';
    } catch {
      return 'customer';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('np_active_portal_v1', activePortal);
    } catch (e) {
      console.warn('Failed to save active portal', e);
    }
  }, [activePortal]);

  // Customer Management
  // Becomes true ONLY when the server confirms a customer session (login, sign-up, or the session check below)
  const [customerSessionOk, setCustomerSessionOk] = useState<boolean>(false);
  const [currentCustomer, setCurrentCustomer] = useState<CustomerProfile | null>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.CURRENT_CUSTOMER);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const [savedCustomers, setSavedCustomers] = useState<CustomerProfile[]>(() => {
    try {
      const existing = localStorage.getItem(STORAGE_KEYS.CUSTOMERS_LIST);
      return existing ? JSON.parse(existing) : [];
    } catch {
      return [];
    }
  });

  const shouldKeepSessionStorageToken = (): boolean => {
    try {
      if (typeof window !== 'undefined' && window.self !== window.top) return true;
      return sessionStorage.getItem('__seeded') === '1';
    } catch {
      return true;
    }
  };

  const persistSessionTokenFallback = (tok: string) => {
    try {
      if (tok && shouldKeepSessionStorageToken()) {
        sessionStorage.setItem('np_session_token', tok);
      } else {
        sessionStorage.removeItem('np_session_token');
      }
    } catch {}
  };

  const [sessionToken, setSessionTokenState] = useState<string>(() => {
    try {
      const existing = sessionStorage.getItem('np_session_token') || '';
      if (existing && !shouldKeepSessionStorageToken()) {
        sessionStorage.removeItem('np_session_token');
      }
      setClientSessionToken(existing);
      return existing;
    } catch {
      return '';
    }
  });

  const setSessionToken = useCallback((tok: string) => {
    const clean = String(tok || '').trim();
    setClientSessionToken(clean);
    setSessionTokenState(clean);
  }, []);

  useEffect(() => {
    setClientSessionToken(sessionToken);
  }, [sessionToken]);

  // Server-verified authentication state (Phase 1: Never trust localStorage alone as proof of authentication)
  const [isOwnerLoggedIn, setIsOwnerLoggedIn] = useState<boolean>(false);
  // set when this device was signed out because the same login signed in on too many other devices
  const [sessionReplaced, setSessionReplaced] = useState<boolean>(false);
  // set when the customer account/phone/email was blacklisted (either revoked active session or blocked login attempt)
  const [sessionBlacklisted, setSessionBlacklisted] = useState<BlacklistedSessionNotice | null>(null);
  const [isServiceLoggedIn, setIsServiceLoggedIn] = useState<boolean>(false);

  const REPLACED_ACK_KEY = 'np_replaced_ack_v1';
  const replacedAckRef = useRef<boolean>((() => {
    try { return localStorage.getItem(REPLACED_ACK_KEY) === '1'; } catch { return false; }
  })());
  const sessionBlacklistedAckRef = useRef<boolean>(false);
  const intentionalLogoutRef = useRef<boolean>(false);

  const clearAuthNoticeAcks = () => {
    replacedAckRef.current = false;
    sessionBlacklistedAckRef.current = false;
    intentionalLogoutRef.current = false;
    if (syncRef.current) syncRef.current.orderPushAuthHalted = false;
    setSessionReplaced(false);
    try { localStorage.removeItem(REPLACED_ACK_KEY); } catch {}
  };

  const triggerSessionReplacedOnce = () => {
    if (intentionalLogoutRef.current || replacedAckRef.current) return;
    try {
      if (localStorage.getItem(REPLACED_ACK_KEY) === '1') {
        replacedAckRef.current = true;
        return;
      }
      localStorage.setItem(REPLACED_ACK_KEY, '1');
    } catch {}
    replacedAckRef.current = true;
    setSessionReplaced(true);
  };

  const triggerSessionBlacklistedNotice = (notice: BlacklistedSessionNotice) => {
    if (notice.attemptedVia === 'session') {
      if (intentionalLogoutRef.current || sessionBlacklistedAckRef.current) return;
      sessionBlacklistedAckRef.current = true;
    }
    setSessionBlacklisted(notice);
  };

  const markLogoutNoticeGuard = () => {
    intentionalLogoutRef.current = true;
    replacedAckRef.current = true;
    sessionBlacklistedAckRef.current = true;
    setSessionReplaced(false);
    try { localStorage.setItem(REPLACED_ACK_KEY, '1'); } catch {}
  };

  // Reconcile server-side session on mount (HttpOnly cookie or sessionToken)
  useEffect(() => {
    let cancelled = false;
    const verifySession = async (attempt = 0): Promise<void> => {
      if (isRateLimited()) {
        if (!cancelled) { authNetworkFailed.current = true; setAuthChecked(true); }
        return;
      }
      try {
        const headers: Record<string, string> = {};
        const tok = getClientSessionToken() || sessionToken;
        if (tok) headers['Authorization'] = `Bearer ${tok}`;
        const res = await fetch('/api/auth/session', { headers, credentials: 'include' });
        if (res.status === 429) {
          noteRateLimit(res);
          if (!cancelled) { authNetworkFailed.current = true; setAuthChecked(true); }
          return;
        }
        if (res.status === 403) {
          const d = await res.json().catch(() => null);
          if (!cancelled && d?.blacklisted === true) {
            triggerSessionBlacklistedNotice({
              reason: typeof d.blacklistReason === 'string' ? d.blacklistReason : '',
              message: typeof d.error === 'string' ? d.error : undefined,
              attemptedVia: 'session'
            });
            setCustomerSessionOk(false);
            setIsOwnerLoggedIn(false);
            setIsServiceLoggedIn(false);
            setActivePortal('customer');
            setCurrentCustomer(null);
            setSessionToken('');
            try {
              sessionStorage.removeItem('np_session_token');
              localStorage.removeItem(STORAGE_KEYS.CURRENT_CUSTOMER);
              localStorage.removeItem(STORAGE_KEYS.OWNER_SESSION);
              localStorage.removeItem('np_active_portal_v1');
            } catch {}
            setCurrentScreen('welcome');
          }
          if (!cancelled) { authNetworkFailed.current = false; setAuthChecked(true); }
          return;
        }
        if (res.status >= 500) throw new Error('server not ready');
        if (res.ok) {
          clearRateLimit();
          const d = await res.json();
          if (cancelled) return;
          if (d.authenticated && d.session) {
            if (d.session.role === 'owner') {
              clearAuthNoticeAcks();
              setIsOwnerLoggedIn(true);
              // the server keeps the owner ID private, but it tells the signed-in owner what it is (local-only, never triggers PUT /api/settings)
              if (d.session.userId) {
                const uid = String(d.session.userId);
                setSettings((prev) => {
                  if (prev.ownerId === uid) return prev;
                  const next = { ...prev, ownerId: uid };
                  liveRef.current.settings = next;
                  try {
                    const snap = JSON.stringify(next);
                    if (syncRef.current.settingsJson) syncRef.current.settingsJson = snap;
                    localStorage.setItem(STORAGE_KEYS.SETTINGS, snap);
                  } catch { /* ignore */ }
                  return next;
                });
              }
            } else if (d.session.role === 'service') {
              clearAuthNoticeAcks();
              setIsServiceLoggedIn(true);
            } else if (d.session.role === 'customer' && (d.customer || d.user)) {
              const verifiedCustomer = d.customer || d.user;
              if (verifiedCustomer.blacklisted) {
                triggerSessionBlacklistedNotice({
                  reason: typeof verifiedCustomer.blacklistReason === 'string' ? verifiedCustomer.blacklistReason : '',
                  attemptedVia: 'session'
                });
                setCustomerSessionOk(false);
                setCurrentCustomer(null);
                setSessionToken('');
                try {
                  sessionStorage.removeItem('np_session_token');
                  localStorage.removeItem(STORAGE_KEYS.CURRENT_CUSTOMER);
                } catch {}
                setCurrentScreen('welcome');
              } else {
                clearAuthNoticeAcks();
                setCustomerSessionOk(true);
                // The session check only returns the customer's id/number, so merge it into the saved profile
                // (never replace the saved profile with the shorter one, or name / phone would be lost)
                let saved: any = null;
                try { saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.CURRENT_CUSTOMER) || 'null'); } catch {}
                const sameAccount = saved && saved.customerNumber === verifiedCustomer.customerNumber;
                const merged = { ...(sameAccount ? saved : {}), ...verifiedCustomer };
                setCurrentCustomer(merged as CustomerProfile);
                try { localStorage.setItem(STORAGE_KEYS.CURRENT_CUSTOMER, JSON.stringify(merged)); } catch {}
              }
            }
          } else {
            // Server confirms session is not authenticated or expired: invalidate local customer state
            if (d.blacklisted === true) {
              triggerSessionBlacklistedNotice({
                reason: typeof d.blacklistReason === 'string' ? d.blacklistReason : '',
                message: typeof d.error === 'string' ? d.error : undefined,
                attemptedVia: 'session'
              });
            } else if (d.replaced === true) {
              triggerSessionReplacedOnce();
            }
            setCustomerSessionOk(false);
            setIsOwnerLoggedIn(false);
            setIsServiceLoggedIn(false);
            setCurrentCustomer(null);
            setSessionToken('');
            setActivePortal('customer');
            try {
              sessionStorage.removeItem('np_session_token');
              localStorage.removeItem(STORAGE_KEYS.CURRENT_CUSTOMER);
              localStorage.removeItem(STORAGE_KEYS.OWNER_SESSION);
              localStorage.removeItem('np_active_portal_v1');
            } catch {}
          }
        }
        if (!cancelled) { authNetworkFailed.current = false; setAuthChecked(true); }
      } catch {
        // Offline or server not ready: try again a few times, then wait for browser 'online' recovery
        if (cancelled) return;
        if (attempt < 3) { setTimeout(() => { if (!cancelled) void verifySession(attempt + 1); }, 1500 * (attempt + 1)); return; }
        authNetworkFailed.current = true; setAuthChecked(true);
      }
    };
    const onOnlineVerify = () => {
      if (!cancelled && authNetworkFailed.current) {
        void verifySession(0);
      }
    };
    window.addEventListener('online', onOnlineVerify);
    void verifySession();
    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnlineVerify);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Orders: with automatic 24-hour expiry for completed (delivered) and cancelled orders
  // Also merges any unsynced customer outbox entries immediately on boot so offline orders survive refreshes
  const [orders, setOrders] = useState<CustomerOrder[]>(() => {
    let savedCustomerNum: string | null = null;
    try {
      const custRaw = localStorage.getItem(STORAGE_KEYS.CURRENT_CUSTOMER);
      const custParsed = custRaw ? JSON.parse(custRaw) : null;
      if (custParsed?.customerNumber) savedCustomerNum = String(custParsed.customerNumber);
    } catch { /* ignore */ }
    let baseOrders: CustomerOrder[];
    try {
      const isCleared = localStorage.getItem(STORAGE_KEYS.CLEARED_FLAG) === 'true';
      const saved = localStorage.getItem(STORAGE_KEYS.ORDERS);
      if (saved !== null) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const sanitized = sanitizeOrders(parsed);
          baseOrders = sanitized.filter((o) => !isOrderExpired24Hours(o));
        } else {
          baseOrders = isCleared ? [] : sanitizeOrders(INITIAL_SAMPLE_ORDERS).filter((o) => !isOrderExpired24Hours(o));
        }
      } else {
        baseOrders = isCleared ? [] : sanitizeOrders(INITIAL_SAMPLE_ORDERS).filter((o) => !isOrderExpired24Hours(o));
      }
    } catch {
      baseOrders = sanitizeOrders(INITIAL_SAMPLE_ORDERS).filter((o) => !isOrderExpired24Hours(o));
    }
    return savedCustomerNum
      ? mergeOrdersWithPendingOutbox(baseOrders, savedCustomerNum).merged
      : baseOrders;
  });

  // Automated 24-hour cleanup timer: removes delivered and cancelled orders after 24 hours
  useEffect(() => {
    const purgeExpiredOrders = () => {
      const now = Date.now();
      setOrders((prev) => {
        const staff = Boolean(liveRef.current.isOwnerLoggedIn || liveRef.current.isServiceLoggedIn);
        const validOrders = prev.filter((o) => !isOrderGone(o, staff, now));
        if (validOrders.length !== prev.length) {
          return validOrders;
        }
        return prev;
      });
    };

    purgeExpiredOrders();
    const intervalTimer = setInterval(purgeExpiredOrders, 30 * 1000);
    return () => clearInterval(intervalTimer);
  }, []);

  const pendingOrdersSaveRef = useRef<CustomerOrder[] | null>(null);
  useEffect(() => {
    pendingOrdersSaveRef.current = orders;
    const t = window.setTimeout(() => {
      const latest = pendingOrdersSaveRef.current;
      pendingOrdersSaveRef.current = null;
      if (!latest) return;
      try {
        safeWriteLocalStorage(STORAGE_KEYS.ORDERS, JSON.stringify(latest));
      } catch (e) {
        console.warn("Orders storage quota", e);
      }
    }, 300);
    return () => window.clearTimeout(t);
  }, [orders]);

  useEffect(() => {
    const flushOrdersStorage = () => {
      const latest = pendingOrdersSaveRef.current;
      if (!latest) return;
      pendingOrdersSaveRef.current = null;
      try {
        safeWriteLocalStorage(STORAGE_KEYS.ORDERS, JSON.stringify(latest));
      } catch { /* quota */ }
    };
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flushOrdersStorage();
    };
    window.addEventListener('pagehide', flushOrdersStorage);
    window.addEventListener('beforeunload', flushOrdersStorage);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('pagehide', flushOrdersStorage);
      window.removeEventListener('beforeunload', flushOrdersStorage);
      document.removeEventListener('visibilitychange', onHidden);
      flushOrdersStorage();
    };
  }, []);

  // ───────────────────────────────────────────────────────────────────────────
  // Shared server sync: customer, manager and owner on DIFFERENT devices see the
  // same catalog, store settings and orders. If the server is unreachable the app
  // keeps working from this device's local copy exactly as before.
  // ───────────────────────────────────────────────────────────────────────────
  const [syncReady, setSyncReady] = useState<boolean>(() => Boolean(bootData && Array.isArray(bootData.groups)));
  const [inboxMessages, setInboxMessages] = useState<InboxMessage[]>([]);
  const [customerChatThreads, setCustomerChatThreads] = useState<DirectChatThread[]>([]);
  const [customerChatChannel, setCustomerChatChannel] = useState<DirectChatChannel>('manager');
  const [directChatThreads, setDirectChatThreads] = useState<DirectChatThread[]>([]);
  const [isCustomerChatOpen, setIsCustomerChatOpen] = useState<boolean>(false);
  const [customerChatOrderRef, setCustomerChatOrderRef] = useState<number | null>(null);
  const [isManagerChatOpen, setIsManagerChatOpen] = useState<boolean>(false);
  const [customerLiveStats, setCustomerLiveStats] = useState<{ activeCustomers: number; totalRegisteredCustomers: number }>({
    activeCustomers: 0,
    totalRegisteredCustomers: 0
  });
  const [syncEpoch, setSyncEpoch] = useState<number>(0); // bumped when the server lost its data and this device must re-send ours
  const liveRef = useRef<any>({});
  liveRef.current = { settings, publishedGroups, orders, isOwnerLoggedIn, isServiceLoggedIn, currentCustomer, customerSessionOk, activePortal, currentScreen };
  const syncRef = useRef<{
    gv: number; gh: string; sv: number; ov: number; mv: number; cv: number; k: string;
    groupsJson: string; settingsJson: string;
    ordersSnap: Map<string, string>;
    pushingOrders: boolean; pushOrdersPending: boolean; orderPushAuthHalted: boolean; pushingGroups: boolean; pushingSettings: boolean; polling: boolean;
    groupsTimer: any; settingsTimer: any; ordersTimer: any;
    ordersRev: number; catalogRev: number; settingsRev: number; repoll: boolean; // rev counters stop older poll answers from undoing recent local edits or deletes
  }>((() => {
    let initGv = 0;
    let initGh = '';
    let initGroupsJson = '';
    let initSv = 0;
    let initSettingsJson = '';
    if (bootData?.authenticated && typeof bootData.gv === 'number' && bootData.gv > 0 && typeof bootData.gh === 'string' && bootData.gh && publishedGroups.length > 0) {
      initGv = bootData.gv;
      initGh = bootData.gh;
      initGroupsJson = JSON.stringify(publishedGroups);
    } else {
      try {
        const rawMeta = localStorage.getItem('np_store_gv_v1');
        if (rawMeta && publishedGroups.length > 0) {
          const parsedMeta = JSON.parse(rawMeta);
          if (typeof parsedMeta?.gv === 'number' && parsedMeta.gv > 0 && typeof parsedMeta?.gh === 'string' && parsedMeta.gh) {
            initGv = parsedMeta.gv;
            initGh = parsedMeta.gh;
            initGroupsJson = JSON.stringify(publishedGroups);
          }
        }
      } catch { /* ignore */ }
    }
    if (typeof bootData?.sv === 'number' && bootData.sv > 0 && bootData.settings) {
      initSv = bootData.sv;
      initSettingsJson = JSON.stringify(settings);
    }
    return {
      gv: initGv, gh: initGh, sv: initSv, ov: 0, mv: -1, cv: -1, k: '',
      groupsJson: initGroupsJson, settingsJson: initSettingsJson,
      ordersSnap: new Map(),
      pushingOrders: false, pushOrdersPending: false, orderPushAuthHalted: false, pushingGroups: false, pushingSettings: false, polling: false,
      groupsTimer: null, settingsTimer: null, ordersTimer: null, ordersRev: 0, catalogRev: 0, settingsRev: 0, repoll: false
    };
  })());

  const syncHeaders = (): Record<string, string> => {
    const L = liveRef.current;
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    const tok = getClientSessionToken() || sessionToken;
    if (tok) {
      h['Authorization'] = `Bearer ${tok}`;
    }
    if (L.currentCustomer?.customerNumber) {
      h['x-customer'] = encodeURIComponent(L.currentCustomer.customerNumber);
    }
    return h;
  };

  const syncPoll = async () => {
    const s = syncRef.current;
    if (s.polling || isRateLimited()) return;
    s.polling = true;
    liveLink.lastPoll = Date.now();
    const revAtStart = s.ordersRev;
    const catRevAtStart = s.catalogRev;
    const settingsRevAtStart = s.settingsRev;
    try {
      const L = liveRef.current;
      const isStaff = Boolean(L.isOwnerLoggedIn || L.isServiceLoggedIn);
      const isCust = Boolean(L.currentCustomer?.customerNumber) && L.customerSessionOk && !isStaff;
      if (!isCust) s.mv = -1; // a different person may sign in next: they must be sent their own messages in full
      if (!isCust && !isStaff) s.cv = -1;
      const q = new URLSearchParams({
        gv: String(s.gv),
        ...(s.gh ? { gh: s.gh } : {}),
        sv: String(s.sv),
        ov: String(s.ov),
        mv: String(s.mv),
        cv: String(s.cv),
        k: s.k,
        cid: CLIENT_TAB_ID,
        portal: String(L.activePortal || 'customer'),
        screen: String(L.currentScreen || 'welcome')
      });
      const res = await fetch(`/api/sync?${q.toString()}`, { headers: syncHeaders(), credentials: 'include', cache: 'no-store' });
      if (res.status === 429) {
        noteRateLimit(res);
        s.repoll = false;
        return;
      }
      if (res.status === 403) {
        const d = await res.json().catch(() => null);
        if (d?.blacklisted === true && (L.customerSessionOk || L.currentCustomer?.customerNumber)) {
          setCustomerSessionOk(false);
          setCurrentCustomer(null);
          setSessionToken('');
          try { sessionStorage.removeItem('np_session_token'); localStorage.removeItem(STORAGE_KEYS.CURRENT_CUSTOMER); } catch {}
          setActivePortal('customer');
          setCurrentScreen('welcome');
          triggerSessionBlacklistedNotice({
            reason: typeof d.blacklistReason === 'string' ? d.blacklistReason : '',
            message: typeof d.error === 'string' ? d.error : undefined,
            attemptedVia: 'session'
          });
        }
        return;
      }
      if (!res.ok) return;
      clearRateLimit();
      const d = await res.json();

      // A signed-in customer was blacklisted by the shop owner: sign out and display clear notice
      if (d.authenticated === false && d.blacklisted === true && (L.customerSessionOk || L.currentCustomer?.customerNumber)) {
        setCustomerSessionOk(false);
        setCurrentCustomer(null);
        setSessionToken('');
        try { sessionStorage.removeItem('np_session_token'); localStorage.removeItem(STORAGE_KEYS.CURRENT_CUSTOMER); } catch {}
        setActivePortal('customer');
        setCurrentScreen('welcome');
        triggerSessionBlacklistedNotice({ reason: typeof d.blacklistReason === 'string' ? d.blacklistReason : '', attemptedVia: 'session' });
        return;
      }

      // The same login was used on too many devices: the oldest one is signed out and told why
      if (d.authenticated === false && d.replaced === true && (L.customerSessionOk || L.isOwnerLoggedIn || L.isServiceLoggedIn)) {
        setCustomerSessionOk(false);
        setIsOwnerLoggedIn(false);
        setIsServiceLoggedIn(false);
        setCurrentCustomer(null);
        setSessionToken('');
        try { sessionStorage.removeItem('np_session_token'); localStorage.removeItem(STORAGE_KEYS.CURRENT_CUSTOMER); localStorage.removeItem(STORAGE_KEYS.OWNER_SESSION); localStorage.removeItem('np_active_portal_v1'); } catch {}
        setActivePortal('customer');
        setCurrentScreen('welcome');
        triggerSessionReplacedOnce();
        return;
      }

      // A customer whose session ended (expired, signed out elsewhere, server restarted) must sign in again
      if (d.authenticated === false && L.customerSessionOk && !L.isOwnerLoggedIn && !L.isServiceLoggedIn) {
        setCustomerSessionOk(false);
        setCurrentCustomer(null);
        setSessionToken('');
        try { sessionStorage.removeItem('np_session_token'); localStorage.removeItem(STORAGE_KEYS.CURRENT_CUSTOMER); } catch {}
        setCurrentScreen('welcome');
      }

      // Server started from an empty file (data was lost): this device re-sends what it has
      let reseed = false;
      if (d.gv === 0 && s.groupsJson !== '') { s.groupsJson = ''; s.gv = 0; s.gh = ''; reseed = true; }
      if (d.sv === 0 && s.settingsJson !== '') { s.settingsJson = ''; s.sv = 0; reseed = true; }
      const ordersLost = d.ov === 0 && s.ov > 0;
      if (ordersLost) { s.ordersSnap = new Map(); s.ov = 0; reseed = true; }
      if (reseed) setSyncEpoch((e) => e + 1);

      // Catalog (skip while this device has an unsent change or just deleted a product/group)
      if (d.groups) {
        if (s.catalogRev !== catRevAtStart) {
          s.repoll = true;
        } else if (!s.groupsTimer && !s.pushingGroups) {
          const parsed = sanitizeProductGroups(d.groups);
          s.groupsJson = JSON.stringify(parsed);
          setGroups(parsed);
          setPublishedGroups(parsed);
          setHasStagedChanges(false);
          s.gv = d.gv;
          s.gh = typeof d.gh === 'string' ? d.gh : '';
          try {
            localStorage.setItem(STORAGE_KEYS.GROUPS, s.groupsJson);
            localStorage.setItem(STORAGE_KEYS.STAGED_GROUPS, s.groupsJson);
            localStorage.setItem('np_store_gv_v1', JSON.stringify({ gv: s.gv, gh: s.gh }));
          } catch { /* quota */ }
        }
      } else if (s.catalogRev === catRevAtStart && !s.groupsTimer && !s.pushingGroups) {
        if (typeof d.gv === 'number' && d.gv >= 0) {
          s.gv = d.gv;
          if (typeof d.gh === 'string') s.gh = d.gh;
        } else if (!s.groupsJson) {
          s.gv = d.gv;
        }
      }

      // Store settings: name, logo, colours, discount ...
      if (d.settings) {
        if (s.settingsRev !== settingsRevAtStart) {
          s.repoll = true;
        } else if (!s.settingsTimer && !s.pushingSettings) {
          const merged = { ...L.settings, ...d.settings };
          s.settingsJson = JSON.stringify(merged);
          liveRef.current.settings = merged;
          setSettings(merged);
          try { localStorage.setItem(STORAGE_KEYS.SETTINGS, s.settingsJson); } catch { /* quota */ }
          s.sv = d.sv;
        }
      } else if (s.settingsRev === settingsRevAtStart && !s.settingsTimer && !s.pushingSettings) {
        s.sv = d.sv;
      }

      // Orders: only for a signed-in customer / manager / owner
      const hasIdentity = L.isOwnerLoggedIn || L.isServiceLoggedIn || Boolean(L.currentCustomer?.customerNumber);
      if (hasIdentity) {
        if (d.orders && !ordersLost) {
          if (s.ordersRev !== revAtStart) {
            s.repoll = true; // this answer is older than a change made on this phone (e.g. a cancel): ignore it and ask again
          } else if (!s.ordersTimer && !s.pushingOrders) {
            const isStaffUser = Boolean(L.isOwnerLoggedIn || L.isServiceLoggedIn);
            const serverNext = sanitizeOrders(d.orders).filter((o) => !isOrderGone(o, isStaffUser));
            const activeCustomerNum = !isStaffUser ? L.currentCustomer?.customerNumber : null;
            const { merged, stillQueuedIds } = mergeOrdersWithPendingOutbox(serverNext, activeCustomerNum);
            const queuedSet = new Set(stillQueuedIds);
            const nextSnap = new Map<string, string>();
            for (const o of merged) {
              // Keep locally queued offline orders dirty so flushOrderPush automatically uploads them
              if (!queuedSet.has(o.id)) {
                nextSnap.set(o.id, JSON.stringify(o));
              }
            }
            s.ordersSnap = nextSnap;
            liveRef.current.orders = merged;
            setOrders(merged);
            s.ov = d.ov;
            s.k = d.k;
            if (stillQueuedIds.length > 0 && !s.orderPushAuthHalted) {
              setSyncEpoch((e) => e + 1);
            }
          }
        } else {
          s.ov = d.ov;
          s.k = d.k;
        }
      }

      // Owner live customer counts
      if (L.isOwnerLoggedIn && d.customerStats) {
        setCustomerLiveStats({
          activeCustomers: Number(d.customerStats.activeCustomers) || 0,
          totalRegisteredCustomers: Number(d.customerStats.totalRegisteredCustomers) || 0
        });
      }

      // Customer inbox & direct chat threads (re-check live auth state after await so an in-flight guest poll never wipes a fresh sign-in)
      const LNow = liveRef.current;
      const isStaffNow = Boolean(LNow.isOwnerLoggedIn || LNow.isServiceLoggedIn);
      const isCustNow = Boolean(LNow.currentCustomer?.customerNumber) && LNow.customerSessionOk && !isStaffNow;
      if (isCust && isCustNow) {
        if (Array.isArray(d.messages)) { setInboxMessages(d.messages); s.mv = Number(d.mv) || 0; }
        if (Array.isArray(d.customerChatThreads)) {
          setCustomerChatThreads(d.customerChatThreads);
          s.cv = Number(d.cv) || 0;
        } else if (d.chatThread !== undefined) {
          setCustomerChatThreads(d.chatThread ? [d.chatThread] : []);
          s.cv = Number(d.cv) || 0;
        } else if (typeof d.cv === 'number' && d.cv >= 0) {
          s.cv = d.cv;
        }
        setDirectChatThreads((cur) => (cur.length ? [] : cur));
      } else if (isStaff && isStaffNow) {
        setInboxMessages((cur) => (cur.length ? [] : cur));
        setCustomerChatThreads((cur) => (cur.length ? [] : cur));
        if (Array.isArray(d.chatThreads)) {
          setDirectChatThreads(d.chatThreads);
          s.cv = Number(d.cv) || 0;
        } else if (typeof d.cv === 'number' && d.cv >= 0) {
          s.cv = d.cv;
        }
      } else if (!isCustNow && !isStaffNow) {
        setInboxMessages((cur) => (cur.length ? [] : cur));
        setCustomerChatThreads((cur) => (cur.length ? [] : cur));
        setDirectChatThreads((cur) => (cur.length ? [] : cur));
      }

      setSyncReady(true);
    } catch {
      // Server not reachable: keep working locally
    } finally {
      s.polling = false;
      if (s.repoll) {
        s.repoll = false;
        if (!isRateLimited()) {
          window.setTimeout(() => { void syncPoll(); }, 250);
        }
      }
    }
  };

  // Start initial catalog sync on mount only if np-boot-data did not already hydrate the public catalog
  // (avoids firing a duplicate /api/sync right next to /api/auth/session on cold preview loads).
  useEffect(() => {
    const bootHydratedGuest =
      Boolean(bootData) &&
      bootData?.authenticated === false &&
      Array.isArray(bootData?.groups) &&
      typeof bootData?.gv === 'number' &&
      bootData.gv >= 0;
    if (bootHydratedGuest) return;
    if (!isRateLimited() && !syncRef.current.polling) {
      void syncPoll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Trigger an immediate sync when a user signs in so catalog, orders, and chat threads arrive right away
  const isAnySignedIn = Boolean(isOwnerLoggedIn || isServiceLoggedIn || (customerSessionOk && currentCustomer?.customerNumber));
  const wasSignedInRef = useRef(isAnySignedIn);
  const initialBootSyncDoneRef = useRef(false);
  useEffect(() => {
    const prev = wasSignedInRef.current;
    wasSignedInRef.current = isAnySignedIn;
    if (!authChecked) return;
    if (!initialBootSyncDoneRef.current) {
      initialBootSyncDoneRef.current = true;
      const needsPostAuthSync =
        isAnySignedIn || (syncRef.current.gv === -1 && !syncRef.current.polling);
      if (needsPostAuthSync && !isRateLimited()) {
        if (syncRef.current.polling) {
          syncRef.current.repoll = true;
        } else {
          void syncPoll();
        }
      }
      return;
    }
    if (!prev && isAnySignedIn && !isRateLimited()) {
      if (syncRef.current.polling) {
        syncRef.current.repoll = true;
      } else {
        void syncPoll();
      }
    }
  }, [authChecked, isAnySignedIn]);

  // Real-time EventSource connection for sub-second synchronization across signed-in devices.
  // Waits for authChecked and skips opening SSE for unauthenticated guests on the welcome screen
  // so initial preview page loads never stack extra proxy connections or tear down/reconnect on boot.
  useEffect(() => {
    if (!authChecked || !isAnySignedIn) return;
    let es: EventSource | null = null;
    let reconnectTimer: any = null;
    let jitterTimer: any = null;
    let active = true;
    let connecting = false;
    let failCount = 0;

    const scheduleReconnect = () => {
      if (!active || reconnectTimer || es || connecting) return;
      if (document.visibilityState === 'hidden') return; // reconnect cleanly when the tab returns to foreground
      const jitter = Math.floor(Math.random() * 1200);
      const backoff = Math.min(60_000, 4500 * Math.pow(2, Math.min(failCount, 4))) + jitter;
      const delay = Math.max(backoff, rateLimitRemainingMs());
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connectSSE();
      }, delay);
    };

    const connectSSE = async () => {
      if (!active || es || connecting) return;
      if (document.visibilityState === 'hidden') return;
      const rlWait = rateLimitRemainingMs();
      if (rlWait > 0) {
        scheduleReconnect();
        return;
      }
      connecting = true;
      try {
        let sseTok = sessionToken;
        try { sseTok = getClientSessionToken() || sessionToken; } catch { /* ignore */ }
        const wantsAuthenticatedStream = Boolean(
          isOwnerLoggedIn ||
          isServiceLoggedIn ||
          (customerSessionOk && currentCustomer?.customerNumber) ||
          sseTok
        );

        let ticket = '';
        if (wantsAuthenticatedStream) {
          try {
            const headers: Record<string, string> = {};
            if (sseTok) headers['Authorization'] = `Bearer ${sseTok}`;
            const ticketRes = await fetch('/api/sync/ticket', {
              method: 'POST',
              headers,
              credentials: 'include'
            });
            if (!active) return;
            if (ticketRes.status === 429) {
              noteRateLimit(ticketRes);
              failCount = Math.min(failCount + 1, 6);
              return;
            }
            if (ticketRes.ok) {
              const payload = await ticketRes.json().catch(() => null);
              if (payload && typeof payload.ticket === 'string') {
                ticket = payload.ticket;
              }
            }
          } catch {
            // Network hiccup: fall back to reconnect/polling without exposing any session token in the URL
          }
        }

        if (!active) return;
        const sseUrl = `/api/sync/stream?cid=${encodeURIComponent(CLIENT_TAB_ID)}${ticket ? `&ticket=${encodeURIComponent(ticket)}` : ''}`;
        es = new EventSource(sseUrl, { withCredentials: true });
        es.onopen = () => {
          liveLink.open = true;
          failCount = 0;
        };
        es.onmessage = (event) => {
          failCount = 0;
          try {
            const data = JSON.parse(event.data);
            if (data && data.type === 'presence') {
              window.dispatchEvent(new CustomEvent('np-presence-updated', { detail: data }));
              if (liveRef.current.isOwnerLoggedIn && Date.now() - liveLink.lastPoll >= 2500) {
                void syncPoll();
              }
            } else if (data && (data.type === 'feedback' || data.fv !== undefined)) {
              window.dispatchEvent(new CustomEvent('np-feedback-updated'));
            } else if (data && data.type === 'profile_photo') {
              window.dispatchEvent(new CustomEvent('np-profile-photo-updated', { detail: { customerNumber: data.customerNumber, v: data.v } }));
            } else if (data && data.type === 'tracking') {
              window.dispatchEvent(new CustomEvent('np-tracking-updated', { detail: { orderId: data.orderId } }));
            } else if (data && (data.gv !== undefined || data.sv !== undefined || data.ov !== undefined || data.mv !== undefined || data.cv !== undefined)) {
              const cur = syncRef.current;
              const isBehind =
                (typeof data.gv === 'number' && (data.gv > cur.gv || (data.gv === 0 && cur.gv > 0))) ||
                (typeof data.sv === 'number' && (data.sv > cur.sv || (data.sv === 0 && cur.sv > 0))) ||
                (typeof data.ov === 'number' && (data.ov > cur.ov || (data.ov === 0 && cur.ov > 0))) ||
                (typeof data.mv === 'number' && (data.mv > cur.mv || (data.mv === 0 && cur.mv > 0))) ||
                (typeof data.cv === 'number' && (data.cv > cur.cv || (data.cv === 0 && cur.cv > 0)));
              if (!isBehind) return;
              const isGlobalBroadcast = data.type === 'groups' || data.type === 'settings' || data.type === 'sync';
              if (isGlobalBroadcast) {
                if (!jitterTimer) {
                  const L = liveRef.current;
                  const isStaffTab = Boolean(L.isOwnerLoggedIn || L.isServiceLoggedIn);
                  const jitterMs = isStaffTab
                    ? 50 + Math.floor(Math.random() * 200)
                    : 150 + Math.floor(Math.random() * 2350);
                  jitterTimer = setTimeout(() => {
                    jitterTimer = null;
                    if (active) void syncPoll();
                  }, jitterMs);
                }
              } else {
                void syncPoll();
              }
            }
          } catch {}
        };
        es.onerror = () => {
          liveLink.open = false;
          if (es) {
            es.close();
            es = null;
          }
          failCount = Math.min(failCount + 1, 6);
          if (failCount >= 2) {
            // EventSource hides HTTP 429 status codes; back off globally after consecutive drops so proxy recovers
            noteProxyRateLimit(15_000);
          }
          scheduleReconnect();
        };
      } catch {
        // Fallback to polling
      } finally {
        connecting = false;
        if (active && !es && !reconnectTimer) {
          scheduleReconnect();
        }
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !es && !reconnectTimer && !connecting) {
        failCount = Math.min(failCount, 1);
        scheduleReconnect();
      }
    };

    // Stagger initial SSE connection so initial page assets, /api/sync, and visible images
    // settle first instead of colliding in a sub-second burst on upstream preview proxies.
    const startDelay = Math.max(isPreviewProxyHost() ? 3600 : 1800, rateLimitRemainingMs());
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connectSSE();
    }, startDelay);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      active = false;
      liveLink.open = false;
      document.removeEventListener('visibilitychange', onVisibility);
      if (es) es.close();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (jitterTimer) clearTimeout(jitterTimer);
    };
  }, [authChecked, isAnySignedIn, isOwnerLoggedIn, isServiceLoggedIn, customerSessionOk, currentCustomer?.customerNumber, sessionToken]);

  // Backup check: polls gently when live stream is open, or calm fallback when stream is inactive.
  useEffect(() => {
    let stopped = false;
    const tick = () => {
      if (stopped || isRateLimited()) return;
      void syncPoll();
    };
    const backupTick = () => {
      if (document.visibilityState === 'hidden' || isRateLimited()) return;
      const L = liveRef.current;
      const staff = Boolean(L.isOwnerLoggedIn || L.isServiceLoggedIn);
      const signedIn = staff || Boolean(L.customerSessionOk && L.currentCustomer?.customerNumber);
      const gap = !liveLink.open
        ? (!signedIn ? 45_000 : staff ? 10_000 : 18_000)
        : (!signedIn ? 120_000 : staff ? 25_000 : 90_000);
      if (Date.now() - liveLink.lastPoll >= gap) tick();
    };
    // Safety fallback if /api/auth/session takes unusually long so the storefront still populates
    const bootFallbackTimer = window.setTimeout(() => {
      if (!stopped && !initialBootSyncDoneRef.current && Date.now() - liveLink.lastPoll >= 1000) {
        initialBootSyncDoneRef.current = true;
        tick();
      }
    }, 1500);
    const timer = setInterval(backupTick, 4000);
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - liveLink.lastPoll >= 12_000) {
        tick();
      }
    };
    const onManualSync = () => {
      if (Date.now() - liveLink.lastPoll >= 1500) {
        tick();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('np-manual-sync', onManualSync);
    return () => {
      stopped = true;
      window.clearTimeout(bootFallbackTimer);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('np-manual-sync', onManualSync);
    };
  }, []);

  // 24/7 Customer live presence heartbeat while actively browsing the customer shop
  const isShoppingCustomer = Boolean(currentCustomer?.customerNumber) && customerSessionOk && activePortal === 'customer' && currentScreen === 'store' && !isOwnerLoggedIn && !isServiceLoggedIn;
  // Bind the shopping bag and durable pending-order outbox strictly to the verified signed-in customer account
  const verifiedBagCustomerNumber =
    customerSessionOk && !isOwnerLoggedIn && !isServiceLoggedIn && currentCustomer?.customerNumber
      ? currentCustomer.customerNumber
      : null;
  useEffect(() => {
    setShoppingBagScope(verifiedBagCustomerNumber);
    setPendingOrderOutboxScope(verifiedBagCustomerNumber);
    if (verifiedBagCustomerNumber) {
      const queued = getPendingOrderOutboxSnapshot();
      if (queued.length > 0) {
        setOrders((prev) => {
          const { merged, stillQueuedIds } = mergeOrdersWithPendingOutbox(prev, verifiedBagCustomerNumber);
          if (stillQueuedIds.length > 0) {
            liveRef.current.orders = merged;
            for (const qid of stillQueuedIds) {
              syncRef.current.ordersSnap.delete(qid);
            }
          }
          return merged;
        });
        setSyncEpoch((e) => e + 1);
      }
    }
  }, [verifiedBagCustomerNumber]);
  useEffect(() => {
    if (!isShoppingCustomer) return;
    let lastPingAt = 0;
    const sendPing = (force = false) => {
      if (document.visibilityState === 'hidden' || isRateLimited()) return;
      const now = Date.now();
      if (!force && now - lastPingAt < 15_000) return;
      lastPingAt = now;
      fetch('/api/presence/ping', {
        method: 'POST',
        headers: syncHeaders(),
        credentials: 'include',
        body: JSON.stringify({ cid: CLIENT_TAB_ID, portal: 'customer', screen: 'store' })
      }).then((r) => {
        if (r.status === 429) noteRateLimit(r);
      }).catch(() => {});
    };
    const sendLeave = () => {
      const tok = getClientSessionToken() || sessionToken || '';
      const payload = JSON.stringify({ cid: CLIENT_TAB_ID, token: tok });
      try {
        if (navigator.sendBeacon) {
          navigator.sendBeacon('/api/presence/leave', new Blob([payload], { type: 'application/json' }));
          return;
        }
      } catch { /* fallback */ }
      fetch('/api/presence/leave', {
        method: 'POST',
        headers: syncHeaders(),
        credentials: 'include',
        keepalive: true,
        body: payload
      }).catch(() => {});
    };
    const bootPing = window.setTimeout(() => sendPing(true), 2200);
    const timer = window.setInterval(() => sendPing(), 45_000);
    const onVisible = () => { if (document.visibilityState === 'visible') sendPing(); };
    const onFocus = () => sendPing();
    window.addEventListener('pagehide', sendLeave);
    window.addEventListener('beforeunload', sendLeave);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearTimeout(bootPing);
      window.clearInterval(timer);
      window.removeEventListener('pagehide', sendLeave);
      window.removeEventListener('beforeunload', sendLeave);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      sendLeave();
    };
  }, [isShoppingCustomer, currentCustomer?.customerNumber]);

  // Another owner device saved products first: drop this device's stale edit and pull the server's catalog
  const onGroupsStale = (s: any, message: string) => {
    if (s.groupsTimer) { clearTimeout(s.groupsTimer); s.groupsTimer = null; }
    s.catalogRev++;
    s.groupsJson = '';
    s.gv = -1; // the next check downloads the server's catalog
    setSyncEpoch((e) => e + 1);
    try { window.dispatchEvent(new CustomEvent('np-order-refused', { detail: { message } })); } catch { /* no window */ }
  };

  const buildCatalogSaveBody = (prevJson: string, nextGroups: ProductGroup[], baseGv: number): Record<string, any> => {
    if (prevJson && baseGv > 0 && nextGroups.length >= 2) {
      try {
        const prevGroups = JSON.parse(prevJson);
        if (Array.isArray(prevGroups) && prevGroups.length >= 2) {
          const prevById = new Map<string, string>();
          for (const g of prevGroups) {
            if (g?.id) prevById.set(String(g.id), JSON.stringify(g));
          }
          const nextIds = new Set<string>();
          const changedGroups: ProductGroup[] = [];
          const order: string[] = [];
          for (const g of nextGroups) {
            if (!g?.id) continue;
            const gid = String(g.id);
            nextIds.add(gid);
            order.push(gid);
            if (prevById.get(gid) !== JSON.stringify(g)) {
              changedGroups.push(g);
            }
          }
          const deletedGroupIds = Array.from(prevById.keys()).filter((id) => !nextIds.has(id));
          if (changedGroups.length <= Math.ceil(nextGroups.length / 2)) {
            return {
              delta: { changedGroups, deletedGroupIds, order }
            };
          }
        }
      } catch {
        /* fall back to full groups array */
      }
    }
    return { groups: nextGroups };
  };

  const pushGroupsNow = async (nextGroups: ProductGroup[]) => {
    if (!liveRef.current.isOwnerLoggedIn) return;
    const s = syncRef.current;
    if (s.groupsTimer) { clearTimeout(s.groupsTimer); s.groupsTimer = null; }
    s.pushingGroups = true;
    const prevJson = s.groupsJson;
    const serialized = JSON.stringify(nextGroups);
    s.groupsJson = serialized;
    try {
      const payload = buildCatalogSaveBody(prevJson, nextGroups, s.gv);
      const res = await fetch('/api/groups', {
        method: 'PUT',
        headers: syncHeaders(),
        credentials: 'include',
        body: JSON.stringify({ ...payload, baseGv: s.gv })
      });
      if (res.ok) {
        const d = await res.json();
        s.gv = d.gv;
      } else if (res.status === 409) {
        const d = await res.json().catch(() => ({}));
        onGroupsStale(s, String(d?.error || 'Products were changed on another device. Your list has been refreshed.'));
      } else {
        s.groupsJson = '';
      }
    } catch {
      s.groupsJson = '';
    } finally {
      s.pushingGroups = false;
    }
  };

  // Owner -> server: catalog (Pushes in 100ms for instant real-time reflection across devices)
  useEffect(() => {
    if (!isOwnerLoggedIn || !syncReady) return;
    const s = syncRef.current;
    if (JSON.stringify(publishedGroups) === s.groupsJson) return;
    if (s.groupsTimer) clearTimeout(s.groupsTimer);
    s.groupsTimer = setTimeout(async () => {
      s.pushingGroups = true;
      try {
        const latest = liveRef.current.publishedGroups;
        const payload = buildCatalogSaveBody(s.groupsJson, latest, s.gv);
        const res = await fetch('/api/groups', { method: 'PUT', headers: syncHeaders(), credentials: 'include', body: JSON.stringify({ ...payload, baseGv: s.gv }) });
        if (res.ok) {
          const d = await res.json();
          s.gv = d.gv;
          s.groupsJson = JSON.stringify(latest);
        } else if (res.status === 409) {
          const d = await res.json().catch(() => ({}));
          onGroupsStale(s, String(d?.error || 'Products were changed on another device. Your list has been refreshed.'));
        }
      } catch { /* offline: retried on the next change */ }
      finally { s.groupsTimer = null; s.pushingGroups = false; }
    }, 100);
  }, [publishedGroups, isOwnerLoggedIn, syncReady, syncEpoch]);

  // Owner -> server: store settings (Pushes only changed keys as a partial patch so unrelated fields are never clobbered)
  useEffect(() => {
    if (!isOwnerLoggedIn || !syncReady) return;
    const s = syncRef.current;
    if (s.pushingSettings) return;
    const currentJson = JSON.stringify(settings);
    if (currentJson === s.settingsJson) return;
    if (s.settingsTimer) clearTimeout(s.settingsTimer);
    s.settingsTimer = setTimeout(async () => {
      if (s.pushingSettings) { s.settingsTimer = null; return; }
      s.pushingSettings = true;
      try {
        const latest = liveRef.current.settings;
        const latestJson = JSON.stringify(latest);
        if (latestJson === s.settingsJson) return;
        let payloadSettings: Record<string, any> = latest;
        let isPartial = false;
        if (s.settingsJson) {
          try {
            const prevSynced = JSON.parse(s.settingsJson) as Record<string, any>;
            const diff: Record<string, any> = {};
            for (const [k, v] of Object.entries(latest)) {
              if (JSON.stringify(prevSynced[k]) !== JSON.stringify(v)) {
                diff[k] = v;
              }
            }
            if (Object.keys(diff).length === 0) {
              s.settingsJson = latestJson;
              return;
            }
            payloadSettings = diff;
            isPartial = true;
          } catch { /* fall back to full object with baseSv check */ }
        }
        const res = await fetch('/api/settings', {
          method: 'PUT',
          headers: syncHeaders(),
          credentials: 'include',
          body: JSON.stringify({
            settings: payloadSettings,
            partial: isPartial,
            ...(s.sv > 0 ? { baseSv: s.sv } : {})
          })
        });
        const d = await res.json().catch(() => null);
        if (res.ok && d) {
          if (typeof d.sv === 'number') s.sv = d.sv;
          if (d.settings && typeof d.settings === 'object') {
            const authoritative = { ...liveRef.current.settings, ...d.settings };
            const authJson = JSON.stringify(authoritative);
            s.settingsJson = authJson;
            liveRef.current.settings = authoritative;
            setSettings(authoritative);
            try { localStorage.setItem(STORAGE_KEYS.SETTINGS, authJson); } catch { /* quota */ }
          } else {
            s.settingsJson = latestJson;
          }
        } else if (res.status === 409 && d?.settings) {
          const refreshed = { ...liveRef.current.settings, ...d.settings };
          const refreshedJson = JSON.stringify(refreshed);
          if (typeof d.sv === 'number') s.sv = d.sv;
          s.settingsJson = refreshedJson;
          liveRef.current.settings = refreshed;
          setSettings(refreshed);
          try { localStorage.setItem(STORAGE_KEYS.SETTINGS, refreshedJson); } catch { /* quota */ }
        }
      } catch { /* offline: retried on the next change */ }
      finally {
        s.settingsTimer = null;
        s.pushingSettings = false;
      }
    }, 100);
  }, [settings, isOwnerLoggedIn, syncReady, syncEpoch]);

  // Customer / manager / owner -> server: orders (serialized queue of changed orders so rapid additions never race)
  const flushOrderPush = async () => {
    const s = syncRef.current;
    if (s.orderPushAuthHalted) {
      s.pushOrdersPending = false;
      return;
    }
    if (s.pushingOrders) {
      s.pushOrdersPending = true;
      return;
    }
    const latestOrders: CustomerOrder[] = Array.isArray(liveRef.current?.orders) ? liveRef.current.orders : [];
    const changed = latestOrders.filter(
      (o) => !SAMPLE_ORDER_IDS.has(o.id) && s.ordersSnap.get(o.id) !== JSON.stringify(o)
    );
    if (changed.length === 0) {
      s.pushOrdersPending = false;
      if (!s.ordersTimer && !isRateLimited()) void syncPoll();
      return;
    }

    const pushedJsonById = new Map(changed.map((o) => [o.id, JSON.stringify(o)]));
    const changedIds = changed.map((o) => o.id);
    s.pushingOrders = true;
    let shouldRetryLater = false;
    try {
      const res = await fetch('/api/orders', { method: 'POST', headers: syncHeaders(), credentials: 'include', body: JSON.stringify({ orders: changed }) });
      if (res.ok) {
        // Record the exact snapshot pushed so any newer local edits remain dirty for the next flush
        changed.forEach((o) => s.ordersSnap.set(o.id, pushedJsonById.get(o.id)!));
        s.ov = -1; // force reconciliation once all pending pushes finish
        const refusedIdSet = new Set<string>();
        try {
          const d = await res.clone().json();
          if (Array.isArray(d?.refused) && d.refused.length) {
            for (const refItem of d.refused) {
              if (refItem?.id) refusedIdSet.add(String(refItem.id));
            }
          }
          const acceptedIds = changedIds.filter((id) => !refusedIdSet.has(id));
          if (acceptedIds.length > 0) {
            dequeuePendingOrders(acceptedIds);
          }
          let restoredBagByQueue = false;
          if (refusedIdSet.size > 0) {
            const removedRefused = dequeuePendingOrders(Array.from(refusedIdSet));
            for (const entry of removedRefused) {
              if (entry.bagRollbackEntries && entry.bagRollbackEntries.length > 0) {
                addManyToBag(entry.bagRollbackEntries);
                restoredBagByQueue = true;
              }
            }
          }
          if (Array.isArray(d?.syncedOrders) && d.syncedOrders.length) {
            const byId = new Map<string, any>(d.syncedOrders.map((so: any) => [String(so.id), so]));
            const curOrders: CustomerOrder[] = Array.isArray(liveRef.current?.orders) ? liveRef.current.orders : [];
            let reconciledAny = false;
            const nextOrders = curOrders.map((cur) => {
              const serverOrd = byId.get(cur.id);
              if (!serverOrd) return cur;
              // Only replace local order when no newer client edit arrived while this push was in flight
              if (pushedJsonById.get(cur.id) !== JSON.stringify(cur)) return cur;
              reconciledAny = true;
              s.ordersSnap.set(cur.id, JSON.stringify(serverOrd));
              return serverOrd;
            });
            if (reconciledAny) {
              liveRef.current.orders = nextOrders;
              setOrders(nextOrders);
            }
          }
          if (Array.isArray(d?.refused) && d.refused.length) {
            const firstMsg = String(d.refused[0]?.message || 'The shop could not change this order.');
            if (d?.catalogRefreshed === true || /no longer available|no longer exists|out of stock/i.test(firstMsg)) {
              s.gv = -1;
              if (!isRateLimited()) void syncPoll();
            }
            // Tell the customer why the order is back, instead of changing silently
            window.dispatchEvent(new CustomEvent('np-order-refused', {
              detail: {
                id: d.refused[0]?.id ? String(d.refused[0].id) : undefined,
                message: firstMsg,
                restoredBagByQueue
              }
            }));
          }
        } catch {
          dequeuePendingOrders(changedIds);
        }
      } else if (res.status === 401) {
        recordPendingOrderSyncFailure(changedIds, 'Session ended. Sign in again to send your saved order.');
        if (!s.orderPushAuthHalted) {
          s.orderPushAuthHalted = true;
          const custKey = liveRef.current?.currentCustomer?.customerNumber || undefined;
          window.dispatchEvent(new CustomEvent('np-order-refused', {
            detail: {
              id: 'auth-ended',
              customerKey: custKey,
              message: 'Your login ended. Your pending order is saved locally — sign in again to send it.'
            }
          }));
        }
        shouldRetryLater = true;
        s.pushOrdersPending = false;
        s.ov = -1;
      } else if (res.status === 403) {
        changed.forEach((o) => s.ordersSnap.set(o.id, pushedJsonById.get(o.id)!));
        const removedForbidden = dequeuePendingOrders(changedIds);
        let restoredBagByQueue = false;
        for (const entry of removedForbidden) {
          if (entry.bagRollbackEntries && entry.bagRollbackEntries.length > 0) {
            addManyToBag(entry.bagRollbackEntries);
            restoredBagByQueue = true;
          }
        }
        s.pushOrdersPending = false;
        s.ov = -1;
        try {
          const d = await res.clone().json();
          const msg = String(d?.refused?.[0]?.message || d?.error || 'This action is not allowed for your account.');
          window.dispatchEvent(new CustomEvent('np-order-refused', {
            detail: {
              id: d?.refused?.[0]?.id ? String(d.refused[0].id) : undefined,
              message: msg,
              restoredBagByQueue
            }
          }));
        } catch { /* ignore */ }
      } else {
        // Server busy / rate-limited: back off with jitter instead of hammering simultaneously
        const rlMs = res.status === 429 ? noteRateLimit(res) : 0;
        const retryHdr = Number(res.headers.get('Retry-After')) || 0;
        const attempts = recordPendingOrderSyncFailure(
          changedIds,
          res.status === 429 ? 'Shop is busy — retrying automatically' : 'Temporary server issue — retrying automatically'
        );
        const jitter = Math.floor(Math.random() * 1500);
        changed.forEach((o) => s.ordersSnap.delete(o.id));
        const expBackoff = Math.min(30_000, 3000 * Math.pow(2, Math.min(attempts - 1, 4)));
        const retryMs = Math.max(expBackoff, rlMs, retryHdr > 0 ? retryHdr * 1000 : 0) + jitter;
        shouldRetryLater = true;
        if (s.ordersTimer) clearTimeout(s.ordersTimer);
        s.ordersTimer = setTimeout(() => { s.ordersTimer = null; setSyncEpoch((e) => e + 1); }, retryMs);
      }
    } catch {
      // Intermittent connectivity / offline: keep orders in durable localStorage outbox and retry with exponential backoff
      const attempts = recordPendingOrderSyncFailure(changedIds, 'Waiting for internet connection');
      changed.forEach((o) => s.ordersSnap.delete(o.id));
      const jitter = Math.floor(Math.random() * 1200);
      const retryMs = Math.min(30_000, 2000 * Math.pow(2, Math.min(attempts - 1, 4))) + jitter;
      shouldRetryLater = true;
      if (s.ordersTimer) clearTimeout(s.ordersTimer);
      s.ordersTimer = setTimeout(() => { s.ordersTimer = null; setSyncEpoch((e) => e + 1); }, retryMs);
    } finally {
      s.pushingOrders = false;
      s.ordersRev++;
    }

    // Never retry immediately once auth has halted
    if (s.orderPushAuthHalted) {
      s.pushOrdersPending = false;
      return;
    }

    // Check if more edits arrived while this push was in flight before pulling from server
    const postOrders: CustomerOrder[] = Array.isArray(liveRef.current?.orders) ? liveRef.current.orders : [];
    const stillDirty = postOrders.some(
      (o) => !SAMPLE_ORDER_IDS.has(o.id) && s.ordersSnap.get(o.id) !== JSON.stringify(o)
    );
    if (!shouldRetryLater && (s.pushOrdersPending || stillDirty) && !s.ordersTimer && !isRateLimited()) {
      s.pushOrdersPending = false;
      void flushOrderPush();
      return;
    }
    s.pushOrdersPending = false;
    if (!shouldRetryLater && !s.ordersTimer && !isRateLimited()) void syncPoll();
  };

  useEffect(() => {
    const s = syncRef.current;
    const hasIdentity = isOwnerLoggedIn || isServiceLoggedIn || Boolean(customerSessionOk && currentCustomer?.customerNumber);
    if (!hasIdentity || !syncReady || s.orderPushAuthHalted) return;
    // The built-in demo orders exist only on each device; they are never shared with the shop
    const changed = orders.filter(
      (o) => !SAMPLE_ORDER_IDS.has(o.id) && s.ordersSnap.get(o.id) !== JSON.stringify(o)
    );
    if (changed.length === 0) return;
    s.ordersRev++;
    if (s.pushingOrders) {
      s.pushOrdersPending = true;
    }
    if (s.ordersTimer) clearTimeout(s.ordersTimer);
    s.ordersTimer = setTimeout(() => {
      s.ordersTimer = null;
      void flushOrderPush();
    }, 250);
  }, [orders, isOwnerLoggedIn, isServiceLoggedIn, customerSessionOk, currentCustomer?.customerNumber, syncReady, syncEpoch]);

  // Immediate recovery flush when browser regains connectivity, returns to foreground, or customer taps Retry
  useEffect(() => {
    const triggerPendingOrderFlush = () => {
      const s = syncRef.current;
      const L = liveRef.current;
      const hasIdentity =
        L.isOwnerLoggedIn || L.isServiceLoggedIn || Boolean(L.customerSessionOk && L.currentCustomer?.customerNumber);
      if (!hasIdentity || s.orderPushAuthHalted || isRateLimited()) return;
      const queued = getPendingOrderOutboxSnapshot();
      const latestOrders: CustomerOrder[] = Array.isArray(L.orders) ? L.orders : [];
      const hasDirty =
        queued.length > 0 ||
        latestOrders.some((o) => !SAMPLE_ORDER_IDS.has(o.id) && s.ordersSnap.get(o.id) !== JSON.stringify(o));
      if (!hasDirty) return;
      if (s.ordersTimer) {
        clearTimeout(s.ordersTimer);
        s.ordersTimer = null;
      }
      if (!s.pushingOrders) {
        void flushOrderPush();
      } else {
        s.pushOrdersPending = true;
      }
    };
    const onOnline = () => {
      clearRateLimit();
      triggerPendingOrderFlush();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        triggerPendingOrderFlush();
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('np-retry-pending-orders', triggerPendingOrderFlush);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('np-retry-pending-orders', triggerPendingOrderFlush);
      document.removeEventListener('visibilitychange', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cross-tab sync for orders & store settings: a customer order placed in one tab
  // appears live for the manager in another tab, and owner changes (name, logo,
  // colours, discount) reach the customer tab without a manual refresh.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === REPLACED_ACK_KEY) {
        replacedAckRef.current = e.newValue === '1';
        if (replacedAckRef.current) setSessionReplaced(false);
        return;
      }
      if (!e.newValue) return;
      try {
        if (e.key === STORAGE_KEYS.ORDERS) {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) {
            const L2 = liveRef.current;
            setOrders(sanitizeOrders(parsed).filter((o) => !isOrderGone(o, Boolean(L2.isOwnerLoggedIn || L2.isServiceLoggedIn))));
          }
        } else if (e.key === STORAGE_KEYS.SETTINGS) {
          const parsed = JSON.parse(e.newValue);
          setSettings((prev) => {
            const next = { ...prev, ...parsed };
            liveRef.current.settings = next;
            syncRef.current.settingsJson = JSON.stringify(next);
            return next;
          });
        }
      } catch (err) {
        console.error('Cross-tab sync error:', err);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Customer filter orders
  const customerOrders = orders.filter(
    (o) => currentCustomer && o.customerNumber === currentCustomer.customerNumber
  );

  // Settings updater
  const updateSetting = <K extends keyof StoreSettings>(key: K, value: StoreSettings[K]) => {
    syncRef.current.settingsRev++;
    setSettings((prev) => {
      const updated = { ...prev, [key]: value };
      try {
        localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(updated));
      } catch (e) {
        console.warn("Settings storage error", e);
      }
      return updated;
    });
  };

  const updateSettings = (partial: Partial<StoreSettings>) => {
    syncRef.current.settingsRev++;
    setSettings((prev) => {
      const updated = { ...prev, ...partial };
      try {
        localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(updated));
      } catch (e) {
        console.warn("Settings storage error", e);
      }
      return updated;
    });
  };

  // Commit settings atomically: waits for any loading animation first if requested, pushes ONLY the changed
  // partial patch to the server, and applies the server's authoritative state to Hub + localStorage.
  const saveSettingsNow = async (
    partial: Partial<StoreSettings>,
    opts?: { deferBeforeMs?: number }
  ): Promise<boolean> => {
    if (!isOwnerLoggedIn) return false;
    if (opts?.deferBeforeMs && opts.deferBeforeMs > 0) {
      await new Promise((r) => setTimeout(r, opts.deferBeforeMs));
    }
    const s = syncRef.current;
    if (s.settingsTimer) {
      clearTimeout(s.settingsTimer);
      s.settingsTimer = null;
    }
    s.pushingSettings = true;
    s.settingsRev++;
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: syncHeaders(),
        credentials: 'include',
        body: JSON.stringify({
          settings: partial,
          partial: true,
          ...(s.sv > 0 ? { baseSv: s.sv } : {})
        })
      });
      if (!res.ok) return false;
      const d = await res.json().catch(() => null);
      if (d && typeof d.sv === 'number') {
        s.sv = d.sv;
      }
      const nextSettings: StoreSettings =
        d?.settings && typeof d.settings === 'object'
          ? { ...liveRef.current.settings, ...d.settings, ...partial }
          : { ...liveRef.current.settings, ...partial };
      const targetJson = JSON.stringify(nextSettings);
      s.settingsJson = targetJson;
      liveRef.current.settings = nextSettings;
      setSettings(nextSettings);
      try {
        localStorage.setItem(STORAGE_KEYS.SETTINGS, targetJson);
      } catch (e) {
        console.warn('Settings storage error', e);
      }
      return true;
    } catch {
      return false;
    } finally {
      s.pushingSettings = false;
    }
  };

  const resetTotalSales = async (): Promise<{ ok: boolean; error?: string; salesResetAt?: string }> => {
    if (!isOwnerLoggedIn) return { ok: false, error: 'Owner login required.' };
    try {
      const res = await fetch('/api/sales/reset', {
        method: 'POST',
        headers: syncHeaders(),
        credentials: 'include',
        body: '{}'
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.ok || !body?.salesResetAt) {
        return { ok: false, error: body?.error || 'Could not reset total sales right now.' };
      }
      const salesResetAt = String(body.salesResetAt);
      const s = syncRef.current;
      if (s.settingsTimer) {
        clearTimeout(s.settingsTimer);
        s.settingsTimer = null;
      }
      s.settingsRev++;
      const nextSettings: StoreSettings = { ...liveRef.current.settings, salesResetAt };
      const nextSettingsJson = JSON.stringify(nextSettings);
      s.settingsJson = nextSettingsJson;
      if (typeof body.sv === 'number') s.sv = Math.max(s.sv, body.sv);
      liveRef.current.settings = nextSettings;
      setSettings(nextSettings);
      try { localStorage.setItem(STORAGE_KEYS.SETTINGS, nextSettingsJson); } catch { /* quota */ }

      if (typeof body.gv === 'number' && body.gv > s.gv) {
        if (s.groupsTimer) {
          clearTimeout(s.groupsTimer);
          s.groupsTimer = null;
        }
        s.catalogRev++;
        const stripOos = (arr: ProductGroup[]) =>
          arr.map((g) => ({
            ...g,
            items: (g.items || []).map((it) => {
              if (!(it as any)?.oosCount) return it;
              const { oosCount: _omit, ...rest } = it as any;
              return rest as ProductItem;
            })
          }));
        const nextPublished = stripOos(liveRef.current.publishedGroups);
        const nextPublishedJson = JSON.stringify(nextPublished);
        s.groupsJson = nextPublishedJson;
        s.gv = Math.max(s.gv, body.gv);
        liveRef.current.publishedGroups = nextPublished;
        setGroups((prev) => stripOos(prev));
        setPublishedGroups(nextPublished);
        try {
          localStorage.setItem(STORAGE_KEYS.GROUPS, nextPublishedJson);
          localStorage.setItem(STORAGE_KEYS.STAGED_GROUPS, nextPublishedJson);
        } catch { /* quota */ }
      }

      return { ok: true, salesResetAt };
    } catch {
      return { ok: false, error: 'Could not reach the server. Total sales were not reset.' };
    }
  };

  // Publish / Revert
  const publishChanges = () => {
    setPublishedGroups(groups);
    try {
      localStorage.setItem(STORAGE_KEYS.GROUPS, JSON.stringify(groups));
      setHasStagedChanges(false);
    } catch (e) {
      console.warn("Publish failed", e);
    }
  };

  const revertChanges = () => {
    setGroups(publishedGroups);
    setHasStagedChanges(false);
  };

  // Core persistent sync helper: guarantees state and storage keys (GROUPS & STAGED_GROUPS) stay authoritative and synchronous
  const updateAuthoritativeGroups = (incoming: ProductGroup[], immediate = false) => {
    // every product always has its own unique code (new uploads get one here; existing codes never change)
    const nextGroups = assignProductSlugs(assignProductCodes(incoming).groups).groups;
    syncRef.current.catalogRev++;
    if (immediate) {
      void pushGroupsNow(nextGroups);
    }
    groupsRef.current = nextGroups;
    setGroups(nextGroups);
    setPublishedGroups(nextGroups);
    setHasStagedChanges(false);
    try {
      const serialized = JSON.stringify(nextGroups);
      localStorage.setItem(STORAGE_KEYS.GROUPS, serialized);
      localStorage.setItem(STORAGE_KEYS.STAGED_GROUPS, serialized);
      try {
        window.dispatchEvent(new CustomEvent('np_catalog_sync', { detail: { groups: nextGroups } }));
      } catch {
        // safe ignore in non-browser env
      }
    } catch (e) {
      console.warn("Storage sync error:", e);
    }
  };
  const updateAuthoritativeGroupsRef = useRef(updateAuthoritativeGroups);
  updateAuthoritativeGroupsRef.current = updateAuthoritativeGroups;

  // Preload smart size chart generator only when the Owner signs in (never on customer boot)
  useEffect(() => {
    if (isOwnerLoggedIn) {
      preloadOwnerSizeChart();
    }
  }, [isOwnerLoggedIn]);

  // Automatically resize & compress replaced product images in case any caller passes an unoptimized data URL
  const optimizeReplacedProductImagesInBackground = async (productId: string, candidateUrls: string[]) => {
    if (!productId || candidateUrls.length === 0) return;
    const rawDataUrls = candidateUrls.filter(
      (u): u is string => typeof u === 'string' && u.startsWith('data:image/')
    );
    if (rawDataUrls.length === 0) return;

    const { optimizeReplacedImageDataUrl, shouldOptimizeDataUrl } = await import('../utils/imageOptimizer');
    const uniqueCandidates = Array.from(
      new Set(rawDataUrls.filter((u) => shouldOptimizeDataUrl(u)))
    );
    if (uniqueCandidates.length === 0) return;

    const replacements = new Map<string, string>();
    for (const url of uniqueCandidates) {
      const res = await optimizeReplacedImageDataUrl(url, { square: true });
      if (res.changed && res.dataUrl && res.dataUrl !== url) {
        replacements.set(url, res.dataUrl);
      }
    }
    if (replacements.size === 0) return;

    const swap = (u: string) => replacements.get(u) ?? u;
    let touched = false;
    let updatedProduct: ProductItem | null = null;
    const nextGroups = groupsRef.current.map((g) => ({
      ...g,
      items: (g.items || []).map((it) => {
        if (it.id !== productId) return it;
        const nextImageUrl = swap(it.imageUrl);
        const nextImages = Array.isArray(it.images) ? it.images.map(swap) : it.images;
        const nextBackImages = Array.isArray(it.backImages) ? it.backImages.map(swap) : it.backImages;
        const nextExtraAngles = Array.isArray(it.extraAngles)
          ? it.extraAngles.map((arr) => (Array.isArray(arr) ? arr.map(swap) : arr))
          : it.extraAngles;
        const nextComboParts = Array.isArray(it.comboParts)
          ? it.comboParts.map((p) => ({ ...p, imageUrl: swap(p.imageUrl) }))
          : it.comboParts;

        const changedHere =
          nextImageUrl !== it.imageUrl ||
          JSON.stringify(nextImages) !== JSON.stringify(it.images) ||
          JSON.stringify(nextBackImages) !== JSON.stringify(it.backImages) ||
          JSON.stringify(nextExtraAngles) !== JSON.stringify(it.extraAngles) ||
          JSON.stringify(nextComboParts) !== JSON.stringify(it.comboParts);

        if (!changedHere) return it;
        touched = true;
        updatedProduct = {
          ...it,
          imageUrl: nextImageUrl,
          ...(nextImages ? { images: nextImages } : {}),
          ...(nextBackImages ? { backImages: nextBackImages } : {}),
          ...(nextExtraAngles ? { extraAngles: nextExtraAngles } : {}),
          ...(nextComboParts ? { comboParts: nextComboParts } : {})
        };
        return updatedProduct;
      })
    }));

    if (!touched) return;
    updateAuthoritativeGroupsRef.current(nextGroups);
    if (updatedProduct) {
      const prod: ProductItem = updatedProduct;
      setZoomedImage((prev) => {
        if (!prev || prev.product?.id !== productId) return prev;
        const imgs = Array.isArray(prod.images) && prod.images.length > 0 ? prod.images : [prod.imageUrl];
        const idx = Math.max(0, Math.min(prev.currentIndex || 0, imgs.length - 1));
        return {
          ...prev,
          url: imgs[idx] || prod.imageUrl,
          images: imgs,
          currentIndex: idx,
          product: prod
        };
      });
    }
  };

  // Service layer: analyze product names & subcategories via Gemini and apply the inferred size chart type
  const inferProductSizeChart = async (input: SmartSizeChartInput): Promise<GeminiSizeChartInference> => {
    const resolvedInput: SmartSizeChartInput = {
      ...input,
      categoryName: input.categoryName || (input.category ? getCategoryById(input.category)?.name : undefined)
    };
    setSizeChartAiStatus((prev) => ({ ...prev, pendingCount: prev.pendingCount + 1 }));
    try {
      const { inferSizeChartWithGemini } = await import('../services/sizeChartAiService');
      const result = await inferSizeChartWithGemini(resolvedInput, syncHeaders());
      setSizeChartAiStatus((prev) => ({
        pendingCount: Math.max(0, prev.pendingCount - 1),
        lastInferred: {
          productName: String(resolvedInput.name || resolvedInput.subcategory || resolvedInput.category || 'Product'),
          chartCategory: result.chartCategory,
          audienceLabel: result.audienceLabel,
          garmentLabel: result.garmentLabel,
          source: result.source,
          reason: result.reason
        }
      }));
      return result;
    } catch (err) {
      setSizeChartAiStatus((prev) => ({ ...prev, pendingCount: Math.max(0, prev.pendingCount - 1) }));
      throw err;
    }
  };

  const scheduleGeminiSizeChartForItems = (tasks: SizeChartInferenceTask[]) => {
    if (!tasks || tasks.length === 0) return;

    void (async () => {
      const resolvedUpdates = new Map<string, { expectedInitialChart: string; nextChart: string; removeChart: boolean }>();

      for (const task of tasks) {
        try {
          const inference = await inferProductSizeChart(task.input);
          const nextChart = (inference.chart || '').trim();
          const removeChart = inference.garmentType === 'none' || !nextChart;
          const normalizedExpected = task.expectedInitialChart.trim();

          if (removeChart ? Boolean(normalizedExpected) : nextChart !== normalizedExpected) {
            resolvedUpdates.set(task.itemId, {
              expectedInitialChart: normalizedExpected,
              nextChart,
              removeChart
            });
          }
        } catch {
          // Non-blocking fallback: initial smart chart remains in place
        }
      }

      if (resolvedUpdates.size === 0) return;

      const latestGroups = groupsRef.current;
      let changed = false;

      const nextGroups = latestGroups.map((g) => {
        let groupChanged = false;
        const nextItems = (g.items || []).map((it) => {
          const patch = resolvedUpdates.get(it.id);
          if (!patch) return it;
          // Respect any manual chart edits the owner may have performed while Gemini was running
          const currentChart = (it.sizeChart || '').trim();
          if (currentChart !== patch.expectedInitialChart) return it;

          groupChanged = true;
          changed = true;
          if (patch.removeChart) {
            const { sizeChart: _omitted, ...rest } = it;
            return rest as ProductItem;
          }
          return {
            ...it,
            sizeChart: patch.nextChart
          };
        });

        return groupChanged ? { ...g, items: nextItems } : g;
      });

      if (changed) {
        updateAuthoritativeGroupsRef.current(nextGroups);
      }
    })();
  };

  // Existing products that have no code yet (added before this feature) get one as soon as the owner is signed in
  useEffect(() => {
    if (!isOwnerLoggedIn || !syncReady) return;
    const coded = assignProductCodes(publishedGroups);
    const slugged = assignProductSlugs(coded.groups);
    if (coded.changed > 0 || slugged.changed > 0) updateAuthoritativeGroups(slugged.groups);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publishedGroups, isOwnerLoggedIn, syncReady]);

  // Group, product, and image catalog actions (extracted to ./storeCatalogActions.ts)
  const {
    addGroup,
    updateGroup,
    deleteGroup,
    addItemToGroup,
    updateItem,
    deleteItem,
    confirmDeleteProduct,
    addNewProduct,
    addMultipleIndividualProducts,
    addGroupWithItems,
    addImagesToGroup,
    deleteChoiceFromGroup,
    addImagesToProduct,
    deleteProductImage,
    replaceProductImage,
    replaceProductBack,
    addBulkProducts
  } = createCatalogActions({
    groups,
    groupsRef,
    syncRef,
    pendingDeleteProduct,
    orderTargetItem,
    editingItem,
    zoomedImage,
    updateAuthoritativeGroups,
    pushGroupsNow,
    optimizeReplacedProductImagesInBackground,
    scheduleGeminiSizeChartForItems,
    setGroups,
    setPublishedGroups,
    setHasStagedChanges,
    setOrderTargetItem,
    setEditingItem,
    setZoomedImage,
    setFloatingGroup,
    setPendingDeleteProduct,
    setIsAddProductOpen,
    setIsAddGroupOpen
  });

  // Pricing & Discount
  // Wake up only at exact category-sale transition moments (start, 2h ending-soon threshold, end)
  // instead of polling every 5s and forcing full-app re-renders while a timed sale is active.
  const [priceClock, setPriceClock] = useState<number>(() => Date.now());
  const saleStartsAt = settings.categorySale?.startsAt || 0;
  const saleEndsAt = settings.categorySale?.endsAt || 0;
  useEffect(() => {
    if (!saleEndsAt && !saleStartsAt) return;
    const now = Date.now();
    const candidates: number[] = [];
    if (saleStartsAt > now) candidates.push(saleStartsAt);
    if (saleEndsAt > now) {
      const endingSoonAt = saleEndsAt - 2 * 3_600_000;
      if (endingSoonAt > now) candidates.push(endingSoonAt);
      candidates.push(saleEndsAt);
    }
    if (candidates.length === 0) return;
    const nextBoundary = Math.min(...candidates);
    // Clamp below 32-bit signed setTimeout max (~24.8 days) so long timers never fire immediately
    const delay = Math.min(2_147_000_000, Math.max(250, nextBoundary - now + 150));
    const id = window.setTimeout(() => setPriceClock(Date.now()), delay);
    return () => window.clearTimeout(id);
  }, [saleEndsAt, saleStartsAt, priceClock]);
  // a product saved without its own category takes its group's, like everywhere else in the app
  const groupOfProduct = useMemo(() => {
    const m = new Map<string, { category?: string; subcategory?: string; gender?: string }>();
    for (const g of groups) for (const it of g.items || []) m.set(it.id, { category: g.category, subcategory: g.subcategory, gender: g.gender });
    return m;
  }, [groups]);
  const pricingSettings = useMemo(
    () => ({
      isDiscountActive: settings.isDiscountActive,
      discountPercent: settings.discountPercent,
      categorySale: settings.categorySale
    }),
    [settings.isDiscountActive, settings.discountPercent, settings.categorySale]
  );
  const getPriceInfo = useCallback(
    (product: { id?: string; price: number; category?: string; subcategory?: string; gender?: string }): PriceInfo => {
      const grp = product.id ? groupOfProduct.get(product.id) : undefined;
      const cat = itemCategoryId(product, grp);
      const sub = (product.subcategory || '').trim() || (grp?.subcategory || '').trim();
      return computePrice(product.price, cat, pricingSettings, Math.max(priceClock, Date.now()), { productId: product.id, subcategory: sub });
    },
    [groupOfProduct, pricingSettings, priceClock]
  );
  const getEffectivePrice = useCallback(
    (originalPrice: number, product?: { id?: string; category?: string; subcategory?: string; gender?: string }): number => {
      const grp = product?.id ? groupOfProduct.get(product.id) : undefined;
      const cat = product ? itemCategoryId(product, grp) : undefined;
      const sub = product ? ((product.subcategory || '').trim() || (grp?.subcategory || '').trim()) : undefined;
      return computePrice(
        originalPrice,
        cat,
        pricingSettings,
        Math.max(priceClock, Date.now()),
        product ? { productId: product.id, subcategory: sub } : undefined
      ).price;
    },
    [groupOfProduct, pricingSettings, priceClock]
  );

  // ── Categories & subcategories ─────────────────────────────────────────────
  // One list for everyone: the owner edits it here, it is saved on the server (settings.categoryTree) and the
  // customer shop reads the very same record. Products only point at a category by its id, so renaming,
  // hiding, reordering or removing a category never changes a product.
  const allCategories = useMemo(
    () => resolveCategories(settings),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings.categoryTree, settings.customCategories, settings.removedCategoryIds]
  );
  const categories = useMemo(() => visibleCategories(allCategories), [allCategories]);
  setActiveCategories(allCategories); // the helper functions in data/categories.ts read this list

  const {
    addCategory,
    updateCategory,
    removeCategory,
    restoreCategory,
    purgeCategory,
    moveCategory,
    addSubcategory,
    updateSubcategory,
    removeSubcategory,
    moveSubcategory,
    addCustomCategoryTile,
    removeCategoryTile,
    restoreCategoryTile,
    resetAllCategoryTitles
  } = createCategoryActions({
    groups,
    liveRef,
    syncRef,
    setSettings,
    updateSetting
  });

  // Notification transition refs (cleared on portal logout via clearPortalClientData)
  const prevOrdersStatusRef = useRef<Map<string, OrderStatus>>(new Map());
  const prevChatUnreadRef = useRef<number | null>(null);

  // Customer, owner, and manager authentication, session cleanup, and profile actions (extracted to storeAuthActions.ts)
  const {
    clearPortalClientData,
    registerCustomer,
    loginCustomer,
    loginUnified,
    sendCustomerEmailCode,
    forgotCustomerPin,
    resetCustomerPin,
    changeCustomerPin,
    setCustomerRecoveryEmail,
    logoutCustomer,
    updateCustomerPreferences,
    updateCustomerProfile,
    loginOwner,
    pollOwnerApproval,
    resendOwnerApproval,
    logoutOwner,
    changeOwnerPassword,
    changeOwnerCredentials,
    loginService,
    logoutService,
    changeServicePasskey,
    changeServiceCredentials
  } = createAuthActions({
    settings,
    currentCustomer,
    customerSessionOk,
    sessionToken,
    liveRef,
    syncRef,
    groupsRef,
    prevOrdersStatusRef,
    prevChatUnreadRef,
    syncHeaders,
    clearAuthNoticeAcks,
    markLogoutNoticeGuard,
    persistSessionTokenFallback,
    setSessionToken,
    setCustomerSessionOk,
    setCurrentCustomer,
    setSavedCustomers,
    setIsOwnerLoggedIn,
    setIsServiceLoggedIn,
    setActivePortal,
    setCurrentScreen,
    setIsCustomerAuthOpen,
    setSessionBlacklisted,
    setOrders,
    setDirectChatThreads,
    setCustomerChatThreads,
    setInboxMessages,
    setIsCustomerChatOpen,
    setIsManagerChatOpen,
    setCustomerChatOrderRef,
    setPublishedGroups,
    setGroups,
    setHasStagedChanges,
    setSettings,
    updateSetting
  });

  updateCustomerPrefsRef.current = updateCustomerPreferences;

  // Hydrate or reset productGridColumns strictly when the active signed-in identity changes.
  // Ensures Home Page, Customer A, Customer B, and Staff never leak grid layouts into one another.
  const activeGridScopeKey =
    currentScreen !== 'store'
      ? 'guest'
      : isOwnerLoggedIn
      ? 'staff:owner'
      : isServiceLoggedIn
      ? 'staff:service'
      : customerSessionOk && currentCustomer?.customerNumber
      ? `customer:${currentCustomer.customerNumber}`
      : 'guest';

  const customerServerGridCols: 1 | 2 | 3 | 4 | null =
    activeGridScopeKey.startsWith('customer:') &&
    (currentCustomer?.preferences?.gridColumns === 1 ||
      currentCustomer?.preferences?.gridColumns === 2 ||
      currentCustomer?.preferences?.gridColumns === 3 ||
      currentCustomer?.preferences?.gridColumns === 4)
      ? currentCustomer.preferences.gridColumns
      : null;

  useEffect(() => {
    if (activeGridScopeKey === 'guest') {
      if (gridColsSyncRef.current?.timer != null) {
        window.clearTimeout(gridColsSyncRef.current.timer);
      }
      gridColsSyncRef.current = null;
      setProductGridColumnsState(4);
      return;
    }

    if (activeGridScopeKey.startsWith('staff:')) {
      if (gridColsSyncRef.current?.timer != null) {
        window.clearTimeout(gridColsSyncRef.current.timer);
      }
      gridColsSyncRef.current = null;
      let staffCols = 4;
      try {
        const saved = parseInt(localStorage.getItem('np_staff_cols_v1') || '', 10);
        if (saved === 1 || saved === 2 || saved === 3 || saved === 4) staffCols = saved;
      } catch {}
      setProductGridColumnsState(staffCols);
      return;
    }

    const custNum = activeGridScopeKey.slice('customer:'.length);
    if (gridColsSyncRef.current && gridColsSyncRef.current.customerNumber !== custNum) {
      if (gridColsSyncRef.current.timer != null) {
        window.clearTimeout(gridColsSyncRef.current.timer);
      }
      gridColsSyncRef.current = null;
    }

    // Do not clobber an active local change while its debounced save is pending/in-flight for this account
    if (gridColsSyncRef.current && gridColsSyncRef.current.customerNumber === custNum) {
      return;
    }

    const scopedLocal = readCustomerScopedGridCols(custNum);
    const resolved = customerServerGridCols ?? scopedLocal ?? 4;
    setProductGridColumnsState(resolved);
    if (customerServerGridCols !== null) {
      try {
        localStorage.setItem(`np_cust_cols_v1:${custNum}`, String(customerServerGridCols));
      } catch {}
    }
  }, [activeGridScopeKey, customerServerGridCols]);

  useEffect(() => {
    return () => {
      if (gridColsSyncRef.current?.timer != null) {
        window.clearTimeout(gridColsSyncRef.current.timer);
      }
    };
  }, []);

  // Orders, promo validation, inbox reads, and stock cascade actions (extracted to storeOrderActions.ts)
  const {
    checkPromoCode,
    placeOrder,
    cancelOrder,
    cancelOrderItem,
    cancelAllOrders,
    markOrderDone,
    addOrderServiceNote,
    updateOrderStatus,
    batchUpdateOrderStatus,
    batchMarkOrderPacking,
    markInboxRead,
    markOutOfStock,
    restockProduct,
    restockOrders
  } = createOrderActions({
    groups,
    orders,
    settings,
    currentCustomer,
    customerSessionOk,
    isOwnerLoggedIn,
    sessionToken,
    liveRef,
    syncRef,
    syncHeaders,
    getEffectivePrice,
    setOrders,
    setCartPulseCount,
    setIsCustomerAuthOpen,
    setInboxMessages
  });

  // (updateOrderStatus, batchUpdateOrderStatus, batchMarkOrderPacking provided by createOrderActions above)

  // Monitor order status transitions for customer notifications (dispatched & completed)
  const initialNotifMountRef = useRef<boolean>(true);

  useEffect(() => {
    setNotificationBrand(settings.shopName);
    if (initialNotifMountRef.current) {
      // On initial mount, initialize existing orders without firing old alerts
      orders.forEach((o) => {
        prevOrdersStatusRef.current.set(o.id, o.status);
      });
      initialNotifMountRef.current = false;
      return;
    }

    const prevStatuses = prevOrdersStatusRef.current;
    const isCustomerActive = customerSessionOk && !isOwnerLoggedIn && !isServiceLoggedIn;
    const custNum = currentCustomer?.customerNumber;
    const custPhone = currentCustomer?.phone;

    orders.forEach((order) => {
      // Check if order belongs to the currently authenticated customer
      const isMyOrder = isCustomerActive && Boolean(
        (custNum && order.customerNumber === custNum) ||
        (custPhone && order.phone === custPhone)
      );

      const oldStatus = prevStatuses.get(order.id);

      if (isMyOrder && oldStatus) {
        // Milestone 1: Dispatch notification
        if (oldStatus !== 'out_for_delivery' && order.status === 'out_for_delivery') {
          queueOrderNotification(order, 'dispatch');
        }
        // Milestone 2: Order completed notification
        else if (oldStatus !== 'completed' && order.status === 'completed') {
          queueOrderNotification(order, 'completed');
          window.dispatchEvent(new CustomEvent('np-feedback-updated'));
        }
      }

      prevStatuses.set(order.id, order.status);
    });
  }, [orders, customerSessionOk, isOwnerLoggedIn, isServiceLoggedIn, currentCustomer?.customerNumber, currentCustomer?.phone, settings.shopName]);

  // (markInboxRead, markOutOfStock, restockProduct, restockOrders provided by createOrderActions above)

  const customerChatThreadsByChannel = useMemo(() => {
    let owner: DirectChatThread | null = null;
    let manager: DirectChatThread | null = null;
    for (const t of customerChatThreads) {
      if (!t) continue;
      if (t.channel === 'owner') owner = t;
      else manager = t;
    }
    return { owner, manager };
  }, [customerChatThreads]);

  const directChatThread = useMemo(
    () => customerChatThreadsByChannel[customerChatChannel] || customerChatThreads[0] || null,
    [customerChatThreadsByChannel, customerChatChannel, customerChatThreads]
  );

  // Every signed-in customer account (including newly created accounts and accounts whose
  // older orders or 24h threads have expired) keeps permanent access to the Customer Hub Message Box.
  const canCustomerDirectChat = useMemo(
    () => Boolean(currentCustomer?.customerNumber && !isOwnerLoggedIn && !isServiceLoggedIn),
    [currentCustomer?.customerNumber, isOwnerLoggedIn, isServiceLoggedIn]
  );

  const chatUnreadCount = useMemo(() => {
    const nowMs = Date.now();
    const countValidUnread = (threads: DirectChatThread[], role: 'staff' | 'customer'): number =>
      threads.reduce((sum, t) => {
        if (!t || !Array.isArray(t.messages) || t.messages.length === 0) return sum;
        const exp = new Date(t.expiresAt).getTime();
        if (Number.isFinite(exp) && exp <= nowMs) return sum;
        const declared = Math.max(0, Number(role === 'staff' ? t.unreadForManager : t.unreadForCustomer) || 0);
        if (declared === 0) return sum;
        const actual = t.messages.reduce((n, m) => {
          if (!m || m.readAt) return n;
          const fromCounterparty = role === 'staff'
            ? m.senderRole === 'customer'
            : m.senderRole === 'manager' || m.senderRole === 'owner';
          return fromCounterparty ? n + 1 : n;
        }, 0);
        return sum + Math.min(declared, actual);
      }, 0);

    if (isOwnerLoggedIn || isServiceLoggedIn) {
      return countValidUnread(directChatThreads, 'staff');
    }
    if (currentCustomer?.customerNumber && customerSessionOk) {
      return countValidUnread(customerChatThreads, 'customer');
    }
    return 0;
  }, [isOwnerLoggedIn, isServiceLoggedIn, directChatThreads, currentCustomer?.customerNumber, customerSessionOk, customerChatThreads]);

  const chatIdentityKey = isOwnerLoggedIn
    ? 'owner'
    : isServiceLoggedIn
    ? 'service'
    : customerSessionOk && currentCustomer?.customerNumber
    ? `cust:${currentCustomer.customerNumber}`
    : '';
  useEffect(() => {
    prevChatUnreadRef.current = null;
  }, [chatIdentityKey]);
  useEffect(() => {
    if (!syncReady || !chatIdentityKey) return;
    if (prevChatUnreadRef.current === null) {
      prevChatUnreadRef.current = chatUnreadCount;
      return;
    }
    if (chatUnreadCount > prevChatUnreadRef.current) {
      playNotificationChime();
    }
    prevChatUnreadRef.current = chatUnreadCount;
  }, [chatUnreadCount, syncReady, chatIdentityKey]);

  // Direct customer <-> owner/manager chat actions (extracted to storeDirectChatActions.ts)
  const {
    markDirectChatRead,
    sendDirectChatMessage,
    openCustomerChat,
    closeCustomerChat
  } = createDirectChatActions({
    sessionToken,
    isOwnerLoggedIn,
    isServiceLoggedIn,
    customerChatChannel,
    customerChatThreadsByChannel,
    syncRef,
    setDirectChatThreads,
    setCustomerChatThreads,
    setCustomerChatChannel,
    setCustomerChatOrderRef,
    setIsCustomerChatOpen
  });

  const exitCurrentPortal = () => {
    stopGridAudioIfLoaded();
    // Locks sessions and logs out asynchronously on server so user must re-enter ID & password/passkey
    const tok = getClientSessionToken() || sessionToken;
    fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        ...(tok ? { Authorization: `Bearer ${tok}` } : {})
      }
    }).catch(() => {});
    setIsOwnerLoggedIn(false);
    setIsServiceLoggedIn(false);
    setCustomerSessionOk(false);
    setSessionToken('');
    setCurrentCustomer(null);
    clearPortalClientData();
    setActivePortal('customer');
    setCurrentScreen('welcome');
  };

  // Shop Data Backup, Photo Optimization & Chunked Restore (lazily loaded from storeBackupActions.ts)
  const exportShopDataBackup = async (onProgress?: (done: number, total: number) => void) => {
    const { runExportShopDataBackup } = await import('./storeBackupActions');
    return runExportShopDataBackup({ groups, orders, currentCustomer, savedCustomers, settings, onProgress });
  };

  const shrinkExistingPhotos = async () => {
    const { runShrinkExistingPhotos } = await import('./storeBackupActions');
    return runShrinkExistingPhotos({ groups, settings, updateAuthoritativeGroups, updateSettings });
  };

  const restoreShopDataBackup = async (
    jsonText: string,
    onProgress?: (done: number, total: number) => void,
    options?: { ignoreChecksumMismatch?: boolean; onStage?: (label: string, percent: number) => void }
  ) => {
    const { runRestoreShopDataBackup } = await import('./storeBackupActions');
    return runRestoreShopDataBackup({
      jsonText,
      onProgress,
      options,
      syncHeaders,
      updateAuthoritativeGroups,
      getSyncState: () => syncRef.current,
      syncPoll
    });
  };

  const getShopDataResetPreview = () => {
    const totalItems = groups.reduce((sum, g) => sum + (Array.isArray(g?.items) ? g.items.length : 0), 0);
    return {
      productGroupsCount: groups.length,
      productItemsCount: totalItems,
      ordersCount: orders.length,
      customerSessionActive: Boolean(currentCustomer),
      activeCustomerName: currentCustomer?.name || currentCustomer?.username,
      // Only products are deleted. Orders, customers and settings stay.
      storageKeysTargeted: [STORAGE_KEYS.GROUPS, STORAGE_KEYS.STAGED_GROUPS]
    };
  };

  // Step 1 of "Delete all products": the server starts its own 60-second clock
  const startShopDataResetTimer = async () => {
    try {
      const r = await fetch('/api/reset/start', { method: 'POST', headers: syncHeaders(), credentials: 'include', body: '{}' });
      const body = await r.json().catch(() => ({} as any));
      if (!r.ok || !body.ok) {
        return { ok: false, requiredSeconds: 60, error: body.error || 'Could not start the timer. Please sign in as the owner.' };
      }
      return { ok: true, requiredSeconds: Number(body.requiredSeconds) || 60 };
    } catch {
      return { ok: false, requiredSeconds: 60, error: 'Could not reach the server. Nothing was deleted.' };
    }
  };

  const cancelShopDataResetTimer = () => {
    try { void fetch('/api/reset/cancel', { method: 'POST', headers: syncHeaders(), credentials: 'include', body: '{}' }); } catch { /* ignore */ }
  };

  // Step 2: after the 60 seconds, delete every product and its photos for good.
  // This device is cleared only AFTER the server confirms, so the screen never claims
  // "deleted" while the products are still safe on the server (they would come back).
  const executeApprovedShopDataReset = async () => {
    const empty = { products: 0, groups: 0, photos: 0 };
    let body: any;
    try {
      const r = await fetch('/api/reset', { method: 'POST', headers: syncHeaders(), credentials: 'include', body: '{}' });
      body = await r.json().catch(() => ({}));
      if (!r.ok || !body.ok) {
        return { success: false, error: body.error || 'The server refused to delete. Nothing was deleted.', deletedCount: empty };
      }
    } catch {
      return { success: false, error: 'Could not reach the server. Nothing was deleted.', deletedCount: empty };
    }

    // The owner has now cleared the catalog on purpose: never bring demo products back
    try {
      localStorage.setItem(STORAGE_KEYS.CLEARED_FLAG, 'true');
      localStorage.setItem(STORAGE_KEYS.GROUPS, '[]');
      localStorage.setItem(STORAGE_KEYS.STAGED_GROUPS, '[]');
    } catch (e) {
      console.error('Failed writing reset storage state:', e);
    }
    const s = syncRef.current;
    if (s.groupsTimer) { clearTimeout(s.groupsTimer); s.groupsTimer = null; }
    s.catalogRev++;
    s.groupsJson = '[]';
    s.gv = Number(body.gv) || s.gv;

    setGroups([]);
    setPublishedGroups([]);
    setHasStagedChanges(false);
    try {
      window.dispatchEvent(new CustomEvent('np_catalog_sync', { detail: { groups: [] } }));
    } catch {
      // safe ignore in non-browser env
    }

    return {
      success: true,
      deletedCount: {
        products: Number(body.deleted?.products) || 0,
        groups: Number(body.deleted?.groups) || 0,
        photos: Number(body.deleted?.photos) || 0
      }
    };
  };

  return (
    <StoreContext.Provider
      value={{
        settings,
        updateSetting,
        updateSettings,
        resetTotalSales,
        isDarkMode,
        toggleTheme,
        gender,
        setGender,
        selectedCategory,
        setSelectedCategory,
        selectedSubcategory,
        setSelectedSubcategory,
        searchQuery,
        setSearchQuery,
        productGridColumns,
        setProductGridColumns,
        managerGridColumns,
        setManagerGridColumns,
        groups,
        hasStagedChanges,
        publishChanges,
        revertChanges,
        addGroup,
        updateGroup,
        deleteGroup,
        addItemToGroup,
        updateItem,
        deleteItem,
        currentCustomer,
        savedCustomers,
        registerCustomer,
        loginCustomer,
        sendCustomerEmailCode,
        forgotCustomerPin,
        resetCustomerPin,
        changeCustomerPin,
        setCustomerRecoveryEmail,
        isCustomerAuthenticated: Boolean(currentCustomer?.customerNumber) && customerSessionOk,
        logoutCustomer,
        sessionReplaced,
        dismissSessionReplaced: () => {
          replacedAckRef.current = true;
          try { localStorage.setItem(REPLACED_ACK_KEY, '1'); } catch {}
          setSessionReplaced(false);
        },
        sessionBlacklisted,
        dismissSessionBlacklisted: () => setSessionBlacklisted(null),
        updateCustomerProfile,
        updateCustomerPreferences,
        orders,
        customerOrders,
        cartPulseCount,
        placeOrder,
        checkPromoCode,
        cancelOrder,
        cancelOrderItem,
        cancelAllOrders,
        markOrderDone,
        getEffectivePrice,
        getPriceInfo,
        addCustomCategoryTile,
        removeCategoryTile,
        restoreCategoryTile,
        resetAllCategoryTitles,
        categories,
        allCategories,
        addCategory,
        updateCategory,
        removeCategory,
        restoreCategory,
        purgeCategory,
        moveCategory,
        addSubcategory,
        updateSubcategory,
        removeSubcategory,
        moveSubcategory,
        isManageTitlesOpen,
        setIsManageTitlesOpen,
        isCategorySaleOpen,
        setIsCategorySaleOpen,
        saveSettingsNow,
        isOwnerLoggedIn,
        catalogLoading: !syncReady && publishedGroups.length === 0,
        loginOwner,
        loginUnified,
        pollOwnerApproval,
        resendOwnerApproval,
        logoutOwner,
        changeOwnerPassword,
        changeOwnerCredentials,
        customerLiveStats,
        isServiceLoggedIn,
        loginService,
        logoutService,
        changeServicePasskey,
        changeServiceCredentials,
        updateOrderStatus,
        batchUpdateOrderStatus,
        batchMarkOrderPacking,
        exitCurrentPortal,
        inboxMessages,
        markInboxRead,
        markOutOfStock,
        restockProduct,
        restockOrders,
        directChatThread,
        customerChatThreads,
        customerChatThreadsByChannel,
        customerChatChannel,
        setCustomerChatChannel,
        directChatThreads,
        chatUnreadCount,
        canCustomerDirectChat,
        isCustomerChatOpen,
        customerChatOrderRef,
        openCustomerChat,
        closeCustomerChat,
        isManagerChatOpen,
        setIsManagerChatOpen,
        sendDirectChatMessage,
        markDirectChatRead,
        zoomedImage,
        setZoomedImage,
        orderTargetItem,
        setOrderTargetItem,
        editingItem,
        setEditingItem,
        isOrderManagerOpen,
        setIsOrderManagerOpen,
        isStoreCustomizerOpen,
        setIsStoreCustomizerOpen,
        isCustomerAuthOpen,
        setIsCustomerAuthOpen,
        isOwnerAuthOpen,
        setIsOwnerAuthOpen,
        isSlideMenuOpen,
        setIsSlideMenuOpen,
        isEditProfileOpen,
        setIsEditProfileOpen,
        isCustomerOrdersOpen,
        setIsCustomerOrdersOpen,
        currentScreen,
        authChecked,
        setCurrentScreen,
        activePortal,
        setActivePortal,
        addNewProduct,
        pendingDeleteProduct,
        setPendingDeleteProduct,
        confirmDeleteProduct,
        isAddProductOpen,
        setIsAddProductOpen,
        productDraft,
        setProductDraft,
        isAddGroupOpen,
        setIsAddGroupOpen,
        floatingGroup,
        setFloatingGroup,
        uploadCategory,
        setUploadCategory,
        addGroupWithItems,
        addImagesToGroup,
        deleteChoiceFromGroup,
        addImagesToProduct,
        replaceProductImage,
        replaceProductBack,
        deleteProductImage,
        addMultipleIndividualProducts,
        addOrderServiceNote,
        isServiceAuthOpen,
        setIsServiceAuthOpen,
        addBulkProducts,
        inferProductSizeChart,
        sizeChartAiStatus,
        exportShopDataBackup,
        restoreShopDataBackup,
        shrinkExistingPhotos,
        getShopDataResetPreview,
        startShopDataResetTimer,
        cancelShopDataResetTimer,
        executeApprovedShopDataReset,
        isDataResetModalOpen,
        setIsDataResetModalOpen,
        isOwnerProfileOpen,
        setIsOwnerProfileOpen,
        isPromoCodesOpen,
        setIsPromoCodesOpen
      }}
    >
      {children}
    </StoreContext.Provider>
  );
};

export const useStore = () => {
  const context = useContext(StoreContext);
  if (!context) {
    throw new Error('useStore must be used within a StoreProvider');
  }
  return context;
};
