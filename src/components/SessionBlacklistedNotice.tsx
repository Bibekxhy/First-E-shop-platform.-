import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ShieldBan, X } from 'lucide-react';
import { useStore } from '../context/StoreContext';

/** Modal shown when a blacklisted user attempts to sign in/register or has an active session restricted by the shop owner. */
export const SessionBlacklistedNotice: React.FC = () => {
  const { sessionBlacklisted, dismissSessionBlacklisted } = useStore();

  useEffect(() => {
    if (!sessionBlacklisted) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismissSessionBlacklisted();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sessionBlacklisted, dismissSessionBlacklisted]);

  if (!sessionBlacklisted || typeof document === 'undefined') return null;

  const { reason, message, attemptedVia, identifier } = sessionBlacklisted;

  const channelLine =
    attemptedVia === 'email'
      ? `Sign-in using ${identifier ? `"${identifier}"` : 'this email address'} is blocked.`
      : attemptedVia === 'phone'
        ? `Sign-in using ${identifier ? `"${identifier}"` : 'this mobile number'} is blocked.`
        : attemptedVia === 'signup'
          ? 'Creating a new account with these restricted details is blocked.'
          : null;

  return createPortal(
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="account-restricted-title"
      aria-describedby="account-restricted-desc"
      data-testid="session-blacklisted"
      onClick={dismissSessionBlacklisted}
      className="fixed inset-0 z-[410] flex items-center justify-center p-5 bg-black/65 backdrop-blur-sm animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/70 shadow-2xl p-6 text-center"
      >
        <button
          type="button"
          onClick={dismissSessionBlacklisted}
          aria-label="Close notice"
          className="absolute top-3.5 right-3.5 w-9 h-9 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center transition-colors cursor-pointer"
        >
          <X size={17} />
        </button>

        <div className="mx-auto w-12 h-12 rounded-xl bg-red-600/12 dark:bg-red-500/20 text-red-600 dark:text-red-400 flex items-center justify-center mb-3.5">
          <ShieldBan size={24} aria-hidden="true" />
        </div>

        <h3 id="account-restricted-title" className="text-base font-bold text-slate-900 dark:text-white">
          Account Restricted
        </h3>

        <p id="account-restricted-desc" className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          {message ||
            'Your account has been blacklisted by the shop owner. You cannot access the shop using this account, phone number, or email address.'}
        </p>

        {channelLine && (
          <p className="mt-2.5 text-xs font-semibold text-red-600 dark:text-red-400 break-all">
            {channelLine}
          </p>
        )}

        {reason && (
          <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-xs text-red-700 dark:text-red-300 text-left leading-snug">
            <span className="font-semibold">Reason:</span> {reason}
          </div>
        )}

        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          {attemptedVia === 'phone' || attemptedVia === 'email' || attemptedVia === 'signup'
            ? 'Your session was not started. If you believe this restriction was applied in error, please contact the shop owner.'
            : 'Your active session has been signed out. If you believe this restriction was applied in error, please contact the shop owner.'}
        </p>

        <button
          type="button"
          onClick={dismissSessionBlacklisted}
          className="mt-4 w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 active:scale-[0.98] text-white text-sm font-semibold cursor-pointer transition-colors"
        >
          OK, Close
        </button>
      </div>
    </div>,
    document.body
  );
};
