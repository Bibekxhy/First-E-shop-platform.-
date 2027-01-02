import type React from 'react';
import { getDeviceId, getDeviceModelHint, setLock, clearLock, lockSecondsLeft, formatClock, type LockKind } from '../utils/loginLock';
import { getClientSessionToken, setClientSessionToken } from '../utils/authSessionToken';
import { stopGridAudioIfLoaded } from '../utils/worldFxBridge';
import { setPendingOrderOutboxScope } from '../utils/pendingOrderQueue';
import { buildClientErrorDetail } from '../ops/smtpErrorParser';
import { noteRateLimit } from '../utils/rateLimitBackoff';
import { STORAGE_KEYS } from './storeSanitizers';
import type {
  CustomerOrder,
  CustomerPreferences,
  CustomerProfile,
  DirectChatThread,
  OrderStatus,
  ProductGroup,
  StorePortal,
  StoreSettings
} from '../types/store';
import type {
  BlacklistedSessionNotice,
  InboxMessage,
  OwnerApprovalPending
} from './storeTypes';

export const sanitizeCatalogGroupsForGuest = (incoming: ProductGroup[]): ProductGroup[] => {
  if (!Array.isArray(incoming)) return [];
  const out: ProductGroup[] = [];
  for (const g of incoming) {
    if (!g || (g as any).hidden || !Array.isArray(g.items)) continue;
    const items = g.items
      .filter((it: any) => it && !it.hidden)
      .map((it: any) => {
        const { code: _c, productCode: _pc, internalCode: _ic, costPrice: _cp, supplierNotes: _sn, ...cleanItem } = it;
        if (Array.isArray(cleanItem.comboParts)) {
          cleanItem.comboParts = cleanItem.comboParts.map((part: any) => {
            if (!part || typeof part !== 'object') return part;
            const { code: _c2, productCode: _pc2, internalCode: _ic2, costPrice: _cp2, supplierNotes: _sn2, ...cleanPart } = part;
            return cleanPart;
          });
        }
        return cleanItem;
      });
    if (items.length > 0) {
      const { costPrice: _gcp, supplierNotes: _gsn, internalCode: _gic, ...cleanGroup } = g as any;
      out.push({ ...cleanGroup, items });
    }
  }
  return out;
};

export interface AuthActionDeps {
  settings: StoreSettings;
  currentCustomer: CustomerProfile | null;
  customerSessionOk: boolean;
  sessionToken: string;
  liveRef: React.MutableRefObject<{ orders: CustomerOrder[] }>;
  syncRef: React.MutableRefObject<{
    gv: number;
    gh: string;
    ov: number;
    mv: number;
    cv: number;
    k: string;
    ordersSnap: Map<string, string>;
    ordersTimer: any;
    pushOrdersPending: boolean;
  }>;
  groupsRef: React.MutableRefObject<ProductGroup[]>;
  prevOrdersStatusRef: React.MutableRefObject<Map<string, OrderStatus>>;
  prevChatUnreadRef: React.MutableRefObject<number | null>;
  syncHeaders: () => Record<string, string>;
  clearAuthNoticeAcks: () => void;
  markLogoutNoticeGuard: () => void;
  persistSessionTokenFallback: (tok: string) => void;
  setSessionToken: (tok: string) => void;
  setCustomerSessionOk: React.Dispatch<React.SetStateAction<boolean>>;
  setCurrentCustomer: React.Dispatch<React.SetStateAction<CustomerProfile | null>>;
  setSavedCustomers: React.Dispatch<React.SetStateAction<CustomerProfile[]>>;
  setIsOwnerLoggedIn: React.Dispatch<React.SetStateAction<boolean>>;
  setIsServiceLoggedIn: React.Dispatch<React.SetStateAction<boolean>>;
  setActivePortal: React.Dispatch<React.SetStateAction<StorePortal>>;
  setCurrentScreen: React.Dispatch<React.SetStateAction<'welcome' | 'store'>>;
  setIsCustomerAuthOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setSessionBlacklisted: React.Dispatch<React.SetStateAction<BlacklistedSessionNotice | null>>;
  setOrders: React.Dispatch<React.SetStateAction<CustomerOrder[]>>;
  setDirectChatThreads: React.Dispatch<React.SetStateAction<DirectChatThread[]>>;
  setCustomerChatThreads: React.Dispatch<React.SetStateAction<DirectChatThread[]>>;
  setInboxMessages: React.Dispatch<React.SetStateAction<InboxMessage[]>>;
  setIsCustomerChatOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setIsManagerChatOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setCustomerChatOrderRef: React.Dispatch<React.SetStateAction<number | null>>;
  setPublishedGroups: React.Dispatch<React.SetStateAction<ProductGroup[]>>;
  setGroups: React.Dispatch<React.SetStateAction<ProductGroup[]>>;
  setHasStagedChanges: React.Dispatch<React.SetStateAction<boolean>>;
  setSettings: React.Dispatch<React.SetStateAction<StoreSettings>>;
  updateSetting: <K extends keyof StoreSettings>(key: K, value: StoreSettings[K]) => void;
}

