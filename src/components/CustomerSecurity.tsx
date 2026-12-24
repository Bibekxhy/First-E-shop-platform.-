import React, { useEffect, useState } from 'react';
import {
  Eye,
  EyeOff,
  Mail,
  KeyRound,
  ShieldCheck,
  Loader2,
  LogOut,
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronRight,
  RotateCcw
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { NoChangesNotice } from './NoChangesNotice';
import { EmailErrorBanner } from './EmailErrorBanner';
import { BlacklistNoticeBanner } from './BlacklistNoticeBanner';
import { buildClientErrorDetail, type ParsedSmtpError } from '../ops/smtpErrorParser';

const INPUT =
  'w-full min-h-11 px-3.5 py-2.5 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-xl text-zinc-950 dark:text-zinc-50 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 transition-colors focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100 focus:border-transparent';
const INPUT_BASE =
  'w-full min-h-11 px-3.5 py-2.5 text-sm bg-white dark:bg-zinc-900 border rounded-xl text-zinc-950 dark:text-zinc-50 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 transition-colors focus:outline-none focus:ring-2';
const LABEL = 'block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5';

const CLIENT_WEAK_PASSWORDS = new Set([
  '0000', '1212', '2580', '1004', '2000', '4321', '6969', '00000', '000000',
  '123123', '112233', '12345678', '123456789',
  'password', 'password1', 'password123', 'pass1234', 'qwerty', 'qwerty123',
  'admin', 'admin123', 'letmein', 'welcome', 'abc123', 'iloveyou'
]);

export const getPinValidationError = (raw: string): string | null => {
  const p = String(raw ?? '').trim();
  if (p.length < 4) return 'Password / PIN must be at least 4 characters.';
  if (p.length > 64) return 'Password / PIN must be 64 characters or fewer.';
  if (/\s/.test(p) || !/^[\x21-\x7E]{4,64}$/.test(p)) {
    return 'Password / PIN can use numbers, letters, and standard special characters (no spaces).';
  }
  if (/^(.)\1+$/.test(p)) {
    return 'Too easy to guess (all the same character). Choose another.';
  }
  const low = p.toLowerCase();
  if (/^\d+$/.test(p) && ('0123456789'.includes(p) || '9876543210'.includes(p))) {
    return 'Too easy to guess (1234 style sequence). Choose another.';
  }
  if (/^[a-z]+$/.test(low) && ('abcdefghijklmnopqrstuvwxyz'.includes(low) || 'zyxwvutsrqponmlkjihgfedcba'.includes(low))) {
    return 'Too easy to guess (abcd style sequence). Choose another.';
  }
  if (CLIENT_WEAK_PASSWORDS.has(low)) {
    return 'That password / PIN is too common. Choose another.';
  }
  return null;
};

export const isValidPinShape = (v: string) => getPinValidationError(v) === null;
export const isValidEmailShape = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

/** A customer password / PIN box: 4 to 64 characters (numbers, letters, and special characters; no spaces), with a show / hide eye. */
export const PinField: React.FC<{
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete?: 'current-password' | 'new-password';
  hint?: string;
  placeholder?: string;
  autoFocus?: boolean;
  required?: boolean;
  validationState?: 'neutral' | 'valid' | 'invalid';
}> = ({
  label,
  value,
  onChange,
  autoComplete = 'current-password',
  hint,
  placeholder,
  autoFocus,
  required,
  validationState = 'neutral'
}) => {
  const [show, setShow] = useState(false);
  const stateClasses =
    validationState === 'valid'
      ? 'border-emerald-500 dark:border-emerald-500/80 focus:ring-emerald-500/60 focus:border-emerald-500'
      : validationState === 'invalid'
      ? 'border-red-400 dark:border-red-500/80 focus:ring-red-500/40 focus:border-red-500'
      : 'border-zinc-300 dark:border-zinc-700 focus:ring-zinc-900 dark:focus:ring-zinc-100 focus:border-transparent';
  return (
    <div>
      <label className={LABEL}>{label}</label>
      <div className="relative">
        <input
          type={show ? 'text' : 'password'}
          maxLength={64}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          required={required}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^\x21-\x7E]/g, '').slice(0, 64))}
          aria-label={label}
          aria-invalid={validationState === 'invalid'}
          className={`${INPUT_BASE} ${stateClasses} pr-11`}
        />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-9 min-h-9 inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer transition-colors"
          aria-label={show ? 'Hide password' : 'Show password'}
        >
          {show ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
      {hint && <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1.5">{hint}</p>}
    </div>
  );
};

