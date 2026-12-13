// Read-only Stage 1 pre-migration audit & dry-run verification script.
// Never modifies JSON files, never mutates PostgreSQL, and never prints any secret value.
// Usage: npx tsx scripts/supabase_dry_run.ts

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import {
  CORE_SCHEMA_RPCS,
  CORE_SCHEMA_TABLES,
  checkSupabaseReadiness,
  getSupabaseConfigStatus
} from '../src/db/supabaseAdmin.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));

function readJsonSafe(file: string): any | null {
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function listFilesSafe(dir: string): string[] {
  try {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => !f.startsWith('.'));
  } catch {
    return [];
  }
}

const normPhone = (v: unknown): string => {
  const d = String(v ?? '').replace(/\D/g, '');
  return d.length >= 8 ? d.slice(-10) : '';
};

const normLower = (v: unknown): string => String(v ?? '').trim().toLowerCase();
const normUpper = (v: unknown): string => String(v ?? '').trim().toUpperCase();

async function main() {
  let failures = 0;
  let warnings = 0;

  console.log('=== Trend Ware Nepal — Supabase Migration Dry-Run Audit ===');
  console.log(`Data directory: ${path.relative(ROOT, DATA_DIR) || '.'}`);

  // 1. Validate SQL migration schema completeness
  const migrationFile = path.join(ROOT, 'supabase', 'migrations', '001_initial_schema.sql');
  if (!fs.existsSync(migrationFile)) {
    console.error('[FAIL] Missing supabase/migrations/001_initial_schema.sql');
    process.exit(1);
  }
  const sql = fs.readFileSync(migrationFile, 'utf8');
  const missingTablesInSql = CORE_SCHEMA_TABLES.filter(
    (t) => !new RegExp(`CREATE TABLE IF NOT EXISTS\\s+${t}\\b`, 'i').test(sql)
  );
  const missingRlsInSql = CORE_SCHEMA_TABLES.filter(
    (t) => !new RegExp(`ALTER TABLE\\s+${t}\\s+ENABLE ROW LEVEL SECURITY\\b`, 'i').test(sql)
  );
  const missingRpcsInSql = CORE_SCHEMA_RPCS.filter(
    (r) => !new RegExp(`CREATE OR REPLACE FUNCTION\\s+${r}\\s*\\(`, 'i').test(sql)
  );

  console.log('\n[1/4] SQL Migration Integrity (001_initial_schema.sql)');
  console.log(`  Tables defined : ${CORE_SCHEMA_TABLES.length - missingTablesInSql.length}/${CORE_SCHEMA_TABLES.length}`);
  console.log(`  RLS enforced   : ${CORE_SCHEMA_TABLES.length - missingRlsInSql.length}/${CORE_SCHEMA_TABLES.length}`);
  console.log(`  RPCs defined   : ${CORE_SCHEMA_RPCS.length - missingRpcsInSql.length}/${CORE_SCHEMA_RPCS.length}`);

  if (missingTablesInSql.length || missingRlsInSql.length || missingRpcsInSql.length) {
    failures++;
    if (missingTablesInSql.length) console.error('  [FAIL] Missing tables in SQL:', missingTablesInSql);
    if (missingRlsInSql.length) console.error('  [FAIL] Missing RLS in SQL:', missingRlsInSql);
    if (missingRpcsInSql.length) console.error('  [FAIL] Missing RPCs in SQL:', missingRpcsInSql);
  }

  // 2. Read-only JSON inventory
  const store = readJsonSafe(path.join(DATA_DIR, 'store.json')) || {};
  const creds = readJsonSafe(path.join(DATA_DIR, 'credentials.json'));
  const sessions = readJsonSafe(path.join(DATA_DIR, 'sessions.json')) || [];
  const replacedSessions = readJsonSafe(path.join(DATA_DIR, 'replaced_sessions.json')) || [];
  const blacklistedSessions = readJsonSafe(path.join(DATA_DIR, 'blacklisted_sessions.json')) || [];
  const trash = readJsonSafe(path.join(DATA_DIR, 'trash.json')) || [];
  const driverKeys = readJsonSafe(path.join(DATA_DIR, 'driver_keys.json')) || [];
  const intTokens = readJsonSafe(path.join(DATA_DIR, 'integration_tokens.json')) || [];
  const knownDevices = readJsonSafe(path.join(DATA_DIR, 'known_devices.json')) || {};
  const push = readJsonSafe(path.join(DATA_DIR, 'push.json')) || { subscriptions: {}, pushedMilestones: {} };
  const vapid = readJsonSafe(path.join(DATA_DIR, 'vapid.json'));
  const emailQueue = readJsonSafe(path.join(DATA_DIR, 'email_queue.json')) || [];
  const chatCache = readJsonSafe(path.join(DATA_DIR, 'chat_replies.json')) || {};

  const groups: any[] = Array.isArray(store.groups) ? store.groups : [];
  const products: any[] = groups.flatMap((g) => (Array.isArray(g?.items) ? g.items : []));
  const customers: any[] = Array.isArray(store.customers) ? store.customers : [];
  const orders: any[] = Array.isArray(store.orders) ? store.orders : [];
  const orderItems: any[] = orders.flatMap((o) => (Array.isArray(o?.items) ? o.items : []));
  const salesLedger: any[] = Array.isArray(store.salesLedger) ? store.salesLedger : [];
  const promos: any[] = Array.isArray(store.promos) ? store.promos : [];
  const promoRedemptions: any[] = promos.flatMap((p) => (Array.isArray(p?.redemptions) ? p.redemptions : []));
  const feedback: any[] = Array.isArray(store.feedback) ? store.feedback : [];
  const messages: any[] = Array.isArray(store.messages) ? store.messages : [];
  const directChats: any[] = Array.isArray(store.directChats) ? store.directChats : [];
  const directMessages: any[] = directChats.flatMap((t) => (Array.isArray(t?.messages) ? t.messages : []));
  const reports: any[] = Array.isArray(store.reports) ? store.reports : [];
  const blPhones: any[] = Array.isArray(store.blacklistedPhones) ? store.blacklistedPhones : [];
  const blEmails: any[] = Array.isArray(store.blacklistedEmails) ? store.blacklistedEmails : [];

  const imgFiles = listFilesSafe(path.join(DATA_DIR, 'img'));
  const ogCacheFiles = listFilesSafe(path.join(DATA_DIR, 'og-cache'));
  const profilePhotos = listFilesSafe(path.join(DATA_DIR, 'profile_photos')).filter((f) => f.endsWith('.bin'));
  const pushSubCount = Object.values(push.subscriptions || {}).reduce(
    (sum: number, arr: any) => sum + (Array.isArray(arr) ? arr.length : 0),
    0
  );

  console.log('\n[2/4] Local Data & Media Counts (Read-Only)');
  console.log(`  store_settings       : ${store.settings ? 1 : 0}`);
  console.log(`  staff_credentials    : ${creds ? 1 : 0}`);
  console.log(`  product_groups       : ${groups.length}`);
  console.log(`  products             : ${products.length}`);
  console.log(`  customers            : ${customers.length}`);
  console.log(`  orders               : ${orders.length} (order_items: ${orderItems.length})`);
  console.log(`  sales_ledger         : ${salesLedger.length}`);
  console.log(`  promo_codes          : ${promos.length} (redemptions: ${promoRedemptions.length})`);
  console.log(`  product_feedback     : ${feedback.length}`);
  console.log(`  customer_messages    : ${messages.length}`);
  console.log(`  direct_chat_threads  : ${directChats.length} (messages: ${directMessages.length})`);
  console.log(`  customer_reports     : ${reports.length}`);
  console.log(`  blacklisted          : ${blPhones.length} phone(s), ${blEmails.length} email(s)`);
  console.log(`  push                 : ${pushSubCount} subscription(s), ${Object.keys(push.pushedMilestones || {}).length} milestone(s), vapid=${vapid ? 'yes' : 'no'}`);
  console.log(`  trash_items          : ${Array.isArray(trash) ? trash.length : 0}`);
  console.log(`  driver_keys          : ${Array.isArray(driverKeys) ? driverKeys.length : 0}`);
  console.log(`  integration_tokens   : ${Array.isArray(intTokens) ? intTokens.length : 0}`);
  console.log(`  sessions / revoked   : ${Array.isArray(sessions) ? sessions.length : 0} active, ${(Array.isArray(replacedSessions) ? replacedSessions.length : 0) + (Array.isArray(blacklistedSessions) ? blacklistedSessions.length : 0)} revoked`);
  console.log(`  known_devices        : ${Object.keys(knownDevices || {}).length} bucket(s)`);
  console.log(`  email_queue          : ${Array.isArray(emailQueue) ? emailQueue.length : 0}`);
  console.log(`  chat_reply_cache     : ${Object.keys(chatCache || {}).length}`);
  console.log(`  media files          : img=${imgFiles.length}, og-cache=${ogCacheFiles.length}, profile_photos=${profilePhotos.length}`);

  // 3. Constraint & collision checks against proposed unique indexes
  console.log('\n[3/4] Unique Key, Sequence & Media Integrity Checks');
  const checkDupes = (label: string, values: string[]) => {
    const seen = new Set<string>();
    const dups: string[] = [];
    for (const v of values) {
      if (!v) continue;
      if (seen.has(v)) dups.push(v);
      seen.add(v);
    }
    if (dups.length) {
      failures++;
      console.error(`  [FAIL] Duplicate ${label}: ${dups.slice(0, 5).join(', ')}`);
    } else {
      console.log(`  [OK]   Unique ${label}: ${seen.size} distinct`);
    }
  };

  checkDupes('customers.customerNumber', customers.map((c) => String(c?.customerNumber || '').trim()));
  checkDupes('customers.phone_norm', customers.map((c) => normPhone(c?.phone)));
  checkDupes('customers.username', customers.map((c) => normLower(c?.username)));
  checkDupes('customers.email', customers.map((c) => normLower(c?.email)));
  checkDupes('products.id', products.map((p) => String(p?.id || '').trim()));
  checkDupes('products.code', products.map((p) => normUpper(p?.code)));
  checkDupes('products.slug', products.map((p) => normLower(p?.slug)));
  checkDupes('products.token', products.map((p) => normUpper(p?.token)));
  checkDupes('promo_codes.code', promos.map((p) => normUpper(p?.code)));
  checkDupes('orders.id', orders.map((o) => String(o?.id || '').trim()));
  checkDupes('orders.orderNumber', orders.map((o) => String(Number(o?.orderNumber) || '')));

  const maxOrderNumber = orders.reduce((m, o) => Math.max(m, Number(o?.orderNumber) || 0), 0);
  console.log(`  [OK]   orders_order_number_seq next start: ${maxOrderNumber + 1}`);

  // Referenced local /api/img/ files exist check
  const imgSet = new Set(imgFiles);
  const refMatches = new Set<string>();
  const scanForImgRefs = (node: unknown) => {
    const text = JSON.stringify(node || '');
    for (const m of text.matchAll(/\/api\/img\/([a-f0-9]{40}\.(?:jpg|png|webp|gif))/g)) {
      refMatches.add(m[1]);
    }
  };
  scanForImgRefs(groups);
  scanForImgRefs(store.settings);
  const missingLocalImgs = [...refMatches].filter((name) => !imgSet.has(name));
  if (missingLocalImgs.length) {
    warnings++;
    console.warn(`  [WARN] Referenced /api/img/ files missing from data/img/: ${missingLocalImgs.length} (${missingLocalImgs.slice(0, 3).join(', ')})`);
  } else {
    console.log(`  [OK]   All ${refMatches.size} active /api/img/ references exist locally in data/img/`);
  }

  // 4. Optional live Supabase runtime check (when run inside Preview env; subshells omit AI Studio Secrets)
  console.log('\n[4/4] Supabase Environment & Connectivity Status');
  const envStatus = getSupabaseConfigStatus(process.env);
  console.log(`  SUPABASE_URL              : ${envStatus.urlPresent ? 'PRESENT' : 'ABSENT'}`);
  console.log(`  SUPABASE_ANON_KEY         : ${envStatus.anonKeyPresent ? 'PRESENT' : 'ABSENT'}`);
  console.log(`  SUPABASE_SERVICE_ROLE_KEY : ${envStatus.serviceRoleKeyPresent ? 'PRESENT' : 'ABSENT'}`);

  if (envStatus.configured) {
    const readiness = await checkSupabaseReadiness(process.env);
    console.log(`  Storage reachable         : ${readiness.storage.reachable ? 'YES' : 'NO'}`);
    console.log(`  Buckets ready / missing   : [${readiness.storage.bucketsReady.join(', ')}] / [${readiness.storage.bucketsMissing.join(', ')}]`);
    console.log(`  Schema applied            : ${readiness.schema.applied ? 'YES' : 'NO'} (${readiness.schema.tablesPresent.length}/${readiness.schema.tablesChecked} core tables present)`);
    if (readiness.storage.error) console.log(`  Storage note              : ${readiness.storage.error}`);
    if (readiness.schema.error) console.log(`  Schema note               : ${readiness.schema.error}`);
  } else {
    console.log('  [NOTE] CLI subshells do not receive AI Studio Secrets; verify live connectivity via GET /api/ops/supabase/status on the running Preview server.');
  }

  console.log(`\nSummary: ${failures} failure(s), ${warnings} warning(s)`);
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Dry-run failed:', (err as any)?.message || err);
  process.exit(1);
});
