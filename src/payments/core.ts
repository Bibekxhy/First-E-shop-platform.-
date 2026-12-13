// Online payments (eSewa / Khalti): pure logic, no Express and no network of its own.
// Everything here can be removed by deleting src/payments/ and the lines marked "[payments]" (see PAYMENTS.md).
import crypto from 'node:crypto';

export type PayMethod = 'esewa' | 'khalti';
export type PayStatus = 'pending' | 'paid' | 'failed';

/** Stored on the order (order.payment). Only the server ever writes it. */
export interface OrderPayment {
  method: PayMethod;
  status: PayStatus;
  amount: number;          // NPR the customer was asked to pay (= the locked order total)
  ref: string;             // our own reference for this attempt (eSewa transaction_uuid / Khalti purchase_order_id)
  pidx?: string;           // Khalti payment id
  providerRef?: string;    // the gateway's transaction id/code, shown to the owner
  mock?: boolean;          // true when it was paid on the built-in test page (never real money)
  startedAt: string;
  paidAt?: string;
  updatedAt: string;
  review?: string;         // set when something looks wrong and the owner should check by hand
}

export interface PaymentsConfig {
  mode: 'off' | 'mock' | 'live';
  esewa?: { productCode: string; secret: string; formUrl: string; statusUrl: string };
  khalti?: { secret: string; baseUrl: string };
}

/** Reads the settings from the environment (the real keys live ONLY in .env / AI Studio Secrets). */
export const readPaymentsConfig = (env: Record<string, string | undefined>): PaymentsConfig => {
  const m = String(env.PAYMENTS_MODE || 'off').toLowerCase();
  const mode: PaymentsConfig['mode'] = m === 'mock' || m === 'live' ? m : 'off';
  const cfg: PaymentsConfig = { mode };
  const test = String(env.PAYMENTS_SANDBOX || '').toLowerCase() === 'true';
  if (env.ESEWA_PRODUCT_CODE && env.ESEWA_SECRET_KEY) {
    cfg.esewa = {
      productCode: env.ESEWA_PRODUCT_CODE,
      secret: env.ESEWA_SECRET_KEY,
      // URLs can be overridden from .env. Defaults follow eSewa's published test (rc) and live hosts; confirm them in eSewa's developer docs before going live.
      formUrl: env.ESEWA_FORM_URL || (test ? 'https://rc-epay.esewa.com.np/api/epay/main/v2/form' : 'https://epay.esewa.com.np/api/epay/main/v2/form'),
      statusUrl: env.ESEWA_STATUS_URL || (test ? 'https://rc.esewa.com.np/api/epay/transaction/status/' : 'https://epay.esewa.com.np/api/epay/transaction/status/')
    };
  }
  if (env.KHALTI_SECRET_KEY) {
    cfg.khalti = { secret: env.KHALTI_SECRET_KEY, baseUrl: (env.KHALTI_BASE_URL || (test ? 'https://dev.khalti.com/api/v2' : 'https://khalti.com/api/v2')).replace(/\/$/, '') };
  }
  return cfg;
};

/** Which buttons the customer may see. In "mock" both show (and go to the built-in test page). */
export const enabledMethods = (cfg: PaymentsConfig): PayMethod[] => {
  if (cfg.mode === 'off') return [];
  if (cfg.mode === 'mock') return ['esewa', 'khalti'];
  const out: PayMethod[] = [];
  if (cfg.esewa) out.push('esewa');
  if (cfg.khalti) out.push('khalti');
  return out;
};

/**
 * Only an order the manager already ACCEPTED can be paid: the price is locked then, and an out-of-stock order
 * has been rejected already, so there is nothing to refund for those. Already-paid orders cannot be paid twice.
 */
export const canPay = (o: { status?: string; totalPrice?: number; payment?: OrderPayment } | null | undefined): { ok: boolean; reason?: string } => {
  if (!o) return { ok: false, reason: 'Order not found.' };
  if (o.payment?.status === 'paid') return { ok: false, reason: 'This order is already paid.' };
  if (o.status !== 'accepted' && o.status !== 'out_for_delivery') return { ok: false, reason: 'You can pay once the shop has accepted your order.' };
  if (!(Number(o.totalPrice) > 0)) return { ok: false, reason: 'This order has no amount to pay.' };
  return { ok: true };
};

export const newRef = (orderNumber: number | string): string => `NP${String(orderNumber).replace(/[^A-Za-z0-9]/g, '')}-${crypto.randomBytes(4).toString('hex')}`;

// ── eSewa ePay v2 ──────────────────────────────────────────────────────────────
const hmac = (secret: string, message: string) => crypto.createHmac('sha256', secret).update(message).digest('base64');
const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const signedMessage = (fields: Record<string, string>, names: string[]) => names.map((n) => `${n}=${fields[n]}`).join(',');

export const esewaForm = (cfg: NonNullable<PaymentsConfig['esewa']>, amount: number, ref: string, successUrl: string, failureUrl: string) => {
  const names = ['total_amount', 'transaction_uuid', 'product_code'];
  const fields: Record<string, string> = {
    amount: String(amount), tax_amount: '0', total_amount: String(amount),
    transaction_uuid: ref, product_code: cfg.productCode,
    product_service_charge: '0', product_delivery_charge: '0',
    success_url: successUrl, failure_url: failureUrl, signed_field_names: names.join(',')
  };
  fields.signature = hmac(cfg.secret, signedMessage(fields, names));
  return { action: cfg.formUrl, fields };
};

