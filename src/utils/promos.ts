export type PromoDiscountType = 'percent' | 'fixed' | 'free_delivery';
export type PromoExpiryUnit = 'hours' | 'days' | 'months' | 'years';

export const PROMO_EXPIRY_UNIT_MS: Record<PromoExpiryUnit, number> = {
  hours: 3_600_000,
  days: 86_400_000,
  months: 30 * 86_400_000,
  years: 365 * 86_400_000
};

export const isPromoExpiryUnit = (raw: unknown): raw is PromoExpiryUnit =>
  raw === 'hours' || raw === 'days' || raw === 'months' || raw === 'years';

export const promoTimerMs = (value?: number, unit?: PromoExpiryUnit): number => {
  const v = Math.floor(Number(value) || 0);
  return v > 0 && unit && PROMO_EXPIRY_UNIT_MS[unit] ? v * PROMO_EXPIRY_UNIT_MS[unit] : 0;
};

export interface PromoRedemptionRecord {
  customerNumber: string;
  accountKeys: string[];
  orderId: string;
  orderNumber?: number;
  discountAmount: number;
  freeDelivery: boolean;
  redeemedAt: string;
}

export interface PromoCode {
  id: string;
  code: string;
  description?: string;
  type: PromoDiscountType;
  value: number; // % (1-90) for percent, Rs. for fixed, 0 for free_delivery
  minOrderAmount?: number;
  maxDiscountAmount?: number; // optional rupee cap for percent promos
  allowWithSale: boolean; // default false: protects margin during category/store sales
  onePerCustomer: boolean; // strictly true: 1 coupon code can only be used once per customer account
  maxUses?: number; // optional total redemption cap
  usedCount: number;
  usedByCustomers?: string[];
  usedByAccounts?: string[];
  redemptions?: PromoRedemptionRecord[];
  durationValue?: number;
  durationUnit?: PromoExpiryUnit;
  expiresAt?: string | null;
  active: boolean;
  showInAssistant?: boolean; // default true for public offers
  createdAt: string;
  updatedAt?: string;
}

export const PROMO_CODE_REGEX = /^[A-Z0-9][A-Z0-9_-]{1,22}[A-Z0-9]$/;

export const normalizePromoCode = (raw: unknown): string =>
  String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');

