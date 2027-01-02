import type { AnimationKey, StoreSettings } from '../types/store';
import {
  ANIMATION_CLASS_REGISTRY,
  ANIMATION_KEYS,
  GROUP_ROOT_CLASS,
  buildAnimationOverrideCss,
  isAnimationClassDisabled,
  type AnimationClassMeta
} from './animations';

export type AnimationSettingsSnapshot = Pick<
  StoreSettings,
  'removeAnimation' | 'removedAnimations' | 'disabledAnimationClasses'
>;

interface CanonicalCssRule {
  animation?: string;
  animationName?: string;
  animationTimingFunction?: string;
  animationIterationCount?: string;
  preservePerElementTiming?: boolean;
  transition?: string;
  willChange?: string;
  restoreDisplay?: string;
}

/**
 * Exact canonical CSS definitions from src/index.css for every registered animation class.
 * Used by the hidden 24/7 Smart Animation Guardian to self-heal CSSOM suppression if any
 * external stylesheet, media query, extension, or inline override disables an active class.
 */
const CANONICAL_CSS_BY_CLASS: Record<string, CanonicalCssRule> = {
  // 1. Shop Name Board
  'shop-name-frame-glow': { animation: 'shopNameFrameGlow 8s ease-in-out infinite' },
  'shop-name-aura-pulse': { animation: 'shopNameAuraPulse 8s linear infinite' },
  'shop-name-board-blink': { animation: 'shopNameBoardBlink 8s ease-in-out infinite', restoreDisplay: 'block' },
  'shop-name-shimmer': { animation: 'shopNameShimmer 4.8s ease-in-out infinite', willChange: 'transform', restoreDisplay: 'block' },
  'shop-name-marquee-track': {
    animation: 'shopNameGlide 13s linear -5.2s infinite',
    willChange: 'transform',
    restoreDisplay: 'inline-block'
  },
  'shop-name-marquee-track--drawer': {
    animation: 'shopNameGlide 11s linear -4.2s infinite',
    willChange: 'transform',
    restoreDisplay: 'inline-block'
  },
  'shop-name-text-glow': { animation: 'shopNameTextGlow 8s ease-in-out infinite', restoreDisplay: 'inline-block' },

  // 2. Welcome Screen
  'np-gold-text': { animation: 'npGoldShine 4.5s linear infinite' },
  'np-brand-word-1': { animation: 'npBrandWordIn 0.55s cubic-bezier(0.22, 1, 0.36, 1) both' },
  'np-brand-word-2': { animation: 'npBrandWordIn 0.55s cubic-bezier(0.22, 1, 0.36, 1) 0.1s both' },
  'np-brand-aura': { animation: 'npBrandAuraBreathe 6s ease-in-out infinite', willChange: 'transform, opacity, filter' },
  'np-brand-text-glow': { animation: 'npBrandTextNeonGlow 6s ease-in-out infinite', willChange: 'filter' },
  'np-crown-neon': { animation: 'npBrandCrownBreathe 6s ease-in-out infinite', willChange: 'transform, filter' },
  'np-crown-halo': { animation: 'npCrownHaloPulse 6s ease-in-out infinite', willChange: 'transform, opacity, filter', restoreDisplay: 'block' },
  'np-swoosh-neon': { animation: 'npSwooshAuraBreathe 6s ease-in-out infinite', willChange: 'transform, filter' },
  'np-swoosh-halo': { animation: 'npSwooshBarGlow 6s ease-in-out infinite', willChange: 'transform, opacity, filter', restoreDisplay: 'block' },
  'np-enter-zoom-blink': { animation: 'npEnterZoomBlink 3.2s ease-in-out infinite', willChange: 'transform, filter' },
  'np-enter-ring': { animation: 'npEnterRing 3.2s ease-in-out infinite', willChange: 'transform, opacity', restoreDisplay: 'block' },
  'np-enter-sheen': { animation: 'npEnterSweep 3.2s ease-in-out infinite', willChange: 'transform, opacity', restoreDisplay: 'block' },
  'np-chevron-nudge': { animation: 'npChevronNudge 3.2s ease-in-out infinite', willChange: 'transform' },
  'np-accent-left': { animation: 'npAccentPulseLeft 3.2s ease-in-out infinite', willChange: 'transform, opacity' },
  'np-accent-right': { animation: 'npAccentPulseRight 3.2s ease-in-out infinite', willChange: 'transform, opacity' },

  // 3. Sale Board & Ambience
  'sale-board': { animation: 'sale-glow 2.4s ease-in-out infinite' },
  'sale-pop': { animation: 'sale-pop 1.8s ease-in-out infinite' },
  'sale-sheen': { animation: 'sale-sheen 3.6s ease-in-out infinite', restoreDisplay: 'block' },
  'sale-star': { animation: 'sale-twinkle 2.2s ease-in-out infinite', restoreDisplay: 'block' },
  'sale-arrow': { animation: 'sale-nudge 1s ease-in-out infinite' },
  'sale-cta': { animation: 'sale-bounce 2s ease-in-out infinite' },
  'sale-amb-tint': { animation: 'sale-amb-shift 9s ease-in-out infinite' },
  'sale-amb-chip': {
    animation: 'sale-amb-rise 24s linear infinite',
    animationName: 'sale-amb-rise',
    animationTimingFunction: 'linear',
    animationIterationCount: 'infinite',
    preservePerElementTiming: true,
    willChange: 'transform, opacity',
    restoreDisplay: 'block'
  },

  // 4. Cart Pulse & AI Assistant
  'cart-icon-pulse': { animation: 'cartIconPulse 850ms cubic-bezier(0.22, 1, 0.36, 1) forwards', willChange: 'transform' },
  'cart-icon-pulse-ring': { animation: 'cartRingPulse 900ms cubic-bezier(0.22, 1, 0.36, 1) forwards', willChange: 'transform, opacity', restoreDisplay: 'block' },
  'cart-badge-pop': { animation: 'cartBadgePop 650ms cubic-bezier(0.22, 1, 0.36, 1) forwards', willChange: 'transform' },
  'npai-launch': { animation: 'npaiRing 2.8s ease-out infinite', restoreDisplay: 'flex' },
  'npai-in': { animation: 'npaiIn 0.22s ease-out both' },

  // 5. Order Success Celebration
  'np-order-seal-pop': { animation: 'npOrderSealPop 480ms cubic-bezier(0.22, 1, 0.36, 1) both', willChange: 'transform, opacity' },
  'np-order-check-draw': { animation: 'npOrderCheckDraw 360ms cubic-bezier(0.22, 1, 0.36, 1) 180ms forwards' },
  'np-order-ring-expand': { animation: 'npOrderRingExpand 850ms cubic-bezier(0.16, 1, 0.3, 1) 100ms both', willChange: 'transform, opacity', restoreDisplay: 'block' },
  'np-order-confetti': { animation: 'npOrderConfetti 860ms cubic-bezier(0.16, 1, 0.3, 1) both', willChange: 'transform, opacity', restoreDisplay: 'block' },
  'np-order-card-rise': { animation: 'npOrderCardRise 320ms cubic-bezier(0.16, 1, 0.3, 1) 120ms both', willChange: 'transform, opacity' },

  // 6. Fly-to-Bag & Bag Bounce
  'np-fly-bag-token': { animation: 'npFlyToBagArc 560ms cubic-bezier(0.22, 1, 0.36, 1) forwards', willChange: 'transform, opacity', restoreDisplay: 'block' },
  'np-bag-land-ring': { animation: 'npBagLandRing 460ms cubic-bezier(0.16, 1, 0.3, 1) both', willChange: 'transform, opacity', restoreDisplay: 'block' },
  'np-bag-land-bounce': { animation: 'npBagLandBounce 560ms cubic-bezier(0.22, 1, 0.36, 1) both', willChange: 'transform' },
  'np-bag-icon-squish': { animation: 'npBagIconSquish 560ms cubic-bezier(0.22, 1, 0.36, 1) both', willChange: 'transform' },
  'np-add-bag-liquid-bounce': { animation: 'npAddBagLiquidBounce 600ms cubic-bezier(0.22, 1, 0.36, 1) both', willChange: 'transform' },
  'np-add-bag-liquid-sheen': { animation: 'npAddBagLiquidSheen 560ms cubic-bezier(0.16, 1, 0.3, 1) both', willChange: 'transform, opacity', restoreDisplay: 'block' },
  'np-add-bag-icon-liquid': { animation: 'npAddBagIconLiquid 540ms cubic-bezier(0.22, 1, 0.36, 1) both', willChange: 'transform, opacity' },

  // 7. Favourite Heart Pop
  'np-heart-pop': { animation: 'npHeartPop 420ms cubic-bezier(0.22, 1, 0.36, 1) both', willChange: 'transform' },
  'np-heart-burst-ring': { animation: 'npHeartBurstRing 520ms cubic-bezier(0.16, 1, 0.3, 1) both', willChange: 'transform, opacity', restoreDisplay: 'block' },
  'np-heart-burst-dot': { animation: 'npHeartBurstDot 560ms cubic-bezier(0.16, 1, 0.3, 1) both', willChange: 'transform, opacity', restoreDisplay: 'block' },

  // 8. Category & Tab Motion
  'np-cat-active-bar': { animation: 'npCatBarIn 220ms cubic-bezier(0.16, 1, 0.3, 1) both', willChange: 'transform, opacity' },
  'np-cat-sticker-pop': { animation: 'npCatStickerPop 320ms cubic-bezier(0.22, 1, 0.36, 1) both', willChange: 'transform' },
  'np-subcat-slider': { transition: 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1), width 220ms cubic-bezier(0.16, 1, 0.3, 1)' },
  'subcat-slide-left': { animation: 'subcatSlideInLeft 220ms cubic-bezier(0.2, 0.8, 0.25, 1) forwards', willChange: 'transform, opacity' },
  'subcat-slide-right': { animation: 'subcatSlideInRight 220ms cubic-bezier(0.2, 0.8, 0.25, 1) forwards', willChange: 'transform, opacity' },

  // 9. Card Reveal & Sale Shimmer
  'np-card-reveal': { animation: 'npCardReveal 240ms cubic-bezier(0.16, 1, 0.3, 1) backwards' },
  'np-badge-shimmer': { animation: 'npBadgeShimmer 3.4s ease-in-out infinite', willChange: 'transform, opacity', restoreDisplay: 'block' },

  // 10. Live Delivery Tracker Pulse
  'np-delivery-stream': { animation: 'npDeliveryStream 1.8s linear infinite', willChange: 'transform', restoreDisplay: 'block' },
  'np-delivery-dot-pulse': { animation: 'npDeliveryDotPulse 1.7s ease-in-out infinite', willChange: 'transform, opacity', restoreDisplay: 'block' },
  'np-delivery-icon-truck': { animation: 'npDeliveryTruckCruise 1.5s ease-in-out infinite', willChange: 'transform' },
  'np-delivery-icon-live': { animation: 'npDeliveryIconLive 2s ease-in-out infinite', willChange: 'transform, opacity' },

  // 11. Page & Card Transitions
  'animate-in': { animation: 'npTwEnter var(--tw-duration, 180ms) cubic-bezier(0.16, 1, 0.3, 1) both', willChange: 'transform, opacity' },
  'edit-modal-spring-in': { animation: 'editModalSpringIn 260ms cubic-bezier(0.22, 1, 0.36, 1) both', willChange: 'transform, opacity' },
  'edit-save-orb': { animation: 'editSaveOrbPop 520ms cubic-bezier(0.22, 1, 0.36, 1) both', willChange: 'transform, opacity' },
  'edit-save-check': { animation: 'editSaveCheckDraw 360ms cubic-bezier(0.22, 1, 0.36, 1) 210ms forwards' },
  'edit-save-ring-1': { animation: 'editSaveRingExpand 920ms cubic-bezier(0.16, 1, 0.3, 1) 120ms both', willChange: 'transform, opacity', restoreDisplay: 'block' },
  'edit-save-ring-2': { animation: 'editSaveRingExpand 1040ms cubic-bezier(0.16, 1, 0.3, 1) 260ms both', willChange: 'transform, opacity', restoreDisplay: 'block' },
  'edit-save-sparkle': { animation: 'editSaveSparklePop 850ms cubic-bezier(0.22, 1, 0.36, 1) both', willChange: 'transform, opacity', restoreDisplay: 'block' },
  'edit-save-chip': { animation: 'editSaveChipUp 380ms cubic-bezier(0.22, 1, 0.36, 1) 220ms both', willChange: 'transform, opacity' },
  'edit-save-sweep': { animation: 'editSaveSweepFill 960ms cubic-bezier(0.22, 1, 0.36, 1) 80ms both', willChange: 'transform' },
  'owner-card-saved-flash': { animation: 'ownerCardSavedGlow 1.55s cubic-bezier(0.22, 1, 0.36, 1) both', willChange: 'transform' },
  'owner-card-sheen': { animation: 'ownerCardSheen 900ms cubic-bezier(0.22, 1, 0.36, 1) 100ms both', willChange: 'transform, opacity', restoreDisplay: 'block' },
  'np-home-theme-img': { animation: 'theme-fade 600ms ease both' },

  // 12. Product Auto-Mix
  'np-product-autoflip': { transition: 'opacity 1250ms cubic-bezier(0.4, 0, 0.2, 1), transform 1250ms cubic-bezier(0.4, 0, 0.2, 1)' }
};

