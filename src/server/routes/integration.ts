// Routes moved out of server.ts, unchanged (same paths, same order, same checks). See scripts/test_route_table.mjs.
import { resolveCategories } from '../../data/categories.ts';
import { isSupabaseConfigured, sanitizeErr } from '../../db/supabaseAdmin.ts';
import { saveOrderProofToSupabase, saveVolatileNamespaceInSupabase, syncCatalogToSupabase } from '../../db/supabaseRepo.ts';
import { enqueueSupabaseWrite } from '../../db/supabaseWriteQueue.ts';
import { uploadProductImageNow } from '../../db/supabaseStorage.ts';
import { diffDeleted } from '../../ops/trash.ts';
import { sendCustomerDirectPush } from '../../push/serverPush.ts';
import { createDriverStore, DRIVER_KEY_DIGITS } from '../driverKeys.ts';
import { isHiddenFromStaff } from '../orderExpiry.ts';
import { waitingFor } from '../stockHold.ts';
import { RouteBook, buildTracking, pickCustomer, providerFromEnv, type Audience, type TrackInput } from '../tracking.ts';
import { orderDeliveryCharge, orderToPay } from '../../utils/delivery.ts';
import { cleanPin } from '../../utils/deliveryPin.ts';
import { assignProductCodes } from '../../utils/productCode.ts';
import { assignProductSlugs } from '../../utils/productSlug.ts';
import { totalSales, orderValue, netOrderItems, isAfterSalesReset, shopDay, shopDayFromMs } from '../../utils/sales.ts';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';

/** Everything the routes need from server.ts (loosely typed on purpose in this first pass). */
export type IntegrationRoutesDeps = Record<string, any>;