const digitsLast10 = (raw: unknown): string => {
  const d = String(raw ?? '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : d;
};

/** Canonical account identifiers for strict server-side once-per-customer enforcement. */
export const customerAccountKeysFor = (
  customerNumber?: string | null,
  account?: { phone?: string | null; email?: string | null; username?: string | null } | null
): string[] => {
  const keys = new Set<string>();
  const num = String(customerNumber || '').trim();
  if (num) keys.add(`cust:${num}`);
  const phone10 = digitsLast10(account?.phone);
  if (phone10.length >= 10) keys.add(`phone:${phone10}`);
  const email = String(account?.email || '').trim().toLowerCase();
  if (email && email.includes('@')) keys.add(`email:${email}`);
  const username = String(account?.username || '').trim().toLowerCase();
  if (username) keys.add(`user:${username}`);
  return [...keys];
};

export const hasCustomerUsedPromo = (
  promo: Pick<PromoCode, 'code' | 'createdAt' | 'usedByCustomers' | 'usedByAccounts' | 'redemptions'>,
  opts: {
    customerNumber?: string;
    customerAccountKeys?: string[];
    orders?: Array<{
      promoCode?: string;
      promoUsageReleased?: boolean;
      status?: string;
      customerNumber?: string;
      phone?: string;
      createdAt?: string;
    }>;
  }
): boolean => {
  const cleanCust = String(opts.customerNumber || '').trim();
  const keySet = new Set<string>(Array.isArray(opts.customerAccountKeys) ? opts.customerAccountKeys : []);
  if (cleanCust) keySet.add(`cust:${cleanCust}`);

  if (Array.isArray(promo.usedByCustomers) && promo.usedByCustomers.length > 0) {
    if (cleanCust && promo.usedByCustomers.includes(cleanCust)) return true;
    for (const k of keySet) {
      if (promo.usedByCustomers.includes(k)) return true;
    }
  }

  if (Array.isArray(promo.usedByAccounts) && promo.usedByAccounts.length > 0) {
    for (const k of keySet) {
      if (promo.usedByAccounts.includes(k)) return true;
    }
  }

  if (Array.isArray(promo.redemptions) && promo.redemptions.length > 0) {
    for (const rec of promo.redemptions) {
      if (!rec) continue;
      if (cleanCust && String(rec.customerNumber || '').trim() === cleanCust) return true;
      if (Array.isArray(rec.accountKeys) && rec.accountKeys.some((k) => keySet.has(k))) return true;
    }
  }

  if (Array.isArray(opts.orders) && opts.orders.length > 0) {
    const targetCode = normalizePromoCode(promo.code);
    const promoCreatedMs = promo.createdAt ? Date.parse(String(promo.createdAt)) : NaN;
    for (const o of opts.orders) {
      if (!o || o.promoUsageReleased) continue;
      const st = String(o.status || '');
      if (st === 'cancelled' || st === 'rejected') continue;
      if (normalizePromoCode(o.promoCode) !== targetCode) continue;
      if (Number.isFinite(promoCreatedMs) && o.createdAt) {
        const orderMs = Date.parse(String(o.createdAt));
        if (Number.isFinite(orderMs) && orderMs < promoCreatedMs - 5000) continue;
      }
      if (cleanCust && String(o.customerNumber || '').trim() === cleanCust) return true;
      const oPhone = digitsLast10(o.phone);
      if (oPhone.length >= 10 && keySet.has(`phone:${oPhone}`)) return true;
    }
  }

  return false;
};

export interface PromoUsageStatus {
  exists: boolean;
  code: string;
  active: boolean;
  expired: boolean;
  limitReached: boolean;
  used: boolean;
  canUse: boolean;
  usedAt?: string;
  reason?: string;
}

export const getPromoUsageStatus = (
  promo: PromoCode | null | undefined,
  opts: {
    code?: string;
    customerNumber?: string;
    customerAccountKeys?: string[];
    orders?: Array<{
      promoCode?: string;
      promoUsageReleased?: boolean;
      status?: string;
      customerNumber?: string;
      phone?: string;
      createdAt?: string;
    }>;
    nowMs?: number;
  }
): PromoUsageStatus => {
  const displayCode = normalizePromoCode(promo?.code || opts.code || '');
  const nowMs = opts.nowMs ?? Date.now();
  if (!promo) {
    return {
      exists: false,
      code: displayCode,
      active: false,
      expired: false,
      limitReached: false,
      used: false,
      canUse: false,
      reason: 'That promo code was not found.'
    };
  }
  const cleanCust = String(opts.customerNumber || '').trim();
  const keySet = new Set<string>(Array.isArray(opts.customerAccountKeys) ? opts.customerAccountKeys : []);
  if (cleanCust) keySet.add(`cust:${cleanCust}`);

  const matchedRedemption = Array.isArray(promo.redemptions)
    ? promo.redemptions.find(
        (rec) =>
          rec &&
          ((cleanCust && String(rec.customerNumber || '').trim() === cleanCust) ||
            (Array.isArray(rec.accountKeys) && rec.accountKeys.some((k) => keySet.has(k))))
      )
    : undefined;

  const used = hasCustomerUsedPromo(promo, opts);
  const active = Boolean(promo.active);
  const expired = isPromoExpired(promo, nowMs);
  const limitReached =
    typeof promo.maxUses === 'number' && promo.maxUses > 0 && (Number(promo.usedCount) || 0) >= promo.maxUses;

  let reason: string | undefined;
  if (!active) reason = `Promo code ${promo.code} is currently paused.`;
  else if (expired) reason = `Promo code ${promo.code} has expired.`;
  else if (used) reason = `You have already used promo code ${promo.code} on your account.`;
  else if (limitReached) reason = `Promo code ${promo.code} has reached its usage limit.`;

  return {
    exists: true,
    code: promo.code,
    active,
    expired,
    limitReached,
    used,
    canUse: active && !expired && !used && !limitReached,
    ...(matchedRedemption?.redeemedAt ? { usedAt: matchedRedemption.redeemedAt } : {}),
    ...(reason ? { reason } : {})
  };
};

export const isPromoExpired = (promo: Pick<PromoCode, 'expiresAt'>, nowMs = Date.now()): boolean => {
  if (!promo.expiresAt) return false;
  const ms = Date.parse(String(promo.expiresAt));
  return Number.isFinite(ms) && ms <= nowMs;
};

export const formatPromoLabel = (promo: Pick<PromoCode, 'type' | 'value' | 'maxDiscountAmount'>): string => {
  if (promo.type === 'free_delivery') return 'Free Delivery';
  if (promo.type === 'fixed') return `Rs. ${Math.round(Number(promo.value) || 0)} OFF`;
  const cap = Number(promo.maxDiscountAmount) > 0 ? ` (up to Rs. ${Math.round(Number(promo.maxDiscountAmount))})` : '';
  return `${Math.round(Number(promo.value) || 0)}% OFF${cap}`;
};

export interface PromoDraftValidation {
  ok: true;
  data: Omit<PromoCode, 'id' | 'usedCount' | 'usedByCustomers' | 'usedByAccounts' | 'redemptions' | 'createdAt' | 'updatedAt'>;
}

export const validatePromoDraft = (raw: any, nowMs = Date.now()): PromoDraftValidation | { ok: false; error: string } => {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'Promo data is required.' };
  const code = normalizePromoCode(raw.code);
  if (code.length < 3 || code.length > 24 || !PROMO_CODE_REGEX.test(code)) {
    return {
      ok: false,
      error: 'Promo code must be 3–24 characters using letters, numbers, hyphens, or underscores.'
    };
  }

  const typeRaw = String(raw.type || '').trim();
  if (typeRaw !== 'percent' && typeRaw !== 'fixed' && typeRaw !== 'free_delivery') {
    return { ok: false, error: 'Choose a valid discount type: Percentage, Fixed Rs., or Free Delivery.' };
  }
  const type = typeRaw as PromoDiscountType;

  let value = 0;
  if (type === 'percent') {
    const n = Math.round(Number(raw.value));
    if (!Number.isFinite(n) || n < 1 || n > 90) {
      return { ok: false, error: 'Percentage discount must be between 1% and 90%.' };
    }
    value = n;
  } else if (type === 'fixed') {
    const n = Math.round(Number(raw.value));
    if (!Number.isFinite(n) || n < 10 || n > 50000) {
      return { ok: false, error: 'Fixed discount must be between Rs. 10 and Rs. 50,000.' };
    }
    value = n;
  }

  let minOrderAmount: number | undefined;
  if (raw.minOrderAmount !== undefined && raw.minOrderAmount !== null && raw.minOrderAmount !== '') {
    const m = Math.round(Number(raw.minOrderAmount));
    if (!Number.isFinite(m) || m < 0 || m > 500000) {
      return { ok: false, error: 'Minimum order amount must be 0 or higher.' };
    }
    if (m > 0) minOrderAmount = m;
  }

  let maxDiscountAmount: number | undefined;
  if (
    type === 'percent' &&
    raw.maxDiscountAmount !== undefined &&
    raw.maxDiscountAmount !== null &&
    raw.maxDiscountAmount !== ''
  ) {
    const cap = Math.round(Number(raw.maxDiscountAmount));
    if (!Number.isFinite(cap) || cap < 10 || cap > 100000) {
      return { ok: false, error: 'Maximum rupee cap must be at least Rs. 10.' };
    }
    maxDiscountAmount = cap;
  }

  let maxUses: number | undefined;
  if (raw.maxUses !== undefined && raw.maxUses !== null && raw.maxUses !== '') {
    const mu = Math.round(Number(raw.maxUses));
    if (!Number.isFinite(mu) || mu < 1 || mu > 1000000) {
      return { ok: false, error: 'Max total uses must be at least 1.' };
    }
    maxUses = mu;
  }

  let expiresAt: string | null = null;
  let durationValue: number | undefined;
  let durationUnit: PromoExpiryUnit | undefined;

  const hasDurationField = raw.durationValue !== undefined && raw.durationValue !== null && String(raw.durationValue).trim() !== '';
  if (hasDurationField) {
    const rawStr = String(raw.durationValue).trim();
    if (!/^\d+$/.test(rawStr)) {
      return { ok: false, error: 'Expiry duration must be numbers only.' };
    }
    const dv = Math.floor(Number(rawStr));
    if (!Number.isFinite(dv) || dv < 0 || dv > 9999) {
      return { ok: false, error: 'Expiry duration must be between 0 and 9999.' };
    }
    const unitRaw = raw.durationUnit === undefined || raw.durationUnit === '' ? 'days' : raw.durationUnit;
    if (!isPromoExpiryUnit(unitRaw)) {
      return { ok: false, error: 'Expiry unit must be Hours, Day, Month, or Year.' };
    }
    durationUnit = unitRaw;
    if (dv > 0) {
      durationValue = dv;
      if (raw.preserveExpiresAt && raw.expiresAt !== undefined && raw.expiresAt !== null && String(raw.expiresAt).trim() !== '') {
        const ms = Date.parse(String(raw.expiresAt).trim());
        expiresAt = Number.isFinite(ms) ? new Date(ms).toISOString() : new Date(nowMs + promoTimerMs(dv, unitRaw)).toISOString();
      } else {
        expiresAt = new Date(nowMs + promoTimerMs(dv, unitRaw)).toISOString();
      }
    } else {
      durationValue = 0;
      expiresAt = null;
    }
  } else if (raw.expiresAt !== undefined && raw.expiresAt !== null && String(raw.expiresAt).trim() !== '') {
    const ms = Date.parse(String(raw.expiresAt).trim());
    if (!Number.isFinite(ms)) {
      return { ok: false, error: 'Expiry date is invalid.' };
    }
    expiresAt = new Date(ms).toISOString();
    if (isPromoExpiryUnit(raw.durationUnit)) durationUnit = raw.durationUnit;
  }

  const description = typeof raw.description === 'string' ? raw.description.trim().slice(0, 120) : '';

  return {
    ok: true,
    data: {
      code,
      ...(description ? { description } : {}),
      type,
      value,
      ...(minOrderAmount ? { minOrderAmount } : {}),
      ...(maxDiscountAmount ? { maxDiscountAmount } : {}),
      allowWithSale: Boolean(raw.allowWithSale),
      // Strictly enforced: one coupon code can only be used once per customer account
      onePerCustomer: true,
      ...(maxUses ? { maxUses } : {}),
      ...(durationValue !== undefined ? { durationValue } : {}),
      ...(durationUnit ? { durationUnit } : {}),
      expiresAt,
      active: raw.active === undefined ? true : Boolean(raw.active),
      showInAssistant: raw.showInAssistant === undefined ? true : Boolean(raw.showInAssistant)
    }
  };
};