/** The browser comes back with ?data=<base64 json>. Check the signature before believing any of it. */
export const parseEsewaReturn = (secret: string, dataB64: string): { ok: boolean; reason?: string; payload?: Record<string, string> } => {
  let payload: Record<string, string>;
  try { payload = JSON.parse(Buffer.from(String(dataB64 || ''), 'base64').toString('utf8')); } catch { return { ok: false, reason: 'unreadable response' }; }
  if (!payload || typeof payload !== 'object') return { ok: false, reason: 'unreadable response' };
  const names = String(payload.signed_field_names || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!names.length || !payload.signature) return { ok: false, reason: 'not signed' };
  for (const required of ['total_amount', 'transaction_uuid', 'product_code']) if (!names.includes(required)) return { ok: false, reason: 'signature does not cover ' + required };
  if (names.some((n) => payload[n] === undefined)) return { ok: false, reason: 'missing signed field' };
  if (!safeEqual(hmac(secret, signedMessage(payload, names)), String(payload.signature))) return { ok: false, reason: 'bad signature' };
  return { ok: true, payload };
};

export type Outcome = { status: 'paid' | 'failed' | 'pending'; amount?: number; providerRef?: string; note?: string };
type FetchFn = (url: string, init?: any) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;

/** Ask eSewa directly (server to server) what happened to this payment. */
export const esewaStatus = async (cfg: NonNullable<PaymentsConfig['esewa']>, f: FetchFn, amount: number, ref: string): Promise<Outcome> => {
  const q = new URLSearchParams({ product_code: cfg.productCode, total_amount: String(amount), transaction_uuid: ref });
  try {
    const r = await f(`${cfg.statusUrl}?${q.toString()}`, { method: 'GET' });
    if (!r.ok) return { status: 'pending', note: `eSewa answered ${r.status}` };
    const j = await r.json();
    const st = String(j?.status || '').toUpperCase();
    if (st === 'COMPLETE') return { status: 'paid', amount: Number(j.total_amount ?? amount), providerRef: String(j.ref_id || '') || undefined };
    if (st === 'CANCELED' || st === 'CANCELLED' || st === 'NOT_FOUND') return { status: 'failed', note: st };
    return { status: 'pending', note: st || 'no status' }; // PENDING, AMBIGUOUS, refund states: never treated as paid
  } catch (e: any) { return { status: 'pending', note: 'could not reach eSewa' }; }
};

// ── Khalti ePayment ────────────────────────────────────────────────────────────
export const khaltiInitiate = async (cfg: NonNullable<PaymentsConfig['khalti']>, f: FetchFn, o: { amount: number; ref: string; name: string; returnUrl: string; websiteUrl: string }): Promise<{ ok: true; pidx: string; url: string } | { ok: false; error: string }> => {
  try {
    const r = await f(`${cfg.baseUrl}/epayment/initiate/`, {
      method: 'POST',
      headers: { Authorization: `Key ${cfg.secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ return_url: o.returnUrl, website_url: o.websiteUrl, amount: Math.round(o.amount * 100), purchase_order_id: o.ref, purchase_order_name: o.name })
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || !j?.pidx || !j?.payment_url) return { ok: false, error: 'Khalti could not start the payment.' };
    return { ok: true, pidx: String(j.pidx), url: String(j.payment_url) };
  } catch { return { ok: false, error: 'Could not reach Khalti.' }; }
};

/** Only "Completed" is paid. Pending, Initiated, Refunded, Expired, User canceled are never paid. */
export const khaltiLookup = async (cfg: NonNullable<PaymentsConfig['khalti']>, f: FetchFn, pidx: string): Promise<Outcome> => {
  try {
    const r = await f(`${cfg.baseUrl}/epayment/lookup/`, { method: 'POST', headers: { Authorization: `Key ${cfg.secret}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ pidx }) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) return { status: 'pending', note: `Khalti answered ${r.status}` };
    const st = String(j?.status || '');
    if (st === 'Completed') return { status: 'paid', amount: Number(j.total_amount) / 100, providerRef: String(j.transaction_id || '') || undefined };
    if (st === 'Expired' || st === 'User canceled' || st === 'Refunded') return { status: 'failed', note: st };
    return { status: 'pending', note: st || 'no status' };
  } catch { return { status: 'pending', note: 'could not reach Khalti' }; }
};

// ── Turning a gateway answer into the order's payment record ──────────────────
/** Pure: returns the new payment record. A paid order stays paid; a wrong amount is never accepted as paid. */
export const applyOutcome = (cur: OrderPayment, expectedAmount: number, out: Outcome, nowIso: string): OrderPayment => {
  if (cur.status === 'paid') return cur;
  if (out.status === 'paid') {
    if (out.amount !== undefined && Math.round(out.amount * 100) !== Math.round(expectedAmount * 100)) {
      return { ...cur, status: 'pending', updatedAt: nowIso, review: `Gateway says paid Rs. ${out.amount} but the order is Rs. ${expectedAmount}. Check by hand.` };
    }
    return { ...cur, status: 'paid', providerRef: out.providerRef || cur.providerRef, paidAt: nowIso, updatedAt: nowIso, review: undefined };
  }
  if (out.status === 'failed') return { ...cur, status: 'failed', updatedAt: nowIso, review: undefined };
  return { ...cur, updatedAt: nowIso };
};
