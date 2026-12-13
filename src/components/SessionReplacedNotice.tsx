import React from 'react';
import { createPortal } from 'react-dom';
import { MonitorSmartphone } from 'lucide-react';
import { useStore } from '../context/StoreContext';

/** Shown on a device that was signed out because the same login signed in on too many other devices. */
export const SessionReplacedNotice: React.FC = () => {
  const { sessionReplaced, dismissSessionReplaced } = useStore();
  if (!sessionReplaced || typeof document === 'undefined') return null;
  return createPortal(
    <div role="alertdialog" aria-modal="true" aria-label="Signed out" data-testid="session-replaced"
      className="fixed inset-0 z-[400] flex items-center justify-center p-5 bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-5 text-center">
        <div className="mx-auto w-12 h-12 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 flex items-center justify-center mb-3">
          <MonitorSmartphone size={24} aria-hidden="true" />
        </div>
        <h3 className="text-base font-black text-slate-900 dark:text-white">You were signed out</h3>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          This login was used on another device. Only 2 devices can be signed in at the same time (managers: up to 20), so the oldest one is signed out.
        </p>
        <button type="button" onClick={dismissSessionReplaced}
          className="mt-4 w-full px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 active:scale-[0.98] text-white text-sm font-bold cursor-pointer transition-colors">
          OK, sign in again
        </button>
      </div>
    </div>,
    document.body
  );
};
