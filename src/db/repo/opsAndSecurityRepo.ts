// Supabase repository operations for auth sessions, security state, known devices,
// driver keys, integration tokens, audit logs, trash, push, email queue, chat cache, ops telemetry,
// and paginated admin queries.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fetchAllRows, isSupabaseConfigured, requireSupabaseAdmin, sanitizeErr } from '../supabaseAdmin.ts';
import { cleanInt, deleteByIds, sha1, toIso, upsertBatches } from './repoUtils.ts';

export async function upsertAuthSessionInSupabase(session: any): Promise<void> {
  if (!isSupabaseConfigured() || !session?.token) return;
  const sb = requireSupabaseAdmin();
  const nowMs = Date.now();
  const row = {
    token: String(session.token),
    role: session.role === 'owner' || session.role === 'service' ? session.role : 'customer',
    user_id: String(session.userId || session.customerNumber || session.role),
    username: session.username ? String(session.username) : null,
    customer_number: session.customerNumber ? String(session.customerNumber) : null,
    created_at: cleanInt(session.createdAt, nowMs),
    expires_at: cleanInt(session.expiresAt, nowMs + 86400000)
  };
  const { error } = await sb.from('auth_sessions').upsert(row, { onConflict: 'token' });
  if (error) throw new Error(`auth_sessions upsert failed: ${sanitizeErr(error)}`);
}

export async function deleteAuthSessionsInSupabase(tokens: string[]): Promise<void> {
  if (!isSupabaseConfigured() || !tokens.length) return;
  await deleteByIds('auth_sessions', 'token', tokens);
}

export async function syncAllAuthSessionsToSupabase(sessions: Iterable<any>): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const nowMs = Date.now();
  const rows = [...sessions]
    .filter((s) => s?.token && Number(s.expiresAt) > nowMs)
    .map((s) => ({
      token: String(s.token),
      role: s.role === 'owner' || s.role === 'service' ? s.role : 'customer',
      user_id: String(s.userId || s.customerNumber || s.role),
      username: s.username ? String(s.username) : null,
      customer_number: s.customerNumber ? String(s.customerNumber) : null,
      created_at: cleanInt(s.createdAt, nowMs),
      expires_at: cleanInt(s.expiresAt, nowMs + 86400000)
    }));
  const desired = new Set(rows.map((r) => r.token));
  const existing = await fetchAllRows('auth_sessions', 'token');
  await deleteByIds('auth_sessions', 'token', existing.map((r: any) => String(r.token)).filter((t) => !desired.has(t)));
  await upsertBatches('auth_sessions', rows, 'token');
}

export async function upsertRevokedSessionInSupabase(
  token: string,
  reason: 'replaced' | 'blacklisted',
  atMs: number,
  blacklistReason?: string
): Promise<void> {
  if (!isSupabaseConfigured() || !token) return;
  const sb = requireSupabaseAdmin();
  const row = {
    token: String(token),
    reason,
    blacklist_reason: blacklistReason ? String(blacklistReason) : null,
    revoked_at: Math.round(atMs),
    expires_at: Math.round(atMs + 7 * 24 * 3600 * 1000)
  };
  const { error } = await sb.from('revoked_sessions').upsert(row, { onConflict: 'token' });
  if (error) console.warn('[supabase-repo] revoked_sessions upsert failed:', sanitizeErr(error));
}

export async function saveVolatileNamespaceInSupabase(namespace: string, payload: unknown): Promise<void> {
  if (!isSupabaseConfigured() || !namespace) return;
  const sb = requireSupabaseAdmin();
  const { error } = await sb.from('volatile_security_state').upsert({
    namespace,
    payload: payload ?? {},
    updated_at: new Date().toISOString()
  }, { onConflict: 'namespace' });
  if (error) throw new Error(`volatile_security_state upsert(${namespace}) failed: ${sanitizeErr(error)}`);
}

