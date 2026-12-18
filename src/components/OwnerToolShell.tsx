import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Tag,
  Layers,
  Palette,
  TicketPercent,
  UserX,
  BarChart3,
  Smartphone,
  Globe,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useSheetSwipeGesture } from '../hooks/useSheetSwipeGesture';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { SheetGrabHandle, SheetFullScreenButton } from './SheetGrabHandle';
import { acquireSheetDepth, consumeModalOriginStyle } from '../utils/craftMotion';

export type OwnerToolId =
  | 'category_sale'
  | 'categories'
  | 'colour_backup'
  | 'promo_codes'
  | 'blacklist'
  | 'sales_insights'
  | 'android_sync'
  | 'google_seo';

export const OPEN_SALES_INSIGHTS_EVENT = 'np-open-sales-insights';
export const CLOSE_ALL_OWNER_TOOLS_EVENT = 'np-close-owner-tools';

let activeOwnerToolLocks = 0;
let switchBridgeTimer: number | null = null;

const syncBodyOwnerToolLock = () => {
  if (typeof document === 'undefined') return;
  if (activeOwnerToolLocks > 0 || switchBridgeTimer !== null) {
    document.body.dataset.npOwnerToolOpen = 'true';
    document.body.classList.add('overflow-hidden');
  } else {
    delete document.body.dataset.npOwnerToolOpen;
    if (document.body.dataset.npAppModalOpen !== 'true' && document.body.dataset.npFullViewOpen !== 'true') {
      document.body.classList.remove('overflow-hidden');
    }
  }
};

const holdOwnerToolScrollLockBridge = (ms = 120) => {
  if (typeof window === 'undefined') return;
  if (switchBridgeTimer !== null) {
    window.clearTimeout(switchBridgeTimer);
  }
  switchBridgeTimer = window.setTimeout(() => {
    switchBridgeTimer = null;
    syncBodyOwnerToolLock();
  }, ms);
  syncBodyOwnerToolLock();
};

const OWNER_TOOLS: Array<{
  id: OwnerToolId;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}> = [
  { id: 'category_sale', label: 'Category Sale', icon: Tag },
  { id: 'categories', label: 'Categories', icon: Layers },
  { id: 'colour_backup', label: 'Colour & Backup', icon: Palette },
  { id: 'promo_codes', label: 'Promo Codes', icon: TicketPercent },
  { id: 'blacklist', label: 'Blacklist', icon: UserX },
  { id: 'sales_insights', label: 'Sales Insights', icon: BarChart3 },
  { id: 'android_sync', label: 'Android Sync', icon: Smartphone },
  { id: 'google_seo', label: 'Google SEO', icon: Globe }
];

const SWIPE_IGNORE_SELECTOR =
  'input, select, textarea, option, pre, code, [contenteditable="true"], [data-prevent-tool-swipe="true"], [data-prevent-subcat-swipe="true"]';

const hasHorizontalScrollRoom = (startEl: HTMLElement | null, boundaryEl: HTMLElement, dx: number): boolean => {
  let node: HTMLElement | null = startEl;
  while (node && node !== boundaryEl) {
    const maxScroll = node.scrollWidth - node.clientWidth;
    if (maxScroll > 4) {
      const style = window.getComputedStyle(node);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') {
        if (dx < 0 && node.scrollLeft < maxScroll - 2) return true;
        if (dx > 0 && node.scrollLeft > 2) return true;
      }
    }
    node = node.parentElement;
  }
  return false;
};

export interface OwnerToolShellProps {
  toolId: OwnerToolId;
  title: string;
  subtitle?: React.ReactNode;
  icon: React.ReactNode;
  iconTone?: 'emerald' | 'neutral' | 'rose';
  maxWidthClass?: string;
  heightClass?: string;
  ariaLabel: string;
  backdropTestId?: string;
  dialogTestId?: string;
  headerActions?: React.ReactNode;
  footer?: React.ReactNode;
  overlay?: React.ReactNode;
  portalOverlay?: React.ReactNode;
  hiddenContent?: boolean;
  disableClose?: boolean;
  bodyClassName?: string;
  onClose: () => void;
  children: React.ReactNode;
}