export interface PromoEvaluationInput {
  promo: PromoCode | null | undefined;
  subtotal: number;
  hasSaleItem?: boolean;
  deliveryFee: number;
  customerNumber?: string;
  customerAccountKeys?: string[];
  orders?: Array<{
    promoCode?: string;
    promoUsageReleased?: boolean;
    status?: string;
    customerNumber?: string;
    phone?: string;
    createdAt?: string;
  }>;
  nowMs?: number;
}

export type PromoEvaluationResult =
  | {
      ok: true;
      code: string;
      type: PromoDiscountType;
      promoDiscount: number;
      freeDelivery: boolean;
      finalSubtotal: number;
      finalDeliveryFee: number;
      totalPayable: number;
      label: string;
    }
  | {
      ok: false;
      reason: string;
      alreadyUsed?: boolean;
    };

export const evaluatePromo = ({
  promo,
  subtotal,
  hasSaleItem = false,
  deliveryFee,
  customerNumber,
  customerAccountKeys,
  orders,
  nowMs = Date.now()
}: PromoEvaluationInput): PromoEvaluationResult => {
  if (!promo) {
    return { ok: false, reason: 'That promo code was not found.' };
  }
  if (!promo.active) {
    return { ok: false, reason: `Promo code ${promo.code} is currently paused.` };
  }
  if (isPromoExpired(promo, nowMs)) {
    return { ok: false, reason: `Promo code ${promo.code} has expired.` };
  }
  if (hasCustomerUsedPromo(promo, { customerNumber, customerAccountKeys, orders })) {
    return {
      ok: false,
      alreadyUsed: true,
      reason: `You have already used promo code ${promo.code} on your account.`
    };
  }
  if (typeof promo.maxUses === 'number' && promo.maxUses > 0 && (Number(promo.usedCount) || 0) >= promo.maxUses) {
    return { ok: false, reason: `Promo code ${promo.code} has reached its usage limit.` };
  }
  const safeSubtotal = Math.max(0, Math.round(Number(subtotal) || 0));
  const minAmt = Math.max(0, Math.round(Number(promo.minOrderAmount) || 0));
  if (minAmt > 0 && safeSubtotal < minAmt) {
    return {
      ok: false,
      reason: `Code ${promo.code} requires a minimum item total of Rs. ${minAmt.toLocaleString()}.`
    };
  }
  if (hasSaleItem && !promo.allowWithSale) {
    return {
      ok: false,
      reason: `Code ${promo.code} cannot be combined with items already on sale.`
    };
  }

  let promoDiscount = 0;
  let freeDelivery = false;
  const safeDelivery = Math.max(0, Math.round(Number(deliveryFee) || 0));

  if (promo.type === 'free_delivery') {
    if (safeDelivery <= 0) {
      return { ok: false, reason: 'Delivery is already free for this shop.' };
    }
    freeDelivery = true;
  } else if (promo.type === 'fixed') {
    promoDiscount = Math.min(safeSubtotal, Math.max(0, Math.round(Number(promo.value) || 0)));
  } else if (promo.type === 'percent') {
    const pct = Math.min(90, Math.max(0, Number(promo.value) || 0));
    let rawOff = Math.round((safeSubtotal * pct) / 100);
    if (typeof promo.maxDiscountAmount === 'number' && promo.maxDiscountAmount > 0) {
      rawOff = Math.min(rawOff, Math.round(promo.maxDiscountAmount));
    }
    promoDiscount = Math.min(safeSubtotal, Math.max(0, rawOff));
  }

  const finalSubtotal = Math.max(0, safeSubtotal - promoDiscount);
  const finalDeliveryFee = freeDelivery ? 0 : safeDelivery;
  return {
    ok: true,
    code: promo.code,
    type: promo.type,
    promoDiscount,
    freeDelivery,
    finalSubtotal,
    finalDeliveryFee,
    totalPayable: finalSubtotal + finalDeliveryFee,
    label: formatPromoLabel(promo)
  };
};

export const listPublicAssistantPromos = (promos: PromoCode[] | null | undefined, nowMs = Date.now()): PromoCode[] => {
  if (!Array.isArray(promos)) return [];
  return promos.filter((p) => {
    if (!p || !p.active || p.showInAssistant === false) return false;
    if (isPromoExpired(p, nowMs)) return false;
    if (typeof p.maxUses === 'number' && p.maxUses > 0 && (Number(p.usedCount) || 0) >= p.maxUses) return false;
    return true;
  });
};
