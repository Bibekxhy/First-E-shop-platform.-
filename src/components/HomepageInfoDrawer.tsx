import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SHOP } from '../shopConfig';
import { useStore } from '../context/StoreContext';
import { cleanEmail } from '../utils/email';
import { shopWhatsAppChatLink } from '../utils/whatsapp';
import { cleanSocial } from '../utils/social';
import { resolvePageDecor } from '../data/pageDecorThemes';
import {
  HeaderDecorTrim,
  HeaderFestiveParticles,
  PageDecorAtmosphere,
} from './PageDecorAtmosphere';
import { CUSTOMER_GUIDE_VIDEO } from '../data/guideVideo';
import { X, MapPin, Phone, MessageCircle, Mail, Truck, ShieldCheck, LogIn, ExternalLink, Sparkles, Play, PlayCircle, ChevronRight } from 'lucide-react';

const SocialBrandIcon: React.FC<{ icon: 'facebook' | 'instagram' | 'tiktok' }> = ({ icon }) => {
  if (icon === 'facebook') {
    return (
      <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current shrink-0" aria-hidden="true">
        <path d="M13.5 21v-7.5h2.5l.4-3h-2.9V8.6c0-.9.3-1.5 1.5-1.5h1.6V4.4c-.3 0-1.3-.1-2.4-.1-2.4 0-4 1.4-4 4.1v2.1H7.7v3h2.5V21h3.3z" />
      </svg>
    );
  }
  if (icon === 'instagram') {
    return (
      <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current shrink-0" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.5" cy="6.5" r="1" className="fill-current stroke-none" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current shrink-0" aria-hidden="true">
      <path d="M16.7 5.2a4.4 4.4 0 0 1-1.3-2.9h-2.7v12.1a2.4 2.4 0 1 1-1.7-2.3V9.3a5.1 5.1 0 1 0 4.4 5V9.1a6.9 6.9 0 0 0 4.1 1.3V7.7a4.3 4.3 0 0 1-2.8-2.5z" />
    </svg>
  );
};

const LEFT_EDGE_SWIPE_ZONE_PX = 30;

const isMobileSwipeDevice = (pointerType: string): boolean => {
  if (pointerType === 'touch') return true;
  if (typeof window !== 'undefined') {
    if (window.innerWidth <= 1024) return true;
    if (window.matchMedia?.('(max-width: 1024px), (pointer: coarse)').matches) return true;
  }
  return false;
};

const hasScrolledHorizontalAncestor = (el: HTMLElement | null): boolean => {
  let cur: HTMLElement | null = el;
  while (cur && cur !== document.body) {
    if (cur.scrollWidth > cur.clientWidth + 4 && cur.scrollLeft > 2) {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
};

interface HomepageInfoDrawerProps {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onSignIn: () => void;
}

export const HomepageInfoDrawer: React.FC<HomepageInfoDrawerProps> = ({ open, onOpen, onClose, onSignIn }) => {
  const { settings } = useStore();
  const decor = useMemo(() => resolvePageDecor(settings), [settings]);
  const effectiveDark = decor.forceDark || settings.theme === 'dark';

  const drawerRef = useRef<HTMLElement | null>(null);
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [isDraggingX, setIsDraggingX] = useState(false);
  const [isOpeningFromEdge, setIsOpeningFromEdge] = useState(false);
  const skipEnterAnimRef = useRef(false);

  const liveGestureRef = useRef({ open, onOpen, onClose });
  liveGestureRef.current = { open, onOpen, onClose };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) {
      skipEnterAnimRef.current = false;
    }
  }, [open]);

  // Mobile horizontal swipe gesture (matches Customer & Owner Hub SlideMenuDrawer):
  // - Swiping RIGHT from the left edge of the screen (<= 30px) opens the homepage slider.
  // - Swiping LEFT when the slider is open closes it.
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
      Math.min(320, Math.round((typeof window !== 'undefined' ? window.innerWidth : 360) * 0.84));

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

    const beginGesture = (
      clientX: number,
      clientY: number,
      target: EventTarget | null,
      pointerType: string
    ): boolean => {
      if (!isMobileSwipeDevice(pointerType)) return false;
      const { open: drawerOpen } = liveGestureRef.current;

      const elTarget = target instanceof HTMLElement ? target : null;
      if (elTarget?.closest('input, select, textarea, option, [contenteditable="true"]')) {
        return false;
      }

      if (!drawerOpen) {
        if (clientX > LEFT_EDGE_SWIPE_ZONE_PX) return false;
        // Do not open the slider over an already-open modal/dialog/sheet or scrolled horizontal carousel
        if (document.querySelector('[role="dialog"], [data-sheet-drag-zone="true"]')) {
          return false;
        }
        if (hasScrolledHorizontalAncestor(elTarget)) {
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
          skipEnterAnimRef.current = true;
          try { navigator.vibrate?.(8); } catch { /* ignore */ }
          liveGestureRef.current.onOpen();
        }
      } else {
        const commitClose = !cancelled && (dx <= -42 || (velocityX <= -0.3 && dx <= -18));
        if (commitClose) {
          try { navigator.vibrate?.(8); } catch { /* ignore */ }
          liveGestureRef.current.onClose();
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

  useEffect(() => {
    const active = open || isOpeningFromEdge;
    if (!active) return;
    document.body.dataset.npDrawerOpen = 'true';
    document.body.classList.add('overflow-hidden');
    return () => {
      delete document.body.dataset.npDrawerOpen;
      if (
        document.body.dataset.npAppModalOpen !== 'true' &&
        document.body.dataset.npOwnerToolOpen !== 'true' &&
        document.body.dataset.npFullViewOpen !== 'true' &&
        document.body.dataset.npFilterOpen !== 'true'
      ) {
        document.body.classList.remove('overflow-hidden');
      }
    };
  }, [open, isOpeningFromEdge]);

  if (!open && !isOpeningFromEdge) return null;

  const shopName = (settings.shopName || SHOP.fallbackShopName).trim();
  const phone = (settings.phone || '').trim();
  const whatsapp = (settings.whatsapp || '').trim();
  const email = cleanEmail(settings.email);
  const location = (settings.location || '').trim();

  const socials = ([
    ['Facebook', 'facebook', settings.facebookUrl],
    ['Instagram', 'instagram', settings.instagramUrl],
    ['TikTok', 'tiktok', settings.tiktokUrl]
  ] as const)
    .map(([name, icon, url]) => ({ name, icon, href: cleanSocial(url) }))
    .filter((item) => Boolean(item.href));

  const hasContacts = Boolean(location || phone || whatsapp || email);

  const estimatedWidth = drawerRef.current?.offsetWidth || 300;
  const dragProgress = isDraggingX
    ? Math.max(0, Math.min(1, 1 + dragOffsetX / Math.max(1, estimatedWidth)))
    : 1;

  const drawerStyle: React.CSSProperties = {
    transform: dragOffsetX !== 0 ? `translate3d(${dragOffsetX}px, 0, 0)` : undefined,
    transition: isDraggingX ? 'none' : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
    ...(decor.active
      ? {
          backgroundImage: effectiveDark ? decor.theme.pageBgDark : decor.theme.pageBgLight,
          borderColor: effectiveDark ? decor.theme.surfaceBorderDark : decor.theme.surfaceBorderLight,
        }
      : {}),
  };

  return (
    <div
      className="fixed inset-0 z-50 flex"
      role="dialog"
      aria-modal="true"
      aria-label="Store information"
    >
      {/* Backdrop */}
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/50 backdrop-blur-xs transition-opacity cursor-pointer"
        style={isDraggingX ? { opacity: dragProgress, transition: 'none' } : undefined}
        aria-hidden="true"
      />

      {/* Left-Side Info Slider */}
      <aside
        ref={drawerRef}
        style={drawerStyle}
        className={`relative z-10 w-[84vw] max-w-xs h-full border-r shadow-2xl flex flex-col overflow-hidden touch-pan-y ${
          isDraggingX || isOpeningFromEdge || skipEnterAnimRef.current
            ? ''
            : 'animate-in slide-in-from-left duration-200'
        } ${
          decor.forceDark
            ? 'dark bg-[#0b0e18] text-slate-100 border-white/10'
            : 'bg-white dark:bg-[#14171f] text-slate-900 dark:text-slate-100 border-slate-200 dark:border-slate-800'
        }`}
      >
        <PageDecorAtmosphere
          theme={decor.theme}
          active={decor.active}
          effectLevel={decor.effectLevel}
          variant="contained"
        />

        {/* Drawer Header */}
        <div
          className={`relative z-10 shrink-0 overflow-hidden border-b ${
            decor.hasHeaderBg ? '' : 'border-slate-200/80 dark:border-slate-800'
          }`}
          style={
            decor.hasHeaderBg
              ? {
                  background: decor.theme.headerBg,
                  color: decor.theme.headerText,
                  borderColor: decor.theme.headerBorder,
                }
              : undefined
          }
        >
          <HeaderFestiveParticles
            theme={decor.theme}
            active={decor.active}
            isDiscountLive={decor.isDiscountLive}
            effectLevel={decor.effectLevel}
            compact
          />
          <div className="relative z-10 flex items-center justify-between gap-3 px-5 h-14 sm:h-16">
            <div className="min-w-0">
              <span
                className={`font-luxury font-extrabold text-sm sm:text-base tracking-[0.06em] uppercase truncate block ${
                  decor.hasHeaderBg ? '' : 'text-slate-900 dark:text-white'
                }`}
                style={
                  decor.hasHeaderBg
                    ? {
                        color: decor.theme.headerText,
                        textShadow: decor.headerIsLight
                          ? '0 1px 8px rgba(255,255,255,0.85)'
                          : '0 1px 6px rgba(0,0,0,0.45)',
                      }
                    : undefined
                }
              >
                {shopName}
              </span>
              {decor.hasHeaderBg && decor.barTitle && (
                <span
                  className="text-[10px] font-bold tracking-wider uppercase inline-flex items-center gap-1 mt-0.5 truncate"
                  style={{ color: decor.theme.headerMuted }}
                >
                  <Sparkles size={10} className="shrink-0" aria-hidden="true" />
                  <span>{decor.barTitle}</span>
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close store information"
              className={`min-w-10 min-h-10 -mr-1.5 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                decor.hasHeaderBg
                  ? decor.headerIsLight
                    ? 'bg-white/60 hover:bg-white/85 border border-black/10'
                    : 'bg-black/20 hover:bg-white/15 border border-white/15'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              style={decor.hasHeaderBg ? { color: decor.theme.headerText } : undefined}
            >
              <X size={20} />
            </button>
          </div>
          <HeaderDecorTrim theme={decor.theme} active={decor.hasHeaderBg} className="relative z-10" />
        </div>

        {/* Scrollable Content */}
        <div className="relative z-10 flex-1 overflow-y-auto overscroll-contain px-5 py-5 space-y-6">
          {/* Guide Video */}
          <section className="space-y-2.5">
            <h2 className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
              Guide Video
            </h2>
            <button
              type="button"
              onClick={() => {
                onClose();
                window.dispatchEvent(new CustomEvent('np-open-guide-video'));
              }}
              data-testid="homepage-slider-guide-video-btn"
              className="w-full rounded-xl overflow-hidden bg-slate-50/90 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-800 hover:border-teal-400/80 dark:hover:border-teal-500/50 transition-all text-left cursor-pointer group shadow-2xs"
            >
              <div className="relative aspect-video w-full bg-slate-900 overflow-hidden">
                <img
                  src={CUSTOMER_GUIDE_VIDEO.posterUrl}
                  alt={CUSTOMER_GUIDE_VIDEO.title}
                  loading="lazy"
                  className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/20 to-transparent" />
                <span className="absolute inset-0 flex items-center justify-center">
                  <span className="w-11 h-11 rounded-full bg-teal-500/95 group-hover:bg-teal-400 text-white shadow-lg ring-4 ring-white/25 flex items-center justify-center transition-transform duration-200 group-hover:scale-105">
                    <Play size={18} className="fill-current ml-0.5" aria-hidden="true" />
                  </span>
                </span>
                <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded-md bg-black/75 text-white font-mono text-[10px] font-semibold tabular-nums backdrop-blur-xs">
                  {`${Math.floor(CUSTOMER_GUIDE_VIDEO.durationSeconds / 60)}:${String(CUSTOMER_GUIDE_VIDEO.durationSeconds % 60).padStart(2, '0')}`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2.5 px-3 py-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-7 h-7 rounded-lg bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
                    <PlayCircle size={15} strokeWidth={2} aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      How to Shop · Guide Video
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {CUSTOMER_GUIDE_VIDEO.narrationLanguage} · {CUSTOMER_GUIDE_VIDEO.updatedLabel}
                    </p>
                  </div>
                </div>
                <ChevronRight size={15} className="text-slate-400 group-hover:text-teal-600 dark:group-hover:text-teal-400 shrink-0 transition-colors" aria-hidden="true" />
              </div>
            </button>
          </section>

          {/* Contact Details */}
          <section className="space-y-3 pt-1 border-t border-slate-200/70 dark:border-slate-800/80">
            <h2 className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400 pt-3">
              Contact Details
            </h2>

            {hasContacts ? (
              <div className="space-y-2.5">
                {location && (
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${location}, Nepal`)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-start gap-3 p-3 rounded-xl bg-slate-50/90 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-colors group"
                  >
                    <MapPin size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Location</p>
                      <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white break-words group-hover:underline">
                        {location}
                      </p>
                    </div>
                    <ExternalLink size={13} className="text-slate-400 shrink-0 mt-1" aria-hidden="true" />
                  </a>
                )}

                {phone && (
                  <a
                    href={`tel:${phone.replace(/[^0-9+]/g, '')}`}
                    className="flex items-center gap-3 p-3 rounded-xl bg-slate-50/90 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-colors group"
                  >
                    <Phone size={16} className="text-slate-600 dark:text-slate-300 shrink-0" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Phone</p>
                      <p className="text-xs sm:text-sm font-mono font-bold text-slate-900 dark:text-white group-hover:underline">
                        {phone}
                      </p>
                    </div>
                  </a>
                )}

                {whatsapp && (
                  <a
                    href={shopWhatsAppChatLink(settings)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-3 p-3 rounded-xl bg-slate-50/90 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-800 transition-colors group"
                  >
                    <MessageCircle size={16} className="text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">WhatsApp</p>
                      <p className="text-xs sm:text-sm font-mono font-bold text-slate-900 dark:text-white group-hover:underline">
                        {whatsapp}
                      </p>
                    </div>
                    <ExternalLink size={13} className="text-slate-400 shrink-0" aria-hidden="true" />
                  </a>
                )}

                {email && (
                  <a
                    href={`mailto:${email}`}
                    className="flex items-center gap-3 p-3 rounded-xl bg-slate-50/90 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-colors group"
                  >
                    <Mail size={16} className="text-slate-600 dark:text-slate-300 shrink-0" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Email</p>
                      <p className="text-xs font-mono font-semibold text-slate-900 dark:text-white break-all group-hover:underline">
                        {email}
                      </p>
                    </div>
                  </a>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Contact details will appear here once updated.
              </p>
            )}
          </section>

          {/* Social Media Accounts */}
          {socials.length > 0 && (
            <section className="space-y-3 pt-1 border-t border-slate-200/70 dark:border-slate-800/80">
              <h2 className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400 pt-3">
                Social Media
              </h2>
              <div className="space-y-2">
                {socials.map((item) => (
                  <a
                    key={item.name}
                    href={item.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-slate-50/90 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 text-slate-800 dark:text-slate-100 transition-colors"
                  >
                    <span className="flex items-center gap-2.5 text-xs sm:text-sm font-semibold">
                      <SocialBrandIcon icon={item.icon} />
                      <span>{item.name}</span>
                    </span>
                    <ExternalLink size={13} className="text-slate-400 shrink-0" aria-hidden="true" />
                  </a>
                ))}
              </div>
            </section>
          )}

          {/* Store Service Highlights */}
          <section className="space-y-2.5 pt-1 border-t border-slate-200/70 dark:border-slate-800/80">
            <h2 className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400 pt-3">
              Delivery &amp; Support
            </h2>
            <div className="p-3 rounded-xl bg-slate-50/90 dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-800 space-y-2 text-xs text-slate-600 dark:text-slate-300">
              <div className="flex items-start gap-2.5">
                <Truck size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>Nationwide delivery across Nepal with Cash on Delivery available.</span>
              </div>
              <div className="flex items-start gap-2.5">
                <ShieldCheck size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>Sign in to place orders, track deliveries, and save your favourite items.</span>
              </div>
            </div>
          </section>
        </div>

        {/* Footer Action */}
        <div
          className="relative z-10 p-4 border-t border-slate-200/80 dark:border-slate-800 shrink-0"
          style={
            decor.active
              ? { borderColor: effectiveDark ? decor.theme.surfaceBorderDark : decor.theme.surfaceBorderLight }
              : undefined
          }
        >
          <button
            type="button"
            onClick={() => {
              onClose();
              onSignIn();
            }}
            className={`w-full py-2.5 px-4 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer ${
              decor.active
                ? 'hover:brightness-110 shadow-sm'
                : 'bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900'
            }`}
            style={
              decor.active
                ? {
                    backgroundColor: decor.theme.accentBg,
                    color: decor.theme.accentText,
                  }
                : undefined
            }
          >
            <LogIn size={16} aria-hidden="true" />
            <span>Sign In</span>
          </button>
        </div>
      </aside>
    </div>
  );
};