export function createAuthActions(deps: AuthActionDeps) {
  const {
    settings,
    currentCustomer,
    customerSessionOk,
    sessionToken,
    liveRef,
    syncRef,
    groupsRef,
    prevOrdersStatusRef,
    prevChatUnreadRef,
    syncHeaders,
    clearAuthNoticeAcks,
    markLogoutNoticeGuard,
    persistSessionTokenFallback,
    setSessionToken,
    setCustomerSessionOk,
    setCurrentCustomer,
    setSavedCustomers,
    setIsOwnerLoggedIn,
    setIsServiceLoggedIn,
    setActivePortal,
    setCurrentScreen,
    setIsCustomerAuthOpen,
    setSessionBlacklisted,
    setOrders,
    setDirectChatThreads,
    setCustomerChatThreads,
    setInboxMessages,
    setIsCustomerChatOpen,
    setIsManagerChatOpen,
    setCustomerChatOrderRef,
    setPublishedGroups,
    setGroups,
    setHasStagedChanges,
    setSettings,
    updateSetting
  } = deps;

  const postAuthJson = async (
    url: string,
    body: unknown,
    opts?: { headers?: Record<string, string>; retries?: number }
  ): Promise<{ ok: boolean; status: number; data: any; error?: string }> => {
    const maxRetries = opts?.retries ?? 2;
    // login lock-out timer: a device that is locked is told so at once, without asking the server again
    const lockKind: LockKind | null = url === '/api/customers/login' ? 'customer'
      : url === '/api/auth/login' ? ((body as any)?.role === 'service' ? 'manager' : 'owner') : null;
    if (lockKind) {
      const left = lockSecondsLeft(lockKind);
      if (left > 0) return { ok: false, status: 429, data: { ok: false, retryAfterSeconds: left }, error: `Too many wrong tries. Please wait ${formatClock(left)} before trying again.` };
    }
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const devId = getDeviceId();
        const modelHint = getDeviceModelHint();
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(devId ? { 'X-Device-Id': devId } : {}), ...(modelHint ? { 'X-Device-Model': modelHint } : {}), ...(opts?.headers || {}) },
          credentials: 'include',
          body: JSON.stringify(body)
        });
        const raw = await res.text();
        let data: any = null;
        try {
          data = raw ? JSON.parse(raw) : null;
        } catch {
          data = null;
        }
        // Retry briefly if gateway/proxy reports server still starting up
        if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
          continue;
        }
        if (res.status === 502 || res.status === 503 || res.status === 504) {
          return {
            ok: false,
            status: res.status,
            data,
            error: data?.error || 'Auth server is starting up or temporarily unavailable. Please wait a few seconds and try again.'
          };
        }
        if (lockKind) {
          if (res.status === 429 && Number(data?.retryAfterSeconds) > 0) setLock(lockKind, Number(data.retryAfterSeconds));
          else if (res.ok) clearLock(lockKind);
        }
        if (res.status === 429 && !data?.error) {
          return { ok: false, status: res.status, data, error: 'Too many login attempts. Please wait a few minutes and try again.' };
        }
        return { ok: res.ok, status: res.status, data };
      } catch (e) {
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
          continue;
        }
        console.warn(`Auth request error (${url})`, e);
        return { ok: false, status: 0, data: null, error: 'Network error connecting to auth server.' };
      }
    }
    return { ok: false, status: 0, data: null, error: 'Network error connecting to auth server.' };
  };

  const preventCustomerSessionInit = () => {
    setCustomerSessionOk(false);
    setCurrentCustomer(null);
    setSessionToken('');
    try {
      sessionStorage.removeItem('np_session_token');
      localStorage.removeItem(STORAGE_KEYS.CURRENT_CUSTOMER);
    } catch {}
    setActivePortal('customer');
    setCurrentScreen('welcome');
  };

  // Customer Registration & Auth (Backend-First Authoritative)
  // Stores a customer the server has just confirmed (sign-up, login or PIN reset): session token + profile on this device
  const applyCustomerSession = (srv: any, extraProfile?: Record<string, unknown>): CustomerProfile => {
    clearAuthNoticeAcks();
    // Force the next sync poll to fetch fresh catalog, orders, inbox messages, and direct chats for this customer
    syncRef.current.gv = -1;
    syncRef.current.ov = -1;
    syncRef.current.mv = -1;
    syncRef.current.cv = -1;
    syncRef.current.k = '';
    setCustomerChatThreads([]);
    setInboxMessages([]);
    setCustomerSessionOk(true);
    if (srv.token) {
      setSessionToken(srv.token);
      persistSessionTokenFallback(srv.token);
    }
    const profile: CustomerProfile = { ...(extraProfile || {}), ...srv.customer }; // the PIN / password is never kept in the browser
    setCurrentCustomer(profile);
    try {
      localStorage.setItem(STORAGE_KEYS.CURRENT_CUSTOMER, JSON.stringify(profile));
      const existingStr = localStorage.getItem(STORAGE_KEYS.CUSTOMERS_LIST);
      const list: CustomerProfile[] = existingStr ? JSON.parse(existingStr) : [];
      const updatedList = [...list.filter((c) => c.customerNumber !== profile.customerNumber), profile];
      setSavedCustomers(updatedList);
      localStorage.setItem(STORAGE_KEYS.CUSTOMERS_LIST, JSON.stringify(updatedList));
    } catch (e) {
      console.warn('Customer save error', e);
    }
    return profile;
  };

  const finishOwnerLogin = (token: string) => {
    clearAuthNoticeAcks();
    setSessionToken(token);
    persistSessionTokenFallback(token);
    setIsOwnerLoggedIn(true);
  };

  const registerCustomer = async (
    profileData: Omit<CustomerProfile, 'customerNumber' | 'createdAt'>,
    extra: { pin: string; email?: string; emailCode?: string; skipVerify?: boolean; googleIdToken?: string }
  ): Promise<{ customerNumber: string; username: string; error?: string; blacklisted?: boolean; blacklistReason?: string }> => {
    const { password: _pw, ...profileNoPassword } = profileData as any;
    const { ok, status, data: srv, error } = await postAuthJson(
      '/api/customers/register',
      {
        profile: profileData,
        pin: extra.pin,
        ...(extra.googleIdToken ? { googleIdToken: extra.googleIdToken } : {}),
        ...(extra.email ? { email: extra.email } : {}),
        ...(extra.emailCode ? { emailCode: extra.emailCode } : {}),
        ...(extra.skipVerify ? { skipVerify: extra.skipVerify } : {})
      },
      { retries: 0 }
    );
    if (error) return { customerNumber: '', username: '', error };
    if (!ok || !srv || srv.ok === false) {
      const blacklisted = Boolean(srv?.blacklisted || (status === 403 && /block|restrict/i.test(String(srv?.error || ''))));
      const blacklistReason = String(srv?.blacklistReason || '');
      if (blacklisted) {
        preventCustomerSessionInit();
        setIsCustomerAuthOpen(false);
        setSessionBlacklisted({
          reason: blacklistReason,
          message: typeof srv?.error === 'string' ? srv.error : undefined,
          attemptedVia: 'signup',
          identifier: String(profileData?.phone || extra.email || '').trim() || undefined
        });
      }
      return {
        customerNumber: '',
        username: '',
        error: srv?.error || 'Registration failed. Please check your details.',
        ...(blacklisted ? { blacklisted: true, blacklistReason } : {})
      };
    }
    if (!srv.token || !srv.customer) {
      return { customerNumber: '', username: '', error: 'The shop server did not confirm the account. Please try again.' };
    }
    const profile = applyCustomerSession(srv, profileNoPassword);
    return { customerNumber: profile.customerNumber, username: profile.username || '' };
  };

  const loginCustomer = async (
    identifier: string,
    pin?: string
  ): Promise<{ success: boolean; error?: string; needsPin?: boolean; needsSetup?: boolean; blacklisted?: boolean; blacklistReason?: string }> => {
    const trimmedIdentifier = identifier.trim();
    const { ok, status, data, error } = await postAuthJson('/api/customers/login', { identifier: trimmedIdentifier, pin: pin || undefined });
    if (error) return { success: false, error };
    if (!ok || !data || data.ok === false || !data.customer) {
      const blacklisted = Boolean(data?.blacklisted || (status === 403 && /block|restrict/i.test(String(data?.error || ''))));
      const blacklistReason = String(data?.blacklistReason || '');
      if (blacklisted) {
        preventCustomerSessionInit();
        setIsCustomerAuthOpen(false);
        setSessionBlacklisted({
          reason: blacklistReason,
          message: typeof data?.error === 'string' ? data.error : undefined,
          attemptedVia: /[a-zA-Z@]/.test(trimmedIdentifier) ? 'email' : 'phone',
          identifier: trimmedIdentifier || undefined
        });
      }
      return {
        success: false,
        needsPin: Boolean(data?.needsPin),
        error: data?.error || (status === 404 ? 'Account not found.' : 'Login failed. Please check your details.'),
        ...(blacklisted ? { blacklisted: true, blacklistReason } : {})
      };
    }
    if (data.customer.blacklisted) {
      preventCustomerSessionInit();
      setIsCustomerAuthOpen(false);
      setSessionBlacklisted({
        reason: String(data.customer.blacklistReason || ''),
        attemptedVia: /[a-zA-Z@]/.test(trimmedIdentifier) ? 'email' : 'phone',
        identifier: trimmedIdentifier || undefined
      });
      return {
        success: false,
        blacklisted: true,
        blacklistReason: String(data.customer.blacklistReason || ''),
        error: 'Your account is restricted because this account, phone number, or email address has been blacklisted by the shop owner.'
      };
    }
    applyCustomerSession(data);
    return { success: true, needsSetup: Boolean(data.needsSetup) };
  };

  const loginUnified = async (
    identifier: string,
    password?: string,
    backupCode?: string
  ): Promise<{
    success: boolean;
    role?: 'customer' | 'owner' | 'service';
    error?: string;
    needsPin?: boolean;
    needsSetup?: boolean;
    blacklisted?: boolean;
    blacklistReason?: string;
    pending?: OwnerApprovalPending;
  }> => {
    const trimmedIdentifier = identifier.trim();
    const trimmedPassword = (password ?? '').trim();
    const { ok, status, data, error } = await postAuthJson('/api/auth/unified-login', {
      identifier: trimmedIdentifier,
      password: trimmedPassword || undefined,
      ...(backupCode && backupCode.trim() ? { backupCode: backupCode.trim() } : {})
    });
    if (error) return { success: false, error };

    // New-device verification challenge (only returned after credentials are verified on server)
    if (status === 202 && data?.pending && data?.pendingId && data?.pollKey) {
      return {
        success: false,
        pending: {
          id: String(data.pendingId),
          pollKey: String(data.pollKey),
          emailHint: String(data.emailHint || ''),
          expiresInSeconds: Number(data.expiresInSeconds) || 900
        }
      };
    }

    if (!ok || !data || data.ok === false) {
      const blacklisted = Boolean(data?.blacklisted || (status === 403 && /block|restrict/i.test(String(data?.error || ''))));
      const blacklistReason = String(data?.blacklistReason || '');
      if (blacklisted) {
        preventCustomerSessionInit();
        setIsCustomerAuthOpen(false);
        setSessionBlacklisted({
          reason: blacklistReason,
          message: typeof data?.error === 'string' ? data.error : undefined,
          attemptedVia: /[a-zA-Z@]/.test(trimmedIdentifier) ? 'email' : 'phone',
          identifier: trimmedIdentifier || undefined
        });
      }
      return {
        success: false,
        needsPin: Boolean(data?.needsPin),
        error: data?.error || 'Invalid login details. Please check your credentials and try again.',
        ...(blacklisted ? { blacklisted: true, blacklistReason } : {})
      };
    }

    if (data.role === 'owner' && data.token) {
      finishOwnerLogin(String(data.token));
      return { success: true, role: 'owner' };
    }

    if (data.role === 'service' && data.token) {
      clearAuthNoticeAcks();
      setSessionToken(String(data.token));
      persistSessionTokenFallback(String(data.token));
      setIsServiceLoggedIn(true);
      return { success: true, role: 'service' };
    }

    if (data.role === 'customer' && data.customer) {
      if (data.customer.blacklisted) {
        preventCustomerSessionInit();
        setIsCustomerAuthOpen(false);
        setSessionBlacklisted({
          reason: String(data.customer.blacklistReason || ''),
          attemptedVia: /[a-zA-Z@]/.test(trimmedIdentifier) ? 'email' : 'phone',
          identifier: trimmedIdentifier || undefined
        });
        return {
          success: false,
          blacklisted: true,
          blacklistReason: String(data.customer.blacklistReason || ''),
          error: 'Your account is restricted because this account, phone number, or email address has been blacklisted by the shop owner.'
        };
      }
      applyCustomerSession(data);
      return { success: true, role: 'customer', needsSetup: Boolean(data.needsSetup) };
    }

    return {
      success: false,
      error: data?.error || 'Invalid login details. Please check your credentials and try again.'
    };
  };

  const sendCustomerEmailCode = async (purpose: 'signup' | 'email', email: string) => {
    const { ok, status, data, error } = await postAuthJson('/api/customers/email-code', { purpose, email: email.trim() }, { retries: 0, headers: syncHeaders() });
    // a 503 means "the shop's e-mail is down" here, and its body says whether the customer may continue without verifying
    if (!ok || !data || data.ok === false) {
      const msg = data?.error || error || 'Could not send the code.';
      const blacklisted = Boolean(data?.blacklisted || (status === 403 && /block|restrict/i.test(String(msg))));
      return {
        ok: false,
        error: msg,
        errorDetail: blacklisted
          ? null
          : buildClientErrorDetail({
              status,
              data,
              fallbackTitle: 'Could not send verification email',
              fallbackMessage: msg,
              audience: 'customer'
            }),
        canSkip: blacklisted ? false : Boolean(data?.canSkip),
        ...(blacklisted ? { blacklisted: true, blacklistReason: String(data?.blacklistReason || '') } : {})
      };
    }
    return { ok: true };
  };

  const forgotCustomerPin = async (phone: string) => {
    const trimmedPhone = phone.trim();
    const { ok, status, data, error } = await postAuthJson('/api/customers/forgot', { phone: trimmedPhone }, { retries: 0 });
    if (error || !ok || !data || data.ok === false) {
      const msg = data?.error || error || 'Could not send the code.';
      const blacklisted = Boolean(data?.blacklisted || (status === 403 && /block|restrict/i.test(String(msg))));
      const blacklistReason = String(data?.blacklistReason || '');
      if (blacklisted) {
        preventCustomerSessionInit();
        setIsCustomerAuthOpen(false);
        setSessionBlacklisted({
          reason: blacklistReason,
          message: typeof msg === 'string' ? msg : undefined,
          attemptedVia: /[a-zA-Z@]/.test(trimmedPhone) ? 'email' : 'phone',
          identifier: trimmedPhone || undefined
        });
      }
      return {
        ok: false,
        error: msg,
        errorDetail: blacklisted
          ? null
          : buildClientErrorDetail({
              status,
              data,
              fallbackTitle: 'Could not send password reset email',
              fallbackMessage: msg,
              audience: 'customer'
            }),
        ...(blacklisted ? { blacklisted: true, blacklistReason } : {})
      };
    }
    return { ok: true, maskedEmail: String(data.maskedEmail || '') };
  };

  const resetCustomerPin = async (phone: string, code: string, newPin: string) => {
    const trimmedPhone = phone.trim();
    const { ok, status, data, error } = await postAuthJson('/api/customers/reset-pin', { phone: trimmedPhone, code: code.trim(), newPin }, { retries: 0 });
    if (error) return { ok: false, error };
    if (!ok || !data || data.ok === false || !data.customer) {
      const blacklisted = Boolean(data?.blacklisted || (status === 403 && /block|restrict/i.test(String(data?.error || ''))));
      const blacklistReason = String(data?.blacklistReason || '');
      if (blacklisted) {
        preventCustomerSessionInit();
        setIsCustomerAuthOpen(false);
        setSessionBlacklisted({
          reason: blacklistReason,
          message: typeof data?.error === 'string' ? data.error : undefined,
          attemptedVia: /[a-zA-Z@]/.test(trimmedPhone) ? 'email' : 'phone',
          identifier: trimmedPhone || undefined
        });
      }
      return {
        ok: false,
        error: data?.error || 'Could not reset the password.',
        ...(blacklisted ? { blacklisted: true, blacklistReason } : {})
      };
    }
    if (data.customer.blacklisted) {
      preventCustomerSessionInit();
      setIsCustomerAuthOpen(false);
      setSessionBlacklisted({
        reason: String(data.customer.blacklistReason || ''),
        attemptedVia: /[a-zA-Z@]/.test(trimmedPhone) ? 'email' : 'phone',
        identifier: trimmedPhone || undefined
      });
      return { ok: false, blacklisted: true, blacklistReason: String(data.customer.blacklistReason || ''), error: 'Account Restricted' };
    }
    applyCustomerSession(data);
    return { ok: true };
  };

  const changeCustomerPin = async (currentPin: string, newPin: string) => {
    const { ok, data, error } = await postAuthJson('/api/customers/change-pin', { currentPin, newPin }, { retries: 0, headers: syncHeaders() });
    if (error) return { ok: false, error };
    if (!ok || !data || data.ok === false || !data.customer) return { ok: false, error: data?.error || 'Could not change the password.' };
    applyCustomerSession({ customer: data.customer });
    return { ok: true };
  };

  const setCustomerRecoveryEmail = async (email: string, opts: { code?: string; skipVerify?: boolean; currentPin?: string; googleIdToken?: string }) => {
    const { ok, data, error } = await postAuthJson(
      '/api/customers/set-email',
      {
        email: email.trim(),
        code: opts.code,
        skipVerify: opts.skipVerify,
        currentPin: opts.currentPin,
        ...(opts.googleIdToken ? { googleIdToken: opts.googleIdToken } : {})
      },
      { retries: 0, headers: syncHeaders() }
    );
    if (error) return { ok: false, error };
    if (!ok || !data || data.ok === false || !data.customer) return { ok: false, error: data?.error || 'Could not save the e-mail.' };
    applyCustomerSession({ customer: data.customer });
    return { ok: true };
  };

  const clearPortalClientData = () => {
    const s = syncRef.current;
    if (s.ordersTimer) { clearTimeout(s.ordersTimer); s.ordersTimer = null; }
    s.pushOrdersPending = false;
    s.ordersSnap.clear();
    prevOrdersStatusRef.current.clear();
    s.ov = -1;
    s.mv = -1;
    s.cv = -1;
    s.gv = -1;
    s.gh = '';
    s.k = '';
    liveRef.current.orders = [];
    prevChatUnreadRef.current = null;
    setClientSessionToken('');
    setOrders([]);
    setSavedCustomers([]);
    setDirectChatThreads([]);
    setCustomerChatThreads([]);
    setInboxMessages([]);
    setIsCustomerChatOpen(false);
    setIsManagerChatOpen(false);
    setCustomerChatOrderRef(null);
    setPublishedGroups((prev) => {
      const guestSafe = sanitizeCatalogGroupsForGuest(prev);
      setGroups(guestSafe);
      groupsRef.current = guestSafe;
      return guestSafe;
    });
    setHasStagedChanges(false);
    setSettings((prev) => {
      const {
        recoveryEmail: _re,
        recoveryPhone: _rp,
        salesResetAt: _sr,
        defaultDeliveryPhone: _ddp,
        deliveryDriverPhones: _ddps,
        ownerId: _oid,
        ownerPassword: _op,
        ownerPasswordHash: _oph,
        serviceId: _sid,
        servicePasskey: _sp,
        servicePasskeyHash: _sph,
        ...pubSettings
      } = prev as any;
      return pubSettings as StoreSettings;
    });
    setPendingOrderOutboxScope(null);
    try {
      sessionStorage.removeItem('np_session_token');
      localStorage.removeItem(STORAGE_KEYS.ORDERS);
      localStorage.removeItem(STORAGE_KEYS.CUSTOMERS_LIST);
      localStorage.removeItem(STORAGE_KEYS.GROUPS);
      localStorage.removeItem(STORAGE_KEYS.STAGED_GROUPS);
      localStorage.removeItem(STORAGE_KEYS.SETTINGS);
      localStorage.removeItem('np_store_gv_v1');
      localStorage.removeItem(STORAGE_KEYS.OWNER_SESSION);
      localStorage.removeItem(STORAGE_KEYS.CURRENT_CUSTOMER);
      localStorage.removeItem('np_active_portal_v1');
    } catch {}
  };

  const logoutCustomer = async () => {
    markLogoutNoticeGuard();
    try {
      const tok = getClientSessionToken() || sessionToken;
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(tok ? { Authorization: `Bearer ${tok}` } : {})
        },
        credentials: 'include'
      }).catch(() => {});
    } catch {}

    setCustomerSessionOk(false);
    setCurrentCustomer(null);
    setSessionToken('');
    stopGridAudioIfLoaded();
    clearPortalClientData();
    setActivePortal('customer');
    setCurrentScreen('welcome');
  };

  const updateCustomerPreferences = async (
    prefs: Partial<CustomerPreferences>
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!currentCustomer || !customerSessionOk) {
      return { ok: false, error: 'Please sign in to your account first.' };
    }
    const payload: Partial<CustomerPreferences> = {};
    if (typeof prefs.closeGridPopup === 'boolean') payload.closeGridPopup = prefs.closeGridPopup;
    if (typeof prefs.gridAnimations === 'boolean') payload.gridAnimations = prefs.gridAnimations;
    if (typeof prefs.gridMusic === 'boolean') payload.gridMusic = prefs.gridMusic;
    if (
      prefs.gridColumns === 1 ||
      prefs.gridColumns === 2 ||
      prefs.gridColumns === 3 ||
      prefs.gridColumns === 4
    ) {
      payload.gridColumns = prefs.gridColumns;
    }
    if (Object.keys(payload).length === 0) {
      return { ok: false, error: 'No preference changes specified.' };
    }

    const prevCustomer = currentCustomer;
    const prevClosePopup =
      typeof prevCustomer.preferences?.closeGridPopup === 'boolean'
        ? prevCustomer.preferences.closeGridPopup
        : true;
    const prevRawCols = Number(prevCustomer.preferences?.gridColumns);
    const prevGridColumns: 1 | 2 | 3 | 4 =
      prevRawCols === 1 || prevRawCols === 2 || prevRawCols === 3 || prevRawCols === 4
        ? prevRawCols
        : 4;
    const prevPrefs: CustomerPreferences = {
      closeGridPopup: prevClosePopup,
      gridAnimations: prevClosePopup ? false : Boolean(prevCustomer.preferences?.gridAnimations),
      gridMusic: prevClosePopup ? false : Boolean(prevCustomer.preferences?.gridMusic),
      gridColumns: prevGridColumns
    };
    const nextClosePopup = payload.closeGridPopup ?? prevPrefs.closeGridPopup;

    if (nextClosePopup && (payload.gridAnimations === true || payload.gridMusic === true)) {
      return {
        ok: false,
        error: 'Turn off Close Grid Pop-up first to enable animations or music.'
      };
    }

    if (nextClosePopup && payload.closeGridPopup === true) {
      payload.gridAnimations = false;
      payload.gridMusic = false;
    }

    const nextPrefs: CustomerPreferences = {
      closeGridPopup: nextClosePopup,
      gridAnimations: nextClosePopup ? false : (payload.gridAnimations ?? prevPrefs.gridAnimations),
      gridMusic: nextClosePopup ? false : (payload.gridMusic ?? prevPrefs.gridMusic),
      gridColumns: payload.gridColumns ?? prevPrefs.gridColumns
    };

    if (!nextPrefs.gridMusic) {
      stopGridAudioIfLoaded();
    }

    setCurrentCustomer((curr) =>
      curr && curr.customerNumber === prevCustomer.customerNumber
        ? { ...curr, preferences: nextPrefs }
        : curr
    );

    const rollbackPrefs = () => {
      setCurrentCustomer((curr) =>
        curr && curr.customerNumber === prevCustomer.customerNumber
          ? { ...curr, preferences: prevPrefs }
          : curr
      );
      if (!prevPrefs.gridMusic) stopGridAudioIfLoaded();
    };

    try {
      const r = await fetch('/api/customers/preferences', {
        method: 'POST',
        headers: syncHeaders(),
        credentials: 'include',
        body: JSON.stringify(payload)
      });
      if (r.status === 429) {
        noteRateLimit(r);
      }
      const body = await r.json().catch(() => ({} as any));
      if (!r.ok || body?.ok === false) {
        rollbackPrefs();
        return {
          ok: false,
          error:
            body?.error ||
            (r.status === 429
              ? 'Too many requests right now. Please wait a few seconds and try again.'
              : r.status === 401
              ? 'Your login ended. Please sign in again.'
              : 'Could not save your preferences right now.')
        };
      }
      setCurrentCustomer((curr) => {
        const base =
          curr && curr.customerNumber === prevCustomer.customerNumber ? curr : prevCustomer;
        const savedCustomer: CustomerProfile =
          body?.customer && typeof body.customer === 'object'
            ? { ...base, ...body.customer }
            : { ...base, preferences: nextPrefs };
        try {
          localStorage.setItem(STORAGE_KEYS.CURRENT_CUSTOMER, JSON.stringify(savedCustomer));
        } catch {
          // Ignore storage quota errors
        }
        return savedCustomer;
      });
      return { ok: true };
    } catch {
      rollbackPrefs();
      return { ok: false, error: 'Network error. Could not save your preferences.' };
    }
  };

  const updateCustomerProfile = async (data: Partial<CustomerProfile>): Promise<{ ok: boolean; error?: string }> => {
    if (!currentCustomer) return { ok: false, error: 'Please sign in first.' };
    let updated = { ...currentCustomer, ...data };
    // The shared server validates and persists the change first; never claim local success when the server rejects or fails.
    try {
      const r = await fetch('/api/customers/update', {
        method: 'POST',
        headers: syncHeaders(),
        credentials: 'include',
        body: JSON.stringify({
          customerNumber: currentCustomer.customerNumber,
          data
        })
      });
      const body = await r.json().catch(() => ({} as any));
      if (!r.ok || body?.ok === false) {
        return {
          ok: false,
          error: body?.error || (r.status === 401 ? 'Your login ended. Please sign in again.' : 'Could not save your changes on the server.')
        };
      }
      if (body?.customer && typeof body.customer === 'object') {
        updated = { ...updated, ...body.customer };
      }
    } catch {
      return { ok: false, error: 'Network error. Could not save your changes to the server.' };
    }
    setCurrentCustomer(updated);
    try {
      localStorage.setItem(STORAGE_KEYS.CURRENT_CUSTOMER, JSON.stringify(updated));
      const existingStr = localStorage.getItem(STORAGE_KEYS.CUSTOMERS_LIST);
      const list: CustomerProfile[] = existingStr ? JSON.parse(existingStr) : [];
      const updatedList = list.map((c) =>
        c.customerNumber === updated.customerNumber ? updated : c
      );
      localStorage.setItem(STORAGE_KEYS.CUSTOMERS_LIST, JSON.stringify(updatedList));
    } catch (e) {
      console.warn('Update profile error', e);
    }
    return { ok: true };
  };

  // Owner Authentication: validates credentials against server and establishes server session
  const loginOwner = async (password: string, id?: string, backupCode?: string): Promise<{ success: boolean; error?: string; pending?: OwnerApprovalPending }> => {
    const trimmedPass = password.trim();
    const trimmedId = (id || '').trim();
    if (!trimmedPass) return { success: false, error: 'Password is required.' };

    const { ok, status, data: j, error } = await postAuthJson('/api/auth/login', {
      role: 'owner',
      id: trimmedId,
      password: trimmedPass,
      ...(backupCode && backupCode.trim() ? { backupCode: backupCode.trim() } : {})
    });
    if (error) {
      return { success: false, error };
    }
    // a device the shop has not seen before: the password was right, now the owner must tap "Yes, it is me" in an e-mail
    if (status === 202 && j?.pending && j?.pendingId && j?.pollKey) {
      return { success: false, pending: { id: String(j.pendingId), pollKey: String(j.pollKey), emailHint: String(j.emailHint || ''), expiresInSeconds: Number(j.expiresInSeconds) || 900 } };
    }
    if (ok && j?.ok && j?.token) {
      finishOwnerLogin(j.token);
      return { success: true };
    }
    return {
      success: false,
      error: j?.error || (status >= 500 ? 'Auth server error. Please try again.' : 'Incorrect Owner ID/Phone or Password.')
    };
  };

  const pollOwnerApproval = async (p: OwnerApprovalPending): Promise<{ status: 'pending' | 'approved' | 'denied' | 'expired' | 'gone' | 'error' }> => {
    const r = await postAuthJson('/api/auth/owner-approval/status', { id: p.id, pollKey: p.pollKey }, { headers: { 'X-Device-Id': getDeviceId(), ...(getDeviceModelHint() ? { 'X-Device-Model': getDeviceModelHint() } : {}) }, retries: 0 });
    if (r.error || !r.ok || !r.data?.ok) return { status: 'error' };
    if (r.data.status === 'approved' && r.data.token) { finishOwnerLogin(String(r.data.token)); return { status: 'approved' }; }
    const st = String(r.data.status);
    return { status: (['pending', 'denied', 'expired', 'gone'].includes(st) ? st : 'error') as 'pending' | 'denied' | 'expired' | 'gone' | 'error' };
  };

  const resendOwnerApproval = async (p: OwnerApprovalPending): Promise<{ ok: boolean; error?: string; waitSeconds?: number }> => {
    const r = await postAuthJson('/api/auth/owner-approval/resend', { id: p.id, pollKey: p.pollKey }, { headers: { 'X-Device-Id': getDeviceId(), ...(getDeviceModelHint() ? { 'X-Device-Model': getDeviceModelHint() } : {}) }, retries: 0 });
    if (r.data?.ok) return { ok: true };
    return { ok: false, error: r.data?.error || r.error || 'Could not send the e-mail again.', waitSeconds: Number(r.data?.waitSeconds) || undefined };
  };

  const logoutOwner = async () => {
    markLogoutNoticeGuard();
    try {
      const tok = getClientSessionToken() || sessionToken;
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(tok ? { Authorization: `Bearer ${tok}` } : {})
        }
      });
    } catch (e) {
      console.warn('Owner logout request error', e);
    }
    setIsOwnerLoggedIn(false);
    setCustomerSessionOk(false);
    setCurrentCustomer(null);
    setSessionToken('');
    clearPortalClientData();
    setActivePortal('customer');
    setCurrentScreen('welcome');
  };

  const changeOwnerCredentials = async (newId: string, newPass: string, recoveryPhone?: string, code?: string) => {
    const cleanId = newId.trim();
    const cleanPass = newPass.trim();
    if (!cleanId && !cleanPass && !(recoveryPhone && recoveryPhone.trim())) return { ok: true };
    // The server is asked FIRST (it checks the e-mail code); nothing is changed on this device unless it says yes.
    try {
      const tok = getClientSessionToken() || sessionToken;
      const res = await fetch('/api/auth/credentials/owner', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(tok ? { Authorization: `Bearer ${tok}` } : {})
        },
        body: JSON.stringify({
          ...(cleanId ? { ownerId: cleanId } : {}),
          ...(cleanPass ? { ownerPassword: cleanPass, newPassword: cleanPass } : {}),
          recoveryPhone: recoveryPhone?.trim(),
          code: code ? code.trim() : undefined
        })
      });
      const d = await res.json().catch(() => ({ ok: false, error: 'The server sent an unreadable answer.' }));
      if (res.ok && d.ok !== false) {
        if (cleanId) updateSetting('ownerId', cleanId);
        if (recoveryPhone && recoveryPhone.trim()) updateSetting('recoveryPhone', recoveryPhone.trim());
        updateSetting('isOwnerConfigured', true);
        return { ...d, ok: true };
      }
      return { ok: false, error: d.error || 'The change was not accepted by the server.' };
    } catch (e) {
      console.warn('Error updating owner credentials on server', e);
      return { ok: false, error: 'Network error updating credentials on server' };
    }
  };

  const changeOwnerPassword = (newPass: string, recoveryPhone: string) => {
    return changeOwnerCredentials(settings.ownerId || 'owner', newPass, recoveryPhone);
  };

  // Manager / Delivery Desk Authentication
  const loginService = async (passkey: string, id?: string): Promise<{ success: boolean; error?: string }> => {
    const trimmedKey = passkey.trim();
    const trimmedId = (id || '').trim();
    if (!trimmedKey) return { success: false, error: 'Manager passkey is required.' };

    const { ok, status, data: j, error } = await postAuthJson('/api/auth/login', {
      role: 'service',
      id: trimmedId,
      password: trimmedKey
    });
    if (error) {
      return { success: false, error };
    }
    if (ok && j?.ok && j?.token) {
      clearAuthNoticeAcks();
      setSessionToken(j.token);
      persistSessionTokenFallback(j.token);
      setIsServiceLoggedIn(true);
      return { success: true };
    }
    return {
      success: false,
      error: j?.error || (status >= 500 ? 'Auth server error. Please try again.' : 'Invalid Manager ID/Phone or Passkey.')
    };
  };

  const logoutService = async () => {
    markLogoutNoticeGuard();
    try {
      const tok = getClientSessionToken() || sessionToken;
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(tok ? { Authorization: `Bearer ${tok}` } : {})
        }
      });
    } catch (e) {
      console.warn('Service logout request error', e);
    }
    setIsServiceLoggedIn(false);
    setCustomerSessionOk(false);
    setCurrentCustomer(null);
    setSessionToken('');
    clearPortalClientData();
    setActivePortal('customer');
    setCurrentScreen('welcome');
  };

  const changeServiceCredentials = async (newId: string, newPasskey: string, code?: string) => {
    const cleanId = newId.trim();
    const cleanKey = newPasskey.trim();
    if (!cleanId && !cleanKey) return { ok: true };
    // The server is asked FIRST: the manager's login reads the server's copy, so an ID kept only on this device never really changed.
    // The ID alone is enough (the passkey is optional); nothing changes on this device unless the server says yes.
    try {
      const tok = getClientSessionToken() || sessionToken;
      const res = await fetch('/api/auth/credentials/service', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(tok ? { Authorization: `Bearer ${tok}` } : {})
        },
        body: JSON.stringify({
          ...(cleanId ? { serviceId: cleanId } : {}),
          ...(cleanKey ? { servicePasskey: cleanKey, newPasskey: cleanKey } : {}),
          code: code ? code.trim() : undefined
        })
      });
      const d = await res.json().catch(() => ({ ok: false, error: 'The server sent an unreadable answer.' }));
      if (res.ok && d.ok !== false) {
        if (cleanId) updateSetting('serviceId', cleanId.toLowerCase());
        return { ...d, ok: true };
      }
      return { ok: false, error: d.error || 'The change was not accepted by the server.' };
    } catch (e) {
      console.warn('Error updating service credentials on server', e);
      return { ok: false, error: 'Network error updating credentials on server' };
    }
  };

  const changeServicePasskey = (newPasskey: string) => {
    return changeServiceCredentials(settings.serviceId || 'manager', newPasskey);
  };

  return {
    clearPortalClientData,
    registerCustomer,
    loginCustomer,
    loginUnified,
    sendCustomerEmailCode,
    forgotCustomerPin,
    resetCustomerPin,
    changeCustomerPin,
    setCustomerRecoveryEmail,
    logoutCustomer,
    updateCustomerPreferences,
    updateCustomerProfile,
    loginOwner,
    pollOwnerApproval,
    resendOwnerApproval,
    logoutOwner,
    changeOwnerPassword,
    changeOwnerCredentials,
    loginService,
    logoutService,
    changeServicePasskey,
    changeServiceCredentials
  };
}
