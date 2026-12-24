// Server-only Supabase admin client, bucket bootstrap, paginated reader, and safe readiness probe.
// Strictly uses @supabase/supabase-js (NO Drizzle, NO DATABASE_URL, NO client-side secret exposure).

import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabaseBucketSpec {
  id: string;
  public: boolean;
  fileSizeLimit: number;
  allowedMimeTypes?: string[];
}

export const SUPABASE_BUCKETS: readonly SupabaseBucketSpec[] = [
  {
    id: 'product-images',
    public: true,
    fileSizeLimit: 10 * 1024 * 1024,
    allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
  },
  {
    id: 'og-cache',
    public: true,
    fileSizeLimit: 5 * 1024 * 1024,
    allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp']
  },
  {
    id: 'profile-photos',
    public: false,
    fileSizeLimit: 10 * 1024 * 1024,
    allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
  },
  {
    id: 'ops-backups',
    public: false,
    fileSizeLimit: 50 * 1024 * 1024,
    allowedMimeTypes: ['application/json', 'application/gzip', 'application/octet-stream']
  }
] as const;

export const CORE_SCHEMA_TABLES = [
  'store_settings',
  'staff_credentials',
  'role_permissions',
  'customers',
  'auth_sessions',
  'revoked_sessions',
  'volatile_security_state',
  'known_devices',
  'blacklisted_identities',
  'driver_keys',
  'integration_tokens',
  'categories',
  'subcategories',
  'product_groups',
  'products',
  'product_images',
  'product_sizes',
  'product_combo_parts',
  'sales_campaigns',
  'promo_codes',
  'promo_redemptions',
  'orders',
  'order_items',
  'order_status_history',
  'sales_ledger',
  'customer_favourites',
  'product_feedback',
  'customer_messages',
  'push_subscriptions',
  'push_order_milestones',
  'vapid_keys',
  'direct_chat_threads',
  'direct_chat_messages',
  'customer_reports',
  'audit_logs',
  'trash_items',
  'email_queue',
  'email_bounces',
  'email_traces',
  'ops_error_logs',
  'ops_boot_history',
  'ops_storage_metrics',
  'chat_reply_cache'
] as const;

export const CORE_SCHEMA_RPCS = [
  'rpc_place_customer_order',
  'rpc_customer_edit_or_cancel_order',
  'rpc_staff_update_orders',
  'rpc_mark_out_of_stock',
  'rpc_restock_orders',
  'rpc_settle_payment',
  'rpc_sync_order_number_seq',
  'rpc_sync_runtime_seqs'
] as const;

export interface SupabaseEnvStatus {
  urlPresent: boolean;
  anonKeyPresent: boolean;
  serviceRoleKeyPresent: boolean;
  accessTokenPresent: boolean;
  configured: boolean;
}

const PLACEHOLDER_ENV_RE =
  /^(?:MY_[A-Z0-9_]+|YOUR_[A-Z0-9_]+|REPLACE[-_]?ME|CHANGEME|PLACEHOLDER|TODO|<[^>]+>)$/i;

function isPlaceholderVal(v: string): boolean {
  if (!v) return true;
  return PLACEHOLDER_ENV_RE.test(v);
}

function isUsableUrl(v: string): boolean {
  if (!v || isPlaceholderVal(v)) return false;
  if (/your-project|example\.supabase\.co/i.test(v)) return false;
  return /^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(v);
}

export function cleanEnvVal(raw: unknown): string {
  let v = String(raw || '').trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1).trim();
  }
  return v;
}

export function getSupabaseConfigStatus(env: NodeJS.ProcessEnv = process.env): SupabaseEnvStatus {
  const urlVal = cleanEnvVal(env.SUPABASE_URL);
  const anonVal = cleanEnvVal(env.SUPABASE_ANON_KEY);
  const serviceVal = cleanEnvVal(env.SUPABASE_SERVICE_ROLE_KEY);
  const accessVal = cleanEnvVal(env.SUPABASE_ACCESS_TOKEN);
  const urlPresent = isUsableUrl(urlVal);
  const anonKeyPresent = Boolean(anonVal && !isPlaceholderVal(anonVal));
  const serviceRoleKeyPresent = Boolean(serviceVal && !isPlaceholderVal(serviceVal));
  const accessTokenPresent = Boolean(accessVal && !isPlaceholderVal(accessVal));
  return {
    urlPresent,
    anonKeyPresent,
    serviceRoleKeyPresent,
    accessTokenPresent,
    configured: urlPresent && serviceRoleKeyPresent
  };
}