export function registerIntegrationRoutes(app: any, deps: IntegrationRoutesDeps): void {
  const { getSessionFromRequest, rejectIfBlacklistedSession, findCustomerByNumber, shared, requireRole, DATA_DIR, flushShared, broadcastRealtimeSync, DATA_IMG, IMG_EXT, IMG_DIR, storeCustomerMessage } = deps;
  const lookupCustomerByNumber = (num: string): any | null =>
    typeof findCustomerByNumber === 'function'
      ? findCustomerByNumber(num)
      : (shared.customers || []).find((c: any) => String(c?.customerNumber) === String(num)) || null;
  const requireCustomerAccountSession = (req: any, res: any, errorMsg?: string): any | null => {
    if (rejectIfBlacklistedSession?.(req, res)) return null;
    const session = getSessionFromRequest(req);
    if (!session || session.role !== 'customer' || !session.customerNumber) {
      res.status(401).json(errorMsg ? { ok: false, error: errorMsg } : { ok: false });
      return null;
    }
    const acct = lookupCustomerByNumber(String(session.customerNumber));
    if (acct && !acct.loginPinHash) {
      res.status(403).json({ ok: false, code: 'pin_setup_required', error: 'Please set your 6-digit login PIN first.' });
      return null;
    }
    return session;
  };
  // Names that are created further down in server.ts (after this registration): looked up only when a request arrives.
  const lateRef = (get: () => any): any => new Proxy(function () {}, { get: (_t, k) => { const o = get(); const v = o?.[k]; return typeof v === 'function' ? v.bind(o) : v; }, apply: (_t, _this, args) => get()(...args) });
  const purgeExpiredOrders = lateRef(() => deps.late().purgeExpiredOrders);
  const prunePresence = lateRef(() => deps.late().prunePresence);
  const presence = lateRef(() => deps.late().presence);
  const registeredCustomerCount = lateRef(() => deps.late().registeredCustomerCount);
  const integrationRouter = lateRef(() => deps.late().integrationRouter);
  const setProductStock = lateRef(() => deps.late().setProductStock);
  const findProduct = lateRef(() => deps.late().findProduct);
  const productExists = lateRef(() => deps.late().productExists);
  const repriceOpenOrders = lateRef(() => deps.late().repriceOpenOrders);
  const postOrdersHandler = lateRef(() => deps.late().postOrdersHandler);
  const putSettingsHandler = lateRef(() => deps.late().putSettingsHandler);
  const trash = lateRef(() => deps.late().trash);
  // "Who is this key?" Small check an app makes before opening a hub (instead of downloading the whole shop).
  // Only a key that can run the shop (or a real sign-in) answers ok; everything else is 401.
  app.get('/api/v1/integration/whoami', (req: any, res: any) => {
    const session = getSessionFromRequest(req);
    res.setHeader('Cache-Control', 'no-store');
    if (!session || (session.role !== 'owner' && session.role !== 'service')) return res.status(401).json({ ok: false, authenticated: false });
    const isKey = session.token.startsWith('api:');
    return res.json({
      ok: true,
      authenticated: true,
      role: session.role,
      via: isKey ? 'key' : 'sign-in',
      keyName: isKey ? session.userId.slice(4) : undefined,
      expiresAt: new Date(session.expiresAt).toISOString(),
      siteName: String(shared.settings?.shopName || ''),
      hubs: session.role === 'owner' ? ['owner_hub', 'manager_hub'] : ['manager_hub']
    });
  });

  // Owner Hub numbers for an app: computed here with the SAME rules as the website, so the app never has its own maths.
  app.get('/api/v1/integration/overview', requireRole('owner'), (_req: any, res: any) => {
    purgeExpiredOrders();
    const orders = shared.orders || [], ledger = shared.salesLedger || [], now = new Date();
    const resetAt = shared.settings?.salesResetAt;
    const sales = (range: 'today' | 'month' | 'all') => totalSales(orders as any, range, now, ledger as any, resetAt);
    const count = (f: (o: any) => boolean) => orders.filter(f).length;
    const waiting = (o: any) => o.status === 'rejected' && o.rejectReason === 'out_of_stock' && o.stockHold && !o.stockHold.restockedAt;
    const products = (shared.groups || []).flatMap((g: any) => g.items || []);
    prunePresence();
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true,
      generatedAt: now.toISOString(),
      shopName: String(shared.settings?.shopName || ''),
      sales: { today: sales('today'), month: sales('month'), all: sales('all') },
      products: { total: products.length, outOfStock: products.filter((p: any) => p?.isOutOfStock).length },
      categories: resolveCategories(shared.settings as any).filter((c: any) => !c.deleted).length,
      orders: {
        total: orders.length,
        new: count((o) => o.status === 'pending'),
        accepted: count((o) => o.status === 'accepted' || o.status === 'out_for_delivery'),
        completed: count((o) => o.status === 'completed'),
        cancelled: count((o) => o.status === 'cancelled' || (o.status === 'rejected' && !waiting(o))),
        stockPending: count(waiting)
      },
      customers: { online: presence.size, registered: registeredCustomerCount() }
    });
  });

  // Owner Hub sales trend for an app: money per day (Nepal time), best sellers and best districts over the last 7, 14 or 30 days.
  const nepalDay = (d: Date) => shopDay(d);
  const salesTrendData = (days: number) => {
    purgeExpiredOrders();
    const orders = (shared.orders || []) as any[], ledger = (shared.salesLedger || []) as any[];
    const resetAt = shared.settings?.salesResetAt;
    const now = new Date();
    const keys: string[] = [];
    for (let i = days - 1; i >= 0; i--) keys.push(shopDayFromMs(now.getTime() - i * 86400000));
    const perDay = new Map(keys.map((k) => [k, { date: k, amount: 0, count: 0 }]));
    const prod = new Map<string, { name: string; qty: number; amount: number }>();
    const dist = new Map<string, { name: string; amount: number; count: number }>();
    const live = new Set<string>();
    const seenLiveCompleted = new Set<string>();
    const addProduct = (name: string, qty: number, amount: number) => {
      const n = String(name || '').trim().slice(0, 80); if (!n) return;
      const safeQ = Number.isFinite(qty) && qty > 0 ? qty : 0;
      const safeA = Number.isFinite(amount) && amount > 0 ? amount : 0;
      const k = n.toLowerCase(); const e = prod.get(k) || { name: n, qty: 0, amount: 0 };
      e.qty += safeQ; e.amount += safeA; prod.set(k, e);
    };
    for (const o of orders) {
      if (!o || o.id === undefined || o.id === null || o.id === '') continue;
      const oid = String(o.id);
      live.add(oid);
      if (o.status !== 'completed' || seenLiveCompleted.has(oid)) continue;
      seenLiveCompleted.add(oid);
      const at = o.deliveredAt || o.updatedAt || o.createdAt;
      if (!isAfterSalesReset(at, resetAt)) continue;
      const dayKey = shopDayFromMs(Date.parse(String(at || '')));
      const row = perDay.get(dayKey); if (!row) continue;
      const value = orderValue(o);
      row.amount += value; row.count++;
      for (const it of netOrderItems(o)) addProduct(it.name, it.quantity, it.amount);
      const dn = String(o.district || '').trim();
      if (dn) { const e = dist.get(dn.toLowerCase()) || { name: dn, amount: 0, count: 0 }; e.amount += value; e.count++; dist.set(dn.toLowerCase(), e); }
    }
    const countedLedger = new Set<string>();
    for (const l of ledger) {
      if (!l || l.id === undefined || l.id === null || l.id === '') continue;
      const lid = String(l.id);
      if (live.has(lid) || countedLedger.has(lid)) continue;
      countedLedger.add(lid);
      if (!isAfterSalesReset(l.at, resetAt)) continue;
      const dayKey = shopDayFromMs(Date.parse(String(l.at || '')));
      const row = perDay.get(dayKey); if (!row) continue;
      const lineAmt = Number.isFinite(Number(l.amount)) && Number(l.amount) > 0 ? Number(l.amount) : 0;
      row.amount += lineAmt; row.count++;
      const lItems = Array.isArray(l.items) ? l.items : [];
      const rawSum = lItems.reduce((s: number, it: any) => s + (Number.isFinite(Number(it?.amount)) && Number(it?.amount) > 0 ? Number(it.amount) : 0), 0);
      const scale = rawSum > 0 && lineAmt < rawSum ? lineAmt / rawSum : 1;
      for (const it of lItems) {
        const amt = (Number.isFinite(Number(it?.amount)) && Number(it?.amount) > 0 ? Number(it.amount) : 0) * scale;
        addProduct(it?.name, Number(it?.qty) || 0, amt);
      }
    }
    const round = (n: number) => Math.round(n);
    return {
      days,
      daily: keys.map((k) => { const r = perDay.get(k)!; return { date: r.date, amount: round(r.amount), count: r.count }; }),
      topProducts: [...prod.values()].sort((a, b) => b.qty - a.qty || b.amount - a.amount).slice(0, 5).map((e) => ({ name: e.name, qty: e.qty, amount: round(e.amount) })),
      topDistricts: [...dist.values()].sort((a, b) => b.amount - a.amount).slice(0, 5).map((e) => ({ name: e.name, amount: round(e.amount), count: e.count }))
    };
  };
  app.get('/api/v1/integration/sales-trend', requireRole('owner'), (req: any, res: any) => {
    const want = parseInt(String(req.query.days || '14'), 10);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, ...salesTrendData([7, 14, 30].includes(want) ? want : 14) });
  });

  // Owner Hub "today" report: money, orders and customers of the Nepal day, next to yesterday, plus what ran out and what waits for stock.
  app.get('/api/v1/integration/daily-report', requireRole('owner'), (_req: any, res: any) => {
    const t = salesTrendData(2);
    const today = nepalDay(new Date());
    const inToday = (iso: any) => { const d = new Date(String(iso || '')); return !isNaN(d.getTime()) && nepalDay(d) === today; };
    const orders = (shared.orders || []) as any[];
    const placed = orders.filter((o) => inToday(o.createdAt));
    const products = (shared.groups || []).flatMap((g: any) => (g?.items || []).map((it: any) => ({ it, g })));
    const out = products.filter(({ it }: any) => it?.isOutOfStock).map(({ it, g }: any) => ({ id: String(it.id), name: String(it.name || ''), code: String(it.code || ''), waiting: waitingFor(shared.orders, String(it.id)).length }));
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true, date: today,
      sales: { today: t.daily[1], yesterday: t.daily[0] },
      ordersPlaced: placed.length,
      ordersPending: orders.filter((o) => o.status === 'pending').length,
      newCustomers: (shared.customers || []).filter((c: any) => c && c.customerNumber && inToday(c.createdAt)).length,
      topProduct: t.topProducts[0] || null,
      outOfStock: out.sort((a: any, b: any) => b.waiting - a.waiting).slice(0, 20),
      outOfStockTotal: out.length
    });
  });

  // Owner Hub staff keys. Keys are only ever created or revoked here for MANAGERS: an owner key can never make or cancel an owner key.
  const KEY_MAKE_COOLDOWN_MS = 5 * 60 * 1000;
  let lastKeyMadeAt = 0;
  app.get('/api/v1/integration/staff-keys', requireRole('owner'), (_req: any, res: any) => {
    const keys = ((integrationRouter as any).appListKeys?.() || []) as any[];
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, keys: keys.map((k) => ({ id: k.id, name: k.name, role: k.role === 'owner' ? 'owner' : 'manager', expiresAt: k.expiresAt || '', createdAt: k.createdAt || '', lastUsedAt: k.lastUsedAt || '', revoked: Boolean(k.revokedAt) })) });
  });
  app.post('/api/v1/integration/staff-keys', requireRole('owner'), (req: any, res: any) => {
    const name = String(req.body?.name ?? '').replace(/[\u0000-\u001F]/g, '').trim();
    if (!name || name.length > 40) return res.status(400).json({ ok: false, error: 'Give the key a name of 1 to 40 letters, like "Ram - Lalitpur".' });
    // days 0 / missing = the key never expires on its own (only the owner revokes it). One key can be used by any number of managers at once.
    const rawDays = Math.floor(Number(req.body?.days));
    const days = rawDays > 0 ? Math.min(365, rawDays) : 0;
    const wait = KEY_MAKE_COOLDOWN_MS - (Date.now() - lastKeyMadeAt);
    if (wait > 0) return res.status(429).json({ ok: false, error: `Wait ${Math.ceil(wait / 60000)} more minute(s) before making another key. One manager key can be shared by all your managers.`, retryAfterSeconds: Math.ceil(wait / 1000) });
    const made = (integrationRouter as any).appCreateManagerKey?.(name, days, 'owner app');
    if (!made) return res.status(500).json({ ok: false, error: 'Could not make the key.' });
    lastKeyMadeAt = Date.now();
    return res.json({ ok: true, key: made });
  });
  app.delete('/api/v1/integration/staff-keys/:id', requireRole('owner'), (req: any, res: any) => {
    const r = (integrationRouter as any).appRevokeManagerKey?.(String(req.params.id));
    if (r === 'notfound') return res.status(404).json({ ok: false, error: 'That key was not found.' });
    if (r !== 'ok') return res.status(403).json({ ok: false, error: 'Only manager keys can be cancelled from the app. Owner keys are managed on the website.' });
    return res.json({ ok: true });
  });

  // ---- Driver keys (a delivery boy's short number) ----
  // Managers and the owner make them inside the Manager Hub / Owner Hub. A driver key is not a session: only the /api/v1/driver routes accept it.
  const driverStore = createDriverStore(DATA_DIR);
  const driverBy = (req: express.Request) => cleanManagerName((req.body as any)?.by) || String((req as any).session?.userId || 'manager');
  app.get('/api/v1/integration/drivers', requireRole('owner', 'service'), (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, digits: DRIVER_KEY_DIGITS, drivers: driverStore.list() });
  });
  app.post('/api/v1/integration/drivers', requireRole('owner', 'service'), (req: any, res: any) => {
    const made = driverStore.create(req.body, driverBy(req));
    if (!made.ok) return res.status(400).json({ ok: false, error: made.error });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, driver: made.driver, code: made.code }); // the number is shown once, here only
  });
  app.patch('/api/v1/integration/drivers/:id', requireRole('owner', 'service'), (req: any, res: any) => {
    const r = driverStore.update(String(req.params.id), req.body);
    return r.ok ? res.json({ ok: true, driver: r.driver }) : res.status(r.status).json({ ok: false, error: r.error });
  });
  app.post('/api/v1/integration/drivers/:id/reset-code', requireRole('owner', 'service'), (req: any, res: any) => {
    const r = driverStore.resetCode(String(req.params.id));
    res.setHeader('Cache-Control', 'no-store');
    return r.ok ? res.json({ ok: true, driver: r.driver, code: r.code }) : res.status(r.status).json({ ok: false, error: r.error });
  });
  app.delete('/api/v1/integration/drivers/:id', requireRole('owner', 'service'), (req: any, res: any) => {
    if (!driverStore.revoke(String(req.params.id))) return res.status(404).json({ ok: false, error: 'That driver was not found.' });
    return res.json({ ok: true });
  });
  // What a driver's app sends on every request: X-Driver-Key (the number) and X-Device-Id (a random id the app made once).
  const driverFrom = (req: express.Request, res: express.Response) => {
    const c = driverStore.check(String(req.ip || req.socket.remoteAddress || 'unknown'), req.header('x-driver-key'), req.header('x-device-id'), req.header('x-device-name'));
    res.setHeader('Cache-Control', 'no-store');
    if (!c.ok) { res.status(c.status).json({ ok: false, error: c.error }); return null; }
    return c.driver;
  };
  app.post('/api/v1/driver/login', (req: any, res: any) => {
    const d = driverFrom(req, res);
    if (!d) return;
    return res.json({ ok: true, driver: { id: d.id, name: d.name, phone: d.phone, districts: d.districts } });
  });

  // Owner Hub products for an app: a small, searchable page of the catalog (the app never downloads photos or the whole catalog).
  const productRow = (it: any, g: any) => ({
    id: String(it.id), code: String(it.code || ''), name: String(it.name || ''), price: Number(it.price) || 0,
    category: String(it.category || g?.category || ''), subcategory: String(it.subcategory || ''),
    gender: String(it.gender || g?.gender || ''),
    description: String(it.description || ''),
    availableSizes: Array.isArray(it.availableSizes) ? it.availableSizes : [],
    hidden: Boolean(it.hidden),
    lowStockCount: Number.isFinite(Number(it.lowStockCount)) ? Number(it.lowStockCount) : null,
    isOutOfStock: Boolean(it.isOutOfStock), isCombo: Array.isArray(it.comboParts) && it.comboParts.length > 0,
    imageCount: Array.isArray(it.images) && it.images.length ? it.images.filter(Boolean).length : (it.imageUrl ? 1 : 0),
    imageUrl: typeof it.imageUrl === 'string' && !it.imageUrl.startsWith('data:') ? it.imageUrl : ''
  });
  app.get('/api/v1/integration/products', requireRole('owner'), (req: any, res: any) => {
    const q = String(req.query.q || '').trim().toLowerCase().slice(0, 80);
    const onlyOut = String(req.query.out || '') === '1';
    const limit = Math.min(200, Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50));
    const offset = Math.max(0, parseInt(String(req.query.offset || '0'), 10) || 0);
    const all: any[] = [];
    for (const g of shared.groups || []) for (const it of (g as any)?.items || []) if (it?.id) all.push(productRow(it, g));
    const hit = all.filter((r) => (!onlyOut || r.isOutOfStock) && (!q || r.name.toLowerCase().includes(q) || r.code.toLowerCase() === q || r.category.toLowerCase().includes(q)));
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, total: hit.length, offset, limit, products: hit.slice(offset, offset + limit) });
  });

  // Change ONE product (name, price, out of stock, description, sizes, category, subcategory, gender, hidden, lowStockCount). It never rewrites the catalog, so a client with old data cannot wipe other products.
  app.patch('/api/v1/integration/products/:id', requireRole('owner'), async (req: any, res: any) => {
    const id = String(req.params.id);
    const body = req.body || {};
    let item: any = null, group: any = null;
    for (const g of shared.groups || []) for (const it of (g as any)?.items || []) if (it?.id === id) { item = it; group = g; }
    if (!item) return res.status(404).json({ ok: false, error: 'That product was not found.' });
    const patch: any = {};
    if (body.name !== undefined) {
      const n = String(body.name).trim();
      if (!n || n.length > 120) return res.status(400).json({ ok: false, error: 'The name must be 1 to 120 characters.' });
      patch.name = n;
    }
    if (body.price !== undefined) {
      const pr = Number(body.price);
      if (!Number.isFinite(pr) || pr < 0 || pr > 10000000) return res.status(400).json({ ok: false, error: 'The price must be a number from 0 to 10,000,000.' });
      if (Array.isArray(item.comboParts) && item.comboParts.length > 0) return res.status(400).json({ ok: false, error: 'A combo price is the total of its parts, so change the parts instead.' });
      patch.price = Math.round(pr);
    }
    if (body.description !== undefined) {
      patch.description = String(body.description ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, 1200);
    }
    const rawSizes = body.availableSizes !== undefined ? body.availableSizes : body.sizes;
    if (rawSizes !== undefined) {
      if (!Array.isArray(rawSizes)) return res.status(400).json({ ok: false, error: 'availableSizes must be a list of size strings.' });
      patch.availableSizes = rawSizes.map((x: any) => String(x).trim().slice(0, 16)).filter(Boolean).slice(0, 30);
    }
    if (body.category !== undefined) {
      const c = String(body.category ?? '').replace(/[\u0000-\u001F\u007F<>]/g, '').trim().slice(0, 80);
      if (!c) return res.status(400).json({ ok: false, error: 'category cannot be empty.' });
      patch.category = c;
    }
    if (body.subcategory !== undefined) {
      patch.subcategory = String(body.subcategory ?? '').replace(/[\u0000-\u001F\u007F<>]/g, '').trim().slice(0, 80);
    }
    if (body.gender !== undefined) {
      const g = String(body.gender || '').trim().toLowerCase();
      if (g !== 'men' && g !== 'women' && g !== 'unisex') return res.status(400).json({ ok: false, error: 'gender must be men, women, or unisex.' });
      patch.gender = g;
    }
    if (body.hidden !== undefined) {
      if (typeof body.hidden !== 'boolean') return res.status(400).json({ ok: false, error: 'hidden must be true or false.' });
      patch.hidden = body.hidden;
    }
    if (body.lowStockCount !== undefined) {
      if (body.lowStockCount === null || body.lowStockCount === '' || body.lowStockCount === 0) {
        patch.lowStockCount = undefined;
      } else {
        const lsc = Number(body.lowStockCount);
        if (!Number.isInteger(lsc) || lsc < 1 || lsc > 999) return res.status(400).json({ ok: false, error: 'lowStockCount must be null or a whole number from 1 to 999.' });
        patch.lowStockCount = lsc;
      }
    }
    if (body.isOutOfStock !== undefined && typeof body.isOutOfStock !== 'boolean') return res.status(400).json({ ok: false, error: 'isOutOfStock must be true or false.' });
    if (body.isOutOfStock === false && waitingFor(shared.orders, id).length > 0) return res.status(409).json({ ok: false, error: 'Customers are waiting for this product. Use Restock so they are told.' });
    if (Object.keys(patch).length === 0 && body.isOutOfStock === undefined) return res.status(400).json({ ok: false, error: 'Nothing to change.' });
    const prevGroups = shared.groups;
    const prevGv = shared.gv;
    const prevItem = { ...item };
    Object.assign(item, patch);
    if (patch.lowStockCount === undefined && body.lowStockCount !== undefined) delete item.lowStockCount;
    if (patch.name !== undefined) {
      shared.groups = assignProductSlugs(shared.groups as any).groups as any;
    }
    const stockChanged = body.isOutOfStock !== undefined && Boolean(item.isOutOfStock) !== body.isOutOfStock;
    if (stockChanged) {
      item.isOutOfStock = body.isOutOfStock;
      if (body.isOutOfStock) item.oosCount = (Number(item.oosCount) || 0) + 1;
      else delete item.autoOutOfStock;
    }
    const catalogChanged = Object.keys(patch).length > 0 || stockChanged;
    if (catalogChanged) shared.gv++;
    const restorePatch = () => {
      for (const k of Object.keys(item)) delete item[k];
      Object.assign(item, prevItem);
      shared.groups = prevGroups;
      shared.gv = prevGv;
    };
    if (!flushShared()) {
      restorePatch();
      return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await syncCatalogToSupabase(shared.groups, shared.gv);
      } catch (e) {
        console.error('[supabase] integration patch product failed:', sanitizeErr(e));
        restorePatch();
        flushShared();
        return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
      }
    }
    if (Object.keys(patch).length) repriceOpenOrders();
    if (catalogChanged) {
      broadcastRealtimeSync({ gv: shared.gv, type: 'groups' });
    }
    return res.json({ ok: true, gv: shared.gv, product: productRow(item, group) });
  });

  // Where a new product can go: the shop's existing groups (the website decides what a group is; the app only picks one).
  app.get('/api/v1/integration/groups', requireRole('owner'), (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, groups: (shared.groups || []).filter((g: any) => g && g.id && g.category !== 'combo').map((g: any) => ({ id: String(g.id), name: String(g.name || ''), category: String(g.category || ''), subcategory: String(g.subcategory || ''), gender: String(g.gender || ''), count: (g.items || []).length })) });
  });

  // Add ONE product from the app. It is a normal product of the chosen group; the photo is added with the photo route straight after.
  app.post('/api/v1/integration/products', requireRole('owner'), async (req: any, res: any) => {
    const body = req.body || {};
    const group: any = (shared.groups || []).find((g: any) => String(g?.id) === String(body.groupId));
    if (!group || group.category === 'combo') return res.status(400).json({ ok: false, error: 'Pick where the product goes first.' });
    const name = String(body.name ?? '').replace(/[\u0000-\u001F]/g, '').trim();
    if (!name || name.length > 120) return res.status(400).json({ ok: false, error: 'The name must be 1 to 120 characters.' });
    const price = Number(body.price);
    if (!Number.isFinite(price) || price < 0 || price > 10000000) return res.status(400).json({ ok: false, error: 'The price must be a number from 0 to 10,000,000.' });
    const sizes = Array.isArray(body.sizes) ? body.sizes.map((x: any) => String(x).trim().slice(0, 12)).filter(Boolean).slice(0, 20) : [];
    const item: any = {
      id: 'prod_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'), groupId: String(group.id), name, price: Math.round(price),
      imageUrl: '', images: [], category: group.category, subcategory: group.subcategory || '', gender: group.gender || 'unisex',
      availableSizes: sizes.length ? sizes : (group.items || []).find((x: any) => Array.isArray(x?.availableSizes) && x.availableSizes.length)?.availableSizes || [],
      createdAt: new Date().toISOString()
    };
    const prevGroups = (shared.groups || []).map((g: any) => ({ ...g, items: [...(g.items || [])] }));
    const prevGv = shared.gv;
    group.items = [item, ...(group.items || [])];
    shared.groups = assignProductSlugs(assignProductCodes(shared.groups as any).groups as any).groups as any; // the new product gets its own unique code and clean slug
    shared.gv++;
    if (!flushShared()) {
      shared.groups = prevGroups;
      shared.gv = prevGv;
      return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await syncCatalogToSupabase(shared.groups, shared.gv);
      } catch (e) {
        console.error('[supabase] integration create product failed:', sanitizeErr(e));
        shared.groups = prevGroups;
        shared.gv = prevGv;
        flushShared();
        return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
      }
    }
    broadcastRealtimeSync({ gv: shared.gv, type: 'groups' });
    let created: any = null, cg: any = null;
    for (const g of shared.groups || []) for (const it of (g as any)?.items || []) if (it?.id === item.id) { created = it; cg = g; }
    return res.json({ ok: true, gv: shared.gv, product: productRow(created || item, cg || group) });
  });

  // Delete ONE product from the app. It goes to the website's recycle bin first, so the owner can bring it back there.
  app.delete('/api/v1/integration/products/:id', requireRole('owner'), async (req: any, res: any) => {
    const id = String(req.params.id);
    let item: any = null;
    for (const g of shared.groups || []) for (const it of (g as any)?.items || []) if (it?.id === id) item = it;
    if (!item) return res.status(404).json({ ok: false, error: 'That product was not found.' });
    if (Array.isArray(item.comboParts) && item.comboParts.length > 0) return res.status(409).json({ ok: false, error: 'Combos are removed on the website.' });
    if (waitingFor(shared.orders, id).length > 0) return res.status(409).json({ ok: false, error: 'Customers are waiting for this product. Use Restock on the website first so they are told.' });
    const before = shared.groups as any;
    const prevGv = shared.gv;
    const after = before.map((g: any) => ({ ...g, items: (g.items || []).filter((it: any) => it?.id !== id) }));
    shared.groups = after;
    shared.gv++;
    if (!flushShared()) {
      shared.groups = before;
      shared.gv = prevGv;
      return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await syncCatalogToSupabase(shared.groups, shared.gv);
      } catch (e) {
        console.error('[supabase] integration delete product failed:', sanitizeErr(e));
        shared.groups = before;
        shared.gv = prevGv;
        flushShared();
        return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
      }
    }
    void trash.add(diffDeleted(before, after, 'owner'));
    broadcastRealtimeSync({ gv: shared.gv, type: 'groups' });
    return res.json({ ok: true, gv: shared.gv });
  });

  // Add a photo to ONE product from the app: saved as a normal shop photo file, then either added to the gallery or made the cover.
  // Products that show front AND back photos are refused (a new photo would break the front/back pairing): those stay on the website.
  const PHOTO_MAGIC: Record<string, (b: Buffer) => boolean> = {
    'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
    'image/png': (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
    'image/webp': (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
    'image/gif': (b) => b.toString('ascii', 0, 3) === 'GIF'
  };
  const MAX_APP_PHOTO_BYTES = 8 * 1024 * 1024, MAX_PRODUCT_PHOTOS = 10;
  app.post('/api/v1/integration/products/:id/photo', requireRole('owner'), async (req: any, res: any) => {
    const id = String(req.params.id);
    let item: any = null, group: any = null;
    for (const g of shared.groups || []) for (const it of (g as any)?.items || []) if (it?.id === id) { item = it; group = g; }
    if (!item) return res.status(404).json({ ok: false, error: 'That product was not found.' });
    const mode = req.body?.mode === 'cover' ? 'cover' : req.body?.mode === 'add' ? 'add' : '';
    if (!mode) return res.status(400).json({ ok: false, error: 'mode must be add or cover.' });
    const m = DATA_IMG.exec(String(req.body?.image || ''));
    if (!m) return res.status(400).json({ ok: false, error: 'Send the photo as a JPEG, PNG, WebP or GIF.' });
    const mime = m[1] === 'image/jpg' ? 'image/jpeg' : m[1];
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length < 50) return res.status(400).json({ ok: false, error: 'That photo is empty.' });
    if (buf.length > MAX_APP_PHOTO_BYTES) return res.status(413).json({ ok: false, error: 'That photo is too big (8 MB at most).' });
    if (!PHOTO_MAGIC[mime]?.(buf)) return res.status(400).json({ ok: false, error: 'That file is not a real ' + mime.replace('image/', '').toUpperCase() + ' photo.' });
    if (Array.isArray(item.backImages) && item.backImages.some((x: any) => x)) return res.status(409).json({ ok: false, error: 'This product shows front and back photos. Change its photos from the website Owner Hub.' });
    const current: string[] = (Array.isArray(item.images) && item.images.length ? item.images : [item.imageUrl]).filter((x: any) => typeof x === 'string' && x);
    if (mode === 'add' && current.length >= MAX_PRODUCT_PHOTOS) return res.status(409).json({ ok: false, error: 'This product already has ' + MAX_PRODUCT_PHOTOS + ' photos.' });
    let name = '';
    let url = '';
    try {
      name = `${crypto.createHash('sha1').update(buf).digest('hex')}.${IMG_EXT[mime]}`;
      const file = path.join(IMG_DIR, name);
      if (!fs.existsSync(file)) {
        await fs.promises.mkdir(IMG_DIR, { recursive: true });
        await fs.promises.writeFile(file + '.tmp', buf);
        await fs.promises.rename(file + '.tmp', file);
      }
      url = `/api/img/${name}`;
    } catch { return res.status(500).json({ ok: false, error: 'Could not save the photo right now. Please try again.' }); }
    const prevImages = item.images;
    const prevImageUrl = item.imageUrl;
    const prevGv = shared.gv;
    const rest = current.filter((x) => x !== url);
    item.images = mode === 'cover' ? [url, ...rest] : [...rest, url];
    item.imageUrl = item.images[0];
    shared.gv++;
    if (!flushShared()) {
      item.images = prevImages;
      item.imageUrl = prevImageUrl;
      shared.gv = prevGv;
      return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
    }
    if (isSupabaseConfigured()) {
      try {
        const upOk = await uploadProductImageNow(name, buf, mime);
        if (!upOk) throw new Error('Product photo storage upload failed');
        await syncCatalogToSupabase(shared.groups, shared.gv);
      } catch (e) {
        console.error('[supabase] integration product photo failed:', sanitizeErr(e));
        item.images = prevImages;
        item.imageUrl = prevImageUrl;
        shared.gv = prevGv;
        flushShared();
        return res.status(500).json({ ok: false, error: 'Could not save the photo right now. Please try again.' });
      }
    }
    broadcastRealtimeSync({ gv: shared.gv, type: 'groups' });
    return res.json({ ok: true, gv: shared.gv, product: productRow(item, group) });
  });

  // Orders for the Owner Hub and Manager Hub of an app. The shop decides which buttons an order may have (actions); the app only shows them.
  const ORDER_STATUSES = ['pending', 'accepted', 'out_for_delivery', 'completed', 'cancelled', 'rejected', 'returned'];
  const orderActionsFor = (o: any): string[] => {
    if (o.status === 'pending') return ['accept', 'reject'];
    // New > Accepted > Packing > On the way > Completed. "Packing" is a marker on an accepted order (packingAt), not a new status, so the website,
    // stock and payments see an ordinary accepted order.
    if (o.status === 'accepted') return o.packingAt ? ['out_for_delivery'] : ['packing'];
    if (o.status === 'out_for_delivery') return ['completed'];
    if (o.status === 'completed') return ['returned'];
    return [];
  };
  const ACTION_TO_STATUS: Record<string, string> = { accept: 'accepted', packing: 'accepted', reject: 'rejected', out_for_delivery: 'out_for_delivery', completed: 'completed', returned: 'returned' };
  // Who did what on an order from the apps (one key can be used by many managers; each one types a short name on their phone).
  // Kept in its own small file, never in the shared shop data, so customers can never see it.
  const ACTIVITY_FILE = path.join(DATA_DIR, 'app_order_activity.json');
  type AppActivity = { at: string; by: string; action: string; orderId: string; orderNumber: number; customerName: string; district: string; total?: number };
  let appActivity: AppActivity[] | null = null;
  const loadAppActivity = (): AppActivity[] => {
    if (appActivity) return appActivity;
    try { const j = JSON.parse(fs.readFileSync(ACTIVITY_FILE, 'utf8')); appActivity = Array.isArray(j) ? j.filter((x: any) => x && typeof x.orderId === 'string').slice(-300) : []; } catch { appActivity = []; }
    return appActivity!;
  };
  const recordAppActivity = (e: AppActivity) => {
    const list = loadAppActivity(); list.push(e); if (list.length > 300) list.splice(0, list.length - 300);
    const body = JSON.stringify(list);
    void (async () => {
      try {
        await fs.promises.mkdir(DATA_DIR, { recursive: true });
        await fs.promises.writeFile(ACTIVITY_FILE + '.tmp', body);
        await fs.promises.rename(ACTIVITY_FILE + '.tmp', ACTIVITY_FILE);
      } catch { /* the live list still works; only the history across restarts is lost */ }
    })();
    if (isSupabaseConfigured()) {
      const snap = [...list];
      enqueueSupabaseWrite('volatile:__app_order_activity', () => saveVolatileNamespaceInSupabase('__app_order_activity', snap), { label: 'appOrderActivity' });
    }
  };
  const cleanManagerName = (v: any) => String(v ?? '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 30);
  const lastActivityFor = (orderId: string) => { const l = loadAppActivity(); for (let i = l.length - 1; i >= 0; i--) if (l[i].orderId === orderId) return l[i]; return null; };
  // Private notes on an order, written from the apps. Own file: the customer's copy of the order never carries them.
  const NOTES_FILE = path.join(DATA_DIR, 'app_order_notes.json');
  type AppNote = { at: string; by: string; text: string };
  let appNotes: Record<string, AppNote[]> | null = null;
  const UNSAFE_NOTE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const loadAppNotes = (): Record<string, AppNote[]> => {
    if (appNotes) return appNotes;
    try {
      const j = JSON.parse(fs.readFileSync(NOTES_FILE, 'utf8'));
      const clean: Record<string, AppNote[]> = Object.create(null);
      if (j && typeof j === 'object' && !Array.isArray(j)) {
        for (const [k, v] of Object.entries(j)) {
          if (!UNSAFE_NOTE_KEYS.has(k) && Array.isArray(v)) clean[k] = v as AppNote[];
        }
      }
      appNotes = clean;
    } catch { appNotes = Object.create(null); }
    return appNotes!;
  };
  const saveAppNotes = () => {
    const all = loadAppNotes(); const ids = Object.keys(all);
    if (ids.length > 400) for (const id of ids.slice(0, ids.length - 400)) delete all[id];
    const body = JSON.stringify(all);
    void (async () => {
      try {
        await fs.promises.mkdir(DATA_DIR, { recursive: true });
        await fs.promises.writeFile(NOTES_FILE + '.tmp', body);
        await fs.promises.rename(NOTES_FILE + '.tmp', NOTES_FILE);
      } catch { /* notes stay in memory until the next save */ }
    })();
    if (isSupabaseConfigured()) {
      enqueueSupabaseWrite('volatile:__app_order_notes', () => saveVolatileNamespaceInSupabase('__app_order_notes', all), { label: 'appOrderNotes' });
    }
  };
  // Live position of a delivery person for an order that is out for delivery. Memory only: never saved to disk, never kept as history,
  // gone when the order is delivered, when sharing stops, or when the shop restarts.
  type LiveSpot = { lat: number; lng: number; accuracy: number; at: number; by: string; until: number };
  const liveSpots = new Map<string, LiveSpot>();
  const LIVE_FRESH_MS = 2 * 60 * 1000;
  const liveFor = (o: any): LiveSpot | null => {
    if (!o || o.status !== 'out_for_delivery') { if (o) liveSpots.delete(String(o.id)); return null; }
    const l = liveSpots.get(String(o.id));
    if (!l) return null;
    if (Date.now() - l.at > 10 * 60 * 1000 || (l.until && Date.now() > l.until)) { liveSpots.delete(String(o.id)); return null; }
    return l;
  };
  // The customer's own live position, shared with the delivery person for ONE of their own orders. Memory only, with a timer the customer chose;
  // gone when the timer ends, when they stop, when the order is finished, or when the shop restarts. Never shown to other customers.
  type CustSpot = { lat: number; lng: number; accuracy: number; at: number; until: number };
  const custSpots = new Map<string, CustSpot>();
  // Every photo angle of an ordered product, for the apps: the ordered colour's front, back and extra angles first, then the other colours' fronts.
  // Only photos the shop itself stores (/api/img/...) are listed; at most 12.
  const IMG_PATH_RE = /^\/api\/img\/[A-Za-z0-9_.\/-]{1,200}$/;
  // One ordered line -> its catalog product, and (for a combo) the exact part that was ordered.
  const lineProduct = (it: any): { product: any; part: any } => {
    let product: any = null;
    for (const g of shared.groups || []) { product = (g?.items || []).find((p: any) => String(p?.id) === String(it?.productId)); if (product) break; }
    const part = product && it?.comboPartId && Array.isArray(product.comboParts) ? product.comboParts.find((p: any) => String(p?.id) === String(it.comboPartId)) || null : null;
    return { product, part };
  };
  // The picture of an ordered line. A combo part is one product id shared by every part, so the stored picture alone can be another part's
  // (or the combo's cover): when the part still exists, its own picture is the right one.
  const lineImage = (it: any): string => {
    const stored = typeof it?.imageUrl === 'string' && IMG_PATH_RE.test(it.imageUrl) ? it.imageUrl : '';
    const { part } = lineProduct(it);
    const own = typeof part?.imageUrl === 'string' && IMG_PATH_RE.test(part.imageUrl) ? part.imageUrl : '';
    return own || stored;
  };
  const itemGallery = (it: any): string[] => {
    const ok = (x: any) => (typeof x === 'string' && IMG_PATH_RE.test(x) ? x : '');
    const { product, part } = lineProduct(it);
    const out: string[] = [];
    const add = (x: any) => { const v = ok(x); if (v && !out.includes(v)) out.push(v); };
    if (part) { add(lineImage(it)); add(it?.imageUrl); return out; } // a combo part: only that part's pictures, never the combo's other photos
    if (!product) { add(it?.imageUrl); return out; }
    const fronts: string[] = Array.isArray(product.images) && product.images.length ? product.images : [product.imageUrl];
    const at = Math.max(0, fronts.findIndex((x: any) => x === it?.imageUrl));
    add(fronts[at]);
    add(product.backImages?.[at]);
    (Array.isArray(product.extraAngles?.[at]) ? product.extraAngles[at] : []).forEach(add);
    fronts.forEach((f: any, k: number) => { if (k !== at) { add(f); add(product.backImages?.[k]); (Array.isArray(product.extraAngles?.[k]) ? product.extraAngles[k] : []).forEach(add); } });
    if (!out.length) add(it?.imageUrl);
    return out.slice(0, 12);
  };
  const ORDER_FINAL = new Set(['completed', 'cancelled', 'rejected', 'returned']);
  // The customer's LAST shared position stays on the order until it is finished, so the manager and the driver can still open it after the live
  // timer ends (or the customer closed the page). Its own small file, not part of the shop data or its backups; dropped when the order is finished.
  type SeenSpot = { lat: number; lng: number; accuracy: number; at: number };
  const SEEN_FILE = path.join(DATA_DIR, 'cust_last_spots.json');
  const seenSpots = new Map<string, SeenSpot>();
  try { for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')) || {})) { const x: any = v; if (Number.isFinite(x?.lat) && Number.isFinite(x?.lng)) seenSpots.set(k, { lat: x.lat, lng: x.lng, accuracy: Number(x.accuracy) || 0, at: Number(x.at) || 0 }); } } catch { /* none yet */ }
  let seenDirty = false;
  let seenTimer: NodeJS.Timeout | null = null;
  const saveSeenSoon = () => {
    seenDirty = true;
    if (seenTimer) return;
    seenTimer = setTimeout(() => {
      seenTimer = null;
      if (!seenDirty) return;
      seenDirty = false;
      try {
        const open = new Set((shared.orders || []).filter((o: any) => !ORDER_FINAL.has(String(o.status))).map((o: any) => String(o.id)));
        for (const k of [...seenSpots.keys()]) if (!open.has(k)) seenSpots.delete(k);
        const obj = Object.fromEntries(seenSpots);
        fs.writeFileSync(SEEN_FILE, JSON.stringify(obj));
        if (isSupabaseConfigured()) {
          enqueueSupabaseWrite('volatile:__cust_last_spots', () => saveVolatileNamespaceInSupabase('__cust_last_spots', obj), { label: 'custLastSpots' });
        }
      } catch (err) { console.warn('[location] could not save last spots:', (err as any)?.message || err); }
    }, 15000);
  };
  const seenFor = (o: any): SeenSpot | null => {
    if (!o) return null;
    const l = seenSpots.get(String(o.id));
    if (!l) return null;
    if (ORDER_FINAL.has(String(o.status))) { seenSpots.delete(String(o.id)); return null; }
    return l;
  };
  const custLiveFor = (o: any): CustSpot | null => {
    if (!o) return null;
    const l = custSpots.get(String(o.id));
    if (!l) return null;
    if (ORDER_FINAL.has(String(o.status)) || Date.now() > l.until || Date.now() - l.at > 10 * 60 * 1000) { custSpots.delete(String(o.id)); return null; }
    return Date.now() - l.at <= LIVE_FRESH_MS ? l : null;
  };
  // Signature on delivery, drawn on the delivery person's phone. Own folder: customers never get it, and it is not part of the shop data or its backups.
  const PROOF_DIR = path.join(DATA_DIR, 'delivery_proofs');
  const proofFile = (orderId: string) => path.join(PROOF_DIR, orderId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) + '.json');
  const orderProofs = new Map<string, { at: string; by: string; image: string }>();
  const PROOF_MAX_CHARS = 140_000;
  const PROOF_KEEP_DAYS = 60;
  const pruneProofs = () => {
    try {
      const cutoff = Date.now() - PROOF_KEEP_DAYS * 86400000;
      for (const f of fs.readdirSync(PROOF_DIR)) { const fp = path.join(PROOF_DIR, f); if (fs.statSync(fp).mtimeMs < cutoff) fs.rmSync(fp, { force: true }); }
    } catch { /* nothing to prune yet */ }
  };
  deps.setIntegrationHydrator?.((hyd: any) => {
    if (Array.isArray(hyd?.specialState?.appActivity)) {
      appActivity = hyd.specialState.appActivity.filter((x: any) => x && typeof x.orderId === 'string').slice(-300);
      try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(ACTIVITY_FILE + '.tmp', JSON.stringify(appActivity)); fs.renameSync(ACTIVITY_FILE + '.tmp', ACTIVITY_FILE); } catch { /* best effort */ }
    }
    if (hyd?.specialState?.appNotes && typeof hyd.specialState.appNotes === 'object' && !Array.isArray(hyd.specialState.appNotes)) {
      const cleanNotes: Record<string, AppNote[]> = Object.create(null);
      for (const [k, v] of Object.entries(hyd.specialState.appNotes)) {
        if (!UNSAFE_NOTE_KEYS.has(k) && Array.isArray(v)) cleanNotes[k] = v as AppNote[];
      }
      appNotes = cleanNotes;
      try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(NOTES_FILE + '.tmp', JSON.stringify(appNotes)); fs.renameSync(NOTES_FILE + '.tmp', NOTES_FILE); } catch { /* best effort */ }
    }
    if (hyd?.specialState?.custLastSpots && typeof hyd.specialState.custLastSpots === 'object' && !Array.isArray(hyd.specialState.custLastSpots)) {
      for (const [k, v] of Object.entries(hyd.specialState.custLastSpots)) {
        const x: any = v;
        if (Number.isFinite(x?.lat) && Number.isFinite(x?.lng)) {
          seenSpots.set(k, { lat: x.lat, lng: x.lng, accuracy: Number(x.accuracy) || 0, at: Number(x.at) || 0 });
        }
      }
      try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(SEEN_FILE, JSON.stringify(Object.fromEntries(seenSpots))); } catch { /* best effort */ }
    }
    if (hyd?.orderProofs && typeof hyd.orderProofs === 'object') {
      for (const [oid, pr] of Object.entries(hyd.orderProofs)) {
        const p: any = pr;
        if (oid && p && typeof p.image === 'string') {
          orderProofs.set(oid, { at: String(p.at || ''), by: String(p.by || ''), image: p.image });
        }
      }
    }
  });
  const orderRow = (o: any) => ({
    packing: o.status === 'accepted' && Boolean(o.packingAt), packingAt: o.packingAt ? String(o.packingAt) : '',
    driverId: String(o.driverId || ''), driverName: o.driverId ? (driverStore.list().find((d) => d.id === o.driverId)?.name || '') : '', assignedDriverId: String(o.assignedDriverId || ''),
    hasProof: orderProofs.has(String(o.id)) || fs.existsSync(proofFile(String(o.id))),
    pinLat: cleanPin(o.pin)?.lat ?? null, pinLng: cleanPin(o.pin)?.lng ?? null,
    custSeenLat: seenFor(o)?.lat ?? null, custSeenLng: seenFor(o)?.lng ?? null, custSeenAt: seenFor(o) ? new Date(seenFor(o)!.at).toISOString() : '',
    custLat: custLiveFor(o)?.lat ?? null, custLng: custLiveFor(o)?.lng ?? null, custLiveAt: custLiveFor(o) ? new Date(custLiveFor(o)!.at).toISOString() : '',
    liveLat: liveFor(o)?.lat ?? null, liveLng: liveFor(o)?.lng ?? null, liveAt: liveFor(o) ? new Date(liveFor(o)!.at).toISOString() : '',
    track: o.status === 'out_for_delivery' ? trackingFor(o, 'manager') : null, // the tracking engine's single answer (road line, distance, words)
    noteCount: (loadAppNotes()[String(o.id)] || []).length,
    id: String(o.id), district: String(o.district || '').trim(), lastBy: lastActivityFor(String(o.id))?.by || '', lastAction: lastActivityFor(String(o.id))?.action || '', lastAt: lastActivityFor(String(o.id))?.at || '', orderNumber: Number(o.orderNumber) || 0, status: String(o.status || ''),
    customerName: String(o.customerName || ''), phone: String(o.phone || ''), customerNumber: String(o.customerNumber || ''), custPhotoV: o.customerNumber ? (deps.photoStore?.version(String(o.customerNumber)) || deps.profilePhotoVersionMap?.get(String(o.customerNumber)) || 0) : 0,
    address: [o.district, o.municipality, o.wardNo ? 'Ward ' + o.wardNo : '', o.place].filter((x: any) => x && String(x).trim()).join(', '),
    totalPrice: Number(o.totalPrice) || 0, deliveryCharge: orderDeliveryCharge(o), toPay: orderToPay(o), createdAt: String(o.createdAt || ''), assignedRider: String(o.assignedRider || ''),
    stockPending: o.status === 'rejected' && o.rejectReason === 'out_of_stock' && Boolean(o.stockHold) && !o.stockHold.restockedAt,
    items: (Array.isArray(o.items) ? o.items : []).map((it: any) => ({ name: String(it.comboPartName && !String(it.name || '').includes(String(it.comboPartName)) ? `${it.name} (${it.comboPartName})` : it.name || ''), size: String(it.selectedSize || ''), quantity: Number(it.quantity) || 0, price: Number(it.price) || 0, imageUrl: lineImage(it), gallery: itemGallery(it) })),
    actions: orderActionsFor(o)
  });
  const visibleOrders = () => { const now = Date.now(); return (shared.orders || []).filter((o: any) => !isHiddenFromStaff(o, now)); };

  app.get('/api/v1/integration/orders', requireRole('owner', 'service'), (req: any, res: any) => {
    const want = String(req.query.status || 'open');
    const q = String(req.query.q || '').trim().toLowerCase().slice(0, 80);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '30'), 10) || 30));
    const offset = Math.max(0, parseInt(String(req.query.offset || '0'), 10) || 0);
    const vis = visibleOrders();
    const rows = vis.map(orderRow);
    const counts: Record<string, number> = { open: 0, stock_pending: 0, packing: 0 };
    for (const s of ORDER_STATUSES) counts[s] = 0;
    for (const r of rows) { if (counts[r.status] !== undefined) counts[r.status]++; if (r.packing) { counts.packing++; counts.accepted--; } if (['pending', 'accepted', 'out_for_delivery'].includes(r.status)) counts.open++; if (r.stockPending) counts.stock_pending++; }
    const district = String(req.query.district || '').trim().toLowerCase().slice(0, 60);
    const matchBase = (r: any) => (want === 'all' ? true : want === 'open' ? ['pending', 'accepted', 'out_for_delivery'].includes(r.status) : want === 'stock_pending' ? r.stockPending : want === 'packing' ? r.packing : want === 'accepted' ? (r.status === 'accepted' && !r.packing) : r.status === want)
      && (!q || r.customerName.toLowerCase().includes(q) || r.phone.includes(q) || String(r.orderNumber) === q.replace(/^#/, ''));
    if (want !== 'all' && want !== 'open' && want !== 'stock_pending' && want !== 'packing' && !ORDER_STATUSES.includes(want)) return res.status(400).json({ ok: false, error: 'Unknown status.' });
    // the district list counts what the other filters show, so a delivery person sees how many orders wait in each district
    const perDistrict = new Map<string, { name: string; count: number }>();
    for (const r of rows.filter(matchBase)) { const k = r.district.toLowerCase(); if (!k) continue; const d = perDistrict.get(k) || { name: r.district, count: 0 }; d.count++; perDistrict.set(k, d); }
    const districts = [...perDistrict.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    const hit = rows.filter((r: any) => matchBase(r) && (!district || r.district.toLowerCase() === district)).sort((a: any, b: any) => b.orderNumber - a.orderNumber);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, total: hit.length, offset, limit, counts, districts, orders: hit.slice(offset, offset + limit) });
  });

  app.get('/api/v1/integration/orders-activity', requireRole('owner', 'service'), (req: any, res: any) => {
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '40'), 10) || 40));
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, activity: loadAppActivity().slice(-limit).reverse() });
  });

  // Owner Hub: what each manager did today and over the last 7 days, and how fast they accept new orders. Read from the app's own activity log.
  app.get('/api/v1/integration/staff-performance', requireRole('owner'), (_req: any, res: any) => {
    const today = nepalDay(new Date());
    const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
    const orders = (shared.orders || []) as any[];
    type Tally = { accepted: number; outForDelivery: number; delivered: number; declined: number; returned: number; cash: number };
    const blank = (): Tally => ({ accepted: 0, outForDelivery: 0, delivered: 0, declined: 0, returned: 0, cash: 0 });
    const by = new Map<string, { name: string; today: Tally; week: Tally; speedSum: number; speedN: number }>();
    const bump = (t: Tally, action: string, total: number) => {
      if (action === 'accept') t.accepted++;
      else if (action === 'out_for_delivery') t.outForDelivery++;
      else if (action === 'completed') { t.delivered++; t.cash += total; }
      else if (action === 'reject') t.declined++;
      else if (action === 'returned') t.returned++;
    };
    for (const e of loadAppActivity() as any[]) {
      const when = new Date(String(e.at || ''));
      if (isNaN(when.getTime()) || when.getTime() < weekAgo || e.action === 'message') continue;
      const name = String(e.by || 'A manager');
      const key = name.toLowerCase();
      const row = by.get(key) || { name, today: blank(), week: blank(), speedSum: 0, speedN: 0 };
      by.set(key, row);
      const total = Number(e.total) || 0;
      bump(row.week, String(e.action), total);
      if (nepalDay(when) === today) {
        bump(row.today, String(e.action), total);
        if (e.action === 'accept') {
          const o = orders.find((x: any) => String(x.id) === String(e.orderId));
          const made = o ? new Date(String(o.createdAt || '')).getTime() : NaN;
          if (!isNaN(made) && when.getTime() >= made) { row.speedSum += (when.getTime() - made) / 60000; row.speedN++; }
        }
      }
    }
    // Managers who are sharing their live position right now (owner only; a manager who has not acted yet today still appears).
    const liveNow = new Map<string, { orderId: string; lat: number; lng: number; ageSeconds: number }>();
    for (const o of orders) {
      const l = liveFor(o);
      if (!l || Date.now() - l.at > LIVE_FRESH_MS) continue;
      const nm = l.by || 'A manager';
      if (!by.has(nm.toLowerCase())) by.set(nm.toLowerCase(), { name: nm, today: blank(), week: blank(), speedSum: 0, speedN: 0 });
      liveNow.set(nm.toLowerCase(), { orderId: String(o.id), lat: l.lat, lng: l.lng, ageSeconds: Math.round((Date.now() - l.at) / 1000) });
    }
    const managers = [...by.entries()]
      .map(([k, r]) => ({ name: r.name, today: r.today, week: r.week, avgAcceptMinutes: r.speedN ? Math.round(r.speedSum / r.speedN) : null, live: liveNow.get(k) || null }))
      .sort((a, b) => Number(Boolean(b.live)) - Number(Boolean(a.live)) || (b.today.delivered + b.today.accepted + b.today.outForDelivery) - (a.today.delivered + a.today.accepted + a.today.outForDelivery) || (b.week.delivered + b.week.accepted) - (a.week.delivered + a.week.accepted));
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, managers });
  });

  // Owner Hub: best customers by money spent, and past buyers who have not ordered for 30 days (for a WhatsApp nudge).
  app.get('/api/v1/integration/customer-insights', requireRole('owner'), (_req: any, res: any) => {
    const now = Date.now();
    const by = new Map<string, { name: string; phone: string; spent: number; orders: number; last: number }>();
    for (const o of (shared.orders || []) as any[]) {
      if (o?.status !== 'completed') continue;
      const key = String(o.customerNumber || o.phone || '');
      if (!key) continue;
      const at = new Date(String(o.deliveredAt || o.updatedAt || o.createdAt || '')).getTime();
      const row = by.get(key) || { name: String(o.customerName || ''), phone: String(o.phone || ''), spent: 0, orders: 0, last: 0 };
      row.spent += orderValue(o); row.orders++;
      if (!isNaN(at) && at > row.last) { row.last = at; row.name = String(o.customerName || row.name); row.phone = String(o.phone || row.phone); }
      by.set(key, row);
    }
    const shape = (r: { name: string; phone: string; spent: number; orders: number; last: number }) => ({
      name: r.name, phone: r.phone, spent: Math.round(r.spent), orders: r.orders,
      daysAgo: r.last ? Math.max(0, Math.floor((now - r.last) / 86400000)) : null
    });
    const all = [...by.values()];
    const top = all.slice().sort((a, b) => b.spent - a.spent).slice(0, 10).map(shape);
    const dormant = all.filter((r) => r.last && now - r.last > 30 * 86400000).sort((a, b) => b.spent - a.spent).slice(0, 20).map(shape);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, top, dormant, dormantTotal: all.filter((r) => r.last && now - r.last > 30 * 86400000).length });
  });

  const orderTrackHandler = (req: express.Request, res: express.Response) => {
    const id = String(req.params.id);
    const o = visibleOrders().find((x: any) => String(x.id) === id);
    if (!o) { liveSpots.delete(id); return res.status(404).json({ ok: false, error: 'Order not found.' }); }
    if (o.status !== 'out_for_delivery') { liveSpots.delete(id); return res.status(409).json({ ok: false, stop: true, error: 'This order is no longer out for delivery.' }); }
    const spot = cleanPin({ lat: req.body?.lat, lng: req.body?.lng, accuracy: req.body?.accuracy });
    if (!spot) return res.status(400).json({ ok: false, error: 'That is not a real location.' });
    // The sender may say how many minutes it will keep sharing (15 min to 8 h); when that time is over the spot disappears by itself.
    const mins = Math.floor(Number(req.body?.minutes));
    const until = mins > 0 ? Date.now() + Math.min(480, Math.max(1, mins)) * 60000 : 0;
    const before = liveSpots.get(id);
    liveSpots.set(id, { lat: spot.lat, lng: spot.lng, accuracy: spot.accuracy ?? 0, at: Date.now(), by: cleanManagerName(req.body?.by), until });
    // The first position of a delivery: tell the customer they can follow it live (message in the order box plus a notification)
    if ((!before || Date.now() - before.at > 10 * 60 * 1000) && o.customerNumber) {
      const title = `Your order #${Number(o.orderNumber) || ''} is on the way 🚚`;
      try { storeCustomerMessage({ customerNumber: String(o.customerNumber), key: `track:${o.id}`, kind: 'accepted', title, text: `Your delivery person is sharing the live location. Open your order to follow them on the map.`, orderIds: [String(o.id)] }); } catch (err) { console.warn('[messages] could not store tracking message:', (err as any)?.message || err); }
      sendCustomerDirectPush({ customerNumber: String(o.customerNumber), title, body: 'Tap to follow it live.', tag: `track:${o.id}`, url: '/' }).catch(() => undefined);
    }
    broadcastRealtimeSync({
      type: 'tracking',
      orderId: id,
      ...(o.customerNumber ? { targetCustomerNumbers: [String(o.customerNumber)] } : { staffOnly: true })
    });
    return res.json({ ok: true });
  };
  app.post('/api/v1/integration/orders/:id/track', requireRole('owner', 'service'), orderTrackHandler);
  const orderTrackStopHandler = (req: express.Request, res: express.Response) => {
    const id = String(req.params.id);
    liveSpots.delete(id);
    const o = visibleOrders().find((x: any) => String(x.id) === id);
    broadcastRealtimeSync({
      type: 'tracking',
      orderId: id,
      ...(o?.customerNumber ? { targetCustomerNumbers: [String(o.customerNumber)] } : { staffOnly: true })
    });
    return res.json({ ok: true });
  };
  app.delete('/api/v1/integration/orders/:id/track', requireRole('owner', 'service'), orderTrackStopHandler);
  // A customer shares their live position for their OWN order (until it is delivered; one day at most), so the delivery person finds the exact door.
  app.post('/api/orders/:id/share-location', (req: any, res: any) => {
    const session = requireCustomerAccountSession(req, res, 'Sign in to share your location.');
    if (!session) return;
    const id = String(req.params.id);
    const o = (shared.orders || []).find((x: any) => String(x.id) === id && x.customerNumber === session.customerNumber);
    if (!o) return res.status(404).json({ ok: false, error: 'Order not found.' });
    if (ORDER_FINAL.has(String(o.status))) { custSpots.delete(id); return res.status(409).json({ ok: false, stop: true, error: 'This order is finished.' }); }
    const spot = cleanPin({ lat: req.body?.lat, lng: req.body?.lng, accuracy: req.body?.accuracy });
    if (!spot) return res.status(400).json({ ok: false, error: 'That is not a real location.' });
    const mins = Math.min(1440, Math.max(1, Math.floor(Number(req.body?.minutes)) || 1440)); // the website keeps sharing until the order is delivered; this is only a one-day safety limit
    const prev = custSpots.get(id);
    custSpots.set(id, { lat: spot.lat, lng: spot.lng, accuracy: spot.accuracy ?? 0, at: Date.now(), until: prev && prev.until > Date.now() && !req.body?.restart ? prev.until : Date.now() + mins * 60000 });
    seenSpots.set(id, { lat: spot.lat, lng: spot.lng, accuracy: spot.accuracy ?? 0, at: Date.now() });
    saveSeenSoon();
    broadcastRealtimeSync({
      type: 'tracking',
      orderId: id,
      targetCustomerNumbers: [String(session.customerNumber)]
    });
    return res.json({ ok: true, until: custSpots.get(id)!.until });
  });
  app.delete('/api/orders/:id/share-location', (req: any, res: any) => {
    const session = requireCustomerAccountSession(req, res);
    if (!session) return;
    const id = String(req.params.id);
    const o = (shared.orders || []).find((x: any) => String(x.id) === id && x.customerNumber === session.customerNumber);
    if (!o) return res.status(404).json({ ok: false, error: 'Order not found.' });
    custSpots.delete(id);
    broadcastRealtimeSync({
      type: 'tracking',
      orderId: id,
      targetCustomerNumbers: [String(session.customerNumber)]
    });
    return res.json({ ok: true });
  });
  // The customer sees the rider of THEIR order only, only while it is out for delivery.
  app.get('/api/orders/:id/track', (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = requireCustomerAccountSession(req, res, 'Sign in to follow your delivery.');
    if (!session) return;
    const o = (shared.orders || []).find((x: any) => String(x.id) === String(req.params.id) && x.customerNumber === session.customerNumber);
    if (!o) return res.status(404).json({ ok: false, error: 'Order not found.' });
    const l = liveFor(o);
    const fresh = Boolean(l && Date.now() - l.at <= LIVE_FRESH_MS);
    return res.json({ ok: true, status: String(o.status || ''), live: fresh, lat: l?.lat ?? null, lng: l?.lng ?? null, ageSeconds: l ? Math.round((Date.now() - l.at) / 1000) : null, destination: cleanPin(o.pin) ? { lat: cleanPin(o.pin)!.lat, lng: cleanPin(o.pin)!.lng } : null });
  });
  const orderProofHandler = async (req: express.Request, res: express.Response) => {
    const id = String(req.params.id);
    const o = visibleOrders().find((x: any) => String(x.id) === id);
    if (!o) return res.status(404).json({ ok: false, error: 'Order not found. Refresh the list.' });
    if (o.status !== 'out_for_delivery' && o.status !== 'completed') return res.status(409).json({ ok: false, error: 'A signature can only be saved for an order that is on the way or delivered.' });
    const image = String(req.body?.image ?? '');
    if (!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)) return res.status(400).json({ ok: false, error: 'The signature must be a PNG picture.' });
    if (image.length > PROOF_MAX_CHARS) return res.status(413).json({ ok: false, error: 'The signature picture is too big.' });
    const head = Buffer.from(image.slice('data:image/png;base64,'.length, 'data:image/png;base64,'.length + 16), 'base64');
    if (head.length < 4 || head[0] !== 0x89 || head[1] !== 0x50 || head[2] !== 0x4e || head[3] !== 0x47) return res.status(400).json({ ok: false, error: 'The signature must be a PNG picture.' });
    const proof = { at: new Date().toISOString(), by: cleanManagerName(req.body?.by) || 'A manager', image };
    try {
      await fs.promises.mkdir(PROOF_DIR, { recursive: true });
      const file = proofFile(id);
      await fs.promises.writeFile(file + '.tmp', JSON.stringify(proof));
      await fs.promises.rename(file + '.tmp', file);
      pruneProofs();
    } catch { return res.status(500).json({ ok: false, error: 'The shop could not save the signature.' }); }
    orderProofs.set(id, proof);
    if (isSupabaseConfigured()) {
      try {
        await saveOrderProofToSupabase(id, proof);
      } catch (e) {
        console.error('[supabase] saveOrderProof failed:', sanitizeErr(e));
        return res.status(500).json({ ok: false, error: 'The shop could not save the signature.' });
      }
    }
    return res.json({ ok: true });
  };
  app.post('/api/v1/integration/orders/:id/proof', requireRole('owner', 'service'), orderProofHandler);
  app.get('/api/v1/integration/orders/:id/proof', requireRole('owner', 'service'), (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = String(req.params.id);
    const cached = orderProofs.get(id);
    if (cached) {
      return res.json({ ok: true, at: String(cached.at || ''), by: String(cached.by || ''), image: String(cached.image || '') });
    }
    try {
      const j = JSON.parse(fs.readFileSync(proofFile(id), 'utf8'));
      return res.json({ ok: true, at: String(j.at || ''), by: String(j.by || ''), image: String(j.image || '') });
    } catch { return res.status(404).json({ ok: false, error: 'No signature was saved for this order.' }); }
  });

  app.get('/api/v1/integration/orders/:id/notes', requireRole('owner', 'service'), (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = String(req.params.id || '');
    const all = loadAppNotes();
    const list = !UNSAFE_NOTE_KEYS.has(id) && Object.hasOwn(all, id) && Array.isArray(all[id]) ? all[id] : [];
    return res.json({ ok: true, notes: list.slice().reverse() });
  });
  app.post('/api/v1/integration/orders/:id/notes', requireRole('owner', 'service'), (req: any, res: any) => {
    const id = String(req.params.id || '');
    if (!id || UNSAFE_NOTE_KEYS.has(id)) return res.status(400).json({ ok: false, error: 'Invalid order ID.' });
    const o = visibleOrders().find((x: any) => String(x.id) === id);
    if (!o) return res.status(404).json({ ok: false, error: 'Order not found. Refresh the list.' });
    const text = String(req.body?.text ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
    if (!text) return res.status(400).json({ ok: false, error: 'Type a note first.' });
    if (text.length > 300) return res.status(400).json({ ok: false, error: 'The note is too long (300 letters at most).' });
    const all = loadAppNotes(); const list = Object.hasOwn(all, id) ? all[id] : (all[id] = []);
    list.push({ at: new Date().toISOString(), by: cleanManagerName(req.body?.by) || 'A manager', text });
    if (list.length > 20) list.splice(0, list.length - 20);
    saveAppNotes();
    return res.json({ ok: true, notes: list.slice().reverse(), order: orderRow(o) });
  });

  // A short message from the shop to the customer of one order. It lands in the customer's inbox like the accepted / delivered messages.
  app.post('/api/v1/integration/orders/:id/message', requireRole('owner', 'service'), (req: any, res: any) => {
    const o: any = visibleOrders().find((x: any) => String(x.id) === String(req.params.id));
    if (!o) return res.status(404).json({ ok: false, error: 'Order not found. Refresh the list.' });
    if (!o.customerNumber) return res.status(409).json({ ok: false, error: 'This order has no customer account to message. Call them instead.' });
    const text = String(req.body?.text ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
    if (!text) return res.status(400).json({ ok: false, error: 'Type a message first.' });
    if (text.length > 300) return res.status(400).json({ ok: false, error: 'The message is too long (300 letters at most).' });
    const shop = String(shared.settings?.shopName || 'the shop');
    const stored = storeCustomerMessage({ customerNumber: String(o.customerNumber), key: `staff:${o.id}:${Date.now()}:${crypto.randomBytes(3).toString('hex')}`, kind: 'accepted', title: `Order #${Number(o.orderNumber) || ''}: a message from ${shop}`.slice(0, 120), text, orderIds: [String(o.id)] });
    if (!stored) return res.status(500).json({ ok: false, error: 'Could not send the message. Try again.' });
    recordAppActivity({ at: new Date().toISOString(), by: cleanManagerName(req.body?.by) || 'A manager', action: 'message', orderId: String(o.id), orderNumber: Number(o.orderNumber) || 0, customerName: String(o.customerName || ''), district: String(o.district || '') });
    return res.json({ ok: true });
  });

  // How the day went (Nepal time): what each manager did today, so a manager sees their own work and the owner sees the team's.
  app.get('/api/v1/integration/day-summary', requireRole('owner', 'service'), (_req: any, res: any) => {
    const today = nepalDay(new Date());
    const per = new Map<string, { by: string; accept: number; reject: number; out_for_delivery: number; completed: number; returned: number; message: number; cash: number }>();
    for (const e of loadAppActivity()) {
      const d = new Date(e.at); if (isNaN(d.getTime()) || nepalDay(d) !== today) continue;
      const k = e.by.toLowerCase(); const r = per.get(k) || { by: e.by, accept: 0, reject: 0, out_for_delivery: 0, completed: 0, returned: 0, message: 0, cash: 0 };
      if (e.action in r) (r as any)[e.action]++;
      if (e.action === 'completed') r.cash += Number(e.total) || 0;
      per.set(k, r);
    }
    const managers = [...per.values()].sort((a, b) => (b.completed + b.accept + b.out_for_delivery) - (a.completed + a.accept + a.out_for_delivery));
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, date: today, managers });
  });

  // One move on one order. It goes through the SAME code as the website (price lock on accepting, customer message, delivery sale record, manager rules).
  const orderActionHandler = async (req: express.Request, res: express.Response) => {
    const o: any = (shared.orders || []).find((x: any) => x.id === String(req.params.id));
    if (!o) return res.status(404).json({ ok: false, error: 'That order was not found.' });
    const action = String(req.body?.action || '');
    const status = ACTION_TO_STATUS[action];
    if (!status) return res.status(400).json({ ok: false, error: 'Unknown action.' });
    if (!orderActionsFor(o).includes(action)) return res.status(409).json({ ok: false, error: 'This order was already moved on (another manager may have done it). Refresh the list.', order: orderRow(o) });
    const patch: any = action === 'packing' ? { id: o.id, packingAt: new Date().toISOString() } : { id: o.id, status };
    if (action === 'out_for_delivery') {
      // The customer gets this number in their message and can call it, so it must be a real phone number (not a name).
      const phone = String(req.body?.rider ?? '').replace(/[\s()-]/g, '');
      if (!/^\+?\d{7,15}$/.test(phone)) return res.status(400).json({ ok: false, error: "Type the delivery person's phone number (7 to 15 digits)." });
      patch.assignedRider = phone;
      const dId = String(req.body?.driverId ?? '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40);
      if (dId && driverStore.byId(dId)) { patch.driverId = dId; patch.assignedDriverId = ''; }
    }
    let inner: { status: number; body: any } = { status: 200, body: null };
    const fakeRes: any = { status(c: number) { inner.status = c; return fakeRes; }, json(b: any) { inner.body = b; return fakeRes; }, setHeader() { return fakeRes; }, set() { return fakeRes; } };
    const fakeReq: any = Object.create(req);
    fakeReq.body = { orders: [patch] };
    await postOrdersHandler(fakeReq, fakeRes);
    if (inner.status >= 400 || !inner.body?.ok) return res.status(inner.status >= 400 ? inner.status : 500).json({ ok: false, error: inner.body?.error || 'The shop could not save that change. Please try again.' });
    const after: any = (shared.orders || []).find((x: any) => x.id === o.id);
    if (!after || after.status !== status || (action === 'packing' && !after.packingAt)) return res.status(409).json({ ok: false, error: 'The shop did not allow that move. Refresh the list.', order: after ? orderRow(after) : undefined });
    recordAppActivity({ at: new Date().toISOString(), by: cleanManagerName(req.body?.by) || 'A manager', action, orderId: String(after.id), orderNumber: Number(after.orderNumber) || 0, customerName: String(after.customerName || ''), district: String(after.district || ''), total: Number(after.totalPrice) || 0 });
    broadcastRealtimeSync({
      ov: shared.ov,
      type: 'orders',
      ...(after.customerNumber ? { targetCustomerNumbers: [String(after.customerNumber)] } : { staffOnly: true })
    }); // so staff and the affected customer reload without leaking activity to unrelated shoppers
    return res.json({ ok: true, order: orderRow(after) });
  };
  app.post('/api/v1/integration/orders/:id/action', requireRole('owner', 'service'), orderActionHandler);

  // ---- What a driver sees and does (the key is checked on every request; see /api/v1/driver/login) ----
  const dnorm = (v: any) => String(v ?? '').trim().toLowerCase();
  const phoneTail = (v: any) => String(v ?? '').replace(/\D/g, '').slice(-10);
  /** The driver an on-the-way order belongs to: the one who took it, or the one whose phone the manager typed when sending it out. */
  const driverOwns = (o: any, d: { id: string; phone: string }) => String(o.driverId || '') === d.id || (!o.driverId && phoneTail(o.assignedRider).length >= 7 && phoneTail(o.assignedRider) === phoneTail(d.phone));
  /** A packing order waits for any driver of its district, unless a manager picked one driver for it. */
  const driverMayTake = (o: any, d: { id: string; districts: string[] }) =>
    o.status === 'accepted' && Boolean(o.packingAt) && (!o.assignedDriverId || o.assignedDriverId === d.id) && d.districts.some((x) => dnorm(x) === dnorm(o.district));
  const driverRowFor = (o: any, d: { id: string; phone: string; districts: string[] }) => {
    const r = orderRow(o);
    return {
      id: r.id, orderNumber: r.orderNumber, step: o.status === 'completed' ? 'done' : o.status === 'out_for_delivery' ? 'on_the_way' : 'packing', status: r.status,
      customerName: r.customerName, phone: r.phone, address: r.address, district: r.district, items: r.items,
      totalPrice: r.totalPrice, deliveryCharge: r.deliveryCharge, toPay: r.toPay, createdAt: r.createdAt, packingAt: r.packingAt,
      track: o.status === 'out_for_delivery' ? trackingFor(o, 'driver') : null,
      pinLat: r.pinLat, pinLng: r.pinLng, custLat: r.custLat, custLng: r.custLng, custLiveAt: r.custLiveAt, custSeenLat: r.custSeenLat, custSeenLng: r.custSeenLng, custSeenAt: r.custSeenAt, hasProof: r.hasProof,
      actions: o.status === 'accepted' && driverMayTake(o, d) ? ['out_for_delivery'] : o.status === 'out_for_delivery' && driverOwns(o, d) ? ['completed'] : [],
    };
  };
  app.get('/api/v1/driver/orders', (req: any, res: any) => {
    const d = driverFrom(req, res); if (!d) return;
    const rows = visibleOrders()
      .filter((o: any) => driverMayTake(o, d) || ((o.status === 'out_for_delivery' || o.status === 'completed') && driverOwns(o, d)))
      .map((o: any) => driverRowFor(o, d))
      .sort((a: any, b: any) => (a.step === b.step ? (a.orderNumber < b.orderNumber ? 1 : -1) : a.step === 'on_the_way' ? -1 : b.step === 'on_the_way' ? 1 : a.step === 'packing' ? -1 : 1));
    const counts = { packing: rows.filter((r: any) => r.step === 'packing').length, onTheWay: rows.filter((r: any) => r.step === 'on_the_way').length, done: rows.filter((r: any) => r.step === 'done').length };
    return res.json({ ok: true, driver: { id: d.id, name: d.name, phone: d.phone, districts: d.districts }, counts, orders: rows });
  });
  /** Runs one of the shop's own order handlers as this driver (a short-lived manager-level session that exists only inside this request). */
  const asDriver = (d: any, req: express.Request, res: express.Response, handler: (rq: express.Request, rs: express.Response) => any, bodyExtra: Record<string, any>) => {
    (req as any).__injectedSession = { token: 'driver:' + d.id, role: 'service', userId: 'driver:' + d.name, createdAt: Date.now(), expiresAt: Date.now() + 60_000 };
    req.body = { ...(req.body || {}), ...bodyExtra, by: (cleanManagerName(d.name) + ' - driver').slice(0, 30) };
    const wrapped: any = Object.create(res);
    wrapped.json = (b: any) => {
      if (b && b.order && typeof b.order === 'object') { const o = (shared.orders || []).find((x: any) => String(x.id) === String(b.order.id)); b = { ...b, order: o ? driverRowFor(o, d) : undefined }; }
      return res.json(b);
    };
    wrapped.status = (c: number) => { res.status(c); return wrapped; };
    return handler(req, wrapped);
  };
  app.post('/api/v1/driver/orders/:id/action', async (req: any, res: any) => {
    const d = driverFrom(req, res); if (!d) return;
    const o: any = (shared.orders || []).find((x: any) => String(x.id) === String(req.params.id));
    const action = String(req.body?.action || '');
    if (!o || !['out_for_delivery', 'completed'].includes(action)) return res.status(o ? 400 : 404).json({ ok: false, error: o ? 'Unknown action.' : 'That order was not found.' });
    const mine = action === 'out_for_delivery' ? driverMayTake(o, d) : o.status === 'out_for_delivery' && driverOwns(o, d);
    if (!mine) return res.status(409).json({ ok: false, error: 'This order is not yours any more (it may have moved on or been given to another driver). Refresh the list.' });
    return await asDriver(d, req, res, orderActionHandler, { action, rider: d.phone, driverId: d.id });
  });
  const driverOwnsOrder = (d: any, req: express.Request, res: express.Response, statuses: string[]) => {
    const o: any = (shared.orders || []).find((x: any) => String(x.id) === String(req.params.id));
    if (!o || !statuses.includes(o.status) || !driverOwns(o, d)) { res.status(o ? 409 : 404).json({ ok: false, stop: true, error: 'This order is not on your list.' }); return null; }
    return o;
  };
  app.post('/api/v1/driver/orders/:id/track', (req: any, res: any) => { const d = driverFrom(req, res); if (!d) return; if (!driverOwnsOrder(d, req, res, ['out_for_delivery'])) return; return asDriver(d, req, res, orderTrackHandler, {}); });
  app.delete('/api/v1/driver/orders/:id/track', (req: any, res: any) => { const d = driverFrom(req, res); if (!d) return; if (!driverOwnsOrder(d, req, res, ['out_for_delivery', 'completed'])) return; return asDriver(d, req, res, orderTrackStopHandler, {}); });
  // ---- The tracking engine: ONE answer per order for the customer, the driver and the manager (see src/server/tracking.ts) ----
  // The road is asked from a routing service by the server only (ORS_API_KEY recommended), cached per order, and shared with everybody.
  const routeBook = new RouteBook(providerFromEnv(process.env as any, ((url: string, init?: any) => fetch(url, init)) as any));
  const trackingFor = (o: any, audience: Audience) => {
    const id = String(o.id);
    const now = Date.now();
    const live = liveFor(o);
    const cl = custLiveFor(o);
    const seen = seenFor(o);
    const input: TrackInput = {
      orderId: id, status: String(o.status || ''), now,
      rider: live ? { lat: live.lat, lng: live.lng, accuracy: live.accuracy, at: live.at } : null,
      customerLive: cl ? { lat: cl.lat, lng: cl.lng, accuracy: cl.accuracy, at: cl.at } : null,
      customerSeen: seen ? { lat: seen.lat, lng: seen.lng, accuracy: seen.accuracy, at: seen.at } : null,
      pin: cleanPin(o.pin) ? { lat: cleanPin(o.pin)!.lat, lng: cleanPin(o.pin)!.lng } : null,
    };
    if (o.status !== 'out_for_delivery') routeBook.forget(id);
    else if (input.rider && now - input.rider.at <= 2 * 60 * 1000) {
      const c = pickCustomer(input, now);
      if (c) routeBook.touch(id, { lat: input.rider.lat, lng: input.rider.lng }, { lat: c.lat, lng: c.lng }, now);
    }
    return buildTracking(input, audience, routeBook.get(id));
  };
  app.get('/api/orders/:id/tracking', (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = requireCustomerAccountSession(req, res, 'Sign in to follow your delivery.');
    if (!session) return;
    const o = (shared.orders || []).find((x: any) => String(x.id) === String(req.params.id) && x.customerNumber === session.customerNumber);
    if (!o) return res.status(404).json({ ok: false, error: 'Order not found.' });
    return res.json(trackingFor(o, 'customer'));
  });
  app.get('/api/v1/integration/orders/:id/tracking', requireRole('owner', 'service'), (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const o = visibleOrders().find((x: any) => String(x.id) === String(req.params.id));
    if (!o) return res.status(404).json({ ok: false, error: 'Order not found. Refresh the list.' });
    return res.json(trackingFor(o, 'manager'));
  });
  app.get('/api/v1/driver/orders/:id/tracking', (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const d = driverFrom(req, res); if (!d) return;
    const o: any = (shared.orders || []).find((x: any) => String(x.id) === String(req.params.id));
    if (!o || !(driverOwns(o, d) || driverMayTake(o, d))) return res.status(404).json({ ok: false, error: 'That order is not on your list.' });
    return res.json(trackingFor(o, 'driver'));
  });
  // The driver asks the customer to share their live location: a message in the customer's order box, a push notification, and a prompt on the order.
  const locAsks = new Map<string, { at: number; by: string }>();
  const LOC_ASK_COOLDOWN_MS = 60 * 1000;
  const LOC_ASK_LIFE_MS = 45 * 60 * 1000;
  const locAskFor = (o: any) => {
    const a = o ? locAsks.get(String(o.id)) : undefined;
    if (!a) return null;
    if (ORDER_FINAL.has(String(o.status)) || Date.now() - a.at > LOC_ASK_LIFE_MS || custLiveFor(o)) { locAsks.delete(String(o.id)); return null; }
    return a;
  };
  app.post('/api/v1/driver/orders/:id/ask-location', (req: any, res: any) => {
    const d = driverFrom(req, res); if (!d) return;
    const o: any = (shared.orders || []).find((x: any) => String(x.id) === String(req.params.id));
    if (!o) return res.status(404).json({ ok: false, error: 'That order was not found.' });
    const mine = (o.status === 'out_for_delivery' && driverOwns(o, d)) || driverMayTake(o, d);
    if (!mine) return res.status(409).json({ ok: false, error: 'This order is not on your list.' });
    if (!o.customerNumber) return res.status(409).json({ ok: false, error: 'This customer has no account to ask. Call them instead.' });
    if (custLiveFor(o)) return res.json({ ok: true, already: true });
    const prev = locAsks.get(String(o.id));
    if (prev && Date.now() - prev.at < LOC_ASK_COOLDOWN_MS) return res.status(429).json({ ok: false, error: 'Already asked a moment ago. Wait a minute, or call the customer.' });
    locAsks.set(String(o.id), { at: Date.now(), by: String(d.name || 'The delivery boy') });
    const shop = String(shared.settings?.shopName || 'the shop');
    const title = `Your order #${Number(o.orderNumber) || ''}: share your location 📍`;
    const text = `${shop}'s delivery person asks you to share your live location, so they find your door fast. Open this order and tap "Share my location".`;
    try {
      storeCustomerMessage({ customerNumber: String(o.customerNumber), key: `locate:${o.id}:${Date.now()}`, kind: 'accepted', title, text, orderIds: [String(o.id)] });
    } catch (err) { console.warn('[messages] could not store location request:', (err as any)?.message || err); }
    sendCustomerDirectPush({ customerNumber: String(o.customerNumber), title, body: 'Tap to share it.', tag: `locate:${o.id}`, url: `/?locate=${encodeURIComponent(String(o.id))}` }).catch(() => undefined);
    broadcastRealtimeSync({
      ov: shared.ov,
      type: 'orders',
      ...(o.customerNumber ? { targetCustomerNumbers: [String(o.customerNumber)] } : { staffOnly: true })
    });
    return res.json({ ok: true });
  });
  // The customer's order box asks whether the delivery person is waiting for their location (only their own order).
  app.get('/api/orders/:id/location-ask', (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = requireCustomerAccountSession(req, res);
    if (!session) return;
    const o: any = (shared.orders || []).find((x: any) => String(x.id) === String(req.params.id) && x.customerNumber === session.customerNumber);
    if (!o) return res.status(404).json({ ok: false, error: 'Order not found.' });
    const a = locAskFor(o);
    return res.json({ ok: true, asked: !!a, by: a?.by || '' });
  });
  app.post('/api/v1/driver/orders/:id/proof', async (req: any, res: any) => { const d = driverFrom(req, res); if (!d) return; if (!driverOwnsOrder(d, req, res, ['out_for_delivery', 'completed'])) return; return await asDriver(d, req, res, orderProofHandler, {}); });
  // A manager gives an order to one particular driver (a packing order only that driver then sees; an on-the-way order moves to that driver), or frees it again.
  app.post('/api/v1/integration/orders/:id/assign-driver', requireRole('owner', 'service'), async (req: any, res: any) => {
    const o: any = (shared.orders || []).find((x: any) => String(x.id) === String(req.params.id));
    if (!o) return res.status(404).json({ ok: false, error: 'That order was not found.' });
    const wantId = req.body?.driverId === null || req.body?.driverId === '' ? '' : String(req.body?.driverId ?? '');
    const dr = wantId ? driverStore.byId(wantId) : null;
    if (wantId && !dr) return res.status(404).json({ ok: false, error: 'That driver was not found or the key was cancelled.' });
    const packing = o.status === 'accepted' && Boolean(o.packingAt);
    if (!packing && o.status !== 'out_for_delivery') return res.status(409).json({ ok: false, error: 'Only an order that is being packed or is on the way can be given to a driver.' });
    const patch: any = { id: o.id };
    if (packing) patch.assignedDriverId = wantId;
    else { if (!dr) return res.status(400).json({ ok: false, error: 'An order that is on the way must be given to a driver.' }); patch.driverId = dr.id; patch.assignedRider = dr.phone; }
    let inner: { status: number; body: any } = { status: 200, body: null };
    const fakeRes: any = { status(c: number) { inner.status = c; return fakeRes; }, json(b: any) { inner.body = b; return fakeRes; }, setHeader() { return fakeRes; }, set() { return fakeRes; } };
    const fakeReq: any = Object.create(req);
    fakeReq.body = { orders: [patch] };
    await postOrdersHandler(fakeReq, fakeRes);
    if (inner.status >= 400 || !inner.body?.ok) return res.status(500).json({ ok: false, error: 'The shop could not save that change. Please try again.' });
    if (!packing) liveSpots.delete(String(o.id)); // the old driver's position is not the new driver's
    const after: any = (shared.orders || []).find((x: any) => String(x.id) === String(o.id));
    return res.json({ ok: true, order: after ? orderRow(after) : undefined });
  });

  // Owner Hub customers list for an app: read-only, searchable, never any password or login detail.
  app.get('/api/v1/integration/customers', requireRole('owner'), (req: any, res: any) => {
    prunePresence();
    const q = String(req.query.q || '').trim().toLowerCase().slice(0, 80);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '30'), 10) || 30));
    const offset = Math.max(0, parseInt(String(req.query.offset || '0'), 10) || 0);
    const orderCount = new Map<string, number>();
    for (const o of shared.orders || []) { const n = String((o as any).customerNumber || ''); if (n) orderCount.set(n, (orderCount.get(n) || 0) + 1); }
    const all = (shared.customers || []).map((c: any) => ({
      customerNumber: String(c.customerNumber || ''), name: String(c.name || ''), phone: String(c.phone || ''),
      address: [c.district, c.municipality, c.wardNo ? 'Ward ' + c.wardNo : '', c.place].filter((x: any) => x && String(x).trim()).join(', '),
      createdAt: String(c.createdAt || ''), online: presence.has(String(c.customerNumber)), orders: orderCount.get(String(c.customerNumber)) || 0
    }));
    const hit = all.filter((r: any) => !q || r.name.toLowerCase().includes(q) || r.phone.includes(q) || r.customerNumber.toLowerCase().includes(q))
      .sort((a: any, b: any) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, total: hit.length, registered: all.length, online: all.filter((r: any) => r.online).length, offset, limit, customers: hit.slice(offset, offset + limit) });
  });

  // Shop info for an app: only the contact details and the customer-facing texts. Passwords, e-mail recovery and design stay on the website.
  const SHOP_INFO_LIMITS: Record<string, number> = { shopName: 80, location: 200, phone: 40, whatsapp: 40, email: 120, deliveryInfo: 1200, returnPolicy: 1200 };
  const shopInfo = () => { const st: any = shared.settings || {}; const out: Record<string, string> = {}; for (const k of Object.keys(SHOP_INFO_LIMITS)) out[k] = String(st[k] ?? ''); return out; };
  app.get('/api/v1/integration/shop', requireRole('owner'), (_req: any, res: any) => { res.setHeader('Cache-Control', 'no-store'); return res.json({ ok: true, shop: shopInfo() }); });
  app.patch('/api/v1/integration/shop', requireRole('owner'), async (req: any, res: any) => {
    const body = req.body || {};
    const patch: Record<string, string> = {};
    for (const k of Object.keys(SHOP_INFO_LIMITS)) {
      if (body[k] === undefined) continue;
      if (typeof body[k] !== 'string') return res.status(400).json({ ok: false, error: `${k} must be text.` });
      const v = body[k].trim();
      if (v.length > SHOP_INFO_LIMITS[k]) return res.status(400).json({ ok: false, error: `${k} is too long (${SHOP_INFO_LIMITS[k]} characters at most).` });
      if (k === 'shopName' && !v) return res.status(400).json({ ok: false, error: 'The shop name cannot be empty.' });
      patch[k] = v;
    }
    if (Object.keys(patch).length === 0) return res.status(400).json({ ok: false, error: 'Nothing to change.' });
    let inner: { status: number; body: any } = { status: 200, body: null };
    const fakeRes: any = { status(c: number) { inner.status = c; return fakeRes; }, json(b: any) { inner.body = b; return fakeRes; }, setHeader() { return fakeRes; }, set() { return fakeRes; } };
    const fakeReq: any = Object.create(req);
    fakeReq.body = { settings: patch };
    await putSettingsHandler(fakeReq, fakeRes);
    if (inner.status >= 400 || !inner.body?.ok) return res.status(inner.status >= 400 ? inner.status : 500).json({ ok: false, error: inner.body?.error || 'Could not save right now. Please try again.' });
    return res.json({ ok: true, shop: shopInfo() });
  });
}