export async function saveVolatilePartsInSupabase(parts: Record<string, unknown>): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const nowIso = new Date().toISOString();
  const rows = Object.entries(parts || {}).map(([namespace, payload]) => ({
    namespace,
    payload: payload ?? {},
    updated_at: nowIso
  }));
  await upsertBatches('volatile_security_state', rows, 'namespace');
}

export async function upsertKnownDeviceInSupabase(
  role: 'owner' | 'manager',
  entry: { key: string; firstSeen: string; lastSeen: string; label: string; ip: string }
): Promise<void> {
  if (!isSupabaseConfigured() || !entry?.key) return;
  const sb = requireSupabaseAdmin();
  const dbRole = role === 'owner' ? 'owner' : 'service';
  const row = {
    id: `kd_${sha1(`${dbRole}|${entry.key}`).slice(0, 24)}`,
    role: dbRole,
    fingerprint: String(entry.key),
    ip: String(entry.ip || ''),
    user_agent: String(entry.label || ''),
    device_id: entry.key.startsWith('d:') ? entry.key.slice(2) : '',
    first_seen_at: toIso(entry.firstSeen),
    last_seen_at: toIso(entry.lastSeen)
  };
  const { error } = await sb.from('known_devices').upsert(row, { onConflict: 'id' });
  if (error) console.warn('[supabase-repo] known_devices upsert failed:', sanitizeErr(error));
}

export async function syncDriverKeysInSupabase(drivers: any[], secretHex?: string): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const nowIso = new Date().toISOString();
  if (secretHex) {
    await saveVolatileNamespaceInSupabase('__driver_secret', { hex: secretHex });
  }
  const rows = (drivers || [])
    .filter((d: any) => d?.id && d?.codeMac)
    .map((d: any) => ({
      id: String(d.id),
      name: String(d.name || 'Driver'),
      phone: String(d.phone || ''),
      districts: Array.isArray(d.districts) ? d.districts.map(String) : [],
      province: d.province ? String(d.province) : null,
      code_mac: String(d.codeMac),
      device_mac: d.deviceMac ? String(d.deviceMac) : null,
      device_name: d.deviceName ? String(d.deviceName) : null,
      created_by: String(d.createdBy || 'manager'),
      created_at: toIso(d.createdAt, nowIso),
      expires_at: d.expiresAt ? toIso(d.expiresAt) : null,
      revoked_at: d.revokedAt ? toIso(d.revokedAt) : null,
      first_login_at: d.firstLoginAt ? toIso(d.firstLoginAt) : null,
      last_seen_at: d.lastSeenAt ? toIso(d.lastSeenAt) : null
    }));
  await upsertBatches('driver_keys', rows, 'id');
}

export async function syncIntegrationTokensInSupabase(tokens: any[]): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const nowIso = new Date().toISOString();
  const rows = (tokens || [])
    .filter((t: any) => t?.id && t?.keyHash)
    .map((t: any) => ({
      id: String(t.id),
      name: String(t.name || 'Integration key'),
      role: t.role === 'service' ? 'service' : 'owner',
      scope: String(t.scope || 'shop'),
      key_hash: String(t.keyHash),
      prefix: String(t.keyPrefix || t.prefix || ''),
      created_by: String(t.createdBy || 'owner'),
      created_at: toIso(t.createdAt, nowIso),
      expires_at: t.expiresAt ? toIso(t.expiresAt) : null,
      revoked_at: t.revokedAt ? toIso(t.revokedAt) : null,
      last_used_at: t.lastUsedAt ? toIso(t.lastUsedAt) : null,
      last_ip: t.lastIp ? String(t.lastIp) : null
    }));
  const existing = await fetchAllRows('integration_tokens', 'id');
  const desired = new Set(rows.map((r) => r.id));
  await deleteByIds('integration_tokens', 'id', existing.map((r: any) => String(r.id)).filter((id) => !desired.has(id)));
  await upsertBatches('integration_tokens', rows, 'id');
}