let cachedClient: SupabaseClient | null = null;
let cachedSignature = '';
let authInvalidState: { sig: string; reason: string; at: string } | null = null;
let accessTokenInvalidState: { sig: string; reason: string; at: string } | null = null;
let schemaPendingState: { sig: string; reason: string; at: string } | null = null;

function hashSecretSig(val: string): string {
  return crypto.createHash('sha256').update(val).digest('hex');
}

function currentCredSig(env: NodeJS.ProcessEnv = process.env): string {
  return hashSecretSig(`${cleanEnvVal(env.SUPABASE_URL)}\0${cleanEnvVal(env.SUPABASE_SERVICE_ROLE_KEY)}`);
}

function currentAccessTokenSig(env: NodeJS.ProcessEnv = process.env): string {
  return hashSecretSig(cleanEnvVal(env.SUPABASE_ACCESS_TOKEN));
}

export function markSupabaseAuthInvalid(reason: string, env: NodeJS.ProcessEnv = process.env): void {
  const status = getSupabaseConfigStatus(env);
  if (!status.configured) return;
  authInvalidState = {
    sig: currentCredSig(env),
    reason: sanitizeErr(reason),
    at: new Date().toISOString()
  };
  if (env === process.env) {
    cachedClient = null;
    cachedSignature = '';
  }
}

export function isSupabaseAuthInvalid(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!authInvalidState) return false;
  if (!getSupabaseConfigStatus(env).configured) return false;
  return authInvalidState.sig === currentCredSig(env);
}

export function getSupabaseAuthInvalidReason(env: NodeJS.ProcessEnv = process.env): string | null {
  return isSupabaseAuthInvalid(env) ? authInvalidState?.reason || 'Supabase credentials rejected' : null;
}

export function markSupabaseSchemaPending(reason: string, env: NodeJS.ProcessEnv = process.env): void {
  const status = getSupabaseConfigStatus(env);
  if (!status.configured) return;
  schemaPendingState = {
    sig: currentCredSig(env),
    reason: sanitizeErr(reason),
    at: new Date().toISOString()
  };
}

export function clearSupabaseSchemaPending(): void {
  schemaPendingState = null;
}

export function isSupabaseSchemaPending(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!schemaPendingState) return false;
  if (!getSupabaseConfigStatus(env).configured) return false;
  return schemaPendingState.sig === currentCredSig(env);
}

export function getSupabaseSchemaPendingReason(env: NodeJS.ProcessEnv = process.env): string | null {
  return isSupabaseSchemaPending(env) ? schemaPendingState?.reason || 'Supabase SQL schema is not applied yet' : null;
}

export function clearSupabaseAuthInvalid(): void {
  authInvalidState = null;
  accessTokenInvalidState = null;
  schemaPendingState = null;
}

export function markSupabaseAccessTokenInvalid(reason: string, env: NodeJS.ProcessEnv = process.env): void {
  const token = cleanEnvVal(env.SUPABASE_ACCESS_TOKEN);
  if (!token || isPlaceholderVal(token)) return;
  accessTokenInvalidState = {
    sig: currentAccessTokenSig(env),
    reason: sanitizeErr(reason),
    at: new Date().toISOString()
  };
}

export function isSupabaseAccessTokenInvalid(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!accessTokenInvalidState) return false;
  const token = cleanEnvVal(env.SUPABASE_ACCESS_TOKEN);
  if (!token || isPlaceholderVal(token)) return false;
  return accessTokenInvalidState.sig === currentAccessTokenSig(env);
}