const HEAL_STYLE_ID = 'np-anim-guardian-heal';
const OVERRIDE_STYLE_ID = 'np-anim-debug-overrides';
const WATCHDOG_INTERVAL_MS = 4000;

const INFINITE_CLASS_SET = new Set<string>(
  ANIMATION_CLASS_REGISTRY.filter((entry) => {
    const rule = CANONICAL_CSS_BY_CLASS[entry.className];
    return Boolean(rule?.animation?.includes('infinite'));
  }).map((entry) => entry.className)
);

const buildHealRuleForEntry = (
  entry: AnimationClassMeta,
  forceRestoreDisplay: boolean
): string | null => {
  const canonical = CANONICAL_CSS_BY_CLASS[entry.className];
  if (!canonical) return null;

  const groupRootClass = GROUP_ROOT_CLASS[entry.groupKey];
  const sel = `:root:not(.np-no-animations):not(.${groupRootClass}) body ${entry.targetSelector}`;
  const decls: string[] = [];

  if (entry.kind === 'keyframe' && canonical.animation) {
    if (canonical.preservePerElementTiming && canonical.animationName) {
      decls.push(`animation-name: ${canonical.animationName} !important`);
      decls.push(`animation-timing-function: ${canonical.animationTimingFunction || 'linear'} !important`);
      decls.push(`animation-iteration-count: ${canonical.animationIterationCount || 'infinite'} !important`);
      decls.push(`animation-play-state: running !important`);
    } else {
      decls.push(`animation: ${canonical.animation} !important`);
    }
    if (canonical.willChange) {
      decls.push(`will-change: ${canonical.willChange} !important`);
    }
    if (forceRestoreDisplay && canonical.restoreDisplay) {
      decls.push(`display: ${canonical.restoreDisplay} !important`);
    }
  } else if ((entry.kind === 'transition' || entry.kind === 'js-3d') && canonical.transition) {
    decls.push(`transition: ${canonical.transition} !important`);
    if (forceRestoreDisplay) {
      decls.push(`display: block !important`);
    }
  }

  if (decls.length === 0) return null;
  return `${sel} { ${decls.join('; ')}; }`;
};

