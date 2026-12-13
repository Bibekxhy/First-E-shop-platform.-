import fs from 'node:fs';
import path from 'node:path';
import {
  applySupabaseSqlViaManagementApi,
  fetchAllRows,
  getSupabaseConfigStatus,
  isSupabaseAccessTokenInvalid,
  isSupabaseConfigured,
  requireSupabaseAdmin,
  sanitizeErr
} from '../supabaseAdmin.ts';
import {
  cleanInt,
  deleteByIds,
  normEmail,
  normPhone,
  sha1,
  toIso,
  upsertBatches
} from './repoUtils.ts';

// ---------------------------------------------------------------------------
// Transactional Order & Inventory RPCs
// ---------------------------------------------------------------------------
let rpcRepairInFlight: Promise<boolean> | null = null;
let lastRpcRepairAttemptAt = 0;

function isRepairableRpcSqlError(error: unknown): boolean {
  const msg = sanitizeErr(error);
  return /gen_random_bytes|FOR UPDATE is not allowed with DISTINCT/i.test(msg);
}

async function maybeRepairOrderRpcs(error: unknown): Promise<boolean> {
  if (!isRepairableRpcSqlError(error)) return false;
  if (!getSupabaseConfigStatus().accessTokenPresent || isSupabaseAccessTokenInvalid()) return false;
  const now = Date.now();
  if (rpcRepairInFlight) return rpcRepairInFlight;
  if (now - lastRpcRepairAttemptAt < 30_000) return false;
  lastRpcRepairAttemptAt = now;

  rpcRepairInFlight = (async () => {
    try {
      const sqlPath = path.resolve(process.cwd(), 'supabase', 'migrations', '003_scalability_optimizations.sql');
      if (!fs.existsSync(sqlPath)) return false;
      const sql = fs.readFileSync(sqlPath, 'utf8');
      const applied = await applySupabaseSqlViaManagementApi(sql);
      if (!applied.ok) {
        console.warn('[supabase] automatic RPC repair failed:', applied.error || 'unknown');
        return false;
      }
      await new Promise((r) => setTimeout(r, 900));
      console.log('[supabase] automatically repaired order RPCs via 003_scalability_optimizations.sql');
      return true;
    } catch (err) {
      console.warn('[supabase] automatic RPC repair threw:', sanitizeErr(err));
      return false;
    } finally {
      rpcRepairInFlight = null;
    }
  })();
  return rpcRepairInFlight;
}

async function callOrderRpcWithSelfHeal(rpcName: string, args: Record<string, any>): Promise<any> {
  const sb = requireSupabaseAdmin();
  let { data, error } = await sb.rpc(rpcName, args);
  if (error && (await maybeRepairOrderRpcs(error))) {
    const retry = await sb.rpc(rpcName, args);
    data = retry.data;
    error = retry.error;
  }
  if (error) throw new Error(`${rpcName} failed: ${sanitizeErr(error)}`);
  return data;
}

export async function rpcPlaceOrder(payload: Record<string, any>): Promise<{
  ok: boolean;
  skipped?: boolean;
  error?: string;
  orderId?: string;
  orderNumber?: number;
  ov?: number;
  pv?: number;
}> {
  if (!isSupabaseConfigured()) return { ok: true, skipped: true };
  const data = await callOrderRpcWithSelfHeal('rpc_place_customer_order', { p_payload: payload });
  return data || { ok: false, error: 'Empty RPC response' };
}

export async function rpcEditOrCancelOrder(payload: Record<string, any>): Promise<{
  ok: boolean;
  skipped?: boolean;
  error?: string;
  ov?: number;
  pv?: number;
}> {
  if (!isSupabaseConfigured()) return { ok: true, skipped: true };
  const data = await callOrderRpcWithSelfHeal('rpc_customer_edit_or_cancel_order', { p_payload: payload });
  return data || { ok: false, error: 'Empty RPC response' };
}

