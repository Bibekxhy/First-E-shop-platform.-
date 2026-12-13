import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Search,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  Ban,
  AlertTriangle,
  Power,
  Gauge
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useCenteredCategoryNav } from '../hooks/useCenteredCategoryNav';
import type { AnimationKey } from '../types/store';
import {
  ANIMATION_CLASS_REGISTRY,
  ANIMATION_OPTIONS,
  GROUP_ROOT_CLASS,
  buildAllAnimationsRemoved,
  buildToggleAnimationClassSettings,
  isAnimationClassDisabled,
  type AnimationClassMeta,
  type CompositorCost
} from '../utils/animations';

interface AnimationDebugConsoleModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type StatusFilter = 'all' | 'active' | 'disabled' | 'mounted' | 'heavy';
type LiveVerdict = 'active' | 'stopped' | 'os-suppressed';

interface LiveClassProbe {
  className: string;
  domCount: number;
  computedAnimationName: string;
  computedDuration: string;
  computedPlayState: string;
  computedTransition: string;
  computedDisplay: string;
  computedWillChange: string;
  verdict: LiveVerdict;
}

interface FrameTelemetry {
  fps: number;
  avgFrameMs: number;
  maxFrameMs: number;
  droppedFrames: number;
}

const GROUP_TITLE_BY_KEY: Record<AnimationKey, string> = Object.fromEntries(
  ANIMATION_OPTIONS.map((o) => [o.key, o.title])
) as Record<AnimationKey, string>;

const COST_META: Record<CompositorCost, { label: string; toneClass: string }> = {
  gpu: { label: 'GPU Composited', toneClass: 'text-emerald-700 dark:text-emerald-400' },
  paint: { label: 'Paint / Filter', toneClass: 'text-amber-700 dark:text-amber-400' },
  layout: { label: 'Paint / Shadow', toneClass: 'text-rose-700 dark:text-rose-400' }
};