export function isSupabaseConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return getSupabaseConfigStatus(env).configured && !isSupabaseAuthInvalid(env);
}

export function resetSupabaseAdminCache(): void {
  cachedClient = null;
  cachedSignature = '';
}

export function sanitizeErr(err: unknown): string {
  const msg = String((err as any)?.message || err || 'Unknown error');
  // Redact any URLs, JWTs, Supabase PATs, or modern sb_secret/sb_publishable keys
  return msg
    .replace(/https?:\/\/[^\s/$.?#].[^\s]*/gi, '[redacted-url]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted-token]')
    .replace(/sbp_[A-Za-z0-9_]+/g, '[redacted-pat]')
    .replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, '[redacted-key]')
    .slice(0, 220);
}

export function extractSupabaseProjectRef(supabaseUrl: string): string | null {
  try {
    const host = new URL(cleanEnvVal(supabaseUrl)).hostname.toLowerCase();
    const parts = host.split('.');
    if (parts.length >= 3 && parts[1] === 'supabase' && /^[a-z0-9]{8,40}$/i.test(parts[0])) {
      return parts[0];
    }
    return null;
  } catch {
    return null;
  }
}

export interface SupabaseAutoConnectResult {
  ok: boolean;
  resolved: boolean;
  projectName?: string;
  projectRefHint?: string;
  projectCount?: number;
  error?: string;
}

export function isSupabaseAuthError(errMsg: unknown): boolean {
  return /invalid api key|signature verification|jwt|unauthorized|401|403/i.test(String(errMsg || ''));
}

export function isSupabaseSchemaMissingError(errMsg: unknown): boolean {
  return /PGRST205|could not find the table .* in the schema cache|relation .* does not exist/i.test(String(errMsg || ''));
}

let inFlightProcessAutoResolve: Promise<SupabaseAutoConnectResult> | null = null;

/**
 * Uses SUPABASE_ACCESS_TOKEN (Personal Access Token) via the official Supabase Management API
 * to resolve the active project's URL and service_role key strictly in server memory when
 * SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing or rejected. Never logs or persists secrets.
 */
export async function autoResolveSupabaseFromAccessToken(
  env: NodeJS.ProcessEnv = process.env
): Promise<SupabaseAutoConnectResult> {
  if (env === process.env && inFlightProcessAutoResolve) {
    return inFlightProcessAutoResolve;
  }

  const run = async (): Promise<SupabaseAutoConnectResult> => {
    const accessToken = cleanEnvVal(env.SUPABASE_ACCESS_TOKEN);
    if (!accessToken || isPlaceholderVal(accessToken)) {
      return { ok: false, resolved: false, error: 'SUPABASE_ACCESS_TOKEN is absent.' };
    }
    if (isSupabaseAccessTokenInvalid(env)) {
      return {
        ok: false,
        resolved: false,
        error: accessTokenInvalidState?.reason || 'SUPABASE_ACCESS_TOKEN was rejected by Supabase Management API.'
      };
    }

    try {
      const listRes = await fetch('https://api.supabase.com/v1/projects', {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (!listRes.ok) {
        const txt = await listRes.text().catch(() => '');
        const errMsg = `Management API projects HTTP ${listRes.status}: ${sanitizeErr(txt)}`;
        if (listRes.status === 401 || listRes.status === 403) {
          markSupabaseAccessTokenInvalid(errMsg, env);
        }
        return {
          ok: false,
          resolved: false,
          error: errMsg
        };
      }
      const projects: any[] = (await listRes.json().catch(() => [])) || [];
      if (!Array.isArray(projects) || projects.length === 0) {
        return {
          ok: false,
          resolved: false,
          projectCount: 0,
          error: 'No Supabase projects were found on this access token.'
        };
      }

      const activeProjects = projects.filter((p) => String(p?.status || '').toUpperCase().includes('ACTIVE'));
      const pool = activeProjects.length > 0 ? activeProjects : projects;
      const preferredRef = cleanEnvVal(env.SUPABASE_PROJECT_REF) || extractSupabaseProjectRef(cleanEnvVal(env.SUPABASE_URL)) || '';
      if (!preferredRef && pool.length > 1) {
        return {
          ok: false,
          resolved: false,
          projectCount: projects.length,
          error: `Multiple Supabase projects (${pool.length}) found on SUPABASE_ACCESS_TOKEN. Set SUPABASE_PROJECT_REF or SUPABASE_URL explicitly so the wrong database is never selected.`
        };
      }
      const chosen = preferredRef
        ? pool.find((p) => String(p?.id || '') === preferredRef)
        : pool[0];
      if (!chosen) {
        return {
          ok: false,
          resolved: false,
          projectCount: projects.length,
          error: `Configured SUPABASE_PROJECT_REF (${preferredRef}) was not found among accessible Supabase projects.`
        };
      }

      const ref = String(chosen?.id || '').trim();
      if (!ref || !/^[a-z0-9]{8,40}$/i.test(ref)) {
        return { ok: false, resolved: false, error: 'Could not determine a valid Supabase project reference.' };
      }

      const keysRes = await fetch(`https://api.supabase.com/v1/projects/${encodeURIComponent(ref)}/api-keys?reveal=true`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (!keysRes.ok) {
        const txt = await keysRes.text().catch(() => '');
        const errMsg = `Management API api-keys HTTP ${keysRes.status}: ${sanitizeErr(txt)}`;
        if (keysRes.status === 401 || keysRes.status === 403) {
          markSupabaseAccessTokenInvalid(errMsg, env);
        }
        return {
          ok: false,
          resolved: false,
          projectCount: projects.length,
          error: errMsg
        };
      }
      const keys: any[] = (await keysRes.json().catch(() => [])) || [];
      const pickKey = (pred: (k: any) => boolean) => {
        const found = keys.find(pred);
        return cleanEnvVal(found?.api_key);
      };
      const serviceKey =
        pickKey((k) => String(k?.name || '').toLowerCase() === 'service_role' && Boolean(k?.api_key)) ||
        pickKey((k) => String(k?.type || '').toLowerCase() === 'secret' && Boolean(k?.api_key));
      const anonKey =
        pickKey((k) => String(k?.name || '').toLowerCase() === 'anon' && Boolean(k?.api_key)) ||
        pickKey((k) => String(k?.type || '').toLowerCase() === 'publishable' && Boolean(k?.api_key));

      if (!serviceKey) {
        return {
          ok: false,
          resolved: false,
          projectCount: projects.length,
          error: 'Supabase Management API did not return a revealed service_role/secret key for this project.'
        };
      }

      env.SUPABASE_URL = `https://${ref}.supabase.co`;
      env.SUPABASE_SERVICE_ROLE_KEY = serviceKey;
      if (anonKey) env.SUPABASE_ANON_KEY = anonKey;
      env.SUPABASE_PROJECT_REF = ref;
      authInvalidState = null;
      accessTokenInvalidState = null;
      resetSupabaseAdminCache();

      return {
        ok: true,
        resolved: true,
        projectName: String(chosen?.name || 'Supabase Project'),
        projectRefHint: `${ref.slice(0, 4)}...${ref.slice(-4)}`,
        projectCount: projects.length
      };
    } catch (err) {
      return {
        ok: false,
        resolved: false,
        error: `Management API auto-connect failed: ${sanitizeErr(err)}`
      };
    }
  };

  if (env !== process.env) {
    return run();
  }
  inFlightProcessAutoResolve = run().finally(() => {
    inFlightProcessAutoResolve = null;
  });
  return inFlightProcessAutoResolve;
}

export async function applySupabaseSqlViaManagementApi(
  sql: string,
  env: NodeJS.ProcessEnv = process.env
): Promise<{ ok: boolean; error?: string }> {
  const accessToken = cleanEnvVal(env.SUPABASE_ACCESS_TOKEN);
  const projectRef = cleanEnvVal(env.SUPABASE_PROJECT_REF) || extractSupabaseProjectRef(cleanEnvVal(env.SUPABASE_URL));
  if (!accessToken || isPlaceholderVal(accessToken)) {
    return { ok: false, error: 'SUPABASE_ACCESS_TOKEN is absent from this runtime.' };
  }
  if (isSupabaseAccessTokenInvalid(env)) {
    return {
      ok: false,
      error: accessTokenInvalidState?.reason || 'SUPABASE_ACCESS_TOKEN was rejected by Supabase Management API.'
    };
  }
  if (!projectRef) {
    return { ok: false, error: 'Could not derive Supabase project reference from SUPABASE_URL.' };
  }
  try {
    const res = await fetch(`https://api.supabase.com/v1/projects/${encodeURIComponent(projectRef)}/database/query`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ query: sql })
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let parsedMsg = text;
      try {
        const j = JSON.parse(text);
        parsedMsg = j?.message || j?.error || text;
      } catch {
        /* raw text fallback */
      }
      const errMsg = `Management API HTTP ${res.status}: ${sanitizeErr(parsedMsg)}`;
      if (res.status === 401 || res.status === 403) {
        markSupabaseAccessTokenInvalid(errMsg, env);
      }
      return { ok: false, error: errMsg };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `Management API request failed: ${sanitizeErr(err)}` };
  }
}

/**
 * Returns the server-side Supabase admin client using SUPABASE_SERVICE_ROLE_KEY.
 * Returns null if SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is absent.
 */
export function getSupabaseAdmin(env: NodeJS.ProcessEnv = process.env): SupabaseClient | null {
  const status = getSupabaseConfigStatus(env);
  if (!status.configured) return null;
  const url = cleanEnvVal(env.SUPABASE_URL);
  const serviceKey = cleanEnvVal(env.SUPABASE_SERVICE_ROLE_KEY);

  const sig = `${url.length}:${serviceKey.length}:${url.slice(-8)}`;
  if (cachedClient && cachedSignature === sig) return cachedClient;

  cachedClient = createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    },
    global: {
      headers: {
        'X-Client-Info': 'trend-ware-nepal-express'
      }
    }
  });
  cachedSignature = sig;
  return cachedClient;
}

