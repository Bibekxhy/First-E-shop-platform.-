// CLI runner for Stage 2 idempotent JSON & Media Backfill / Verification.
// Usage:
//   npx tsx scripts/supabase_backfill.ts --dry-run
//   npx tsx scripts/supabase_backfill.ts --verify-only
//   npx tsx scripts/supabase_backfill.ts

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { runSupabaseBackfill, verifySupabaseMigration } from '../src/db/supabaseBackfill.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));

async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const verifyOnly = args.has('--verify-only');

  if (verifyOnly) {
    const res = await verifySupabaseMigration({ dataDir: DATA_DIR });
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.ok ? 0 : 1);
  }

  const report = await runSupabaseBackfill({
    dataDir: DATA_DIR,
    dryRun,
    source: dryRun ? 'cli-dry-run' : 'cli-backfill'
  });

  console.log(`=== Stage 2 Supabase Backfill (${dryRun ? 'DRY RUN' : 'LIVE'}) ===`);
  console.log(`Schema applied : ${report.readiness.schema.applied ? 'YES' : 'NO'} (${report.readiness.schema.tablesPresent.length}/${report.readiness.schema.tablesChecked})`);
  console.log(`Storage ready  : ${report.readiness.storage.reachable ? 'YES' : 'NO'} (${report.readiness.storage.bucketsReady.length}/4)`);
  console.log(`Seq synced     : ${report.sequenceSynced ? 'YES' : 'NO'} (maxOrderNumber=${report.maxOrderNumber})`);

  for (const [tbl, c] of Object.entries(report.tableCounts)) {
    if (c.source > 0 || (c.remote ?? 0) > 0) {
      console.log(`  ${tbl.padEnd(26)} source=${String(c.source).padStart(4)}  written=${String(c.written).padStart(4)}  remote=${c.remote ?? '-'}`);
    }
  }
  for (const m of report.media) {
    console.log(`  bucket:${m.bucket.padEnd(18)} local=${m.localCount} uploaded=${m.uploaded} skipped=${m.skippedExisting} errors=${m.errors.length}`);
  }
  if (report.errors.length) {
    console.error('\nErrors:');
    for (const e of report.errors) console.error(' -', e);
  }
  process.exit(report.ok ? 0 : 1);
}

main().catch((err) => {
  console.error('Backfill CLI error:', (err as any)?.message || err);
  process.exit(1);
});
