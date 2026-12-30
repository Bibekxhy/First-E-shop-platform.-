// Routes moved out of server.ts, unchanged (same paths, same order, same checks). See scripts/test_route_table.mjs.
import { OUT_OF_STOCK_TEXT, restockText, markRead } from '../customerMessages.ts';
import { summaryByProduct, isVerifiedBuyer, summarize as summarizeFeedback, publicReviews, checkInput as checkFeedback, tooMany as tooManyReviews, saveReview, ownerList, setHidden, removeReview } from '../feedback.ts';
import { groupReports } from '../reportGroups.ts';
import { summarizeSales, pruneSalesLedgerBeforeReset } from '../salesLedger.ts';
import { declineForStock, waitingFor } from '../stockHold.ts';
import { applyManualRestock } from '../stockReserve.ts';
import { releasePromoUsage } from '../promoRelease.ts';
import crypto from 'crypto';
import express from 'express';
import { isSupabaseConfigured, sanitizeErr } from '../../db/supabaseAdmin.ts';
import {
  rpcMarkOutOfStock,
  syncOrderPartialStockAdjustments,
  rpcRestockOrders,
  setProductStockInSupabase,
  saveSettingsAndVersionsToSupabase,
  markCustomerMessagesReadInSupabase,
  syncReportsInSupabase,
  upsertFeedbackInSupabase,
  deleteFeedbackInSupabase,
  resetSalesInSupabase
} from '../../db/supabaseRepo.ts';
import { enqueueSupabaseWrite } from '../../db/supabaseWriteQueue.ts';

import type { StockAndReviewRoutesDeps } from '../routeTypes.ts';
export type { StockAndReviewRoutesDeps };

