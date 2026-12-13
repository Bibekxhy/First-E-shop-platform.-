// Automated Backup, Restore Drill & Supabase Integrity Auditor.
// Runs a non-destructive disaster-recovery drill into a temporary directory,
// validates secret scrubbing, SHA-256 archive tamper detection, referential integrity,
// and optional live Supabase parity without ever mutating live shop or cloud data.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { encodeBackup, decodeBackup, verifyBackup, type BackupSource } from '../ops/backups.ts';
import { applyBackup } from '../storage/restoreBackup.ts';
import { writeJsonDurable, readJsonDurable } from '../storage/durableStore.ts';
import { isSupabaseConfigured, sanitizeErr } from './supabaseAdmin.ts';
import { hydrateAllFromSupabase } from './supabaseRepo.ts';

export interface DrillCheckResult {
  name: string;
  ok: boolean;
  severity: 'error' | 'warn';
  detail?: string;
}

export interface BackupDrillReport {
  ok: boolean;
  ranAt: string;
  durationMs: number;
  mode: 'supabase+local' | 'local-only';
  archiveBytes: number;
  sha256: string;
  counts: {
    customers: number;
    orders: number;
    groups: number;
    products: number;
    promos: number;
    feedback: number;
    directChats: number;
    salesLedger: number;
  };
  cloudParity?: {
    checked: boolean;
    ok: boolean;
    diffs: string[];
  };
  checks: DrillCheckResult[];
}

export interface BackupDrillSource extends BackupSource {
  directChats?: any[];
  salesLedger?: any[];
}

const SECRET_FIELDS = [
  'ownerPasswordHash',
  'servicePasskeyHash',
  'smtpPass',
  'esewaSecret',
  'driverSecret',
  'integrationTokens',
  'driverKeys'
];

let lastReport: BackupDrillReport | null = null;
let lastReportFilePath: string | null = null;

function scrubSettingsForBackup(rawSettings: any): Record<string, any> {
  const clean: Record<string, any> = { ...(rawSettings && typeof rawSettings === 'object' ? rawSettings : {}) };
  for (const field of SECRET_FIELDS) {
    delete clean[field];
  }
  return clean;
}

function countProducts(groups: any[] | null | undefined): number {
  if (!Array.isArray(groups)) return 0;
  let total = 0;
  for (const g of groups) {
    if (Array.isArray(g?.items)) total += g.items.length;
  }
  return total;
}

function auditReferentialIntegrity(src: BackupDrillSource): DrillCheckResult[] {
  const checks: DrillCheckResult[] = [];
  const customers = Array.isArray(src.customers) ? src.customers : [];
  const orders = Array.isArray(src.orders) ? src.orders : [];
  const groups = Array.isArray(src.groups) ? src.groups : [];
  const chats = Array.isArray(src.directChats) ? src.directChats : [];

  // 1. Unique customer numbers
  const custNums = new Set<string>();
  let dupCustomers = 0;
  for (const c of customers) {
    const num = String(c?.customerNumber || '').trim();
    if (!num) continue;
    if (custNums.has(num)) dupCustomers += 1;
    else custNums.add(num);
  }
  checks.push({
    name: 'Unique customer numbers',
    ok: dupCustomers === 0,
    severity: 'warn',
    detail: dupCustomers ? `${dupCustomers} duplicate customerNumber(s)` : `${custNums.size} unique`
  });

  // 2. Unique order IDs & valid non-negative totals
  const orderIds = new Set<string>();
  let dupOrders = 0;
  let badOrderTotals = 0;
  for (const o of orders) {
    const id = String(o?.id || '').trim();
    if (id) {
      if (orderIds.has(id)) dupOrders += 1;
      else orderIds.add(id);
    }
    const tot = Number(o?.totalPrice ?? o?.total ?? 0);
    if (!Number.isFinite(tot) || tot < 0) badOrderTotals += 1;
  }
  checks.push({
    name: 'Unique order IDs',
    ok: dupOrders === 0,
    severity: 'error',
    detail: dupOrders ? `${dupOrders} duplicate order ID(s)` : `${orderIds.size} unique`
  });
  checks.push({
    name: 'Valid order monetary totals',
    ok: badOrderTotals === 0,
    severity: 'warn',
    detail: badOrderTotals ? `${badOrderTotals} order(s) with invalid/negative total` : 'All totals valid'
  });

  // 3. Unique product IDs across catalog
  const productIds = new Set<string>();
  let dupProducts = 0;
  for (const g of groups) {
    if (!Array.isArray(g?.items)) continue;
    for (const it of g.items) {
      const id = String(it?.id || '').trim();
      if (!id) continue;
      if (productIds.has(id)) dupProducts += 1;
      else productIds.add(id);
    }
  }
  checks.push({
    name: 'Unique catalog product IDs',
    ok: dupProducts === 0,
    severity: 'warn',
    detail: dupProducts ? `${dupProducts} duplicate product ID(s)` : `${productIds.size} unique`
  });

  // 4. Direct chat thread structure
  let malformedChats = 0;
  for (const th of chats) {
    if (!th || !String(th.customerNumber || '').trim() || !Array.isArray(th.messages)) {
      malformedChats += 1;
    }
  }
  checks.push({
    name: 'Direct chat threads well-formed',
    ok: malformedChats === 0,
    severity: 'warn',
    detail: malformedChats ? `${malformedChats} malformed thread(s)` : `${chats.length} valid`
  });

  return checks;
}