export async function rpcStaffUpdateOrders(updates: any[], actorRole: string, actorId: string): Promise<{
  ok: boolean;
  skipped?: boolean;
  error?: string;
  ov?: number;
  pv?: number;
}> {
  if (!isSupabaseConfigured()) return { ok: true, skipped: true };
  const sb = requireSupabaseAdmin();
  const data = await callOrderRpcWithSelfHeal('rpc_staff_update_orders', {
    p_payload: {
      actorRole,
      actorId,
      nowIso: new Date().toISOString(),
      updates
    }
  });

  // Persist optional tracking.driverId field for driver assignments
  for (const u of updates) {
    if (u?.id && u.tracking !== undefined) {
      await sb.from('orders').update({ tracking: u.tracking }).eq('id', String(u.id));
    }
  }
  return data || { ok: false, error: 'Empty RPC response' };
}

export async function syncRepricedOrdersInSupabase(orders: any[]): Promise<void> {
  if (!isSupabaseConfigured() || !orders.length) return;
  const sb = requireSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const validOrders = orders.filter((o) => Boolean(o?.id));
  const CONCURRENCY = 10;
  for (let idx = 0; idx < validOrders.length; idx += CONCURRENCY) {
    const chunk = validOrders.slice(idx, idx + CONCURRENCY);
    await Promise.all(
      chunk.map(async (o) => {
        const oid = String(o.id);
        await sb.from('orders').update({
          total_price: Math.max(0, cleanInt(o.totalPrice, 0)),
          ...(o.subtotalPrice !== undefined ? { subtotal_price: Math.max(0, cleanInt(o.subtotalPrice, 0)) } : {}),
          updated_at: toIso(o.updatedAt, nowIso)
        }).eq('id', oid);
        const items = Array.isArray(o.items) ? o.items : [];
        await Promise.all(
          items.map((it: any, i: number) =>
            it
              ? sb.from('order_items')
                  .update({ price: Math.max(0, cleanInt(it.price, 0)) })
                  .eq('order_id', oid)
                  .eq('line_index', i)
              : Promise.resolve()
          )
        );
      })
    );
  }
}

export async function rpcMarkOutOfStock(
  orderId: string,
  productIds: string[],
  by = 'manager'
): Promise<{
  ok: boolean;
  skipped?: boolean;
  error?: string;
  affectedOrderIds?: string[];
  gv?: number;
  ov?: number;
  pv?: number;
}> {
  if (!isSupabaseConfigured()) return { ok: true, skipped: true };
  const data = await callOrderRpcWithSelfHeal('rpc_mark_out_of_stock', {
    p_payload: {
      orderId,
      productIds,
      by,
      nowIso: new Date().toISOString()
    }
  });
  return data || { ok: false, error: 'Empty RPC response' };
}

export async function syncOrderPartialStockAdjustments(orders: any[]): Promise<void> {
  if (!isSupabaseConfigured() || !orders.length) return;
  const sb = requireSupabaseAdmin();
  for (const o of orders) {
    if (!o?.id) continue;
    await sb.from('orders').update({
      total_price: Math.max(0, cleanInt(o.totalPrice, 0)),
      service_notes: Array.isArray(o.serviceNotes) ? o.serviceNotes.map(String) : [],
      ...(o.orderToken ? { order_token: String(o.orderToken) } : {}),
      updated_at: toIso(o.updatedAt)
    }).eq('id', String(o.id));
  }
}

export async function rpcRestockOrders(params: {
  productId?: string;
  orderIds?: string[];
  by?: string;
}): Promise<{
  ok: boolean;
  skipped?: boolean;
  error?: string;
  restockedOrderIds?: string[];
  gv?: number;
  ov?: number;
}> {
  if (!isSupabaseConfigured()) return { ok: true, skipped: true };
  const sb = requireSupabaseAdmin();
  const payload: Record<string, any> = {
    by: params.by || 'manager',
    nowIso: new Date().toISOString()
  };
  if (params.productId) {
    payload.productId = params.productId;
  } else if (params.orderIds && params.orderIds.length) {
    payload.orderIds = params.orderIds;
  }
  const { data, error } = await sb.rpc('rpc_restock_orders', { p_payload: payload });
  if (error) throw new Error(`rpc_restock_orders failed: ${sanitizeErr(error)}`);
  return data || { ok: false, error: 'Empty RPC response' };
}