const readOsReducedMotion = (): boolean => {
  try {
    return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
};

const readRootOverrideFlags = (): string[] => {
  if (typeof document === 'undefined') return [];
  return Array.from(document.documentElement.classList).filter((c) => c.startsWith('np-no-'));
};

export const AnimationDebugConsoleModal: React.FC<AnimationDebugConsoleModalProps> = ({
  isOpen,
  onClose
}) => {
  const { settings, updateSettings } = useStore();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const { containerRef: statusTabsNavRef } = useCenteredCategoryNav<HTMLDivElement>({
    activeKey: isOpen ? statusFilter : null
  });
  const [groupFilter, setGroupFilter] = useState<AnimationKey | 'all'>('all');
  const [expandedClass, setExpandedClass] = useState<string | null>(null);
  const [osReducedMotion, setOsReducedMotion] = useState<boolean>(readOsReducedMotion);
  const [rootFlags, setRootFlags] = useState<string[]>(readRootOverrideFlags);
  const [runningWaapiCount, setRunningWaapiCount] = useState<number>(0);
  const [lastVerifiedAt, setLastVerifiedAt] = useState<string>('');
  const [isProbing, setIsProbing] = useState(false);
  const [probes, setProbes] = useState<Record<string, LiveClassProbe>>({});
  const [perf, setPerf] = useState<FrameTelemetry>({
    fps: 60,
    avgFrameMs: 16.7,
    maxFrameMs: 16.7,
    droppedFrames: 0
  });

  const probeHostRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const runLiveVerification = useCallback(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const osReduce = readOsReducedMotion();
    setOsReducedMotion(osReduce);
    setRootFlags(readRootOverrideFlags());

    try {
      const anims = typeof document.getAnimations === 'function' ? document.getAnimations() : [];
      setRunningWaapiCount(anims.filter((a) => a.playState === 'running').length);
    } catch {
      setRunningWaapiCount(0);
    }

    const host = probeHostRef.current;
    const nextProbes: Record<string, LiveClassProbe> = {};
    const currentSettings = settingsRef.current;

    for (const entry of ANIMATION_CLASS_REGISTRY) {
      let domCount = 0;
      let firstLiveEl: HTMLElement | null = null;
      try {
        const matches = document.querySelectorAll<HTMLElement>(`.${CSS.escape(entry.className)}`);
        matches.forEach((el) => {
          if ((host && host.contains(el)) || el.closest('[data-anim-guardian-host="true"]')) return;
          domCount += 1;
          if (!firstLiveEl) firstLiveEl = el;
        });
      } catch {
        domCount = 0;
      }

      const probeEl = host?.querySelector<HTMLElement>(
        `[data-probe-class="${entry.className}"]`
      ) ?? null;
      const targetEl = firstLiveEl || probeEl;

      let animName = 'none';
      let animDur = '0s';
      let animPlay = 'paused';
      let transSummary = 'none';
      let displayVal = 'block';
      let willChangeVal = 'auto';

      if (targetEl) {
        try {
          const cs = window.getComputedStyle(targetEl, entry.pseudoElement || null);
          animName = cs.animationName || 'none';
          animDur = cs.animationDuration || '0s';
          animPlay = cs.animationPlayState || 'running';
          displayVal = cs.display || 'block';
          willChangeVal = cs.willChange || 'auto';
          const tp = cs.transitionProperty || 'none';
          const td = cs.transitionDuration || '0s';
          transSummary = tp !== 'none' && td !== '0s' ? `${tp} (${td})` : 'none';
        } catch {
          // ignore computed style edge errors
        }
      }

      const configuredDisabled = isAnimationClassDisabled(
        currentSettings,
        entry.className,
        entry.groupKey
      );

      let verdict: LiveVerdict = 'stopped';
      if (entry.kind === 'keyframe') {
        const isRunningCss =
          displayVal !== 'none' &&
          animName !== 'none' &&
          animName.trim() !== '';
        if (isRunningCss) {
          verdict = 'active';
        } else if (!configuredDisabled) {
          verdict = 'os-suppressed';
        } else {
          verdict = 'stopped';
        }
      } else if (entry.kind === 'transition') {
        const transActive = transSummary !== 'none' && displayVal !== 'none';
        if (transActive && !configuredDisabled) {
          verdict = 'active';
        } else if (!configuredDisabled) {
          verdict = 'os-suppressed';
        } else {
          verdict = 'stopped';
        }
      } else {
        // JS-driven 3D flip (np-product-autoflip)
        const transOk = transSummary !== 'none';
        if (!configuredDisabled && transOk) {
          verdict = 'active';
        } else if (!configuredDisabled) {
          verdict = 'os-suppressed';
        } else {
          verdict = 'stopped';
        }
      }

      nextProbes[entry.className] = {
        className: entry.className,
        domCount,
        computedAnimationName: animName,
        computedDuration: animDur,
        computedPlayState: animPlay,
        computedTransition: transSummary,
        computedDisplay: displayVal,
        computedWillChange: willChangeVal,
        verdict
      };
    }

    setProbes(nextProbes);
    setLastVerifiedAt(
      new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      })
    );
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const hadOverflowHidden = document.body.classList.contains('overflow-hidden');
    document.body.classList.add('overflow-hidden');
    return () => {
      if (!hadOverflowHidden) {
        document.body.classList.remove('overflow-hidden');
      }
    };
  }, [isOpen]);

  // Real-time frame rate & frame-time budget monitor while console is open
  useEffect(() => {
    if (!isOpen || typeof performance === 'undefined') return;
    let rafId = 0;
    let lastTs = performance.now();
    let winStart = lastTs;
    let frames = 0;
    let totalDt = 0;
    let maxDt = 0;
    let dropped = 0;

    const tick = (now: number) => {
      const dt = now - lastTs;
      lastTs = now;
      if (dt > 0 && dt < 250) {
        frames += 1;
        totalDt += dt;
        if (dt > maxDt) maxDt = dt;
        if (dt > 24) dropped += 1;
      }
      if (now - winStart >= 900 && frames > 0) {
        const elapsedSec = (now - winStart) / 1000;
        const fps = Math.min(144, Math.max(1, Math.round(frames / elapsedSec)));
        const avgFrameMs = Math.round((totalDt / frames) * 10) / 10;
        const maxFrameMs = Math.round(maxDt * 10) / 10;
        setPerf({ fps, avgFrameMs, maxFrameMs, droppedFrames: dropped });
        winStart = now;
        frames = 0;
        totalDt = 0;
        maxDt = 0;
        dropped = 0;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isOpen]);

  // Re-verify immediately whenever settings change or modal opens
  useEffect(() => {
    if (!isOpen) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        runLiveVerification();
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [
    isOpen,
    settings.removeAnimation,
    settings.removedAnimations,
    settings.disabledAnimationClasses,
    runLiveVerification
  ]);

  // Continuous real-time verification while debugging console is open
  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setInterval(runLiveVerification, 900);
    const onHealed = () => runLiveVerification();
    window.addEventListener('np-anim-healed', onHealed);
    let mq: MediaQueryList | null = null;
    const onMq = () => runLiveVerification();
    try {
      mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      mq.addEventListener?.('change', onMq);
    } catch {
      mq = null;
    }
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('np-anim-healed', onHealed);
      mq?.removeEventListener?.('change', onMq);
    };
  }, [isOpen, runLiveVerification]);

  const rows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return ANIMATION_CLASS_REGISTRY.filter((entry) => {
      const disabled = isAnimationClassDisabled(settings, entry.className, entry.groupKey);
      const probe = probes[entry.className];
      if (groupFilter !== 'all' && entry.groupKey !== groupFilter) return false;
      if (statusFilter === 'active' && disabled) return false;
      if (statusFilter === 'disabled' && !disabled) return false;
      if (statusFilter === 'mounted' && (!probe || probe.domCount === 0)) return false;
      if (statusFilter === 'heavy' && entry.compositorCost === 'gpu') return false;
      if (q) {
        const hay = `${entry.className} ${entry.keyframeName} ${entry.animatedProps} ${entry.components.join(' ')} ${GROUP_TITLE_BY_KEY[entry.groupKey]} ${entry.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [searchQuery, statusFilter, groupFilter, settings, probes]);

  if (!isOpen || typeof document === 'undefined') return null;

  const totalCount = ANIMATION_CLASS_REGISTRY.length;
  const activeCount = ANIMATION_CLASS_REGISTRY.filter(
    (e) => !isAnimationClassDisabled(settings, e.className, e.groupKey)
  ).length;
  const disabledCount = totalCount - activeCount;
  const mountedCount = ANIMATION_CLASS_REGISTRY.filter(
    (e) => (probes[e.className]?.domCount || 0) > 0
  ).length;
  const heavyTotalCount = ANIMATION_CLASS_REGISTRY.filter(
    (e) => e.compositorCost !== 'gpu'
  ).length;
  const heavyActiveCount = ANIMATION_CLASS_REGISTRY.filter(
    (e) => e.compositorCost !== 'gpu' && !isAnimationClassDisabled(settings, e.className, e.groupKey)
  ).length;
  const promotedLayersCount = Object.values(probes).filter(
    (p) => p.computedWillChange !== 'auto' && p.computedDisplay !== 'none'
  ).length;

  const handleToggleClass = (entry: AnimationClassMeta) => {
    const currentlyDisabled = isAnimationClassDisabled(settings, entry.className, entry.groupKey);
    updateSettings(buildToggleAnimationClassSettings(settings, entry.className, !currentlyDisabled));
  };

  const handleManualReverify = () => {
    setIsProbing(true);
    runLiveVerification();
    window.setTimeout(() => setIsProbing(false), 300);
  };

  const overrideSourceLabel = (entry: AnimationClassMeta): string => {
    if (settings.removeAnimation) return 'Disabled by Global Remove All (html.np-no-animations)';
    if (settings.removedAnimations?.[entry.groupKey]) {
      return `Disabled by Group Toggle (html.${GROUP_ROOT_CLASS[entry.groupKey]})`;
    }
    if (settings.disabledAnimationClasses?.[entry.className]) {
      return 'Disabled individually by CSS Class Override';
    }
    if (probes[entry.className]?.verdict === 'os-suppressed') {
      return 'Enabled in shop, suppressed in computed CSS';
    }
    return osReducedMotion
      ? 'Enabled & Active (OS reduced-motion overridden)'
      : 'Enabled & Active in Storefront CSS';
  };

  const fpsColorClass =
    perf.fps >= 50
      ? 'text-emerald-700 dark:text-emerald-400'
      : perf.fps >= 35
      ? 'text-amber-600 dark:text-amber-400'
      : 'text-rose-600 dark:text-rose-400';

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/65 p-2 sm:p-5"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="anim-debug-console-title"
      data-testid="animation-debug-console-modal"
    >
      {/* Hidden Real-Time CSSOM Probe Container (visibility: hidden preserves computed animation properties) */}
      <div
        ref={probeHostRef}
        data-anim-probe-host="true"
        aria-hidden="true"
        className="fixed -left-[9999px] -top-[9999px] w-12 h-6 pointer-events-none invisible"
      >
        {ANIMATION_CLASS_REGISTRY.map((entry) => (
          <div
            key={entry.className}
            data-probe-class={entry.className}
            className={entry.className}
          />
        ))}
      </div>

      <div
        className="w-full max-w-5xl h-[92dvh] sm:h-[88dvh] bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar (pinned) */}
        <header className="px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2
              id="anim-debug-console-title"
              className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white truncate"
            >
              Animation Debugging Console
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              Inspect every CSS animation class, toggle individually, and verify live state &amp; frame performance
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleManualReverify}
              data-testid="anim-debug-reverify-btn"
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isProbing ? 'animate-spin' : ''}`} />
              <span>Re-verify</span>
            </button>

            {disabledCount > 0 ? (
              <button
                type="button"
                onClick={() => updateSettings(buildAllAnimationsRemoved(false))}
                data-testid="anim-debug-enable-all-btn"
                className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <Power className="w-3.5 h-3.5" />
                <span>Enable All</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => updateSettings(buildAllAnimationsRemoved(true))}
                data-testid="anim-debug-disable-all-btn"
                className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                <Ban className="w-3.5 h-3.5" />
                <span>Disable All</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Animation Debugging Console"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer shrink-0 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Unified Scrollable Body (telemetry + filters + class list all scroll smoothly together) */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y">
        {/* Real-Time State & Frame Performance Telemetry Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
          <div className="px-4 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Active CSS Classes
            </div>
            <div className="mt-0.5 text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-white" data-testid="anim-debug-active-count">
              {activeCount} / {totalCount}
              <span className="ml-2 text-[11px] font-sans font-normal text-slate-500 dark:text-slate-400">
                ({disabledCount} off)
              </span>
            </div>
          </div>

          <div className="px-4 py-2.5">
            <div className="flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <Gauge className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>Frame Rate &amp; Budget</span>
            </div>
            <div className={`mt-0.5 text-sm font-mono font-bold tabular-nums ${fpsColorClass}`} data-testid="anim-debug-fps">
              {perf.fps} FPS
              <span className="ml-2 text-[11px] font-normal text-slate-500 dark:text-slate-400">
                {perf.avgFrameMs}ms avg · {perf.droppedFrames} drop
              </span>
            </div>
          </div>

          <div className="px-4 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              GPU Layers &amp; WAAPI
            </div>
            <div className="mt-0.5 text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-white" data-testid="anim-debug-gpu-layers">
              {promotedLayersCount} layers
              <span className="ml-2 text-[11px] font-sans font-normal text-slate-500 dark:text-slate-400">
                {runningWaapiCount} WAAPI active
              </span>
            </div>
          </div>

          <div className="px-4 py-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Paint / Shadow Cost
            </div>
            <div className="mt-0.5 text-sm font-mono font-bold tabular-nums text-slate-900 dark:text-white">
              {heavyActiveCount} / {heavyTotalCount} heavy
              <span className="ml-2 text-[11px] font-sans font-normal text-slate-500 dark:text-slate-400">
                {mountedCount} in DOM
              </span>
            </div>
          </div>

          <div className="px-4 py-2.5 col-span-2 lg:col-span-1">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              OS Reduced Motion
            </div>
            <div className="mt-0.5 text-sm font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
              {osReducedMotion ? 'reduce (overridden)' : 'no-preference'}
              {lastVerifiedAt && (
                <span className="ml-2 text-[11px] font-sans font-normal text-slate-500 dark:text-slate-400">
                  {lastVerifiedAt}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Active Root <html> Override Classes Line */}
        <div className="px-4 sm:px-6 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="font-semibold text-slate-600 dark:text-slate-300 shrink-0">
              Root &lt;html&gt; overrides:
            </span>
            <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300 break-all" data-testid="anim-debug-root-flags">
              {rootFlags.length > 0 ? rootFlags.join(' · ') : 'none'}
            </span>
          </div>
          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
            Worst frame: {perf.maxFrameMs}ms
          </span>
        </div>

        {/* Search & Filter Controls */}
        <div className="px-4 sm:px-6 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center gap-2.5 bg-slate-50/40 dark:bg-slate-900">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by CSS class (.shop-name-frame-glow), property, or component..."
              data-testid="anim-debug-search"
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/25 focus:border-emerald-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div ref={statusTabsNavRef} className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 overflow-x-auto max-w-full [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {(
                [
                  { id: 'all', label: `All (${totalCount})` },
                  { id: 'active', label: `Active (${activeCount})` },
                  { id: 'disabled', label: `Off (${disabledCount})` },
                  { id: 'mounted', label: `In DOM (${mountedCount})` },
                  { id: 'heavy', label: `Paint/Shadow (${heavyTotalCount})` }
                ] as const
              ).map((tab) => {
                const selected = statusFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-cat-active={selected ? 'true' : undefined}
                    onClick={() => setStatusFilter(tab.id)}
                    data-testid={`anim-debug-filter-${tab.id}`}
                    className={`px-2.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                      selected
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value as AnimationKey | 'all')}
              aria-label="Filter by animation group"
              data-testid="anim-debug-group-select"
              className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-600/25"
            >
              <option value="all">All 12 Groups</option>
              {ANIMATION_OPTIONS.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* High-Density Animation Class List */}
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {rows.length === 0 ? (
            <div className="px-6 py-12 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                No animation classes match your current filter
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Clear the search query or reset the status/group filter to view all {totalCount} registered classes.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('all');
                  setGroupFilter('all');
                }}
                className="px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            rows.map((entry) => {
              const disabled = isAnimationClassDisabled(settings, entry.className, entry.groupKey);
              const probe = probes[entry.className];
              const isExpanded = expandedClass === entry.className;
              const verdict: LiveVerdict = probe?.verdict || (disabled ? 'stopped' : 'active');
              const costMeta = COST_META[entry.compositorCost];

              const computedSummary = !probe
                ? 'probing…'
                : entry.kind === 'keyframe'
                ? probe.computedDisplay === 'none'
                  ? 'display: none · animation: none'
                  : probe.computedAnimationName === 'none'
                  ? `animation: none · will-change: ${probe.computedWillChange}`
                  : `${probe.computedAnimationName} (${probe.computedDuration}) · will-change: ${probe.computedWillChange}`
                : entry.kind === 'transition'
                ? probe.computedTransition === 'none'
                  ? `transition: none · will-change: ${probe.computedWillChange}`
                  : `${probe.computedTransition} · will-change: ${probe.computedWillChange}`
                : disabled
                ? `auto-mix disabled · will-change: ${probe.computedWillChange}`
                : probe.computedTransition === 'none'
                ? 'transition: none'
                : `smooth mix 1250ms · will-change: ${probe.computedWillChange}`;

              return (
                <div
                  key={entry.className}
                  data-testid={`anim-debug-row-${entry.className}`}
                  className="bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="px-4 sm:px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    {/* Column 1: Class Selector + Clean Metadata */}
                    <button
                      type="button"
                      onClick={() => setExpandedClass(isExpanded ? null : entry.className)}
                      className="flex items-start gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                      aria-expanded={isExpanded}
                    >
                      <span className="mt-0.5 text-slate-400 shrink-0">
                        {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <code className="text-xs sm:text-[13px] font-mono font-bold text-slate-900 dark:text-white break-all">
                            .{entry.className}
                            {entry.pseudoElement ? entry.pseudoElement : ''}
                          </code>
                          <span className={`font-mono text-[11px] font-semibold ${costMeta.toneClass}`}>
                            {costMeta.label}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {entry.components.join(', ')}
                            <span className="mx-1.5" aria-hidden="true">·</span>
                            {GROUP_TITLE_BY_KEY[entry.groupKey]}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300 leading-snug">
                          {entry.description}
                        </p>
                      </div>
                    </button>

                    {/* Column 2: Real-Time Computed State & Compositor Readout */}
                    <div className="flex items-center justify-between sm:justify-end gap-4 pl-6 sm:pl-0 shrink-0">
                      <div className="text-left sm:text-right min-w-0">
                        <div className="flex items-center sm:justify-end gap-1.5 text-xs font-semibold">
                          {verdict === 'active' ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                              <span className="text-emerald-700 dark:text-emerald-400" data-testid={`anim-debug-verdict-${entry.className}`}>
                                Verified Active
                              </span>
                            </>
                          ) : verdict === 'os-suppressed' ? (
                            <>
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
                              <span className="text-rose-700 dark:text-rose-400" data-testid={`anim-debug-verdict-${entry.className}`}>
                                CSS Suppressed
                              </span>
                            </>
                          ) : (
                            <>
                              <Ban className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                              <span className="text-amber-700 dark:text-amber-400" data-testid={`anim-debug-verdict-${entry.className}`}>
                                Verified Off
                              </span>
                            </>
                          )}
                          <span className="text-slate-400" aria-hidden="true">·</span>
                          <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                            DOM {probe?.domCount ?? 0}
                          </span>
                        </div>
                        <div
                          className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 truncate max-w-[240px] sm:max-w-[290px]"
                          title={computedSummary}
                          data-testid={`anim-debug-computed-${entry.className}`}
                        >
                          {computedSummary}
                        </div>
                      </div>

                      {/* Column 3: Individual Toggle Switch (ON = Active, OFF = Stopped) */}
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="w-6 text-right font-mono text-[11px] font-bold tabular-nums text-slate-600 dark:text-slate-300">
                          {disabled ? 'OFF' : 'ON'}
                        </span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={!disabled}
                          aria-label={`Toggle .${entry.className} animation`}
                          data-testid={`anim-debug-toggle-${entry.className}`}
                          onClick={() => handleToggleClass(entry)}
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                            !disabled
                              ? 'bg-emerald-600 border-emerald-600'
                              : 'bg-slate-300 dark:bg-slate-700 border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                              !disabled ? 'translate-x-5.5' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Expanded Real-Time CSSOM Inspector & Live Specimen */}
                  {isExpanded && (
                    <div className="px-4 sm:px-6 pb-3.5 pt-2 pl-10 sm:pl-12 border-t border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                      <div className="space-y-1 min-w-0 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        <div>
                          <span className="text-slate-400">selector: </span>
                          <span>{entry.targetSelector}</span>
                          <span className="mx-2 text-slate-400">·</span>
                          <span className="text-slate-400">keyframe: </span>
                          <span>{entry.keyframeName}</span>
                        </div>
                        <div>
                          <span className="text-slate-400">props: </span>
                          <span>{entry.animatedProps}</span>
                          <span className="mx-2 text-slate-400">·</span>
                          <span className="text-slate-400">pipeline: </span>
                          <span className={costMeta.toneClass}>{costMeta.label}</span>
                        </div>
                        <div>
                          <span className="text-slate-400">override: </span>
                          <span className="font-sans font-medium">{overrideSourceLabel(entry)}</span>
                        </div>
                        {probe && (
                          <div>
                            <span className="text-slate-400">live CSSOM: </span>
                            <span>
                              anim={probe.computedAnimationName}, dur={probe.computedDuration}, state={probe.computedPlayState}, will-change={probe.computedWillChange}, transition={probe.computedTransition}, display={probe.computedDisplay}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Live Visual Specimen exercising the exact CSS class */}
                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          Live specimen:
                        </span>
                        <div className="relative w-24 h-8 rounded-lg bg-slate-900 border border-slate-700 flex items-center justify-center overflow-hidden px-2">
                          <span className={`${entry.className} text-[10px] font-bold text-white truncate`}>
                            {entry.className.startsWith('np-gold') ? 'GOLD' : 'LIVE'}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
