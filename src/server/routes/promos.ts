import crypto from 'crypto';
import type express from 'express';
import { itemCategoryId } from '../../data/categories.ts';
import { deliveryFeeOf } from '../../utils/delivery.ts';
import { computePrice } from '../../utils/pricing.ts';
import {
  customerAccountKeysFor,
  evaluatePromo,
  getPromoUsageStatus,
  isPromoExpired,
  normalizePromoCode,
  validatePromoDraft,
  type PromoCode
} from '../../utils/promos.ts';
import { isSupabaseConfigured, sanitizeErr } from '../../db/supabaseAdmin.ts';
import { upsertPromoInSupabase, deletePromoInSupabase } from '../../db/supabaseRepo.ts';

import type { PromoRoutesDeps } from '../routeTypes.ts';
export type { PromoRoutesDeps };

export function registerPromoRoutes(app: any, deps: PromoRoutesDeps): void {
  const { requireRole, requireSignedIn, getSessionFromRequest, shared, flushShared, flushSharedAsync, broadcastRealtimeSync, findCustomerByNumber } = deps;
  const saveDiskAsync = async (): Promise<boolean> =>
    typeof flushSharedAsync === 'function' ? await flushSharedAsync() : Boolean(flushShared());

  const ensurePromos = (): PromoCode[] => {
    if (!Array.isArray(shared.promos)) shared.promos = [];
    return shared.promos;
  };

  const accountKeysForCustomer = (customerNumber: string): string[] => {
    const num = String(customerNumber || '').trim();
    if (!num) return [];
    const acct = typeof findCustomerByNumber === 'function'
      ? findCustomerByNumber(num)
      : (Array.isArray(shared.customers)
        ? shared.customers.find((c: any) => c && String(c.customerNumber || '').trim() === num)
        : null);
    return customerAccountKeysFor(num, acct);
  };

  app.get('/api/promos', requireRole('owner'), (_req: express.Request, res: express.Response) => {
    res.set('Cache-Control', 'no-store').json({
      ok: true,
      pv: Number(shared.pv) || 0,
      promos: ensurePromos()
    });
  });

  app.post('/api/promos', requireRole('owner'), async (req: express.Request, res: express.Response) => {
    const parsed = validatePromoDraft(req.body);
    if (!parsed.ok) {
      return res.status(400).json({ ok: false, error: parsed.error });
    }
    const list = ensurePromos();
    if (list.some((p) => normalizePromoCode(p.code) === parsed.data.code)) {
      return res.status(409).json({ ok: false, error: `Promo code ${parsed.data.code} already exists.` });
    }
    const nowIso = new Date().toISOString();
    const promo: PromoCode = {
      id: `promo-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      ...parsed.data,
      usedCount: 0,
      usedByCustomers: [],
      usedByAccounts: [],
      redemptions: [],
      createdAt: nowIso,
      updatedAt: nowIso
    };
    const prev = [...list];
    const prevPv = Number(shared.pv) || 0;
    shared.promos = [promo, ...list];
    shared.pv = prevPv + 1;
    if (!(await saveDiskAsync())) {
      shared.promos = prev;
      shared.pv = prevPv;
      return res.status(500).json({ ok: false, error: 'Could not save promo code right now. Please try again.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await upsertPromoInSupabase(promo, shared.pv);
      } catch (err) {
        console.warn('[supabase] upsertPromoInSupabase failed:', sanitizeErr(err));
        shared.promos = prev;
        shared.pv = prevPv;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save promo code right now. Please try again.' });
      }
    }
    broadcastRealtimeSync({ type: 'promos' });
    return res.status(201).json({ ok: true, pv: shared.pv, promo });
  });

  app.put('/api/promos/:id', requireRole('owner'), async (req: express.Request, res: express.Response) => {
    const id = String(req.params.id || '').trim();
    const list = ensurePromos();
    const idx = list.findIndex((p) => p.id === id);
    if (idx === -1) {
      return res.status(404).json({ ok: false, error: 'Promo code not found.' });
    }
    const existing = list[idx];
    const body = req.body && typeof req.body === 'object' ? req.body : {};

    // Preserve running expiry when toggling active/paused or editing unrelated fields without changing duration
    const hasDurationInBody = body.durationValue !== undefined || body.durationUnit !== undefined;
    const reqDurationVal = body.durationValue === '' || body.durationValue === null ? 0 : Number(body.durationValue);
    const reqDurationUnit = body.durationUnit || existing.durationUnit || 'days';
    const sameDuration =
      hasDurationInBody &&
      Number.isFinite(reqDurationVal) &&
      reqDurationVal === Number(existing.durationValue || 0) &&
      reqDurationUnit === (existing.durationUnit || 'days');
    const preserveExpiresAt =
      !body.refreshExpiry &&
      ((!hasDurationInBody && body.expiresAt === undefined) ||
        (sameDuration && Boolean(existing.expiresAt) && !isPromoExpired(existing)));

    const draftInput = {
      ...existing,
      ...body,
      ...(hasDurationInBody && (body.durationValue === '' || body.durationValue === null || reqDurationVal === 0)
        ? { durationValue: 0, expiresAt: null }
        : {}),
      ...(preserveExpiresAt ? { preserveExpiresAt: true, expiresAt: existing.expiresAt ?? null } : {})
    };

    const parsed = validatePromoDraft(draftInput);
    if (!parsed.ok) {
      return res.status(400).json({ ok: false, error: parsed.error });
    }
    if (list.some((p, i) => i !== idx && normalizePromoCode(p.code) === parsed.data.code)) {
      return res.status(409).json({ ok: false, error: `Promo code ${parsed.data.code} already exists.` });
    }
    const updated: PromoCode = {
      ...existing,
      ...parsed.data,
      id: existing.id,
      usedCount: Number(existing.usedCount) || 0,
      usedByCustomers: Array.isArray(existing.usedByCustomers) ? existing.usedByCustomers : [],
      usedByAccounts: Array.isArray(existing.usedByAccounts) ? existing.usedByAccounts : [],
      redemptions: Array.isArray(existing.redemptions) ? existing.redemptions : [],
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString()
    };
    const prev = [...list];
    const prevPv = Number(shared.pv) || 0;
    const next = [...list];
    next[idx] = updated;
    shared.promos = next;
    shared.pv = prevPv + 1;
    if (!(await saveDiskAsync())) {
      shared.promos = prev;
      shared.pv = prevPv;
      return res.status(500).json({ ok: false, error: 'Could not save promo code update. Please try again.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await upsertPromoInSupabase(updated, shared.pv);
      } catch (err) {
        console.warn('[supabase] upsertPromoInSupabase update failed:', sanitizeErr(err));
        shared.promos = prev;
        shared.pv = prevPv;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save promo code update. Please try again.' });
      }
    }
    broadcastRealtimeSync({ type: 'promos' });
    return res.json({ ok: true, pv: shared.pv, promo: updated });
  });

  app.delete('/api/promos/:id', requireRole('owner'), async (req: express.Request, res: express.Response) => {
    const id = String(req.params.id || '').trim();
    const list = ensurePromos();
    const idx = list.findIndex((p) => p.id === id);
    if (idx === -1) {
      return res.status(404).json({ ok: false, error: 'Promo code not found.' });
    }
    const prev = [...list];
    const prevPv = Number(shared.pv) || 0;
    shared.promos = list.filter((p) => p.id !== id);
    shared.pv = prevPv + 1;
    if (!(await saveDiskAsync())) {
      shared.promos = prev;
      shared.pv = prevPv;
      return res.status(500).json({ ok: false, error: 'Could not delete promo code. Please try again.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await deletePromoInSupabase(id, shared.pv);
      } catch (err) {
        console.warn('[supabase] deletePromoInSupabase failed:', sanitizeErr(err));
        shared.promos = prev;
        shared.pv = prevPv;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not delete promo code. Please try again.' });
      }
    }
    broadcastRealtimeSync({ type: 'promos' });
    return res.json({ ok: true, pv: shared.pv });
  });

  const customerMissingPin = (session: any): boolean => {
    if (session?.role !== 'customer' || !session?.customerNumber) return false;
    const num = String(session.customerNumber).trim();
    const acct = typeof findCustomerByNumber === 'function'
      ? findCustomerByNumber(num)
      : (Array.isArray(shared.customers)
        ? shared.customers.find((c: any) => c && String(c.customerNumber || '').trim() === num)
        : null);
    return Boolean(acct && !acct.loginPinHash);
  };

  app.get('/api/promos/usage/:code', requireSignedIn, (req: express.Request, res: express.Response) => {
    const session = getSessionFromRequest(req);
    const customerNumber = String(session?.customerNumber || '').trim();
    if (session?.role === 'customer' && !customerNumber) {
      return res.status(401).json({ ok: false, error: 'Please sign in with your customer account first.' });
    }
    if (customerMissingPin(session)) {
      return res.status(403).json({ ok: false, error: 'Please set your login password / PIN first.', reason: 'Please set your login password / PIN first.' });
    }
    const code = normalizePromoCode(req.params?.code);
    if (!code) {
      return res.status(400).json({ ok: false, error: 'Promo code is required.' });
    }
    const promo = ensurePromos().find((p) => normalizePromoCode(p.code) === code) || null;
    const status = getPromoUsageStatus(promo, {
      code,
      customerNumber,
      customerAccountKeys: accountKeysForCustomer(customerNumber),
      orders: Array.isArray(shared.orders) ? shared.orders : []
    });
    return res.set('Cache-Control', 'no-store').json({ ok: true, ...status });
  });

  app.post('/api/promos/check', requireSignedIn, (req: express.Request, res: express.Response) => {
    const session = getSessionFromRequest(req);
    const customerNumber = String(session?.customerNumber || '').trim();
    if (session?.role === 'customer' && !customerNumber) {
      return res.status(401).json({ ok: false, reason: 'Please sign in with your customer account to apply a promo code.' });
    }
    if (customerMissingPin(session)) {
      return res.status(403).json({ ok: false, error: 'Please set your login password / PIN first.', reason: 'Please set your login password / PIN first.' });
    }
    const code = normalizePromoCode(req.body?.code);
    if (!code) {
      return res.status(400).json({ ok: false, reason: 'Please enter a promo code.' });
    }

    const rawItems = Array.isArray(req.body?.items) && req.body.items.length > 0
      ? req.body.items.slice(0, 30)
      : [
          {
            productId: req.body?.productId,
            comboPartId: req.body?.comboPartId,
            quantity: req.body?.quantity
          }
        ];

    const findProduct = (pid: string): { item: any; group: any } | null => {
      for (const g of shared.groups || []) {
        if (!g || g.hidden) continue;
        for (const it of g?.items || []) {
          if (!it || it.hidden) continue;
          if (String(it?.id) === pid) return { item: it, group: g };
        }
      }
      return null;
    };

    const nowMs = Date.now();
    let subtotal = 0;
    let hasSaleItem = false;

    for (const rawLine of rawItems) {
      const productId = String(rawLine?.productId || '').trim();
      const comboPartId = rawLine?.comboPartId ? String(rawLine.comboPartId).trim() : '';
      const quantity = Math.min(99, Math.max(1, Math.floor(Number(rawLine?.quantity) || 1)));
      if (!productId) {
        return res.status(404).json({ ok: false, reason: 'This product is no longer available.' });
      }
      const match = findProduct(productId);
      if (!match) {
        return res.status(404).json({ ok: false, reason: 'This product is no longer available.' });
      }
      let base = Number(match.item.price);
      if (comboPartId && Array.isArray(match.item.comboParts)) {
        const part = match.item.comboParts.find((p: any) => String(p?.id) === comboPartId);
        if (!part) return res.status(404).json({ ok: false, reason: 'Selected combo option was not found.' });
        base = Number(part.price);
      }
      if (!Number.isFinite(base) || base < 0) {
        return res.status(404).json({ ok: false, reason: 'This product is no longer available.' });
      }
      const priced = computePrice(base, itemCategoryId(match.item, match.group), shared.settings as any, nowMs, {
        productId: String(match.item.id),
        subcategory: String(match.item.subcategory || match.group?.subcategory || '')
      });
      subtotal += priced.price * quantity;
      if (priced.onSale) hasSaleItem = true;
    }

    const promo = ensurePromos().find((p) => normalizePromoCode(p.code) === code) || null;
    const result = evaluatePromo({
      promo,
      subtotal,
      hasSaleItem,
      deliveryFee: deliveryFeeOf(shared.settings),
      customerNumber,
      customerAccountKeys: accountKeysForCustomer(customerNumber),
      orders: Array.isArray(shared.orders) ? shared.orders : []
    });

    if (!result.ok) {
      return res.json({
        ok: false,
        reason: result.reason,
        ...(result.alreadyUsed ? { alreadyUsed: true } : {})
      });
    }
    return res.json(result);
  });
}
