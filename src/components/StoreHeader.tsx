import { OwnerReportsButton } from './ReportProblem';
import { OwnerReviewsButton } from './ProductFeedback';
import { InboxBell } from './CustomerInbox';
import LocationToggle from './LocationToggle';
import { ManagerProductLookup } from './ManagerProductLookup';
import { ShopName } from './ShopName';
import React, { useEffect, useRef, useState } from 'react';
import { useStore } from '../context/StoreContext';
import { isOpenOrderStatus } from '../utils/orderStatus';
import { BAG_LANDED_EVENT } from '../utils/flyToBag';
import { isAnimationClassDisabled } from '../utils/animations';
import { resolvePageDecor } from '../data/pageDecorThemes';
import { HeaderDecorTrim, HeaderFestiveParticles } from './PageDecorAtmosphere';
import {
  Menu,
  User,
  Send,
  CheckCircle,
  ShoppingBag,
  MessageSquare
} from 'lucide-react';
import { RollingNumber } from './CraftMotionPrimitives';
import { getBagTotalCount, useShoppingBag } from '../utils/shoppingBag';
import { getCustomGridPackById } from '../data/customGridPacks';
import { isAnimationRemoved } from '../utils/animations';
import {
  cancelWorldBlastIfLoaded,
  getWorldStyleFromPack,
  isWorldBlastRunningFast,
  stopGridAudioIfLoaded,
} from '../utils/worldFxBridge';

