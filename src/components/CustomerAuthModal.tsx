import { LiveLockText } from './LiveLockText';
import { EmailErrorBanner } from './EmailErrorBanner';
import { BlacklistNoticeBanner } from './BlacklistNoticeBanner';
import { OwnerApprovalPanel } from './OwnerApprovalPanel';
import { buildClientErrorDetail, type ParsedSmtpError } from '../ops/smtpErrorParser';
import React, { useState, useId, useEffect, useRef, useCallback } from 'react';
import { useStore, type OwnerApprovalPending } from '../context/StoreContext';
import { DISTRICT_NAMES, getWardsForLocalUnit, getSortedLocalUnits, hasVerifiedWards } from '../data/nepalLocations';
import { PinField, isValidPinShape, isValidEmailShape, getPinValidationError } from './CustomerSecurity';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { GoogleGmailPickerField, type SelectedGoogleGmail } from './GoogleGmailPickerField';
import { vibrateOnWrongCredentials } from '../utils/authHaptics';
import {
  X,
  ArrowLeft,
  ChevronDown,
  LogIn,
  User,
  Sparkles
} from 'lucide-react';
import { resolvePageDecor } from '../data/pageDecorThemes';
import {
  HeaderDecorTrim,
  HeaderFestiveParticles,
  PageDecorAtmosphere,
} from './PageDecorAtmosphere';

export const isValidNepalPhone = (phone: string): boolean => {
  const digits = phone.replace(/\D/g, '');
  return digits.length === 10 && (digits.startsWith('98') || digits.startsWith('97'));
};

