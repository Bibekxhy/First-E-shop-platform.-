import React, { useEffect, useMemo, useState } from 'react';
import { useStore } from '../context/StoreContext';
import {
  DISTRICT_NAMES,
  getWardsForLocalUnit,
  getSortedLocalUnits,
  resolveLocalUnit,
  hasVerifiedWards
} from '../data/nepalLocations';
import {
  X,
  User,
  Copy,
  Check,
  Edit3,
  ShoppingBag,
  Eye,
  EyeOff,
  Phone,
  MapPin,
  CheckCircle2,
  KeyRound,
  Shield,
  LogOut,
  RotateCcw,
  Search,
  ChevronRight,
  Mail,
  ArrowUpRight,
  Loader2,
  SlidersHorizontal,
  AlertCircle
} from 'lucide-react';
import { isValidNepalPhone } from './CustomerAuthModal';
import { copyText } from '../utils/clipboard';
import { CustomerSecuritySection } from './CustomerSecurity';
import { NoChangesNotice } from './NoChangesNotice';
import { CustomerAvatar, ProfilePhotoCard } from './ProfilePhoto';
import { useSheetSwipeGesture } from '../hooks/useSheetSwipeGesture';
import { SheetGrabHandle } from './SheetGrabHandle';

type CustomerTab = 'overview' | 'edit' | 'security';

interface EditProfileOpenIntent {
  tab?: CustomerTab;
  notice?: string;
}

let pendingEditProfileIntent: EditProfileOpenIntent | null = null;

export const requestEditProfileIntent = (intent: EditProfileOpenIntent): void => {
  pendingEditProfileIntent = intent;
};

const INPUT_CLASS =
  'w-full min-h-11 px-3.5 py-2.5 text-sm bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-xl text-zinc-950 dark:text-zinc-50 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 transition-colors focus:outline-none focus:ring-2 focus:ring-zinc-900 dark:focus:ring-zinc-100 focus:border-transparent';
const LABEL_CLASS = 'block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5';