export async function syncOrderItemsRestocked(orderId: string, itemUpdates: Array<{ lineIndex: number; restockedAt: string }>, serviceNotes?: string[]): Promise<void> {
  if (!isSupabaseConfigured() || !orderId) return;
  const sb = requireSupabaseAdmin();
  for (const u of itemUpdates) {
    await sb.from('order_items')
      .update({ restocked_at: u.restockedAt })
      .eq('order_id', orderId)
      .eq('line_index', u.lineIndex);
  }
  if (serviceNotes) {
    await sb.from('orders')
      .update({ service_notes: serviceNotes, updated_at: new Date().toISOString() })
      .eq('id', orderId);
  }
}

export async function rpcSettlePayment(orderIds: string[], payment: Record<string, any>, ov?: number): Promise<{
  ok: boolean;
  skipped?: boolean;
  error?: string;
  ov?: number;
}> {
  if (!isSupabaseConfigured()) return { ok: true, skipped: true };
  const cleanIds = [...new Set((orderIds || []).map((x) => String(x || '').trim()).filter(Boolean))];
  if (!cleanIds.length) return { ok: true };
  const sb = requireSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const { data: batchData, error: batchErr } = await sb.rpc('rpc_settle_payment', {
    p_payload: {
      orderIds: cleanIds,
      orderId: cleanIds.length === 1 ? cleanIds[0] : undefined,
      payment,
      nowIso
    }
  });
  if (batchErr) throw new Error(`rpc_settle_payment failed: ${sanitizeErr(batchErr)}`);
  if (batchData?.ok) {
    return {
      ok: true,
      ...(batchData.ov != null ? { ov: Number(batchData.ov) } : ov !== undefined ? { ov } : {})
    };
  }
  // Legacy DB signature fallback when remote function still expects single orderId only
  if (batchData?.status === 400 && cleanIds.length > 1) {
    let lastOv: number | undefined = ov;
    for (const oid of cleanIds) {
      const { data, error } = await sb.rpc('rpc_settle_payment', {
        p_payload: { orderId: oid, payment, nowIso }
      });
      if (error) throw new Error(`rpc_settle_payment failed: ${sanitizeErr(error)}`);
      if (!data?.ok) return data || { ok: false, error: 'Empty RPC response' };
      if (data.ov != null) lastOv = Number(data.ov);
    }
    return { ok: true, ...(lastOv !== undefined ? { ov: lastOv } : {}) };
  }
  return batchData || { ok: false, error: 'Empty RPC response' };
}

export async function saveOrderPaymentsToSupabase(orders: Array<{ id: string; payment: any; updatedAt?: string }>, ov?: number): Promise<void> {
  if (!isSupabaseConfigured() || !orders.length) return;
  const sb = requireSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const validOrders = orders.filter((o) => Boolean(o?.id));
  const CONCURRENCY = 10;
  for (let i = 0; i < validOrders.length; i += CONCURRENCY) {
    const chunk = validOrders.slice(i, i + CONCURRENCY);
    await Promise.all(
      chunk.map(async (o) => {
        const { error } = await sb.from('orders')
          .update({ payment: o.payment || null, updated_at: o.updatedAt || nowIso })
          .eq('id', String(o.id));
        if (error) throw new Error(`order payment update failed: ${sanitizeErr(error)}`);
      })
    );
  }
  if (ov !== undefined) {
    try {
      await sb.rpc('rpc_sync_runtime_seqs', { p_min_order: 0, p_min_ov: cleanInt(ov, 0), p_min_pv: 0 });
    } catch { /* fallback below */ }
    await sb.from('store_settings').update({ ov: cleanInt(ov, 0), updated_at: nowIso }).eq('id', 1);
  }
}

export async function saveOrderProofToSupabase(orderId: string, proof: { at: string; by: string; image: string }): Promise<void> {
  if (!isSupabaseConfigured() || !orderId) return;
  const sb = requireSupabaseAdmin();
  const { error } = await sb.from('orders').update({ proof }).eq('id', orderId);
  if (error) throw new Error(`order proof update failed: ${sanitizeErr(error)}`);
}

