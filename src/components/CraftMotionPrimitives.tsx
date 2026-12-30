import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Copy,
  CheckCircle2,
  AlertTriangle,
  Info,
  XCircle,
  X,
  RefreshCw,
  Loader2,
  ChevronDown
} from 'lucide-react';
import { copyText } from '../utils/clipboard';
import { useHeaderToastOffset, useTopBannerBusy } from '../hooks/useHeaderToastOffset';
import {
  type CraftToastItem,
  dismissCraftToast,
  prefersReducedMotionNow,
  subscribeCraftToasts
} from '../utils/craftMotion';

/* ── 1. Rolling Price & Counter Flip (Odometer Digits) ────────────────────── */
export const RollingNumber: React.FC<{
  value: number;
  prefix?: string;
  suffix?: string;
  format?: (n: number) => string;
  className?: string;
  'data-testid'?: string;
}> = ({
  value,
  prefix = '',
  suffix = '',
  format = (n) => Math.round(n).toLocaleString(),
  className = '',
  'data-testid': testId
}) => {
  const prevValueRef = useRef<number>(value);
  const [direction, setDirection] = useState<'up' | 'down' | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (prevValueRef.current !== value) {
      setDirection(value > prevValueRef.current ? 'up' : 'down');
      setTick((t) => t + 1);
      prevValueRef.current = value;
    }
  }, [value]);

  const formatted = format(Number.isFinite(value) ? value : 0);
  const chars = formatted.split('');
  const animClass =
    direction === 'up'
      ? 'np-odometer-roll-up'
      : direction === 'down'
      ? 'np-odometer-roll-down'
      : '';

  return (
    <span
      data-testid={testId}
      className={`inline-flex items-baseline tabular-nums ${className}`}
    >
      {prefix && <span>{prefix}</span>}
      {chars.map((ch, idx) => {
        const isDigit = ch >= '0' && ch <= '9';
        if (!isDigit) {
          return (
            <span key={`sep-${idx}`} aria-hidden="true">
              {ch}
            </span>
          );
        }
        return (
          <span
            key={`slot-${chars.length - idx}`}
            className="np-odometer-slot relative inline-flex overflow-hidden align-baseline"
          >
            <span
              key={`d-${chars.length - idx}-${ch}-${tick}`}
              className={`np-odometer-digit inline-block ${tick > 0 ? animClass : ''}`}
            >
              {ch}
            </span>
          </span>
        );
      })}
      {suffix && <span>{suffix}</span>}
    </span>
  );
};

/* ── 2. Magnetic Sliding Segmented Pill ───────────────────────────────────── */
export interface SegmentedOption<T extends string> {
  id?: T;
  value?: T;
  label: string;
  count?: number;
  badge?: React.ReactNode;
  tone?: 'neutral' | 'emerald' | 'amber' | 'rose';
  testId?: string;
}