export async function runSupabaseBackupDrill(
  source: BackupDrillSource,
  opts: {
    includeCloudParity?: boolean;
    persistReportDir?: string;
  } = {}
): Promise<BackupDrillReport> {
  const startedAt = Date.now();
  const checks: DrillCheckResult[] = [];
  const customers = Array.isArray(source.customers) ? source.customers : [];
  const orders = Array.isArray(source.orders) ? source.orders : [];
  const groups = Array.isArray(source.groups) ? source.groups : [];
  const promos = Array.isArray(source.promos) ? source.promos : [];
  const feedback = Array.isArray(source.feedback) ? source.feedback : [];
  const directChats = Array.isArray(source.directChats) ? source.directChats : [];
  const salesLedger = Array.isArray(source.salesLedger) ? source.salesLedger : [];

  const scrubbedSettings = scrubSettingsForBackup(source.settings);
  const scrubbedSource: BackupSource = {
    gv: Number(source.gv) || 0,
    sv: Number(source.sv) || 0,
    ov: Number(source.ov) || 0,
    pv: Number(source.pv) || 0,
    groups,
    settings: scrubbedSettings,
    orders,
    customers,
    feedback,
    promos
  };

  // 1. Encode checksummed backup archive (never include credential secrets)
  const encoded = encodeBackup(scrubbedSource, null);
  const decoded = decodeBackup(encoded.data);
  checks.push({
    name: 'Checksummed backup archive encodes & decodes cleanly',
    ok: decoded.ok,
    severity: 'error',
    detail: decoded.ok ? `${encoded.data.length} bytes gzipped` : decoded.error
  });

  // 2. Verify secrets were scrubbed from exported settings
  const settingsJson = JSON.stringify(decoded.ok ? decoded.body?.settings || {} : {});
  const leakedSecrets = SECRET_FIELDS.filter((f) => settingsJson.includes(`"${f}"`));
  const leakedCiphertext = /"enc:v[12]:/.test(settingsJson);
  checks.push({
    name: 'No password hashes or encrypted secrets leaked into backup',
    ok: leakedSecrets.length === 0 && !leakedCiphertext,
    severity: 'error',
    detail: leakedSecrets.length || leakedCiphertext
      ? `Leaked: ${[...leakedSecrets, ...(leakedCiphertext ? ['enc:v*'] : [])].join(', ')}`
      : 'All secret fields stripped'
  });

  // 3. Verify SHA-256 tamper detection rejects corrupted archives
  let tamperRejected = false;
  try {
    const parsedWrap = JSON.parse(zlib.gunzipSync(encoded.data).toString('utf8'));
    parsedWrap.payload = String(parsedWrap.payload || '') + ' ';
    const tamperedBuf = zlib.gzipSync(JSON.stringify(parsedWrap));
    const tamperedResult = decodeBackup(tamperedBuf);
    tamperRejected = !tamperedResult.ok && /checksum/i.test(tamperedResult.error);
  } catch {
    tamperRejected = false;
  }
  checks.push({
    name: 'SHA-256 tamper check rejects modified backups',
    ok: tamperRejected,
    severity: 'error',
    detail: tamperRejected ? 'Tampered archive rejected' : 'Tampered archive was not rejected'
  });

  // 4. Ops archive verification in isolated temp directory
  const verified = verifyBackup(encoded.data);
  checks.push({
    name: 'Isolated archive verification passes',
    ok: verified.ok,
    severity: 'error',
    detail: verified.ok ? 'Temp restore counts & manifest match' : verified.checks.filter((c) => !c.ok).map((c) => c.name).join('; ')
  });

  // 5. Full disaster-recovery restore drill using applyBackup() into a fresh temporary store
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-restore-drill-'));
  try {
    const freshStorePath = path.join(tmpDir, 'store.json');
    const freshCriticalPath = path.join(tmpDir, 'customers_orders.json');
    const initialFresh = {
      gv: 1,
      sv: 1,
      ov: 0,
      groups: [],
      settings: {
        ownerId: 'owner',
        ownerPasswordHash: 'DRILL-FRESH-OWNER-HASH',
        serviceId: 'service',
        servicePasskeyHash: 'DRILL-FRESH-SERVICE-HASH'
      },
      orders: [],
      customers: []
    };
    writeJsonDurable(freshStorePath, initialFresh);

    const shopBackupPayload = {
      kind: 'shop-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      customers,
      orders,
      groups,
      settings: scrubbedSettings
    };
    const restored = applyBackup(readJsonDurable(freshStorePath).data || {}, shopBackupPayload);
    writeJsonDurable(freshStorePath, restored);
    writeJsonDurable(freshCriticalPath, {
      customers: restored.customers,
      orders: restored.orders
    });

    const rereadStore = readJsonDurable(freshStorePath).data as any;
    const rereadCrit = readJsonDurable(freshCriticalPath).data as any;
    const countsMatch =
      Array.isArray(rereadStore?.customers) &&
      rereadStore.customers.length === customers.length &&
      Array.isArray(rereadStore?.orders) &&
      rereadStore.orders.length === orders.length &&
      Array.isArray(rereadStore?.groups) &&
      rereadStore.groups.length === groups.length &&
      Array.isArray(rereadCrit?.customers) &&
      rereadCrit.customers.length === customers.length &&
      Array.isArray(rereadCrit?.orders) &&
      rereadCrit.orders.length === orders.length;
    const loginsPreserved =
      rereadStore?.settings?.ownerPasswordHash === 'DRILL-FRESH-OWNER-HASH' &&
      rereadStore?.settings?.servicePasskeyHash === 'DRILL-FRESH-SERVICE-HASH';
    const versionsBumped = Number(rereadStore?.gv) > 1 && Number(rereadStore?.sv) > 1 && Number(rereadStore?.ov) > 0;

    checks.push({
      name: 'Disaster-recovery restore drill round-trips store & preserves logins',
      ok: countsMatch && loginsPreserved && versionsBumped,
      severity: 'error',
      detail: countsMatch && loginsPreserved && versionsBumped
        ? `Restored ${customers.length} customers, ${orders.length} orders, ${groups.length} groups`
        : `countsMatch=${countsMatch} loginsPreserved=${loginsPreserved} versionsBumped=${versionsBumped}`
    });
  } catch (err) {
    checks.push({
      name: 'Disaster-recovery restore drill round-trips store & preserves logins',
      ok: false,
      severity: 'error',
      detail: sanitizeErr(err)
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 6. Referential & data integrity audit
  checks.push(...auditReferentialIntegrity(source));

  // 7. Optional live Supabase cloud parity check (strictly read-only)
  let cloudParity: BackupDrillReport['cloudParity'];
  const supabaseActive = isSupabaseConfigured();
  if (supabaseActive && opts.includeCloudParity !== false) {
    const diffs: string[] = [];
    try {
      const hyd = await hydrateAllFromSupabase();
      const cloudShared = hyd.shared || {};
      const compareCount = (label: string, localLen: number, cloudArr: unknown) => {
        const cloudLen = Array.isArray(cloudArr) ? cloudArr.length : 0;
        if (localLen !== cloudLen) {
          diffs.push(`${label}: local=${localLen}, cloud=${cloudLen}`);
        }
      };
      compareCount('customers', customers.length, cloudShared.customers);
      compareCount('orders', orders.length, cloudShared.orders);
      compareCount('groups', groups.length, cloudShared.groups);
      compareCount('promos', promos.length, cloudShared.promos);
      compareCount('feedback', feedback.length, cloudShared.feedback);
      compareCount('directChats', directChats.length, cloudShared.directChats);
      compareCount('salesLedger', salesLedger.length, cloudShared.salesLedger);

      cloudParity = { checked: true, ok: diffs.length === 0, diffs };
      checks.push({
        name: 'Supabase cloud parity matches local store',
        ok: diffs.length === 0,
        severity: 'warn',
        detail: diffs.length === 0 ? 'All cloud tables match local counts' : diffs.join('; ')
      });
    } catch (err) {
      const msg = sanitizeErr(err);
      cloudParity = { checked: true, ok: false, diffs: [`hydration error: ${msg}`] };
      checks.push({
        name: 'Supabase cloud parity matches local store',
        ok: false,
        severity: 'warn',
        detail: msg
      });
    }
  }

  const hardFailures = checks.filter((c) => !c.ok && c.severity === 'error');
  const report: BackupDrillReport = {
    ok: hardFailures.length === 0,
    ranAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    mode: supabaseActive ? 'supabase+local' : 'local-only',
    archiveBytes: encoded.data.length,
    sha256: encoded.manifest.sha256,
    counts: {
      customers: customers.length,
      orders: orders.length,
      groups: groups.length,
      products: countProducts(groups),
      promos: promos.length,
      feedback: feedback.length,
      directChats: directChats.length,
      salesLedger: salesLedger.length
    },
    ...(cloudParity ? { cloudParity } : {}),
    checks
  };

  lastReport = report;
  if (opts.persistReportDir) {
    try {
      fs.mkdirSync(opts.persistReportDir, { recursive: true });
      const file = path.join(opts.persistReportDir, 'last_backup_drill.json');
      lastReportFilePath = file;
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(report, null, 2), 'utf8');
      fs.renameSync(tmp, file);
    } catch { /* non-fatal report cache */ }
  }

  return report;
}

export function loadLastBackupDrillReport(dataDir?: string): BackupDrillReport | null {
  if (lastReport) return lastReport;
  const target = dataDir ? path.join(dataDir, 'last_backup_drill.json') : lastReportFilePath;
  if (!target) return null;
  try {
    if (fs.existsSync(target)) {
      const parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
      if (parsed && typeof parsed.ranAt === 'string' && Array.isArray(parsed.checks)) {
        lastReport = parsed as BackupDrillReport;
        return lastReport;
      }
    }
  } catch { /* ignore */ }
  return null;
}

export function backupDrillHealthCheck(dataDir?: string): { name: string; level: 'ok' | 'warn' | 'fail'; detail: string } {
  const report = loadLastBackupDrillReport(dataDir);
  if (!report) {
    return {
      name: 'Backup & restore drill',
      level: 'warn',
      detail: 'No restore drill recorded yet (runs automatically after startup).'
    };
  }
  const ageHours = Math.max(0, (Date.now() - Date.parse(report.ranAt)) / 3_600_000);
  const failedHard = report.checks.filter((c) => !c.ok && c.severity === 'error');
  const warnings = report.checks.filter((c) => !c.ok && c.severity === 'warn');

  if (failedHard.length > 0) {
    return {
      name: 'Backup & restore drill',
      level: 'fail',
      detail: `Failed (${failedHard.map((c) => c.name).join(', ')}) at ${report.ranAt}.`
    };
  }
  if (warnings.length > 0 || ageHours > 48) {
    const parts: string[] = [];
    if (warnings.length > 0) parts.push(`${warnings.length} warning(s): ${warnings.map((w) => w.detail || w.name).join('; ')}`);
    if (ageHours > 48) parts.push(`last drill ${Math.round(ageHours)}h ago`);
    return {
      name: 'Backup & restore drill',
      level: 'warn',
      detail: parts.join(' | ')
    };
  }
  const shortHash = crypto.createHash('sha256').update(report.sha256).digest('hex').slice(0, 8);
  return {
    name: 'Backup & restore drill',
    level: 'ok',
    detail: `Verified ${report.counts.customers} customers, ${report.counts.orders} orders, ${report.counts.products} products (${report.durationMs}ms, ref ${shortHash}).`
  };
}

export function resetBackupDrillStateForTests(): void {
  lastReport = null;
  lastReportFilePath = null;
}