const isElementSuppressed = (
  el: HTMLElement,
  entry: AnimationClassMeta
): { suppressed: boolean; displayNone: boolean } => {
  try {
    const cs = window.getComputedStyle(el, entry.pseudoElement || null);
    const displayNone = cs.display === 'none';

    if (entry.kind === 'keyframe') {
      const animName = (cs.animationName || 'none').trim();
      const missingAnim = animName === 'none' || animName === '';
      const pausedUnexpectedly =
        INFINITE_CLASS_SET.has(entry.className) &&
        cs.animationPlayState === 'paused' &&
        !el.matches(':active') &&
        !el.closest('.shop-name-marquee-viewport:hover');
      return {
        suppressed: displayNone || missingAnim || pausedUnexpectedly,
        displayNone
      };
    }

    const tp = cs.transitionProperty || 'none';
    const td = cs.transitionDuration || '0s';
    const transMissing = tp === 'none' || td === '0s';
    if (entry.kind === 'transition') {
      return { suppressed: displayNone || transMissing, displayNone };
    }
    // js-3d (np-product-autoflip)
    return { suppressed: transMissing, displayNone: false };
  } catch {
    return { suppressed: false, displayNone: false };
  }
};

export interface HiddenAnimationGuardianController {
  checkNow: () => string[];
  syncSettings: (nextSettings: AnimationSettingsSnapshot) => void;
  destroy: () => void;
}