export const EditProfileModal: React.FC = () => {
  const {
    isEditProfileOpen,
    setIsEditProfileOpen,
    setIsOwnerProfileOpen,
    currentCustomer,
    updateCustomerProfile,
    isOwnerLoggedIn,
    isCustomerAuthenticated,
    activePortal,
    currentScreen,
    settings,
    updateSetting,
    changeOwnerCredentials,
    logoutCustomer,
    setIsCustomerOrdersOpen,
    setIsCustomerAuthOpen,
    customerOrders
  } = useStore();
  const isActiveOwner = currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn;
  const isActiveCustomer = currentScreen === 'store' && activePortal === 'customer' && isCustomerAuthenticated && Boolean(currentCustomer);

  const [activeTab, setActiveTab] = useState<CustomerTab>('overview');
  const [editNotice, setEditNotice] = useState('');
  const [securityInitialOpen, setSecurityInitialOpen] = useState<'' | 'pin' | 'email'>('');

  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editDistrict, setEditDistrict] = useState('Kathmandu');
  const [districtFilter, setDistrictFilter] = useState('');
  const [editMunicipality, setEditMunicipality] = useState('');
  const [editWard, setEditWard] = useState('1');
  const [editPlace, setEditPlace] = useState('');
  const [savingCustomer, setSavingCustomer] = useState(false);

  const [copiedField, setCopiedField] = useState<'' | 'id' | 'phone' | 'address'>('');
  const [savedSuccessToast, setSavedSuccessToast] = useState(false);
  const [phoneError, setPhoneError] = useState('');
  const [touchedFields, setTouchedFields] = useState<{
    name: boolean;
    phone: boolean;
    district: boolean;
    municipality: boolean;
  }>({ name: false, phone: false, district: false, municipality: false });
  const [submitAttempted, setSubmitAttempted] = useState(false);

  // Owner quick-view state (when opened from storefront header while signed in as owner)
  const [isEditingShopName, setIsEditingShopName] = useState(false);
  const [shopNameDraft, setShopNameDraft] = useState('');
  const [isChangingOwnerCreds, setIsChangingOwnerCreds] = useState(false);
  const [ownerIdNew, setOwnerIdNew] = useState(settings.ownerId || 'owner');
  const [ownerPassNew, setOwnerPassNew] = useState('');
  const [ownerPassConfirm, setOwnerPassConfirm] = useState('');
  const [showOwnerPass, setShowOwnerPass] = useState(false);
  const [ownerPhoneNew, setOwnerPhoneNew] = useState(settings.recoveryPhone || '');
  const [ownerChangeError, setOwnerChangeError] = useState('');
  const [ownerChangeSuccess, setOwnerChangeSuccess] = useState(false);

  const syncDraftFromCustomer = () => {
    if (!currentCustomer) return;
    const rawDist = (currentCustomer.district || '').trim();
    const dist = rawDist || 'Kathmandu';
    setEditName(currentCustomer.name || '');
    setEditPhone(currentCustomer.phone || '');
    setEditDistrict(dist);
    setEditMunicipality(resolveLocalUnit(dist, currentCustomer.municipality || ''));
    setEditWard(currentCustomer.wardNo || '1');
    setEditPlace(currentCustomer.place || '');
    setDistrictFilter('');
    setPhoneError('');
    setTouchedFields({ name: false, phone: false, district: false, municipality: false });
    setSubmitAttempted(false);
  };

  useEffect(() => {
    if (isEditProfileOpen) {
      const intent = pendingEditProfileIntent;
      pendingEditProfileIntent = null;
      setActiveTab(intent?.tab || 'overview');
      setEditNotice(intent?.notice || '');
      setSecurityInitialOpen('');
      setIsEditingShopName(false);
      setIsChangingOwnerCreds(false);
      setCopiedField('');
      setSavedSuccessToast(false);
      syncDraftFromCustomer();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditProfileOpen]);

  useEffect(() => {
    if (isEditProfileOpen) {
      syncDraftFromCustomer();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentCustomer?.customerNumber]);

  useEffect(() => {
    if (!isEditProfileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsEditProfileOpen(false);
        setIsChangingOwnerCreds(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isEditProfileOpen, setIsEditProfileOpen]);

  const districtFilterMatches = useMemo(() => {
    const q = districtFilter.trim().toLowerCase();
    if (!q) return DISTRICT_NAMES;
    return DISTRICT_NAMES.filter((d) => d.toLowerCase().includes(q));
  }, [districtFilter]);

  const filteredDistricts = useMemo(() => {
    if (!districtFilter.trim()) return DISTRICT_NAMES;
    if (DISTRICT_NAMES.includes(editDistrict) && !districtFilterMatches.includes(editDistrict)) {
      return [editDistrict, ...districtFilterMatches];
    }
    return districtFilterMatches;
  }, [districtFilter, districtFilterMatches, editDistrict]);

  const sheetSwipe = useSheetSwipeGesture({
    onClose: () => {
      setIsEditProfileOpen(false);
      setIsChangingOwnerCreds(false);
    },
    isOpen: isEditProfileOpen
  });

  if (!isEditProfileOpen || (!isActiveOwner && !isActiveCustomer)) return null;

  const editLocalUnits = getSortedLocalUnits(editDistrict);
  const editAvailableWards = getWardsForLocalUnit(editDistrict, editMunicipality);

  const totalOrderedItems = customerOrders.reduce(
    (sum, o) =>
      sum +
      (Array.isArray(o.items)
        ? o.items.reduce((s, it) => s + Math.max(1, Number(it.quantity) || 1), 0)
        : 0),
    0
  );

  const formattedSavedAddress = currentCustomer
    ? [
        currentCustomer.place?.trim(),
        `${currentCustomer.municipality || 'Local Unit'}, Ward ${currentCustomer.wardNo || '1'}`,
        currentCustomer.district
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  const formattedDraftAddress = [
    editPlace.trim(),
    `${editMunicipality || 'Select municipality'}, Ward ${editWard || '1'}`,
    editDistrict
  ]
    .filter(Boolean)
    .join(', ');

  const handleCopy = async (kind: 'id' | 'phone' | 'address', value: string) => {
    if (!value) return;
    if (await copyText(value)) {
      setCopiedField(kind);
      window.setTimeout(() => setCopiedField((curr) => (curr === kind ? '' : curr)), 1800);
    }
  };

  const handleClose = () => {
    setIsEditProfileOpen(false);
    setIsChangingOwnerCreds(false);
    setIsEditingShopName(false);
  };

  const shopNameChanged =
    shopNameDraft.trim().length > 0 &&
    shopNameDraft.trim() !== (settings.shopName || '').trim();

  const ownerCredsChanged =
    ownerIdNew.trim() !== (settings.ownerId || 'owner').trim() ||
    ownerPassNew.trim().length > 0 ||
    ownerPassConfirm.trim().length > 0 ||
    ownerPhoneNew.trim() !== (settings.recoveryPhone || '').trim();

  const customerInfoChanged = Boolean(
    currentCustomer &&
      (editName.trim() !== (currentCustomer.name || '').trim() ||
        editPhone.trim() !== (currentCustomer.phone || '').trim() ||
        editDistrict !== (currentCustomer.district || 'Kathmandu') ||
        editMunicipality !== resolveLocalUnit(currentCustomer.district || 'Kathmandu', currentCustomer.municipality || '') ||
        String(editWard) !== String(currentCustomer.wardNo || '1') ||
        editPlace.trim() !== (currentCustomer.place || '').trim())
  );

  const trimmedEditPhone = editPhone.trim();
  const isPhoneValid = isValidNepalPhone(trimmedEditPhone);
  const phoneValidationMessage = (() => {
    if (!trimmedEditPhone) return 'Please enter your 10-digit Nepal mobile number.';
    if (
      (trimmedEditPhone.length === 1 && trimmedEditPhone !== '9') ||
      (trimmedEditPhone.length >= 2 && !/^9[78]/.test(trimmedEditPhone))
    ) {
      return 'Nepal mobile numbers must start with 98 or 97.';
    }
    if (trimmedEditPhone.length < 10) {
      const remaining = 10 - trimmedEditPhone.length;
      return `Enter ${remaining} more ${remaining === 1 ? 'digit' : 'digits'} (10 digits total).`;
    }
    if (!isPhoneValid) {
      return 'Phone number must be 10 digits starting with 98 or 97.';
    }
    return '';
  })();

  const isDistrictValid = DISTRICT_NAMES.includes(editDistrict);
  const districtValidationMessage = !editDistrict.trim()
    ? 'Please select a delivery district.'
    : !isDistrictValid
    ? 'Please select a valid Nepal delivery district from the 77 districts list.'
    : '';
  const hasDistrictFilterNoMatch = districtFilter.trim().length > 0 && districtFilterMatches.length === 0;

  const isMunicipalityValid = isDistrictValid && editLocalUnits.includes(editMunicipality);
  const municipalityValidationMessage = !isDistrictValid
    ? 'Select a valid district first.'
    : !isMunicipalityValid
    ? `Please select a local unit in ${editDistrict}.`
    : '';

  const showPhoneInlineError =
    Boolean(phoneValidationMessage) &&
    (submitAttempted || touchedFields.phone || trimmedEditPhone.length > 0);
  const showDistrictInlineError =
    Boolean(districtValidationMessage) &&
    (submitAttempted || touchedFields.district || !isDistrictValid);
  const showMunicipalityInlineError =
    Boolean(municipalityValidationMessage) &&
    (submitAttempted || touchedFields.municipality || (isDistrictValid && !isMunicipalityValid));
  const hasCustomerFormErrors = Boolean(
    !editName.trim() || phoneValidationMessage || districtValidationMessage || municipalityValidationMessage
  );

  const handleSaveCustomerInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentCustomer || !customerInfoChanged || savingCustomer) return;
    setSubmitAttempted(true);
    setTouchedFields({ name: true, phone: true, district: true, municipality: true });
    setPhoneError('');

    if (!editName.trim()) {
      setPhoneError('Please enter your full name.');
      return;
    }

    if (phoneValidationMessage) {
      setPhoneError(phoneValidationMessage);
      return;
    }

    if (districtValidationMessage) {
      setPhoneError(districtValidationMessage);
      return;
    }

    if (municipalityValidationMessage) {
      setPhoneError(municipalityValidationMessage);
      return;
    }
    const safeWard = editAvailableWards.includes(parseInt(editWard, 10)) ? editWard : '1';

    setSavingCustomer(true);
    try {
      const result = await updateCustomerProfile({
        name: editName.trim(),
        phone: trimmedEditPhone,
        district: editDistrict,
        municipality: editMunicipality,
        wardNo: safeWard,
        place: editPlace.trim() || undefined
      });
      if (!result.ok) {
        setPhoneError(result.error || 'Could not save your details. Please try again.');
        return;
      }

      setSubmitAttempted(false);
      setTouchedFields({ name: false, phone: false, district: false, municipality: false });
      setActiveTab('overview');
      setSavedSuccessToast(true);
      window.setTimeout(() => setSavedSuccessToast(false), 2800);
    } finally {
      setSavingCustomer(false);
    }
  };

  const handleSaveOwnerCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ownerCredsChanged) return;
    setOwnerChangeError('');

    if (!ownerIdNew.trim()) {
      setOwnerChangeError('Owner ID cannot be empty.');
      return;
    }
    if (ownerPassNew.trim().length < 4) {
      setOwnerChangeError('Password must be at least 4 characters.');
      return;
    }
    if (ownerPassNew.trim() !== ownerPassConfirm.trim()) {
      setOwnerChangeError('New password and confirmation do not match.');
      return;
    }
    if (ownerPhoneNew.trim() && !isValidNepalPhone(ownerPhoneNew.trim())) {
      setOwnerChangeError('Recovery phone must be a 10-digit Nepal number starting with 98 or 97.');
      return;
    }

    const res = await changeOwnerCredentials(ownerIdNew.trim(), ownerPassNew.trim(), ownerPhoneNew.trim());
    if (res && res.ok === false) {
      setOwnerChangeError(res.error || 'Could not update Owner credentials.');
      return;
    }
    setOwnerChangeSuccess(true);
    window.setTimeout(() => {
      setOwnerChangeSuccess(false);
      setIsChangingOwnerCreds(false);
      setOwnerPassNew('');
      setOwnerPassConfirm('');
    }, 1500);
  };

  const openSecurityAction = (section: '' | 'pin' | 'email') => {
    setSecurityInitialOpen(section);
    setActiveTab('security');
  };

  const needsEmailAttention = Boolean(currentCustomer && (!currentCustomer.email || !currentCustomer.emailVerified));
  const needsLandmark = Boolean(currentCustomer && !currentCustomer.place?.trim());

  return (
    <div
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-label={isActiveOwner ? 'Owner Profile' : 'Customer Profile'}
      className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 p-0 sm:p-4 animate-in fade-in duration-150 cursor-pointer overflow-y-auto ${sheetSwipe.backdropFullScreenClass}`}
    >
      <div
        ref={sheetSwipe.sheetRef}
        onClick={(e) => e.stopPropagation()}
        data-fullscreen={sheetSwipe.isFullScreen ? 'true' : undefined}
        style={sheetSwipe.sheetStyle}
        className={`relative w-full max-w-lg bg-white dark:bg-zinc-950 rounded-t-2xl sm:rounded-2xl shadow-2xl border border-zinc-200 dark:border-zinc-800 flex flex-col max-h-[90vh] overflow-hidden cursor-default ${sheetSwipe.dialogFullScreenClass}`}
      >
        <SheetGrabHandle
          isFullScreen={sheetSwipe.isFullScreen}
          onToggleFullScreen={sheetSwipe.toggleFullScreen}
          gestureHint={sheetSwipe.gestureHint}
        />
        {/* ================= OWNER QUICK-PROFILE VIEW ================= */}
        {isActiveOwner ? (
          <>
            <div data-sheet-drag-zone="true" className="px-6 pt-2 pb-5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 flex items-start justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-12 h-12 rounded-full bg-zinc-950 dark:bg-zinc-100 text-white dark:text-zinc-950 flex items-center justify-center shrink-0">
                  <Shield size={20} />
                </div>
                <div className="min-w-0">
                  <h2 className="font-display text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 truncate">
                    {settings.shopName || 'Owner Account'}
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 font-mono tabular-nums truncate">
                    Owner · @{settings.ownerId || 'owner'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close Profile"
                className="min-w-9 min-h-9 inline-flex items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-950 dark:hover:text-zinc-50 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer transition-colors shrink-0"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {/* Direct jump to full Owner Studio Settings */}
              <button
                type="button"
                onClick={() => {
                  setIsEditProfileOpen(false);
                  setIsOwnerProfileOpen(true);
                }}
                className="w-full min-h-11 px-4 py-3 rounded-xl bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 text-sm font-semibold flex items-center justify-between gap-3 cursor-pointer transition-colors"
              >
                <span className="flex items-center gap-2.5">
                  <SlidersHorizontal size={16} />
                  <span>Open full Owner Studio & Store Settings</span>
                </span>
                <ArrowUpRight size={16} />
              </button>

              {/* Quick controls */}
              <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border-y border-zinc-200 dark:border-zinc-800">
                {/* Shop Name Quick Edit */}
                <div className="py-4">
                  {isEditingShopName ? (
                    <form
                      className="space-y-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!shopNameChanged) return;
                        const name = shopNameDraft.trim();
                        if (name) updateSetting('shopName', name);
                        setIsEditingShopName(false);
                      }}
                    >
                      <label className={LABEL_CLASS}>Shop name</label>
                      <input
                        autoFocus
                        value={shopNameDraft}
                        onChange={(e) => setShopNameDraft(e.target.value)}
                        maxLength={60}
                        className={INPUT_CLASS}
                      />
                      <NoChangesNotice show={!shopNameChanged} />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setIsEditingShopName(false)}
                          className="min-h-9 px-3.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 rounded-lg cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={!shopNameChanged}
                          className={`min-h-9 px-4 text-xs font-semibold rounded-lg transition-colors ${
                            shopNameChanged
                              ? 'bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 cursor-pointer'
                              : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-400 cursor-not-allowed'
                          }`}
                        >
                          Save name
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">Storefront name</p>
                        <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 truncate mt-0.5">
                          {settings.shopName}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setShopNameDraft(settings.shopName || '');
                          setIsEditingShopName(true);
                        }}
                        className="min-h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Edit3 size={13} />
                        <span>Rename</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Owner Credentials Quick Edit */}
                <div className="py-4">
                  {!isChangingOwnerCreds ? (
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">Owner login</p>
                        <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 font-mono mt-0.5">
                          {settings.ownerId || 'owner'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setOwnerIdNew(settings.ownerId || 'owner');
                          setOwnerPassNew('');
                          setOwnerPassConfirm('');
                          setOwnerPhoneNew(settings.recoveryPhone || '');
                          setOwnerChangeError('');
                          setIsChangingOwnerCreds(true);
                        }}
                        className="min-h-9 px-3 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-semibold text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <KeyRound size={13} />
                        <span>Update credentials</span>
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={handleSaveOwnerCredentials} className="space-y-3">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                          Update owner credentials
                        </p>
                        <button
                          type="button"
                          onClick={() => setIsChangingOwnerCreds(false)}
                          className="text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>

                      {ownerChangeError && (
                        <p className="p-2.5 rounded-lg text-xs font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900">
                          {ownerChangeError}
                        </p>
                      )}
                      {ownerChangeSuccess && (
                        <p className="p-2.5 rounded-lg text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 flex items-center gap-1.5">
                          <CheckCircle2 size={14} /> Owner credentials updated.
                        </p>
                      )}

                      <div>
                        <label className={LABEL_CLASS}>Owner ID *</label>
                        <input
                          type="text"
                          required
                          value={ownerIdNew}
                          onChange={(e) => setOwnerIdNew(e.target.value)}
                          className={`${INPUT_CLASS} font-mono`}
                        />
                      </div>
                      <div>
                        <label className={LABEL_CLASS}>New password *</label>
                        <div className="relative">
                          <input
                            type={showOwnerPass ? 'text' : 'password'}
                            required
                            placeholder="Minimum 4 characters"
                            value={ownerPassNew}
                            onChange={(e) => setOwnerPassNew(e.target.value)}
                            className={`${INPUT_CLASS} pr-11`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowOwnerPass(!showOwnerPass)}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-9 min-h-9 inline-flex items-center justify-center text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                            aria-label={showOwnerPass ? 'Hide password' : 'Show password'}
                          >
                            {showOwnerPass ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className={LABEL_CLASS}>Confirm password *</label>
                        <input
                          type={showOwnerPass ? 'text' : 'password'}
                          required
                          placeholder="Repeat new password"
                          value={ownerPassConfirm}
                          onChange={(e) => setOwnerPassConfirm(e.target.value)}
                          className={INPUT_CLASS}
                        />
                      </div>
                      <div>
                        <label className={LABEL_CLASS}>Recovery phone (10 digits)</label>
                        <input
                          type="tel"
                          maxLength={10}
                          value={ownerPhoneNew}
                          onChange={(e) => setOwnerPhoneNew(e.target.value.replace(/\D/g, '').slice(0, 10))}
                          className={`${INPUT_CLASS} font-mono tabular-nums`}
                        />
                      </div>

                      <NoChangesNotice show={!ownerCredsChanged} />

                      <button
                        type="submit"
                        disabled={!ownerCredsChanged}
                        className={`w-full min-h-11 text-sm font-semibold rounded-xl transition-colors ${
                          ownerCredsChanged
                            ? 'bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 cursor-pointer'
                            : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-400 cursor-not-allowed'
                        }`}
                      >
                        Save credentials
                      </button>
                    </form>
                  )}
                </div>
              </div>
            </div>
          </>
        ) : currentCustomer ? (
          /* ================= CUSTOMER PROFILE VIEW ================= */
          <>
            {/* Editorial Identity Header */}
            <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3.5 min-w-0">
                  <CustomerAvatar size={52} className="ring-1 ring-zinc-200 dark:ring-zinc-800" />
                  <div className="min-w-0">
                    <h2 className="font-display text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50 truncate">
                      {currentCustomer.name}
                    </h2>
                    <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                      <button
                        type="button"
                        onClick={() => void handleCopy('id', currentCustomer.customerNumber)}
                        title="Copy customer ID"
                        className="inline-flex items-center gap-1 font-mono tabular-nums text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white cursor-pointer transition-colors"
                      >
                        <span>{currentCustomer.customerNumber}</span>
                        {copiedField === 'id' ? (
                          <Check size={12} className="text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy size={11} className="text-zinc-400" />
                        )}
                      </button>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">+977 {currentCustomer.phone}</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleClose}
                  aria-label="Close Profile"
                  className="min-w-9 min-h-9 inline-flex items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-950 dark:hover:text-zinc-50 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer transition-colors shrink-0"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Clean Segmented Navigation */}
              <div
                role="tablist"
                aria-label="Profile sections"
                className="mt-4 grid grid-cols-3 gap-1 p-1 rounded-xl bg-zinc-200/70 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800"
              >
                {(
                  [
                    ['overview', 'Overview'],
                    ['edit', 'Edit Details'],
                    ['security', 'Security']
                  ] as const
                ).map(([id, label]) => {
                  const selected = activeTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => {
                        setActiveTab(id);
                        if (id !== 'security') setSecurityInitialOpen('');
                      }}
                      className={`min-h-9 px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        selected
                          ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-zinc-50 shadow-xs'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-100'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Body */}
            <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1">
              {savedSuccessToast && (
                <div role="status" className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-xs font-medium text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
                  <CheckCircle2 size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Your profile and delivery details have been saved.</span>
                </div>
              )}

              {/* TAB 1: OVERVIEW */}
              {activeTab === 'overview' && (
                <div className="space-y-5">
                  {/* Account Summary Strip */}
                  <div className="grid grid-cols-3 divide-x divide-zinc-200 dark:divide-zinc-800 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950">
                    <button
                      type="button"
                      onClick={() => {
                        setIsEditProfileOpen(false);
                        setIsCustomerOrdersOpen(true);
                      }}
                      className="p-3 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900/70 transition-colors cursor-pointer rounded-l-xl"
                    >
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Orders</p>
                      <p className="text-base font-semibold font-mono tabular-nums text-zinc-950 dark:text-zinc-50 mt-0.5">
                        {customerOrders.length}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsEditProfileOpen(false);
                        setIsCustomerOrdersOpen(true);
                      }}
                      className="p-3 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900/70 transition-colors cursor-pointer"
                    >
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Items</p>
                      <p className="text-base font-semibold font-mono tabular-nums text-zinc-950 dark:text-zinc-50 mt-0.5">
                        {totalOrderedItems}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('edit')}
                      className="p-3 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900/70 transition-colors cursor-pointer rounded-r-xl min-w-0"
                    >
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Delivery</p>
                      <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50 truncate mt-1">
                        {currentCustomer.district || 'Set location'}
                      </p>
                    </button>
                  </div>

                  {/* Subtle contextual suggestion (only shown if incomplete) */}
                  {(needsEmailAttention || needsLandmark) && (
                    <button
                      type="button"
                      onClick={() =>
                        needsEmailAttention ? openSecurityAction('email') : setActiveTab('edit')
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/25 flex items-center justify-between gap-2 text-left hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors cursor-pointer"
                    >
                      <span className="text-xs font-medium text-amber-900 dark:text-amber-200">
                        {needsEmailAttention
                          ? currentCustomer.email
                            ? 'Verify your recovery e-mail to protect password resets'
                            : 'Add a recovery e-mail in case you forget your password'
                          : 'Add a nearby Tole or landmark for smoother delivery'}
                      </span>
                      <ChevronRight size={14} className="text-amber-700 dark:text-amber-400 shrink-0" />
                    </button>
                  )}

                  {/* Profile Picture */}
                  <ProfilePhotoCard />

                  {/* Clean Hairline Info Rows */}
                  <div className="divide-y divide-zinc-200 dark:divide-zinc-800 border-y border-zinc-200 dark:border-zinc-800">
                    {/* Delivery Address */}
                    <div className="py-3.5 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <MapPin size={16} className="text-zinc-400 dark:text-zinc-500 mt-0.5 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-xs text-zinc-500 dark:text-zinc-400">Delivery address</p>
                          <p className="text-sm font-medium text-zinc-950 dark:text-zinc-50 mt-0.5 leading-snug">
                            {formattedSavedAddress}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleCopy('address', formattedSavedAddress)}
                          title="Copy delivery address"
                          aria-label="Copy delivery address"
                          className="min-w-8 min-h-8 inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer transition-colors"
                        >
                          {copiedField === 'address' ? (
                            <Check size={14} className="text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Copy size={14} />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveTab('edit')}
                          className="min-h-8 px-2.5 rounded-lg text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer transition-colors"
                        >
                          Edit
                        </button>
                      </div>
                    </div>

                    {/* Phone */}
                    <div className="py-3.5 flex items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <Phone size={16} className="text-zinc-400 dark:text-zinc-500 mt-0.5 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-xs text-zinc-500 dark:text-zinc-400">Mobile number</p>
                          <p className="text-sm font-medium font-mono tabular-nums text-zinc-950 dark:text-zinc-50 mt-0.5">
                            +977 {currentCustomer.phone}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopy('phone', currentCustomer.phone)}
                        title="Copy mobile number"
                        aria-label="Copy mobile number"
                        className="min-w-8 min-h-8 inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer transition-colors shrink-0"
                      >
                        {copiedField === 'phone' ? (
                          <Check size={14} className="text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy size={14} />
                        )}
                      </button>
                    </div>

                    {/* Recovery Email */}
                    <div className="py-3.5 flex items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <Mail size={16} className="text-zinc-400 dark:text-zinc-500 mt-0.5 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-xs text-zinc-500 dark:text-zinc-400">Recovery e-mail</p>
                          <p className="text-sm font-medium text-zinc-950 dark:text-zinc-50 mt-0.5 truncate">
                            {currentCustomer.email || 'Not configured'}
                            {currentCustomer.email && (
                              <span
                                className={`ml-1.5 text-xs font-medium ${
                                  currentCustomer.emailVerified
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                · {currentCustomer.emailVerified ? 'Verified' : 'Unverified'}
                              </span>
                            )}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => openSecurityAction('email')}
                        className="min-h-8 px-2.5 rounded-lg text-xs font-semibold text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                      >
                        {currentCustomer.email ? (currentCustomer.emailVerified ? 'Manage' : 'Verify') : 'Add'}
                      </button>
                    </div>
                  </div>

                  {/* Primary Shortcut: Orders */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditProfileOpen(false);
                      setIsCustomerOrdersOpen(true);
                    }}
                    className="w-full min-h-11 px-4 rounded-xl bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    <ShoppingBag size={16} />
                    <span className="tabular-nums">View My Orders ({totalOrderedItems})</span>
                  </button>
                </div>
              )}

              {/* TAB 2: EDIT DETAILS & NEPAL ADDRESS */}
              {activeTab === 'edit' && (
                <form onSubmit={handleSaveCustomerInfo} noValidate className="space-y-4">
                  {editNotice && !phoneError && (
                    <div role="status" className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-medium text-amber-800 dark:text-amber-200 flex items-start gap-2">
                      <MapPin size={15} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                      <span>{editNotice}</span>
                    </div>
                  )}
                  {phoneError && (
                    <div role="alert" className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-start gap-2">
                      <AlertCircle size={15} className="shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                      <span>{phoneError}</span>
                    </div>
                  )}

                  {/* Contact Section */}
                  <div className="space-y-3.5">
                    <div>
                      <label htmlFor="cust-name" className={LABEL_CLASS}>Full name *</label>
                      <input
                        id="cust-name"
                        type="text"
                        required
                        value={editName}
                        onChange={(e) => {
                          setEditName(e.target.value);
                          setPhoneError('');
                        }}
                        onBlur={() => setTouchedFields((prev) => ({ ...prev, name: true }))}
                        aria-invalid={Boolean((submitAttempted || touchedFields.name) && !editName.trim())}
                        className={`${INPUT_CLASS} ${
                          (submitAttempted || touchedFields.name) && !editName.trim()
                            ? 'border-rose-500 dark:border-rose-500 focus:ring-rose-500'
                            : ''
                        }`}
                      />
                      {(submitAttempted || touchedFields.name) && !editName.trim() && (
                        <p role="alert" className="text-xs text-rose-600 dark:text-rose-400 mt-1.5 flex items-center gap-1.5">
                          <AlertCircle size={13} className="shrink-0" />
                          <span>Please enter your full name.</span>
                        </p>
                      )}
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label htmlFor="cust-phone" className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                          Nepal mobile number *
                        </label>
                        <span
                          className={`text-xs font-mono tabular-nums ${
                            isPhoneValid
                              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                              : showPhoneInlineError
                              ? 'text-rose-600 dark:text-rose-400 font-medium'
                              : 'text-zinc-400 dark:text-zinc-500'
                          }`}
                        >
                          {editPhone.length}/10
                        </span>
                      </div>
                      <div className="relative">
                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-zinc-400 dark:text-zinc-500 select-none">
                          +977
                        </span>
                        <input
                          id="cust-phone"
                          type="tel"
                          inputMode="numeric"
                          required
                          maxLength={10}
                          value={editPhone}
                          aria-invalid={showPhoneInlineError}
                          aria-describedby="cust-phone-feedback"
                          onChange={(e) => {
                            const digits = e.target.value.replace(/\D/g, '').slice(0, 10);
                            setEditPhone(digits);
                            setPhoneError('');
                          }}
                          onBlur={() => setTouchedFields((prev) => ({ ...prev, phone: true }))}
                          className={`${INPUT_CLASS} pl-14 pr-10 font-mono tabular-nums ${
                            showPhoneInlineError
                              ? 'border-rose-500 dark:border-rose-500 focus:ring-rose-500'
                              : isPhoneValid
                              ? 'border-emerald-500/80 dark:border-emerald-500/70'
                              : ''
                          }`}
                        />
                        {isPhoneValid ? (
                          <CheckCircle2
                            size={16}
                            aria-hidden="true"
                            className="absolute right-3.5 top-1/2 -translate-y-1/2 text-emerald-600 dark:text-emerald-400"
                          />
                        ) : showPhoneInlineError ? (
                          <AlertCircle
                            size={16}
                            aria-hidden="true"
                            className="absolute right-3.5 top-1/2 -translate-y-1/2 text-rose-500 dark:text-rose-400"
                          />
                        ) : null}
                      </div>
                      {showPhoneInlineError ? (
                        <p
                          id="cust-phone-feedback"
                          role="alert"
                          data-testid="cust-phone-error"
                          className="text-xs text-rose-600 dark:text-rose-400 mt-1.5 flex items-center gap-1.5"
                        >
                          <AlertCircle size={13} className="shrink-0" />
                          <span>{phoneValidationMessage}</span>
                        </p>
                      ) : isPhoneValid ? (
                        <p
                          id="cust-phone-feedback"
                          data-testid="cust-phone-valid"
                          className="text-xs text-emerald-700 dark:text-emerald-400 mt-1.5 flex items-center gap-1.5"
                        >
                          <CheckCircle2 size={13} className="shrink-0" />
                          <span>Valid 10-digit Nepal mobile number</span>
                        </p>
                      ) : (
                        <p id="cust-phone-feedback" className="text-xs text-zinc-500 dark:text-zinc-400 mt-1.5">
                          10-digit mobile number starting with 98 or 97
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Hairline divider */}
                  <div className="pt-4 border-t border-zinc-200 dark:border-zinc-800 space-y-3.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
                        Nepal delivery address
                      </p>
                      <span className="text-xs text-zinc-500 dark:text-zinc-400">77 districts</span>
                    </div>

                    {/* Quick District Search + Select */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="cust-district" className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                          District *
                        </label>
                        {isDistrictValid && (
                          <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                            <CheckCircle2 size={12} aria-hidden="true" />
                            <span>Verified district</span>
                          </span>
                        )}
                      </div>
                      <div className="relative">
                        <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
                        <input
                          type="text"
                          value={districtFilter}
                          onChange={(e) => setDistrictFilter(e.target.value)}
                          placeholder="Quick filter district (e.g. Kathmandu, Sunsari)…"
                          aria-label="Filter districts"
                          className={`w-full min-h-9 pl-9 pr-14 py-1.5 text-xs bg-zinc-50 dark:bg-zinc-900/70 border rounded-lg text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 ${
                            hasDistrictFilterNoMatch
                              ? 'border-amber-400 dark:border-amber-600 focus:ring-amber-500'
                              : 'border-zinc-200 dark:border-zinc-800 focus:ring-zinc-900 dark:focus:ring-zinc-100'
                          }`}
                        />
                        {districtFilter.trim() && (
                          <button
                            type="button"
                            onClick={() => setDistrictFilter('')}
                            className="absolute right-2 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      {hasDistrictFilterNoMatch && (
                        <p
                          role="status"
                          data-testid="cust-district-filter-empty"
                          className="text-xs text-amber-700 dark:text-amber-400 flex items-center gap-1.5"
                        >
                          <AlertCircle size={13} className="shrink-0" />
                          <span>No Nepal district matches &ldquo;{districtFilter.trim()}&rdquo;. Clear the filter or try another spelling.</span>
                        </p>
                      )}
                      <select
                        id="cust-district"
                        value={isDistrictValid ? editDistrict : ''}
                        aria-invalid={showDistrictInlineError}
                        aria-describedby="cust-district-feedback"
                        onChange={(e) => {
                          const newDist = e.target.value;
                          setEditDistrict(newDist);
                          setTouchedFields((prev) => ({ ...prev, district: true, municipality: false }));
                          const units = getSortedLocalUnits(newDist);
                          setEditMunicipality(units[0] || '');
                          setEditWard('1');
                          setPhoneError('');
                        }}
                        onBlur={() => setTouchedFields((prev) => ({ ...prev, district: true }))}
                        className={`${INPUT_CLASS} ${
                          showDistrictInlineError
                            ? 'border-rose-500 dark:border-rose-500 focus:ring-rose-500'
                            : isDistrictValid
                            ? 'border-emerald-500/80 dark:border-emerald-500/70'
                            : ''
                        }`}
                      >
                        {!isDistrictValid && (
                          <option value="" disabled>
                            Select delivery district
                          </option>
                        )}
                        {filteredDistricts.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                      {showDistrictInlineError ? (
                        <p
                          id="cust-district-feedback"
                          role="alert"
                          data-testid="cust-district-error"
                          className="text-xs text-rose-600 dark:text-rose-400 flex items-center gap-1.5"
                        >
                          <AlertCircle size={13} className="shrink-0" />
                          <span>{districtValidationMessage}</span>
                        </p>
                      ) : isDistrictValid ? (
                        <p
                          id="cust-district-feedback"
                          data-testid="cust-district-valid"
                          className="text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5"
                        >
                          <CheckCircle2 size={13} className="shrink-0" />
                          <span>Delivery available in {editDistrict} District ({editLocalUnits.length} local units)</span>
                        </p>
                      ) : null}
                    </div>

                    {/* Municipality & Ward side-by-side */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label htmlFor="cust-muni" className={LABEL_CLASS}>
                          Municipality / Local Unit *
                        </label>
                        <select
                          id="cust-muni"
                          value={isMunicipalityValid ? editMunicipality : ''}
                          aria-invalid={showMunicipalityInlineError}
                          aria-describedby={showMunicipalityInlineError ? 'cust-muni-error' : undefined}
                          onChange={(e) => {
                            setEditMunicipality(e.target.value);
                            setTouchedFields((prev) => ({ ...prev, municipality: true }));
                            setEditWard('1');
                            setPhoneError('');
                          }}
                          onBlur={() => setTouchedFields((prev) => ({ ...prev, municipality: true }))}
                          className={`${INPUT_CLASS} ${
                            showMunicipalityInlineError
                              ? 'border-rose-500 dark:border-rose-500 focus:ring-rose-500'
                              : ''
                          }`}
                        >
                          {!isMunicipalityValid && (
                            <option value="" disabled>
                              Select local unit
                            </option>
                          )}
                          {editLocalUnits.map((unit) => (
                            <option key={unit} value={unit}>
                              {unit}
                            </option>
                          ))}
                        </select>
                        {showMunicipalityInlineError && (
                          <p
                            id="cust-muni-error"
                            role="alert"
                            data-testid="cust-muni-error"
                            className="text-xs text-rose-600 dark:text-rose-400 mt-1.5 flex items-center gap-1.5"
                          >
                            <AlertCircle size={13} className="shrink-0" />
                            <span>{municipalityValidationMessage}</span>
                          </p>
                        )}
                      </div>

                      <div>
                        <div className="flex items-baseline justify-between mb-1.5">
                          <label htmlFor="cust-ward" className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                            Ward *
                          </label>
                          {hasVerifiedWards(editDistrict, editMunicipality) && (
                            <span className="text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                              1–{editAvailableWards.length}
                            </span>
                          )}
                        </div>
                        <select
                          id="cust-ward"
                          value={editWard}
                          onChange={(e) => setEditWard(e.target.value)}
                          className={`${INPUT_CLASS} tabular-nums`}
                        >
                          {editAvailableWards.map((w) => (
                            <option key={w} value={w.toString()}>
                              Ward {w}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label htmlFor="cust-place" className={LABEL_CLASS}>
                        Place / Tole / Landmark <span className="text-zinc-400 font-normal">(optional)</span>
                      </label>
                      <input
                        id="cust-place"
                        type="text"
                        placeholder="e.g. Near Traffic Chowk, House 14"
                        value={editPlace}
                        onChange={(e) => setEditPlace(e.target.value)}
                        className={INPUT_CLASS}
                      />
                    </div>

                    {/* Live Formatted Delivery Preview */}
                    <div className="p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 flex items-start gap-2.5">
                      <MapPin size={15} className="text-zinc-400 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                          Delivery label preview
                        </p>
                        <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100 mt-0.5 leading-relaxed">
                          {formattedDraftAddress}
                        </p>
                      </div>
                    </div>
                  </div>

                  <NoChangesNotice show={!customerInfoChanged} />

                  <div className="flex items-center gap-2 pt-1">
                    {customerInfoChanged && (
                      <button
                        type="button"
                        onClick={syncDraftFromCustomer}
                        className="min-h-11 px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                      >
                        <RotateCcw size={13} />
                        <span>Reset</span>
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={!customerInfoChanged || savingCustomer || hasCustomerFormErrors}
                      className={`flex-1 min-h-11 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors ${
                        customerInfoChanged && !savingCustomer && !hasCustomerFormErrors
                          ? 'bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 cursor-pointer'
                          : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
                      }`}
                    >
                      {savingCustomer && <Loader2 size={15} className="animate-spin" />}
                      <span>{savingCustomer ? 'Saving…' : 'Save changes'}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* TAB 3: SECURITY */}
              {activeTab === 'security' && (
                <CustomerSecuritySection initialOpen={securityInitialOpen} />
              )}
            </div>

            {/* Clean Footer: Sign Out */}
            <div className="px-5 sm:px-6 py-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 flex items-center justify-end">
              <button
                type="button"
                onClick={() => {
                  logoutCustomer();
                  setIsEditProfileOpen(false);
                }}
                className="min-h-9 px-3 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <LogOut size={13} />
                <span>Sign out</span>
              </button>
            </div>
          </>
        ) : (
          /* ================= GUEST STATE ================= */
          <>
            <div className="px-6 pt-5 pb-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-center text-zinc-600 dark:text-zinc-300">
                  <User size={18} />
                </div>
                <div>
                  <h2 className="font-display text-lg font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
                    Your account
                  </h2>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">Browsing as guest</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close Profile"
                className="min-w-9 min-h-9 inline-flex items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-950 dark:hover:text-zinc-50 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6 space-y-5">
              <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Sign in or create an account to save your Nepal delivery address, protect your account with a password or PIN, and track every order live.
              </p>

              <button
                type="button"
                onClick={() => {
                  setIsEditProfileOpen(false);
                  setIsCustomerAuthOpen(true);
                }}
                className="w-full min-h-11 rounded-xl bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 text-sm font-semibold cursor-pointer transition-colors"
              >
                Sign in or create account
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