export function requireSupabaseAdmin(env: NodeJS.ProcessEnv = process.env): SupabaseClient {
  const client = getSupabaseAdmin(env);
  if (!client) {
    throw new Error('Supabase environment variables are not configured.');
  }
  return client;
}

export interface FetchAllRowsOptions {
  orderColumn?: string;
  ascending?: boolean;
  pageSize?: number;
  maxRows?: number;
}

/**
 * Paginated helper that defeats PostgREST's default 1,000-row cap cleanly.
 * Accepts either `(client, table, select, options)` or `(table, select, options)`.
 */
export async function fetchAllRows<T = Record<string, any>>(
  table: string,
  select?: string,
  options?: FetchAllRowsOptions
): Promise<T[]>;
export async function fetchAllRows<T = Record<string, any>>(
  client: SupabaseClient,
  table: string,
  select?: string,
  options?: FetchAllRowsOptions
): Promise<T[]>;
export async function fetchAllRows<T = Record<string, any>>(
  clientOrTable: SupabaseClient | string,
  tableOrSelect?: string,
  selectOrOptions: string | FetchAllRowsOptions = '*',
  maybeOptions?: FetchAllRowsOptions
): Promise<T[]> {
  let client: SupabaseClient | null;
  let table: string;
  let select: string;
  let options: FetchAllRowsOptions | undefined;

  if (typeof clientOrTable === 'string') {
    client = getSupabaseAdmin();
    if (!client) return [];
    table = clientOrTable;
    select = typeof tableOrSelect === 'string' && tableOrSelect.length > 0 ? tableOrSelect : '*';
    options = typeof selectOrOptions === 'object' ? selectOrOptions : maybeOptions;
  } else {
    client = clientOrTable;
    table = String(tableOrSelect || '');
    select = typeof selectOrOptions === 'string' && selectOrOptions.length > 0 ? selectOrOptions : '*';
    options = maybeOptions;
  }

  const maxRows =
    typeof options?.maxRows === 'number' && Number.isFinite(options.maxRows) && options.maxRows > 0
      ? Math.floor(options.maxRows)
      : Infinity;
  const pageSize = Math.min(1000, Math.max(100, options?.pageSize || 1000), maxRows);
  const out: T[] = [];
  let activeOrderColumn = options?.orderColumn;
  for (let from = 0; out.length < maxRows; from += pageSize) {
    const chunkLimit = Math.min(pageSize, maxRows - out.length);
    let q = client.from(table).select(select).range(from, from + chunkLimit - 1);
    if (activeOrderColumn) {
      q = q.order(activeOrderColumn, { ascending: options?.ascending ?? true });
    }
    let { data, error } = await q;
    if (error && activeOrderColumn && /column .* does not exist/i.test(String(error.message || error))) {
      activeOrderColumn = undefined;
      const retry = await client.from(table).select(select).range(from, from + chunkLimit - 1);
      data = retry.data;
      error = retry.error;
    }
    if (error) throw new Error(`${table} query failed: ${sanitizeErr(error)}`);
    if (!data || data.length === 0) break;
    out.push(...(data as T[]));
    if (data.length < chunkLimit) break;
  }
  return out;
}

