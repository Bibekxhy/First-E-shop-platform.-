import React, { useState, useEffect, useRef } from 'react';
import { EmailErrorBanner } from './EmailErrorBanner';
import { buildClientErrorDetail, type ParsedSmtpError } from '../ops/smtpErrorParser';
import { useStore, type OwnerApprovalPending } from '../context/StoreContext';
import { OwnerApprovalPanel } from './OwnerApprovalPanel';
import { useInputDissolveClear } from '../hooks/useInputDissolveClear';
import { vibrateOnWrongCredentials } from '../utils/authHaptics';
import { X, Shield, Lock, User, Mail, Check, KeyRound, Send, Eye, EyeOff } from 'lucide-react';

export const OwnerAuthModal: React.FC = () => {
  const {
    isOwnerAuthOpen,
    setIsOwnerAuthOpen,
    isOwnerLoggedIn,
    loginOwner,
    setCurrentScreen,
    setActivePortal
  } = useStore();

  const [step, setStep] = useState<'login' | 'forgot' | 'verify' | 'reset'>('login');
  const [pending, setPending] = useState<OwnerApprovalPending | null>(null); // a new device waiting for the owner's e-mail approval
  const [ownerIdInput, setOwnerIdInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [errorDetail, setErrorDetail] = useState<ParsedSmtpError | null>(null);
  const [errorShakeTick, setErrorShakeTick] = useState(0);
  const [successMsg, setSuccessMsg] = useState('');

  // Password Recovery / Reset Email states
  const [recoveryInput, setRecoveryInput] = useState('');
  const [verifyCode, setVerifyCode] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const ownerIdInputRef = useRef<HTMLInputElement | null>(null);
  const recoveryInputRef = useRef<HTMLInputElement | null>(null);

  const ownerIdDissolve = useInputDissolveClear({
    value: ownerIdInput,
    onClear: () => {
      setOwnerIdInput('');
      setErrorMsg('');
      setErrorDetail(null);
    },
    inputRef: ownerIdInputRef
  });

  const recoveryDissolve = useInputDissolveClear({
    value: recoveryInput,
    onClear: () => {
      setRecoveryInput('');
      setErrorMsg('');
      setErrorDetail(null);
    },
    inputRef: recoveryInputRef
  });

  const triggerError = (msg: string, detail: ParsedSmtpError | null = null) => {
    setErrorMsg(msg);
    setErrorDetail(detail);
    setErrorShakeTick((n) => n + 1);
  };

  const clearErrors = () => {
    setErrorMsg('');
    setErrorDetail(null);
  };

  useEffect(() => {
    if (isOwnerAuthOpen) {
      setOwnerIdInput('');
      setPasswordInput('');
      clearErrors();
      setSuccessMsg('');
      setStep('login');
      setPending(null);
      setRecoveryInput('');
      setVerifyCode('');
      setResetToken('');
      setNewPassword('');
      setConfirmPassword('');
    }
  }, [isOwnerAuthOpen]);

  useEffect(() => {
    if (!isOwnerAuthOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOwnerAuthOpen(false);
        setOwnerIdInput('');
        setPasswordInput('');
        setStep('login');
        clearErrors();
        setSuccessMsg('');
        if (!isOwnerLoggedIn) {
          setActivePortal('customer');
          setCurrentScreen('welcome');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOwnerAuthOpen, isOwnerLoggedIn, setIsOwnerAuthOpen, setActivePortal, setCurrentScreen]);

  if (!isOwnerAuthOpen) return null;

  const completeLogin = () => {
    setOwnerIdInput('');
    setPasswordInput('');
    setPending(null);
    setActivePortal('owner');
    setIsOwnerAuthOpen(false);
    setCurrentScreen('store');
  };

  const isOwnerLoginReady = ownerIdInput.trim().length > 0 && passwordInput.trim().length >= 4;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearErrors();
    if (!ownerIdInput.trim() || !passwordInput.trim()) {
      triggerError('Please enter both your Owner ID/Phone and Password.');
      return;
    }
    if (passwordInput.trim().length < 4) {
      triggerError('Password must be at least 4 characters.');
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await loginOwner(passwordInput, ownerIdInput);
      if (res.pending) { setPending(res.pending); return; }
      if (res.success) {
        completeLogin();
      } else {
        const msg = res.error || 'Incorrect Owner ID/Phone or Password. Please verify your credentials.';
        triggerError(msg);
        vibrateOnWrongCredentials(msg);
      }
    } catch {
      triggerError('Network error communicating with authentication server.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearErrors();
    setSuccessMsg('');
    const cleanInput = recoveryInput.trim().toLowerCase();

    if (!cleanInput || !cleanInput.includes('@') || !cleanInput.includes('.')) {
      triggerError('Please enter a valid email address.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/auth/send-verification-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanInput, purpose: 'forgot_password' })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        const msg = data?.error || (res.status >= 500
          ? `Server returned HTTP ${res.status} while trying to connect to the email service.`
          : 'Failed to dispatch verification code. Please check your details and try again.');
        triggerError(
          msg,
          buildClientErrorDetail({
            status: res.status,
            data,
            fallbackTitle: 'Could not send reset verification email',
            fallbackMessage: msg,
            audience: 'owner'
          })
        );
        return;
      }

      setStep('verify');
      setVerifyCode('');
      setResetToken('');
      if (data.devCode) {
        setSuccessMsg(`Verification code: ${data.devCode} (Email service unconfigured: enter this code below).`);
      } else {
        setSuccessMsg(`Verification code sent to ${cleanInput}. Please check your email inbox and enter the 6-digit code.`);
      }
    } catch {
      const msg = 'Could not reach the shop server to send the verification email.';
      triggerError(
        msg,
        buildClientErrorDetail({
          status: 0,
          data: null,
          fallbackTitle: 'Cannot reach the shop server',
          fallbackMessage: msg,
          audience: 'owner'
        })
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearErrors();
    const cleanCode = verifyCode.trim();
    if (!cleanCode || cleanCode.length !== 6) {
      triggerError('Please enter the complete 6-digit verification code.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/auth/verify-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: recoveryInput.trim().toLowerCase(),
          code: cleanCode,
          purpose: 'forgot_password'
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        triggerError(data?.error || 'Incorrect verification code. Please check your email and try again.');
        return;
      }

      if (data.resetToken) {
        setResetToken(data.resetToken);
      }
      setStep('reset');
      setSuccessMsg('Code verified! Enter your new owner password below.');
    } catch {
      const msg = 'Could not reach the shop server during code verification.';
      triggerError(
        msg,
        buildClientErrorDetail({
          status: 0,
          data: null,
          fallbackTitle: 'Cannot reach the shop server',
          fallbackMessage: msg,
          audience: 'owner'
        })
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearErrors();
    if (newPassword.trim().length < 8) {
      triggerError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword.trim() !== confirmPassword.trim()) {
      triggerError('New password and confirm password do not match.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: recoveryInput.trim().toLowerCase(),
          resetToken,
          newPassword: newPassword.trim()
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        triggerError(data?.error || 'Failed to reset password.');
        return;
      }

      setSuccessMsg('Owner password reset successfully! Please sign in with your Owner ID and new password.');
      setTimeout(() => {
        setStep('login');
        setOwnerIdInput('');
        setPasswordInput('');
        setNewPassword('');
        setConfirmPassword('');
        setSuccessMsg('');
      }, 1500);
    } catch {
      const msg = 'Could not reach the shop server while saving the new password.';
      triggerError(
        msg,
        buildClientErrorDetail({
          status: 0,
          data: null,
          fallbackTitle: 'Cannot reach the shop server',
          fallbackMessage: msg,
          audience: 'owner'
        })
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClose = () => {
    setIsOwnerAuthOpen(false);
    setOwnerIdInput('');
    setPasswordInput('');
    setStep('login');
    clearErrors();
    setSuccessMsg('');
    if (!isOwnerLoggedIn) {
      setActivePortal('customer');
      setCurrentScreen('welcome');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Owner Sign In"
      onClick={handleClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4 animate-in fade-in duration-150 cursor-pointer overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-sm bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 flex flex-col cursor-default"
      >
        {/* Close Button × */}
        <button
          onClick={handleClose}
          className="absolute top-4 right-4 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1 rounded-md cursor-pointer transition-colors"
          aria-label="Close"
        >
          <X size={20} />
        </button>

        {/* Modal Header */}
        <div className="text-center mb-5">
          <div className="w-12 h-12 mx-auto bg-amber-500/10 border border-amber-500/20 rounded-2xl flex items-center justify-center text-amber-600 dark:text-amber-400 mb-2">
            <Shield size={24} />
          </div>
          <h2 className="text-xl font-black tracking-tight text-slate-900 dark:text-white">
            {step === 'login'
              ? 'Owner Management Hub'
              : step === 'forgot'
              ? 'Forgot Password'
              : step === 'verify'
              ? 'Enter Verification Code'
              : 'Set New Password'}
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            {step === 'login'
              ? 'Enter your Owner ID and Password to manage store inventory.'
              : step === 'forgot'
              ? 'Enter your registered Reset Email to receive a verification code.'
              : step === 'verify'
              ? 'Enter the 6-digit recovery code.'
              : 'Create a new secure password for your Owner account.'}
          </p>
        </div>

        {(errorMsg || errorDetail) && (
          <div key={`owner-modal-err-${errorShakeTick}`} className="np-owner-error-shake mb-4">
            <EmailErrorBanner
              errorText={errorMsg}
              detail={errorDetail}
              kind="owner"
            />
          </div>
        )}

        {successMsg && (
          <div className="mb-4 p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/50 rounded-xl text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <Check size={15} className="shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* STEP: LOGIN */}
        {step === 'login' && pending && (
          <OwnerApprovalPanel
            pending={pending}
            onApproved={completeLogin}
            onCancel={() => setPending(null)}
            onBackupCode={async (code) => {
              const r = await loginOwner(passwordInput, ownerIdInput, code);
              if (r.success) { completeLogin(); return null; }
              return r.error || 'Could not sign in with that code.';
            }}
          />
        )}
        {step === 'login' && !pending && (
          <form onSubmit={handleLoginSubmit} noValidate autoComplete="off" className="space-y-3.5 text-left">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 uppercase tracking-wide">
                Owner ID or Registered Phone *
              </label>
              <div
                key={`modal-owner-id-${errorMsg ? errorShakeTick : 0}`}
                className={`relative ${errorMsg ? 'np-owner-error-shake' : ''}`}
              >
                <input
                  ref={ownerIdInputRef}
                  type="text"
                  required
                  value={ownerIdInput}
                  onChange={(e) => {
                    ownerIdDissolve.cancelDissolve();
                    setOwnerIdInput(e.target.value);
                    if (errorMsg) clearErrors();
                  }}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  data-lpignore="true"
                  aria-invalid={Boolean(errorMsg)}
                  className={`w-full px-3 py-2 pl-9 pr-9 text-sm bg-slate-50 dark:bg-slate-800 border rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 font-mono transition-colors ${
                    errorMsg
                      ? 'border-rose-400 dark:border-rose-500/80 focus:ring-rose-500/30'
                      : 'border-slate-300 dark:border-slate-700 focus:ring-amber-500'
                  }`}
                />
                {ownerIdDissolve.dissolvingText && (
                  <span
                    aria-hidden="true"
                    className="np-input-dissolve-ghost pointer-events-none select-none absolute inset-y-0 left-9 right-9 flex items-center text-sm font-mono text-slate-900 dark:text-white truncate"
                  >
                    {ownerIdDissolve.dissolvingText}
                  </span>
                )}
                <User size={16} className="absolute left-3 top-2.5 text-slate-400" />
                {(ownerIdInput || ownerIdDissolve.isClearing) && (
                  <button
                    type="button"
                    onClick={ownerIdDissolve.triggerClear}
                    aria-label="Clear Owner ID"
                    className={`absolute right-2 top-1.5 w-6 h-6 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer transition-colors ${
                      ownerIdDissolve.isClearing ? 'np-clear-btn-dissolve pointer-events-none' : 'np-clear-btn-in'
                    }`}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 uppercase tracking-wide">
                Owner Password
              </label>
              <div
                key={`modal-owner-pw-${errorMsg ? errorShakeTick : 0}`}
                className={`relative ${errorMsg ? 'np-owner-error-shake' : ''}`}
              >
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  placeholder="Enter owner password"
                  value={passwordInput}
                  onChange={(e) => {
                    setPasswordInput(e.target.value);
                    if (errorMsg) clearErrors();
                  }}
                  autoComplete="new-password"
                  data-lpignore="true"
                  aria-invalid={Boolean(errorMsg)}
                  className={`w-full px-3 py-2 pl-9 pr-10 text-sm bg-slate-50 dark:bg-slate-800 border rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 transition-colors ${
                    errorMsg
                      ? 'border-rose-400 dark:border-rose-500/80 focus:ring-rose-500/30'
                      : 'border-slate-300 dark:border-slate-700 focus:ring-amber-500'
                  }`}
                />
                <Lock size={16} className="absolute left-3 top-2.5 text-slate-400" />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors focus:outline-none cursor-pointer"
                  title={showPass ? 'Hide password' : 'Show password'}
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                >
                  {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={!isOwnerLoginReady || isSubmitting}
              className={`w-full py-2.5 px-4 font-bold rounded-xl shadow transition-all text-sm flex items-center justify-center gap-1.5 mt-2 ${
                isOwnerLoginReady && !isSubmitting
                  ? 'bg-amber-600 hover:bg-amber-700 active:scale-98 text-white cursor-pointer'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed shadow-none'
              }`}
            >
              <Shield size={16} />
              <span>{isSubmitting ? 'Unlocking...' : 'Unlock Owner Hub'}</span>
            </button>

            <div className="flex justify-center items-center pt-2">
              <button
                type="button"
                onClick={() => {
                  setStep('forgot');
                  clearErrors();
                  setSuccessMsg('');
                }}
                className="text-xs font-semibold text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 underline underline-offset-2 transition-colors cursor-pointer"
              >
                Forgot Password?
              </button>
            </div>
          </form>
        )}

        {/* STEP: FORGOT PASSWORD (RESET EMAIL) */}
        {step === 'forgot' && (
          <form onSubmit={handleForgotSubmit} noValidate className="space-y-3.5 text-left">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Registered Reset Email Address *
              </label>
              <div
                key={`modal-recovery-email-${errorMsg ? errorShakeTick : 0}`}
                className={`relative ${errorMsg ? 'np-owner-error-shake' : ''}`}
              >
                <input
                  ref={recoveryInputRef}
                  type="text"
                  required
                  value={recoveryInput}
                  onChange={(e) => {
                    recoveryDissolve.cancelDissolve();
                    setRecoveryInput(e.target.value);
                    if (errorMsg) clearErrors();
                  }}
                  aria-invalid={Boolean(errorMsg)}
                  className={`w-full px-3 py-2 pl-9 pr-9 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border rounded-xl text-slate-900 dark:text-white transition-colors ${
                    errorMsg
                      ? 'border-rose-400 dark:border-rose-500/80'
                      : 'border-slate-300 dark:border-slate-700'
                  }`}
                />
                {recoveryDissolve.dissolvingText && (
                  <span
                    aria-hidden="true"
                    className="np-input-dissolve-ghost pointer-events-none select-none absolute inset-y-0 left-9 right-9 flex items-center text-xs sm:text-sm text-slate-900 dark:text-white truncate"
                  >
                    {recoveryDissolve.dissolvingText}
                  </span>
                )}
                <Mail size={15} className="absolute left-3 top-2.5 text-slate-400" />
                {(recoveryInput || recoveryDissolve.isClearing) && (
                  <button
                    type="button"
                    onClick={recoveryDissolve.triggerClear}
                    aria-label="Clear email address"
                    className={`absolute right-2 top-1.5 w-6 h-6 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer transition-colors ${
                      recoveryDissolve.isClearing ? 'np-clear-btn-dissolve pointer-events-none' : 'np-clear-btn-in'
                    }`}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                Enter the Reset Email configured in your Owner Hub.
              </p>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 active:scale-98 disabled:opacity-60 text-white font-bold rounded-xl text-xs sm:text-sm transition-all shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
            >
              <Send size={15} />
              <span>{isSubmitting ? 'Sending Code...' : 'Send Verification Code'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStep('login');
                clearErrors();
                setSuccessMsg('');
              }}
              className="w-full text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 text-center cursor-pointer pt-1"
            >
              Back to Sign In
            </button>
          </form>
        )}

        {/* STEP: VERIFY 6-DIGIT CODE */}
        {step === 'verify' && (
          <form onSubmit={handleVerifySubmit} className="space-y-3.5 text-left">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 text-center">
                Enter 6-Digit Verification Code
              </label>
              <input
                type="text"
                required
                maxLength={6}
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, ''))}
                placeholder="------"
                className="w-full px-3 py-2.5 text-center text-lg tracking-[0.3em] font-mono font-black bg-slate-50 dark:bg-slate-800 border border-blue-400 rounded-xl text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-blue-500"
              />
              <p className="text-[11px] text-slate-500 text-center mt-1">
                Enter the real 6-digit code received in your email.
              </p>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 active:scale-98 disabled:opacity-60 text-white font-bold rounded-xl text-xs sm:text-sm transition-all shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
            >
              <Check size={16} />
              <span>{isSubmitting ? 'Verifying...' : 'Verify Code'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStep('forgot');
                clearErrors();
              }}
              className="w-full text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 text-center cursor-pointer pt-1"
            >
              Change Email
            </button>
          </form>
        )}

        {/* STEP: SET NEW PASSWORD */}
        {step === 'reset' && (
          <form onSubmit={handleResetSubmit} className="space-y-3.5 text-left">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                New Owner Password *
              </label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  minLength={8}
                  placeholder="Min 8 characters"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 pl-9 pr-10 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white font-mono"
                />
                <KeyRound size={15} className="absolute left-3 top-2.5 text-slate-400" />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors focus:outline-none cursor-pointer"
                  title={showPass ? 'Hide password' : 'Show password'}
                >
                  {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Confirm New Password *
              </label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  placeholder="Repeat new password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full px-3 py-2 pl-9 pr-10 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white font-mono"
                />
                <KeyRound size={15} className="absolute left-3 top-2.5 text-slate-400" />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors focus:outline-none cursor-pointer"
                  title={showPass ? 'Hide password' : 'Show password'}
                >
                  {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 active:scale-98 disabled:opacity-60 text-white font-bold rounded-xl text-xs sm:text-sm transition-all shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
            >
              <Check size={16} />
              <span>{isSubmitting ? 'Saving...' : 'Save New Password'}</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
