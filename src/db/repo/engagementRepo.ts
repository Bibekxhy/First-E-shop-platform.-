// Supabase repository operations for customer inbox messages, direct chats,
// product feedback, customer reports, and sales ledger order purges.

import { fetchAllRows, isSupabaseConfigured, requireSupabaseAdmin, sanitizeErr } from '../supabaseAdmin.ts';
import { cleanInt, deleteByIds, sha1, toIso, upsertBatches } from './repoUtils.ts';

export async function syncMessagesToSupabase(messages: any[], mv?: number): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = requireSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const validKinds = new Set(['accepted', 'delivered', 'out_of_stock', 'restocked', 'rate']);
  const seen = new Set<string>();
  const rows: any[] = [];
  for (const m of messages || []) {
    if (!m?.id || !m?.customerNumber || !m?.key) continue;
    const dedupe = `${m.customerNumber}|${m.key}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    rows.push({
      id: String(m.id),
      dedupe_key: String(m.key),
      customer_number: String(m.customerNumber),
      kind: validKinds.has(String(m.kind)) ? String(m.kind) : 'accepted',
      title: String(m.title || ''),
      text: String(m.text || ''),
      order_ids: Array.isArray(m.orderIds) ? m.orderIds.map(String) : [],
      product_codes: Array.isArray(m.productCodes) ? m.productCodes.map(String) : [],
      product_ids: Array.isArray(m.productIds) ? m.productIds.map(String) : [],
      created_at: toIso(m.createdAt, nowIso),
      read_at: m.readAt ? toIso(m.readAt) : null
    });
  }
  const desired = new Set(rows.map((r) => r.id));
  const existing = await fetchAllRows('customer_messages', 'id');
  const stale = existing.map((r: any) => String(r.id)).filter((id) => !desired.has(id));
  await deleteByIds('customer_messages', 'id', stale);
  await upsertBatches('customer_messages', rows, 'id');
  if (mv !== undefined) {
    await sb.from('store_settings').update({ mv: cleanInt(mv, 0), updated_at: nowIso }).eq('id', 1);
  }
}

export async function upsertCustomerMessageInSupabase(m: any, mv?: number): Promise<void> {
  if (!isSupabaseConfigured() || !m?.id || !m?.customerNumber || !m?.key) return;
  const sb = requireSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const validKinds = new Set(['accepted', 'delivered', 'out_of_stock', 'restocked', 'rate']);
  const row = {
    id: String(m.id),
    dedupe_key: String(m.key),
    customer_number: String(m.customerNumber),
    kind: validKinds.has(String(m.kind)) ? String(m.kind) : 'accepted',
    title: String(m.title || ''),
    text: String(m.text || ''),
    order_ids: Array.isArray(m.orderIds) ? m.orderIds.map(String) : [],
    product_codes: Array.isArray(m.productCodes) ? m.productCodes.map(String) : [],
    product_ids: Array.isArray(m.productIds) ? m.productIds.map(String) : [],
    created_at: toIso(m.createdAt, nowIso),
    read_at: m.readAt ? toIso(m.readAt) : null
  };
  const { error } = await sb.from('customer_messages').upsert(row, { onConflict: 'customer_number,dedupe_key' });
  if (error) throw new Error(`customer_messages upsert failed: ${sanitizeErr(error)}`);
  if (mv !== undefined) {
    await sb.from('store_settings').update({ mv: cleanInt(mv, 0), updated_at: nowIso }).eq('id', 1);
  }
}

export async function markCustomerMessagesReadInSupabase(
  customerNumber: string,
  ids: string[],
  readAtIso: string,
  mv?: number
): Promise<void> {
  if (!isSupabaseConfigured() || !customerNumber) return;
  const cleanIds = (ids || []).map(String).filter(Boolean);
  if (!cleanIds.length) return;
  const sb = requireSupabaseAdmin();
  const { error } = await sb.from('customer_messages')
    .update({ read_at: toIso(readAtIso) })
    .eq('customer_number', String(customerNumber))
    .in('id', cleanIds)
    .is('read_at', null);
  if (error) throw new Error(`customer_messages markRead failed: ${sanitizeErr(error)}`);
  if (mv !== undefined) {
    await sb.from('store_settings').update({ mv: cleanInt(mv, 0), updated_at: new Date().toISOString() }).eq('id', 1);
  }
}

export async function syncDirectChatsToSupabase(threads: any[], cv?: number): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = requireSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const threadRows: any[] = [];
  const msgRows: any[] = [];
  const seenThreads = new Set<string>();

  for (const t of threads || []) {
    const cNum = String(t?.customerNumber || '').trim();
    const channel = t?.channel === 'owner' ? 'owner' : 'manager';
    if (!cNum || seenThreads.has(`${channel}|${cNum}`)) continue;
    seenThreads.add(`${channel}|${cNum}`);
    const tid = `dct_${sha1(`${channel}|${cNum}`).slice(0, 24)}`;
    threadRows.push({
      id: tid,
      channel,
      customer_number: cNum,
      customer_name: String(t.customerName || ''),
      customer_phone: String(t.customerPhone || ''),
      district: String(t.district || ''),
      order_numbers: Array.isArray(t.orderNumbers) ? t.orderNumbers.map((n: any) => cleanInt(n, 0)).filter((n: number) => n > 0) : [],
      last_message_at: toIso(t.lastMessageAt, nowIso),
      expires_at: toIso(t.expiresAt, nowIso),
      last_sender: t.lastSender === 'owner' || t.lastSender === 'manager' ? t.lastSender : 'customer',
      unread_for_customer: Math.max(0, cleanInt(t.unreadForCustomer, 0)),
      unread_for_manager: Math.max(0, cleanInt(t.unreadForManager, 0)),
      customer_last_read_at: t.customerLastReadAt ? toIso(t.customerLastReadAt) : null,
      staff_last_read_at: t.staffLastReadAt ? toIso(t.staffLastReadAt) : null
    });
    for (const m of Array.isArray(t.messages) ? t.messages : []) {
      if (!m?.id) continue;
      msgRows.push({
        id: String(m.id),
        thread_id: tid,
        sender_role: m.senderRole === 'owner' || m.senderRole === 'manager' ? m.senderRole : 'customer',
        sender_label: String(m.senderLabel || ''),
        text: String(m.text || ''),
        order_number: m.orderNumber != null ? cleanInt(m.orderNumber) : null,
        created_at: toIso(m.createdAt, nowIso),
        read_at: m.readAt ? toIso(m.readAt) : null
      });
    }
  }

  const existingThreads = await fetchAllRows('direct_chat_threads', 'id');
  const desiredThreadIds = new Set(threadRows.map((r) => r.id));
  const staleThreads = existingThreads.map((r: any) => String(r.id)).filter((id) => !desiredThreadIds.has(id));
  await deleteByIds('direct_chat_threads', 'id', staleThreads);
  await upsertBatches('direct_chat_threads', threadRows, 'id');
  await upsertBatches('direct_chat_messages', msgRows, 'id');
  if (cv !== undefined) {
    await sb.from('store_settings').update({ cv: cleanInt(cv, 0), updated_at: nowIso }).eq('id', 1);
  }
}

export async function upsertDirectChatMessageInSupabase(thread: any, message: any, cv?: number): Promise<void> {
  if (!isSupabaseConfigured() || !thread?.customerNumber || !message?.id) return;
  const sb = requireSupabaseAdmin();
  const nowIso = new Date().toISOString();
  const cNum = String(thread.customerNumber || '').trim();
  const channel = thread.channel === 'owner' ? 'owner' : 'manager';
  const tid = `dct_${sha1(`${channel}|${cNum}`).slice(0, 24)}`;
  const threadRow = {
    id: tid,
    channel,
    customer_number: cNum,
    customer_name: String(thread.customerName || ''),
    customer_phone: String(thread.customerPhone || ''),
    district: String(thread.district || ''),
    order_numbers: Array.isArray(thread.orderNumbers) ? thread.orderNumbers.map((n: any) => cleanInt(n, 0)).filter((n: number) => n > 0) : [],
    last_message_at: toIso(thread.lastMessageAt, nowIso),
    expires_at: toIso(thread.expiresAt, nowIso),
    last_sender: thread.lastSender === 'owner' || thread.lastSender === 'manager' ? thread.lastSender : 'customer',
    unread_for_customer: Math.max(0, cleanInt(thread.unreadForCustomer, 0)),
    unread_for_manager: Math.max(0, cleanInt(thread.unreadForManager, 0)),
    customer_last_read_at: thread.customerLastReadAt ? toIso(thread.customerLastReadAt) : null,
    staff_last_read_at: thread.staffLastReadAt ? toIso(thread.staffLastReadAt) : null
  };
  const { error: tErr } = await sb.from('direct_chat_threads').upsert(threadRow, { onConflict: 'id' });
  if (tErr) throw new Error(`direct_chat_threads upsert failed: ${sanitizeErr(tErr)}`);

  const senderRole = message.senderRole === 'owner' || message.senderRole === 'manager' ? message.senderRole : 'customer';
  const counterpartyRoles = senderRole === 'customer' ? ['manager', 'owner'] : ['customer'];
  const msgIso = toIso(message.createdAt, nowIso);
  await sb.from('direct_chat_messages')
    .update({ read_at: msgIso })
    .eq('thread_id', tid)
    .in('sender_role', counterpartyRoles)
    .is('read_at', null);

  const msgRow = {
    id: String(message.id),
    thread_id: tid,
    sender_role: senderRole,
    sender_label: String(message.senderLabel || ''),
    text: String(message.text || ''),
    order_number: message.orderNumber != null ? cleanInt(message.orderNumber) : null,
    created_at: msgIso,
    read_at: message.readAt ? toIso(message.readAt) : null
  };
  const { error: mErr } = await sb.from('direct_chat_messages').upsert(msgRow, { onConflict: 'id' });
  if (mErr) throw new Error(`direct_chat_messages upsert failed: ${sanitizeErr(mErr)}`);
  if (cv !== undefined) {
    await sb.from('store_settings').update({ cv: cleanInt(cv, 0), updated_at: nowIso }).eq('id', 1);
  }
}

export async function markDirectChatReadInSupabase(
  thread: any | null,
  readerRole: 'customer' | 'staff',
  cv?: number
): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = requireSupabaseAdmin();
  const nowIso = new Date().toISOString();
  if (thread?.customerNumber) {
    const cNum = String(thread.customerNumber || '').trim();
    const channel = thread.channel === 'owner' ? 'owner' : 'manager';
    const tid = `dct_${sha1(`${channel}|${cNum}`).slice(0, 24)}`;
    const readIso = readerRole === 'staff'
      ? toIso(thread.staffLastReadAt, nowIso)
      : toIso(thread.customerLastReadAt, nowIso);
    const { error: tErr } = await sb.from('direct_chat_threads').upsert({
      id: tid,
      channel,
      customer_number: cNum,
      customer_name: String(thread.customerName || ''),
      customer_phone: String(thread.customerPhone || ''),
      district: String(thread.district || ''),
      order_numbers: Array.isArray(thread.orderNumbers) ? thread.orderNumbers.map((n: any) => cleanInt(n, 0)).filter((n: number) => n > 0) : [],
      last_message_at: toIso(thread.lastMessageAt, nowIso),
      expires_at: toIso(thread.expiresAt, nowIso),
      last_sender: thread.lastSender === 'owner' || thread.lastSender === 'manager' ? thread.lastSender : 'customer',
      unread_for_customer: Math.max(0, cleanInt(thread.unreadForCustomer, 0)),
      unread_for_manager: Math.max(0, cleanInt(thread.unreadForManager, 0)),
      customer_last_read_at: thread.customerLastReadAt ? toIso(thread.customerLastReadAt) : null,
      staff_last_read_at: thread.staffLastReadAt ? toIso(thread.staffLastReadAt) : null
    }, { onConflict: 'id' });
    if (tErr) throw new Error(`direct_chat_threads read upsert failed: ${sanitizeErr(tErr)}`);

    const counterpartyRoles = readerRole === 'staff' ? ['customer'] : ['manager', 'owner'];
    await sb.from('direct_chat_messages')
      .update({ read_at: readIso })
      .eq('thread_id', tid)
      .in('sender_role', counterpartyRoles)
      .is('read_at', null);
  }
  if (cv !== undefined) {
    await sb.from('store_settings').update({ cv: cleanInt(cv, 0), updated_at: nowIso }).eq('id', 1);
  }
}

export async function upsertFeedbackInSupabase(f: any): Promise<void> {
  if (!isSupabaseConfigured() || !f?.id || !f?.productId || !f?.customerNumber) return;
  const sb = requireSupabaseAdmin();
  const row = {
    id: String(f.id),
    product_id: String(f.productId),
    customer_number: String(f.customerNumber),
    name: String(f.name || 'Customer'),
    rating: Math.max(1, Math.min(5, cleanInt(f.rating, 5))),
    comment: String(f.comment || ''),
    verified: Boolean(f.verified),
    hidden: Boolean(f.hidden),
    created_at: toIso(f.createdAt),
    updated_at: f.updatedAt ? toIso(f.updatedAt) : null
  };
  const { error } = await sb.from('product_feedback').upsert(row, { onConflict: 'customer_number,product_id' });
  if (error) throw new Error(`product_feedback upsert failed: ${sanitizeErr(error)}`);
}

export async function deleteFeedbackInSupabase(id: string): Promise<void> {
  if (!isSupabaseConfigured() || !id) return;
  const sb = requireSupabaseAdmin();
  const { error } = await sb.from('product_feedback').delete().eq('id', id);
  if (error) throw new Error(`product_feedback delete failed: ${sanitizeErr(error)}`);
}

export async function syncReportsInSupabase(reports: any[]): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const rows = (reports || [])
    .filter((r: any) => r?.id)
    .map((r: any) => ({
      id: String(r.id),
      text: String(r.text || ''),
      by_customer_number: r.by ? String(r.by) : null,
      created_at: toIso(r.createdAt)
    }));
  const existing = await fetchAllRows('customer_reports', 'id');
  const desired = new Set(rows.map((r) => r.id));
  await deleteByIds('customer_reports', 'id', existing.map((r: any) => String(r.id)).filter((id) => !desired.has(id)));
  await upsertBatches('customer_reports', rows, 'id');
}

export async function syncSalesLedgerAndPurgeOrdersInSupabase(salesLedger: any[], expiredOrderIds: string[], ov?: number): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = requireSupabaseAdmin();
  const ledgerRows = (salesLedger || [])
    .filter((l: any) => l?.id)
    .map((l: any) => ({
      id: String(l.id),
      amount: cleanInt(l.amount, 0),
      at: toIso(l.at),
      items: Array.isArray(l.items) ? l.items : []
    }));
  await upsertBatches('sales_ledger', ledgerRows, 'id');
  if (expiredOrderIds.length) {
    await deleteByIds('orders', 'id', expiredOrderIds);
  }
  if (ov !== undefined) {
    await sb.from('store_settings').update({ ov: cleanInt(ov, 0), updated_at: new Date().toISOString() }).eq('id', 1);
  }
}
