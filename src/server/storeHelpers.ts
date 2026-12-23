// Customer index lookups, blacklist matching, and public response sanitizers extracted from server.ts.

import { cleanPin } from '../utils/deliveryPin.ts';

export const BLACKLIST_BLOCK_MSG =
  'Your account is restricted because this account, phone number, or email address has been blacklisted by the shop owner.';

export const SECRET_SETTING_KEYS = [
  'ownerPassword',
  'ownerPasswordHash',
  'servicePasskey',
  'servicePasskeyHash',
  'recoveryPhone',
  'mailAppPassword',
  'ownerId',
  'serviceId'
] as const;

export function publicSettings(s: any, forOwner = false, forStaff = false) {
  const copy = { ...(s || {}) };
  SECRET_SETTING_KEYS.forEach((k) => delete copy[k]);
  // The e-mail that receives backups and reset codes is private: only the signed-in owner sees it
  if (!forOwner) {
    delete copy.recoveryEmail;
    delete copy.salesResetAt;
    if (typeof copy.emailBeforeRepair === 'string') {
      copy.emailBeforeRepair = copy.emailBeforeRepair.replace(/[a-zA-Z0-9._%+-]+@/g, '[redacted]@');
    }
  }
  if (!forOwner && !forStaff) {
    delete copy.defaultDeliveryPhone;
    delete copy.deliveryDriverPhones;
  }
  return copy;
}

export function publicCustomer(c: any) {
  const closeGridPopup =
    typeof c?.preferences?.closeGridPopup === 'boolean'
      ? c.preferences.closeGridPopup
      : true;
  return {
    customerNumber: c.customerNumber,
    username: c.username,
    name: c.name,
    phone: c.phone,
    district: c.district,
    municipality: c.municipality,
    wardNo: c.wardNo,
    place: c.place,
    pin: cleanPin(c.pin),
    email: c.email || '',
    emailVerified: Boolean(c.emailVerified),
    hasLoginPin: Boolean(c.loginPinHash),
    preferences: {
      closeGridPopup,
      gridAnimations: closeGridPopup ? false : Boolean(c?.preferences?.gridAnimations),
      gridMusic: closeGridPopup ? false : Boolean(c?.preferences?.gridMusic)
    },
    createdAt: c.createdAt
  };
}

export function createCustomerIndex(
  shared: { customers: any[] },
  digitsOf: (v: unknown) => string,
  samePhone: (a: unknown, b: unknown) => boolean
) {
  let customerIndexDirty = false;
  let cachedCustRef: any[] | null = null;
  let cachedCustLen = -1;
  let cachedRegCount = 0;
  const custByNumber = new Map<string, any>();
  const custByPhone10 = new Map<string, any>();
  const custByEmailLower = new Map<string, any>();

  const invalidateCustomerIndex = () => {
    customerIndexDirty = true;
  };

  const rebuildCustomerIndexIfNeeded = () => {
    const list = Array.isArray(shared.customers) ? shared.customers : [];
    if (!customerIndexDirty && cachedCustRef === shared.customers && cachedCustLen === list.length) {
      return;
    }
    custByNumber.clear();
    custByPhone10.clear();
    custByEmailLower.clear();
    let regCount = 0;
    for (const c of list) {
      if (!c) continue;
      const cNum = String(c.customerNumber || '').trim();
      if (cNum) {
        regCount++;
        if (!custByNumber.has(cNum)) custByNumber.set(cNum, c);
      }
      const ph = digitsOf(c.phone);
      if (ph.length >= 7) {
        const k = ph.slice(-10);
        if (!custByPhone10.has(k)) custByPhone10.set(k, c);
      }
      const em = String(c.email || '').trim().toLowerCase();
      if (em && !custByEmailLower.has(em)) {
        custByEmailLower.set(em, c);
      }
    }
    cachedCustRef = shared.customers;
    cachedCustLen = list.length;
    cachedRegCount = regCount;
    customerIndexDirty = false;
  };

  const findCustomerByNumber = (customerNumber: unknown): any | null => {
    const key = String(customerNumber ?? '').trim();
    if (!key) return null;
    rebuildCustomerIndexIfNeeded();
    return custByNumber.get(key) || null;
  };

  const findCustomerByPhone = (phone: unknown): any | null => {
    const ph = digitsOf(phone);
    if (ph.length < 7) return null;
    rebuildCustomerIndexIfNeeded();
    const hit = custByPhone10.get(ph.slice(-10)) || null;
    if (hit && samePhone(hit.phone, ph)) return hit;
    return (shared.customers || []).find((c: any) => samePhone(c?.phone, ph)) || null;
  };

  const findCustomerByEmail = (email: unknown): any | null => {
    const em = String(email ?? '').trim().toLowerCase();
    if (!em) return null;
    rebuildCustomerIndexIfNeeded();
    const hit = custByEmailLower.get(em) || null;
    if (hit && String(hit.email || '').trim().toLowerCase() === em) return hit;
    return (shared.customers || []).find((c: any) => String(c?.email || '').trim().toLowerCase() === em) || null;
  };

  const getRegisteredCustomerCount = (): number => {
    rebuildCustomerIndexIfNeeded();
    return cachedRegCount;
  };

  return {
    invalidateCustomerIndex,
    rebuildCustomerIndexIfNeeded,
    findCustomerByNumber,
    findCustomerByPhone,
    findCustomerByEmail,
    getRegisteredCustomerCount
  };
}