export const StoreHeader: React.FC = () => {
  const {
    settings,
    isOwnerLoggedIn,
    hasStagedChanges,
    publishChanges,
    setIsSlideMenuOpen,
    setIsEditProfileOpen,
    setIsCustomerOrdersOpen,
    currentCustomer,
    customerOrders,
    cartPulseCount,
    orderTargetItem,
    activePortal,
    setIsOwnerProfileOpen,
    productGridColumns,
    setProductGridColumns,
    managerGridColumns,
    setManagerGridColumns,
    canCustomerDirectChat,
    openCustomerChat,
    setIsManagerChatOpen,
    chatUnreadCount
  } = useStore();

  const [publishedToast, setPublishedToast] = useState(false);
  const [cartAnimSeq, setCartAnimSeq] = useState(0);
  const [isCartPulsing, setIsCartPulsing] = useState(false);
  const [bagLandSeq, setBagLandSeq] = useState(0);
  const [isBagBouncing, setIsBagBouncing] = useState(false);
  const [isBadgePopping, setIsBadgePopping] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const prevPulseRef = useRef(cartPulseCount);
  const pendingModalClosePulseRef = useRef(false);
  const prevOrderTargetRef = useRef(orderTargetItem);
  const orderTargetRef = useRef(orderTargetItem);
  orderTargetRef.current = orderTargetItem;
  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const bounceTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const badgeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const publishedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const triggerCartPulse = () => {
    if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
    if (badgeTimerRef.current) clearTimeout(badgeTimerRef.current);
    setCartAnimSeq((s) => s + 1);
    setIsCartPulsing(true);
    setIsBadgePopping(true);
    // Safety fallbacks if animations are suppressed via prefers-reduced-motion or owner settings
    pulseTimerRef.current = setTimeout(() => setIsCartPulsing(false), 1000);
    badgeTimerRef.current = setTimeout(() => setIsBadgePopping(false), 750);
  };

  const triggerBagBounce = () => {
    if (isAnimationClassDisabled(settingsRef.current, 'np-bag-land-bounce', 'flyToBag')) return;
    if (bounceTimerRef.current) clearTimeout(bounceTimerRef.current);
    if (badgeTimerRef.current) clearTimeout(badgeTimerRef.current);
    setBagLandSeq((s) => s + 1);
    setIsBagBouncing(true);
    setIsBadgePopping(true);
    bounceTimerRef.current = setTimeout(() => setIsBagBouncing(false), 660);
    badgeTimerRef.current = setTimeout(() => setIsBadgePopping(false), 750);
  };

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // Lazily preload heavy Web Audio & WebGL blast engines ONLY when this customer has
  // opted into Grid Pop-up animations or music so default shoppers download 0 kB on boot,
  // while keeping Grid 4 audio unlock & trigger 100% synchronous on tap (iOS Safari safe).
  const gridAudioModRef = useRef<typeof import('../utils/customGridAudio') | null>(null);
  const worldBlastModRef = useRef<typeof import('../utils/worldBlastOrchestrator') | null>(null);

  const gridPopupOptedIn =
    activePortal === 'customer' &&
    Boolean(currentCustomer) &&
    !(currentCustomer?.preferences?.closeGridPopup ?? true);
  const gridAnimsOptedIn = gridPopupOptedIn && Boolean(currentCustomer?.preferences?.gridAnimations);
  const gridMusicOptedIn = gridPopupOptedIn && Boolean(currentCustomer?.preferences?.gridMusic);

  useEffect(() => {
    if (!gridAnimsOptedIn && !gridMusicOptedIn) return;
    let cancelled = false;
    if (!gridAudioModRef.current) {
      void import('../utils/customGridAudio')
        .then((mod) => {
          if (!cancelled) gridAudioModRef.current = mod;
        })
        .catch(() => {});
    }
    if (gridAnimsOptedIn && !worldBlastModRef.current) {
      void import('../utils/worldBlastOrchestrator')
        .then((mod) => {
          if (!cancelled) worldBlastModRef.current = mod;
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [gridAnimsOptedIn, gridMusicOptedIn]);

  useEffect(() => {
    const onBagLanded = () => {
      triggerBagBounce();
    };
    window.addEventListener(BAG_LANDED_EVENT, onBagLanded);
    return () => {
      window.removeEventListener(BAG_LANDED_EVENT, onBagLanded);
    };
  }, []);

  useEffect(() => {
    const onScroll = () => {
      setIsScrolled((window.scrollY || 0) > 12);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
      if (bounceTimerRef.current) clearTimeout(bounceTimerRef.current);
      if (badgeTimerRef.current) clearTimeout(badgeTimerRef.current);
      if (publishedTimerRef.current) clearTimeout(publishedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (cartPulseCount > prevPulseRef.current) {
      prevPulseRef.current = cartPulseCount;
      if (orderTargetRef.current) {
        pendingModalClosePulseRef.current = true;
      }
      triggerCartPulse();
    }
  }, [cartPulseCount]);

  useEffect(() => {
    const wasOpen = Boolean(prevOrderTargetRef.current);
    prevOrderTargetRef.current = orderTargetItem;
    if (wasOpen && !orderTargetItem && pendingModalClosePulseRef.current) {
      pendingModalClosePulseRef.current = false;
      triggerCartPulse();
      triggerBagBounce();
    }
  }, [orderTargetItem]);

  const handlePublish = () => {
    publishChanges();
    if (publishedTimerRef.current) clearTimeout(publishedTimerRef.current);
    setPublishedToast(true);
    publishedTimerRef.current = setTimeout(() => {
      publishedTimerRef.current = undefined;
      setPublishedToast(false);
    }, 2500);
  };

  const customerDecor = activePortal === 'customer' ? resolvePageDecor(settings) : null;
  const decorActive = Boolean(customerDecor?.active);
  const hasHeaderBg = Boolean(customerDecor?.hasHeaderBg);
  const headerIsLight = Boolean(customerDecor?.headerIsLight);

  const bagEntries = useShoppingBag();
  const bagCount = getBagTotalCount(bagEntries);

  const activeCartCount = customerOrders.reduce((sum, o) => {
    if (!isOpenOrderStatus(o.status)) return sum;
    const items = Array.isArray(o.items) ? o.items : [];
    return sum + items.reduce((s, it) => (it.outOfStock ? s : s + Math.max(1, Number(it.quantity) || 1)), 0);
  }, 0);

  const headerBadgeCount = bagCount > 0 ? bagCount + activeCartCount : activeCartCount;
  const headerBagLabel =
    bagCount > 0 && activeCartCount > 0
      ? `Shopping Bag (${bagCount}) & Active Orders (${activeCartCount})`
      : bagCount > 0
      ? `Shopping Bag (${bagCount} ${bagCount === 1 ? 'item' : 'items'})`
      : 'View My Placed Orders';

  return (
    <header
      className={`sticky top-0 z-40 shrink-0 border-b np-header-glass-base ${
        isScrolled ? 'np-header-glass-elevated' : 'backdrop-blur shadow-2xs'
      } ${
        hasHeaderBg
          ? ''
          : isScrolled
          ? 'bg-white/82 dark:bg-[#0f172a]/82 border-slate-200/80 dark:border-slate-700/80'
          : 'bg-white/95 dark:bg-[#0f172a]/95 border-slate-200 dark:border-slate-800'
      }`}
      style={
        hasHeaderBg && customerDecor
          ? {
              background: customerDecor.theme.headerBg,
              borderColor: customerDecor.theme.headerBorder,
              color: customerDecor.theme.headerText,
            }
          : undefined
      }
    >
      {/* Moving festival / offer particles inside Customer Hub header */}
      {activePortal === 'customer' && customerDecor && (
        <HeaderFestiveParticles
          theme={customerDecor.theme}
          active={decorActive}
          isDiscountLive={customerDecor.isDiscountLive}
          effectLevel={customerDecor.effectLevel}
        />
      )}

      {/* Published Notice Banner for Owner */}
      {isOwnerLoggedIn && hasStagedChanges && activePortal === 'owner' && (
        <div className="relative z-10 bg-amber-500 text-slate-950 px-3 sm:px-4 py-1.5 text-xs font-semibold flex items-center justify-between gap-2">
          <span className="min-w-0 leading-tight">You have unpublished store changes.</span>
          <button
            onClick={handlePublish}
            className="shrink-0 px-3 min-h-8 bg-slate-900 text-white hover:bg-slate-800 rounded-lg font-semibold text-xs flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Send size={12} />
            Publish Now
          </button>
        </div>
      )}

      {publishedToast && (
        <div className="relative z-10 bg-emerald-600 text-white px-4 py-1.5 text-xs text-center font-medium flex items-center justify-center gap-1.5 animate-in slide-in-from-top">
          <CheckCircle size={14} /> Store changes published live.
        </div>
      )}

      {/* Main Header Bar */}
      {activePortal === 'customer' ? (
        <div className="relative z-10 max-w-7xl mx-auto px-2.5 sm:px-6 py-2">
          <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-1.5 sm:gap-x-2 gap-y-2 md:flex md:items-center md:justify-between md:gap-1.5 lg:gap-2.5">
            {/* Slot 1 (Left): Menu + Customer Message Box (Royal Blue) */}
            <div className="flex items-center gap-1 sm:gap-1.5 lg:gap-2 justify-self-start shrink-0 md:order-1">
              <button
                type="button"
                onClick={() => setIsSlideMenuOpen(true)}
                className={`relative w-8 h-8 sm:w-9 sm:h-9 before:content-[''] before:absolute before:-inset-1.5 rounded-lg border transition-colors flex items-center justify-center cursor-pointer active:scale-95 shrink-0 ${
                  hasHeaderBg
                    ? headerIsLight
                      ? 'bg-white/75 hover:bg-white/95 border-slate-900/15 text-slate-900 shadow-2xs'
                      : 'bg-black/25 hover:bg-white/20 border-white/25 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                }`}
                aria-label="Open Navigation Menu"
                title="Menu"
              >
                <Menu size={17} strokeWidth={2.2} />
              </button>

              {canCustomerDirectChat && (
                <button
                  type="button"
                  onClick={() => openCustomerChat()}
                  data-testid="cust-header-message-box-btn"
                  className="relative w-8 h-8 sm:w-9 sm:h-9 before:content-[''] before:absolute before:-inset-1.5 rounded-lg bg-[#1d6eed] hover:bg-blue-700 active:scale-95 text-white flex items-center justify-center transition-all cursor-pointer shadow-2xs shrink-0"
                  title="Message Owner or Manager"
                  aria-label="Message Owner or Manager"
                >
                  <MessageSquare size={15} strokeWidth={2.2} />
                  {chatUnreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 bg-rose-600 text-white text-[11px] leading-none font-mono font-bold rounded-full flex items-center justify-center ring-2 ring-white dark:ring-[#0f172a]">
                      {chatUnreadCount > 99 ? '99+' : chatUnreadCount}
                    </span>
                  )}
                </button>
              )}
            </div>

            {/* Slot 2 (Center): Animated Shop Name Board (fluidly adapts without crowding header icons) */}
            <div className="justify-self-center w-full min-w-0 max-w-[200px] sm:max-w-[240px] md:order-2 md:flex-1 md:min-w-[110px] md:max-w-[250px] lg:max-w-[300px] md:mx-auto">
              <div className="relative overflow-hidden rounded-xl bg-slate-900 dark:bg-slate-950 border px-2 sm:px-3 py-1 sm:py-1.5 w-full max-w-full shop-name-frame-glow">
                <span
                  aria-hidden="true"
                  className="shop-name-aura-pulse pointer-events-none absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(120deg, rgba(251,191,36,0.18), rgba(56,189,248,0.18), rgba(16,185,129,0.18), rgba(244,114,182,0.18))'
                  }}
                />
                <span aria-hidden="true" className="shop-name-board-blink pointer-events-none absolute inset-0" />
                <span
                  aria-hidden="true"
                  className="shop-name-shimmer pointer-events-none absolute inset-y-0 left-0 w-1/2"
                  style={{
                    background: 'linear-gradient(105deg, transparent 0%, rgba(255,255,255,0.24) 50%, transparent 100%)'
                  }}
                />
                <h1 className="relative z-10 m-0 leading-none">
                  <span className="shop-name-marquee-viewport">
                    <span className="shop-name-marquee-track">
                      <span className="shop-name-text-glow">
                        <ShopName name={settings.shopName} onDark sizeClass="text-xs sm:text-sm md:text-base whitespace-nowrap" />
                      </span>
                    </span>
                  </span>
                </h1>
              </div>
            </div>

            {/* Slot 3 (Right-End): Orders Bag + Customer Profile */}
            <div className="flex items-center gap-1 sm:gap-1.5 lg:gap-2 justify-self-end shrink-0 md:order-4">
              <button
                type="button"
                onClick={() => setIsCustomerOrdersOpen(true)}
                onAnimationEnd={(e) => {
                  if (e.target === e.currentTarget && e.animationName === 'npBagLandBounce') {
                    if (bounceTimerRef.current) { clearTimeout(bounceTimerRef.current); bounceTimerRef.current = undefined; }
                    setIsBagBouncing(false);
                  }
                }}
                data-testid="header-cart-button"
                className={`relative w-8 h-8 sm:w-9 sm:h-9 rounded-lg border flex items-center justify-center cursor-pointer shadow-2xs transition-all active:scale-95 shrink-0 ${
                  hasHeaderBg
                    ? headerIsLight
                      ? 'bg-white/75 hover:bg-white/95 border-slate-900/15 text-slate-900'
                      : 'bg-black/25 hover:bg-white/20 border-white/30 text-white'
                    : 'bg-white dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-slate-700 border-emerald-600/80 text-emerald-600 dark:text-emerald-400'
                } ${isBagBouncing ? 'np-bag-land-bounce' : ''}`}
                title={headerBagLabel}
                aria-label={headerBagLabel}
              >
                {isCartPulsing && (
                  <span
                    key={`ring-${cartAnimSeq}`}
                    aria-hidden="true"
                    onAnimationEnd={(e) => {
                      if (e.target === e.currentTarget && e.animationName === 'cartRingPulse') {
                        if (pulseTimerRef.current) { clearTimeout(pulseTimerRef.current); pulseTimerRef.current = undefined; }
                        setIsCartPulsing(false);
                      }
                    }}
                    className="cart-icon-pulse-ring pointer-events-none absolute -inset-0.5 rounded-lg"
                  />
                )}
                <span
                  key={`bag-${cartAnimSeq}-${bagLandSeq}`}
                  onAnimationEnd={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.animationName === 'cartIconPulse') setIsCartPulsing(false);
                    if (e.animationName === 'npBagIconSquish') {
                      if (bounceTimerRef.current) { clearTimeout(bounceTimerRef.current); bounceTimerRef.current = undefined; }
                      setIsBagBouncing(false);
                    }
                  }}
                  className={`inline-flex items-center justify-center ${
                    isBagBouncing ? 'np-bag-icon-squish' : isCartPulsing ? 'cart-icon-pulse' : ''
                  }`}
                >
                  <ShoppingBag size={15} strokeWidth={2.1} />
                </span>
                <span
                  key={`badge-${cartAnimSeq}-${bagLandSeq}`}
                  data-testid="header-cart-count"
                  onAnimationEnd={(e) => {
                    if (e.target === e.currentTarget && e.animationName === 'cartBadgePop') {
                      if (badgeTimerRef.current) { clearTimeout(badgeTimerRef.current); badgeTimerRef.current = undefined; }
                      setIsBadgePopping(false);
                    }
                  }}
                  className={`absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 text-white text-[11px] leading-none font-mono font-bold rounded-full flex items-center justify-center ring-2 shadow-2xs ${
                    decorActive ? 'ring-black/30' : 'ring-white dark:ring-[#0f172a]'
                  } ${
                    isBadgePopping ? 'cart-badge-pop' : ''
                  } ${
                    bagCount > 0 ? 'bg-[#1d6eed]' : activeCartCount > 0 ? 'bg-emerald-600' : 'bg-slate-500'
                  }`}
                >
                  <RollingNumber value={headerBadgeCount} />
                </span>
              </button>

              <button
                type="button"
                onClick={() => setIsEditProfileOpen(true)}
                className={`relative w-8 h-8 sm:w-9 sm:h-9 before:content-[''] before:absolute before:-inset-1.5 rounded-lg flex items-center justify-center shadow-2xs transition-all active:scale-95 cursor-pointer shrink-0 ${
                  hasHeaderBg
                    ? headerIsLight
                      ? 'bg-slate-900/90 hover:bg-slate-900 border border-black/15 text-white'
                      : 'bg-black/25 hover:bg-white/20 border border-white/30 text-white'
                    : 'bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white'
                }`}
                title={currentCustomer ? `Profile: ${currentCustomer.customerNumber}` : 'Customer Profile & Sign In'}
                aria-label="Customer Profile"
              >
                <User size={15} strokeWidth={2.2} />
              </button>
            </div>

            {/* Slot 4 (Mobile Utility Sub-row / Desktop Inline): Location + Inbox + 1-4 Grid Selector */}
            <div
              className={`col-span-3 pt-1.5 border-t flex items-center justify-between gap-1.5 sm:gap-2 md:col-span-1 md:pt-0 md:border-t-0 md:order-3 md:justify-end md:gap-1 lg:gap-1.5 shrink-0 ${
                hasHeaderBg
                  ? headerIsLight
                    ? 'border-black/10'
                    : 'border-white/15'
                  : 'border-slate-100 dark:border-slate-800/80'
              }`}
            >
              <div className="flex items-center gap-1 sm:gap-1.5 md:order-2 shrink-0">
                <LocationToggle />
                <InboxBell />
              </div>

              <div
                role="group"
                aria-label="Choose product grid columns"
                data-testid="cust-zoom-controls"
                className={`flex items-center gap-0.5 p-0.5 border rounded-lg select-none md:order-1 shrink-0 ${
                  hasHeaderBg
                    ? headerIsLight
                      ? 'bg-white/80 border-slate-900/15 shadow-2xs'
                      : 'bg-black/30 border-white/20'
                    : 'bg-slate-100 dark:bg-slate-800/90 border-slate-200 dark:border-slate-700'
                }`}
              >
                {[1, 2, 3, 4].map((n) => {
                  const active = productGridColumns === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={(ev) => {
                        if (isWorldBlastRunningFast()) return;
                        const sameSlot = productGridColumns === n;
                        const popupOpen =
                          activePortal === 'customer' &&
                          Boolean(currentCustomer) &&
                          !(currentCustomer?.preferences?.closeGridPopup ?? true);
                        const animsOn = popupOpen && Boolean(currentCustomer?.preferences?.gridAnimations);
                        const musicOn = popupOpen && Boolean(currentCustomer?.preferences?.gridMusic);
                        const transitionsRemoved = isAnimationRemoved(settings, 'pageTransitions');

                        if (musicOn) {
                          gridAudioModRef.current?.unlockGridAudio();
                        }

                        if (n !== 4) {
                          cancelWorldBlastIfLoaded();
                          stopGridAudioIfLoaded();
                          setProductGridColumns(n);
                          try {
                            window.dispatchEvent(
                              new CustomEvent('np-grid-slot-tap', {
                                detail: { slot: n, sameSlot }
                              })
                            );
                          } catch {
                            /* ignore */
                          }
                          return;
                        }

                        const activePack = getCustomGridPackById(settings?.customGridPackId);
                        const worldStyle = getWorldStyleFromPack(activePack);
                        const useAtomicWebGLBlast = Boolean(
                          animsOn &&
                          !transitionsRemoved &&
                          activePack &&
                          worldStyle &&
                          activePack.worldAnimation?.triggerSlot === 4
                        );

                        if (useAtomicWebGLBlast && activePack && worldStyle) {
                          const rect = ev.currentTarget.getBoundingClientRect();
                          const originX = rect.width > 0
                            ? Math.round(rect.left + rect.width / 2)
                            : Math.round((window.innerWidth || 390) * 0.5);
                          const originY = rect.height > 0
                            ? Math.round(rect.top + rect.height / 2)
                            : 88;

                          const fireBlastWithModules = (
                            blastMod: typeof import('../utils/worldBlastOrchestrator'),
                            audioMod: typeof import('../utils/customGridAudio') | null
                          ) => {
                            // Start Slot 4 climax audio SYNCHRONOUSLY inside user gesture when preloaded (0ms React effect delay!)
                            const audioToken =
                              musicOn && audioMod
                                ? audioMod.playGridStageAudio(activePack, 4, { enabled: true })
                                : 0;

                            // Fire HUD pop-up & Hinata split-approach immediately while holding 4-col catalog reflow until opaque peak
                            try {
                              window.dispatchEvent(
                                new CustomEvent('np-grid-slot-tap', {
                                  detail: {
                                    slot: 4,
                                    sameSlot,
                                    deferredCommit: !sameSlot,
                                    atomicBlastTriggered: true,
                                    originX,
                                    originY,
                                  }
                                })
                              );
                            } catch {
                              /* ignore */
                            }

                            blastMod.triggerWorldBlast({
                              world: worldStyle,
                              pack: activePack,
                              originX,
                              originY,
                              musicEnabled: musicOn,
                              audioToken,
                              isReplay: sameSlot,
                              onAtomicSwap: () => {
                                if (!sameSlot) {
                                  setProductGridColumns(4);
                                }
                              },
                            });
                          };

                          if (worldBlastModRef.current && (!musicOn || gridAudioModRef.current)) {
                            fireBlastWithModules(worldBlastModRef.current, gridAudioModRef.current);
                            return;
                          }

                          // Edge fallback if user tapped Grid 4 in the first few ms before preload resolved
                          void Promise.all([
                            worldBlastModRef.current
                              ? Promise.resolve(worldBlastModRef.current)
                              : import('../utils/worldBlastOrchestrator'),
                            musicOn
                              ? gridAudioModRef.current
                                ? Promise.resolve(gridAudioModRef.current)
                                : import('../utils/customGridAudio')
                              : Promise.resolve(null),
                          ])
                            .then(([blastMod, audioMod]) => {
                              worldBlastModRef.current = blastMod;
                              if (audioMod) gridAudioModRef.current = audioMod;
                              fireBlastWithModules(blastMod, audioMod);
                            })
                            .catch(() => {
                              if (!sameSlot) setProductGridColumns(4);
                            });
                          return;
                        }

                        setProductGridColumns(n);
                        try {
                          window.dispatchEvent(
                            new CustomEvent('np-grid-slot-tap', {
                              detail: { slot: n, sameSlot }
                            })
                          );
                        } catch {
                          /* ignore */
                        }
                      }}
                      aria-pressed={active}
                      data-testid={`cust-cols-btn-${n}`}
                      data-grid-col-btn={n}
                      title={n === 1 ? '1 column (Full width)' : `${n} columns`}
                      className={`min-w-[26px] sm:min-w-[28px] h-7 px-2 rounded-md flex items-center justify-center transition-all cursor-pointer select-none ${
                        active
                          ? hasHeaderBg
                            ? 'shadow-2xs'
                            : 'bg-emerald-600 text-white shadow-2xs'
                          : hasHeaderBg
                          ? headerIsLight
                            ? 'text-slate-700 hover:text-slate-950'
                            : 'text-white/85 hover:text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                      style={
                        active && hasHeaderBg && customerDecor
                          ? {
                              backgroundColor: customerDecor.theme.accentBg,
                              color: customerDecor.theme.accentText,
                            }
                          : undefined
                      }
                    >
                      <span className="text-xs font-bold leading-none tabular-nums">{n}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : activePortal === 'service' ? (
        <div className="max-w-7xl mx-auto px-2.5 sm:px-6 py-2">
          <div className="flex flex-wrap md:flex-nowrap items-center justify-between gap-x-2 gap-y-1.5">
            {/* Left Zone: Drawer Button + Message Box + Orders Hub Title */}
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setIsSlideMenuOpen(true)}
                className="relative w-8 h-8 sm:w-9 sm:h-9 before:content-[''] before:absolute before:-inset-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 transition-colors flex items-center justify-center cursor-pointer active:scale-95 shrink-0"
                aria-label="Open Navigation Menu"
                title="Menu"
              >
                <Menu size={17} strokeWidth={2.2} />
              </button>

              <button
                type="button"
                onClick={() => setIsManagerChatOpen(true)}
                data-testid="mgr-header-message-box-btn"
                aria-label="Open Customer Message Box"
                title="Customer Message Box"
                className="relative h-8 sm:h-9 px-2.5 sm:px-3 rounded-lg bg-[#1d6eed] hover:bg-blue-700 active:scale-95 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-2xs shrink-0 transition-all whitespace-nowrap"
              >
                <MessageSquare size={15} strokeWidth={2.2} />
                <span className="hidden sm:inline">Message Box</span>
                {chatUnreadCount > 0 && (
                  <span
                    data-testid="mgr-header-unread-badge"
                    className="min-w-[17px] h-[17px] px-1 rounded-full bg-rose-600 text-white text-[11px] leading-none font-mono font-bold flex items-center justify-center ring-2 ring-white dark:ring-[#0f172a]"
                  >
                    {chatUnreadCount > 99 ? '99+' : chatUnreadCount}
                  </span>
                )}
              </button>

              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white tracking-tight truncate pl-0.5">
                Orders Hub
              </h2>
            </div>

            {/* Right on Desktop / Top-right on Mobile: Search product */}
            <div className="flex items-center gap-1.5 shrink-0 md:order-3">
              <ManagerProductLookup />
            </div>

            {/* Mobile Utility Sub-row / Desktop Inline before Search: 1-4 Grid Selector */}
            <div className="w-full pt-1.5 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2 md:w-auto md:pt-0 md:border-t-0 md:order-2 md:ml-auto md:justify-end shrink-0">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 md:hidden">
                Columns
              </span>
              <div
                role="group"
                aria-label="Choose order grid columns"
                data-testid="mgr-zoom-controls"
                className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 rounded-lg select-none shrink-0"
              >
                {([1, 2, 3, 4] as const).map((n) => {
                  const active = managerGridColumns === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => {
                        if (managerGridColumns === n) return;
                        window.dispatchEvent(new CustomEvent('np:mgr-cols-before', { detail: n }));
                        setManagerGridColumns(n);
                      }}
                      aria-pressed={active}
                      data-testid={`mgr-cols-btn-${n}`}
                      title={n === 1 ? '1 column (Full width)' : `${n} columns`}
                      className={`min-w-[26px] sm:min-w-[28px] h-7 px-2 rounded-md flex items-center justify-center transition-all cursor-pointer select-none ${
                        active
                          ? 'bg-sky-600 text-white shadow-2xs'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <span className="text-xs font-bold leading-none tabular-nums">{n}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="max-w-[1500px] mx-auto px-3 sm:px-6 py-2 flex items-center justify-between gap-2 sm:gap-3">
          {/* Left Zone: Drawer Button + Message Box */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsSlideMenuOpen(true)}
              className="relative w-8 h-8 sm:w-9 sm:h-9 before:content-[''] before:absolute before:-inset-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 transition-colors flex items-center justify-center cursor-pointer active:scale-95 shrink-0"
              aria-label="Open Navigation Menu"
              title="Menu"
            >
              <Menu size={17} strokeWidth={2.2} />
            </button>

            {activePortal === 'owner' && (
              <button
                type="button"
                onClick={() => setIsManagerChatOpen(true)}
                data-testid="owner-header-message-box-btn"
                className="relative w-8 h-8 sm:w-9 sm:h-9 before:content-[''] before:absolute before:-inset-1.5 rounded-lg bg-[#1d6eed] hover:bg-blue-700 active:scale-95 text-white flex items-center justify-center transition-all cursor-pointer shadow-2xs shrink-0"
                title="Owner Message Box"
                aria-label="Owner Message Box"
              >
                <MessageSquare size={16} strokeWidth={2.2} />
                {chatUnreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 bg-rose-600 text-white text-[11px] leading-none font-mono font-bold rounded-full flex items-center justify-center ring-2 ring-white dark:ring-[#0f172a]">
                    {chatUnreadCount > 99 ? '99+' : chatUnreadCount}
                  </span>
                )}
              </button>
            )}
          </div>

          {/* ================= OWNER HUB HEADER ================= */}
          {activePortal === 'owner' && (
            <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-white truncate">
                <span className="sm:hidden">Owner Hub</span>
                <span className="hidden sm:inline">Management Hub</span>
              </h2>

              {/* Owner Header Action Icons: Reports, Reviews & Profile (Orders lives in the Bottom Dock with live badge) */}
              <div className="flex items-center gap-1.5 shrink-0">
                <OwnerReportsButton />
                <OwnerReviewsButton />
                <button
                  type="button"
                  onClick={() => setIsOwnerProfileOpen(true)}
                  className="relative w-8 h-8 sm:w-9 sm:h-9 before:content-[''] before:absolute before:-inset-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 active:scale-95 text-white flex items-center justify-center transition-all cursor-pointer shadow-2xs shrink-0"
                  title="Owner Profile & Account Settings"
                  aria-label="Owner Profile"
                >
                  <User size={16} strokeWidth={2.2} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {decorActive && customerDecor && (
        <HeaderDecorTrim theme={customerDecor.theme} active={true} className="relative z-10" />
      )}
    </header>
  );
};