export interface BucketEnsureResult {
  ok: boolean;
  created: string[];
  existing: string[];
  errors: Array<{ id: string; error: string }>;
}

export async function ensureSupabaseBuckets(client = getSupabaseAdmin()): Promise<BucketEnsureResult> {
  if (!client) {
    return {
      ok: false,
      created: [],
      existing: [],
      errors: [{ id: '*', error: 'Supabase environment variables are not configured.' }]
    };
  }

  const { data: buckets, error: listErr } = await client.storage.listBuckets();
  if (listErr) {
    return {
      ok: false,
      created: [],
      existing: [],
      errors: [{ id: '*', error: `Storage listBuckets failed: ${sanitizeErr(listErr)}` }]
    };
  }

  const have = new Set((buckets || []).map((b) => b.id));
  const created: string[] = [];
  const existing: string[] = [];
  const errors: Array<{ id: string; error: string }> = [];

  for (const spec of SUPABASE_BUCKETS) {
    if (have.has(spec.id)) {
      existing.push(spec.id);
      continue;
    }
    const { error: createErr } = await client.storage.createBucket(spec.id, {
      public: spec.public,
      fileSizeLimit: spec.fileSizeLimit,
      allowedMimeTypes: spec.allowedMimeTypes
    });
    if (createErr) {
      errors.push({ id: spec.id, error: sanitizeErr(createErr) });
    } else {
      created.push(spec.id);
    }
  }

  return {
    ok: errors.length === 0,
    created,
    existing,
    errors
  };
}