export function registerStockAndReviewRoutes(app: any, deps: StockAndReviewRoutesDeps): void {
  const { getSessionFromRequest, rejectIfBlacklistedSession, requireRole, shared, setProductStock, findProduct, flushShared, flushSharedAsync, broadcastRealtimeSync, storeCustomerMessage, persistShared, purgeExpiredOrders, productExists, pushCustomerNow, productNameOf, findCustomerByNumber } = deps;
  const saveDiskAsync = async (): Promise<boolean> =>
    typeof flushSharedAsync === 'function' ? await flushSharedAsync() : Boolean(flushShared());
  const lookupCustomerByNumber = (num: string) =>
    typeof findCustomerByNumber === 'function'
      ? findCustomerByNumber(num)
      : (shared.customers || []).find((x: any) => x.customerNumber === num) || null;
  // ─────────────────────────────────────────────────
  // Out of stock (manager or owner) and restock
  //  - out of stock: the order is declined with the reason "out_of_stock" (kept in "Stock pending" in the Manager Hub), the product
  //    is marked out of stock so nobody orders it again, and the customer gets the apology in their inbox
  //  - restock: the product is back, every customer waiting for it gets ONE message (with the product code) asking to order again
  // ─────────────────────────────────────────────────
  const STOCK_OPEN_STATUSES = ['pending', 'accepted', 'out_for_delivery']; // never after the order is delivered, cancelled, rejected or returned
  const stockActor = (req: express.Request): string => {
    const s: any = getSessionFromRequest(req);
    return s?.role === 'owner' ? 'owner' : 'manager';
  };

  app.post('/api/stock/out-of-stock', requireRole('owner', 'service'), async (req: any, res: any) => {
    const orderId = String(req.body?.orderId || '');
    const wanted: string[] = Array.isArray(req.body?.productIds) ? req.body.productIds.filter((x: any) => typeof x === 'string').slice(0, 30) : [];
    const order = shared.orders.find((o: any) => o.id === orderId);
    if (!order) return res.status(404).json({ ok: false, error: 'That order was not found.' });
    if (!STOCK_OPEN_STATUSES.includes(order.status)) return res.status(409).json({ ok: false, error: 'This order is already finished, so it cannot be marked out of stock.' });
    const inOrder = new Set((order.items || []).map((it: any) => it.productId));
    const ids = wanted.filter((id, i) => inOrder.has(id) && wanted.indexOf(id) === i);
    if (ids.length === 0) return res.status(400).json({ ok: false, error: 'Choose at least one product of this order.' });
    const nowIso = new Date().toISOString();
    const by = stockActor(req);

    const prevGroups = shared.groups;
    const prevOrders = JSON.parse(JSON.stringify(shared.orders));
    const prevOv = shared.ov;
    const prevGv = shared.gv;
    const prevPromos = JSON.parse(JSON.stringify(shared.promos || []));
    const prevPv = shared.pv;

    for (const id of ids) {
      setProductStock(id, true);
      const prod = findProduct(id);
      if (prod?.autoOutOfStock) delete prod.autoOutOfStock; // Manual OOS stays locked until manually restocked
    }
    // this order AND every other still-pending order for the same product(s) are declined; each customer gets the apology
    const changed = declineForStock(shared.orders, orderId, ids, (id, line) => { const it = findProduct(id) || {}; return { name: String(it.name || line.name || 'Product'), code: String(it.code || '') }; }, by, nowIso);
    // an order declined for stock will never be delivered: the customer gets the promo use back (they are told to order again)
    for (const c of changed) {
      if (!c.partial && c.order?.status === 'rejected') {
        releasePromoUsage(shared, c.order);
        if (c.order.stockReserved) c.order.stockReleased = true; // never auto-restore stock on OOS-declined orders
      } else if (c.partial && c.order?.stockReserved && typeof c.order.stockReserved === 'object' && !c.order.stockReleased) {
        for (const p of c.products || []) {
          if (p?.id) delete c.order.stockReserved[String(p.id)];
        }
        if (Object.keys(c.order.stockReserved).length === 0) {
          delete c.order.stockReserved;
        }
      }
    }
    shared.ov++;
    if (!(await saveDiskAsync())) {
      shared.groups = prevGroups;
      shared.orders = prevOrders;
      shared.ov = prevOv;
      shared.gv = prevGv;
      shared.promos = prevPromos;
      shared.pv = prevPv;
      return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
    }
    if (isSupabaseConfigured()) {
      try {
        const rpcRes = await rpcMarkOutOfStock(orderId, ids, by);
        if (!rpcRes.skipped && !rpcRes.ok) {
          shared.groups = prevGroups;
          shared.orders = prevOrders;
          shared.ov = prevOv;
          shared.gv = prevGv;
          shared.promos = prevPromos;
          shared.pv = prevPv;
          await saveDiskAsync();
          return res.status(409).json({ ok: false, error: rpcRes.error || 'Could not update stock right now.' });
        }
        const partials = changed.filter((c) => c.partial).map((c) => c.order);
        if (partials.length > 0) {
          await syncOrderPartialStockAdjustments(partials);
        }
      } catch (err) {
        console.warn('[supabase] rpcMarkOutOfStock failed:', sanitizeErr(err));
        shared.groups = prevGroups;
        shared.orders = prevOrders;
        shared.ov = prevOv;
        shared.gv = prevGv;
        shared.promos = prevPromos;
        shared.pv = prevPv;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
      }
    }
    const oosCustomerNumbers = [...new Set(changed.map((c) => String(c.order?.customerNumber || '')).filter(Boolean))];
    broadcastRealtimeSync({ ov: shared.ov, type: 'orders', targetCustomerNumbers: oosCustomerNumbers });
    let told = false, alsoDeclined = 0, alsoPartial = 0, alsoTold = 0;
    const primary = changed.find((c) => !c.cascaded) || changed[0];
    for (const c of changed) {
      if (c.cascaded) {
        if (c.partial) alsoPartial++;
        else alsoDeclined++;
      }
      if (!c.order.customerNumber) continue;
      const sent = storeCustomerMessage({
        customerNumber: c.order.customerNumber, key: `oos:${c.order.id}`, kind: 'out_of_stock', title: 'Product out of stock',
        text: OUT_OF_STOCK_TEXT, orderIds: [c.order.id], productCodes: c.products.map((p) => p.code).filter(Boolean)
      });
      if (c.cascaded) { if (sent) alsoTold++; } else told = sent;
    }
    return res.json({
      ok: true,
      ov: shared.ov,
      gv: shared.gv,
      messaged: told,
      alsoDeclined,
      alsoPartial,
      alsoTold,
      partial: Boolean(primary?.partial),
      remainingCount: Number(primary?.remainingActiveCount) || 0,
      ...(primary?.order ? { updatedOrder: primary.order } : {})
    });
  });

  app.post('/api/stock/restock', requireRole('owner', 'service'), async (req: any, res: any) => {
    const productId = String(req.body?.productId || '');
    const rawRestockQty = req.body?.restockQty;
    let parsedRestockQty: number | null = null;
    if (rawRestockQty !== undefined && rawRestockQty !== null && rawRestockQty !== '') {
      const n = Number(rawRestockQty);
      if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > 999) {
        return res.status(400).json({ ok: false, error: 'Restock quantity must be a whole number from 1 to 999 (or leave empty for unlimited stock).' });
      }
      parsedRestockQty = n;
    }
    const nowIso = new Date().toISOString();
    const by = stockActor(req);
    // every declined-for-stock order waiting for this product, whichever customer it belongs to
    const waiting = waitingFor(shared.orders, productId);
    // the product may have been deleted meanwhile: the waiting customers are still told, using the name saved on their order
    const product = findProduct(productId) || (() => { const h = waiting[0]?.stockHold?.products?.find((p: any) => p?.id === productId); return h ? { id: productId, name: h.name, code: h.code } : null; })();
    if (!product) return res.status(404).json({ ok: false, error: 'That product was not found.' });

    const prevOrders = JSON.parse(JSON.stringify(shared.orders));
    const prevOv = shared.ov;
    const prevGv = shared.gv;
    const prevSv = shared.sv;
    const prevGroups = JSON.parse(JSON.stringify(shared.groups));
    const prevSettings = shared.settings ? JSON.parse(JSON.stringify(shared.settings)) : shared.settings;

    const restockRes = applyManualRestock(shared, productId, parsedRestockQty, findProduct);
    if (restockRes.groupsChanged) shared.gv = (Number(shared.gv) || 0) + 1;
    if (restockRes.settingsChanged) shared.sv = (Number(shared.sv) || 0) + 1;

    const byCustomer = new Map<string, any[]>();
    for (const o of waiting) { if (!o.customerNumber) continue; (byCustomer.get(o.customerNumber) || byCustomer.set(o.customerNumber, []).get(o.customerNumber)!).push(o); }
    for (const o of waiting) {
      if (o.stockHold) o.stockHold.restockedAt = nowIso;
      // an order that is still active (only one item was out of stock) has no hold: its flagged item is marked as restocked instead
      for (const it of Array.isArray(o.items) ? o.items : []) if (String(it?.productId) === productId && it.outOfStock && !it.restockedAt) it.restockedAt = nowIso;
      o.updatedAt = nowIso;
      o.serviceNotes = [...(Array.isArray(o.serviceNotes) ? o.serviceNotes : []), `Restocked (${product.code || product.name}) by ${by}: customer informed`];
    }
    if (waiting.length) shared.ov++;
    if (!(await saveDiskAsync())) {
      shared.orders = prevOrders;
      shared.ov = prevOv;
      shared.gv = prevGv;
      shared.sv = prevSv;
      shared.groups = prevGroups;
      shared.settings = prevSettings;
      return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
    }
    if (isSupabaseConfigured()) {
      try {
        const rpcRes = await rpcRestockOrders({ productId, by });
        if (!rpcRes.skipped && !rpcRes.ok) {
          shared.orders = prevOrders;
          shared.ov = prevOv;
          shared.gv = prevGv;
          shared.sv = prevSv;
          shared.groups = prevGroups;
          shared.settings = prevSettings;
          await saveDiskAsync();
          return res.status(500).json({ ok: false, error: rpcRes.error || 'Could not restock right now.' });
        }
        const liveProd = findProduct(productId);
        if (liveProd) {
          await setProductStockInSupabase(
            productId,
            false,
            liveProd.oosCount,
            shared.gv,
            typeof liveProd.stockQty === 'number' ? liveProd.stockQty : null
          );
        }
        if (restockRes.settingsChanged) {
          await saveSettingsAndVersionsToSupabase(shared);
        }
      } catch (err) {
        console.warn('[supabase] rpcRestockOrders failed:', sanitizeErr(err));
        shared.orders = prevOrders;
        shared.ov = prevOv;
        shared.gv = prevGv;
        shared.sv = prevSv;
        shared.groups = prevGroups;
        shared.settings = prevSettings;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
      }
    }
    let customersTold = 0;
    for (const [customerNumber, list] of byCustomer) {
      const t = restockText(shared.settings?.shopName || '', String(product.name || ''), String(product.code || ''));
      if (storeCustomerMessage({ customerNumber, key: `restock:${productId}:${list.map((o) => o.id).sort().join(',')}`, kind: 'restocked', title: t.title, text: t.text, orderIds: list.map((o) => o.id), productCodes: product.code ? [String(product.code)] : [], productIds: [productId] })) customersTold++;
    }
    if (waiting.length) {
      broadcastRealtimeSync({ ov: shared.ov, type: 'orders', targetCustomerNumbers: Array.from(byCustomer.keys()) });
    }
    if (restockRes.groupsChanged || restockRes.settingsChanged) {
      broadcastRealtimeSync({
        ...(restockRes.groupsChanged ? { gv: shared.gv } : {}),
        ...(restockRes.settingsChanged ? { sv: shared.sv } : {}),
        type: restockRes.groupsChanged && restockRes.settingsChanged ? 'sync' : restockRes.groupsChanged ? 'groups' : 'settings'
      });
    }
    return res.json({
      ok: true,
      ov: shared.ov,
      gv: shared.gv,
      sv: shared.sv,
      orders: waiting.length,
      customersTold,
      appliedQty: restockRes.appliedQty
    });
  });

  // Restock by hand: only the chosen waiting orders are restocked (Select all = every waiting order).
  // A product is switched back on only when no other order is still waiting for it.
  app.post('/api/stock/restock-orders', requireRole('owner', 'service'), async (req: any, res: any) => {
    const wanted = new Set((Array.isArray(req.body?.orderIds) ? req.body.orderIds : []).map((x: any) => String(x)).slice(0, 2000));
    const chosen = shared.orders.filter((o: any) => wanted.has(String(o.id)) && o.status === 'rejected' && o.rejectReason === 'out_of_stock' && o.stockHold && !o.stockHold.restockedAt);
    if (chosen.length === 0) return res.status(400).json({ ok: false, error: 'None of the chosen orders is waiting for stock.' });
    const nowIso = new Date().toISOString();
    const by = stockActor(req);

    const prevOrders = JSON.parse(JSON.stringify(shared.orders));
    const prevOv = shared.ov;
    const prevGv = shared.gv;
    const prevSv = shared.sv;
    const prevGroups = JSON.parse(JSON.stringify(shared.groups));
    const prevSettings = shared.settings ? JSON.parse(JSON.stringify(shared.settings)) : shared.settings;

    const touched = new Map<string, { name: string; code: string }>();
    for (const o of chosen) for (const p of o.stockHold.products || []) if (p?.id) touched.set(p.id, { name: String(findProduct(p.id)?.name || p.name || 'Product'), code: String(findProduct(p.id)?.code || p.code || '') });
    for (const o of chosen) { o.stockHold.restockedAt = nowIso; o.updatedAt = nowIso; }
    let productsBack = 0;
    let restockGroupsChanged = false;
    let restockSettingsChanged = false;
    for (const id of touched.keys()) {
      if (waitingFor(shared.orders, id).length === 0 && findProduct(id)?.isOutOfStock) {
        const resRestock = applyManualRestock(shared, id, null, findProduct);
        if (resRestock.groupsChanged) restockGroupsChanged = true;
        if (resRestock.settingsChanged) restockSettingsChanged = true;
        productsBack++;
      }
    }
    if (restockGroupsChanged) shared.gv = (Number(shared.gv) || 0) + 1;
    if (restockSettingsChanged) shared.sv = (Number(shared.sv) || 0) + 1;
    const byCustomer = new Map<string, any[]>();
    for (const o of chosen) { if (!o.customerNumber) continue; (byCustomer.get(o.customerNumber) || byCustomer.set(o.customerNumber, []).get(o.customerNumber)!).push(o); }
    for (const o of chosen) o.serviceNotes = [...(Array.isArray(o.serviceNotes) ? o.serviceNotes : []), `Restocked by ${by}: customer informed`];
    shared.ov++;
    if (!(await saveDiskAsync())) {
      shared.orders = prevOrders;
      shared.ov = prevOv;
      shared.gv = prevGv;
      shared.sv = prevSv;
      shared.groups = prevGroups;
      shared.settings = prevSettings;
      return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
    }
    if (isSupabaseConfigured()) {
      try {
        const rpcRes = await rpcRestockOrders({ orderIds: chosen.map((o: any) => String(o.id)), by });
        if (!rpcRes.skipped && !rpcRes.ok) {
          shared.orders = prevOrders;
          shared.ov = prevOv;
          shared.gv = prevGv;
          shared.sv = prevSv;
          shared.groups = prevGroups;
          shared.settings = prevSettings;
          await saveDiskAsync();
          return res.status(500).json({ ok: false, error: rpcRes.error || 'Could not restock orders right now.' });
        }
        if (restockGroupsChanged) {
          for (const id of touched.keys()) {
            const p = findProduct(id);
            if (p) {
              await setProductStockInSupabase(id, Boolean(p.isOutOfStock), p.oosCount, shared.gv, typeof p.stockQty === 'number' ? p.stockQty : null);
            }
          }
        }
        if (restockSettingsChanged) {
          await saveSettingsAndVersionsToSupabase(shared);
        }
      } catch (err) {
        console.warn('[supabase] rpcRestockOrders failed:', sanitizeErr(err));
        shared.orders = prevOrders;
        shared.ov = prevOv;
        shared.gv = prevGv;
        shared.sv = prevSv;
        shared.groups = prevGroups;
        shared.settings = prevSettings;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
      }
    }
    let customersTold = 0;
    for (const [customerNumber, list] of byCustomer) {
      const pid = list[0].stockHold.products?.[0]?.id;
      const info = touched.get(pid) || { name: 'Your product', code: '' };
      const t = restockText(shared.settings?.shopName || '', info.name, info.code);
      if (storeCustomerMessage({ customerNumber, key: `restock:${pid}:${list.map((o) => o.id).sort().join(',')}`, kind: 'restocked', title: t.title, text: t.text, orderIds: list.map((o) => o.id), productCodes: info.code ? [info.code] : [], productIds: pid ? [pid] : [] })) customersTold++;
    }
    broadcastRealtimeSync({ ov: shared.ov, type: 'orders', targetCustomerNumbers: Array.from(byCustomer.keys()) });
    if (restockGroupsChanged || restockSettingsChanged) {
      broadcastRealtimeSync({
        ...(restockGroupsChanged ? { gv: shared.gv } : {}),
        ...(restockSettingsChanged ? { sv: shared.sv } : {}),
        type: restockGroupsChanged && restockSettingsChanged ? 'sync' : restockGroupsChanged ? 'groups' : 'settings'
      });
    }
    return res.json({ ok: true, ov: shared.ov, gv: shared.gv, sv: shared.sv, orders: chosen.length, customersTold, productsBack });
  });

  // Customer inbox: the signed-in customer marks their own messages as read
  app.post('/api/messages/read', async (req: any, res: any) => {
    if (rejectIfBlacklistedSession?.(req, res)) return;
    const session = getSessionFromRequest(req);
    if (!session || session.role !== 'customer' || !session.customerNumber) return res.status(401).json({ ok: false, error: 'Please sign in.' });
    const acct = lookupCustomerByNumber(session.customerNumber);
    if (acct && !acct.loginPinHash) return res.status(403).json({ ok: false, error: 'Please set your login password / PIN first.' });
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x: any) => typeof x === 'string').slice(0, 100) : [];
    const now = new Date();
    const n = markRead(shared.messages || [], session.customerNumber, ids, now);
    if (n > 0) {
      shared.mv++;
      persistShared();
      if (isSupabaseConfigured()) {
        await markCustomerMessagesReadInSupabase(session.customerNumber, ids, now.toISOString(), shared.mv).catch((err) => {
          console.warn('[supabase] markCustomerMessagesReadInSupabase failed:', sanitizeErr(err));
        });
      }
    }
    return res.json({ ok: true, marked: n, mv: shared.mv });
  });

  // Owner only: money from completed orders that were already deleted (24 h rule), as small lines {id, amount, at}; Total Sales adds them to the live orders
  app.get('/api/sales/ledger', requireRole('owner'), (_req: any, res: any) => {
    purgeExpiredOrders();
    const resetAt = shared.settings?.salesResetAt;
    if (pruneSalesLedgerBeforeReset(shared.salesLedger, resetAt)) {
      persistShared();
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true,
      ledger: shared.salesLedger || [],
      summary: summarizeSales(shared.salesLedger || []),
      salesResetAt: resetAt || null
    });
  });

  // Owner only: reset Total Sales & Sales Insights back to 0 and start counting fresh from this moment
  app.post('/api/sales/reset', requireRole('owner'), async (_req: any, res: any) => {
    const prevLedger = Array.isArray(shared.salesLedger) ? [...shared.salesLedger] : [];
    const prevSettings = shared.settings ? { ...shared.settings } : shared.settings;
    const prevSv = Number(shared.sv) || 0;
    const prevGv = Number(shared.gv) || 0;
    const prevOosCounts = new Map<any, number>();

    const resetAt = new Date().toISOString();
    shared.salesLedger = [];
    shared.settings = { ...(shared.settings || {}), salesResetAt: resetAt };
    shared.sv = prevSv + 1;

    let groupsChanged = false;
    for (const g of shared.groups || []) {
      for (const it of g?.items || []) {
        if (it && Number(it.oosCount) > 0) {
          prevOosCounts.set(it, Number(it.oosCount));
          delete it.oosCount;
          groupsChanged = true;
        }
      }
    }
    if (groupsChanged) {
      shared.gv = prevGv + 1;
    }

    const rollback = () => {
      shared.salesLedger = prevLedger;
      shared.settings = prevSettings;
      shared.sv = prevSv;
      shared.gv = prevGv;
      for (const [it, count] of prevOosCounts) {
        it.oosCount = count;
      }
    };

    if (!(await saveDiskAsync())) {
      rollback();
      return res.status(500).json({ ok: false, error: 'Could not save sales reset right now. Please try again.' });
    }

    if (isSupabaseConfigured()) {
      try {
        await resetSalesInSupabase(shared, groupsChanged);
      } catch (err) {
        console.warn('[supabase] /api/sales/reset sync failed:', sanitizeErr(err));
        rollback();
        persistShared();
        return res.status(500).json({ ok: false, error: 'Could not sync sales reset to cloud storage. Please try again.' });
      }
    }

    broadcastRealtimeSync({
      sv: shared.sv,
      ...(groupsChanged ? { gv: shared.gv } : {}),
      type: groupsChanged ? 'sync' : 'settings'
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, salesResetAt: resetAt, sv: shared.sv, gv: shared.gv });
  });

  // Report a problem: a signed-in customer writes it, only the owner can read it (text and time only, never a name or number)
  const REPORT_MAX = 600, REPORT_KEEP = 200, REPORT_HOURS = Number(process.env.REPORT_TTL_HOURS) > 0 ? Number(process.env.REPORT_TTL_HOURS) : 24, REPORT_PER_HOUR = 5; // reports are deleted by themselves after 24 hours
  const pruneReports = (): boolean => {
    if (!Array.isArray(shared.reports)) { shared.reports = []; return false; }
    const cutoff = Date.now() - REPORT_HOURS * 3600000;
    const kept = shared.reports.filter((r: any) => new Date(r.createdAt).getTime() >= cutoff).slice(-REPORT_KEEP);
    const changed = kept.length !== shared.reports.length;
    shared.reports = kept;
    return changed;
  };
  setInterval(() => {
    try {
      if (pruneReports()) {
        persistShared();
        if (isSupabaseConfigured()) {
          enqueueSupabaseWrite('reports_sync', () => syncReportsInSupabase(shared.reports), { label: 'pruneReportsPeriodic' });
        }
      }
    } catch { /* try again next time */ }
  }, 10 * 60 * 1000).unref?.();
  app.post('/api/reports', async (req: any, res: any) => {
    if (rejectIfBlacklistedSession?.(req, res)) return;
    const session: any = getSessionFromRequest(req);
    if (!session || session.role !== 'customer' || !session.customerNumber) return res.status(401).json({ ok: false, error: 'Please sign in to send a report.' });
    const acct = lookupCustomerByNumber(session.customerNumber);
    if (acct && !acct.loginPinHash) return res.status(403).json({ ok: false, error: 'Please set your login password / PIN first.' });
    const text = String(req.body?.text ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
    if (text.length < 3) return res.status(400).json({ ok: false, error: 'Please write a few words about the problem.' });
    if (text.length > REPORT_MAX) return res.status(400).json({ ok: false, error: `Please keep it under ${REPORT_MAX} letters.` });
    if (!Array.isArray(shared.reports)) shared.reports = [];
    const hourAgo = Date.now() - 3600000;
    if (shared.reports.filter((r: any) => r.by === session.customerNumber && new Date(r.createdAt).getTime() > hourAgo).length >= REPORT_PER_HOUR) return res.status(429).json({ ok: false, error: 'You sent several reports just now. Please try again a little later.' });
    const prevReports = [...shared.reports];
    const nowIso = new Date().toISOString();
    shared.reports.push({ id: 'rep_' + crypto.randomBytes(6).toString('hex'), text, createdAt: nowIso, by: session.customerNumber });
    pruneReports();
    if (!(await saveDiskAsync())) {
      shared.reports = prevReports;
      return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await syncReportsInSupabase(shared.reports);
      } catch (err) {
        console.warn('[supabase] syncReportsInSupabase failed:', sanitizeErr(err));
        shared.reports = prevReports;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
      }
    }
    return res.json({ ok: true });
  });
  app.get('/api/reports', requireRole('owner'), (_req: any, res: any) => {
    if (pruneReports()) {
      persistShared();
      if (isSupabaseConfigured()) {
        enqueueSupabaseWrite('reports_sync', () => syncReportsInSupabase(shared.reports), { label: 'pruneReportsOnRead' });
      }
    }
    // newest first; every report also says which "same problem" group it is in and how many reports are in that group
    const list = groupReports((shared.reports || []).map((r: any) => ({ id: r.id, text: r.text, createdAt: r.createdAt })).reverse());
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, reports: list });
  });


  // Customer feedback: stars + a short comment on a product. Customers write (one review per product, sending again edits it);
  // every signed-in person reads; the owner (or the writer) can delete.
  let feedbackVersion = 0;
  const feedbackSession = (req: express.Request) => getSessionFromRequest(req) as any;
  const verifiedFeedbackCustomerNumber = (session: any): string | undefined => {
    if (session?.role !== 'customer' || !session?.customerNumber) return undefined;
    const acct = lookupCustomerByNumber(String(session.customerNumber));
    return acct && acct.loginPinHash ? String(session.customerNumber) : undefined;
  };
  app.get('/api/feedback/summary', (req: any, res: any) => {
    const session = feedbackSession(req);
    const list = shared.feedback || [];
    const viewerCustomerNumber = verifiedFeedbackCustomerNumber(session);
    let myRatings: Record<string, number> | undefined;
    if (viewerCustomerNumber) {
      myRatings = {};
      for (const f of list) {
        if (f.customerNumber === viewerCustomerNumber) myRatings[f.productId] = f.rating;
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, summary: summaryByProduct(list), ...(myRatings ? { myRatings } : {}) });
  });
  app.get('/api/feedback/:productId', (req: any, res: any) => {
    const session = feedbackSession(req);
    const pid = String(req.params.productId || '').slice(0, 120);
    const list = shared.feedback || [];
    const viewerCustomerNumber = verifiedFeedbackCustomerNumber(session);
    const canReview = Boolean(
      viewerCustomerNumber &&
      (isVerifiedBuyer(shared.orders, viewerCustomerNumber, pid) ||
        list.some((f: any) => f.customerNumber === viewerCustomerNumber && f.productId === pid))
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true,
      canReview,
      summary: summarizeFeedback(list, pid),
      reviews: publicReviews(list, pid, viewerCustomerNumber)
    });
  });
  const reviewWriteHits = new Map<string, number[]>();
  const REVIEW_WRITE_WINDOW_MS = 10 * 60_000;
  const MAX_REVIEW_WRITES_PER_WINDOW = 12;
  const MIN_REVIEW_EDIT_GAP_MS = 5_000;
  const allowReviewWrite = (customerNumber: string, isEdit: boolean): boolean => {
    const now = Date.now();
    const recent = (reviewWriteHits.get(customerNumber) || []).filter((t) => now - t < REVIEW_WRITE_WINDOW_MS);
    if (recent.length >= MAX_REVIEW_WRITES_PER_WINDOW) {
      reviewWriteHits.set(customerNumber, recent);
      return false;
    }
    if (isEdit && recent.length > 0 && now - recent[recent.length - 1] < MIN_REVIEW_EDIT_GAP_MS) {
      reviewWriteHits.set(customerNumber, recent);
      return false;
    }
    recent.push(now);
    reviewWriteHits.set(customerNumber, recent);
    if (reviewWriteHits.size > 5000) {
      for (const [k, list] of reviewWriteHits) {
        if (!list.some((t) => now - t < REVIEW_WRITE_WINDOW_MS)) reviewWriteHits.delete(k);
      }
    }
    return true;
  };
  app.post('/api/feedback', async (req: any, res: any) => {
    if (rejectIfBlacklistedSession?.(req, res)) return;
    const session = feedbackSession(req);
    if (!session || session.role !== 'customer' || !session.customerNumber) return res.status(401).json({ ok: false, error: 'Please sign in as a customer to leave a review.' });
    const acct = lookupCustomerByNumber(session.customerNumber);
    if (acct && !acct.loginPinHash) return res.status(403).json({ ok: false, error: 'Please set your login password / PIN first.' });
    const c = checkFeedback(req.body);
    if (!c.ok) return res.status(400).json({ ok: false, error: c.error });
    if (!productExists(c.productId)) return res.status(404).json({ ok: false, error: 'This product is no longer in the shop.' });
    if (!Array.isArray(shared.feedback)) shared.feedback = [];
    // only a customer whose order with this product was delivered (completed) can review it
    const verified = isVerifiedBuyer(shared.orders, session.customerNumber, c.productId);
    const existing = shared.feedback.find((f: any) => f.customerNumber === session.customerNumber && f.productId === c.productId);
    const had = Boolean(existing);
    if (!verified && !had) return res.status(403).json({ ok: false, error: 'You can review a product after your order with it is delivered.' });  // (a delivered order is kept 7 days; a review already written can still be edited after that)
    if (existing && existing.rating === c.rating && existing.comment === c.comment) {
      return res.json({ ok: true, id: existing.id, canReview: true, summary: summarizeFeedback(shared.feedback, c.productId), reviews: publicReviews(shared.feedback, c.productId, session.customerNumber) });
    }
    if ((!had && tooManyReviews(shared.feedback, session.customerNumber)) || !allowReviewWrite(session.customerNumber, had)) {
      return res.status(429).json({ ok: false, error: 'You sent many reviews just now. Please wait a moment and try again.' });
    }
    const prevFeedback = [...shared.feedback];
    const { review } = saveReview(shared.feedback, { ...c, customerNumber: session.customerNumber, customerName: acct?.name || session.username || '', verified });
    if (!(await saveDiskAsync())) {
      shared.feedback = prevFeedback;
      return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await upsertFeedbackInSupabase(review);
      } catch (err) {
        console.warn('[supabase] upsertFeedbackInSupabase failed:', sanitizeErr(err));
        shared.feedback = prevFeedback;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
      }
    }
    feedbackVersion++;
    broadcastRealtimeSync({ fv: feedbackVersion, type: 'feedback' });
    pushCustomerNow('new review'); // to the cloud copy at once: a restart seconds later must not lose it
    return res.json({ ok: true, id: review.id, canReview: true, summary: summarizeFeedback(shared.feedback, c.productId), reviews: publicReviews(shared.feedback, c.productId, session.customerNumber) });
  });
  // Owner: every review of every product in one list, hide / show a review (delete uses DELETE /api/feedback/:id)
  app.get('/api/owner/feedback', requireRole('owner'), (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, reviews: ownerList(shared.feedback || [], productNameOf) });
  });
  app.post('/api/owner/feedback/:id/hide', requireRole('owner'), async (req: any, res: any) => {
    const hidden = req.body?.hidden !== false; // anything but an explicit false hides it
    const id = String(req.params.id);
    const prevFeedback = Array.isArray(shared.feedback) ? shared.feedback.map((f: any) => ({ ...f })) : [];
    if (!setHidden(shared.feedback || [], id, hidden)) return res.status(404).json({ ok: false, error: 'Review not found.' });
    if (!(await saveDiskAsync())) {
      shared.feedback = prevFeedback;
      return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
    }
    const target = (shared.feedback || []).find((f: any) => f.id === id);
    if (isSupabaseConfigured() && target) {
      try {
        await upsertFeedbackInSupabase(target);
      } catch (err) {
        console.warn('[supabase] upsertFeedbackInSupabase(hide) failed:', sanitizeErr(err));
        shared.feedback = prevFeedback;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
      }
    }
    feedbackVersion++;
    broadcastRealtimeSync({ fv: feedbackVersion, type: 'feedback' });
    pushCustomerNow('review hidden or shown');
    return res.json({ ok: true, reviews: ownerList(shared.feedback || [], productNameOf) });
  });
  app.delete('/api/feedback/:id', async (req: any, res: any) => {
    if (rejectIfBlacklistedSession?.(req, res)) return;
    const session = feedbackSession(req);
    if (!session) return res.status(401).json({ ok: false, error: 'Please sign in.' });
    if (session.role === 'customer' && session.customerNumber) {
      const acct = lookupCustomerByNumber(session.customerNumber);
      if (acct && !acct.loginPinHash) return res.status(403).json({ ok: false, error: 'Please set your login password / PIN first.' });
    }
    const list = shared.feedback || [];
    const id = String(req.params.id);
    const prevFeedback = [...list];
    const pid = list.find((f: any) => f.id === id)?.productId || '';
    if (!removeReview(list, id, { owner: session.role === 'owner', customerNumber: session.role === 'customer' ? session.customerNumber : undefined })) return res.status(404).json({ ok: false, error: 'Review not found.' });
    if (!(await saveDiskAsync())) {
      shared.feedback = prevFeedback;
      return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await deleteFeedbackInSupabase(id);
      } catch (err) {
        console.warn('[supabase] deleteFeedbackInSupabase failed:', sanitizeErr(err));
        shared.feedback = prevFeedback;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save right now. Please try again.' });
      }
    }
    feedbackVersion++;
    broadcastRealtimeSync({ fv: feedbackVersion, type: 'feedback' });
    pushCustomerNow('review deleted');
    return res.json({ ok: true, summary: summarizeFeedback(list, pid), reviews: publicReviews(list, pid, session.role === 'customer' ? session.customerNumber : undefined) });
  });

  // Category Title Removal (Owner Only) — server-tracked 20-second safety countdown
  const categoryRemoveArmed = new Map<string, number>();
  const CATEGORY_REMOVE_REQUIRED_MS = 19500;
  const CATEGORY_REMOVE_WINDOW_MS = 10 * 60 * 1000;
  app.post('/api/categories/verify-remove', requireRole('owner'), (req: any, res: any) => {
    try {
      const { categoryId, action } = req.body || {};
      if (!categoryId || typeof categoryId !== 'string' || !categoryId.trim()) {
        return res.status(400).json({ success: false, error: 'Invalid or missing category ID.' });
      }
      const cleanId = categoryId.trim();
      const session = getSessionFromRequest(req);
      const actorKey = `${session?.token || session?.userId || 'owner'}:${cleanId}`;
      const now = Date.now();

      for (const [k, ts] of categoryRemoveArmed) {
        if (now - ts > CATEGORY_REMOVE_WINDOW_MS) categoryRemoveArmed.delete(k);
      }

      if (action === 'arm') {
        categoryRemoveArmed.set(actorKey, now);
        return res.json({
          success: true,
          armed: true,
          categoryId: cleanId,
          requiredSeconds: 20,
          startedAt: now
        });
      }

      const serverStarted = categoryRemoveArmed.get(actorKey);
      if (!serverStarted) {
        return res.status(403).json({
          success: false,
          error: 'Mandatory 20-second safety countdown was not started on the server. Please restart the removal timer.'
        });
      }

      const elapsedMs = now - serverStarted;
      if (elapsedMs < CATEGORY_REMOVE_REQUIRED_MS) {
        return res.status(403).json({
          success: false,
          error: `Mandatory 20-second safety countdown not satisfied (${(Math.max(0, elapsedMs) / 1000).toFixed(1)}s elapsed).`
        });
      }

      categoryRemoveArmed.delete(actorKey);
      return res.json({
        success: true,
        categoryId: cleanId,
        message: 'Category title removal validated.',
        timestamp: new Date(now).toISOString()
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'Error during category removal.' });
    }
  });

  // Product Deletion (Owner Only)
  app.post('/api/products/verify-delete', requireRole('owner'), (req: any, res: any) => {
    const { productId } = req.body;
    if (!productId || typeof productId !== 'string' || !productId.trim()) {
      return res.status(400).json({ success: false, error: 'Invalid or missing product ID.' });
    }
    return res.json({
      success: true,
      productId: productId.trim(),
      message: 'Product deletion authorized.',
      timestamp: new Date().toISOString()
    });
  });
}