export async function insertAuditLogInSupabase(action: string, detail: string, actor = 'owner', at?: string): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = requireSupabaseAdmin();
  const when = toIso(at);
  const id = `aud_${sha1(`${when}|${action}|${detail}|${crypto.randomBytes(4).toString('hex')}`).slice(0, 24)}`;
  const { error } = await sb.from('audit_logs').insert({
    id,
    action: String(action || 'event'),
    detail: String(detail || ''),
    actor: String(actor || 'system'),
    at: when
  });
  if (error) console.warn('[supabase-repo] audit_logs insert failed:', sanitizeErr(error));
}

export async function upsertTrashItemInSupabase(item: any): Promise<void> {
  if (!isSupabaseConfigured() || !item?.id) return;
  const sb = requireSupabaseAdmin();
  const row = {
    id: String(item.id),
    kind: item.kind === 'product' || item.kind === 'group' ? item.kind : 'catalog',
    name: String(item.name || 'Item'),
    count: Math.max(1, cleanInt(item.count, 1)),
    deleted_at: toIso(item.deletedAt),
    deleted_by: String(item.deletedBy || 'owner'),
    state: item.state === 'recovered' || item.state === 'purged' ? item.state : 'deleted',
    recovered_at: item.recoveredAt ? toIso(item.recoveredAt) : null,
    purged_at: item.purgedAt ? toIso(item.purgedAt) : null,
    payload: item.payload ?? null
  };
  const { error } = await sb.from('trash_items').upsert(row, { onConflict: 'id' });
  if (error) console.warn('[supabase-repo] trash_items upsert failed:', sanitizeErr(error));
}

export async function syncPushStoreInSupabase(store: { subscriptions: Record<string, any[]>; pushedMilestones: Record<string, any> }): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const nowIso = new Date().toISOString();
  const subRows: any[] = [];
  const seenEp = new Set<string>();
  for (const [cNum, arr] of Object.entries(store.subscriptions || {})) {
    if (!Array.isArray(arr)) continue;
    for (const sub of arr) {
      const ep = String(sub?.endpoint || '').trim();
      if (!ep || seenEp.has(ep)) continue;
      seenEp.add(ep);
      subRows.push({
        id: `push_${sha1(ep).slice(0, 24)}`,
        customer_number: cNum,
        endpoint: ep,
        expiration_time: typeof sub.expirationTime === 'number' ? Math.round(sub.expirationTime) : null,
        p256dh: String(sub.keys?.p256dh || ''),
        auth: String(sub.keys?.auth || ''),
        user_agent: sub.userAgent ? String(sub.userAgent) : null,
        added_at: toIso(sub.addedAt, nowIso)
      });
    }
  }
  const existingSubs = await fetchAllRows('push_subscriptions', 'id');
  const desiredSubIds = new Set(subRows.map((r) => r.id));
  await deleteByIds('push_subscriptions', 'id', existingSubs.map((r: any) => String(r.id)).filter((id) => !desiredSubIds.has(id)));
  await upsertBatches('push_subscriptions', subRows, 'id');

  const msRows = Object.entries(store.pushedMilestones || {}).map(([order_id, rec]: [string, any]) => ({
    order_id,
    dispatched: Boolean(rec?.dispatched),
    completed: Boolean(rec?.completed),
    dispatched_at: rec?.dispatchedAt ? toIso(rec.dispatchedAt) : null,
    completed_at: rec?.completedAt ? toIso(rec.completedAt) : null
  }));
  await upsertBatches('push_order_milestones', msRows, 'order_id');
}