export interface SupabaseReadinessReport {
  checkedAt: string;
  env: {
    SUPABASE_URL: 'PRESENT' | 'ABSENT';
    SUPABASE_ANON_KEY: 'PRESENT' | 'ABSENT';
    SUPABASE_SERVICE_ROLE_KEY: 'PRESENT' | 'ABSENT';
  };
  storage: {
    reachable: boolean;
    bucketsReady: string[];
    bucketsMissing: string[];
    error?: string;
  };
  schema: {
    applied: boolean;
    tablesChecked: number;
    tablesPresent: string[];
    tablesMissing: string[];
    error?: string;
  };
  readyForBackfill: boolean;
}

const PROBE_TABLES = [
  'store_settings',
  'staff_credentials',
  'customers',
  'product_groups',
  'products',
  'orders',
  'sales_ledger',
  'promo_codes',
  'product_feedback',
  'customer_messages',
  'trash_items',
  'audit_logs'
] as const;

export interface TableCountProbeResult {
  exists: boolean;
  count: number | null;
  error?: string;
}

/**
 * Counts rows in a table using HTTP GET with limit(0) + count=exact.
 * IMPORTANT: Avoids PostgREST/postgrest-js `{ head: true }` because HTTP 404 HEAD responses
 * have an empty body, which postgrest-js v2 converts into status 204 with error=null!
 */
