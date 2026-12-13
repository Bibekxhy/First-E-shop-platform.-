import React, { useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { Download, Smartphone, X } from 'lucide-react';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // If already running as an installed PWA, hide the button
  if (isInstalled) {
    return null;
  }

  // If not installable and not iOS (and not forced), we can still show a manual "Install App" or "How to Install" option so users always see the download/install guide on mobile/desktop browsers.
  const handleTrigger = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowIOSGuide(true);
    }
  };

  if (compact) {
    return (
      <>
        <button
          type="button"
          onClick={handleTrigger}
          className="w-full min-h-[44px] py-2.5 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 active:scale-[0.99] flex items-center justify-between gap-2 text-xs font-semibold transition-all cursor-pointer shadow-xs"
        >
          <span className="flex items-center gap-2.5">
            <Download size={15} className="shrink-0 opacity-90" />
            <span className="whitespace-nowrap">Install Mobile App</span>
          </span>
          <Smartphone size={14} className="shrink-0 opacity-60" />
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-in fade-in">
            <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-lg font-bold flex items-center gap-2">
                  <Smartphone size={20} className="text-emerald-600" />
                  Install App on Your Phone
                </h3>
                <button
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                >
                  <X size={20} />
                </button>
              </div>
              
              <div className="space-y-3 text-sm text-slate-600 dark:text-slate-300">
                <p className="font-medium text-slate-900 dark:text-white">
                  {isIOS ? 'Follow these steps in Safari:' : 'How to install this store app:'}
                </p>
                {isIOS ? (
                  <ol className="list-decimal list-inside space-y-2 pl-1">
                    <li>Tap the <strong className="text-emerald-600 dark:text-emerald-400">Share</strong> button in your browser toolbar.</li>
                    <li>Scroll down and tap <strong className="text-emerald-600 dark:text-emerald-400">Add to Home Screen</strong>.</li>
                    <li>Tap <strong className="text-emerald-600 dark:text-emerald-400">Add</strong>. The app will launch directly from your home screen like a native app!</li>
                  </ol>
                ) : (
                  <ol className="list-decimal list-inside space-y-2 pl-1">
                    <li>Tap your browser menu (the three dots <strong className="text-emerald-600 dark:text-emerald-400">⋮</strong> at top right).</li>
                    <li>Tap <strong className="text-emerald-600 dark:text-emerald-400">Install App</strong> or <strong className="text-emerald-600 dark:text-emerald-400">Add to Home screen</strong>.</li>
                    <li>Confirm installation. The app will appear on your device screen!</li>
                  </ol>
                )}
              </div>

              <button
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-xl bg-slate-100 dark:bg-slate-800 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <button
        onClick={handleTrigger}
        className="w-full flex items-center justify-center gap-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-4 py-3 text-sm font-semibold text-white shadow-md hover:from-emerald-700 hover:to-teal-700 transition active:scale-95 cursor-pointer"
      >
        <Download size={18} />
        Install App as Mobile/Desktop App
      </button>

      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-in fade-in">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-bold flex items-center gap-2">
                <Smartphone size={20} className="text-emerald-600" />
                Install App on Mobile
              </h3>
              <button
                onClick={() => setShowIOSGuide(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>
            
            <div className="space-y-3 text-sm text-slate-600 dark:text-slate-300">
              <p className="font-medium text-slate-900 dark:text-white">
                {isIOS ? 'Follow these steps in Safari:' : 'How to install this store app:'}
              </p>
              {isIOS ? (
                <ol className="list-decimal list-inside space-y-2 pl-1">
                  <li>Tap the <strong className="text-emerald-600 dark:text-emerald-400">Share</strong> button in your browser toolbar.</li>
                  <li>Scroll down and tap <strong className="text-emerald-600 dark:text-emerald-400">Add to Home Screen</strong>.</li>
                  <li>Tap <strong className="text-emerald-600 dark:text-emerald-400">Add</strong>. The app will launch directly from your home screen like a native app!</li>
                </ol>
              ) : (
                <ol className="list-decimal list-inside space-y-2 pl-1">
                  <li>Tap your browser menu (the three dots <strong className="text-emerald-600 dark:text-emerald-400">⋮</strong> at top right).</li>
                  <li>Tap <strong className="text-emerald-600 dark:text-emerald-400">Install App</strong> or <strong className="text-emerald-600 dark:text-emerald-400">Add to Home screen</strong>.</li>
                  <li>Confirm installation. The app will appear on your device screen!</li>
                </ol>
              )}
            </div>

            <button
              onClick={() => setShowIOSGuide(false)}
              className="mt-5 w-full rounded-xl bg-slate-100 dark:bg-slate-800 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};
