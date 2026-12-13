import { PRIVACY_NOTICE_SAMPLE } from '../data/privacyNotice';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { cleanEmail, typeEmail, typePhone, repairEmail } from '../utils/email';
import { useStore } from '../context/StoreContext';
import {
  X,
  User,
  Shield,
  KeyRound,
  Mail,
  Store,
  CheckCircle2,
  Lock,
  Eye,
  EyeOff,
  Send,
  Loader2,
  Check,
  Copy,
  RotateCcw,
  Truck,
  Download,
  Sun,
  Moon,
  ArrowLeft,
  Phone,
  MapPin,
  AlertCircle
} from 'lucide-react';
import { cleanDeliveryFee, deliveryFeeOf } from '../utils/delivery';
import { cleanSocial } from '../utils/social';
import { copyText } from '../utils/clipboard';
import { ShirtOverlay } from './HomeThemeModal';
import { GmailConnect } from './GmailConnect';
import { OwnerBackupCodes } from './OwnerBackupCodes';
import { NoChangesNotice } from './NoChangesNotice';
import { EmailErrorBanner } from './EmailErrorBanner';
import { buildClientErrorDetail, type ParsedSmtpError } from '../ops/smtpErrorParser';
import { useSheetSwipeGesture } from '../hooks/useSheetSwipeGesture';
import { SheetGrabHandle, SheetFullScreenButton } from './SheetGrabHandle';

const authJsonHeaders = (): Record<string, string> => {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const t = sessionStorage.getItem('np_session_token');
    if (t) h['Authorization'] = `Bearer ${t}`;
  } catch { /* ignore */ }
  return h;
};

type OwnerSection = 'identity' | 'policies' | 'credentials' | 'recovery';

const INPUT_CLASS =
  'w-full min-h-11 px-3.5 py-2.5 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-xl text-zinc-950 dark:text-zinc-50 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 transition-colors focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100 focus:border-transparent';

const TEXTAREA_CLASS =
  'w-full px-3.5 py-2.5 text-sm leading-relaxed bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-xl text-zinc-950 dark:text-zinc-50 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 transition-colors focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100 focus:border-transparent resize-y';

const LABEL_CLASS = 'block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5';

const DELIVERY_PRESETS = [
  { label: 'Free', value: '0' },
  { label: 'Rs. 100', value: '100' },
  { label: 'Rs. 150', value: '150' },
  { label: 'Rs. 200', value: '200' }
] as const;

function getPasswordStrength(value: string): { score: 0 | 1 | 2 | 3; label: string } {
  const v = value.trim();
  if (!v) return { score: 0, label: '' };
  let pts = 0;
  if (v.length >= 6) pts += 1;
  if (v.length >= 10) pts += 1;
  if (/[A-Za-z]/.test(v) && /\d/.test(v)) pts += 1;
  if (/[^A-Za-z0-9]/.test(v)) pts += 1;
  if (v.length < 4 || pts <= 1) return { score: 1, label: 'Weak' };
  if (pts === 2) return { score: 2, label: 'Fair' };
  return { score: 3, label: 'Strong' };
}

const SectionBlock: React.FC<{
  title: string;
  description?: string;
  children: React.ReactNode;
}> = ({ title, description, children }) => (
  <section className="space-y-4">
    <div>
      <h3 className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">{title}</h3>
      {description && (
        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">{description}</p>
      )}
    </div>
    {children}
  </section>
);

