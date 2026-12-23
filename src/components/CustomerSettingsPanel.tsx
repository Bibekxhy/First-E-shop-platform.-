import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, EyeOff, Music, Settings, Sparkles, X } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { useStore } from '../context/StoreContext';
import {
  getAnimationReadyPackNames,
  getAudioReadyPackNames,
  getCustomGridPackById,
  hasCustomGridAudio,
  hasCustomGridWorldAnimation,
} from '../data/customGridPacks';
import {
  playGridStageAudio,
  preloadGridPackAudio,
  stopGridAudio,
  unlockGridAudio,
} from '../utils/customGridAudio';

export type UpcomingFeatureTarget = 'animations' | 'music' | 'both';

const COMING_SOON_POPUP_IMAGE = '/assets/custom-grid-popup.webp';
let comingSoonImagePreloaded = false;

function formatPackList(names: string[]): string {
  if (names.length === 0) return 'supported grids';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}

interface CustomerSettingsPanelProps {
  activePackId?: string;
  onBack: () => void;
  onAttemptEnable?: (target: UpcomingFeatureTarget) => void;
}

export const CustomerSettingsPanel: React.FC<CustomerSettingsPanelProps> = ({
  activePackId,
  onBack,
  onAttemptEnable,
}) => {
  const { currentCustomer, isCustomerAuthenticated, updateCustomerPreferences } = useStore();
  const [savingKey, setSavingKey] = useState<
    'closeGridPopup' | 'animations' | 'music' | 'both' | null
  >(null);
  const [saveError, setSaveError] = useState('');
  const [lockHint, setLockHint] = useState('');

  const isSignedIn = Boolean(isCustomerAuthenticated && currentCustomer);
  const closeGridPopup = isSignedIn
    ? (currentCustomer?.preferences?.closeGridPopup ?? true)
    : true;
  const lockedByClosePopup = closeGridPopup;
  const animationsEnabled = Boolean(
    isSignedIn && !lockedByClosePopup && currentCustomer?.preferences?.gridAnimations
  );
  const musicEnabled = Boolean(
    isSignedIn && !lockedByClosePopup && currentCustomer?.preferences?.gridMusic
  );

  const activePack = getCustomGridPackById(activePackId);
  const activePackLabel = activePack?.name || 'Default Grid';
  const activeHasWorldAnim = hasCustomGridWorldAnimation(activePack);
  const activeHasAudio = hasCustomGridAudio(activePack);
  const bothSupported = activeHasWorldAnim && activeHasAudio;

  useEffect(() => {
    if (bothSupported || comingSoonImagePreloaded || typeof window === 'undefined') return;
    comingSoonImagePreloaded = true;
    const img = new window.Image();
    img.decoding = 'async';
    img.src = COMING_SOON_POPUP_IMAGE;
  }, [bothSupported]);

  useEffect(() => {
    if (!lockedByClosePopup && lockHint) {
      setLockHint('');
    }
  }, [lockedByClosePopup, lockHint]);

  const commitPreferences = async (
    key: 'closeGridPopup' | 'animations' | 'music' | 'both',
    patch: { closeGridPopup?: boolean; gridAnimations?: boolean; gridMusic?: boolean },
    previewAudio = false
  ) => {
    if (!isSignedIn || savingKey) return;
    setSaveError('');
    setSavingKey(key);

    if (previewAudio && activePack && activeHasAudio) {
      unlockGridAudio();
      preloadGridPackAudio(activePack);
    }

    const res = await updateCustomerPreferences(patch);
    setSavingKey(null);

    if (!res.ok) {
      setSaveError(res.error || 'Could not save your account preference. Please try again.');
      return;
    }

    if (patch.closeGridPopup === true || patch.gridMusic === false) {
      stopGridAudio();
    } else if (previewAudio && activePack && activeHasAudio) {
      playGridStageAudio(activePack, 1, { enabled: true });
    }
  };

  const handleToggleClosePopup = () => {
    const nextClosePopup = !closeGridPopup;
    setLockHint('');
    if (nextClosePopup) {
      stopGridAudio();
      void commitPreferences('closeGridPopup', {
        closeGridPopup: true,
        gridAnimations: false,
        gridMusic: false,
      });
      return;
    }
    void commitPreferences('closeGridPopup', { closeGridPopup: false });
  };

  const handleToggleAnimations = () => {
    if (!activeHasWorldAnim) {
      onAttemptEnable?.('animations');
      return;
    }
    if (lockedByClosePopup) {
      setLockHint('Turn off Close Grid Pop-up first to re-enable Animations and Music.');
      return;
    }
    setLockHint('');
    void commitPreferences('animations', { gridAnimations: !animationsEnabled });
  };

  const handleToggleMusic = () => {
    if (!activeHasAudio) {
      onAttemptEnable?.('music');
      return;
    }
    if (lockedByClosePopup) {
      setLockHint('Turn off Close Grid Pop-up first to re-enable Animations and Music.');
      return;
    }
    setLockHint('');
    const nextMusic = !musicEnabled;
    void commitPreferences('music', { gridMusic: nextMusic }, nextMusic);
  };

  const handleEnableBoth = () => {
    if (!bothSupported) {
      onAttemptEnable?.('both');
      return;
    }
    if (lockedByClosePopup) {
      setLockHint('Turn off Close Grid Pop-up first to re-enable Animations and Music.');
      return;
    }
    setLockHint('');
    const nextPatch: { gridAnimations?: boolean; gridMusic?: boolean } = {};
    if (!animationsEnabled) nextPatch.gridAnimations = true;
    if (!musicEnabled) nextPatch.gridMusic = true;
    if (Object.keys(nextPatch).length === 0) return;
    void commitPreferences('both', nextPatch, Boolean(nextPatch.gridMusic));
  };

  const triggerSlot = activePack?.worldAnimation?.triggerSlot ?? 4;
  const triggerSlotLabel = triggerSlot === 1 ? '1 column' : `${triggerSlot} columns`;
  const readyPackNames = Array.from(
    new Set([...getAnimationReadyPackNames(), ...getAudioReadyPackNames()])
  );
  const readyPackList = formatPackList(readyPackNames);

  const closePopupSubtitle = closeGridPopup
    ? 'On · pop-ups, animations & music disabled'
    : `Off · showing ${activePackLabel} pop-ups`;

  const animationsSubtitle = !activeHasWorldAnim
    ? `Not yet available for ${activePackLabel}`
    : lockedByClosePopup
    ? 'Turn off Close Grid Pop-up to enable'
    : animationsEnabled
    ? `On · active for ${activePackLabel}`
    : `Full-shop takeover on ${triggerSlotLabel} · Off`;

  const musicSubtitle = !activeHasAudio
    ? `Not yet available for ${activePackLabel}`
    : lockedByClosePopup
    ? 'Turn off Close Grid Pop-up to enable'
    : musicEnabled
    ? `On · active for ${activePackLabel}`
    : 'Stage SFX & climax track · Off';

  const bothEnabled = animationsEnabled && musicEnabled;

  return (
    <div className="space-y-4 flex-1 flex flex-col" data-testid="customer-settings-panel">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer py-1 self-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
      >
        <ArrowLeft size={15} />
        <span>Back to menu</span>
      </button>

      <div className="flex items-center gap-2.5">
        <span className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-white/[0.07] text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
          <Settings size={18} strokeWidth={2} />
        </span>
        <div className="min-w-0">
          <h3 className="font-bold text-base text-slate-900 dark:text-white leading-tight">
            Settings
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Personal account preferences
          </p>
        </div>
      </div>

      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
        {bothSupported
          ? 'Customize pop-ups, full-shop animations, and sound effects for your account only. Other shoppers and the home screen are never affected.'
          : activeHasAudio && !activeHasWorldAnim
          ? `Active grid: ${activePackLabel}. Stage sound effects and climax audio are live for your account; full-shop animations are coming soon.`
          : `Active grid: ${activePackLabel}. Close Grid Pop-up works on every grid. Animations and music are currently supported for ${readyPackList} and coming soon for other grids.`}
      </p>

      <div className="rounded-xl bg-white dark:bg-[#161B24] border border-slate-200/80 dark:border-white/[0.08] divide-y divide-slate-200/70 dark:divide-white/[0.06] overflow-hidden shadow-2xs">
        <button
          type="button"
          role="switch"
          aria-checked={closeGridPopup}
          aria-disabled={savingKey !== null || !isSignedIn}
          data-testid="customer-setting-close-popup-toggle"
          onClick={handleToggleClosePopup}
          disabled={savingKey !== null || !isSignedIn}
          className="w-full min-h-[60px] px-3 py-3 hover:bg-slate-50 dark:hover:bg-white/[0.03] active:bg-slate-100/80 dark:active:bg-white/[0.06] disabled:opacity-60 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                closeGridPopup
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-xs'
                  : 'bg-slate-100 dark:bg-white/[0.07] text-slate-600 dark:text-slate-300'
              }`}
            >
              <EyeOff size={15} strokeWidth={2} />
            </span>
            <div className="min-w-0">
              <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                Close Grid Pop-up
              </span>
              <span
                className={`block text-[11px] truncate mt-0.5 ${
                  closeGridPopup
                    ? 'text-slate-700 dark:text-slate-200 font-medium'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {closePopupSubtitle}
              </span>
            </div>
          </div>

          <span
            aria-hidden="true"
            className={`w-10 h-6 rounded-full p-0.5 flex items-center shrink-0 transition-colors ${
              closeGridPopup
                ? 'bg-slate-900 dark:bg-emerald-500'
                : 'bg-slate-200 dark:bg-white/[0.14]'
            }`}
          >
            <span
              className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform duration-150 ${
                closeGridPopup ? 'translate-x-4' : 'translate-x-0 dark:bg-slate-300'
              }`}
            />
          </span>
        </button>

        <button
          type="button"
          role={activeHasWorldAnim ? 'switch' : undefined}
          aria-checked={activeHasWorldAnim ? animationsEnabled : undefined}
          aria-disabled={savingKey !== null || (activeHasWorldAnim && lockedByClosePopup)}
          data-testid="customer-setting-animations-toggle"
          data-feature-supported={activeHasWorldAnim ? 'true' : 'false'}
          data-locked-by-popup={activeHasWorldAnim && lockedByClosePopup ? 'true' : 'false'}
          onClick={handleToggleAnimations}
          disabled={savingKey !== null || (!isSignedIn && activeHasWorldAnim)}
          className={`w-full min-h-[60px] px-3 py-3 hover:bg-slate-50 dark:hover:bg-white/[0.03] active:bg-slate-100/80 dark:active:bg-white/[0.06] disabled:opacity-60 flex items-center justify-between gap-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 ${
            activeHasWorldAnim && lockedByClosePopup
              ? 'opacity-65 cursor-not-allowed'
              : 'cursor-pointer'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                !activeHasWorldAnim || lockedByClosePopup
                  ? 'bg-slate-100 dark:bg-white/[0.07] text-slate-500 dark:text-slate-400'
                  : animationsEnabled
                  ? 'bg-red-600 text-white shadow-xs'
                  : 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
              }`}
            >
              <Sparkles size={15} strokeWidth={2} />
            </span>
            <div className="min-w-0">
              <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                Animations
              </span>
              <span
                className={`block text-[11px] truncate mt-0.5 ${
                  activeHasWorldAnim && animationsEnabled
                    ? 'text-red-600 dark:text-red-400 font-medium'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {animationsSubtitle}
              </span>
            </div>
          </div>

          {activeHasWorldAnim ? (
            <span
              aria-hidden="true"
              className={`w-10 h-6 rounded-full p-0.5 flex items-center shrink-0 transition-colors ${
                animationsEnabled
                  ? 'bg-red-600'
                  : 'bg-slate-200 dark:bg-white/[0.14]'
              }`}
            >
              <span
                className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform duration-150 ${
                  animationsEnabled ? 'translate-x-4' : 'translate-x-0 dark:bg-slate-300'
                }`}
              />
            </span>
          ) : (
            <span
              data-testid="customer-setting-animations-coming-soon"
              className="shrink-0 px-2 py-1 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 text-[10px] font-bold tracking-wide uppercase text-amber-800 dark:text-amber-300 whitespace-nowrap"
            >
              Coming Soon
            </span>
          )}
        </button>

        <button
          type="button"
          role={activeHasAudio ? 'switch' : undefined}
          aria-checked={activeHasAudio ? musicEnabled : undefined}
          aria-disabled={savingKey !== null || (activeHasAudio && lockedByClosePopup)}
          data-testid="customer-setting-music-toggle"
          data-feature-supported={activeHasAudio ? 'true' : 'false'}
          data-locked-by-popup={activeHasAudio && lockedByClosePopup ? 'true' : 'false'}
          onClick={handleToggleMusic}
          disabled={savingKey !== null || (!isSignedIn && activeHasAudio)}
          className={`w-full min-h-[60px] px-3 py-3 hover:bg-slate-50 dark:hover:bg-white/[0.03] active:bg-slate-100/80 dark:active:bg-white/[0.06] disabled:opacity-60 flex items-center justify-between gap-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 ${
            activeHasAudio && lockedByClosePopup
              ? 'opacity-65 cursor-not-allowed'
              : 'cursor-pointer'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                !activeHasAudio || lockedByClosePopup
                  ? 'bg-slate-100 dark:bg-white/[0.07] text-slate-500 dark:text-slate-400'
                  : musicEnabled
                  ? 'bg-emerald-600 text-white'
                  : 'bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-400'
              }`}
            >
              <Music size={15} strokeWidth={2} />
            </span>
            <div className="min-w-0">
              <span className="block text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                Music
              </span>
              <span
                className={`block text-[11px] truncate mt-0.5 ${
                  activeHasAudio && musicEnabled
                    ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {musicSubtitle}
              </span>
            </div>
          </div>

          {activeHasAudio ? (
            <span
              aria-hidden="true"
              className={`w-10 h-6 rounded-full p-0.5 flex items-center shrink-0 transition-colors ${
                musicEnabled
                  ? 'bg-emerald-600'
                  : 'bg-slate-200 dark:bg-white/[0.14]'
              }`}
            >
              <span
                className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform duration-150 ${
                  musicEnabled ? 'translate-x-4' : 'translate-x-0 dark:bg-slate-300'
                }`}
              />
            </span>
          ) : (
            <span
              data-testid="customer-setting-music-coming-soon"
              className="shrink-0 px-2 py-1 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 text-[10px] font-bold tracking-wide uppercase text-amber-800 dark:text-amber-300 whitespace-nowrap"
            >
              Coming Soon
            </span>
          )}
        </button>
      </div>

      {lockHint && (
        <p
          role="status"
          data-testid="customer-setting-popup-lock-hint"
          className="text-xs font-medium text-amber-700 dark:text-amber-300 leading-snug"
        >
          {lockHint}
        </p>
      )}

      {saveError && (
        <p
          role="alert"
          className="text-xs font-medium text-rose-600 dark:text-rose-400 leading-snug"
        >
          {saveError}
        </p>
      )}

      {bothSupported && !lockedByClosePopup && !bothEnabled && (
        <button
          type="button"
          data-testid="customer-setting-enable-both-btn"
          disabled={savingKey !== null || !isSignedIn}
          onClick={handleEnableBoth}
          className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold active:scale-[0.99] disabled:opacity-60 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 whitespace-nowrap"
        >
          {savingKey === 'both' ? 'Saving...' : 'Enable Animations & Music'}
        </button>
      )}

      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed pt-1">
        {closeGridPopup
          ? 'Close Grid Pop-up is on for your account, automatically disabling grid pop-ups, animations, and sound effects for you only. Turn it off first to re-enable animations and music.'
          : activeHasAudio && !activeHasWorldAnim
          ? `Grid pop-ups and stage audio are live for ${activePackLabel} on your account only. Full-shop animations will unlock once released.`
          : !bothSupported
          ? `Grid pop-ups are visible for your account. Animations and music will unlock automatically once content for ${activePackLabel} is released.`
          : bothEnabled
          ? `Saved to your account. Switch to ${triggerSlotLabel} to unleash the full-shop animation synced with climax audio. Switching to any other column closes it instantly.`
          : 'Saved only to your account — never affects other shoppers or the home screen.'}
      </p>
    </div>
  );
};

interface ComingSoonDialogProps {
  target: UpcomingFeatureTarget | null;
  activePackName?: string;
  onClose: () => void;
}

export const CustomerComingSoonDialog: React.FC<ComingSoonDialogProps> = ({
  target,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const isOpen = target !== null;

  useDialogA11y({
    isOpen,
    containerRef: dialogRef,
    onClose,
  });

  useEffect(() => {
    if (isOpen) {
      setImgFailed(false);
    }
  }, [isOpen]);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-4 sm:p-6 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] bg-slate-950/65 backdrop-blur-[2px] animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="customer-coming-soon-title"
        aria-describedby="customer-coming-soon-desc"
        data-testid="customer-coming-soon-dialog"
        onClick={(e) => e.stopPropagation()}
        className="relative w-[min(90vw,480px,calc(82dvh_*_1.96))] aspect-[1780/908] rounded-2xl bg-white shadow-[0_24px_64px_-12px_rgba(15,23,42,0.52)] ring-1 ring-black/5 animate-in fade-in zoom-in-95 duration-200 select-none focus:outline-none"
      >
        <h3 id="customer-coming-soon-title" className="sr-only">
          Coming Soon
        </h3>
        <p id="customer-coming-soon-desc" className="sr-only">
          Something exciting is on its way.
        </p>

        {!imgFailed ? (
          <>
            <div className="absolute inset-0 overflow-hidden rounded-2xl bg-white">
              <img
                src={COMING_SOON_POPUP_IMAGE}
                alt="Coming Soon — Something exciting is on its way."
                referrerPolicy="no-referrer"
                draggable={false}
                decoding="async"
                onError={() => setImgFailed(true)}
                className="absolute max-w-none pointer-events-none select-none w-[151.01%] h-[166.52%] -left-[25.51%] -top-[33.26%]"
              />
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Coming Soon pop-up"
              data-testid="customer-coming-soon-close"
              className="absolute left-[94.58%] top-[10.46%] -translate-x-1/2 -translate-y-1/2 w-10 h-10 sm:w-11 sm:h-11 rounded-full hover:bg-slate-900/[0.06] active:bg-slate-900/[0.12] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
            />
          </>
        ) : (
          <div className="absolute inset-0 rounded-2xl bg-white flex flex-col items-center justify-center px-8 py-6 text-center">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Coming Soon pop-up"
              data-testid="customer-coming-soon-close"
              className="absolute top-3 right-3 w-10 h-10 rounded-full text-slate-600 hover:text-slate-900 hover:bg-slate-900/[0.06] active:bg-slate-900/[0.12] flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
            >
              <X size={20} strokeWidth={1.75} />
            </button>
            <span className="text-2xl sm:text-3xl font-medium tracking-[0.2em] text-neutral-900">
              COMING SOON
            </span>
            <span
              aria-hidden="true"
              className="mt-4 mb-4 block w-24 h-[2px] bg-[#0F4D36]"
            />
            <span className="text-sm sm:text-base font-light text-neutral-600">
              Something exciting is on its way.
            </span>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