export async function upsertPushSubscriptionInSupabase(
  customerNumber: string,
  sub: any,
  prunedEndpoints?: string[]
): Promise<void> {
  if (!isSupabaseConfigured() || !customerNumber || !sub?.endpoint) return;
  const sb = requireSupabaseAdmin();
  const ep = String(sub.endpoint).trim();
  if (!ep) return;
  const row = {
    id: `push_${sha1(ep).slice(0, 24)}`,
    customer_number: String(customerNumber),
    endpoint: ep,
    expiration_time: typeof sub.expirationTime === 'number' ? Math.round(sub.expirationTime) : null,
    p256dh: String(sub.keys?.p256dh || ''),
    auth: String(sub.keys?.auth || ''),
    user_agent: sub.userAgent ? String(sub.userAgent) : null,
    added_at: toIso(sub.addedAt)
  };
  const { error } = await sb.from('push_subscriptions').upsert(row, { onConflict: 'endpoint' });
  if (error) console.warn('[supabase-repo] push_subscriptions upsert failed:', sanitizeErr(error));
  if (Array.isArray(prunedEndpoints) && prunedEndpoints.length > 0) {
    await deleteByIds('push_subscriptions', 'endpoint', prunedEndpoints.map(String).filter(Boolean));
  }
}

export async function deletePushSubscriptionInSupabase(endpoint: string, customerNumber?: string): Promise<void> {
  if (!isSupabaseConfigured() || !endpoint) return;
  const sb = requireSupabaseAdmin();
  let q = sb.from('push_subscriptions').delete().eq('endpoint', String(endpoint));
  if (customerNumber) q = q.eq('customer_number', String(customerNumber));
  const { error } = await q;
  if (error) console.warn('[supabase-repo] push_subscriptions delete failed:', sanitizeErr(error));
}

export async function upsertPushMilestonesBatchInSupabase(milestones: Record<string, any>): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const msRows = Object.entries(milestones || {})
    .filter(([order_id, rec]) => Boolean(order_id && rec))
    .map(([order_id, rec]: [string, any]) => ({
      order_id,
      dispatched: Boolean(rec?.dispatched),
      completed: Boolean(rec?.completed),
      dispatched_at: rec?.dispatchedAt ? toIso(rec.dispatchedAt) : null,
      completed_at: rec?.completedAt ? toIso(rec.completedAt) : null
    }));
  if (!msRows.length) return;
  await upsertBatches('push_order_milestones', msRows, 'order_id');
}

export async function saveVapidKeysInSupabase(keys: { publicKey: string; privateKey: string }): Promise<void> {
  if (!isSupabaseConfigured() || !keys?.publicKey || !keys?.privateKey) return;
  const sb = requireSupabaseAdmin();
  const { error } = await sb.from('vapid_keys').upsert({
    id: 1,
    public_key: keys.publicKey,
    private_key: keys.privateKey,
    updated_at: new Date().toISOString()
  }, { onConflict: 'id' });
  if (error) console.warn('[supabase-repo] vapid_keys upsert failed:', sanitizeErr(error));
}