export function createBlacklistHelpers(
  shared: { blacklistedPhones?: any[]; blacklistedEmails?: any[] },
  digitsOf: (v: unknown) => string
) {
  const normalizePhoneKey = (v: unknown): string => {
    const d = digitsOf(v);
    return d.length >= 8 ? d.slice(-10) : '';
  };

  const normalizeEmailKey = (v: unknown): string => {
    const e = String(v ?? '').trim().toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) ? e : '';
  };

  const findBlacklistPhoneEntry = (phone: unknown) => {
    const key = normalizePhoneKey(phone);
    if (!key) return null;
    return (shared.blacklistedPhones || []).find((e: any) => normalizePhoneKey(e?.phone) === key) || null;
  };

  const findBlacklistEmailEntry = (email: unknown) => {
    const key = normalizeEmailKey(email);
    if (!key) return null;
    return (shared.blacklistedEmails || []).find((e: any) => normalizeEmailKey(e?.email) === key) || null;
  };

  const isPhoneBlacklisted = (phone: unknown): boolean => Boolean(findBlacklistPhoneEntry(phone));
  const isEmailBlacklisted = (email: unknown): boolean => Boolean(findBlacklistEmailEntry(email));

  const isCustomerBlacklisted = (acct: any): boolean => {
    if (!acct) return false;
    return Boolean(acct.blacklisted) || isPhoneBlacklisted(acct.phone) || isEmailBlacklisted(acct.email);
  };

  const getBlacklistInfo = (opts: { acct?: any; phone?: unknown; email?: unknown }): { blocked: boolean; reason: string } => {
    const phoneEntry = findBlacklistPhoneEntry(opts.phone ?? opts.acct?.phone);
    const emailEntry = findBlacklistEmailEntry(opts.email ?? opts.acct?.email);
    const blocked = Boolean(opts.acct?.blacklisted) || Boolean(phoneEntry) || Boolean(emailEntry);
    const reason = String(opts.acct?.blacklistReason || phoneEntry?.reason || emailEntry?.reason || '').trim();
    return { blocked, reason };
  };

  return {
    normalizePhoneKey,
    normalizeEmailKey,
    findBlacklistPhoneEntry,
    findBlacklistEmailEntry,
    isPhoneBlacklisted,
    isEmailBlacklisted,
    isCustomerBlacklisted,
    getBlacklistInfo
  };
}