// ---------------------------------------------------------------------------
// Promos, Customers, Blacklist, Favourites
// ---------------------------------------------------------------------------
export async function upsertPromoInSupabase(p: any, pv?: number): Promise<void> {
  if (!isSupabaseConfigured() || !p?.id) return;
  const sb = requireSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const row = {
    id: String(p.id),
    code: String(p.code).trim().toUpperCase(),
    description: p.description ? String(p.description) : null,
    type: p.type === 'fixed' || p.type === 'free_delivery' ? p.type : 'percent',
    value: Number(p.value) || 0,
    min_order_amount: p.minOrderAmount != null ? cleanInt(p.minOrderAmount, 0) : null,
    max_discount_amount: p.maxDiscountAmount != null ? cleanInt(p.maxDiscountAmount, 0) : null,
    allow_with_sale: Boolean(p.allowWithSale),
    one_per_customer: p.onePerCustomer !== false,
    max_uses: p.maxUses != null ? cleanInt(p.maxUses, 1) : null,
    used_count: Math.max(0, cleanInt(p.usedCount, 0)),
    duration_value: p.durationValue != null ? cleanInt(p.durationValue, 0) : null,
    duration_unit: p.durationUnit || null,
    expires_at: p.expiresAt ? toIso(p.expiresAt) : null,
    active: p.active !== false,
    show_in_assistant: p.showInAssistant !== false,
    created_at: toIso(p.createdAt, nowIso),
    updated_at: toIso(p.updatedAt, nowIso)
  };
  const { error } = await sb.from('promo_codes').upsert(row, { onConflict: 'id' });
  if (error) throw new Error(`promo_codes upsert failed: ${sanitizeErr(error)}`);
  if (pv !== undefined) {
    await sb.from('store_settings').update({ pv: cleanInt(pv, 0), updated_at: nowIso }).eq('id', 1);
  }
}

export async function deletePromoInSupabase(promoId: string, pv?: number): Promise<void> {
  if (!isSupabaseConfigured() || !promoId) return;
  const sb = requireSupabaseAdmin();
  const { error } = await sb.from('promo_codes').delete().eq('id', promoId);
  if (error) throw new Error(`promo_codes delete failed: ${sanitizeErr(error)}`);
  if (pv !== undefined) {
    await sb.from('store_settings').update({ pv: cleanInt(pv, 0), updated_at: new Date().toISOString() }).eq('id', 1);
  }
}

export async function upsertCustomerInSupabase(cust: any, opts: { cv?: number; profilePhotoVersion?: number; profilePhotoPath?: string | null } = {}): Promise<void> {
  if (!isSupabaseConfigured() || !cust?.customerNumber) return;
  const sb = requireSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const cNum = String(cust.customerNumber);
  const pNorm = normPhone(cust.phone);
  const eNorm = normEmail(cust.email);
  const row: any = {
    customer_number: cNum,
    username: cust.username ? String(cust.username).trim() : null,
    name: String(cust.name || 'Customer'),
    phone: String(cust.phone || ''),
    phone_norm: pNorm || null,
    email: eNorm || null,
    email_verified: Boolean(cust.emailVerified),
    pass_hash: cust.passHash ? String(cust.passHash) : null,
    login_pin_hash: cust.loginPinHash ? String(cust.loginPinHash) : null,
    district: String(cust.district || ''),
    municipality: String(cust.municipality || ''),
    ward_no: String(cust.wardNo || ''),
    place: cust.place ? String(cust.place) : null,
    pin: cust.pin || null,
    blacklisted: Boolean(cust.blacklisted),
    blacklist_reason: cust.blacklistReason ? String(cust.blacklistReason) : null,
    created_at: toIso(cust.createdAt, nowIso),
    updated_at: toIso(cust.updatedAt, nowIso)
  };
  if (opts.profilePhotoVersion !== undefined) {
    row.profile_photo_version = Math.max(0, cleanInt(opts.profilePhotoVersion, 0));
  }
  if (opts.profilePhotoPath !== undefined) {
    row.profile_photo_path = opts.profilePhotoPath;
  }
  const { error } = await sb.from('customers').upsert(row, { onConflict: 'customer_number' });
  if (error) throw new Error(`customers upsert failed: ${sanitizeErr(error)}`);
  if (opts.cv !== undefined) {
    await sb.from('store_settings').update({ cv: cleanInt(opts.cv, 0), updated_at: nowIso }).eq('id', 1);
  }
}

