import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Check } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { HOME_THEMES, homeThemeById } from '../data/homeThemes';
import { NoChangesNotice } from './NoChangesNotice';
import { useSheetSwipeGesture } from '../hooks/useSheetSwipeGesture';
import { SheetGrabHandle, SheetFullScreenButton } from './SheetGrabHandle';

type Phase = 'pick' | 'sending' | 'done' | 'failed';

// Small PNG T-shirt that fills with colour from the bottom while the change travels to the server
export const ShirtLoader: React.FC<{ done: boolean }> = ({ done }) => (
  <div className="flex flex-col items-center" role="img" aria-label={done ? 'Done' : 'Sending'}>
    <div style={{ position: 'relative', width: 'clamp(34px, 11vw, 48px)', aspectRatio: '120 / 110', animation: done ? 'none' : 'shirt-swing 1.4s ease-in-out infinite', transformOrigin: '50% 0' }}>
      <img loading="lazy" decoding="async" src="/assets/shirt-empty.png" alt="" draggable={false} className="absolute inset-0 w-full h-full" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
      <img loading="lazy" decoding="async"
        src={done ? '/assets/shirt-done.png' : '/assets/shirt-fill.png'}
        alt=""
        draggable={false}
        className="absolute inset-0 w-full h-full"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', animation: done ? 'none' : 'shirt-fill 1.6s ease-in-out infinite', clipPath: done ? 'inset(0 0 0 0)' : undefined }}
      />
    </div>
    <style>{`
      @keyframes shirt-fill { 0% { clip-path: inset(100% 0 0 0); } 70%,100% { clip-path: inset(0 0 0 0); } }
      @keyframes shirt-swing { 0%,100% { transform: rotate(-5deg); } 50% { transform: rotate(5deg); } }
    `}</style>
  </div>
);

// Full-screen, no white box: just the small shirt in the middle of the page over a soft dark dim
export const ShirtOverlay: React.FC<{ done: boolean; title: string; sub: string }> = ({ done, title, sub }) =>
  createPortal(
    <div role="status" className="fixed inset-0 z-[300] flex flex-col items-center justify-center gap-2 text-center px-6 bg-black/70 backdrop-blur-sm animate-in fade-in duration-150">
      <ShirtLoader done={done} />
      <p className="text-sm font-black text-white drop-shadow">{title}</p>
      <p className="text-xs text-white/75">{sub}</p>
    </div>,
    document.body
  );

export const HomeThemeModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { settings, saveSettingsNow } = useStore();
  const current = homeThemeById(settings.homeTheme).id;
  const [picked, setPicked] = useState<string>(current);
  const [phase, setPhase] = useState<Phase>('pick');

  const hasChanges = picked !== current;

  const save = async () => {
    if (!hasChanges && phase !== 'failed') return;
    setPhase('sending');
    const ok = await saveSettingsNow({ homeTheme: picked }, { deferBeforeMs: 1300 });
    if (ok) {
      setPhase('done');
      window.setTimeout(onClose, 1400);
    } else {
      setPhase('failed');
    }
  };

  const busy = phase === 'sending' || phase === 'done';
  const sheet = useSheetSwipeGesture({ onClose, isOpen: true, disabled: busy });

  return createPortal(
    <div className={`fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4 overflow-y-auto ${sheet.backdropFullScreenClass}`} onClick={busy ? undefined : onClose}>
      <div
        ref={sheet.sheetRef}
        style={sheet.sheetStyle}
        role="dialog"
        aria-label="Home theme"
        className={`relative w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xl border border-slate-200 dark:border-slate-700 ${sheet.dialogFullScreenClass} ${busy ? 'invisible' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          data-sheet-drag-zone="true"
          className="sticky top-0 z-10 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-700"
        >
          <SheetGrabHandle
            isFullScreen={sheet.isFullScreen}
            onToggleFullScreen={sheet.toggleFullScreen}
            gestureHint={sheet.gestureHint}
          />
          <div className="flex items-center justify-between px-4 pt-0.5 pb-3">
            <h2 className="text-base font-black">🖼️ Theme</h2>
            <div className="flex items-center gap-1.5">
              <SheetFullScreenButton isFullScreen={sheet.isFullScreen} onToggle={sheet.toggleFullScreen} />
              <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-40"><X size={18} /></button>
            </div>
          </div>
        </div>

        <div className="p-4 space-y-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Pick one picture for the home page, then press Save. Every phone and computer updates live.</p>
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5" role="radiogroup" aria-label="Home page themes">
            {HOME_THEMES.map((t) => {
              const on = picked === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  aria-label={t.name}
                  onClick={() => { setPicked(t.id); if (phase === 'failed') setPhase('pick'); }}
                  className={`relative rounded-xl overflow-hidden border-2 cursor-pointer transition-all active:scale-95 ${on ? 'border-emerald-500 ring-2 ring-emerald-500/40' : 'border-slate-200 dark:border-slate-700'}`}
                  style={{ aspectRatio: '9 / 16' }}
                >
                  <img src={t.thumb} alt="" className="absolute inset-0 w-full h-full object-cover" draggable={false} loading="lazy" />
                  <span className="absolute inset-x-0 bottom-0 px-1 py-1 bg-gradient-to-t from-black/80 to-transparent text-white text-[11px] font-bold leading-tight text-center">{t.name}</span>
                  {t.id === current && <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/70 text-white text-[11px] font-black">NOW</span>}
                  {on && <span className="absolute top-1 right-1 w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center"><Check size={12} strokeWidth={4} /></span>}
                </button>
              );
            })}
          </div>

          {phase === 'failed' && (
            <div role="alert" className="text-xs font-bold px-3 py-2 rounded-xl border bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-300 dark:border-red-800">
              Saved on this phone, but the server could not be reached. Check the internet and press Save again.
            </div>
          )}

          <NoChangesNotice show={!hasChanges && phase !== 'failed'} />

          <button
            type="button"
            onClick={save}
            disabled={busy || (!hasChanges && phase !== 'failed')}
            className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 dark:disabled:text-slate-400 disabled:border disabled:border-slate-300 dark:disabled:border-slate-700 disabled:shadow-none disabled:cursor-not-allowed active:scale-[0.99] text-white text-sm font-extrabold rounded-xl flex items-center justify-center gap-2 cursor-pointer shadow-md transition-all"
          >
            <Check size={16} /><span>Save</span>
          </button>
        </div>

        {busy && (
          <ShirtOverlay done={phase === 'done'} title={phase === 'done' ? 'Theme is live!' : 'Sending to every device…'} sub={phase === 'done' ? 'Everyone sees the new home page now.' : 'Please wait a moment'} />
        )}
      </div>
    </div>,
    document.body
  );
};
