import React from 'react';
import { ChevronDown, Maximize2, Minimize2 } from 'lucide-react';

export interface SheetGrabHandleProps {
  isFullScreen: boolean;
  onToggleFullScreen?: () => void;
  gestureHint?: 'close' | 'expand' | null;
  /** Use 'dark' when placed on a dark header bar (e.g. slate-900/950). */
  tone?: 'auto' | 'dark';
  className?: string;
}

/**
 * Tactile top drag handle for modals, tool sheets, and shop icon tabs.
 * - Swipe down on the handle (or header) to close.
 * - Swipe up on the handle to expand to full screen.
 * - Tap the handle to toggle full screen <-> normal height.
 */
export const SheetGrabHandle: React.FC<SheetGrabHandleProps> = ({
  isFullScreen,
  onToggleFullScreen,
  gestureHint = null,
  tone = 'auto',
  className = ''
}) => {
  const isDark = tone === 'dark';

  return (
    <div
      data-sheet-drag-zone="true"
      data-sheet-grab-handle="true"
      className={`shrink-0 w-full flex flex-col items-center justify-center pt-2 pb-1.5 select-none touch-none cursor-grab active:cursor-grabbing ${
        isDark ? 'bg-slate-900 dark:bg-slate-950' : ''
      } ${className}`}
    >
      <button
        type="button"
        data-sheet-grab-handle="true"
        data-testid="sheet-grab-handle"
        onClick={onToggleFullScreen}
        aria-label={
          !onToggleFullScreen
            ? 'Swipe down to close'
            : isFullScreen
            ? 'Exit full screen (or swipe down to close)'
            : 'Swipe up for full screen, swipe down to close'
        }
        title={
          !onToggleFullScreen
            ? 'Swipe down to close'
            : isFullScreen
            ? 'Tap to restore size · Swipe down to close'
            : 'Swipe up for full screen · Swipe down to close'
        }
        className="group flex flex-col items-center justify-center px-6 py-0.5 cursor-grab active:cursor-grabbing focus:outline-none"
      >
        <span
          className={`block w-10 h-1.5 rounded-full transition-all duration-150 ${
            gestureHint === 'close'
              ? 'w-12 bg-rose-500'
              : gestureHint === 'expand'
              ? 'w-12 bg-emerald-500'
              : isDark
              ? 'bg-white/35 group-hover:bg-white/60'
              : 'bg-slate-300 dark:bg-slate-600 group-hover:bg-slate-400 dark:group-hover:bg-slate-500'
          }`}
        />
        {gestureHint && (
          <span
            className={`mt-1 inline-flex items-center gap-1 text-[10px] font-bold tracking-tight leading-none ${
              gestureHint === 'close'
                ? 'text-rose-500'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {gestureHint === 'close' ? (
              <>
                <ChevronDown size={11} strokeWidth={2.5} />
                <span>Release to close</span>
              </>
            ) : (
              <>
                <Maximize2 size={10} strokeWidth={2.5} />
                <span>Release for full screen</span>
              </>
            )}
          </span>
        )}
      </button>
    </div>
  );
};

/** Optional compact header toggle icon for full screen alongside the close X button. */
export const SheetFullScreenButton: React.FC<{
  isFullScreen: boolean;
  onToggle: () => void;
  tone?: 'auto' | 'dark';
  className?: string;
}> = ({ isFullScreen, onToggle, tone = 'auto', className = '' }) => (
  <button
    type="button"
    onClick={onToggle}
    data-testid="sheet-fullscreen-toggle"
    aria-label={isFullScreen ? 'Restore window size' : 'Expand to full screen'}
    title={isFullScreen ? 'Restore size' : 'Full screen (or swipe up)'}
    className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
      tone === 'dark'
        ? 'bg-white/10 hover:bg-white/20 text-white'
        : 'border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
    } ${className}`}
  >
    {isFullScreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
  </button>
);
