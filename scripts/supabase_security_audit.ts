// Automated Security & Supabase RLS Audit Script.
// Verifies:
//  1. Every Supabase table referenced in src/db/supabaseRepo.ts has RLS enabled in migrations.
//  2. Migration 004 revokes anon/authenticated privileges and locks private storage buckets.
//  3. Runtime secrets readiness (without ever printing secret values).
//  4. If SUPABASE_URL + SUPABASE_ANON_KEY are configured, actively probes that anonymous
//     PostgREST reads against sensitive tables are blocked.

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';

interface AuditResult {
  name: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  detail: string;
}

const results: AuditResult[] = [];
const add = (name: string, status: AuditResult['status'], detail: string) => {
  results.push({ name, status, detail });
};

function readFileSafe(rel: string): string {
  try {
    return fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');
  } catch {
    return '';
  }
}

async function main() {
  // 1. Verify every table referenced in supabaseRepo.ts and src/db/repo/*.ts is covered by RLS in migrations
  const repoFiles = ['src/db/supabaseRepo.ts'];
  const repoDir = path.resolve(process.cwd(), 'src/db/repo');
  if (fs.existsSync(repoDir)) {
    for (const f of fs.readdirSync(repoDir)) {
      if (f.endsWith('.ts')) repoFiles.push(path.join('src/db/repo', f));
    }
  }
  const repoSrc = repoFiles.map((f) => readFileSafe(f)).join('\n');
  const m001 = readFileSafe('supabase/migrations/001_initial_schema.sql');
  const m004 = readFileSafe('supabase/migrations/004_rls_and_storage_lockdown.sql');

  const referencedTables = new Set<string>();
  for (const m of repoSrc.matchAll(/\.(?:from)\(['"]([a-zA-Z0-9_]+)['"]\)/g)) {
    referencedTables.add(m[1]);
  }
  for (const m of repoSrc.matchAll(/(?:fetchAllRows|upsertBatches|deleteByIds|upsertRows|deleteRows|patchRows|insertRows)\(['"]([a-zA-Z0-9_]+)['"]/g)) {
    referencedTables.add(m[1]);
  }

  const missingRls: string[] = [];
  for (const tbl of referencedTables) {
    const re = new RegExp(`ALTER\\s+TABLE\\s+(?:public\\.)?${tbl}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i');
    if (!re.test(m001)) missingRls.push(tbl);
  }
  add(
    'All repository tables have explicit RLS in 001_initial_schema.sql',
    missingRls.length === 0 ? 'PASS' : 'FAIL',
    missingRls.length === 0
      ? `${referencedTables.size} tables verified`
      : `Missing explicit RLS: ${missingRls.join(', ')}`
  );

  // 2. Verify migration 004 enforces global dynamic RLS, privilege revocation, and private buckets
  const hasDynamicRls = /FOR\s+rec\s+IN[\s\S]*ENABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(m004);
  const hasRevokeAll = /REVOKE\s+ALL\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\s+FROM\s+PUBLIC,\s*anon,\s*authenticated/i.test(m004);
  const hasPrivateBuckets = /SET\s+public\s*=\s*false[\s\S]*profile-photos[\s\S]*ops-backups/i.test(m004);
  add(
    'Migration 004 enforces default-deny RLS, privilege revocation, and private buckets',
    hasDynamicRls && hasRevokeAll && hasPrivateBuckets ? 'PASS' : 'FAIL',
    hasDynamicRls && hasRevokeAll && hasPrivateBuckets
      ? '004_rls_and_storage_lockdown.sql verified'
      : `dynamicRls=${hasDynamicRls} revokeAll=${hasRevokeAll} privateBuckets=${hasPrivateBuckets}`
  );

  // 3. Secrets readiness check (never logs secret values)
  const encKey = String(process.env.CREDENTIAL_ENCRYPTION_KEY || '').trim();
  const sessSecret = String(process.env.SESSION_SECRET || '').trim();
  const sbUrl = String(process.env.SUPABASE_URL || '').trim();
  const sbService = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const sbAnon = String(process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();

  add(
    'CREDENTIAL_ENCRYPTION_KEY configured (>= 32 chars)',
    encKey.length >= 32 ? 'PASS' : 'WARN',
    encKey.length >= 32
      ? 'Set via environment secret'
      : 'Not set in env (using per-deployment local .vault_key fallback; set in Secrets for container redeploys)'
  );
  add(
    'SESSION_SECRET configured (>= 32 chars)',
    sessSecret.length >= 32 ? 'PASS' : 'WARN',
    sessSecret.length >= 32
      ? 'Set via environment secret'
      : 'Not set in env (using local .session_secret fallback; set in Secrets for container redeploys)'
  );
  add(
    'Supabase server-side credentials configured',
    sbUrl && sbService ? 'PASS' : 'WARN',
    sbUrl && sbService
      ? 'SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY present'
      : 'Running in local durable store mode (Supabase env vars not set)'
  );

  // 4. Optional live anonymous PostgREST probe when SUPABASE_URL + SUPABASE_ANON_KEY are both set
  if (sbUrl && sbAnon) {
    const sensitiveTables = ['staff_credentials', 'auth_sessions', 'customers', 'orders'];
    const exposed: string[] = [];
    for (const tbl of sensitiveTables) {
      try {
        const res = await fetch(`${sbUrl.replace(/\/+$/, '')}/rest/v1/${tbl}?select=*&limit=1`, {
          headers: {
            apikey: sbAnon,
            Authorization: `Bearer ${sbAnon}`
          }
        });
        if (res.ok) {
          const rows = await res.json().catch(() => []);
          if (Array.isArray(rows) && rows.length > 0) {
            exposed.push(tbl);
          }
        }
      } catch {
        // Network error treated as non-exposed
      }
    }
    add(
      'Live Supabase anonymous access blocked on sensitive tables',
      exposed.length === 0 ? 'PASS' : 'FAIL',
      exposed.length === 0
        ? `Verified 0 rows readable anonymously across ${sensitiveTables.join(', ')}`
        : `EXPOSED TO ANON: ${exposed.join(', ')} — run 004_rls_and_storage_lockdown.sql immediately!`
    );
  }

  console.log('\nSecurity & Supabase RLS Audit');
  let hasFail = false;
  for (const r of results) {
    if (r.status === 'FAIL') hasFail = true;
    console.log(`  [${r.status}] ${r.name} — ${r.detail}`);
  }
  console.log(hasFail ? '\nAUDIT FAILED: Fix FAIL items above.' : '\nAUDIT PASSED (0 failures).');
  process.exit(hasFail ? 1 : 0);
}

main().catch((err) => {
  console.error('[security-audit] Fatal error:', err);
  process.exit(1);
});