export async function updateCustomerProfilePhotoMetaInSupabase(customerNumber: string, version: number, storagePath: string | null): Promise<void> {
  if (!isSupabaseConfigured() || !customerNumber) return;
  const sb = requireSupabaseAdmin();
  const { error } = await sb.from('customers')
    .update({
      profile_photo_version: Math.max(0, cleanInt(version, 0)),
      profile_photo_path: storagePath,
      updated_at: new Date().toISOString()
    })
    .eq('customer_number', customerNumber);
  if (error) throw new Error(`customer photo meta update failed: ${sanitizeErr(error)}`);
}

export async function saveBlacklistStateInSupabase(shared: any, updatedCustomers?: any[]): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = requireSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const rows: any[] = [];
  const seen = new Set<string>();

  for (const c of Array.isArray(shared.customers) ? shared.customers : []) {
    if (!c?.blacklisted || !c?.customerNumber) continue;
    const key = `customer|${c.customerNumber}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      id: `bl_${sha1(key).slice(0, 24)}`,
      kind: 'customer',
      normalized_value: String(c.customerNumber),
      raw_value: String(c.customerNumber),
      customer_number: String(c.customerNumber),
      name: String(c.name || ''),
      reason: c.blacklistReason ? String(c.blacklistReason) : null,
      blacklisted_at: toIso(c.blacklistedAt, nowIso)
    });
  }
  for (const bp of Array.isArray(shared.blacklistedPhones) ? shared.blacklistedPhones : []) {
    const k = normPhone(bp?.phone);
    if (!k || seen.has(`phone|${k}`)) continue;
    seen.add(`phone|${k}`);
    rows.push({
      id: `bl_${sha1(`phone|${k}`).slice(0, 24)}`,
      kind: 'phone',
      normalized_value: k,
      raw_value: String(bp.phone || k),
      customer_number: bp.customerNumber ? String(bp.customerNumber) : null,
      name: bp.name ? String(bp.name) : null,
      reason: bp.reason ? String(bp.reason) : null,
      blacklisted_at: toIso(bp.blacklistedAt, nowIso)
    });
  }
  for (const be of Array.isArray(shared.blacklistedEmails) ? shared.blacklistedEmails : []) {
    const k = normEmail(be?.email);
    if (!k || seen.has(`email|${k}`)) continue;
    seen.add(`email|${k}`);
    rows.push({
      id: `bl_${sha1(`email|${k}`).slice(0, 24)}`,
      kind: 'email',
      normalized_value: k,
      raw_value: String(be.email || k),
      customer_number: be.customerNumber ? String(be.customerNumber) : null,
      name: be.name ? String(be.name) : null,
      reason: be.reason ? String(be.reason) : null,
      blacklisted_at: toIso(be.blacklistedAt, nowIso)
    });
  }

  const existing = await fetchAllRows('blacklisted_identities', 'id');
  const desired = new Set(rows.map((r) => r.id));
  const stale = existing.map((r: any) => String(r.id)).filter((id) => !desired.has(id));
  await deleteByIds('blacklisted_identities', 'id', stale);
  await upsertBatches('blacklisted_identities', rows, 'id');

  for (const c of updatedCustomers || []) {
    await upsertCustomerInSupabase(c);
  }
  if (shared.cv !== undefined) {
    await sb.from('store_settings').update({ cv: cleanInt(shared.cv, 0), updated_at: nowIso }).eq('id', 1);
  }
}

export async function syncCustomerFavouritesInSupabase(customerNumber: string, productIds: string[]): Promise<void> {
  if (!isSupabaseConfigured() || !customerNumber) return;
  const sb = requireSupabaseAdmin();
  const { error: delErr } = await sb.from('customer_favourites').delete().eq('customer_number', customerNumber);
  if (delErr) throw new Error(`customer_favourites delete failed: ${sanitizeErr(delErr)}`);
  const uniq = [...new Set(productIds.map(String).filter(Boolean))];
  if (!uniq.length) return;
  const nowIso = new Date().toISOString();
  await upsertBatches(
    'customer_favourites',
    uniq.map((product_id) => ({ customer_number: customerNumber, product_id, created_at: nowIso })),
    'customer_number,product_id'
  );
}
