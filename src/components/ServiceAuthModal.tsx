import React, { useState, useEffect } from 'react';
import { EmailErrorBanner } from './EmailErrorBanner';
import { buildClientErrorDetail, type ParsedSmtpError } from '../ops/smtpErrorParser';
import { useStore } from '../context/StoreContext';
import { vibrateOnWrongCredentials } from '../utils/authHaptics';
import { X, Headphones, Truck, Eye, EyeOff, KeyRound, User, Mail, Check, Send } from 'lucide-react';

export const ServiceAuthModal: React.FC = () => {
  const {
    isServiceAuthOpen,
    setIsServiceAuthOpen,
    isServiceLoggedIn,
    loginService,
    setActivePortal,
    setCurrentScreen
  } = useStore();

  const [step, setStep] = useState<'login' | 'forgot' | 'verify' | 'reset'>('login');
  const [staffId, setStaffId] = useState('');
  const [passkeyInput, setPasskeyInput] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [errorDetail, setErrorDetail] = useState<ParsedSmtpError | null>(null);
  const [successMsg, setSuccessMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Recovery states
  const [recoveryInput, setRecoveryInput] = useState('');
  const [verifyCode, setVerifyCode] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPasskey, setNewPasskey] = useState('');
  const [confirmPasskey, setConfirmPasskey] = useState('');

  const clearErrors = () => {
    setErrorMsg('');
    setErrorDetail(null);
  };

  useEffect(() => {
    if (isServiceAuthOpen) {
      setStaffId('');
      setPasskeyInput('');
      clearErrors();
      setSuccessMsg('');
      setStep('login');
      setRecoveryInput('');
      setVerifyCode('');
      setResetToken('');
      setNewPasskey('');
      setConfirmPasskey('');
    }
  }, [isServiceAuthOpen]);

  useEffect(() => {
    if (!isServiceAuthOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsServiceAuthOpen(false);
        setStaffId('');
        setPasskeyInput('');
        setStep('login');
        clearErrors();
        setSuccessMsg('');
        if (!isServiceLoggedIn) {
          setActivePortal('customer');
          setCurrentScreen('welcome');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isServiceAuthOpen, isServiceLoggedIn, setIsServiceAuthOpen, setActivePortal, setCurrentScreen]);

  if (!isServiceAuthOpen) return null;

  const handleClose = () => {
    setIsServiceAuthOpen(false);
    setStaffId('');
    setPasskeyInput('');
    setStep('login');
    clearErrors();
    setSuccessMsg('');
    if (!isServiceLoggedIn) {
      setActivePortal('customer');
      setCurrentScreen('welcome');
    }
  };

  const isServiceLoginReady = staffId.trim().length > 0 && passkeyInput.trim().length >= 4;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearErrors();

    if (!staffId.trim()) {
      setErrorMsg('Please enter your Manager ID or Registered Phone.');
      return;
    }

    if (passkeyInput.trim().length < 4) {
      setErrorMsg('Manager passkey must be at least 4 characters.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await loginService(passkeyInput.trim(), staffId.trim());
      if (res.success) {
        setActivePortal('service');
        setCurrentScreen('store');
        setIsServiceAuthOpen(false);
        setPasskeyInput('');
        setStaffId('');
      } else {
        const msg = res.error || 'Invalid Manager ID/Phone or Passkey. Please verify your credentials.';
        setErrorMsg(msg);
        vibrateOnWrongCredentials(msg);
      }
    } catch {
      setErrorMsg('Network error communicating with authentication server.');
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
      setErrorMsg('Please enter a valid email address.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/auth/send-verification-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanInput, purpose: 'forgot_password', role: 'service' })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        const msg = data?.error || (res.status >= 500
          ? `Server returned HTTP ${res.status} while trying to connect to the email service.`
          : 'Failed to dispatch verification code. Please check your details and try again.');
        setErrorMsg(msg);
        setErrorDetail(
          buildClientErrorDetail({
            status: res.status,
            data,
            fallbackTitle: 'Could not send reset verification email',
            fallbackMessage: msg,
            audience: 'staff'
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
        setSuccessMsg(`Verification code sent to ${cleanInput}. Please check your inbox.`);
      }
    } catch {
      const msg = 'Could not reach the shop server to send the verification email.';
      setErrorMsg(msg);
      setErrorDetail(
        buildClientErrorDetail({
          status: 0,
          data: null,
          fallbackTitle: 'Cannot reach the shop server',
          fallbackMessage: msg,
          audience: 'staff'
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
      setErrorMsg('Please enter the complete 6-digit verification code.');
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
          purpose: 'forgot_password',
          role: 'service'
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error || 'Incorrect verification code. Please check your email and try again.');
        return;
      }

      if (data.resetToken) {
        setResetToken(data.resetToken);
      }
      setStep('reset');
      setSuccessMsg('Code verified! Enter your new manager passkey below.');
    } catch {
      const msg = 'Could not reach the shop server during code verification.';
      setErrorMsg(msg);
      setErrorDetail(
        buildClientErrorDetail({
          status: 0,
          data: null,
          fallbackTitle: 'Cannot reach the shop server',
          fallbackMessage: msg,
          audience: 'staff'
        })
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearErrors();
    if (newPasskey.trim().length < 4) {
      setErrorMsg('New passkey must be at least 4 characters long.');
      return;
    }
    if (newPasskey.trim() !== confirmPasskey.trim()) {
      setErrorMsg('New passkey and confirm passkey do not match.');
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
          newPassword: newPasskey.trim(),
          role: 'service'
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error || 'Failed to reset manager passkey.');
        return;
      }

      setSuccessMsg('Manager passkey reset successfully! Please sign in with your Manager ID and new passkey.');
      setTimeout(() => {
        setStep('login');
        setStaffId('');
        setPasskeyInput('');
        setNewPasskey('');
        setConfirmPasskey('');
        setSuccessMsg('');
      }, 1500);
    } catch {
      const msg = 'Could not reach the shop server while saving the new passkey.';
      setErrorMsg(msg);
      setErrorDetail(
        buildClientErrorDetail({
          status: 0,
          data: null,
          fallbackTitle: 'Cannot reach the shop server',
          fallbackMessage: msg,
          audience: 'staff'
        })
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Service Staff Sign In"
      onClick={handleClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 animate-in fade-in duration-150 cursor-pointer overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-sm bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-teal-200 dark:border-teal-900/60 p-6 flex flex-col cursor-default"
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
          <div className="w-13 h-13 mx-auto bg-teal-100 dark:bg-teal-950/70 border border-teal-300 dark:border-teal-700 rounded-2xl flex items-center justify-center text-teal-700 dark:text-teal-300 mb-2 shadow-xs">
            <Truck size={26} />
          </div>
          <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
            {step === 'login'
              ? 'Manager Portal (All Orders)'
              : step === 'forgot'
              ? 'Recover Manager Passkey'
              : step === 'verify'
              ? 'Enter Verification Code'
              : 'Set New Manager Passkey'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {step === 'login'
              ? 'Manager access to oversee and fulfill customer orders and delivery dispatch.'
              : step === 'forgot'
              ? 'Enter the registered Reset Email to receive a verification code.'
              : step === 'verify'
              ? 'Enter the 6-digit recovery code.'
              : 'Create a new secure passkey for Manager access.'}
          </p>
        </div>

        {(errorMsg || errorDetail) && (
          <EmailErrorBanner
            errorText={errorMsg}
            detail={errorDetail}
            kind="manager"
            className="mb-4"
          />
        )}

        {successMsg && (
          <div className="mb-4 p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/50 rounded-lg text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-2">
            <Check size={15} className="shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* STEP: LOGIN */}
        {step === 'login' && (
          <form onSubmit={handleLoginSubmit} autoComplete="off" className="space-y-3.5">
            {/* Manager ID or Registered Phone */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 uppercase tracking-wider">
                Manager ID or Registered Phone *
              </label>
              <div className="relative">
                <input
                  type="text"
                  required
                  value={staffId}
                  onChange={(e) => setStaffId(e.target.value)}
                  className="w-full px-3 py-2 pl-9 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500 font-mono"
                />
                <User size={16} className="absolute left-3 top-2.5 text-slate-400" />
              </div>
            </div>

            {/* Passkey Input */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                  Manager Passkey / Password *
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setStep('forgot');
                    clearErrors();
                    setSuccessMsg('');
                  }}
                  className="text-xs text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 font-semibold underline underline-offset-2 transition-colors cursor-pointer"
                >
                  Forgot Passkey?
                </button>
              </div>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  value={passkeyInput}
                  onChange={(e) => setPasskeyInput(e.target.value)}
                  placeholder="Enter manager passkey"
                  className="w-full px-3 py-2 pl-9 pr-10 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100 font-mono"
                />
                <KeyRound size={16} className="absolute left-3 top-2.5 text-slate-400" />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={!isServiceLoginReady || isSubmitting}
              className={`w-full py-2.5 px-4 font-bold rounded-lg shadow transition-all text-sm flex items-center justify-center gap-2 mt-2 ${
                isServiceLoginReady && !isSubmitting
                  ? 'bg-teal-700 hover:bg-teal-800 active:scale-[0.98] text-white cursor-pointer'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed shadow-none'
              }`}
            >
              <Headphones size={16} />
              <span>{isSubmitting ? 'Authenticating...' : 'Enter Manager Hub'}</span>
            </button>
          </form>
        )}

        {/* STEP: FORGOT PASSKEY */}
        {step === 'forgot' && (
          <form onSubmit={handleForgotSubmit} className="space-y-3.5 text-left">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 uppercase tracking-wide">
                Registered Reset Email
              </label>
              <div className="relative">
                <input
                  type="email"
                  required
                  placeholder="Enter registered recovery email"
                  value={recoveryInput}
                  onChange={(e) => setRecoveryInput(e.target.value)}
                  className="w-full px-3 py-2 pl-9 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
                <Mail size={16} className="absolute left-3 top-2.5 text-slate-400" />
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 bg-teal-600 hover:bg-teal-700 active:scale-[0.98] disabled:opacity-50 text-white font-bold rounded-xl shadow transition-all text-sm cursor-pointer flex items-center justify-center gap-1.5 mt-2"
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
              className="w-full text-center text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 py-1 cursor-pointer"
            >
              ← Back to Manager Login
            </button>
          </form>
        )}

        {/* STEP: VERIFY CODE */}
        {step === 'verify' && (
          <form onSubmit={handleVerifySubmit} className="space-y-3.5 text-left">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 uppercase tracking-wide">
                6-Digit Verification Code
              </label>
              <div className="relative">
                <input
                  type="text"
                  required
                  maxLength={6}
                  placeholder="123456"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, ''))}
                  className="w-full px-3 py-2 pl-9 text-lg font-mono tracking-widest text-center bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
                <KeyRound size={16} className="absolute left-3 top-3 text-slate-400" />
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 bg-teal-600 hover:bg-teal-700 active:scale-[0.98] disabled:opacity-50 text-white font-bold rounded-xl shadow transition-all text-sm cursor-pointer flex items-center justify-center gap-1.5 mt-2"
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
              className="w-full text-center text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 py-1 cursor-pointer"
            >
              ← Change Email
            </button>
          </form>
        )}

        {/* STEP: RESET PASSKEY */}
        {step === 'reset' && (
          <form onSubmit={handleResetSubmit} className="space-y-3.5 text-left">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 uppercase tracking-wide">
                New Manager Passkey
              </label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  minLength={4}
                  placeholder="Min 4 characters"
                  value={newPasskey}
                  onChange={(e) => setNewPasskey(e.target.value)}
                  className="w-full px-3 py-2 pl-9 pr-10 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500 font-mono"
                />
                <KeyRound size={16} className="absolute left-3 top-2.5 text-slate-400" />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  title={showPass ? 'Hide passkey' : 'Show passkey'}
                >
                  {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 uppercase tracking-wide">
                Confirm New Passkey
              </label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  minLength={4}
                  placeholder="Repeat new passkey"
                  value={confirmPasskey}
                  onChange={(e) => setConfirmPasskey(e.target.value)}
                  className="w-full px-3 py-2 pl-9 pr-10 text-sm bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-500 font-mono"
                />
                <KeyRound size={16} className="absolute left-3 top-2.5 text-slate-400" />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  title={showPass ? 'Hide passkey' : 'Show passkey'}
                >
                  {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 bg-teal-600 hover:bg-teal-700 active:scale-[0.98] disabled:opacity-50 text-white font-bold rounded-xl shadow transition-all text-sm cursor-pointer flex items-center justify-center gap-1.5 mt-2"
            >
              <Check size={16} />
              <span>{isSubmitting ? 'Updating Passkey...' : 'Set New Passkey'}</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
