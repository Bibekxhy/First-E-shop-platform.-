// Online payments: the HTTP side. One call from server.ts wires everything in: registerPayments(app, deps).
// Removable: see PAYMENTS.md.
import type { Express, Request, Response } from 'express';
import { resolvePublicOrigin } from '../server/productMeta.ts';
import { orderDeliveryCharge } from '../utils/delivery';
import { computeBatchDeliveryCharge, orderActiveProductsTotal, orderStageKey } from '../utils/orderBatch';
import { applyOutcome, canPay, enabledMethods, esewaForm, esewaStatus, khaltiInitiate, khaltiLookup, newRef, parseEsewaReturn, readPaymentsConfig, type Outcome, type OrderPayment, type PayMethod, type PaymentsConfig } from './core.ts';

export interface PaymentsDeps {
  getSession: (req: Request) => { role: string; customerNumber?: string } | null;
  /** Optional server-side guard enforcing blacklist & PIN-ready checks on customer sessions (returns true if response was already sent). */
  guardCustomerSession?: (req: Request, res: Response) => boolean;
  orders: () => any[];
  /** Optional live store settings reader so payment return URLs honor Owner Hub custom domains. */
  getSettings?: () => any;
  /** bump the orders version, save to database/disk, tell open screens. Returns false if saving failed. */
  commit: (changedOrders?: any[], isSettledPaid?: boolean) => boolean | Promise<boolean>;
  env?: Record<string, string | undefined>;
  fetchFn?: any;
  /** background re-check of unfinished payments (default on; only does anything in live mode) */
  autoRecheck?: boolean;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

export const registerPayments = (app: Express, deps: PaymentsDeps) => {
  const cfg: PaymentsConfig = readPaymentsConfig(deps.env || process.env);
  const f = deps.fetchFn || ((url: string, init?: any) => fetch(url, init));
  const baseUrl = (req: Request) => resolvePublicOrigin(req, (deps.env || process.env).APP_URL, deps.getSettings?.(), deps.env || process.env);
  const findByRef = (ref: string) => deps.orders().find((o) => o?.payment?.ref === ref);
  const findAllByRef = (ref: string) => deps.orders().filter((o) => o?.payment?.ref === ref);
  const back = (res: Response, state: 'ok' | 'failed' | 'pending', orderId?: string) =>
    res.redirect(303, `/?pay=${state}${orderId ? `&order=${encodeURIComponent(orderId)}` : ''}`);

  const expectedBatchAmount = (targetOrders: any[]): number => {
    if (!targetOrders.length) return 0;
    const lead = targetOrders[0];
    const targetIds = new Set(targetOrders.map((o) => o.id));
    const leadStage = orderStageKey(lead);
    const siblingPaidDelivery = deps.orders().some(
      (o) =>
        o &&
        !targetIds.has(o.id) &&
        lead.customerNumber &&
        o.customerNumber === lead.customerNumber &&
        orderStageKey(o) === leadStage &&
        o.payment?.status === 'paid' &&
        orderDeliveryCharge(o) > 0
    );
    const products = targetOrders.reduce((sum, o) => sum + orderActiveProductsTotal(o), 0);
    const delivery = siblingPaidDelivery
      ? 0
      : targetOrders.length === 1
      ? orderDeliveryCharge(lead)
      : computeBatchDeliveryCharge(targetOrders);
    return products + delivery;
  };

  /** Applies a gateway answer to all matching orders and saves. Never marks paid unless the answer says Completed with the right amount. */
  const settle = async (orderOrList: any | any[], out: Outcome): Promise<OrderPayment> => {
    const list = Array.isArray(orderOrList) ? orderOrList : [orderOrList];
    const lead = list[0];
    const before = lead.payment as OrderPayment;
    const expected = expectedBatchAmount(list);
    const next = applyOutcome(before, expected, out, new Date().toISOString());
    if (list.some((o) => JSON.stringify(o.payment) !== JSON.stringify(next))) {
      const prevs = list.map((o) => ({ o, payment: o.payment, updatedAt: o.updatedAt }));
      for (const o of list) {
        o.payment = next;
        o.updatedAt = next.updatedAt;
      }
      if (!(await deps.commit(list, next.status === 'paid'))) {
        for (const prev of prevs) {
          prev.o.payment = prev.payment;
          prev.o.updatedAt = prev.updatedAt;
        }
      }
    }
    return lead.payment;
  };

  const inFlightRechecks = new Map<string, Promise<OrderPayment | null>>();

  /** Ask the gateway again about one order (or its batch) payment (used on return, by the Check button and by the background re-check). */
  const recheck = async (order: any): Promise<OrderPayment | null> => {
    const p: OrderPayment | undefined = order?.payment;
    if (!p || p.status === 'paid') return p || null;
    if (p.mock) return p; // the test page decides by itself
    const inflightKey = String(p.ref || order.id || '');
    if (inflightKey) {
      const existing = inFlightRechecks.get(inflightKey);
      if (existing) return existing;
    }
    const run = (async (): Promise<OrderPayment | null> => {
      const matching = p.ref ? findAllByRef(p.ref) : [order];
      const target = matching.length > 0 ? matching : [order];
      if (p.method === 'khalti' && cfg.khalti && p.pidx) return settle(target, await khaltiLookup(cfg.khalti, f, p.pidx));
      if (p.method === 'esewa' && cfg.esewa) return settle(target, await esewaStatus(cfg.esewa, f, p.amount, p.ref));
      return p;
    })();
    if (inflightKey) {
      inFlightRechecks.set(inflightKey, run);
      void run.finally(() => {
        if (inFlightRechecks.get(inflightKey) === run) inFlightRechecks.delete(inflightKey);
      }).catch(() => {});
    }
    return run;
  };

  /** Re-ask the gateway about payments the customer started but we never heard the end of (tab closed, phone died). */
  const recheckPending = async (): Promise<number> => {
    if (cfg.mode !== 'live') return 0;
    const now = Date.now();
    const list = deps.orders().filter((o) => o?.payment?.status === 'pending' && !o.payment.mock && now - Date.parse(o.payment.startedAt) > 60_000 && now - Date.parse(o.payment.startedAt) < 24 * 3600_000);
    const seenRefs = new Set<string>();
    const unique: any[] = [];
    for (const o of list) {
      const ref = o.payment?.ref || o.id;
      if (seenRefs.has(ref)) continue;
      seenRefs.add(ref);
      unique.push(o);
    }
    if (unique.length === 0) return 0;
    let idx = 0;
    let checked = 0;
    const concurrency = Math.min(5, unique.length);
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (idx < unique.length) {
          const item = unique[idx++];
          checked++;
          try { await recheck(item); } catch { /* next round */ }
        }
      })
    );
    return checked;
  };
  if (deps.autoRecheck !== false) setInterval(() => { void recheckPending(); }, 120_000).unref?.();

  /** Owner-only: is the setup safe to go live? Never returns a key. */
  app.get('/api/pay/status', (req, res) => {
    const s = deps.getSession(req);
    if (!s || s.role !== 'owner') return res.status(401).json({ ok: false, error: 'Owner sign-in required.' });
    const env = deps.env || process.env;
    const host = (u?: string) => { try { return new URL(String(u)).host; } catch { return ''; } };
    const appUrl = String(env.APP_URL || '');
    const sandbox = String(env.PAYMENTS_SANDBOX || '').toLowerCase() === 'true';
    const warnings: string[] = [];
    if (cfg.mode === 'live' && !cfg.esewa && !cfg.khalti) warnings.push('Live mode is on but no eSewa or Khalti key is set, so no payment button shows.');
    if (cfg.mode === 'live' && sandbox) warnings.push('Sandbox is ON: payments go to the TEST servers of eSewa/Khalti. Turn PAYMENTS_SANDBOX off for real money.');
    if (cfg.mode === 'live' && !sandbox && cfg.esewa?.productCode === 'EPAYTEST') warnings.push('The eSewa product code is the test code (EPAYTEST). Use your real one.');
    if (cfg.mode === 'live' && !/^https:\/\//.test(appUrl)) warnings.push('APP_URL is not set to your https address. eSewa and Khalti must be able to send customers back to it.');
    if (cfg.mode === 'mock' && env.NODE_ENV === 'production') warnings.push('Test mode is ON on a production server. Customers can mark orders paid on the test page. Turn it off before real customers use the shop.');
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true, mode: cfg.mode, sandbox, appUrl: appUrl || null,
      esewa: { configured: !!cfg.esewa, formHost: host(cfg.esewa?.formUrl), statusHost: host(cfg.esewa?.statusUrl) },
      khalti: { configured: !!cfg.khalti, host: host(cfg.khalti?.baseUrl) },
      methods: enabledMethods(cfg), warnings,
      pending: deps.orders().filter((o) => o?.payment?.status === 'pending' && !o.payment.mock).length,
      needsCheck: deps.orders().filter((o) => o?.payment?.review).length
    });
  });

  app.get('/api/pay/config', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, mode: cfg.mode, methods: enabledMethods(cfg) });
  });

  // Customer taps "Pay with eSewa / Khalti" on an ACCEPTED order or batch.
  app.post('/api/pay/start', async (req, res) => {
    if (deps.guardCustomerSession?.(req, res)) return;
    const s = deps.getSession(req);
    if (!s || s.role !== 'customer' || !s.customerNumber) return res.status(401).json({ ok: false, error: 'Please sign in to pay.' });
    const method = String(req.body?.method || '') as PayMethod;
    if (!enabledMethods(cfg).includes(method)) return res.status(400).json({ ok: false, error: 'This payment method is not available.' });

    const rawIds: string[] = Array.isArray(req.body?.orderIds) && req.body.orderIds.length > 0
      ? Array.from(new Set(req.body.orderIds.map((x: unknown) => String(x || '')).filter(Boolean)))
      : [String(req.body?.orderId || '')].filter(Boolean);

    const targetOrders = rawIds.map((id) => deps.orders().find((o) => o.id === id)).filter(Boolean);
    if (targetOrders.length === 0 || targetOrders.length !== rawIds.length || targetOrders.some((o) => o.customerNumber !== s.customerNumber)) {
      return res.status(404).json({ ok: false, error: 'Order not found.' });
    }
    for (const o of targetOrders) {
      const can = canPay(o);
      if (!can.ok) return res.status(409).json({ ok: false, error: can.reason });
    }

    const order = targetOrders[0];
    const amount = expectedBatchAmount(targetOrders); // products + single batch delivery, always the server's own number
    if (method === 'khalti' && amount < 10) return res.status(400).json({ ok: false, error: 'Khalti needs an amount above Rs. 10. Please choose another way to pay.' }); // Khalti's documented minimum
    const ref = newRef(order.orderNumber);
    const now = new Date().toISOString();
    const rec: OrderPayment = { method, status: 'pending', amount, ref, startedAt: now, updatedAt: now };
    const base = baseUrl(req);
    let answer: any;
    const orderLabel = targetOrders.length > 1
      ? `Orders #${targetOrders.map((o) => o.orderNumber).join(', #')}`
      : `Order #${order.orderNumber}`;

    if (cfg.mode === 'mock') {
      rec.mock = true;
      answer = { method, mode: 'mock', url: `${base}/api/pay/mock/${encodeURIComponent(ref)}` };
    } else if (method === 'khalti' && cfg.khalti) {
      const r = await khaltiInitiate(cfg.khalti, f, { amount, ref, name: orderLabel, returnUrl: `${base}/api/pay/return/khalti`, websiteUrl: base });
      if (!r.ok) return res.status(502).json({ ok: false, error: r.error });
      rec.pidx = r.pidx;
      answer = { method, mode: 'live', url: r.url };
    } else if (method === 'esewa' && cfg.esewa) {
      answer = { method, mode: 'live', form: esewaForm(cfg.esewa, amount, ref, `${base}/api/pay/return/esewa`, `${base}/api/pay/return/esewa-failed`) };
    } else return res.status(400).json({ ok: false, error: 'This payment method is not set up.' });

    const prevs = targetOrders.map((o) => ({ o, payment: o.payment, updatedAt: o.updatedAt }));
    for (const o of targetOrders) {
      o.payment = rec;
      o.updatedAt = now;
    }
    if (!(await deps.commit(targetOrders, false))) {
      for (const prev of prevs) {
        prev.o.payment = prev.payment;
        prev.o.updatedAt = prev.updatedAt;
      }
      return res.status(500).json({ ok: false, error: 'Could not start the payment. Please try again.' });
    }
    res.json({ ok: true, ...answer });
  });

  // Khalti sends the customer back here. The URL alone proves nothing: we ask Khalti.
  app.get('/api/pay/return/khalti', async (req, res) => {
    const order = findByRef(String(req.query.purchase_order_id || ''));
    if (!order || order.payment?.method !== 'khalti') return back(res, 'failed');
    if (String(req.query.pidx || '') !== order.payment.pidx) return back(res, 'failed', order.id);
    const p = await recheck(order);
    back(res, p?.status === 'paid' ? 'ok' : p?.status === 'failed' ? 'failed' : 'pending', order.id);
  });

  // eSewa sends the customer back with ?data=<signed base64>. We check the signature, then also ask eSewa.
  app.get('/api/pay/return/esewa', async (req, res) => {
    if (!cfg.esewa) return back(res, 'failed');
    const parsed = parseEsewaReturn(cfg.esewa.secret, String(req.query.data || ''));
    if (!parsed.ok || !parsed.payload) return back(res, 'failed');
    const ref = String(parsed.payload.transaction_uuid);
    const matching = findAllByRef(ref);
    const order = matching[0];
    if (!order || order.payment?.method !== 'esewa' || parsed.payload.product_code !== cfg.esewa.productCode) return back(res, 'failed');
    if (Math.round(Number(parsed.payload.total_amount) * 100) !== Math.round(order.payment.amount * 100)) {
      await settle(matching, { status: 'paid', amount: Number(parsed.payload.total_amount) }); // recorded as "check by hand", not as paid
      return back(res, 'pending', order.id);
    }
    const p = await recheck(order);
    back(res, p?.status === 'paid' ? 'ok' : p?.status === 'failed' ? 'failed' : 'pending', order.id);
  });
  app.get('/api/pay/return/esewa-failed', (_req, res) => back(res, 'failed'));

  // "Check payment": the customer (their own order) or staff can ask the gateway again.
  app.post('/api/pay/verify', async (req, res) => {
    if (deps.guardCustomerSession?.(req, res)) return;
    const s = deps.getSession(req);
    if (!s) return res.status(401).json({ ok: false, error: 'Please sign in.' });
    const isStaff = s.role === 'owner' || s.role === 'service';
    const isCustomer = s.role === 'customer' && Boolean(s.customerNumber);
    if (!isStaff && !isCustomer) return res.status(403).json({ ok: false, error: 'Access denied.' });
    const order = deps.orders().find((o) => o.id === String(req.body?.orderId || ''));
    if (!order || (isCustomer && order.customerNumber !== s.customerNumber)) return res.status(404).json({ ok: false, error: 'Order not found.' });
    const p = await recheck(order);
    res.json({ ok: true, payment: p });
  });

  // Built-in TEST page. Exists only when PAYMENTS_MODE=mock, never in live mode, and never moves real money.
  const isProdMockBlocked = () => {
    const env = deps.env || process.env;
    return env.NODE_ENV === 'production' && String(env.PAYMENTS_ALLOW_PRODUCTION_MOCK || '').toLowerCase() !== 'true';
  };
  const checkMockSessionOwnership = (req: Request, res: Response, order: any): boolean => {
    if (!deps.guardCustomerSession) return true;
    if (deps.guardCustomerSession(req, res)) return false;
    const s = deps.getSession(req);
    if (!s) {
      res.status(401).json({ ok: false, error: 'Sign in required.' });
      return false;
    }
    const allowed = s.role === 'owner' || (s.role === 'customer' && Boolean(s.customerNumber) && order.customerNumber === s.customerNumber);
    if (!allowed) {
      res.status(403).json({ ok: false, error: 'You can only complete payment for your own order.' });
      return false;
    }
    return true;
  };
  app.get('/api/pay/mock/:ref', (req, res) => {
    if (cfg.mode !== 'mock' || isProdMockBlocked()) return res.status(404).end();
    const matching = findAllByRef(String(req.params.ref));
    const order = matching[0];
    if (!order?.payment?.mock) return res.status(404).send('Unknown test payment.');
    if (!checkMockSessionOwnership(req, res, order)) return;
    const ref = encodeURIComponent(order.payment.ref);
    const label = matching.length > 1
      ? `Orders #${matching.map((o) => o.orderNumber).join(', #')}`
      : `Order #${order.orderNumber}`;
    res.type('html').send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:system-ui;max-width:380px;margin:40px auto;padding:0 16px">
<h2>Test payment page</h2><p><b>No real money moves here.</b> This stands in for ${esc(order.payment.method)}.</p>
<p>${esc(label)} · <b>Rs. ${esc(String(order.payment.amount))}</b></p>
<form method="post" action="/api/pay/mock/${ref}/pay"><button style="width:100%;padding:12px;background:#16a34a;color:#fff;border:0;border-radius:10px;font-weight:700">Pay (test)</button></form>
<form method="post" action="/api/pay/mock/${ref}/fail" style="margin-top:10px"><button style="width:100%;padding:12px;background:#dc2626;color:#fff;border:0;border-radius:10px;font-weight:700">Fail (test)</button></form></body>`);
  });
  app.post('/api/pay/mock/:ref/:action', async (req, res) => {
    if (cfg.mode !== 'mock' || isProdMockBlocked()) return res.status(404).end();
    const matching = findAllByRef(String(req.params.ref));
    const order = matching[0];
    if (!order?.payment?.mock) return res.status(404).end();
    if (!checkMockSessionOwnership(req, res, order)) return;
    const ok = req.params.action === 'pay';
    const p = await settle(matching, ok ? { status: 'paid', amount: order.payment.amount, providerRef: 'MOCK-' + order.payment.ref } : { status: 'failed' });
    back(res, p.status === 'paid' ? 'ok' : 'failed', order.id);
  });

  return { cfg, recheck, recheckPending, enabled: () => enabledMethods(cfg) };
};