export async function probeTableCount(client: SupabaseClient, table: string): Promise<TableCountProbeResult> {
  try {
    const { count, error } = await client.from(table).select('*', { count: 'exact' }).limit(0);
    if (!error) {
      return { exists: true, count: count ?? 0 };
    }
    if (error.code === 'PGRST205' || error.code === '42P01' || /could not find the table/i.test(error.message || '')) {
      return { exists: false, count: null, error: `${error.code || 'PGRST205'}: ${sanitizeErr(error)}` };
    }
    return { exists: false, count: null, error: `${error.code || 'ERR'}: ${sanitizeErr(error)}` };
  } catch (err) {
    return { exists: false, count: null, error: sanitizeErr(err) };
  }
}

export async function checkSupabaseReadiness(env: NodeJS.ProcessEnv = process.env): Promise<SupabaseReadinessReport> {
  const status = getSupabaseConfigStatus(env);
  const baseEnv = {
    SUPABASE_URL: status.urlPresent ? 'PRESENT' : 'ABSENT',
    SUPABASE_ANON_KEY: status.anonKeyPresent ? 'PRESENT' : 'ABSENT',
    SUPABASE_SERVICE_ROLE_KEY: status.serviceRoleKeyPresent ? 'PRESENT' : 'ABSENT'
  } as const;

  const client = getSupabaseAdmin(env);
  if (!client) {
    return {
      checkedAt: new Date().toISOString(),
      env: { ...baseEnv },
      storage: {
        reachable: false,
        bucketsReady: [],
        bucketsMissing: SUPABASE_BUCKETS.map((b) => b.id),
        error: 'Supabase credentials are absent from this runtime.'
      },
      schema: {
        applied: false,
        tablesChecked: PROBE_TABLES.length,
        tablesPresent: [],
        tablesMissing: [...PROBE_TABLES],
        error: 'Supabase credentials are absent from this runtime.'
      },
      readyForBackfill: false
    };
  }

  // 1. Storage check
  let storageReachable = false;
  let bucketsReady: string[] = [];
  let bucketsMissing: string[] = SUPABASE_BUCKETS.map((b) => b.id);
  let storageError: string | undefined;

  try {
    const { data: buckets, error } = await client.storage.listBuckets();
    if (error) {
      storageError = sanitizeErr(error);
    } else {
      storageReachable = true;
      const have = new Set((buckets || []).map((b) => b.id));
      bucketsReady = SUPABASE_BUCKETS.map((b) => b.id).filter((id) => have.has(id));
      bucketsMissing = SUPABASE_BUCKETS.map((b) => b.id).filter((id) => !have.has(id));
    }
  } catch (err) {
    storageError = sanitizeErr(err);
  }

  // 2. Schema table checks (HTTP GET limit(0) + count=exact probe so missing tables return PGRST205 accurately)
  const probeResults = await Promise.all(
    PROBE_TABLES.map(async (tbl) => ({ tbl, res: await probeTableCount(client, tbl) }))
  );

  const tablesPresent: string[] = [];
  const tablesMissing: string[] = [];
  let schemaError: string | undefined;

  for (const { tbl, res } of probeResults) {
    if (res.exists) {
      tablesPresent.push(tbl);
    } else {
      tablesMissing.push(tbl);
      if (!schemaError && res.error) schemaError = res.error;
    }
  }

  const schemaApplied = tablesMissing.length === 0 && tablesPresent.length === PROBE_TABLES.length;
  const readyForBackfill = storageReachable && schemaApplied && bucketsMissing.length === 0;

  return {
    checkedAt: new Date().toISOString(),
    env: { ...baseEnv },
    storage: {
      reachable: storageReachable,
      bucketsReady,
      bucketsMissing,
      ...(storageError ? { error: storageError } : {})
    },
    schema: {
      applied: schemaApplied,
      tablesChecked: PROBE_TABLES.length,
      tablesPresent,
      tablesMissing,
      ...(schemaError ? { error: schemaError } : {})
    },
    readyForBackfill
  };
}