export const OwnerProfileModal: React.FC = () => {
  const {
    isOwnerProfileOpen,
    setIsOwnerProfileOpen,
    settings,
    updateSetting,
    changeOwnerCredentials,
    changeServiceCredentials,
    exportShopDataBackup,
    saveSettingsNow,
    isDarkMode,
    toggleTheme
  } = useStore();

  const [savePhase, setSavePhase] = useState<'idle' | 'sending' | 'done'>('idle');
  const [activeSection, setActiveSection] = useState<OwnerSection>('identity');
  const [credMode, setCredMode] = useState<'owner' | 'manager'>('owner');
  const [copiedId, setCopiedId] = useState<'' | 'owner' | 'manager' | 'email'>('');

  // Owner credentials state
  const [ownerStep, setOwnerStep] = useState<'input' | 'verify'>('input');
  const [ownerIdInput, setOwnerIdInput] = useState(settings.ownerId || 'owner');
  const [ownerPasswordInput, setOwnerPasswordInput] = useState('');
  const [ownerConfirmPassword, setOwnerConfirmPassword] = useState('');
  const [showOwnerPass, setShowOwnerPass] = useState(false);
  const [ownerCodeInput, setOwnerCodeInput] = useState('');
  const [ownerLoading, setOwnerLoading] = useState(false);
  const [ownerCooldown, setOwnerCooldown] = useState(0);
  const [ownerMsg, setOwnerMsg] = useState<{ ok: boolean; text: string; detail?: ParsedSmtpError | null } | null>(null);

  // Manager credentials state
  const [managerStep, setManagerStep] = useState<'input' | 'verify'>('input');
  const [managerIdInput, setManagerIdInput] = useState(settings.serviceId || 'manager');
  const [managerPasskeyInput, setManagerPasskeyInput] = useState('');
  const [managerConfirmPasskey, setManagerConfirmPasskey] = useState('');
  const [showManagerPass, setShowManagerPass] = useState(false);
  const [managerCodeInput, setManagerCodeInput] = useState('');
  const [managerLoading, setManagerLoading] = useState(false);
  const [managerCooldown, setManagerCooldown] = useState(0);
  const [managerMsg, setManagerMsg] = useState<{ ok: boolean; text: string; detail?: ParsedSmtpError | null } | null>(null);

  // Quick backup export state
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupProgress, setBackupProgress] = useState<{ done: number; total: number } | null>(null);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);

  // Store draft state (nothing touches Hub or server until Save completes)
  type StoreInfoDraft = {
    shopName: string;
    location: string;
    deliveryInfo: string;
    deliveryFee: string;
    returnPolicy: string;
    privacyNotice: string;
    phone: string;
    whatsapp: string;
    email: string;
    facebookUrl: string;
    instagramUrl: string;
    tiktokUrl: string;
  };

  const [customizerMsg, setCustomizerMsg] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const [storeSaveFailed, setStoreSaveFailed] = useState(false);
  const wasOpenRef = useRef(false);

  const readStoreSnap = (): StoreInfoDraft => ({
    shopName: (settings.shopName || '').trim(),
    location: (settings.location || '').trim(),
    deliveryInfo: (settings.deliveryInfo || '').trim().slice(0, 1200),
    deliveryFee: String(deliveryFeeOf(settings)),
    returnPolicy: (settings.returnPolicy || '').trim().slice(0, 1200),
    privacyNotice: (settings.privacyNotice || '').trim().slice(0, 1200),
    phone: (settings.phone || '').trim(),
    whatsapp: (settings.whatsapp || '').trim(),
    email: (settings.email || '').trim(),
    facebookUrl: (settings.facebookUrl || '').trim(),
    instagramUrl: (settings.instagramUrl || '').trim(),
    tiktokUrl: (settings.tiktokUrl || '').trim()
  });

  const readInitialDraft = (): StoreInfoDraft => {
    const base = readStoreSnap();
    if (base.email && !cleanEmail(base.email)) {
      const fixed = repairEmail(base.email, [settings.recoveryEmail]);
      if (fixed) base.email = fixed;
    }
    return base;
  };

  const [storeDraft, setStoreDraft] = useState<StoreInfoDraft>(readInitialDraft);
  const [initialStoreSnap, setInitialStoreSnap] = useState<StoreInfoDraft>(readStoreSnap);

  const setDraftField = <K extends keyof StoreInfoDraft>(key: K, value: StoreInfoDraft[K]) => {
    setStoreDraft((prev) => ({ ...prev, [key]: value }));
  };

  // Real 1-second resend cooldown timers for Owner and Manager OTP verification
  useEffect(() => {
    if (ownerCooldown <= 0) return;
    const t = window.setTimeout(() => setOwnerCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [ownerCooldown]);

  useEffect(() => {
    if (managerCooldown <= 0) return;
    const t = window.setTimeout(() => setManagerCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [managerCooldown]);

  useEffect(() => {
    if (isOwnerProfileOpen && !wasOpenRef.current) {
      wasOpenRef.current = true;
      setOwnerStep('input');
      setOwnerIdInput(settings.ownerId || 'owner');
      setOwnerPasswordInput('');
      setOwnerConfirmPassword('');
      setOwnerCodeInput('');
      setOwnerLoading(false);
      setOwnerCooldown(0);
      setOwnerMsg(null);

      setManagerStep('input');
      setManagerIdInput(settings.serviceId || 'manager');
      setManagerPasskeyInput('');
      setManagerConfirmPasskey('');
      setManagerCodeInput('');
      setManagerLoading(false);
      setManagerCooldown(0);
      setManagerMsg(null);

      setCustomizerMsg(null);
      setStoreSaveFailed(false);
      setSavePhase('idle');
      setBackupStatus(null);
      setInitialStoreSnap(readStoreSnap());
      setStoreDraft(readInitialDraft());
    } else if (!isOwnerProfileOpen) {
      wasOpenRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOwnerProfileOpen]);

  useEffect(() => {
    if (!isOwnerProfileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && savePhase === 'idle') {
        setCustomizerMsg(null);
        setStoreSaveFailed(false);
        setIsOwnerProfileOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOwnerProfileOpen, savePhase, setIsOwnerProfileOpen]);

  const changedFieldCount = useMemo(() => {
    let count = 0;
    if (storeDraft.shopName.trim() !== initialStoreSnap.shopName) count++;
    if (storeDraft.location.trim() !== initialStoreSnap.location) count++;
    if (storeDraft.deliveryInfo.trim().slice(0, 1200) !== initialStoreSnap.deliveryInfo) count++;
    if (storeDraft.deliveryFee.trim() !== initialStoreSnap.deliveryFee) count++;
    if (storeDraft.returnPolicy.trim().slice(0, 1200) !== initialStoreSnap.returnPolicy) count++;
    if (storeDraft.privacyNotice.trim().slice(0, 1200) !== initialStoreSnap.privacyNotice) count++;
    if (storeDraft.phone.trim() !== initialStoreSnap.phone) count++;
    if (storeDraft.whatsapp.trim() !== initialStoreSnap.whatsapp) count++;
    if (storeDraft.email.trim() !== initialStoreSnap.email) count++;
    if (storeDraft.facebookUrl.trim() !== initialStoreSnap.facebookUrl) count++;
    if (storeDraft.instagramUrl.trim() !== initialStoreSnap.instagramUrl) count++;
    if (storeDraft.tiktokUrl.trim() !== initialStoreSnap.tiktokUrl) count++;
    return count;
  }, [storeDraft, initialStoreSnap]);

  const sheet = useSheetSwipeGesture({
    onClose: () => {
      if (savePhase !== 'idle') return;
      setCustomizerMsg(null);
      setStoreSaveFailed(false);
      setIsOwnerProfileOpen(false);
    },
    isOpen: isOwnerProfileOpen,
    disabled: savePhase !== 'idle'
  });

  if (!isOwnerProfileOpen) return null;

  const registeredEmail = (settings.recoveryEmail || settings.email || '').trim();
  const storeInfoChanged = changedFieldCount > 0;
  const canSaveStoreInfo = storeInfoChanged || storeSaveFailed;

  const ownerCredsChanged =
    ownerIdInput.trim() !== String(settings.ownerId || 'owner').trim() ||
    ownerPasswordInput.trim().length > 0 ||
    ownerConfirmPassword.trim().length > 0;

  const managerCredsChanged =
    managerIdInput.trim() !== String(settings.serviceId || 'manager').trim() ||
    managerPasskeyInput.trim().length > 0 ||
    managerConfirmPasskey.trim().length > 0;

  const ownerStrength = getPasswordStrength(ownerPasswordInput);
  const managerStrength = getPasswordStrength(managerPasskeyInput);

  const handleCloseModal = () => {
    if (savePhase !== 'idle') return;
    setCustomizerMsg(null);
    setStoreSaveFailed(false);
    setIsOwnerProfileOpen(false);
  };

  const handleCopyValue = async (kind: 'owner' | 'manager' | 'email', val: string) => {
    if (!val) return;
    if (await copyText(val)) {
      setCopiedId(kind);
      window.setTimeout(() => setCopiedId((c) => (c === kind ? '' : c)), 1800);
    }
  };

  const handleDiscardStoreChanges = () => {
    setStoreDraft(initialStoreSnap);
    setCustomizerMsg(null);
    setStoreSaveFailed(false);
  };

  // ================= CREDENTIAL HANDLERS =================
  const dispatchOwnerCode = async () => {
    setOwnerLoading(true);
    try {
      const res = await fetch('/api/auth/send-verification-code', {
        method: 'POST',
        headers: authJsonHeaders(),
        credentials: 'include',
        body: JSON.stringify({ purpose: 'change_owner_credentials' })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        const msg = data?.error || `Failed to dispatch verification code (HTTP ${res.status}).`;
        setOwnerMsg({
          ok: false,
          text: msg,
          detail: buildClientErrorDetail({
            status: res.status,
            data,
            fallbackTitle: 'Could not send verification email',
            fallbackMessage: msg,
            audience: 'owner'
          })
        });
        return;
      }
      setOwnerStep('verify');
      setOwnerCodeInput('');
      setOwnerCooldown(30);
      setOwnerMsg({
        ok: true,
        text: data.devCode
          ? `Verification code: ${data.devCode} (enter this code below).`
          : `6-digit verification code sent to ${registeredEmail}.`
      });
    } catch {
      const msg = 'Could not reach the shop server to send verification code.';
      setOwnerMsg({
        ok: false,
        text: msg,
        detail: buildClientErrorDetail({
          status: 0,
          data: null,
          fallbackTitle: 'Cannot reach the shop server',
          fallbackMessage: msg,
          audience: 'owner'
        })
      });
    } finally {
      setOwnerLoading(false);
    }
  };

  const handleInitiateOwnerChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerCredsChanged || ownerLoading) return;
    setOwnerMsg(null);
    const cleanId = ownerIdInput.trim();
    const cleanPass = ownerPasswordInput.trim();

    if (!cleanId || cleanId.length < 3) {
      setOwnerMsg({ ok: false, text: 'Owner username must be at least 3 characters.' });
      return;
    }
    const idChanged = cleanId.toLowerCase() !== String(settings.ownerId || 'owner').trim().toLowerCase();
    if (!idChanged && !cleanPass) {
      setOwnerMsg({ ok: false, text: 'Enter a new username and/or a new password first.' });
      return;
    }
    if (cleanPass && cleanPass.length < 4) {
      setOwnerMsg({ ok: false, text: 'Password must be at least 4 characters.' });
      return;
    }
    if (cleanPass !== ownerConfirmPassword.trim()) {
      setOwnerMsg({ ok: false, text: 'New password and confirmation password do not match.' });
      return;
    }
    if (!registeredEmail) {
      setOwnerMsg({
        ok: false,
        text: 'No reset e-mail is configured. Connect a Gmail in "Email & Recovery" first.'
      });
      return;
    }
    await dispatchOwnerCode();
  };

  const handleConfirmOwnerChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ownerLoading) return;
    setOwnerMsg(null);
    const code = ownerCodeInput.trim();
    if (!code || code.length !== 6) {
      setOwnerMsg({ ok: false, text: 'Please enter the complete 6-digit verification code.' });
      return;
    }
    const cleanId = ownerIdInput.trim();
    const cleanPass = ownerPasswordInput.trim();

    setOwnerLoading(true);
    try {
      const result = await changeOwnerCredentials(cleanId, cleanPass, settings.recoveryPhone, code);
      if (result && result.ok === false) {
        setOwnerMsg({ ok: false, text: result.error || 'Incorrect verification code.' });
        return;
      }
      setOwnerMsg({
        ok: true,
        text: cleanPass
          ? 'Owner username and password updated.'
          : 'Owner username updated. Use the new username on your next sign-in.'
      });
      setOwnerPasswordInput('');
      setOwnerConfirmPassword('');
      setOwnerCodeInput('');
      setOwnerStep('input');
    } catch {
      setOwnerMsg({ ok: false, text: 'Network error during credential update.' });
    } finally {
      setOwnerLoading(false);
    }
  };

  const dispatchManagerCode = async () => {
    setManagerLoading(true);
    try {
      const res = await fetch('/api/auth/send-verification-code', {
        method: 'POST',
        headers: authJsonHeaders(),
        credentials: 'include',
        body: JSON.stringify({ purpose: 'change_manager_credentials' })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        const msg = data?.error || `Failed to dispatch verification code (HTTP ${res.status}).`;
        setManagerMsg({
          ok: false,
          text: msg,
          detail: buildClientErrorDetail({
            status: res.status,
            data,
            fallbackTitle: 'Could not send verification email',
            fallbackMessage: msg,
            audience: 'staff'
          })
        });
        return;
      }
      setManagerStep('verify');
      setManagerCodeInput('');
      setManagerCooldown(30);
      setManagerMsg({
        ok: true,
        text: data.devCode
          ? `Verification code: ${data.devCode} (enter this code below).`
          : `6-digit verification code sent to ${registeredEmail}.`
      });
    } catch {
      const msg = 'Could not reach the shop server to send verification code.';
      setManagerMsg({
        ok: false,
        text: msg,
        detail: buildClientErrorDetail({
          status: 0,
          data: null,
          fallbackTitle: 'Cannot reach the shop server',
          fallbackMessage: msg,
          audience: 'staff'
        })
      });
    } finally {
      setManagerLoading(false);
    }
  };

  const handleInitiateManagerChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!managerCredsChanged || managerLoading) return;
    setManagerMsg(null);
    const cleanId = managerIdInput.trim();
    const cleanPass = managerPasskeyInput.trim();

    if (!cleanId || cleanId.length < 3) {
      setManagerMsg({ ok: false, text: 'Manager ID must be at least 3 characters.' });
      return;
    }
    const idChanged = cleanId.toLowerCase() !== String(settings.serviceId || 'manager').trim().toLowerCase();
    if (!idChanged && !cleanPass) {
      setManagerMsg({ ok: false, text: 'Enter a new Manager ID and/or a new passkey first.' });
      return;
    }
    if (cleanPass && cleanPass.length < 4) {
      setManagerMsg({ ok: false, text: 'Passkey must be at least 4 characters.' });
      return;
    }
    if (cleanPass !== managerConfirmPasskey.trim()) {
      setManagerMsg({
        ok: false,
        text: cleanPass
          ? 'New passkey and confirmation passkey do not match.'
          : 'Clear the confirm box, or type the new passkey above it.'
      });
      return;
    }
    if (!registeredEmail) {
      setManagerMsg({
        ok: false,
        text: 'No reset e-mail is configured. Connect a Gmail in "Email & Recovery" first.'
      });
      return;
    }
    await dispatchManagerCode();
  };

  const handleConfirmManagerChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (managerLoading) return;
    setManagerMsg(null);
    const code = managerCodeInput.trim();
    if (!code || code.length !== 6) {
      setManagerMsg({ ok: false, text: 'Please enter the 6-digit verification code.' });
      return;
    }
    const cleanId = managerIdInput.trim();
    const cleanPass = managerPasskeyInput.trim();

    setManagerLoading(true);
    try {
      const result = await changeServiceCredentials(cleanId, cleanPass, code);
      if (result && result.ok === false) {
        setManagerMsg({ ok: false, text: result.error || 'Incorrect verification code.' });
        return;
      }
      setManagerMsg({
        ok: true,
        text: cleanPass
          ? 'Manager ID and passkey updated.'
          : 'Manager ID updated. Existing passkey remains unchanged.'
      });
      setManagerPasskeyInput('');
      setManagerConfirmPasskey('');
      setManagerCodeInput('');
      setManagerStep('input');
    } catch {
      setManagerMsg({ ok: false, text: 'Network error updating manager credentials.' });
    } finally {
      setManagerLoading(false);
    }
  };

  // ================= STORE SAVE & LOGO LOGIC =================
  const handleSaveStoreInfo = async () => {
    if (!canSaveStoreInfo || savePhase !== 'idle') return;
    const email = storeDraft.email.trim();
    if (email && !cleanEmail(email)) {
      setCustomizerMsg({ kind: 'error', text: 'Contact email must be a single valid address like name@gmail.com.' });
      setActiveSection('identity');
      return;
    }
    for (const [label, v] of [
      ['Facebook', storeDraft.facebookUrl],
      ['Instagram', storeDraft.instagramUrl],
      ['TikTok', storeDraft.tiktokUrl]
    ] as const) {
      if ((v || '').trim() && !cleanSocial(v)) {
        setCustomizerMsg({ kind: 'error', text: `The ${label} link is not valid. Paste the full URL or clear it.` });
        setActiveSection('identity');
        return;
      }
    }
    const fee = cleanDeliveryFee(storeDraft.deliveryFee);
    if (fee === null) {
      setCustomizerMsg({ kind: 'error', text: 'Delivery fee must be a whole number in rupees (0 for free delivery).' });
      setActiveSection('policies');
      return;
    }

    const nextPartial = {
      shopName: storeDraft.shopName.trim(),
      location: storeDraft.location.trim(),
      phone: storeDraft.phone.trim(),
      whatsapp: storeDraft.whatsapp.trim(),
      email,
      deliveryInfo: storeDraft.deliveryInfo.trim().slice(0, 1200),
      deliveryFee: String(fee),
      returnPolicy: storeDraft.returnPolicy.trim().slice(0, 1200),
      privacyNotice: storeDraft.privacyNotice.trim().slice(0, 1200),
      facebookUrl: cleanSocial(storeDraft.facebookUrl),
      instagramUrl: cleanSocial(storeDraft.instagramUrl),
      tiktokUrl: cleanSocial(storeDraft.tiktokUrl)
    };

    setCustomizerMsg(null);
    setSavePhase('sending');
    const ok = await saveSettingsNow({ ...nextPartial, deliveryFee: fee }, { deferBeforeMs: 1300 });
    if (!ok) {
      setStoreSaveFailed(true);
      setSavePhase('idle');
      setCustomizerMsg({
        kind: 'error',
        text: 'Could not reach the server. Check your connection and press Save changes again.'
      });
      return;
    }

    setStoreSaveFailed(false);
    setInitialStoreSnap(nextPartial);
    setStoreDraft(nextPartial);
    setSavePhase('done');
    window.setTimeout(() => {
      setSavePhase('idle');
      setIsOwnerProfileOpen(false);
    }, 900);
  };

  const handleExportBackup = async () => {
    if (backupBusy) return;
    setBackupBusy(true);
    setBackupStatus(null);
    setBackupProgress({ done: 0, total: 1 });
    try {
      const res = await exportShopDataBackup((done, total) => setBackupProgress({ done, total }));
      if (res) {
        setBackupStatus(`Backup downloaded (${res.fileName || 'shop-backup.json'}).`);
      } else {
        setBackupStatus('Could not complete backup export. Please try again.');
      }
    } catch {
      setBackupStatus('Backup export failed. Please try again.');
    } finally {
      setBackupBusy(false);
      setBackupProgress(null);
    }
  };

  const navItems: Array<{ id: OwnerSection; label: string; shortLabel: string; icon: React.ReactNode }> = [
    { id: 'identity', label: 'Store Identity', shortLabel: 'Identity', icon: <Store size={15} /> },
    { id: 'policies', label: 'Delivery & Policies', shortLabel: 'Policies', icon: <Truck size={15} /> },
    { id: 'credentials', label: 'Access & Credentials', shortLabel: 'Access', icon: <KeyRound size={15} /> },
    { id: 'recovery', label: 'Email & Recovery', shortLabel: 'Recovery', icon: <Mail size={15} /> }
  ];

  const showStoreFooter = activeSection === 'identity' || activeSection === 'policies';
  const parsedDeliveryFee = cleanDeliveryFee(storeDraft.deliveryFee);

  const renderStrengthBar = (strength: { score: 0 | 1 | 2 | 3; label: string }) => {
    if (!strength.score) return null;
    const barColor =
      strength.score === 1
        ? 'bg-rose-500'
        : strength.score === 2
        ? 'bg-amber-500'
        : 'bg-emerald-600';
    const textColor =
      strength.score === 1
        ? 'text-rose-600 dark:text-rose-400'
        : strength.score === 2
        ? 'text-amber-700 dark:text-amber-400'
        : 'text-emerald-700 dark:text-emerald-400';
    return (
      <div className="mt-2 flex items-center gap-2">
        <div className="flex-1 grid grid-cols-3 gap-1">
          {[1, 2, 3].map((step) => (
            <div
              key={step}
              className={`h-1 rounded-full transition-colors ${
                strength.score >= step ? barColor : 'bg-zinc-200 dark:bg-zinc-800'
              }`}
            />
          ))}
        </div>
        <span className={`text-[11px] font-medium ${textColor}`}>{strength.label}</span>
      </div>
    );
  };

  return (
    <div
      onClick={handleCloseModal}
      role="dialog"
      aria-modal="true"
      aria-label="Owner Studio Profile"
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-2.5 sm:p-4 animate-in fade-in duration-150 cursor-pointer overflow-y-auto ${sheet.backdropFullScreenClass}`}
    >
      <div
        ref={sheet.sheetRef}
        style={sheet.sheetStyle}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-3xl bg-white dark:bg-zinc-950 rounded-2xl shadow-2xl border border-zinc-200 dark:border-zinc-800 flex flex-col max-h-[92vh] overflow-hidden cursor-default ${sheet.dialogFullScreenClass}`}
      >
        {savePhase !== 'idle' && (
          <ShirtOverlay
            done={savePhase === 'done'}
            title={savePhase === 'done' ? 'Store details updated' : 'Saving store details…'}
            sub={savePhase === 'done' ? 'Your changes are now live on the storefront.' : 'Syncing with your shop server.'}
          />
        )}

        <SheetGrabHandle
          isFullScreen={sheet.isFullScreen}
          onToggleFullScreen={sheet.toggleFullScreen}
          gestureHint={sheet.gestureHint}
          className="bg-zinc-50/70 dark:bg-zinc-900/50"
        />

        {/* ================= TOP IDENTITY HEADER ================= */}
        <div
          data-sheet-drag-zone="true"
          className="px-5 sm:px-6 pt-1 pb-4 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 flex items-center justify-between gap-4 shrink-0"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-full border border-zinc-200 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-900 flex items-center justify-center overflow-hidden shrink-0">
              <Shield size={19} className="text-zinc-700 dark:text-zinc-300" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 truncate">
                {storeDraft.shopName || settings.shopName || 'Owner Profile'}
              </h2>
              <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                <span>Owner Studio</span>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => void handleCopyValue('owner', settings.ownerId || 'owner')}
                  title="Copy Owner ID"
                  className="inline-flex items-center gap-1 font-mono text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
                >
                  <span>@{settings.ownerId || 'owner'}</span>
                  {copiedId === 'owner' ? (
                    <Check size={11} className="text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy size={11} className="text-zinc-400" />
                  )}
                </button>
                {registeredEmail && (
                  <>
                    <span aria-hidden="true" className="hidden sm:inline">·</span>
                    <span className="hidden sm:inline truncate max-w-[220px]">{registeredEmail}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <SheetFullScreenButton isFullScreen={sheet.isFullScreen} onToggle={sheet.toggleFullScreen} />
            <button
              type="button"
              onClick={handleCloseModal}
              aria-label="Close Owner Profile"
              className="min-w-9 min-h-9 inline-flex items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-950 dark:hover:text-zinc-50 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer transition-colors shrink-0"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* ================= MOBILE HORIZONTAL NAV ================= */}
        <div className="md:hidden px-4 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-x-auto shrink-0">
          <div role="tablist" aria-label="Owner profile sections" className="flex items-center gap-1.5 min-w-max">
            {navItems.map((item) => {
              const selected = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveSection(item.id)}
                  className={`min-h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                    selected
                      ? 'bg-zinc-950 dark:bg-zinc-100 text-white dark:text-zinc-950'
                      : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900'
                  }`}
                >
                  {item.icon}
                  <span>{item.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ================= MAIN SPLIT WORKSPACE ================= */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Desktop Left Sidebar */}
          <aside className="hidden md:flex flex-col justify-between w-56 shrink-0 border-r border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/30 p-3.5">
            <nav role="tablist" aria-label="Owner profile sections" className="space-y-1">
              {navItems.map((item) => {
                const selected = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveSection(item.id)}
                    className={`w-full min-h-10 px-3 rounded-xl text-xs font-semibold flex items-center gap-2.5 whitespace-nowrap transition-colors cursor-pointer text-left ${
                      selected
                        ? 'bg-zinc-950 dark:bg-zinc-100 text-white dark:text-zinc-950'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-800/60'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Quick Status & Theme */}
            <div className="pt-4 border-t border-zinc-200 dark:border-zinc-800 space-y-3">
              <div className="px-2 space-y-1.5 text-xs">
                <div className="flex items-center justify-between text-zinc-500 dark:text-zinc-400">
                  <span>Delivery</span>
                  <span className="font-mono tabular-nums font-medium text-zinc-900 dark:text-zinc-100">
                    {parsedDeliveryFee === 0 ? 'Free' : `Rs. ${parsedDeliveryFee ?? '—'}`}
                  </span>
                </div>
                <div className="flex items-center justify-between text-zinc-500 dark:text-zinc-400">
                  <span>Reset email</span>
                  <span className={`font-medium ${registeredEmail ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                    {registeredEmail ? 'Connected' : 'Missing'}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={toggleTheme}
                className="w-full min-h-9 px-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 flex items-center justify-between cursor-pointer transition-colors"
              >
                <span>Appearance</span>
                <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-950 dark:text-zinc-50">
                  {isDarkMode ? <Moon size={13} /> : <Sun size={13} />}
                  {isDarkMode ? 'Dark' : 'Light'}
                </span>
              </button>
            </div>
          </aside>

          {/* Content Column */}
          <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
              {customizerMsg && (
                <div
                  role="status"
                  className={`p-3 rounded-xl border text-xs font-medium flex items-start gap-2 ${
                    customizerMsg.kind === 'error'
                      ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300'
                      : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
                  }`}
                >
                  {customizerMsg.kind === 'error' ? (
                    <AlertCircle size={15} className="shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 size={15} className="shrink-0 mt-0.5" />
                  )}
                  <span>{customizerMsg.text}</span>
                </div>
              )}

              {/* ==================== SECTION 1: STORE IDENTITY ==================== */}
              {activeSection === 'identity' && (
                <div className="space-y-6">
                  {/* Live Storefront Header Preview */}
                  <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50">
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
                        Live storefront preview
                      </span>
                      {storeInfoChanged && (
                        <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                          Unsaved draft
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-12 h-12 rounded-full border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 flex items-center justify-center overflow-hidden shrink-0">
                        <Store size={18} className="text-zinc-400" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="font-display text-base font-semibold text-zinc-950 dark:text-zinc-50 truncate">
                          {storeDraft.shopName || 'Your Store Name'}
                        </p>
                        <div className="flex items-center flex-wrap gap-x-2.5 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                          <span className="inline-flex items-center gap-1 truncate">
                            <MapPin size={12} />
                            {storeDraft.location || 'City / Location'}
                          </span>
                          {storeDraft.phone && (
                            <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                              <Phone size={12} />
                              {storeDraft.phone}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Shop Name & Location */}
                  <div>
                    <SectionBlock title="Store details" description="Visible to customers across the storefront.">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label htmlFor="owner-shop-name" className={LABEL_CLASS}>Shop name</label>
                          <input
                            id="owner-shop-name"
                            type="text"
                            value={storeDraft.shopName}
                            onChange={(e) => setDraftField('shopName', e.target.value)}
                            placeholder="e.g. Nepal Studio Apparel"
                            className={INPUT_CLASS}
                          />
                        </div>
                        <div>
                          <label htmlFor="owner-shop-location" className={LABEL_CLASS}>Location / City</label>
                          <input
                            id="owner-shop-location"
                            type="text"
                            value={storeDraft.location}
                            onChange={(e) => setDraftField('location', e.target.value)}
                            placeholder="e.g. Itahari, Sunsari"
                            className={INPUT_CLASS}
                          />
                        </div>
                      </div>
                    </SectionBlock>
                  </div>

                  {/* Public Contact */}
                  <div className="pt-6 border-t border-zinc-200 dark:border-zinc-800">
                    <SectionBlock title="Customer contact" description="How shoppers call, WhatsApp, or email your store.">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div>
                          <label htmlFor="owner-phone" className={LABEL_CLASS}>Phone number</label>
                          <input
                            id="owner-phone"
                            type="tel"
                            inputMode="tel"
                            maxLength={20}
                            value={storeDraft.phone}
                            onChange={(e) => setDraftField('phone', typePhone(e.target.value))}
                            className={`${INPUT_CLASS} font-mono tabular-nums`}
                          />
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <label htmlFor="owner-whatsapp" className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                              WhatsApp
                            </label>
                            {storeDraft.phone && storeDraft.whatsapp !== storeDraft.phone && (
                              <button
                                type="button"
                                onClick={() => setDraftField('whatsapp', storeDraft.phone)}
                                className="text-[11px] font-medium text-zinc-500 hover:text-zinc-950 dark:hover:text-zinc-100 underline cursor-pointer"
                              >
                                Same as phone
                              </button>
                            )}
                          </div>
                          <input
                            id="owner-whatsapp"
                            type="tel"
                            inputMode="tel"
                            maxLength={20}
                            value={storeDraft.whatsapp}
                            onChange={(e) => setDraftField('whatsapp', typePhone(e.target.value))}
                            className={`${INPUT_CLASS} font-mono tabular-nums`}
                          />
                        </div>

                        <div>
                          <label htmlFor="owner-public-email" className={LABEL_CLASS}>Contact email</label>
                          <input
                            id="owner-public-email"
                            type="email"
                            inputMode="email"
                            autoComplete="email"
                            autoCapitalize="off"
                            spellCheck={false}
                            maxLength={80}
                            placeholder="shop@gmail.com"
                            value={storeDraft.email}
                            onChange={(e) => setDraftField('email', typeEmail(e.target.value))}
                            className={INPUT_CLASS}
                          />
                        </div>
                      </div>
                    </SectionBlock>
                  </div>

                  {/* Social Links */}
                  <div className="pt-6 border-t border-zinc-200 dark:border-zinc-800">
                    <SectionBlock title="Social channels" description="Optional links displayed in your customer menu.">
                      <div className="space-y-3">
                        {(
                          [
                            ['facebookUrl', 'Facebook', 'facebook', 'https://facebook.com/yourpage'],
                            ['instagramUrl', 'Instagram', 'instagram', 'https://instagram.com/yourshop'],
                            ['tiktokUrl', 'TikTok', 'tiktok', 'https://tiktok.com/@yourshop']
                          ] as const
                        ).map(([key, label, icon, ph]) => {
                          const val = storeDraft[key];
                          const invalid = Boolean(val.trim()) && !cleanSocial(val);
                          return (
                            <div key={key}>
                              <label className="flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                                <img
                                  loading="lazy"
                                  decoding="async"
                                  src={`/assets/icons/${icon}.png`}
                                  alt=""
                                  className="w-4 h-4"
                                  draggable={false}
                                />
                                <span>{label}</span>
                              </label>
                              <div className="relative">
                                <input
                                  type="url"
                                  inputMode="url"
                                  value={val}
                                  onChange={(e) => setDraftField(key, e.target.value)}
                                  placeholder={ph}
                                  className={`${INPUT_CLASS} pr-10 ${
                                    invalid ? 'border-rose-400 dark:border-rose-700' : ''
                                  }`}
                                />
                                {val && (
                                  <button
                                    type="button"
                                    onClick={() => setDraftField(key, '')}
                                    aria-label={`Clear ${label} link`}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-rose-600 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer transition-colors"
                                  >
                                    <X size={14} />
                                  </button>
                                )}
                              </div>
                              {invalid && (
                                <p className="text-xs text-rose-600 dark:text-rose-400 mt-1">
                                  Enter a full link starting with https://
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </SectionBlock>
                  </div>
                </div>
              )}

              {/* ==================== SECTION 2: DELIVERY & POLICIES ==================== */}
              {activeSection === 'policies' && (
                <div className="space-y-6">
                  <SectionBlock
                    title="Delivery fee"
                    description="Added once per new order. Existing orders keep their original total."
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="relative w-36">
                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-zinc-400 select-none">
                          Rs.
                        </span>
                        <input
                          id="delivery-fee"
                          data-testid="delivery-fee-input"
                          type="text"
                          inputMode="numeric"
                          maxLength={5}
                          value={storeDraft.deliveryFee}
                          onChange={(e) => setDraftField('deliveryFee', e.target.value.replace(/[^\d]/g, ''))}
                          className={`${INPUT_CLASS} pl-10 font-mono tabular-nums font-semibold`}
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {DELIVERY_PRESETS.map((preset) => {
                          const active = storeDraft.deliveryFee === preset.value;
                          return (
                            <button
                              key={preset.value}
                              type="button"
                              onClick={() => setDraftField('deliveryFee', preset.value)}
                              className={`min-h-9 px-3 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                                active
                                  ? 'bg-zinc-950 dark:bg-zinc-100 text-white dark:text-zinc-950'
                                  : 'border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900'
                              }`}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </SectionBlock>

                  <div className="pt-6 border-t border-zinc-200 dark:border-zinc-800 space-y-5">
                    {/* Delivery Info */}
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label htmlFor="owner-delivery-info" className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                          Delivery areas, charges & timeframe
                        </label>
                        <span className="text-[11px] font-mono tabular-nums text-zinc-400">
                          {storeDraft.deliveryInfo.length}/1200
                        </span>
                      </div>
                      <textarea
                        id="owner-delivery-info"
                        rows={4}
                        maxLength={1200}
                        value={storeDraft.deliveryInfo}
                        onChange={(e) => setDraftField('deliveryInfo', e.target.value)}
                        placeholder={'Example:\nItahari, Dharan: Rs 100, 1–2 days\nOther districts: Rs 200, 3–5 days\nFree delivery above Rs 3,000'}
                        className={TEXTAREA_CLASS}
                      />
                    </div>

                    {/* Return Policy */}
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label htmlFor="owner-return-policy" className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                          Return & exchange rules
                        </label>
                        <span className="text-[11px] font-mono tabular-nums text-zinc-400">
                          {storeDraft.returnPolicy.length}/1200
                        </span>
                      </div>
                      <textarea
                        id="owner-return-policy"
                        rows={4}
                        maxLength={1200}
                        value={storeDraft.returnPolicy}
                        onChange={(e) => setDraftField('returnPolicy', e.target.value)}
                        placeholder={'Example:\nSize exchange within 3 days if unworn with tags attached.\nDamaged or wrong item: notify us the same day for a free replacement.'}
                        className={TEXTAREA_CLASS}
                      />
                    </div>

                    {/* Privacy Notice */}
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label htmlFor="owner-privacy-notice" className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                          Privacy notice
                        </label>
                        <div className="flex items-center gap-3">
                          {!storeDraft.privacyNotice.trim() && (
                            <button
                              type="button"
                              onClick={() => setDraftField('privacyNotice', PRIVACY_NOTICE_SAMPLE)}
                              className="text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white underline cursor-pointer"
                            >
                              Insert sample
                            </button>
                          )}
                          <span className="text-[11px] font-mono tabular-nums text-zinc-400">
                            {storeDraft.privacyNotice.length}/1200
                          </span>
                        </div>
                      </div>
                      <textarea
                        id="owner-privacy-notice"
                        rows={5}
                        maxLength={1200}
                        value={storeDraft.privacyNotice}
                        onChange={(e) => setDraftField('privacyNotice', e.target.value)}
                        placeholder="Explain what customer details your shop keeps (name, phone, address), why, and how customers can update or remove them."
                        className={TEXTAREA_CLASS}
                      />
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1.5">
                        Leave any policy blank to hide it from the customer menu.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* ==================== SECTION 3: ACCESS & CREDENTIALS ==================== */}
              {activeSection === 'credentials' && (
                <div className="space-y-5">
                  {/* Segmented switcher: Owner Login vs Manager Passkey */}
                  <div
                    role="tablist"
                    aria-label="Credential role"
                    className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800"
                  >
                    {(
                      [
                        ['owner', 'Owner Login', settings.ownerId || 'owner'],
                        ['manager', 'Manager Passkey', settings.serviceId || 'manager']
                      ] as const
                    ).map(([id, title, currentVal]) => {
                      const active = credMode === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setCredMode(id)}
                          className={`min-h-10 px-3 py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap transition-colors cursor-pointer ${
                            active
                              ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                              : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                          }`}
                        >
                          <span>{title}</span>
                          <span className="hidden sm:inline font-mono font-normal text-[11px] text-zinc-400">
                            @{currentVal}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Missing Reset Email Notice */}
                  {!registeredEmail && (
                    <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 flex items-center justify-between gap-3">
                      <p className="text-xs text-amber-900 dark:text-amber-200">
                        Connect a Gmail in <strong>Email & Recovery</strong> before changing credentials so we can verify via 6-digit code.
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveSection('recovery')}
                        className="min-h-8 px-3 rounded-lg bg-zinc-950 dark:bg-zinc-100 text-white dark:text-zinc-950 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Set up Gmail
                      </button>
                    </div>
                  )}

                  {/* OWNER LOGIN FLOW */}
                  {credMode === 'owner' && (
                    <div className="space-y-4">
                      {/* Stepper */}
                      <div className="flex items-center justify-between gap-2 pb-3 border-b border-zinc-200 dark:border-zinc-800">
                        <div className="flex items-center gap-2 text-xs">
                          <span
                            className={`font-semibold ${
                              ownerStep === 'input'
                                ? 'text-zinc-950 dark:text-zinc-50'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            1. New credentials
                          </span>
                          <span className="text-zinc-300 dark:text-zinc-700">/</span>
                          <span
                            className={`font-semibold ${
                              ownerStep === 'verify'
                                ? 'text-zinc-950 dark:text-zinc-50'
                                : 'text-zinc-400 dark:text-zinc-500'
                            }`}
                          >
                            2. Email verification
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopyValue('owner', settings.ownerId || 'owner')}
                          className="text-xs font-mono text-zinc-500 hover:text-zinc-950 dark:hover:text-zinc-100 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>Current: {settings.ownerId || 'owner'}</span>
                          {copiedId === 'owner' ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                        </button>
                      </div>

                      {ownerMsg &&
                        (ownerMsg.ok ? (
                          <div role="status" className="p-3 text-xs font-medium rounded-xl border bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
                            <CheckCircle2 size={15} className="shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                            <span>{ownerMsg.text}</span>
                          </div>
                        ) : (
                          <EmailErrorBanner errorText={ownerMsg.text} detail={ownerMsg.detail} kind="owner" />
                        ))}

                      {ownerStep === 'input' ? (
                        <form onSubmit={handleInitiateOwnerChange} className="space-y-4">
                          <div>
                            <label htmlFor="owner-id-input" className={LABEL_CLASS}>Owner username *</label>
                            <div className="relative">
                              <User size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
                              <input
                                id="owner-id-input"
                                type="text"
                                required
                                value={ownerIdInput}
                                onChange={(e) => setOwnerIdInput(e.target.value)}
                                placeholder="e.g. owner"
                                className={`${INPUT_CLASS} pl-10 font-mono`}
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div>
                              <label htmlFor="owner-pass-input" className={LABEL_CLASS}>
                                New password <span className="text-zinc-400 font-normal">(optional)</span>
                              </label>
                              <div className="relative">
                                <Lock size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
                                <input
                                  id="owner-pass-input"
                                  type={showOwnerPass ? 'text' : 'password'}
                                  value={ownerPasswordInput}
                                  onChange={(e) => setOwnerPasswordInput(e.target.value)}
                                  placeholder="Keep current if blank"
                                  className={`${INPUT_CLASS} pl-10 pr-10`}
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowOwnerPass(!showOwnerPass)}
                                  aria-label={showOwnerPass ? 'Hide password' : 'Show password'}
                                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                                >
                                  {showOwnerPass ? <EyeOff size={15} /> : <Eye size={15} />}
                                </button>
                              </div>
                              {renderStrengthBar(ownerStrength)}
                            </div>

                            <div>
                              <label htmlFor="owner-pass-confirm" className={LABEL_CLASS}>Confirm password</label>
                              <input
                                id="owner-pass-confirm"
                                type={showOwnerPass ? 'text' : 'password'}
                                value={ownerConfirmPassword}
                                onChange={(e) => setOwnerConfirmPassword(e.target.value)}
                                placeholder="Repeat new password"
                                className={INPUT_CLASS}
                              />
                              {ownerPasswordInput && ownerConfirmPassword && (
                                <p
                                  className={`text-xs font-medium mt-1.5 flex items-center gap-1 ${
                                    ownerPasswordInput === ownerConfirmPassword
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {ownerPasswordInput === ownerConfirmPassword ? (
                                    <>
                                      <Check size={12} /> Passwords match
                                    </>
                                  ) : (
                                    'Passwords do not match'
                                  )}
                                </p>
                              )}
                            </div>
                          </div>

                          <NoChangesNotice show={!ownerCredsChanged} />

                          <button
                            type="submit"
                            disabled={ownerLoading || !ownerCredsChanged}
                            className={`w-full min-h-11 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors ${
                              !ownerLoading && ownerCredsChanged
                                ? 'bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 cursor-pointer'
                                : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
                            }`}
                          >
                            {ownerLoading ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                            <span>Send verification code</span>
                          </button>
                        </form>
                      ) : (
                        <form onSubmit={handleConfirmOwnerChange} className="space-y-4">
                          <div>
                            <div className="flex items-center justify-between mb-1.5">
                              <label htmlFor="owner-otp" className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                                6-digit email code *
                              </label>
                              <button
                                type="button"
                                disabled={ownerLoading || ownerCooldown > 0}
                                onClick={() => void dispatchOwnerCode()}
                                className="text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 disabled:opacity-50 tabular-nums cursor-pointer"
                              >
                                {ownerCooldown > 0 ? `Resend in ${ownerCooldown}s` : 'Resend code'}
                              </button>
                            </div>
                            <input
                              id="owner-otp"
                              type="text"
                              inputMode="numeric"
                              maxLength={6}
                              required
                              autoFocus
                              value={ownerCodeInput}
                              onChange={(e) => setOwnerCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                              placeholder="000000"
                              className="w-full min-h-12 px-4 py-2.5 text-xl font-mono tabular-nums font-semibold text-center tracking-[0.45em] bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-xl text-zinc-950 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100"
                            />
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setOwnerStep('input');
                                setOwnerMsg(null);
                              }}
                              className="min-h-11 px-4 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <ArrowLeft size={14} />
                              <span>Back</span>
                            </button>
                            <button
                              type="submit"
                              disabled={ownerLoading || ownerCodeInput.length !== 6}
                              className="flex-1 min-h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                            >
                              {ownerLoading ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                              <span>Confirm & update owner login</span>
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  )}

                  {/* MANAGER PASSKEY FLOW */}
                  {credMode === 'manager' && (
                    <div className="space-y-4">
                      {/* Stepper */}
                      <div className="flex items-center justify-between gap-2 pb-3 border-b border-zinc-200 dark:border-zinc-800">
                        <div className="flex items-center gap-2 text-xs">
                          <span
                            className={`font-semibold ${
                              managerStep === 'input'
                                ? 'text-zinc-950 dark:text-zinc-50'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            1. Manager access
                          </span>
                          <span className="text-zinc-300 dark:text-zinc-700">/</span>
                          <span
                            className={`font-semibold ${
                              managerStep === 'verify'
                                ? 'text-zinc-950 dark:text-zinc-50'
                                : 'text-zinc-400 dark:text-zinc-500'
                            }`}
                          >
                            2. Email verification
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopyValue('manager', settings.serviceId || 'manager')}
                          className="text-xs font-mono text-zinc-500 hover:text-zinc-950 dark:hover:text-zinc-100 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>Current: {settings.serviceId || 'manager'}</span>
                          {copiedId === 'manager' ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                        </button>
                      </div>

                      {managerMsg &&
                        (managerMsg.ok ? (
                          <div role="status" className="p-3 text-xs font-medium rounded-xl border bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
                            <CheckCircle2 size={15} className="shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                            <span>{managerMsg.text}</span>
                          </div>
                        ) : (
                          <EmailErrorBanner errorText={managerMsg.text} detail={managerMsg.detail} kind="manager" />
                        ))}

                      {managerStep === 'input' ? (
                        <form onSubmit={handleInitiateManagerChange} className="space-y-4">
                          <div>
                            <label htmlFor="manager-id-input" className={LABEL_CLASS}>Manager ID *</label>
                            <div className="relative">
                              <User size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
                              <input
                                id="manager-id-input"
                                type="text"
                                required
                                value={managerIdInput}
                                onChange={(e) => setManagerIdInput(e.target.value)}
                                placeholder="e.g. manager"
                                className={`${INPUT_CLASS} pl-10 font-mono`}
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div>
                              <label htmlFor="manager-pass-input" className={LABEL_CLASS}>
                                New passkey <span className="text-zinc-400 font-normal">(optional)</span>
                              </label>
                              <div className="relative">
                                <KeyRound size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
                                <input
                                  id="manager-pass-input"
                                  type={showManagerPass ? 'text' : 'password'}
                                  value={managerPasskeyInput}
                                  onChange={(e) => setManagerPasskeyInput(e.target.value)}
                                  placeholder="Keep current if blank"
                                  className={`${INPUT_CLASS} pl-10 pr-10`}
                                />
                                <button
                                  type="button"
                                  onClick={() => setShowManagerPass(!showManagerPass)}
                                  aria-label={showManagerPass ? 'Hide passkey' : 'Show passkey'}
                                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                                >
                                  {showManagerPass ? <EyeOff size={15} /> : <Eye size={15} />}
                                </button>
                              </div>
                              {renderStrengthBar(managerStrength)}
                            </div>

                            <div>
                              <label htmlFor="manager-pass-confirm" className={LABEL_CLASS}>Confirm passkey</label>
                              <input
                                id="manager-pass-confirm"
                                type={showManagerPass ? 'text' : 'password'}
                                value={managerConfirmPasskey}
                                onChange={(e) => setManagerConfirmPasskey(e.target.value)}
                                placeholder="Repeat new passkey"
                                className={INPUT_CLASS}
                              />
                              {managerPasskeyInput && managerConfirmPasskey && (
                                <p
                                  className={`text-xs font-medium mt-1.5 flex items-center gap-1 ${
                                    managerPasskeyInput === managerConfirmPasskey
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {managerPasskeyInput === managerConfirmPasskey ? (
                                    <>
                                      <Check size={12} /> Passkeys match
                                    </>
                                  ) : (
                                    'Passkeys do not match'
                                  )}
                                </p>
                              )}
                            </div>
                          </div>

                          <NoChangesNotice show={!managerCredsChanged} />

                          <button
                            type="submit"
                            disabled={managerLoading || !managerCredsChanged}
                            className={`w-full min-h-11 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors ${
                              !managerLoading && managerCredsChanged
                                ? 'bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 cursor-pointer'
                                : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
                            }`}
                          >
                            {managerLoading ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                            <span>Send verification code</span>
                          </button>
                        </form>
                      ) : (
                        <form onSubmit={handleConfirmManagerChange} className="space-y-4">
                          <div>
                            <div className="flex items-center justify-between mb-1.5">
                              <label htmlFor="manager-otp" className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                                6-digit email code *
                              </label>
                              <button
                                type="button"
                                disabled={managerLoading || managerCooldown > 0}
                                onClick={() => void dispatchManagerCode()}
                                className="text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100 disabled:opacity-50 tabular-nums cursor-pointer"
                              >
                                {managerCooldown > 0 ? `Resend in ${managerCooldown}s` : 'Resend code'}
                              </button>
                            </div>
                            <input
                              id="manager-otp"
                              type="text"
                              inputMode="numeric"
                              maxLength={6}
                              required
                              autoFocus
                              value={managerCodeInput}
                              onChange={(e) => setManagerCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                              placeholder="000000"
                              className="w-full min-h-12 px-4 py-2.5 text-xl font-mono tabular-nums font-semibold text-center tracking-[0.45em] bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-xl text-zinc-950 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100"
                            />
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setManagerStep('input');
                                setManagerMsg(null);
                              }}
                              className="min-h-11 px-4 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <ArrowLeft size={14} />
                              <span>Back</span>
                            </button>
                            <button
                              type="submit"
                              disabled={managerLoading || managerCodeInput.length !== 6}
                              className="flex-1 min-h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                            >
                              {managerLoading ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                              <span>Confirm & update manager access</span>
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* ==================== SECTION 4: EMAIL & RECOVERY ==================== */}
              {activeSection === 'recovery' && (
                <div className="space-y-6">
                  {/* Connected Reset Email */}
                  <SectionBlock
                    title="Reset & backup Gmail"
                    description="Used for password reset codes, new-device approvals, and automated shop backups."
                  >
                    <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">Active Gmail</p>
                        <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 truncate mt-0.5">
                          {registeredEmail || 'Not connected yet'}
                        </p>
                      </div>
                      {registeredEmail && (
                        <button
                          type="button"
                          onClick={() => void handleCopyValue('email', registeredEmail)}
                          aria-label="Copy reset email"
                          className="min-w-9 min-h-9 inline-flex items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer shrink-0"
                        >
                          {copiedId === 'email' ? (
                            <Check size={14} className="text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy size={14} />
                          )}
                        </button>
                      )}
                    </div>

                    <GmailConnect
                      onConnected={(nextEmail) => {
                        updateSetting('recoveryEmail', nextEmail);
                      }}
                    />
                  </SectionBlock>

                  {/* Backup Codes */}
                  <div className="pt-6 border-t border-zinc-200 dark:border-zinc-800">
                    <SectionBlock
                      title="Emergency backup codes"
                      description="Sign in on a new device even if your phone or Gmail is unreachable."
                    >
                      <OwnerBackupCodes />
                    </SectionBlock>
                  </div>

                  {/* Quick Local Shop Backup */}
                  <div className="pt-6 border-t border-zinc-200 dark:border-zinc-800">
                    <SectionBlock
                      title="Download store backup"
                      description="Save a complete JSON snapshot of your catalog, settings, and orders to this device."
                    >
                      <div className="space-y-2.5">
                        <button
                          type="button"
                          disabled={backupBusy}
                          onClick={() => void handleExportBackup()}
                          className="min-h-10 px-4 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-2 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50"
                        >
                          {backupBusy ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                          <span className="tabular-nums">
                            {backupBusy && backupProgress
                              ? `Exporting (${backupProgress.done}/${Math.max(1, backupProgress.total)})…`
                              : 'Export backup file'}
                          </span>
                        </button>
                        {backupStatus && (
                          <p role="status" className="text-xs text-zinc-600 dark:text-zinc-400">
                            {backupStatus}
                          </p>
                        )}
                      </div>
                    </SectionBlock>
                  </div>
                </div>
              )}
            </div>

            {/* ================= STICKY UNSAVED-CHANGES BAR (Store Tabs) ================= */}
            {showStoreFooter && (
              <div className="px-5 sm:px-6 py-3.5 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/90 dark:bg-zinc-900/80 shrink-0 space-y-2">
                {!canSaveStoreInfo && <NoChangesNotice show={!canSaveStoreInfo} />}
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    {storeInfoChanged ? (
                      <p className="text-xs font-medium text-amber-700 dark:text-amber-400 tabular-nums truncate">
                        {changedFieldCount} unsaved {changedFieldCount === 1 ? 'change' : 'changes'}
                      </p>
                    ) : storeSaveFailed ? (
                      <p className="text-xs font-medium text-rose-600 dark:text-rose-400 truncate">
                        Save failed — retry when ready
                      </p>
                    ) : (
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                        All store details are up to date
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {storeInfoChanged && (
                      <button
                        type="button"
                        onClick={handleDiscardStoreChanges}
                        disabled={savePhase !== 'idle'}
                        className="min-h-10 px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-700 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50"
                      >
                        <RotateCcw size={13} />
                        <span>Discard</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleSaveStoreInfo}
                      disabled={savePhase !== 'idle' || !canSaveStoreInfo}
                      className={`min-h-10 px-5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                        savePhase === 'idle' && canSaveStoreInfo
                          ? 'bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 cursor-pointer'
                          : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
                      }`}
                    >
                      <Check size={14} />
                      <span>Save changes</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