export interface HiddenAnimationGuardianDiagnostics {
  active: boolean;
  lastCheckAt: string | null;
  totalSweeps: number;
  totalHeals: number;
  healedClasses: string[];
  checkNow: () => string[];
}

export const installHiddenAnimationGuardian = (
  getSettings: () => AnimationSettingsSnapshot
): HiddenAnimationGuardianController => {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return {
      checkNow: () => [],
      syncSettings: () => {},
      destroy: () => {}
    };
  }

  let destroyed = false;
  let latestSettings: AnimationSettingsSnapshot = getSettings();
  let healedSet = new Map<string, { restoreDisplay: boolean }>();
  let totalSweeps = 0;
  let totalHeals = 0;
  let scheduledRaf = 0;
  let isApplyingOwnDom = false;

  const updateGlobalDiagnostics = (lastCheckAt: string, healedList: string[]) => {
    try {
      const diag: HiddenAnimationGuardianDiagnostics = {
        active: !destroyed,
        lastCheckAt,
        totalSweeps,
        totalHeals,
        healedClasses: healedList,
        checkNow: () => runSweep(true)
      };
      (window as unknown as Record<string, unknown>).__npAnimGuardian = diag;
    } catch {
      // ignore read-only window edge cases
    }
  };

  /**
   * Step 1: Ensure root <html> classes and #np-anim-debug-overrides match the live StoreSettings
   * so stale disable flags can never silently suppress enabled animations.
   */
  const reconcileRootAndOverrides = (settings: AnimationSettingsSnapshot) => {
    const root = document.documentElement.classList;
    const allRemoved = Boolean(settings.removeAnimation);
    const removedMap = settings.removedAnimations || {};

    if (root.contains('np-no-animations') !== allRemoved) {
      root.toggle('np-no-animations', allRemoved);
    }

    for (const key of ANIMATION_KEYS) {
      const cls = GROUP_ROOT_CLASS[key];
      const shouldSet = !allRemoved && Boolean(removedMap[key]);
      if (root.contains(cls) !== shouldSet) {
        root.toggle(cls, shouldSet);
      }
    }

    const expectedCss = buildAnimationOverrideCss(settings);
    const existingStyle = document.getElementById(OVERRIDE_STYLE_ID) as HTMLStyleElement | null;
    if (expectedCss) {
      if (!existingStyle) {
        const el = document.createElement('style');
        el.id = OVERRIDE_STYLE_ID;
        el.textContent = expectedCss;
        document.head.appendChild(el);
      } else if (existingStyle.textContent !== expectedCss) {
        existingStyle.textContent = expectedCss;
      }
    } else if (existingStyle) {
      existingStyle.remove();
    }
  };

  /**
   * Step 2: Scrub accidental inline CSS suppression from live DOM elements whose
   * animation classes are configured ON in storefront settings.
   */
  const scrubInlineSuppressions = (entry: AnimationClassMeta): boolean => {
    let scrubbed = false;
    try {
      const nodes = document.querySelectorAll<HTMLElement>(`.${CSS.escape(entry.className)}`);
      nodes.forEach((el) => {
        if (
          el.hasAttribute('data-probe-class') ||
          el.closest('[data-anim-probe-host="true"]') ||
          el.closest('[data-anim-guardian-host="true"]') ||
          el.closest('[data-pinch-active="true"]')
        ) {
          return;
        }

        if (entry.kind === 'keyframe') {
          if (el.style.animation === 'none' || el.style.animationName === 'none') {
            el.style.removeProperty('animation');
            el.style.removeProperty('animation-name');
            scrubbed = true;
          }
          if (
            INFINITE_CLASS_SET.has(entry.className) &&
            el.style.animationPlayState === 'paused' &&
            !el.matches(':active')
          ) {
            el.style.removeProperty('animation-play-state');
            scrubbed = true;
          }
          if (INFINITE_CLASS_SET.has(entry.className) && el.style.willChange === 'auto') {
            el.style.removeProperty('will-change');
            delete el.dataset.npWillChangeCleared;
            scrubbed = true;
          }
        } else {
          if (el.style.transition === 'none' || el.style.transitionDuration === '0s') {
            el.style.removeProperty('transition');
            el.style.removeProperty('transition-duration');
            scrubbed = true;
          }
        }
      });
    } catch {
      // ignore selector edge errors
    }
    return scrubbed;
  };

  /**
   * Step 3: Write/update high-specificity recovery stylesheet for any enabled class
   * that CSSOM still evaluates as suppressed.
   */
  const applyHealStylesheet = () => {
    const existing = document.getElementById(HEAL_STYLE_ID) as HTMLStyleElement | null;
    if (healedSet.size === 0) {
      if (existing) existing.remove();
      return;
    }

    const rules: string[] = [];
    for (const entry of ANIMATION_CLASS_REGISTRY) {
      const healInfo = healedSet.get(entry.className);
      if (!healInfo) continue;
      const rule = buildHealRuleForEntry(entry, healInfo.restoreDisplay);
      if (rule) rules.push(rule);
    }

    const cssText = rules.join('\n');
    if (!cssText) {
      if (existing) existing.remove();
      return;
    }

    if (!existing) {
      const styleEl = document.createElement('style');
      styleEl.id = HEAL_STYLE_ID;
      styleEl.setAttribute('data-np-guardian', 'true');
      styleEl.textContent = cssText;
      document.head.appendChild(styleEl);
    } else {
      // Move to tail of <head> if another style node was appended after us
      if (document.head.lastElementChild !== existing) {
        document.head.appendChild(existing);
      }
      if (existing.textContent !== cssText) {
        existing.textContent = cssText;
      }
    }
  };

  /**
   * Core self-healing sweep: inspects live DOM & synchronous off-screen probes for every
   * enabled class and automatically restores any suppressed animation.
   */
  const runSweep = (force = false): string[] => {
    if (destroyed || !document.body || !document.head) return [];
    if (!force && document.hidden) return [];

    isApplyingOwnDom = true;
    const newlyHealed: string[] = [];

    try {
      const settings = latestSettings;
      reconcileRootAndOverrides(settings);

      // Drop heals for classes the owner intentionally turned OFF
      for (const className of Array.from(healedSet.keys())) {
        const entry = ANIMATION_CLASS_REGISTRY.find((e) => e.className === className);
        if (!entry || isAnimationClassDisabled(settings, entry.className, entry.groupKey)) {
          healedSet.delete(className);
        }
      }

      // Create an ephemeral off-screen probe host only during this synchronous read
      // so we never pollute live DOM counts or run background WAAPI animations when idle.
      const probeHost = document.createElement('div');
      probeHost.setAttribute('data-anim-guardian-host', 'true');
      probeHost.setAttribute('aria-hidden', 'true');
      probeHost.style.cssText =
        'position:fixed;left:-9999px;top:-9999px;width:48px;height:24px;visibility:hidden;pointer-events:none;';

      const probeByClass = new Map<string, HTMLElement>();
      const enabledEntries: AnimationClassMeta[] = [];

      for (const entry of ANIMATION_CLASS_REGISTRY) {
        if (isAnimationClassDisabled(settings, entry.className, entry.groupKey)) continue;
        enabledEntries.push(entry);

        // Prefer verifying against a live non-probe element if mounted cleanly
        let liveEl: HTMLElement | null = null;
        try {
          const matches = document.querySelectorAll<HTMLElement>(`.${CSS.escape(entry.className)}`);
          for (const el of matches) {
            if (
              el.hasAttribute('data-probe-class') ||
              el.closest('[data-anim-probe-host="true"]') ||
              el.closest('[data-anim-guardian-host="true"]') ||
              el.closest('[data-pinch-active="true"]')
            ) {
              continue;
            }
            liveEl = el;
            break;
          }
        } catch {
          liveEl = null;
        }

        if (liveEl) {
          probeByClass.set(entry.className, liveEl);
        } else {
          const el = document.createElement('div');
          el.setAttribute('data-probe-class', entry.className);
          el.className = entry.className;
          probeHost.appendChild(el);
          probeByClass.set(entry.className, el);
        }
      }

      if (probeHost.childElementCount > 0) {
        document.body.appendChild(probeHost);
      }

      try {
        for (const entry of enabledEntries) {
          scrubInlineSuppressions(entry);
          const targetEl = probeByClass.get(entry.className);
          if (!targetEl) continue;

          const status = isElementSuppressed(targetEl, entry);
          if (status.suppressed) {
            const prev = healedSet.get(entry.className);
            const restoreDisplay = Boolean(status.displayNone || prev?.restoreDisplay);
            if (!prev || prev.restoreDisplay !== restoreDisplay) {
              healedSet.set(entry.className, { restoreDisplay });
              newlyHealed.push(entry.className);
            }
          }
        }
      } finally {
        probeHost.remove();
      }

      applyHealStylesheet();

      totalSweeps += 1;
      if (newlyHealed.length > 0) {
        totalHeals += newlyHealed.length;
        window.dispatchEvent(
          new CustomEvent('np-anim-healed', { detail: { classes: newlyHealed } })
        );
      }

      const checkTime = new Date().toISOString();
      updateGlobalDiagnostics(checkTime, Array.from(healedSet.keys()));
      return newlyHealed;
    } finally {
      isApplyingOwnDom = false;
    }
  };

  const scheduleSweep = () => {
    if (destroyed || scheduledRaf) return;
    scheduledRaf = window.requestAnimationFrame(() => {
      scheduledRaf = 0;
      runSweep(false);
    });
  };

  // Run initial check immediately
  runSweep(true);

  // React to OS reduced-motion changes live
  let reducedMotionMq: MediaQueryList | null = null;
  const onReducedMotionChange = () => {
    runSweep(true);
  };
  try {
    reducedMotionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotionMq.addEventListener?.('change', onReducedMotionChange);
  } catch {
    reducedMotionMq = null;
  }

  // React to tab focus / visibility / bfcache restore
  const onVisibilityOrFocus = () => {
    if (!document.hidden) {
      runSweep(true);
    }
  };
  document.addEventListener('visibilitychange', onVisibilityOrFocus);
  window.addEventListener('focus', onVisibilityOrFocus);
  window.addEventListener('pageshow', onVisibilityOrFocus);

  // Watch <html> classes and <head> style mutations to catch external suppression immediately
  let rootHeadObserver: MutationObserver | null = null;
  if (typeof MutationObserver === 'function') {
    rootHeadObserver = new MutationObserver((mutations) => {
      if (isApplyingOwnDom) return;
      for (const m of mutations) {
        if (m.target === document.documentElement && m.attributeName === 'class') {
          scheduleSweep();
          return;
        }
        if (m.target === document.head) {
          scheduleSweep();
          return;
        }
      }
    });
    rootHeadObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class']
    });
    rootHeadObserver.observe(document.head, {
      childList: true,
      subtree: false
    });
  }

  // 24/7 lightweight background heartbeat monitor
  const intervalId = window.setInterval(() => {
    if (!document.hidden) {
      runSweep(false);
    }
  }, WATCHDOG_INTERVAL_MS);

  return {
    checkNow: () => runSweep(true),
    syncSettings: (nextSettings: AnimationSettingsSnapshot) => {
      latestSettings = nextSettings;
      if (!destroyed) {
        runSweep(true);
      }
    },
    destroy: () => {
      destroyed = true;
      window.clearInterval(intervalId);
      if (scheduledRaf) {
        window.cancelAnimationFrame(scheduledRaf);
        scheduledRaf = 0;
      }
      reducedMotionMq?.removeEventListener?.('change', onReducedMotionChange);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.removeEventListener('focus', onVisibilityOrFocus);
      window.removeEventListener('pageshow', onVisibilityOrFocus);
      rootHeadObserver?.disconnect();
      document.getElementById(HEAL_STYLE_ID)?.remove();
      try {
        delete (window as unknown as Record<string, unknown>).__npAnimGuardian;
      } catch {
        // ignore
      }
    }
  };
};
