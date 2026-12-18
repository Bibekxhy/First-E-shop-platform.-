import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, Mail, RefreshCw } from 'lucide-react';
import type { PickedGoogleGmail } from '../firebase';

type FirebasePickerModule = typeof import('../firebase');
let firebaseModulePromise: Promise<FirebasePickerModule> | null = null;
const loadFirebasePicker = (): Promise<FirebasePickerModule> => {
  if (!firebaseModulePromise) {
    firebaseModulePromise = import('../firebase');
  }
  return firebaseModulePromise;
};

export type SelectedGoogleGmail = PickedGoogleGmail | null;

export const GoogleGmailPickerField: React.FC<{
  value: SelectedGoogleGmail;
  onChange: (next: SelectedGoogleGmail) => void;
  onPickedProfile?: (picked: PickedGoogleGmail) => void;
  label?: string;
  disabled?: boolean;
}> = ({
  value,
  onChange,
  onPickedProfile,
  label = 'Recovery Gmail *',
  disabled = false,
}) => {
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const firebaseModRef = useRef<FirebasePickerModule | null>(null);

  // Preload the Firebase Google picker chunk in the background once the registration picker mounts
  // so clicking "Select Gmail" invokes the popup synchronously without popup-blocker issues.
  useEffect(() => {
    let alive = true;
    void loadFirebasePicker()
      .then((mod) => {
        if (alive) firebaseModRef.current = mod;
      })
      .catch(() => {
        /* handled on click */
      });
    return () => {
      alive = false;
    };
  }, []);

  const handleSelectGmail = async () => {
    if (picking || disabled) return;
    setError('');
    setPicking(true);
    let mod = firebaseModRef.current;
    try {
      if (!mod) {
        mod = await loadFirebasePicker();
        firebaseModRef.current = mod;
      }
      const picked = await mod.pickGoogleGmailAccount();
      onChange(picked);
      onPickedProfile?.(picked);
    } catch (err) {
      setError(
        mod
          ? mod.formatGooglePickerError(err)
          : err instanceof Error && err.message
            ? err.message
            : 'Could not select a Gmail account right now. Please try again.'
      );
    } finally {
      setPicking(false);
    }
  };

  return (
    <div className="space-y-2" data-testid="google-gmail-picker">
      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
        {label}
      </label>

      {value ? (
        <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-900/80 bg-emerald-50/80 dark:bg-emerald-950/35 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-emerald-100 dark:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
              <CheckCircle2 size={16} />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                {value.email}
              </p>
              <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                Verified via Google account
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSelectGmail}
            disabled={picking || disabled}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors disabled:opacity-50"
          >
            {picking ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
            <span>Change</span>
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={handleSelectGmail}
          disabled={picking || disabled}
          className="w-full min-h-11 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white hover:bg-slate-50 dark:bg-slate-800 dark:hover:bg-slate-700/80 text-slate-900 dark:text-white text-xs sm:text-sm font-semibold shadow-2xs flex items-center justify-center gap-2.5 cursor-pointer transition-all active:scale-99 disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {picking ? (
            <>
              <Loader2 size={16} className="animate-spin text-emerald-600 dark:text-emerald-400" />
              <span>Opening Google accounts…</span>
            </>
          ) : (
            <>
              <span className="w-6 h-6 rounded-full bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                <Mail size={13} />
              </span>
              <span>Select Gmail from your phone</span>
            </>
          )}
        </button>
      )}

      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
        Pick your Google account directly from your device — instant verification with no 6-digit code needed.
      </p>

      {error && (
        <div
          role="alert"
          className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs font-semibold text-red-600 dark:text-red-400 flex items-start gap-2"
        >
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
};