export async function syncEmailQueueInSupabase(params: {
  jobs: any[];
  bounced: Array<[string, { at: string; reason: string }]>;
  traces: any[];
  provider: any;
  readBody?: (file?: string) => string | undefined;
}): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const nowIso = new Date().toISOString();
  const jobRows = (params.jobs || [])
    .filter((j: any) => j?.id)
    .map((j: any) => ({
      id: String(j.id),
      kind: String(j.kind || 'general'),
      dedupe_key: j.key ? String(j.key) : null,
      to_addr: String(j.to || ''),
      subject: String(j.subject || ''),
      body_text: params.readBody ? String(params.readBody(j.textFile) || '') : String(j.bodyText || ''),
      body_html: params.readBody ? (params.readBody(j.htmlFile) || null) : (j.bodyHtml || null),
      purpose: j.purpose ? String(j.purpose) : null,
      status: j.status === 'sent' ? 'sent' : (j.status === 'failed' || j.status === 'bounced' ? 'failed' : 'pending'),
      attempts: Math.max(0, cleanInt(j.attempts, 0)),
      next_try_at: j.nextAttemptAt ? new Date(j.nextAttemptAt).toISOString() : null,
      last_error: j.lastError ? String(j.lastError) : null,
      created_at: toIso(j.createdAt, nowIso),
      sent_at: j.status === 'sent' ? toIso(j.updatedAt, nowIso) : null
    }));
  const existingJobs = await fetchAllRows('email_queue', 'id');
  const desiredJobs = new Set(jobRows.map((r) => r.id));
  await deleteByIds('email_queue', 'id', existingJobs.map((r: any) => String(r.id)).filter((id) => !desiredJobs.has(id)));
  await upsertBatches('email_queue', jobRows, 'id');

  const bounceRows = (params.bounced || []).map(([addr, v]) => ({
    id: `eb_${sha1(addr.toLowerCase()).slice(0, 24)}`,
    to_addr: addr.toLowerCase(),
    reason: String(v?.reason || ''),
    at: toIso(v?.at, nowIso)
  }));
  const existingBounces = await fetchAllRows('email_bounces', 'id');
  const desiredBounces = new Set(bounceRows.map((r) => r.id));
  await deleteByIds('email_bounces', 'id', existingBounces.map((r: any) => String(r.id)).filter((id) => !desiredBounces.has(id)));
  await upsertBatches('email_bounces', bounceRows, 'id');

  const traceRows = (params.traces || []).slice(-50).map((tr: any, idx: number) => ({
    id: `et_${sha1(`${tr?.at || ''}|${tr?.purpose || ''}|${tr?.to || ''}|${idx}`).slice(0, 24)}`,
    purpose: String(tr?.purpose || tr?.kind || ''),
    to_addr: String(tr?.to || ''),
    ok: tr?.outcome === 'sent' || tr?.outcome === 'verified' || Boolean(tr?.ok),
    error: tr?.error ? String(tr.error) : null,
    source: tr?.source ? String(tr.source) : null,
    at: toIso(tr?.at, nowIso)
  }));
  await upsertBatches('email_traces', traceRows, 'id');

  if (params.provider) {
    await saveVolatileNamespaceInSupabase('__email_provider', params.provider);
  }
}

export async function saveChatReplyCacheInSupabase(entries: any[]): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const nowIso = new Date().toISOString();
  const rows = (entries || [])
    .filter((e: any) => e?.key)
    .map((e: any) => ({
      cache_key: String(e.key),
      question_norm: String(e.fp || e.kind || ''),
      reply: JSON.stringify({
        reply: e.reply || '',
        cards: e.cards || [],
        kind: e.kind || 'catalog',
        createdAt: e.createdAt || nowIso,
        lastHitAt: e.lastHitAt || nowIso
      }),
      hit_count: Math.max(0, cleanInt(e.hits, 0)),
      updated_at: toIso(e.lastHitAt || e.createdAt, nowIso),
      expires_at: null
    }));
  const existing = await fetchAllRows('chat_reply_cache', 'cache_key');
  const desired = new Set(rows.map((r) => r.cache_key));
  await deleteByIds('chat_reply_cache', 'cache_key', existing.map((r: any) => String(r.cache_key)).filter((k) => !desired.has(k)));
  await upsertBatches('chat_reply_cache', rows, 'cache_key');
}

export async function recordOpsErrorInSupabase(entry: { id: string; source: string; message: string; where?: string; count: number; at: string; lastAt?: string }): Promise<void> {
  if (!isSupabaseConfigured() || !entry?.id) return;
  const sb = requireSupabaseAdmin();
  const { error } = await sb.from('ops_error_logs').upsert({
    id: String(entry.id),
    source: String(entry.source || 'server'),
    message: String(entry.message || ''),
    context: entry.where ? String(entry.where) : null,
    count: Math.max(1, cleanInt(entry.count, 1)),
    first_at: toIso(entry.at),
    last_at: toIso(entry.lastAt || entry.at)
  }, { onConflict: 'id' });
  if (error) { /* non-fatal telemetry */ }
}