export type EmailVerifyValue = { email: string; code: string; skip: boolean };
export const emptyEmailValue: EmailVerifyValue = { email: '', code: '', skip: false };
export const emailReady = (v: EmailVerifyValue) => isValidEmailShape(v.email) && (/^\d{6}$/.test(v.code) || v.skip);

/** Recovery e-mail + "Send code" + the 6-digit code box. The browser's own e-mail suggestions appear because of autoComplete="email". */
export const RecoveryEmailField: React.FC<{
  purpose: 'signup' | 'email';
  value: EmailVerifyValue;
  onChange: (v: EmailVerifyValue) => void;
  label?: string;
}> = ({ purpose, value, onChange, label = 'Recovery e-mail (Gmail) *' }) => {
  const { sendCustomerEmailCode } = useStore();
  const [sentTo, setSentTo] = useState('');
  const [sending, setSending] = useState(false);
  const [msg, setMsg] = useState('');
  const [msgDetail, setMsgDetail] = useState<ParsedSmtpError | null>(null);
  const [blacklistedReason, setBlacklistedReason] = useState<string | null>(null);
  const [canSkip, setCanSkip] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  const email = value.email.trim().toLowerCase();
  const sentForThis = sentTo === email;
  const typedLocalOnly = value.email.trim().length > 0 && !value.email.includes('@');

  const setEmail = (v: string) => {
    setMsg('');
    setMsgDetail(null);
    setBlacklistedReason(null);
    setCanSkip(false);
    // a new address needs a new code
    onChange({ email: v, code: '', skip: false });
    if (v.trim().toLowerCase() !== sentTo) setSentTo('');
  };

  const send = async () => {
    if (sending || cooldown > 0 || !isValidEmailShape(email)) return;
    setSending(true);
    setMsg('');
    setMsgDetail(null);
    setBlacklistedReason(null);
    setCanSkip(false);
    try {
      const r = await sendCustomerEmailCode(purpose, email);
      if (r.ok) {
        setSentTo(email);
        setCooldown(30);
        setMsg('Code sent. Check your inbox (and Spam or Promotions).');
      } else {
        setMsg(r.error || 'Could not send the code.');
        setMsgDetail(r.errorDetail || null);
        if (r.blacklisted) {
          setBlacklistedReason(r.blacklistReason || '');
          setCanSkip(false);
        } else {
          setCanSkip(Boolean(r.canSkip));
        }
      }
    } catch {
      const errMsg = 'Could not reach the shop server to send verification email.';
      setMsg(errMsg);
      setMsgDetail(
        buildClientErrorDetail({
          status: 0,
          data: null,
          fallbackTitle: 'Cannot reach the shop server',
          fallbackMessage: errMsg,
          audience: 'customer'
        })
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-3">
      <div>
        <label className={LABEL}>{label}</label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="email"
            name="email"
            autoComplete="email"
            inputMode="email"
            value={value.email}
            onChange={(e) => setEmail(e.target.value)}
            aria-label="Recovery e-mail"
            placeholder="yourname@gmail.com"
            className={`${INPUT} flex-1 min-w-0`}
          />
          {!value.skip && (
            <button
              type="button"
              onClick={send}
              disabled={!isValidEmailShape(email) || sending || cooldown > 0}
              className={`min-h-11 px-4 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                isValidEmailShape(email) && !sending && cooldown <= 0
                  ? 'bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 cursor-pointer'
                  : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
              }`}
            >
              {sending ? <Loader2 size={14} className="animate-spin" /> : <Mail size={14} />}
              <span className="tabular-nums">
                {sentForThis ? (cooldown > 0 ? `Resend (${cooldown}s)` : 'Resend') : 'Send code'}
              </span>
            </button>
          )}
        </div>

        {typedLocalOnly && /^[A-Za-z0-9._%+-]+$/.test(value.email.trim()) && (
          <button
            type="button"
            onClick={() => setEmail(`${value.email.trim()}@gmail.com`)}
            className="mt-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
          >
            Use {value.email.trim()}@gmail.com
          </button>
        )}
        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1.5">
          Used to recover your account if you ever forget your password or PIN.
        </p>
      </div>

      {sentForThis && !value.skip && (
        <div>
          <label className={LABEL}>6-digit verification code</label>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="000000"
            value={value.code}
            onChange={(e) => onChange({ ...value, code: e.target.value.replace(/\D/g, '').slice(0, 6) })}
            aria-label="E-mail code"
            className={`${INPUT} font-mono tabular-nums text-center text-base tracking-[0.45em]`}
          />
        </div>
      )}

      {blacklistedReason !== null ? (
        <BlacklistNoticeBanner
          message={msg}
          reason={blacklistedReason}
          attemptedVia="email"
          identifier={email}
        />
      ) : (msg || msgDetail) ? (
        sentForThis && !canSkip ? (
          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
            <CheckCircle2 size={14} className="shrink-0" />
            <span>{msg}</span>
          </p>
        ) : (
          <EmailErrorBanner errorText={msg} detail={msgDetail} kind="customer" />
        )
      ) : null}

      {canSkip && !value.skip && (
        <button
          type="button"
          onClick={() => onChange({ ...value, skip: true })}
          className="text-xs font-medium text-zinc-700 dark:text-zinc-300 underline cursor-pointer"
        >
          Shop e-mail is currently unavailable — continue without verifying
        </button>
      )}
      {value.skip && (
        <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
          Your e-mail will be saved as unverified. You can verify it later from your profile.
        </p>
      )}
    </div>
  );
};

/** Profile section: change the PIN, reset a forgotten password/PIN, and see / change the recovery e-mail. */
export const CustomerSecuritySection: React.FC<{
  initialOpen?: '' | 'pin' | 'forgot' | 'email';
}> = ({ initialOpen = '' }) => {
  const { currentCustomer, changeCustomerPin, forgotCustomerPin, resetCustomerPin, setCustomerRecoveryEmail } = useStore();
  const [open, setOpen] = useState<'' | 'pin' | 'forgot' | 'email'>(initialOpen);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [curPin, setCurPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [newPin2, setNewPin2] = useState('');
  const [em, setEm] = useState<EmailVerifyValue>(emptyEmailValue);

  // Forgot Password (in-profile 2-step verified e-mail reset)
  const [forgotStep, setForgotStep] = useState<1 | 2>(1);
  const [forgotMasked, setForgotMasked] = useState('');
  const [forgotCode, setForgotCode] = useState('');
  const [forgotNewPin, setForgotNewPin] = useState('');
  const [forgotNewPin2, setForgotNewPin2] = useState('');
  const [forgotCooldown, setForgotCooldown] = useState(0);
  const [forgotErrDetail, setForgotErrDetail] = useState<ParsedSmtpError | null>(null);
  const [forgotBlacklistedReason, setForgotBlacklistedReason] = useState<string | null>(null);

  useEffect(() => {
    if (initialOpen) setOpen(initialOpen);
  }, [initialOpen]);

  useEffect(() => {
    if (forgotCooldown <= 0) return;
    const t = window.setTimeout(() => setForgotCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [forgotCooldown]);

  if (!currentCustomer) return null;

  const hasVerifiedRecoveryEmail = Boolean(currentCustomer.email) && currentCustomer.emailVerified !== false;

  const close = () => {
    setOpen('');
    setErr('');
    setCurPin('');
    setNewPin('');
    setNewPin2('');
    setEm(emptyEmailValue);
    setForgotStep(1);
    setForgotMasked('');
    setForgotCode('');
    setForgotNewPin('');
    setForgotNewPin2('');
    setForgotErrDetail(null);
    setForgotBlacklistedReason(null);
  };

  const pinHasChanges = Boolean(curPin || newPin || newPin2);
  const pinMatchState =
    newPin.length > 0 && newPin2.length > 0
      ? newPin === newPin2
        ? 'match'
        : 'mismatch'
      : 'idle';

  const forgotPinMatchState =
    forgotNewPin.length > 0 && forgotNewPin2.length > 0
      ? forgotNewPin === forgotNewPin2
        ? 'match'
        : 'mismatch'
      : 'idle';

  const emailHasChanges =
    Boolean(em.email.trim()) &&
    (em.email.trim().toLowerCase() !== (currentCustomer.email || '').trim().toLowerCase() || !currentCustomer.emailVerified);

  const savePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !pinHasChanges) return;
    setErr('');
    if (!isValidPinShape(newPin)) return setErr('The new password / PIN must be 4–64 characters (numbers, letters, and special characters allowed; no spaces).');
    if (newPin !== newPin2) return setErr('The two new passwords do not match.');
    setBusy(true);
    try {
      const r = await changeCustomerPin(curPin, newPin);
      if (!r.ok) return setErr(r.error || 'Could not change the password.');
      close();
      setOk('Your login password / PIN has been updated.');
      window.setTimeout(() => setOk(''), 4000);
    } finally {
      setBusy(false);
    }
  };

  const sendForgotCode = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy || forgotCooldown > 0) return;
    setErr('');
    setForgotErrDetail(null);
    setForgotBlacklistedReason(null);
    if (!currentCustomer.phone) {
      return setErr('No phone number found on this account.');
    }
    setBusy(true);
    try {
      const r = await forgotCustomerPin(currentCustomer.phone);
      if (!r.ok) {
        if (r.blacklisted) {
          setForgotBlacklistedReason(r.blacklistReason || '');
        } else {
          setForgotErrDetail(r.errorDetail || null);
        }
        return setErr(r.error || 'Could not send the verification code.');
      }
      setForgotMasked(r.maskedEmail || currentCustomer.email || 'your e-mail');
      setForgotCooldown(30);
      setForgotStep(2);
    } catch {
      const errMsg = 'Could not reach the shop server to send the reset code.';
      setErr(errMsg);
      setForgotErrDetail(
        buildClientErrorDetail({
          status: 0,
          data: null,
          fallbackTitle: 'Cannot reach the shop server',
          fallbackMessage: errMsg,
          audience: 'customer'
        })
      );
    } finally {
      setBusy(false);
    }
  };

  const submitForgotReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErr('');
    setForgotErrDetail(null);
    setForgotBlacklistedReason(null);
    if (!/^\d{6}$/.test(forgotCode)) return setErr('Please enter the 6-digit verification code from your e-mail.');
    if (!isValidPinShape(forgotNewPin)) return setErr('The new password / PIN must be 4–64 characters (numbers, letters, and special characters allowed; no spaces).');
    if (forgotNewPin !== forgotNewPin2) return setErr('The two new passwords do not match.');
    setBusy(true);
    try {
      const r = await resetCustomerPin(currentCustomer.phone, forgotCode, forgotNewPin);
      if (!r.ok) {
        if (r.blacklisted) {
          setForgotBlacklistedReason(r.blacklistReason || '');
        }
        return setErr(r.error || 'Could not reset your password.');
      }
      close();
      setOk('Your new password / PIN has been saved.');
      window.setTimeout(() => setOk(''), 4000);
    } catch {
      setErr('Connection error. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const saveEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !emailHasChanges) return;
    setErr('');
    if (!emailReady(em)) return setErr('Please enter your e-mail and the 6-digit verification code.');
    if (currentCustomer.hasLoginPin && !isValidPinShape(curPin)) return setErr('Please enter your current password / PIN to confirm.');
    setBusy(true);
    try {
      const r = await setCustomerRecoveryEmail(em.email, { code: em.code || undefined, skipVerify: em.skip, currentPin: curPin || undefined });
      if (!r.ok) return setErr(r.error || 'Could not save the e-mail.');
      close();
      setOk('Your recovery e-mail has been saved.');
      window.setTimeout(() => setOk(''), 4000);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="customer-security">
      {ok && (
        <div role="status" className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-xs font-medium text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>{ok}</span>
        </div>
      )}

      <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border-y border-zinc-200 dark:border-zinc-800">
        {/* Login Password / PIN Row */}
        <div className="py-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-center text-zinc-700 dark:text-zinc-300 shrink-0">
                <KeyRound size={16} />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  Login Password / PIN
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  {currentCustomer.hasLoginPin ? 'Active · Supports numbers, letters & symbols' : 'Not set yet · Recommended'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => (open === 'pin' ? close() : (close(), setOpen('pin')))}
              className="min-h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-900 whitespace-nowrap shrink-0 inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <span>{open === 'pin' ? 'Close' : currentCustomer.hasLoginPin ? 'Change password' : 'Set password'}</span>
              {open !== 'pin' && <ChevronRight size={13} className="text-zinc-400" />}
            </button>
          </div>

          {open === 'pin' && (
            <form onSubmit={savePin} className="mt-4 pt-4 border-t border-zinc-100 dark:border-zinc-800/80 space-y-3">
              {err && (
                <div role="alert" className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-start gap-2">
                  <AlertCircle size={14} className="mt-0.5 shrink-0" />
                  <span>{err}</span>
                </div>
              )}
              {currentCustomer.hasLoginPin && (
                <div>
                  <PinField label="Current password / PIN" placeholder="Enter current password or PIN" value={curPin} onChange={setCurPin} autoComplete="current-password" />
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      setOpen('forgot');
                    }}
                    className="mt-1.5 text-xs font-semibold text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 underline underline-offset-2 cursor-pointer transition-colors"
                  >
                    Forgot current password / PIN? Create a new password
                  </button>
                </div>
              )}
              <PinField
                label="New password / PIN"
                placeholder="Numbers, letters & symbols (4–64 chars)"
                hint="Use 4–64 characters: numbers, letters, and special characters (e.g. @, #, !)."
                value={newPin}
                onChange={setNewPin}
                autoComplete="new-password"
              />
              <div>
                <PinField label="Confirm new password / PIN" placeholder="Repeat new password or PIN" value={newPin2} onChange={setNewPin2} autoComplete="new-password" />
                {pinMatchState === 'match' && (
                  <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400 mt-1 flex items-center gap-1">
                    <Check size={12} /> Passwords match
                  </p>
                )}
                {pinMatchState === 'mismatch' && (
                  <p className="text-xs font-medium text-rose-600 dark:text-rose-400 mt-1">
                    Passwords do not match yet
                  </p>
                )}
              </div>
              <NoChangesNotice show={!pinHasChanges} />
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={close}
                  className="min-h-10 px-4 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 rounded-xl cursor-pointer transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || !pinHasChanges}
                  className={`min-h-10 px-4 text-xs font-semibold rounded-xl transition-colors ${
                    !busy && pinHasChanges
                      ? 'bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 cursor-pointer'
                      : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
                  }`}
                >
                  {busy ? 'Saving…' : 'Update password'}
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Forgot Password Row (directly below Login PIN change option) */}
        <div className="py-4" data-testid="profile-forgot-password-row">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-center text-zinc-700 dark:text-zinc-300 shrink-0">
                <RotateCcw size={16} />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  Forgot Password
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  {hasVerifiedRecoveryEmail
                    ? 'Create a new password using a verification code sent to your e-mail'
                    : currentCustomer.email
                    ? 'Verify your recovery e-mail below to enable password reset'
                    : 'Add a recovery e-mail below to reset a forgotten password'}
                </p>
              </div>
            </div>
            <button
              type="button"
              data-testid="profile-forgot-password-toggle"
              onClick={() => (open === 'forgot' ? close() : (close(), setOpen('forgot')))}
              className="min-h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-900 whitespace-nowrap shrink-0 inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <span>{open === 'forgot' ? 'Close' : 'Reset'}</span>
              {open !== 'forgot' && <ChevronRight size={13} className="text-zinc-400" />}
            </button>
          </div>

          {open === 'forgot' && (
            <div className="mt-4 pt-4 border-t border-zinc-100 dark:border-zinc-800/80 space-y-3" data-testid="profile-forgot-password-panel">
              {forgotBlacklistedReason !== null ? (
                <BlacklistNoticeBanner
                  message={err}
                  reason={forgotBlacklistedReason}
                  attemptedVia="phone"
                  identifier={currentCustomer.phone}
                />
              ) : forgotErrDetail ? (
                <EmailErrorBanner errorText={err} detail={forgotErrDetail} kind="customer" />
              ) : err ? (
                <div role="alert" className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-start gap-2">
                  <AlertCircle size={14} className="mt-0.5 shrink-0" />
                  <span>{err}</span>
                </div>
              ) : null}

              {!hasVerifiedRecoveryEmail ? (
                <div className="space-y-3">
                  <p className="text-xs leading-relaxed text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/70 rounded-xl p-3">
                    {currentCustomer.email
                      ? 'Your recovery e-mail needs to be verified before a password reset code can be sent. Verify it in Recovery e-mail below, or contact the shop if you cannot remember your current password / PIN.'
                      : 'A verified recovery e-mail is needed to create a new password without your current password / PIN. Add one in Recovery e-mail below first.'}
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={close}
                      className="min-h-10 px-4 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 rounded-xl cursor-pointer transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        close();
                        setOpen('email');
                      }}
                      className="min-h-10 px-4 text-xs font-semibold rounded-xl bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 cursor-pointer transition-colors"
                    >
                      {currentCustomer.email ? 'Go to Recovery e-mail' : 'Add recovery e-mail'}
                    </button>
                  </div>
                </div>
              ) : forgotStep === 1 ? (
                <form onSubmit={sendForgotCode} className="space-y-3">
                  <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                    Forgot your current password / PIN? We will send a 6-digit verification code to{' '}
                    <span className="font-semibold text-zinc-900 dark:text-zinc-100 break-all">{currentCustomer.email}</span>{' '}
                    so you can create a new password.
                  </p>
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={close}
                      className="min-h-10 px-4 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 rounded-xl cursor-pointer transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busy || forgotCooldown > 0}
                      className={`min-h-10 px-4 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors ${
                        !busy && forgotCooldown <= 0
                          ? 'bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 cursor-pointer'
                          : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
                      }`}
                    >
                      {busy ? <Loader2 size={14} className="animate-spin" /> : <Mail size={14} />}
                      <span className="tabular-nums">
                        {busy
                          ? 'Sending…'
                          : forgotCooldown > 0
                          ? `Wait (${forgotCooldown}s)`
                          : 'Send verification code'}
                      </span>
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={submitForgotReset} className="space-y-3">
                  <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400 flex items-start gap-1.5">
                    <CheckCircle2 size={14} className="shrink-0 mt-0.5" />
                    <span>
                      Code sent to <strong className="break-all">{forgotMasked}</strong>. Check your inbox (and Spam or Promotions).
                    </span>
                  </p>

                  <div>
                    <label className={LABEL}>6-digit verification code</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      placeholder="000000"
                      value={forgotCode}
                      onChange={(e) => {
                        setForgotCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                        setErr('');
                      }}
                      aria-label="Password reset verification code"
                      className={`${INPUT} font-mono tabular-nums text-center text-base tracking-[0.45em]`}
                    />
                  </div>

                  <PinField
                    label="New password / PIN"
                    placeholder="Numbers, letters & symbols (4–64 chars)"
                    hint="Use 4–64 characters: numbers, letters, and special characters (e.g. @, #, !)."
                    value={forgotNewPin}
                    onChange={(v) => {
                      setForgotNewPin(v);
                      setErr('');
                    }}
                    autoComplete="new-password"
                  />

                  <div>
                    <PinField
                      label="Confirm new password / PIN"
                      placeholder="Repeat new password or PIN"
                      value={forgotNewPin2}
                      onChange={(v) => {
                        setForgotNewPin2(v);
                        setErr('');
                      }}
                      autoComplete="new-password"
                    />
                    {forgotPinMatchState === 'match' && (
                      <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400 mt-1 flex items-center gap-1">
                        <Check size={12} /> Passwords match
                      </p>
                    )}
                    {forgotPinMatchState === 'mismatch' && (
                      <p className="text-xs font-medium text-rose-600 dark:text-rose-400 mt-1">
                        Passwords do not match yet
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busy || forgotCooldown > 0}
                      onClick={() => sendForgotCode()}
                      className={`text-xs font-medium tabular-nums transition-colors ${
                        !busy && forgotCooldown <= 0
                          ? 'text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white underline underline-offset-2 cursor-pointer'
                          : 'text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
                      }`}
                    >
                      {forgotCooldown > 0 ? `Resend code (${forgotCooldown}s)` : 'Resend code'}
                    </button>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={close}
                        className="min-h-10 px-4 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 rounded-xl cursor-pointer transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={busy || !/^\d{6}$/.test(forgotCode) || !isValidPinShape(forgotNewPin) || forgotNewPin !== forgotNewPin2}
                        className={`min-h-10 px-4 text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-1.5 transition-colors ${
                          !busy && /^\d{6}$/.test(forgotCode) && isValidPinShape(forgotNewPin) && forgotNewPin === forgotNewPin2
                            ? 'bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 cursor-pointer'
                            : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
                        }`}
                      >
                        {busy && <Loader2 size={14} className="animate-spin" />}
                        <span>{busy ? 'Creating…' : 'Create new password'}</span>
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Recovery Email Row */}
        <div className="py-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-center text-zinc-700 dark:text-zinc-300 shrink-0">
                <Mail size={16} />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                  Recovery e-mail
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 break-all">
                  {currentCustomer.email ? (
                    <>
                      <span className="text-zinc-700 dark:text-zinc-300">{currentCustomer.email}</span>
                      {' · '}
                      <span className={currentCustomer.emailVerified ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-amber-700 dark:text-amber-400 font-medium'}>
                        {currentCustomer.emailVerified ? 'Verified' : 'Needs verification'}
                      </span>
                    </>
                  ) : (
                    'Not added yet · Needed for password reset'
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => (open === 'email' ? close() : (close(), setOpen('email')))}
              className="min-h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-900 dark:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-900 whitespace-nowrap shrink-0 inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <span>
                {open === 'email'
                  ? 'Close'
                  : currentCustomer.email
                  ? currentCustomer.emailVerified
                    ? 'Change'
                    : 'Verify'
                  : 'Add'}
              </span>
              {open !== 'email' && <ChevronRight size={13} className="text-zinc-400" />}
            </button>
          </div>

          {open === 'email' && (
            <form onSubmit={saveEmail} className="mt-4 pt-4 border-t border-zinc-100 dark:border-zinc-800/80 space-y-3">
              {err && (
                <div role="alert" className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-start gap-2">
                  <AlertCircle size={14} className="mt-0.5 shrink-0" />
                  <span>{err}</span>
                </div>
              )}
              {currentCustomer.hasLoginPin && (
                <PinField label="Current password / PIN (to confirm)" placeholder="Enter current password or PIN" value={curPin} onChange={setCurPin} autoComplete="current-password" />
              )}
              <RecoveryEmailField purpose="email" value={em} onChange={setEm} label="Recovery e-mail address" />
              <NoChangesNotice show={!emailHasChanges} />
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={close}
                  className="min-h-10 px-4 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 rounded-xl cursor-pointer transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || !emailHasChanges || !emailReady(em)}
                  className={`min-h-10 px-4 text-xs font-semibold rounded-xl transition-colors ${
                    !busy && emailHasChanges && emailReady(em)
                      ? 'bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 cursor-pointer'
                      : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
                  }`}
                >
                  {busy ? 'Saving…' : 'Save e-mail'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      <div className="flex items-start gap-2.5 text-xs text-zinc-500 dark:text-zinc-400">
        <ShieldCheck size={15} className="text-zinc-400 dark:text-zinc-500 shrink-0 mt-0.5" />
        <p>Your password / PIN and recovery e-mail protect your saved delivery address and order history across devices.</p>
      </div>
    </div>
  );
};

/**
 * Accounts made before PINs existed (or without a recovery e-mail) cannot use the shop until both are set.
 * It cannot be closed; the only other choice is to log out.
 */
export const CustomerSetupGate: React.FC = () => {
  const { currentCustomer, isCustomerAuthenticated, changeCustomerPin, setCustomerRecoveryEmail, logoutCustomer } = useStore();
  const [curPin, setCurPin] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [em, setEm] = useState<EmailVerifyValue>(emptyEmailValue);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const needPin = !currentCustomer?.hasLoginPin;
  const needEmail = !currentCustomer?.email;
  if (!currentCustomer || !isCustomerAuthenticated || (!needPin && !needEmail)) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErr('');
    if (needEmail && !emailReady(em)) return setErr('Please enter your e-mail and the 6-digit code we send to it.');
    if (needEmail && !needPin && !isValidPinShape(curPin)) return setErr('Please enter your current password / PIN.');
    if (needPin) {
      if (!isValidPinShape(pin)) return setErr('Password / PIN must be 4–64 characters (numbers, letters, and special characters allowed; no spaces).');
      if (pin !== pin2) return setErr('The two passwords do not match.');
    }
    setBusy(true);
    try {
      if (needEmail) {
        const r = await setCustomerRecoveryEmail(em.email, { code: em.code || undefined, skipVerify: em.skip, currentPin: needPin ? undefined : curPin });
        if (!r.ok) return setErr(r.error || 'Could not save the e-mail.');
      }
      if (needPin) {
        const r = await changeCustomerPin('', pin);
        if (!r.ok) return setErr(r.error || 'Could not save the password.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4 overflow-y-auto" role="dialog" aria-modal="true" aria-label="Secure your account" data-testid="setup-gate">
      <form onSubmit={submit} className="w-full max-w-md bg-white dark:bg-zinc-950 rounded-2xl shadow-2xl border border-zinc-200 dark:border-zinc-800 p-6 space-y-4 max-h-[92vh] overflow-y-auto">
        <div className="space-y-1.5">
          <div className="w-11 h-11 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-center text-zinc-900 dark:text-zinc-100 mb-3">
            <KeyRound size={20} />
          </div>
          <h2 className="font-display text-xl font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            Secure your account
          </h2>
          <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
            To keep your orders and address safe, please {needPin && needEmail ? 'create a login password / PIN and add a recovery e-mail' : needPin ? 'create a login password / PIN' : 'add a recovery e-mail'}.
          </p>
        </div>

        {err && (
          <div role="alert" className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-xl text-xs font-medium text-rose-700 dark:text-rose-300">
            {err}
          </div>
        )}

        {needEmail && !needPin && <PinField label="Your current password / PIN" placeholder="Enter current password or PIN" value={curPin} onChange={setCurPin} autoComplete="current-password" />}
        {needEmail && <RecoveryEmailField purpose="email" value={em} onChange={setEm} />}
        {needPin && (
          <>
            <PinField
              label="Create a password / PIN *"
              placeholder="Numbers, letters & symbols (4–64 chars)"
              value={pin}
              onChange={setPin}
              autoComplete="new-password"
              hint="Use 4–64 characters: numbers, letters, and special characters (e.g. @, #, !)."
            />
            <PinField label="Confirm password / PIN *" placeholder="Repeat password or PIN" value={pin2} onChange={setPin2} autoComplete="new-password" />
          </>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full min-h-11 py-2.5 text-sm font-semibold bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 rounded-xl cursor-pointer transition-colors disabled:opacity-50"
        >
          {busy ? 'Saving…' : 'Save and continue'}
        </button>

        <button
          type="button"
          onClick={() => logoutCustomer()}
          className="w-full min-h-9 text-xs text-zinc-500 hover:text-rose-600 dark:hover:text-rose-400 font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
        >
          <LogOut size={13} /> Sign out instead
        </button>
      </form>
    </div>
  );
};
