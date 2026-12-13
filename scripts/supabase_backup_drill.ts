// CLI runner for automated non-destructive backup, restore, and Supabase parity drill.
// Usage: npx tsx scripts/supabase_backup_drill.ts [--no-cloud]

import 'dotenv/config';
import path from 'node:path';
import { readJsonDurable } from '../src/storage/durableStore.ts';
import { runSupabaseBackupDrill } from '../src/db/supabaseBackupDrill.ts';

async function main() {
  const args = new Set(process.argv.slice(2));
  const includeCloudParity = !args.has('--no-cloud');
  const dataDir = path.resolve(process.env.DATA_DIR || path.resolve(process.cwd(), 'data'));
  const storeFile = path.join(dataDir, 'store.json');
  const loaded = readJsonDurable(storeFile);
  const store: any = loaded.data || {};

  const report = await runSupabaseBackupDrill(
    {
      gv: Number(store.gv) || 0,
      sv: Number(store.sv) || 0,
      ov: Number(store.ov) || 0,
      pv: Number(store.pv) || 0,
      groups: Array.isArray(store.groups) ? store.groups : [],
      settings: store.settings && typeof store.settings === 'object' ? store.settings : {},
      orders: Array.isArray(store.orders) ? store.orders : [],
      customers: Array.isArray(store.customers) ? store.customers : [],
      feedback: Array.isArray(store.feedback) ? store.feedback : [],
      promos: Array.isArray(store.promos) ? store.promos : [],
      directChats: Array.isArray(store.directChats) ? store.directChats : [],
      salesLedger: Array.isArray(store.salesLedger) ? store.salesLedger : []
    },
    {
      includeCloudParity,
      persistReportDir: dataDir
    }
  );

  console.log(`\nBackup & Restore Drill (${report.mode}) — ${report.durationMs}ms`);
  console.log(
    `Counts: customers=${report.counts.customers}, orders=${report.counts.orders}, groups=${report.counts.groups}, products=${report.counts.products}, promos=${report.counts.promos}, feedback=${report.counts.feedback}, chats=${report.counts.directChats}`
  );
  for (const c of report.checks) {
    const tag = c.ok ? 'PASS' : c.severity === 'error' ? 'FAIL' : 'WARN';
    console.log(`  [${tag}] ${c.name}${c.detail ? ` — ${c.detail}` : ''}`);
  }
  console.log(report.ok ? '\nDRILL PASSED: Backups are verified restorable.' : '\nDRILL FAILED: Inspect errors above.');
  process.exit(report.ok ? 0 : 1);
}

main().catch((err) => {
  console.error('[backup-drill] Fatal error:', err);
  process.exit(1);
});