export const OwnerToolShell: React.FC<OwnerToolShellProps> = ({
  toolId,
  title,
  subtitle,
  icon,
  iconTone = 'emerald',
  maxWidthClass = 'max-w-3xl',
  heightClass = 'h-[92dvh] sm:h-[88vh] max-h-[92dvh] sm:max-h-[88vh]',
  ariaLabel,
  backdropTestId,
  dialogTestId,
  headerActions,
  footer,
  overlay,
  portalOverlay,
  hiddenContent = false,
  disableClose = false,
  bodyClassName = 'flex-1 min-h-0 overflow-y-auto',
  onClose,
  children
}) => {
  const {
    isOwnerLoggedIn,
    activePortal,
    setActivePortal,
    setIsCategorySaleOpen,
    setIsManageTitlesOpen,
    setIsStoreCustomizerOpen,
    setIsPromoCodesOpen
  } = useStore();

  const switcherRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [swipeHint, setSwipeHint] = useState<{ dir: 'prev' | 'next'; label: string } | null>(null);
  const [originStyle] = useState<React.CSSProperties | undefined>(() => consumeModalOriginStyle());

  useEffect(() => {
    return acquireSheetDepth();
  }, []);

  const sheetSwipe = useSheetSwipeGesture({
    onClose,
    disabled: disableClose,
    sheetRef: dialogRef
  });

  useDialogA11y({
    isOpen: true,
    containerRef: dialogRef,
    disabled: disableClose
  });

  const currentIdx = Math.max(0, OWNER_TOOLS.findIndex((t) => t.id === toolId));
  const prevTool = OWNER_TOOLS[(currentIdx - 1 + OWNER_TOOLS.length) % OWNER_TOOLS.length];
  const nextTool = OWNER_TOOLS[(currentIdx + 1) % OWNER_TOOLS.length];

  const handleSwitchTool = (nextId: OwnerToolId) => {
    if (disableClose || nextId === toolId || !isOwnerLoggedIn) return;

    // Hold scroll lock seamlessly across the switch so body overflow never toggles
    holdOwnerToolScrollLockBridge(140);

    // Close existing tools and open target tool synchronously in the same React render batch
    window.dispatchEvent(new CustomEvent(CLOSE_ALL_OWNER_TOOLS_EVENT));
    onClose();

    setIsCategorySaleOpen(nextId === 'category_sale');
    setIsManageTitlesOpen(nextId === 'categories');
    setIsStoreCustomizerOpen(nextId === 'colour_backup');
    setIsPromoCodesOpen(nextId === 'promo_codes');

    if (nextId === 'blacklist') {
      window.dispatchEvent(new CustomEvent('np-open-owner-blacklist'));
    } else if (nextId === 'android_sync') {
      window.dispatchEvent(new CustomEvent('np-open-android-integration'));
    } else if (nextId === 'google_seo') {
      window.dispatchEvent(new CustomEvent('np-open-owner-seo'));
    } else if (nextId === 'sales_insights') {
      if (activePortal !== 'owner' && isOwnerLoggedIn) {
        (window as unknown as { __npPendingSalesInsights?: boolean }).__npPendingSalesInsights = true;
        setActivePortal('owner');
        window.setTimeout(() => {
          window.dispatchEvent(new CustomEvent(OPEN_SALES_INSIGHTS_EVENT));
        }, 40);
      } else {
        window.dispatchEvent(new CustomEvent(OPEN_SALES_INSIGHTS_EVENT));
      }
    }
  };

  const liveSwitchRef = useRef({
    disableClose,
    prevTool,
    nextTool,
    handleSwitchTool
  });
  liveSwitchRef.current = { disableClose, prevTool, nextTool, handleSwitchTool };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (disableClose) return;
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        liveSwitchRef.current.handleSwitchTool(liveSwitchRef.current.nextTool.id);
      } else if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        liveSwitchRef.current.handleSwitchTool(liveSwitchRef.current.prevTool.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [disableClose, onClose]);

  useEffect(() => {
    activeOwnerToolLocks += 1;
    syncBodyOwnerToolLock();
    return () => {
      activeOwnerToolLocks = Math.max(0, activeOwnerToolLocks - 1);
      syncBodyOwnerToolLock();
    };
  }, []);

  useEffect(() => {
    const container = switcherRef.current;
    if (!container) return;
    const activeBtn = container.querySelector<HTMLElement>('[data-owner-tool-active="true"]');
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'auto' });
    }
  }, [toolId]);

  // Horizontal drag/swipe navigation across the Tools Bar + Tool Workspace
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    let pointerId = -1;
    let startX = 0;
    let startY = 0;
    let dx = 0;
    let locked: 'x' | 'y' | null = null;
    let startTarget: HTMLElement | null = null;
    let inSwitcherBar = false;
    let switcherStartScroll = 0;
    let switcherCanScroll = false;
    let samples: { x: number; t: number }[] = [];
    let suppressClick = false;
    let activeHintDir: 'prev' | 'next' | null = null;

    const resetBodyOffset = () => {
      if (activeHintDir !== null) {
        activeHintDir = null;
        setSwipeHint(null);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (liveSwitchRef.current.disableClose) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (pointerId !== -1) return;

      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest(SWIPE_IGNORE_SELECTOR)) return;

      const switcher = switcherRef.current;
      inSwitcherBar = Boolean(switcher && switcher.contains(target));
      if (inSwitcherBar && switcher) {
        switcherStartScroll = switcher.scrollLeft;
        switcherCanScroll = switcher.scrollWidth - switcher.clientWidth > 6;
      } else {
        switcherCanScroll = false;
      }

      pointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      dx = 0;
      locked = null;
      startTarget = target;
      samples = [{ x: e.clientX, t: performance.now() }];
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const mx = e.clientX - startX;
      const my = e.clientY - startY;

      if (!locked) {
        if (Math.abs(mx) < 10 && Math.abs(my) < 10) return;
        if (Math.abs(mx) > Math.abs(my) * 1.35) {
          // If inside a horizontally scrollable inner container (table, strip) that still has room in this direction, let it scroll natively
          if (!inSwitcherBar && hasHorizontalScrollRoom(startTarget, dialog, mx)) {
            pointerId = -1;
            return;
          }
          // If dragging on the tools bar itself when it overflows horizontally:
          // - On touch, native overflow-x-auto scrolls the tabs unless already at the edge
          // - On mouse, drag-scroll the strip smoothly unless already at the edge
          if (inSwitcherBar && switcherRef.current && switcherCanScroll) {
            const switcher = switcherRef.current;
            const maxScroll = switcher.scrollWidth - switcher.clientWidth;
            const hasRoomInDir =
              (mx < 0 && switcher.scrollLeft < maxScroll - 2) ||
              (mx > 0 && switcher.scrollLeft > 2);
            if (hasRoomInDir && e.pointerType === 'touch') {
              pointerId = -1;
              return;
            }
          }
          locked = 'x';
        } else {
          locked = 'y';
          return;
        }
      }

      if (locked !== 'x') return;

      // Mouse drag scrolling inside an overflowing tools bar
      if (inSwitcherBar && switcherRef.current && switcherCanScroll && e.pointerType === 'mouse') {
        const switcher = switcherRef.current;
        const maxScroll = switcher.scrollWidth - switcher.clientWidth;
        const targetScroll = switcherStartScroll - mx;
        const clamped = Math.max(0, Math.min(maxScroll, targetScroll));
        const overDrag = targetScroll - clamped;
        switcher.scrollLeft = clamped;
        if (Math.abs(overDrag) < 18) {
          dx = mx;
          return;
        }
        // Past the edge of the tools bar: switch into tool-step swipe mode
        dx = -overDrag;
      } else {
        dx = mx;
      }

      const now = performance.now();
      samples.push({ x: e.clientX, t: now });
      while (samples.length > 2 && now - samples[0].t > 110) samples.shift();

      const nextHintDir: 'prev' | 'next' | null =
        dx <= -26 ? 'next' : dx >= 26 ? 'prev' : null;
      if (nextHintDir !== activeHintDir) {
        activeHintDir = nextHintDir;
        if (nextHintDir === 'next') {
          setSwipeHint({ dir: 'next', label: liveSwitchRef.current.nextTool.label });
        } else if (nextHintDir === 'prev') {
          setSwipeHint({ dir: 'prev', label: liveSwitchRef.current.prevTool.label });
        } else {
          setSwipeHint(null);
        }
      }
    };

    const finish = (e: PointerEvent, cancelled = false) => {
      if (e.pointerId !== pointerId) return;
      const wasX = locked === 'x';
      pointerId = -1;
      locked = null;
      startTarget = null;

      if (!wasX) return;

      if (Math.abs(dx) > 10) {
        suppressClick = true;
        window.setTimeout(() => {
          suppressClick = false;
        }, 70);
      }

      const first = samples[0];
      const last = samples[samples.length - 1];
      const dt = Math.max(1, (last?.t ?? 0) - (first?.t ?? 0));
      const velocity = ((last?.x ?? 0) - (first?.x ?? 0)) / dt; // px/ms

      // If mouse dragged inside an overflowing tools bar without pulling past its edge, just finish scrolling
      if (
        inSwitcherBar &&
        switcherRef.current &&
        switcherCanScroll &&
        e.pointerType === 'mouse' &&
        activeHintDir === null
      ) {
        resetBodyOffset();
        return;
      }

      const commit =
        !cancelled &&
        ((Math.abs(dx) >= 52) || (Math.abs(velocity) >= 0.36 && Math.abs(dx) >= 20));

      const goingNext = dx < 0;
      resetBodyOffset();

      if (commit) {
        try { navigator.vibrate?.(8); } catch { /* ignore */ }
        const targetTool = goingNext
          ? liveSwitchRef.current.nextTool
          : liveSwitchRef.current.prevTool;
        liveSwitchRef.current.handleSwitchTool(targetTool.id);
      }
    };

    const onPointerUp = (e: PointerEvent) => finish(e, false);
    const onPointerCancel = (e: PointerEvent) => finish(e, true);
    const onClickCapture = (e: MouseEvent) => {
      if (suppressClick) {
        e.stopPropagation();
        e.preventDefault();
      }
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointermove', onPointerMove);
    dialog.addEventListener('pointerup', onPointerUp);
    dialog.addEventListener('pointercancel', onPointerCancel);
    dialog.addEventListener('click', onClickCapture, true);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointermove', onPointerMove);
      dialog.removeEventListener('pointerup', onPointerUp);
      dialog.removeEventListener('pointercancel', onPointerCancel);
      dialog.removeEventListener('click', onClickCapture, true);
      resetBodyOffset();
    };
  }, []);

  const iconToneClasses =
    iconTone === 'rose'
      ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200/80 dark:border-rose-900/70 text-rose-600 dark:text-rose-400'
      : iconTone === 'neutral'
      ? 'bg-zinc-100 dark:bg-zinc-800 border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200'
      : 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200/80 dark:border-emerald-900/70 text-emerald-700 dark:text-emerald-400';

  return createPortal(
    <div
      onClick={disableClose ? undefined : onClose}
      data-testid={backdropTestId}
      className={`fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-xs p-0 sm:p-4 ${sheetSwipe.backdropFullScreenClass}`}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        data-testid={dialogTestId}
        data-fullscreen={sheetSwipe.isFullScreen ? 'true' : undefined}
        style={originStyle ? { ...originStyle, ...(sheetSwipe.sheetStyle || {}) } : sheetSwipe.sheetStyle}
        onClick={(e) => e.stopPropagation()}
        className={`np-modal-origin-in relative w-full ${maxWidthClass} ${heightClass} flex flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 border border-zinc-200 dark:border-zinc-800 shadow-2xl cursor-default select-none sm:select-auto focus:outline-none ${sheetSwipe.dialogFullScreenClass} ${
          hiddenContent ? 'invisible' : ''
        }`}
      >
        {/* Top Swipe Handle (Swipe down to close · Swipe up to expand full screen) */}
        <SheetGrabHandle
          isFullScreen={sheetSwipe.isFullScreen}
          onToggleFullScreen={sheetSwipe.toggleFullScreen}
          gestureHint={sheetSwipe.gestureHint}
          className="bg-zinc-50/80 dark:bg-zinc-900/60"
        />

        {/* Studio Header */}
        <div
          data-sheet-drag-zone="true"
          className="px-4 sm:px-6 pt-1 pb-3.5 bg-zinc-50/80 dark:bg-zinc-900/60 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 shrink-0 touch-pan-y"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${iconToneClasses}`}
              aria-hidden="true"
            >
              {icon}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="font-display text-sm sm:text-base font-bold text-zinc-900 dark:text-zinc-50 tracking-tight truncate leading-tight">
                  {title}
                </h2>
                <span className="text-[11px] font-mono tabular-nums text-zinc-400 dark:text-zinc-500 shrink-0">
                  {currentIdx + 1}/{OWNER_TOOLS.length}
                </span>
              </div>
              {subtitle && (
                <div className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                  {subtitle}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {headerActions}
            <SheetFullScreenButton
              isFullScreen={sheetSwipe.isFullScreen}
              onToggle={sheetSwipe.toggleFullScreen}
              className="w-9 h-9"
            />
            <button
              type="button"
              onClick={onClose}
              disabled={disableClose}
              aria-label={`Close ${title}`}
              className="w-9 h-9 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 shrink-0"
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {/* Quick Switcher Tools Bar with Prev/Next Slide Controls & Horizontal Swipe */}
        <div className="px-2 sm:px-4 py-2 bg-white dark:bg-zinc-950 border-b border-zinc-200 dark:border-zinc-800 flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={disableClose}
            onClick={() => handleSwitchTool(prevTool.id)}
            data-testid="owner-tool-prev"
            aria-label={`Previous tool: ${prevTool.label}`}
            title={`Previous: ${prevTool.label} (Swipe right)`}
            className="w-8 h-8 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-40"
          >
            <ChevronLeft size={15} />
          </button>

          <div
            ref={switcherRef}
            role="navigation"
            aria-label="Owner Hub tools switcher"
            data-testid="owner-tool-switcher"
            className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto touch-pan-x overscroll-x-contain cursor-grab active:cursor-grabbing [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {OWNER_TOOLS.map((tool) => {
              const Icon = tool.icon;
              const active = tool.id === toolId;
              return (
                <button
                  key={tool.id}
                  type="button"
                  disabled={disableClose}
                  data-owner-tool-id={tool.id}
                  data-owner-tool-active={active ? 'true' : undefined}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => handleSwitchTool(tool.id)}
                  className={`min-h-8 px-2.5 py-1.5 rounded-lg text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
                    active
                      ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 font-semibold shadow-2xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-900 font-medium'
                  }`}
                >
                  <Icon size={13} className="shrink-0" />
                  <span>{tool.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={disableClose}
            onClick={() => handleSwitchTool(nextTool.id)}
            data-testid="owner-tool-next"
            aria-label={`Next tool: ${nextTool.label}`}
            title={`Next: ${nextTool.label} (Swipe left)`}
            className="w-8 h-8 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-40"
          >
            <ChevronRight size={15} />
          </button>
        </div>

        {/* Main Workspace (Swipe left/right to switch tools) */}
        <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
          {swipeHint && (
            <div
              aria-live="polite"
              className={`pointer-events-none absolute top-3 z-20 px-3 py-1.5 rounded-xl bg-zinc-900/90 dark:bg-zinc-100/95 text-white dark:text-zinc-950 text-xs font-semibold shadow-lg flex items-center gap-1.5 ${
                swipeHint.dir === 'next' ? 'right-3' : 'left-3'
              }`}
            >
              {swipeHint.dir === 'prev' && <ChevronLeft size={14} className="shrink-0" />}
              <span>
                {swipeHint.dir === 'next' ? 'Next:' : 'Previous:'} {swipeHint.label}
              </span>
              {swipeHint.dir === 'next' && <ChevronRight size={14} className="shrink-0" />}
            </div>
          )}
          <div ref={bodyRef} className={`${bodyClassName} touch-pan-y`}>
            {children}
          </div>
        </div>

        {/* Optional Sticky Footer */}
        {footer && (
          <div className="px-4 sm:px-6 py-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-900/60 shrink-0">
            {footer}
          </div>
        )}

        {/* Optional Modal-Scoped Overlay (e.g., 20s confirmation dialog) */}
        {overlay}
      </div>

      {/* Optional Full-Screen Overlay (e.g., TagOverlay / ShirtOverlay) */}
      {portalOverlay}
    </div>,
    document.body
  );
};