export function MagneticSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className = '',
  pillClassName = 'bg-slate-900 dark:bg-white',
  activeTextClassName,
  inactiveTextClassName,
  buttonClassName = '',
  dataTestId
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  className?: string;
  pillClassName?: string;
  activeTextClassName?: string;
  inactiveTextClassName?: string;
  buttonClassName?: string;
  dataTestId?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [pillRect, setPillRect] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false
  });

  const getOptKey = (opt: SegmentedOption<T>): T => (opt.id ?? opt.value) as T;

  const measure = () => {
    const container = containerRef.current;
    const activeBtn = btnRefs.current[value];
    if (!container || !activeBtn) return;
    setPillRect({
      left: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
      ready: true
    });
  };

  useLayoutEffect(() => {
    measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, options.length]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(container);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const activeOpt = options.find((o) => getOptKey(o) === value);
  const resolvedPillTone =
    activeOpt?.tone === 'emerald'
      ? 'bg-emerald-600 dark:bg-emerald-500'
      : activeOpt?.tone === 'amber'
      ? 'bg-amber-600 dark:bg-amber-500'
      : activeOpt?.tone === 'rose'
      ? 'bg-rose-600 dark:bg-rose-500'
      : pillClassName;

  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={ariaLabel}
      data-testid={dataTestId}
      className={`relative inline-flex items-center gap-0.5 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${className}`}
    >
      {pillRect.ready && pillRect.width > 0 && (
        <span
          aria-hidden="true"
          data-testid={dataTestId ? `${dataTestId}-pill` : undefined}
          className={`np-seg-pill pointer-events-none absolute top-1 bottom-1 left-0 rounded-lg shadow-xs ${resolvedPillTone}`}
          style={{
            width: `${pillRect.width}px`,
            transform: `translate3d(${pillRect.left}px, 0, 0)`
          }}
        />
      )}
      {options.map((opt) => {
        const optKey = getOptKey(opt);
        const active = optKey === value;
        const activeTextClass =
          activeTextClassName ??
          (opt.tone && opt.tone !== 'neutral'
            ? 'text-white'
            : 'text-white dark:text-slate-900');
        const inactiveTextClass =
          inactiveTextClassName ??
          'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white';
        return (
          <button
            key={optKey}
            ref={(el) => {
              btnRefs.current[optKey] = el;
            }}
            type="button"
            onClick={() => onChange(optKey)}
            aria-pressed={active}
            data-testid={opt.testId}
            className={`relative z-10 inline-flex items-center justify-center gap-1.5 min-h-[30px] px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 ${buttonClassName} ${
              active ? activeTextClass : inactiveTextClass
            }`}
          >
            <span>{opt.label}</span>
            {typeof opt.count === 'number' ? (
              <span
                className={`font-mono text-[10px] tabular-nums px-1 py-0.5 rounded-md transition-colors ${
                  active
                    ? 'bg-white/20 dark:bg-black/15 text-current'
                    : 'bg-slate-200/80 dark:bg-slate-700/80 text-slate-600 dark:text-slate-300'
                }`}
              >
                <RollingNumber value={opt.count} />
              </span>
            ) : opt.badge !== undefined && opt.badge !== null ? (
              <span
                className={`font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded-md transition-colors ${
                  active
                    ? 'bg-slate-900/10 dark:bg-white/15 text-current'
                    : 'bg-slate-200/80 dark:bg-slate-700/80 text-slate-600 dark:text-slate-300'
                }`}
              >
                {opt.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/* ── 3. Copy-to-Clipboard Tick Morph ──────────────────────────────────────── */
export const CopyTickButton: React.FC<{
  value?: string;
  text?: string;
  label?: string;
  copiedLabel?: string;
  title?: string;
  ariaLabel?: string;
  compact?: boolean;
  className?: string;
  iconSize?: number;
  onCopy?: (text: string) => Promise<boolean> | boolean;
  onCopied?: () => void;
  'data-testid'?: string;
}> = ({
  value,
  text,
  label,
  copiedLabel = 'Copied',
  title,
  ariaLabel,
  compact,
  className = '',
  iconSize = 14,
  onCopy,
  onCopied,
  'data-testid': testId
}) => {
  const payload = value ?? text ?? '';
  const isCompact = compact ?? (label === undefined && copiedLabel === '');
  const resolvedLabel = label ?? (isCompact ? '' : 'Copy');
  const resolvedCopiedLabel = copiedLabel || 'Copied';

  const [copied, setCopied] = useState(false);
  const [rippleSeq, setRippleSeq] = useState(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!payload) return;
    const ok = await Promise.resolve(onCopy ? onCopy(payload) : copyText(payload));
    if (!ok) return;
    setCopied(true);
    setRippleSeq((s) => s + 1);
    onCopied?.();
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setCopied(false);
    }, 1650);
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      disabled={!payload}
      title={title}
      data-testid={testId}
      data-copied={copied ? 'true' : 'false'}
      aria-label={ariaLabel || `${copied ? resolvedCopiedLabel : resolvedLabel || 'Copy'}`}
      className={`relative inline-flex items-center justify-center gap-1.5 rounded-xl font-bold transition-colors cursor-pointer active:scale-95 disabled:opacity-40 whitespace-nowrap shrink-0 ${
        copied
          ? 'bg-emerald-600 text-white border-emerald-600'
          : ''
      } ${className}`}
    >
      {copied && rippleSeq > 0 && (
        <span
          key={`rip-${rippleSeq}`}
          aria-hidden="true"
          className="np-copy-ripple pointer-events-none absolute inset-0 rounded-xl"
        />
      )}
      {copied && isCompact && rippleSeq > 0 && (
        <span
          key={`tag-${rippleSeq}`}
          aria-hidden="true"
          className="np-copy-tag-float pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[10px] font-bold shadow-md whitespace-nowrap z-30"
        >
          {resolvedCopiedLabel}
        </span>
      )}
      <span className="np-morph-icon-stack" style={{ width: iconSize, height: iconSize }}>
        <Copy
          size={iconSize}
          className={`np-morph-icon-layer absolute inset-0 ${
            copied ? 'opacity-0 scale-50 -rotate-45' : 'opacity-100 scale-100 rotate-0'
          }`}
        />
        <Check
          size={iconSize}
          strokeWidth={3}
          className={`np-morph-icon-layer absolute inset-0 ${
            copied ? 'opacity-100 scale-100 rotate-0' : 'opacity-0 scale-50 rotate-45'
          }`}
        />
      </span>
      {!isCompact && <span>{copied ? resolvedCopiedLabel : resolvedLabel}</span>}
    </button>
  );
};

/* ── 4. Two-Step Destructive Hold-to-Confirm Button ───────────────────────── */
export const HoldConfirmButton: React.FC<{
  label: string;
  holdingLabel?: string;
  confirmingLabel?: string;
  onConfirm: () => void | Promise<void>;
  holdMs?: number;
  disabled?: boolean;
  icon?: React.ReactNode;
  className?: string;
  'data-testid'?: string;
}> = ({
  label,
  holdingLabel = 'Hold to confirm…',
  confirmingLabel = 'Deleting…',
  onConfirm,
  holdMs = 850,
  disabled = false,
  icon,
  className = '',
  'data-testid': testId
}) => {
  const [holding, setHolding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [armedClick, setArmedClick] = useState(false);
  const holdTimerRef = useRef<number | null>(null);
  const armResetRef = useRef<number | null>(null);
  const didFireHoldRef = useRef(false);

  const clearHold = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setHolding(false);
  };

  useEffect(() => {
    return () => {
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
      if (armResetRef.current) window.clearTimeout(armResetRef.current);
    };
  }, []);

  const triggerConfirm = async () => {
    if (busy || disabled) return;
    setBusy(true);
    setArmedClick(false);
    clearHold();
    try {
      navigator.vibrate?.(16);
    } catch {
      /* ignore */
    }
    try {
      await Promise.resolve(onConfirm());
    } finally {
      setBusy(false);
    }
  };

  const startHold = () => {
    if (disabled || busy) return;
    didFireHoldRef.current = false;
    setHolding(true);
    const effectiveHold = prefersReducedMotionNow() ? 220 : holdMs;
    holdTimerRef.current = window.setTimeout(() => {
      didFireHoldRef.current = true;
      void triggerConfirm();
    }, effectiveHold);
  };

  const handleClick = () => {
    if (disabled || busy || didFireHoldRef.current) {
      didFireHoldRef.current = false;
      return;
    }
    // Accessible 2-tap fallback for quick clicks / keyboard Enter
    if (!armedClick) {
      setArmedClick(true);
      if (armResetRef.current) window.clearTimeout(armResetRef.current);
      armResetRef.current = window.setTimeout(() => setArmedClick(false), 3200);
    } else {
      if (armResetRef.current) window.clearTimeout(armResetRef.current);
      void triggerConfirm();
    }
  };

  return (
    <button
      type="button"
      disabled={disabled || busy}
      data-testid={testId}
      data-holding={holding ? 'true' : 'false'}
      onPointerDown={startHold}
      onPointerUp={clearHold}
      onPointerLeave={clearHold}
      onPointerCancel={clearHold}
      onClick={handleClick}
      className={`relative overflow-hidden select-none inline-flex items-center justify-center gap-1.5 rounded-xl font-bold transition-all cursor-pointer disabled:opacity-50 ${
        armedClick
          ? 'bg-rose-700 text-white ring-2 ring-rose-400/60'
          : 'bg-rose-600 hover:bg-rose-700 text-white'
      } ${className}`}
    >
      {/* Filling crimson progress bar while holding */}
      <span
        aria-hidden="true"
        className={`np-hold-confirm-bar pointer-events-none absolute inset-y-0 left-0 bg-rose-950/35 ${
          holding ? 'np-hold-confirm-bar--active' : ''
        }`}
        style={{
          animationDuration: `${holdMs}ms`
        }}
      />
      <span className="relative z-10 inline-flex items-center gap-1.5">
        {busy ? (
          <Loader2 size={14} className="animate-spin shrink-0" />
        ) : holding ? (
          <svg
            width="15"
            height="15"
            viewBox="0 0 18 18"
            className="shrink-0 -rotate-90"
            aria-hidden="true"
          >
            <circle
              cx="9"
              cy="9"
              r="7"
              fill="none"
              stroke="rgba(255,255,255,0.28)"
              strokeWidth="2.2"
            />
            <circle
              cx="9"
              cy="9"
              r="7"
              fill="none"
              stroke="#ffffff"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeDasharray="44"
              className="np-hold-confirm-ring"
              style={{ animationDuration: `${holdMs}ms` }}
            />
          </svg>
        ) : (
          icon
        )}
        <span>
          {busy ? confirmingLabel : holding ? holdingLabel : armedClick ? 'Tap again to delete' : label}
        </span>
      </span>
    </button>
  );
};

/* ── 5. Expandable Row Accordion with Height Physics ──────────────────────── */
export const SmoothAccordion: React.FC<{
  open: boolean;
  children: React.ReactNode;
  className?: string;
}> = ({ open, children, className = '' }) => (
  <div
    className={`np-accordion-grid ${open ? 'np-accordion-grid--open' : ''} ${className}`}
    aria-hidden={!open}
  >
    <div className="np-accordion-inner min-h-0 overflow-hidden">{children}</div>
  </div>
);

export const AccordionChevron: React.FC<{ open: boolean; size?: number; className?: string }> = ({
  open,
  size = 15,
  className = ''
}) => (
  <ChevronDown
    size={size}
    className={`np-accordion-chevron shrink-0 ${open ? 'rotate-180' : 'rotate-0'} ${className}`}
  />
);

/* ── 6. Inline Action Confirm Morph Button ────────────────────────────────── */
export type MorphActionPhase = 'idle' | 'loading' | 'success';

export const MorphActionButton: React.FC<{
  phase: MorphActionPhase;
  idleLabel: string;
  loadingLabel?: string;
  successLabel?: string;
  idleIcon?: React.ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  disabled?: boolean;
  className?: string;
  'data-testid'?: string;
}> = ({
  phase,
  idleLabel,
  loadingLabel = 'Saving…',
  successLabel = 'Saved',
  idleIcon,
  onClick,
  type = 'button',
  disabled = false,
  className = '',
  'data-testid': testId
}) => (
  <button
    type={type}
    onClick={onClick}
    disabled={disabled || phase === 'loading'}
    data-testid={testId}
    data-phase={phase}
    className={`relative inline-flex items-center justify-center gap-1.5 rounded-xl font-bold transition-all cursor-pointer active:scale-[0.98] disabled:opacity-50 whitespace-nowrap ${
      phase === 'success' ? '!bg-emerald-600 !text-white !border-emerald-600' : ''
    } ${className}`}
  >
    <span
      key={phase}
      className={`inline-flex items-center justify-center gap-1.5 ${
        phase === 'success' ? 'np-action-check-pop' : 'np-action-morph-in'
      }`}
    >
      {phase === 'loading' ? (
        <Loader2 size={14} className="animate-spin shrink-0" />
      ) : phase === 'success' ? (
        <Check size={15} strokeWidth={3} className="shrink-0" />
      ) : (
        idleIcon
      )}
      <span>
        {phase === 'loading' ? loadingLabel : phase === 'success' ? successLabel : idleLabel}
      </span>
    </span>
  </button>
);

/* ── 7. Stacked Swipe-to-Dismiss Toast Host (#12) ─────────────────────────── */
const CraftToastRow: React.FC<{
  toast: CraftToastItem;
  index: number;
  onDismiss: (id: string) => void;
}> = ({ toast, index, onDismiss }) => {
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [exiting, setExiting] = useState(false);
  const startXRef = useRef(0);
  const pointerIdRef = useRef<number | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setExiting(true);
      window.setTimeout(() => onDismiss(toast.id), 180);
    }, toast.durationMs);
    return () => window.clearTimeout(t);
  }, [toast.id, toast.durationMs, onDismiss]);

  const dismissNow = () => {
    if (exiting) return;
    setExiting(true);
    window.setTimeout(() => onDismiss(toast.id), 170);
  };

  const iconTileCls =
    toast.tone === 'success'
      ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-600 dark:text-emerald-400'
      : toast.tone === 'error'
      ? 'bg-rose-50 dark:bg-rose-950/70 text-rose-600 dark:text-rose-400'
      : toast.tone === 'warning'
      ? 'bg-amber-50 dark:bg-amber-950/70 text-amber-600 dark:text-amber-400'
      : 'bg-sky-50 dark:bg-sky-950/70 text-sky-600 dark:text-sky-400';

  const Icon =
    toast.tone === 'success'
      ? CheckCircle2
      : toast.tone === 'error'
      ? XCircle
      : toast.tone === 'warning'
      ? AlertTriangle
      : Info;

  const depthScale = Math.max(0.92, 1 - index * 0.03);
  const depthOpacity = Math.max(0.75, 1 - index * 0.12);

  return (
    <div
      role="status"
      data-testid="craft-toast-item"
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return;
        pointerIdRef.current = e.pointerId;
        startXRef.current = e.clientX;
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (!dragging || pointerIdRef.current !== e.pointerId) return;
        setDragX(e.clientX - startXRef.current);
      }}
      onPointerUp={(e) => {
        if (!dragging || pointerIdRef.current !== e.pointerId) return;
        pointerIdRef.current = null;
        setDragging(false);
        if (Math.abs(dragX) >= 64) {
          dismissNow();
        } else {
          setDragX(0);
        }
      }}
      onPointerCancel={() => {
        pointerIdRef.current = null;
        setDragging(false);
        setDragX(0);
      }}
      style={{
        transform: `translate3d(${dragX}px, 0, 0) scale(${depthScale})`,
        opacity: dragging ? Math.max(0.25, 1 - Math.abs(dragX) / 180) : depthOpacity,
        transition: dragging ? 'none' : 'transform 200ms cubic-bezier(0.16, 1, 0.3, 1), opacity 200ms ease'
      }}
      className={`pointer-events-auto touch-pan-y select-none w-full sm:w-auto sm:min-w-[280px] max-w-sm rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/95 text-slate-900 dark:text-slate-100 px-3 py-2.5 shadow-[0_14px_34px_-10px_rgba(15,23,42,0.24)] dark:shadow-[0_18px_40px_-10px_rgba(0,0,0,0.65)] backdrop-blur-md flex items-center gap-2.5 ${
        exiting ? 'np-toast-dissolve-out' : 'np-toast-stack-item'
      }`}
    >
      <div
        aria-hidden="true"
        className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${iconTileCls}`}
      >
        <Icon size={16} strokeWidth={2.2} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold text-slate-900 dark:text-white leading-snug truncate">
          {toast.title}
        </div>
        {toast.message && (
          <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug truncate mt-0.5">
            {toast.message}
          </div>
        )}
      </div>
      <button
        type="button"
        onClick={dismissNow}
        aria-label="Dismiss notification"
        className="min-w-7 min-h-7 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
      >
        <X size={14} />
      </button>
    </div>
  );
};

export const CraftToastHost: React.FC = () => {
  const [toasts, setToasts] = useState<CraftToastItem[]>([]);
  const topBusy = useTopBannerBusy();
  const headerTopPx = useHeaderToastOffset(toasts.length > 0);

  useEffect(() => subscribeCraftToasts(setToasts), []);

  if (toasts.length === 0 || typeof document === 'undefined') return null;

  return createPortal(
    <div
      data-testid="craft-toast-host"
      aria-live="polite"
      style={{ top: `${topBusy ? headerTopPx + 104 : headerTopPx}px` }}
      className="pointer-events-none fixed inset-x-3 sm:inset-x-auto sm:right-5 z-[110] flex flex-col items-center sm:items-end gap-2 sm:max-w-sm"
    >
      {toasts.map((t, idx) => (
        <CraftToastRow key={t.id} toast={t} index={idx} onDismiss={dismissCraftToast} />
      ))}
    </div>,
    document.body
  );
};

/* ── 8. Elastic Pull-to-Refresh Indicator (#21) ───────────────────────────── */
export const PullToRefreshIndicator: React.FC<{
  pullOffset: number;
  pullProgress: number;
  isRefreshing: boolean;
}> = ({ pullOffset, pullProgress, isRefreshing }) => {
  const isVisible = pullOffset > 2 || isRefreshing;
  const headerTopPx = useHeaderToastOffset(isVisible, 4);

  if (!isVisible || typeof document === 'undefined') return null;

  const circumference = 2 * Math.PI * 10;
  const dashOffset = circumference * (1 - Math.min(1, pullProgress));
  const y = Math.min(56, Math.max(4, pullOffset - 10));

  return createPortal(
    <div
      data-testid="pull-to-refresh-indicator"
      aria-live="polite"
      style={{
        top: `${headerTopPx}px`,
        transform: `translate3d(-50%, ${y}px, 0) scale(${0.72 + Math.min(0.28, pullProgress * 0.28)})`,
        opacity: isRefreshing ? 1 : Math.min(1, pullProgress * 1.25)
      }}
      className="pointer-events-none fixed left-1/2 z-[65] w-9 h-9 rounded-full bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 shadow-lg flex items-center justify-center transition-transform duration-150"
    >
      {isRefreshing ? (
        <RefreshCw size={16} className="text-emerald-600 dark:text-emerald-400 np-ptr-spin" />
      ) : (
        <svg width="24" height="24" viewBox="0 0 24 24" className="-rotate-90" aria-hidden="true">
          <circle
            cx="12"
            cy="12"
            r="10"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            className="text-slate-200 dark:text-slate-700"
          />
          <circle
            cx="12"
            cy="12"
            r="10"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className={`np-ptr-arc ${
              pullProgress >= 1 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-300'
            }`}
          />
        </svg>
      )}
    </div>,
    document.body
  );
};
