import React, { useEffect, useRef, useState } from 'react';
import { Mail, Loader2, KeyRound, ShieldAlert } from 'lucide-react';
import { useStore, type OwnerApprovalPending } from '../context/StoreContext';

/**
 * Shown after the owner's ID + password were right on a device the shop has not seen before.
 * The device waits here (it asks the server every 3 seconds) until the owner taps "Yes, it is me" in the e-mail, on any device.
 * "I cannot open my e-mail" takes one of the paper backup codes instead.
 */
export const OwnerApprovalPanel: React.FC<{
  pending: OwnerApprovalPending;
  onApproved: () => void;
  onCancel: () => void;
  /** sign in with the password again plus a backup code: returns an error text, or null when it worked */
  onBackupCode: (code: string) => Promise<string | null>;
}> = ({ pending, onApproved, onCancel, onBackupCode }) => {
  const { pollOwnerApproval, resendOwnerApproval } = useStore();
  const [state, setState] = useState<'waiting' | 'denied' | 'expired'>('waiting');
  const [secondsLeft, setSecondsLeft] = useState(pending.expiresInSeconds);
  const [resendIn, setResendIn] = useState(60);
  const [note, setNote] = useState('');
  const [showBackup, setShowBackup] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [codeErr, setCodeErr] = useState('');
  const [codeErrShakeTick, setCodeErrShakeTick] = useState(0);
  const done = useRef(false);

  useEffect(() => {
    if (state !== 'waiting') return;
    let stopped = false;
    const tick = async () => {
      if (stopped || done.current) return;
      const r = await pollOwnerApproval(pending);
      if (stopped || done.current) return;
      if (r.status === 'approved') { done.current = true; onApproved(); }
      else if (r.status === 'denied') setState('denied');
      else if (r.status === 'expired' || r.status === 'gone') setState('expired');
    };
    const poll = window.setInterval(tick, 3000);
    const clock = window.setInterval(() => {
      setSecondsLeft((s) => Math.max(0, s - 1));
      setResendIn((s) => Math.max(0, s - 1));
    }, 1000);
    return () => { stopped = true; window.clearInterval(poll); window.clearInterval(clock); };
  }, [state, pending]);

  const resend = async () => {
    setNote('');
    const r = await resendOwnerApproval(pending);
    if (r.ok) { setNote('A new e-mail was sent. The earlier link no longer works.'); setResendIn(60); setSecondsLeft(pending.expiresInSeconds); }
    else { setNote(r.error || 'Could not send it again.'); if (r.waitSeconds) setResendIn(r.waitSeconds); }
  };

  const useCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setCodeErr('');
    setBusy(true);
    const err = await onBackupCode(code);
    setBusy(false);
    if (err) {
      setCodeErr(err);
      setCodeErrShakeTick((n) => n + 1);
    }
  };

  const mm = Math.floor(secondsLeft / 60), ss = String(secondsLeft % 60).padStart(2, '0');

  if (state !== 'waiting') {
    return (
      <div className="text-center space-y-4">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 flex items-center justify-center"><ShieldAlert className="w-6 h-6" /></div>
        <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{state === 'denied' ? 'That sign-in was refused.' : 'The e-mail link expired.'}</p>
        <p className="text-xs text-slate-500 dark:text-slate-400">{state === 'denied' ? 'Someone tapped "No, it was not me". If that was a mistake, sign in again.' : 'Sign in again to get a new e-mail.'}</p>
        <button type="button" onClick={onCancel} className="w-full py-3 rounded-xl bg-emerald-600 text-white text-sm font-bold">Back to sign in</button>
      </div>
    );
  }

  return (
    <div className="text-center space-y-4" role="status" aria-live="polite">
      <div className="w-12 h-12 mx-auto rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 flex items-center justify-center"><Mail className="w-6 h-6" /></div>
      <h3 className="text-base font-bold text-slate-900 dark:text-white">Check your e-mail</h3>
      <p className="text-sm text-slate-600 dark:text-slate-300">
        This is a new device, so we sent an e-mail to <b>{pending.emailHint || 'your recovery e-mail'}</b>.
        Open it on any phone and tap <b>"Yes, it is me"</b>. This screen then signs you in by itself.
      </p>
      <div className="flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin" /> Waiting for your approval · link valid {mm}:{ss}
      </div>
      {note && <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{note}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={resend} disabled={resendIn > 0} className="flex-1 py-3 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-50">
          {resendIn > 0 ? `Send again (${resendIn}s)` : 'Send the e-mail again'}
        </button>
        <button type="button" onClick={onCancel} className="flex-1 py-3 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200">Cancel</button>
      </div>
      <p className="text-[11px] text-slate-400">Check the spam folder too. E-mails can take a minute.</p>

      {!showBackup ? (
        <button type="button" onClick={() => setShowBackup(true)} className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 underline underline-offset-2">I cannot open my e-mail: use a backup code</button>
      ) : (
        <form onSubmit={useCode} className="text-left space-y-2 border-t border-slate-200 dark:border-slate-800 pt-4">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300"><KeyRound className="inline w-3.5 h-3.5 mr-1" />Backup code (from your paper)</label>
          <input
            key={`backup-code-input-${codeErr ? codeErrShakeTick : 0}`}
            value={code}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              if (codeErr) setCodeErr('');
            }}
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            maxLength={9}
            placeholder="XXXX-XXXX"
            aria-invalid={Boolean(codeErr)}
            className={`w-full px-3 py-3 rounded-xl border bg-white dark:bg-slate-900 text-base font-mono tracking-widest text-center transition-colors ${
              codeErr
                ? 'np-owner-error-shake border-rose-400 dark:border-rose-500/80 ring-2 ring-rose-500/20'
                : 'border-slate-300 dark:border-slate-700'
            }`}
          />
          {codeErr && (
            <p key={`backup-code-err-${codeErrShakeTick}`} role="alert" className="np-owner-error-shake text-xs font-medium text-rose-600 dark:text-rose-400">
              {codeErr}
            </p>
          )}
          <button type="submit" disabled={busy || code.replace(/[^A-Za-z0-9]/g, '').length < 8} className="w-full py-3 rounded-xl bg-emerald-600 text-white text-sm font-bold disabled:opacity-50">{busy ? 'Checking…' : 'Sign in with this code'}</button>
        </form>
      )}
    </div>
  );
};