export async function recordBootHistoryInSupabase(boot: { id: string; startedAt: string; cleanStop: boolean; safeMode: boolean; note?: string }): Promise<void> {
  if (!isSupabaseConfigured() || !boot?.id) return;
  const sb = requireSupabaseAdmin();
  const { error } = await sb.from('ops_boot_history').upsert({
    id: String(boot.id),
    started_at: toIso(boot.startedAt),
    clean_stop: Boolean(boot.cleanStop),
    safe_mode: Boolean(boot.safeMode),
    note: boot.note ? String(boot.note) : null
  }, { onConflict: 'id' });
  if (error) { /* non-fatal telemetry */ }
}

export async function recordOpsStorageMetricInSupabase(entry: { id: string; recordedAt: string; metrics: Record<string, any> }): Promise<void> {
  if (!isSupabaseConfigured() || !entry?.id) return;
  const sb = requireSupabaseAdmin();
  const { error } = await sb.from('ops_storage_metrics').upsert({
    id: String(entry.id),
    recorded_at: toIso(entry.recordedAt),
    metrics: entry.metrics || {}
  }, { onConflict: 'id' });
  if (error) { /* non-fatal telemetry */ }
}

/** Ensures a local profile_photos dir stays synced for photos restored from Supabase metadata on cold boot. */
export function ensureLocalProfilePhotoMetaIfMissing(dataDir: string, cNum: string, version: number): boolean {
  if (!dataDir || !cNum || !version) return false;
  const safe = cNum.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
  if (!safe) return false;
  const dir = path.join(dataDir, 'profile_photos');
  const metaFile = path.join(dir, `${safe}.json`);
  const binFile = path.join(dir, `${safe}.bin`);
  return fs.existsSync(metaFile) && fs.existsSync(binFile);
}

/** On-demand paginated Supabase queries for high-volume tables (customers & sales ledger). */
export async function queryPaginatedCustomersFromSupabase(opts: {
  limit?: number;
  offset?: number;
  search?: string;
} = {}): Promise<{ rows: any[]; total: number }> {
  if (!isSupabaseConfigured()) return { rows: [], total: 0 };
  const sb = requireSupabaseAdmin();
  const limit = Math.min(500, Math.max(1, Math.floor(opts.limit || 100)));
  const offset = Math.max(0, Math.floor(opts.offset || 0));
  let q = sb
    .from('customers')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);
  const s = String(opts.search || '').trim();
  if (s) {
    const escaped = s.replace(/[%_]/g, '');
    if (escaped) {
      q = q.or(`customer_number.ilike.%${escaped}%,name.ilike.%${escaped}%,phone.ilike.%${escaped}%,email.ilike.%${escaped}%`);
    }
  }
  const { data, count, error } = await q;
  if (error) throw new Error(`customers paginated query failed: ${sanitizeErr(error)}`);
  return { rows: data || [], total: count ?? 0 };
}

export async function queryPaginatedSalesLedgerFromSupabase(opts: {
  limit?: number;
  offset?: number;
  sinceIso?: string;
} = {}): Promise<{ rows: any[]; total: number }> {
  if (!isSupabaseConfigured()) return { rows: [], total: 0 };
  const sb = requireSupabaseAdmin();
  const limit = Math.min(1000, Math.max(1, Math.floor(opts.limit || 200)));
  const offset = Math.max(0, Math.floor(opts.offset || 0));
  let q = sb
    .from('sales_ledger')
    .select('*', { count: 'exact' })
    .order('at', { ascending: false })
    .range(offset, offset + limit - 1);
  if (opts.sinceIso) {
    q = q.gte('at', toIso(opts.sinceIso));
  }
  const { data, count, error } = await q;
  if (error) throw new Error(`sales_ledger paginated query failed: ${sanitizeErr(error)}`);
  return { rows: data || [], total: count ?? 0 };
}
