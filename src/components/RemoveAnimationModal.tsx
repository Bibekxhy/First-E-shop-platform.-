import React, { useEffect } from 'react';
import {
  X,
  Sparkles,
  RotateCw,
  Type,
  Tag,
  ShoppingBag,
  Layers,
  Power,
  PartyPopper,
  Send,
  Heart,
  SlidersHorizontal,
  LayoutGrid,
  Truck
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { AnimationKey } from '../types/store';
import {
  ANIMATION_OPTIONS,
  isAnimationRemoved,
  countRemovedAnimations,
  buildNextAnimationSettings,
  buildAllAnimationsRemoved
} from '../utils/animations';

interface RemoveAnimationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenDebugConsole?: () => void;
}

const ICONS: Record<AnimationKey, React.ComponentType<{ className?: string }>> = {
  productAutoFlip: RotateCw,
  shopNameBoard: Type,
  welcomeScreen: Sparkles,
  saleEffects: Tag,
  cartAndAssistant: ShoppingBag,
  pageTransitions: Layers,
  orderCelebration: PartyPopper,
  flyToBag: Send,
  favouriteHeartPop: Heart,
  categoryTabSlide: SlidersHorizontal,
  productCardReveal: LayoutGrid,
  deliveryTrackerPulse: Truck
};

export const RemoveAnimationModal: React.FC<RemoveAnimationModalProps> = ({ isOpen, onClose, onOpenDebugConsole }) => {
  const { settings, updateSettings } = useStore();

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const totalCount = ANIMATION_OPTIONS.length;
  const removedCount = countRemovedAnimations(settings);
  const allRemoved = Boolean(settings.removeAnimation) || removedCount === totalCount;
  const anyRemoved = removedCount > 0;

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/60 p-3 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="remove-animation-modal-title"
      data-testid="remove-animation-modal"
    >
      <div
        className="w-full max-w-md max-h-[80vh] bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                anyRemoved
                  ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Sparkles className="w-4 h-4 stroke-[2.2]" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2
                  id="remove-animation-modal-title"
                  className="text-sm font-black text-slate-900 dark:text-white tracking-tight truncate"
                >
                  Remove Animation
                </h2>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[11px] font-black uppercase ${
                    anyRemoved
                      ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                      : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {allRemoved ? 'All Off' : anyRemoved ? `${removedCount}/${totalCount} Off` : 'Default On'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Turn an animation&apos;s remove button ON to stop it
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer shrink-0"
            aria-label="Close Remove Animation Box"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Master Quick Bar */}
        <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
            All Shop Animations
          </span>
          <div className="flex items-center gap-1.5">
            {anyRemoved && (
              <button
                type="button"
                data-testid="turn-off-remove-animation-btn"
                onClick={() => updateSettings(buildAllAnimationsRemoved(false))}
                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shadow-2xs"
              >
                <Power className="w-3 h-3" />
                <span>Turn Off Remove Animation</span>
              </button>
            )}
            {!allRemoved && (
              <button
                type="button"
                data-testid="remove-all-animations-btn"
                onClick={() => updateSettings(buildAllAnimationsRemoved(true))}
                className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-bold cursor-pointer shadow-2xs"
              >
                Remove All
              </button>
            )}
          </div>
        </div>

        {/* Individual Animations List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {ANIMATION_OPTIONS.map((opt) => {
            const Icon = ICONS[opt.key];
            const removed = isAnimationRemoved(settings, opt.key);
            return (
              <div
                key={opt.key}
                className="px-4 py-2.5 flex items-center justify-between gap-3 bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                      removed
                        ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-extrabold text-slate-900 dark:text-white leading-tight">
                        {opt.title}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[11px] font-black uppercase ${
                          removed
                            ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                            : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {removed ? 'Stopped' : 'Active'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                      {opt.description}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={removed}
                  aria-label={`Remove ${opt.title}`}
                  data-testid={`remove-anim-toggle-${opt.key}`}
                  onClick={() => updateSettings(buildNextAnimationSettings(settings, opt.key, !removed))}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                    removed
                      ? 'bg-amber-600 border-amber-600'
                      : 'bg-slate-300 dark:bg-slate-700 border-slate-300 dark:border-slate-600'
                  }`}
                  title={removed ? `Turn off remove animation for ${opt.title}` : `Remove ${opt.title}`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                      removed ? 'translate-x-5.5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 flex items-center justify-between gap-2 shrink-0">
          {onOpenDebugConsole ? (
            <button
              type="button"
              onClick={onOpenDebugConsole}
              data-testid="switch-to-anim-debug-console-btn"
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-bold cursor-pointer"
            >
              Inspect CSS Classes
            </button>
          ) : (
            <span />
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-extrabold cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