export const CustomerAuthModal: React.FC = () => {
  const {
    isCustomerAuthOpen,
    setIsCustomerAuthOpen,
    registerCustomer,
    loginUnified,
    forgotCustomerPin,
    resetCustomerPin,
    currentCustomer,
    isOwnerLoggedIn,
    isServiceLoggedIn,
    setCurrentScreen,
    setActivePortal,
    settings
  } = useStore();

  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>('login');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Standard Sign-In fields (accepts mobile number, email, or username seamlessly)
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginBlacklistedReason, setLoginBlacklistedReason] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<OwnerApprovalPending | null>(null);

  // Forgot Password
  const [forgotPhone, setForgotPhone] = useState('');
  const [forgotStep, setForgotStep] = useState<1 | 2>(1);
  const [forgotMasked, setForgotMasked] = useState('');
  const [forgotCode, setForgotCode] = useState('');
  const [forgotPin, setForgotPin] = useState('');
  const [forgotPin2, setForgotPin2] = useState('');
  const [forgotError, setForgotError] = useState('');
  const [forgotErrorDetail, setForgotErrorDetail] = useState<ParsedSmtpError | null>(null);
  const [forgotBlacklistedReason, setForgotBlacklistedReason] = useState<string | null>(null);

  // Register: Password + direct Google Gmail picker (manual email+OTP kept as backend fallback only)
  const [regPin, setRegPin] = useState('');
  const [regPin2, setRegPin2] = useState('');
  const [regGoogleGmail, setRegGoogleGmail] = useState<SelectedGoogleGmail>(null);

  // Register Fields
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [district, setDistrict] = useState('Kathmandu');
  const [selectedUnit, setSelectedUnit] = useState('Kathmandu Metropolitan City');
  const [wardNo, setWardNo] = useState('1');
  const [place, setPlace] = useState('');
  const [registerError, setRegisterError] = useState('');
  const [registerBlacklistedReason, setRegisterBlacklistedReason] = useState<string | null>(null);

  const loginIdInputId = useId();
  const dialogTitleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const nameInputId = useId();
  const phoneInputId = useId();
  const districtSelectId = useId();
  const unitSelectId = useId();
  const wardSelectId = useId();
  const placeInputId = useId();

  const handleClose = useCallback(() => {
    setIsCustomerAuthOpen(false);
    setLoginError('');
    setLoginBlacklistedReason(null);
    setRegisterError('');
    setRegisterBlacklistedReason(null);
    setForgotError('');
    setForgotErrorDetail(null);
    setForgotBlacklistedReason(null);
    setPendingApproval(null);
    setRegGoogleGmail(null);
    if (!currentCustomer?.customerNumber && !isOwnerLoggedIn && !isServiceLoggedIn) {
      setCurrentScreen('welcome');
    }
  }, [currentCustomer?.customerNumber, isOwnerLoggedIn, isServiceLoggedIn, setCurrentScreen, setIsCustomerAuthOpen]);

  useDialogA11y({
    isOpen: isCustomerAuthOpen,
    containerRef: dialogRef,
    onClose: handleClose
  });

  useEffect(() => {
    if (isCustomerAuthOpen) {
      setMode('login');
      setPendingApproval(null);
    }
  }, [isCustomerAuthOpen]);

  useEffect(() => {
    setLoginError('');
    setLoginBlacklistedReason(null);
    setRegisterError('');
    setRegisterBlacklistedReason(null);
    setForgotError('');
    setForgotErrorDetail(null);
    setForgotBlacklistedReason(null);
    setPendingApproval(null);
    if (mode !== 'forgot') {
      setForgotStep(1);
      setForgotCode('');
      setForgotPin('');
      setForgotPin2('');
    }
  }, [mode, isCustomerAuthOpen]);

  if (!isCustomerAuthOpen) return null;

  const localUnitOptions = getSortedLocalUnits(district);
  const availableWards = getWardsForLocalUnit(district, localUnitOptions.includes(selectedUnit) ? selectedUnit : '');

  const isPhoneValid = isValidNepalPhone(phone);
  const hasLoginId = loginIdentifier.trim().length > 0;
  const loginPasswordLength = loginPassword.trim().length;
  const hasMinLoginPassword = loginPasswordLength >= 4;
  const isLoginPasswordTooShort = loginPasswordLength > 0 && loginPasswordLength < 4;
  const isLoginReady = hasLoginId && hasMinLoginPassword;
  const canSubmitLogin = isLoginReady && !isSubmitting;

  const forgotIsEmailMode = /[a-zA-Z@]/.test(forgotPhone);
  const isForgotIdentifierValid = forgotIsEmailMode ? isValidEmailShape(forgotPhone) : isValidNepalPhone(forgotPhone);
  const isForgotResetReady = /^\d{6}$/.test(forgotCode) && isValidPinShape(forgotPin) && forgotPin === forgotPin2;

  const isRegisterFormValid =
    name.trim().length >= 2 &&
    isPhoneValid &&
    district &&
    selectedUnit &&
    wardNo &&
    isValidPinShape(regPin) &&
    regPin === regPin2 &&
    Boolean(regGoogleGmail?.idToken && regGoogleGmail?.email);

  const finishRoleRedirect = (role: 'customer' | 'owner' | 'service') => {
    setActivePortal(role);
    setIsCustomerAuthOpen(false);
    setCurrentScreen('store');
    setLoginIdentifier('');
    setLoginPassword('');
    setPendingApproval(null);
  };

  // Standard Sign-In Handler
  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setLoginError('');
    setLoginBlacklistedReason(null);

    const trimmed = loginIdentifier.trim();
    if (!trimmed) {
      setLoginError('Please enter your mobile number or email.');
      return;
    }
    if (loginPassword.trim().length < 4) {
      setLoginError('Password must be at least 4 characters.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await loginUnified(trimmed, loginPassword);
      if (res.pending) {
        setPendingApproval(res.pending);
        return;
      }
      if (res.success && res.role) {
        finishRoleRedirect(res.role);
      } else {
        setLoginPassword('');
        if (res.blacklisted) {
          setLoginIdentifier('');
          setLoginError('');
          setLoginBlacklistedReason(null);
        } else {
          const msg = res.error || 'Invalid login details. Please check your credentials and try again.';
          setLoginError(msg);
          if (!res.needsPin) {
            vibrateOnWrongCredentials(msg);
          }
        }
      }
    } catch {
      setLoginError('Connection error. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Standard Registration Handler
  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setRegisterError('');
    setRegisterBlacklistedReason(null);

    if (!isPhoneValid) {
      setRegisterError('Phone number must be 10 digits starting with 98 or 97.');
      return;
    }

    if (!isValidPinShape(regPin)) {
      setRegisterError('Password must be 4–64 characters (numbers, letters, and special characters allowed; no spaces).');
      return;
    }
    if (regPin !== regPin2) {
      setRegisterError('The two passwords do not match.');
      return;
    }
    if (!regGoogleGmail?.idToken || !regGoogleGmail?.email) {
      setRegisterError('Please select your Gmail account from your phone to verify your e-mail.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await registerCustomer(
        {
          name: name.trim(),
          phone: phone.trim(),
          district,
          municipality: selectedUnit,
          wardNo: wardNo || '1',
          place: place.trim() || undefined
        },
        { pin: regPin, email: regGoogleGmail.email, googleIdToken: regGoogleGmail.idToken }
      );

      if (result.error) {
        if (result.blacklisted) {
          setRegPin('');
          setRegPin2('');
          setRegisterError('');
          setRegisterBlacklistedReason(null);
        } else {
          setRegisterError(result.error);
        }
        return;
      }

      setActivePortal('customer');
      setIsCustomerAuthOpen(false);
      setCurrentScreen('store');
      setName('');
      setPhone('');
      setPlace('');
      setRegPin('');
      setRegPin2('');
      setRegGoogleGmail(null);
    } catch {
      setRegisterError('Registration failed. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForgotSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isSubmitting) return;
    setForgotError('');
    setForgotErrorDetail(null);
    setForgotBlacklistedReason(null);
    if (!isForgotIdentifierValid) {
      setForgotError('Please enter your registered 10-digit mobile number (starting with 98 or 97).');
      return;
    }
    setIsSubmitting(true);
    try {
      const r = await forgotCustomerPin(forgotPhone);
      if (!r.ok) {
        if (r.blacklisted) {
          setForgotError('');
          setForgotBlacklistedReason(null);
        } else {
          setForgotErrorDetail(r.errorDetail || null);
          setForgotError(r.error || 'Could not send the code.');
        }
        return;
      }
      setForgotMasked(r.maskedEmail || 'your e-mail');
      setForgotStep(2);
    } catch {
      const msg = 'Could not reach the server. Please try again.';
      setForgotError(msg);
      setForgotErrorDetail(
        buildClientErrorDetail({
          status: 0,
          data: null,
          fallbackTitle: 'Cannot reach the server',
          fallbackMessage: msg,
          audience: 'customer'
        })
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForgotReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setForgotError('');
    setForgotErrorDetail(null);
    setForgotBlacklistedReason(null);
    if (!/^\d{6}$/.test(forgotCode)) {
      setForgotError('Please enter the 6-digit code from your e-mail.');
      return;
    }
    const forgotPinErr = getPinValidationError(forgotPin);
    if (forgotPinErr) {
      setForgotError(forgotPinErr);
      return;
    }
    if (forgotPin !== forgotPin2) {
      setForgotError('The two passwords do not match.');
      return;
    }
    setIsSubmitting(true);
    try {
      const r = await resetCustomerPin(forgotPhone, forgotCode, forgotPin);
      if (!r.ok) {
        if (r.blacklisted) {
          setForgotPin('');
          setForgotPin2('');
          setForgotError('');
          setForgotBlacklistedReason(null);
        } else {
          setForgotError(r.error || 'Could not reset the password.');
        }
        return;
      }
      setActivePortal('customer');
      setIsCustomerAuthOpen(false);
      setCurrentScreen('store');
      setMode('login');
      setLoginIdentifier('');
      setLoginPassword('');
      setForgotPhone('');
    } catch {
      setForgotError('Connection error. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const decor = resolvePageDecor(settings);
  const decorDark = decor.forceDark || settings.theme === 'dark';

  return (
    <div
      onClick={handleClose}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 animate-in fade-in duration-150 cursor-pointer overflow-y-auto"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={dialogTitleId}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-md rounded-2xl shadow-2xl border flex flex-col max-h-[92vh] overflow-hidden cursor-default ${
          decor.forceDark
            ? 'dark bg-[#0e111d] text-slate-100 border-white/15'
            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
        }`}
        style={
          decor.active
            ? {
                borderColor: decorDark ? decor.theme.surfaceBorderDark : decor.theme.surfaceBorderLight,
                boxShadow: `0 24px 50px -12px ${decor.hangingBarPalette.glow}, 0 12px 24px -8px rgba(0,0,0,0.35)`,
              }
            : undefined
        }
      >
        <PageDecorAtmosphere
          theme={decor.theme}
          active={decor.active}
          effectLevel={decor.effectLevel}
          variant="contained"
        />

        {/* Themed Top Decorative Header Band (shown when a festive/offer theme or live sale is active) */}
        {decor.hasHeaderBg && (
          <div className="relative z-10 shrink-0 overflow-hidden">
            <div
              className="relative overflow-hidden px-5 py-3 flex items-center justify-between gap-2"
              style={{
                background: decor.theme.headerBg,
                color: decor.theme.headerText,
              }}
            >
              <HeaderFestiveParticles
                theme={decor.theme}
                active={decor.active}
                isDiscountLive={decor.isDiscountLive}
                effectLevel={decor.effectLevel}
                compact
              />
              <div className="relative z-10 flex items-center gap-1.5 min-w-0">
                <Sparkles size={14} className="shrink-0" style={{ color: decor.theme.headerMuted }} aria-hidden="true" />
                <span
                  className="text-xs font-extrabold uppercase tracking-wider truncate"
                  style={{
                    textShadow: decor.headerIsLight
                      ? '0 1px 8px rgba(255,255,255,0.85)'
                      : '0 1px 6px rgba(0,0,0,0.45)',
                  }}
                >
                  {decor.barTitle || decor.theme.shortName}
                </span>
              </div>
              <button
                type="button"
                onClick={handleClose}
                className={`relative z-10 p-1 -mr-1 rounded-lg cursor-pointer transition-colors shrink-0 ${
                  decor.headerIsLight
                    ? 'bg-white/60 hover:bg-white/85 border border-black/10'
                    : 'bg-black/20 hover:bg-white/15 border border-white/15'
                }`}
                style={{ color: decor.theme.headerText }}
                aria-label="Close"
              >
                <X size={19} />
              </button>
            </div>
            <HeaderDecorTrim theme={decor.theme} active={true} className="relative z-10" />
          </div>
        )}

        <div className="relative z-10 p-5 sm:p-6 overflow-y-auto flex-1">
          {/* Close Button (standard position when no festive band is shown) */}
          {!decor.hasHeaderBg && (
            <button
              type="button"
              onClick={handleClose}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1 rounded-lg cursor-pointer transition-colors"
              aria-label="Close"
            >
              <X size={20} />
            </button>
          )}

          {/* Modal Header */}
          <div className="text-center mb-4">
            <div
              className={`w-11 h-11 mx-auto rounded-full border flex items-center justify-center mb-2 ${
                decor.active
                  ? 'border-white/25 shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
              }`}
              style={
                decor.active
                  ? {
                      backgroundColor: decor.theme.accentBg,
                      color: decor.theme.accentText,
                    }
                  : undefined
              }
            >
              <User size={21} />
            </div>
            <h2 id={dialogTitleId} className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              {mode === 'login'
                ? pendingApproval
                  ? 'Verify Sign In'
                  : 'Sign In'
                : mode === 'forgot'
                ? 'Reset Password'
                : 'Create Account'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {mode === 'login'
                ? pendingApproval
                  ? 'Confirm this sign-in to continue'
                  : 'Sign in with your account credentials'
                : mode === 'forgot'
                ? 'We will e-mail a verification code to your recovery e-mail'
                : 'Enter your details to create an account'}
            </p>
          </div>

        {/* ================= SIGN IN MODE ================= */}
        {mode === 'login' ? (
          pendingApproval ? (
            <OwnerApprovalPanel
              pending={pendingApproval}
              onApproved={() => finishRoleRedirect('owner')}
              onCancel={() => setPendingApproval(null)}
              onBackupCode={async (code) => {
                const r = await loginUnified(loginIdentifier.trim(), loginPassword, code);
                if (r.success && r.role) {
                  finishRoleRedirect(r.role);
                  return null;
                }
                return r.error || 'Could not sign in with that code.';
              }}
            />
          ) : (
            <div className="space-y-4">
              {loginBlacklistedReason !== null ? (
                <BlacklistNoticeBanner
                  message={loginError}
                  reason={loginBlacklistedReason}
                  attemptedVia={/[a-zA-Z@]/.test(loginIdentifier) ? 'email' : 'phone'}
                  identifier={loginIdentifier.trim()}
                />
              ) : loginError ? (
                <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-xl text-xs font-bold text-red-600 dark:text-red-400 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />
                  <LiveLockText text={loginError} kind="customer" />
                </div>
              ) : null}

              <form onSubmit={handleLoginSubmit} className="space-y-3.5">
                <div>
                  <label
                    htmlFor={loginIdInputId}
                    className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                  >
                    Mobile Number or Email *
                  </label>
                  <input
                    id={loginIdInputId}
                    type="text"
                    required
                    maxLength={120}
                    value={loginIdentifier}
                    onChange={(e) => {
                      setLoginIdentifier(e.target.value);
                      setLoginError('');
                      setLoginBlacklistedReason(null);
                    }}
                    placeholder="Enter mobile number or email"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    autoFocus
                    className={`w-full min-h-11 px-3.5 py-2.5 text-sm bg-white dark:bg-zinc-900 border rounded-xl text-zinc-950 dark:text-zinc-50 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 transition-colors focus:outline-none focus:ring-2 ${
                      isLoginReady
                        ? 'border-emerald-500 dark:border-emerald-500/80 focus:ring-emerald-500/60 focus:border-emerald-500'
                        : 'border-zinc-300 dark:border-zinc-700 focus:ring-zinc-900 dark:focus:ring-zinc-100 focus:border-transparent'
                    }`}
                  />
                </div>

                <div>
                  <PinField
                    label="Password *"
                    placeholder="Enter password"
                    value={loginPassword}
                    onChange={(v) => {
                      setLoginPassword(v);
                      setLoginError('');
                    }}
                    autoComplete="current-password"
                    required
                    validationState={
                      isLoginReady
                        ? 'valid'
                        : isLoginPasswordTooShort
                        ? 'invalid'
                        : 'neutral'
                    }
                  />
                  <div className="flex items-center justify-between gap-2 mt-1.5">
                    {isLoginPasswordTooShort ? (
                      <span className="text-[11px] font-medium text-red-600 dark:text-red-400">
                        Minimum 4 characters ({loginPasswordLength}/4)
                      </span>
                    ) : (
                      <span />
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (isValidNepalPhone(loginIdentifier) || isValidEmailShape(loginIdentifier)) {
                          setForgotPhone(loginIdentifier.trim());
                        }
                        setMode('forgot');
                      }}
                      className="text-xs font-semibold text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 underline underline-offset-2 transition-colors cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={!canSubmitLogin}
                  className={`w-full py-2.5 px-4 font-bold rounded-xl shadow-xs transition-all text-sm flex items-center justify-center gap-2 ${
                    canSubmitLogin
                      ? decor.active
                        ? 'hover:brightness-110 cursor-pointer active:scale-98'
                        : 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer active:scale-98'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                  }`}
                  style={
                    canSubmitLogin && decor.active
                      ? {
                          backgroundColor: decor.theme.accentBg,
                          color: decor.theme.accentText,
                        }
                      : undefined
                  }
                >
                  {isSubmitting ? (
                    <span>Signing in...</span>
                  ) : (
                    <>
                      <LogIn size={15} />
                      <span>Sign In</span>
                    </>
                  )}
                </button>
              </form>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-center">
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setSelectedUnit(localUnitOptions[0] || '');
                    setWardNo('1');
                  }}
                  className="w-full py-2.5 px-4 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold rounded-xl transition-colors cursor-pointer text-xs flex items-center justify-center gap-1.5"
                >
                  <User size={14} />
                  <span>Don&apos;t have an account? Create Account</span>
                </button>
              </div>
            </div>
          )
        ) : mode === 'forgot' ? (
          /* ================= FORGOT PASSWORD ================= */
          <div className="space-y-3.5" data-testid="forgot-pin">
            {forgotBlacklistedReason !== null ? (
              <BlacklistNoticeBanner
                message={forgotError}
                reason={forgotBlacklistedReason}
                attemptedVia={forgotIsEmailMode ? 'email' : 'phone'}
                identifier={forgotPhone.trim()}
              />
            ) : (forgotError || forgotErrorDetail) ? (
              <EmailErrorBanner
                errorText={forgotError}
                detail={forgotErrorDetail}
                kind="customer"
              />
            ) : null}
            {forgotStep === 1 ? (
              <form onSubmit={handleForgotSend} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Registered mobile number *
                  </label>
                  <div className="relative">
                    {!forgotIsEmailMode && (
                      <span className="absolute left-3.5 top-2.5 text-xs font-bold text-slate-400">+977</span>
                    )}
                    <input
                      type="tel"
                      required
                      maxLength={120}
                      value={forgotPhone}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const next = /[a-zA-Z@]/.test(raw) ? raw : raw.replace(/\D/g, '').slice(0, 10);
                        setForgotPhone(next);
                        setForgotError('');
                        setForgotErrorDetail(null);
                        setForgotBlacklistedReason(null);
                      }}
                      autoFocus
                      aria-label="Registered mobile number"
                      className={`w-full ${forgotIsEmailMode ? 'pl-3.5' : 'pl-14'} pr-3 py-2 text-sm bg-white dark:bg-zinc-900 border rounded-xl text-zinc-950 dark:text-zinc-50 transition-colors focus:outline-none focus:ring-2 font-mono tracking-wide ${
                        isForgotIdentifierValid
                          ? 'border-emerald-500 dark:border-emerald-500/80 focus:ring-emerald-500/60 focus:border-emerald-500'
                          : 'border-zinc-300 dark:border-zinc-700 focus:ring-zinc-900 dark:focus:ring-zinc-100 focus:border-transparent'
                      }`}
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={!isForgotIdentifierValid || isSubmitting}
                  className={`w-full py-2.5 px-4 font-bold rounded-xl text-sm transition-all ${
                    isForgotIdentifierValid && !isSubmitting
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  {isSubmitting ? 'Sending...' : 'Send code to my e-mail'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleForgotReset} className="space-y-3">
                <p className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold">
                  A code was sent to {forgotMasked}. Check Spam / Promotions too.
                </p>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    6-digit code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={forgotCode}
                    onChange={(e) => {
                      setForgotCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                      setForgotError('');
                    }}
                    autoFocus
                    aria-label="Reset code"
                    className={`w-full px-3 py-2 text-sm bg-white dark:bg-zinc-900 border rounded-xl text-zinc-950 dark:text-zinc-50 transition-colors focus:outline-none focus:ring-2 font-mono tracking-[0.35em] ${
                      /^\d{6}$/.test(forgotCode)
                        ? 'border-emerald-500 dark:border-emerald-500/80 focus:ring-emerald-500/60 focus:border-emerald-500'
                        : 'border-zinc-300 dark:border-zinc-700 focus:ring-zinc-900 dark:focus:ring-zinc-100 focus:border-transparent'
                    }`}
                  />
                </div>
                <PinField
                  label="New password"
                  placeholder="Numbers, letters & symbols (4–64 chars)"
                  hint="Use 4–64 characters: numbers, letters, and special characters (e.g. @, #, !)."
                  value={forgotPin}
                  onChange={setForgotPin}
                  autoComplete="new-password"
                  validationState={
                    isValidPinShape(forgotPin)
                      ? 'valid'
                      : forgotPin.trim().length > 0
                      ? 'invalid'
                      : 'neutral'
                  }
                />
                <PinField
                  label="Confirm new password"
                  placeholder="Repeat new password"
                  value={forgotPin2}
                  onChange={setForgotPin2}
                  autoComplete="new-password"
                  validationState={
                    forgotPin2.length > 0
                      ? isValidPinShape(forgotPin) && forgotPin === forgotPin2
                        ? 'valid'
                        : 'invalid'
                      : 'neutral'
                  }
                />
                <button
                  type="submit"
                  disabled={!isForgotResetReady || isSubmitting}
                  className={`w-full py-2.5 px-4 font-bold rounded-xl text-sm transition-all ${
                    isForgotResetReady && !isSubmitting
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  {isSubmitting ? 'Checking...' : 'Set new password and sign in'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setForgotStep(1);
                    setForgotCode('');
                    setForgotError('');
                  }}
                  className="w-full text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 font-semibold cursor-pointer"
                >
                  Did not get the code? Send again
                </button>
              </form>
            )}
            <button
              type="button"
              onClick={() => setMode('login')}
              className="w-full text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 font-medium cursor-pointer flex items-center justify-center gap-1"
            >
              <ArrowLeft size={12} /> Back to sign in
            </button>
          </div>
        ) : (
          /* ================= REGISTRATION MODE ================= */
          <form onSubmit={handleRegisterSubmit} className="space-y-3">
            {registerBlacklistedReason !== null ? (
              <BlacklistNoticeBanner
                message={registerError}
                reason={registerBlacklistedReason}
                attemptedVia="signup"
              />
            ) : registerError ? (
              <div className="p-2.5 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-xl text-xs font-bold text-red-600 dark:text-red-400 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />
                <span>{registerError}</span>
              </div>
            ) : null}

            {/* Full Name */}
            <div>
              <label htmlFor={nameInputId} className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Full Name *
              </label>
              <input
                id={nameInputId}
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-1.5 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-950 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100"
              />
            </div>

            {/* Phone (Nepal 10 digits starting with 98 or 97) */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor={phoneInputId} className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Mobile Number *
                </label>
                <span className="text-[11px] font-mono text-slate-400">
                  {phone.length}/10 digits
                </span>
              </div>
              <div className="relative">
                <span className="absolute left-3 top-2 text-xs font-bold text-slate-400">
                  +977
                </span>
                <input
                  id={phoneInputId}
                  type="tel"
                  required
                  maxLength={10}
                  value={phone}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 10);
                    setPhone(digits);
                    setRegisterError('');
                  }}
                  className={`w-full pl-14 pr-3 py-1.5 text-sm bg-white dark:bg-zinc-900 border rounded-lg text-zinc-950 dark:text-zinc-50 focus:outline-none focus:ring-2 font-mono tracking-wide ${
                    isPhoneValid
                      ? 'border-emerald-500 dark:border-emerald-500/80 focus:ring-emerald-500/60'
                      : 'border-zinc-300 dark:border-zinc-700 focus:ring-zinc-900 dark:focus:ring-zinc-100'
                  }`}
                />
              </div>
            </div>

            {/* District */}
            <div>
              <label htmlFor={districtSelectId} className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                District (Nepal 77) *
              </label>
              <div className="relative">
                <select
                  id={districtSelectId}
                  value={district}
                  onChange={(e) => {
                    const newDist = e.target.value;
                    setDistrict(newDist);
                    const units = getSortedLocalUnits(newDist);
                    const defaultUnit = units[0] || '';
                    setSelectedUnit(defaultUnit);
                    setWardNo('1');
                  }}
                  className="w-full appearance-none px-3 py-1.5 pr-8 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-950 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100"
                >
                  {DISTRICT_NAMES.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-slate-500">
                  <ChevronDown size={16} />
                </div>
              </div>
            </div>

            {/* Municipality */}
            <div>
              <label htmlFor={unitSelectId} className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Municipality / Location in {district} *
              </label>
              <div className="relative">
                <select
                  id={unitSelectId}
                  value={selectedUnit}
                  onChange={(e) => {
                    setSelectedUnit(e.target.value);
                    setWardNo('1');
                  }}
                  className="w-full appearance-none px-3 py-1.5 pr-8 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-950 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100"
                >
                  {localUnitOptions.map((unit) => (
                    <option key={unit} value={unit}>
                      {unit}
                    </option>
                  ))}
                </select>
                <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-slate-500">
                  <ChevronDown size={16} />
                </div>
              </div>
            </div>

            {/* Ward No. */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor={wardSelectId} className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Ward No. *
                </label>
                <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded">
                  {hasVerifiedWards(district, selectedUnit) ? `Total ${availableWards.length} Wards Available` : 'Choose your ward'}
                </span>
              </div>
              <div className="relative">
                <select
                  id={wardSelectId}
                  value={wardNo}
                  onChange={(e) => setWardNo(e.target.value)}
                  required
                  className="w-full appearance-none px-3 py-1.5 pr-8 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-950 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100 font-medium"
                >
                  {availableWards.map((w) => (
                    <option key={w} value={w.toString()}>
                      Ward No. {w}
                    </option>
                  ))}
                </select>
                <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-slate-500">
                  <ChevronDown size={16} />
                </div>
              </div>
            </div>

            {/* Place / Area / Tole */}
            <div>
              <label htmlFor={placeInputId} className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Place / Area / Tole (Optional)
              </label>
              <input
                id={placeInputId}
                type="text"
                value={place}
                onChange={(e) => setPlace(e.target.value)}
                className="w-full px-3 py-1.5 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg text-zinc-950 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100 placeholder-zinc-400"
              />
            </div>

            {/* Password + Recovery Email */}
            <div className="pt-1 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <PinField
                label="Create a password *"
                placeholder="Numbers, letters & symbols (4–64 chars)"
                value={regPin}
                onChange={(v) => {
                  setRegPin(v);
                  setRegisterError('');
                }}
                autoComplete="new-password"
                hint="4–64 characters: numbers, letters, and special characters (e.g. @, #, !) are allowed."
                validationState={
                  isValidPinShape(regPin)
                    ? 'valid'
                    : regPin.trim().length > 0
                    ? 'invalid'
                    : 'neutral'
                }
              />
              {regPin.trim().length > 0 && getPinValidationError(regPin) && (
                <p className="text-[11px] text-red-600 dark:text-red-400 -mt-1 font-medium">
                  {getPinValidationError(regPin)}
                </p>
              )}
              <PinField
                label="Confirm password *"
                placeholder="Repeat password"
                value={regPin2}
                onChange={setRegPin2}
                autoComplete="new-password"
                validationState={
                  regPin2.length > 0
                    ? isValidPinShape(regPin) && regPin === regPin2
                      ? 'valid'
                      : 'invalid'
                    : 'neutral'
                }
              />
              {regPin2.length > 0 && regPin !== regPin2 && (
                <p className="text-[11px] text-red-600 dark:text-red-400 -mt-1 font-medium">
                  The two passwords do not match yet.
                </p>
              )}
              <GoogleGmailPickerField
                value={regGoogleGmail}
                onChange={(next) => {
                  setRegGoogleGmail(next);
                  setRegisterError('');
                }}
                onPickedProfile={(picked) => {
                  if (!name.trim() && picked.displayName) {
                    setName(picked.displayName);
                  }
                }}
                disabled={isSubmitting}
              />
            </div>

            {/* Create Account Submit */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={!isRegisterFormValid || isSubmitting}
                className={`w-full py-2.5 px-4 font-bold text-sm rounded-xl transition-all shadow-xs ${
                  isRegisterFormValid && !isSubmitting
                    ? decor.active
                      ? 'hover:brightness-110 cursor-pointer active:scale-98'
                      : 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer active:scale-98'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                }`}
                style={
                  isRegisterFormValid && !isSubmitting && decor.active
                    ? {
                        backgroundColor: decor.theme.accentBg,
                        color: decor.theme.accentText,
                      }
                    : undefined
                }
              >
                {isSubmitting ? 'Creating Account...' : 'Create Account'}
              </button>
            </div>

            <div className="text-center pt-1">
              <button
                type="button"
                onClick={() => setMode('login')}
                className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 font-medium cursor-pointer"
              >
                Already have an account? Sign In
              </button>
            </div>
          </form>
        )}
        </div>
      </div>
    </div>
  );
};
