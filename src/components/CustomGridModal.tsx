import React, { useState, useEffect, useRef } from 'react';
import '../styles/customGridHud.css';
import { X, CheckCircle2, AlertCircle, LayoutGrid } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useDialogA11y } from '../hooks/useDialogA11y';
import {
  CUSTOM_GRID_PACKS,
  DEFAULT_CUSTOM_GRID_PACK_ID,
  getCustomGridPackById,
  hasCustomGridAudio,
  hasCustomGridWorldAnimation,
  isOpaqueGridAsset,
  normalizeCustomGridPackId
} from '../data/customGridPacks';

interface CustomGridModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const DefaultGridThumb: React.FC<{ active?: boolean }> = ({ active = false }) => (
  <div
    className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 border transition-colors ${
      active
        ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-300/80 dark:border-emerald-500/40'
        : 'bg-slate-100 dark:bg-white/[0.06] border-slate-200/80 dark:border-white/[0.08]'
    }`}
    aria-hidden="true"
  >
    <div className="px-2 py-1.5 rounded-lg bg-slate-900 dark:bg-white flex items-center gap-0.5 shadow-2xs">
      <span className="w-1.5 h-3 rounded-[2px] bg-emerald-400 dark:bg-emerald-600 inline-block" />
      <span className="w-1.5 h-3 rounded-[2px] bg-emerald-400 dark:bg-emerald-600 inline-block" />
      <span className="w-1.5 h-3 rounded-[2px] bg-emerald-400 dark:bg-emerald-600 inline-block" />
    </div>
  </div>
);

const TogglePill: React.FC<{
  checked: boolean;
  disabled?: boolean;
  label: string;
  testId: string;
  onClick: () => void;
}> = ({ checked, disabled, label, testId, onClick }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    data-testid={testId}
    onClick={onClick}
    className={`min-h-[44px] pl-2.5 pr-2 py-1.5 rounded-xl inline-flex items-center gap-2 shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
      disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer hover:bg-slate-100/80 dark:hover:bg-white/[0.05]'
    }`}
  >
    <span
      className={`text-[11px] font-mono font-bold tracking-wide tabular-nums w-6 text-right ${
        checked ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-500'
      }`}
    >
      {checked ? 'ON' : 'OFF'}
    </span>
    <span
      aria-hidden="true"
      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
        checked ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
      }`}
    >
      <span
        className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow-sm transform transition-transform duration-200 ${
          checked ? 'translate-x-[22px]' : 'translate-x-[3px]'
        }`}
      />
    </span>
  </button>
);

export const CustomGridModal: React.FC<CustomGridModalProps> = ({ isOpen, onClose }) => {
  const { settings, saveSettingsNow } = useStore();
  const activePackId = normalizeCustomGridPackId(settings?.customGridPackId);

  const [pendingTargetId, setPendingTargetId] = useState<string | null>(null);
  const [isDeploying, setIsDeploying] = useState(false);
  const [deployTargetId, setDeployTargetId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [deployedBanner, setDeployedBanner] = useState('');

  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogA11y({
    isOpen,
    containerRef: dialogRef,
    disabled: isDeploying,
    onClose: () => {
      if (isDeploying) return;
      if (pendingTargetId) {
        setPendingTargetId(null);
        return;
      }
      onClose();
    }
  });

  useEffect(() => {
    if (!isOpen) {
      setPendingTargetId(null);
      setIsDeploying(false);
      setDeployTargetId(null);
      setErrorMsg('');
      setDeployedBanner('');
    }
  }, [isOpen]);

  useEffect(() => {
    if (!deployedBanner) return;
    const t = window.setTimeout(() => setDeployedBanner(''), 3200);
    return () => window.clearTimeout(t);
  }, [deployedBanner]);

  if (!isOpen) return null;

  const requestSwitch = (clickedId: string) => {
    if (isDeploying) return;
    setErrorMsg('');
    setDeployedBanner('');

    // Single-active mutual exclusion:
    // - Clicking an inactive option proposes turning it ON (auto-turning previous OFF).
    // - Clicking the currently active custom pack proposes turning it OFF (restoring Default).
    // - Clicking Default when Default is already active does nothing (one option must remain ON).
    if (clickedId === activePackId) {
      if (clickedId === DEFAULT_CUSTOM_GRID_PACK_ID) return;
      setPendingTargetId(DEFAULT_CUSTOM_GRID_PACK_ID);
      return;
    }
    setPendingTargetId(clickedId);
  };

  const handleConfirmDeploy = async () => {
    if (!pendingTargetId || isDeploying) return;
    const targetId = normalizeCustomGridPackId(pendingTargetId);
    setPendingTargetId(null);
    setDeployTargetId(targetId);
    setIsDeploying(true);
    setErrorMsg('');
    setDeployedBanner('');

    try {
      const ok = await saveSettingsNow({ customGridPackId: targetId }, { deferBeforeMs: 650 });
      if (!ok) {
        setErrorMsg('Could not save this grid setting to the server. Please try again.');
        return;
      }
      const targetPack = getCustomGridPackById(targetId);
      setDeployedBanner(
        targetPack
          ? `"${targetPack.name}" is now live for all customers.`
          : 'Default grid pop-up is now live for all customers.'
      );
    } catch {
      setErrorMsg('Connection error while deploying custom grid. Please try again.');
    } finally {
      setIsDeploying(false);
      setDeployTargetId(null);
    }
  };

  const pendingPack = pendingTargetId ? getCustomGridPackById(pendingTargetId) : null;
  const pendingTitle = pendingPack ? pendingPack.name : 'Default';
  const deployingPack = deployTargetId ? getCustomGridPackById(deployTargetId) : null;
  const deployingTitle = deployingPack ? deployingPack.name : 'Default';

  return (
    <div
      onClick={() => {
        if (isDeploying) return;
        if (pendingTargetId) {
          setPendingTargetId(null);
          return;
        }
        onClose();
      }}
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-xs sm:p-4 cursor-pointer"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="custom-grid-modal-title"
        data-testid="custom-grid-modal"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full sm:max-w-md max-h-[90vh] rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#11151D] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-white/[0.1] shadow-2xl flex flex-col overflow-hidden cursor-default"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <LayoutGrid size={18} strokeWidth={2} />
            </span>
            <div className="min-w-0">
              <h2
                id="custom-grid-modal-title"
                className="text-base font-bold tracking-tight text-slate-900 dark:text-white truncate"
              >
                Custom Grid
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Grid switch pop-up shown to customers
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isDeploying}
            onClick={onClose}
            aria-label="Close Custom Grid"
            className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-3 flex-1">
          {errorMsg && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900/70 text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-start gap-2"
            >
              <AlertCircle size={15} className="shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {deployedBanner && (
            <div
              role="status"
              data-testid="custom-grid-deployed-banner"
              className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-2"
            >
              <CheckCircle2 size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{deployedBanner}</span>
            </div>
          )}

          {/* Default + Custom Grid Options List */}
          <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/50 dark:bg-[#161B24] divide-y divide-slate-200/80 dark:divide-white/[0.06] overflow-hidden">
            {/* 1. Default Option (Always at Top) */}
            <div
              data-testid="custom-grid-row-default"
              className={`px-3.5 py-3 flex items-center justify-between gap-3 transition-colors ${
                activePackId === DEFAULT_CUSTOM_GRID_PACK_ID
                  ? 'bg-emerald-50/45 dark:bg-emerald-500/[0.07]'
                  : 'bg-white dark:bg-[#161B24]'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <DefaultGridThumb active={activePackId === DEFAULT_CUSTOM_GRID_PACK_ID} />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    Default
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    Standard column indicator
                  </p>
                </div>
              </div>
              <TogglePill
                checked={activePackId === DEFAULT_CUSTOM_GRID_PACK_ID}
                disabled={isDeploying}
                label="Toggle Default grid pop-up"
                testId="custom-grid-toggle-default"
                onClick={() => requestSwitch(DEFAULT_CUSTOM_GRID_PACK_ID)}
              />
            </div>

            {/* 2. All Registered Custom Grid Packs (Thumbnail = textless image only) */}
            {CUSTOM_GRID_PACKS.map((pack) => {
              const isActive = activePackId === pack.id;
              const isOpaqueThumb = isOpaqueGridAsset(pack.thumbnailUrl);
              const hasAnim = hasCustomGridWorldAnimation(pack);
              const hasAudio = hasCustomGridAudio(pack);
              const capabilityLine =
                hasAnim && hasAudio
                  ? 'Pop-up · Animations & Music ready'
                  : hasAnim
                  ? 'Pop-up · Animations ready'
                  : hasAudio
                  ? 'Pop-up · Music ready'
                  : 'Pop-up · Animations & Music coming soon';
              return (
                <div
                  key={pack.id}
                  data-testid={`custom-grid-row-${pack.id}`}
                  className={`px-3.5 py-3 flex items-center justify-between gap-3 transition-colors ${
                    isActive
                      ? 'bg-emerald-50/45 dark:bg-emerald-500/[0.07]'
                      : 'bg-white dark:bg-[#161B24]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-12 h-12 rounded-xl ${isOpaqueThumb ? 'p-0' : 'p-1'} flex items-center justify-center shrink-0 border overflow-hidden transition-colors ${
                        isActive
                          ? 'bg-white dark:bg-[#0D1117] border-emerald-400/80 dark:border-emerald-500/50 shadow-2xs'
                          : 'bg-slate-100/90 dark:bg-white/[0.06] border-slate-200/80 dark:border-white/[0.08]'
                      }`}
                    >
                      <img
                        src={pack.thumbnailUrl}
                        alt={pack.name}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className={`w-full h-full ${isOpaqueThumb ? 'object-cover' : 'object-contain'} select-none`}
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {pack.name}
                      </p>
                      <p
                        className={`text-xs truncate ${
                          hasAnim || hasAudio
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {capabilityLine}
                      </p>
                    </div>
                  </div>
                  <TogglePill
                    checked={isActive}
                    disabled={isDeploying}
                    label={`Toggle ${pack.name} custom grid`}
                    testId={`custom-grid-toggle-${pack.id}`}
                    onClick={() => requestSwitch(pack.id)}
                  />
                </div>
              );
            })}
          </div>

          <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400 px-1">
            Only one grid style can be active at a time. Turning on another option automatically turns off the previous one and deploys live to all customers.
          </p>
        </div>

        {/* Confirmation Dialog Overlay (Confirm / Cancel) */}
        {pendingTargetId !== null && !isDeploying && (
          <div
            data-testid="custom-grid-confirm-overlay"
            className="absolute inset-0 z-20 bg-white/95 dark:bg-[#11151D]/95 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center"
          >
            <div className="mb-3.5">
              {pendingPack ? (
                <div
                  className={`w-16 h-16 rounded-2xl ${
                    isOpaqueGridAsset(pendingPack.thumbnailUrl) ? 'p-0' : 'p-1.5'
                  } bg-slate-100 dark:bg-white/[0.07] border border-slate-200 dark:border-white/[0.1] overflow-hidden flex items-center justify-center mx-auto shadow-xs`}
                >
                  <img
                    src={pendingPack.thumbnailUrl}
                    alt={pendingPack.name}
                    referrerPolicy="no-referrer"
                    className={`w-full h-full ${
                      isOpaqueGridAsset(pendingPack.thumbnailUrl) ? 'object-cover' : 'object-contain'
                    } select-none`}
                  />
                </div>
              ) : (
                <div className="flex justify-center">
                  <DefaultGridThumb active />
                </div>
              )}
            </div>

            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Activate &ldquo;{pendingTitle}&rdquo;?
            </h3>
            <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400 mt-1.5 max-w-xs">
              This will turn off the currently active grid option, save to the server, and deploy to all customers immediately.
            </p>

            <div className="mt-5 w-full max-w-xs grid grid-cols-2 gap-2.5">
              <button
                type="button"
                data-testid="custom-grid-cancel-btn"
                onClick={() => setPendingTargetId(null)}
                className="min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#1A2130] hover:bg-slate-50 dark:hover:bg-[#222B3D] text-slate-700 dark:text-slate-200 text-sm font-semibold transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="custom-grid-confirm-btn"
                onClick={handleConfirmDeploy}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-sm font-semibold shadow-sm transition-all cursor-pointer"
              >
                Confirm
              </button>
            </div>
          </div>
        )}

        {/* Custom Grid Matching Loading Animation Overlay */}
        {isDeploying && (
          <div
            role="status"
            aria-live="polite"
            data-testid="custom-grid-deploy-loader"
            className="absolute inset-0 z-30 bg-white/95 dark:bg-[#11151D]/95 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center"
          >
            <div className="relative mb-4 flex items-center justify-center">
              <div className="np-grid-deploy-frame relative w-20 h-20 rounded-2xl bg-slate-100 dark:bg-[#161D2A] border border-slate-200/90 dark:border-white/[0.1] p-2.5 overflow-hidden shadow-md flex items-center justify-center">
                {deployingPack ? (
                  <>
                    <div className="grid grid-cols-2 gap-1.5 w-full h-full opacity-25" aria-hidden="true">
                      <span className="np-grid-deploy-tile rounded-md bg-emerald-500" style={{ animationDelay: '0ms' }} />
                      <span className="np-grid-deploy-tile rounded-md bg-emerald-500" style={{ animationDelay: '110ms' }} />
                      <span className="np-grid-deploy-tile rounded-md bg-emerald-500" style={{ animationDelay: '220ms' }} />
                      <span className="np-grid-deploy-tile rounded-md bg-emerald-500" style={{ animationDelay: '330ms' }} />
                    </div>
                    <img
                      src={deployingPack.thumbnailUrl}
                      alt={deployingPack.name}
                      referrerPolicy="no-referrer"
                      className={
                        isOpaqueGridAsset(deployingPack.thumbnailUrl)
                          ? 'np-grid-deploy-thumb absolute inset-0 w-full h-full object-cover select-none'
                          : 'np-grid-deploy-thumb absolute inset-2 w-[calc(100%-16px)] h-[calc(100%-16px)] object-contain select-none'
                      }
                    />
                  </>
                ) : (
                  <div className="grid grid-cols-2 gap-1.5 w-full h-full" aria-hidden="true">
                    <span className="np-grid-deploy-tile rounded-md bg-emerald-500 dark:bg-emerald-400" style={{ animationDelay: '0ms' }} />
                    <span className="np-grid-deploy-tile rounded-md bg-emerald-500 dark:bg-emerald-400" style={{ animationDelay: '110ms' }} />
                    <span className="np-grid-deploy-tile rounded-md bg-emerald-500 dark:bg-emerald-400" style={{ animationDelay: '220ms' }} />
                    <span className="np-grid-deploy-tile rounded-md bg-emerald-500 dark:bg-emerald-400" style={{ animationDelay: '330ms' }} />
                  </div>
                )}
                <span className="np-grid-deploy-sweep pointer-events-none absolute inset-0" aria-hidden="true" />
              </div>
            </div>

            {/* Matching 4-column animated morph bars */}
            <div className="flex items-center justify-center gap-1 mb-3" aria-hidden="true">
              {[0, 1, 2, 3].map((idx) => (
                <span
                  key={idx}
                  className="np-grid-deploy-bar w-2.5 h-3.5 rounded-[3px] bg-emerald-600 dark:bg-emerald-400 inline-block"
                  style={{ animationDelay: `${idx * 95}ms` }}
                />
              ))}
            </div>

            <p className="text-sm font-bold text-slate-900 dark:text-white">
              Deploying &ldquo;{deployingTitle}&rdquo;
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Saving to server and updating all customers...
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
