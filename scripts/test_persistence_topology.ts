/**
 * Automated Persistence Unification, Health Draining & Multi-Instance Scalability Tests.
 * Run: npx tsx scripts/test_persistence_topology.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  resolvePersistenceTopology,
  summarizeActiveTopology
} from '../src/ops/durable/persistenceTopology';
import { shallowHealth } from '../src/ops/health';
import { goLiveChecks } from '../src/ops/goLiveCheck';

const root = path.resolve(process.cwd());
let passed = 0;

const check = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  [PASS] ${name}`);
};

console.log('Running Persistence Topology & Graceful Shutdown Tests...');

check('auto mode prioritizes Supabase -> Firestore -> file and warns on dual-cloud ambiguity', () => {
  const plan = resolvePersistenceTopology({
    env: { OPS_DURABLE_DIR: '/var/backups/shop-durable' },
    dataDir: '/app/data',
    supabaseAvailable: true,
    firestoreAvailable: true
  });
  assert.equal(plan.preference, 'auto');
  assert.equal(plan.disabled, false);
  assert.equal(plan.dualCloudConfigured, true);
  assert.deepEqual(plan.candidateOrder, ['supabase', 'firestore', 'file']);
  assert.ok(plan.warnings.some((w) => w.includes('Both Supabase and Firestore')), 'Must warn on dual-cloud ambiguity');

  const active = summarizeActiveTopology(plan, 'supabase');
  assert.equal(active.activeBackend, 'supabase');
  assert.equal(active.persistenceMode, 'cloud-replicated');
  assert.equal(active.multiInstanceMode, 'single-writer-cloud-backed');
});

check('explicit OPS_DURABLE_BACKEND=firestore pins single authoritative backend without dual-cloud warning', () => {
  const plan = resolvePersistenceTopology({
    env: { OPS_DURABLE_BACKEND: 'firestore' },
    dataDir: '/app/data',
    supabaseAvailable: true,
    firestoreAvailable: true
  });
  assert.equal(plan.preference, 'firestore');
  assert.deepEqual(plan.candidateOrder, ['firestore']);
  assert.equal(plan.warnings.length, 0, 'Pinned backend must not emit ambiguity warning');

  const active = summarizeActiveTopology(plan, 'firestore');
  assert.equal(active.activeBackend, 'firestore');
  assert.equal(active.persistenceMode, 'cloud-replicated');
});

check('OPS_DURABLE_DISABLE=1 pauses mirroring and reports clear warning when cloud keys exist', () => {
  const plan = resolvePersistenceTopology({
    env: { OPS_DURABLE_DISABLE: '1' },
    dataDir: '/app/data',
    supabaseAvailable: true,
    firestoreAvailable: false
  });
  assert.equal(plan.disabled, true);
  assert.deepEqual(plan.candidateOrder, []);
  assert.ok(plan.warnings.some((w) => w.includes('OPS_DURABLE_DISABLE=1')));

  const active = summarizeActiveTopology(plan, null);
  assert.equal(active.activeBackend, 'none');
  assert.equal(active.persistenceMode, 'ephemeral-local');
  assert.equal(active.multiInstanceMode, 'single-instance-only');
});

check('OPS_DURABLE_DIR rejects nesting inside DATA_DIR (path confinement)', () => {
  const nested = resolvePersistenceTopology({
    env: { OPS_DURABLE_DIR: '/app/data/sub-backup' },
    dataDir: '/app/data',
    supabaseAvailable: false,
    firestoreAvailable: false
  });
  assert.equal(nested.fileDirResolved, null);
  assert.ok(nested.fileDirError && nested.fileDirError.includes('OUTSIDE'), 'Nested OPS_DURABLE_DIR must be rejected');

  const same = resolvePersistenceTopology({
    env: { OPS_DURABLE_DIR: '/app/data' },
    dataDir: '/app/data',
    supabaseAvailable: false,
    firestoreAvailable: false
  });
  assert.equal(same.fileDirResolved, null);
  assert.ok(same.fileDirError, 'Equal OPS_DURABLE_DIR must be rejected');

  const external = resolvePersistenceTopology({
    env: { OPS_DURABLE_DIR: '/mnt/persistent-durable' },
    dataDir: '/app/data',
    supabaseAvailable: false,
    firestoreAvailable: false
  });
  assert.equal(external.fileDirError, null);
  assert.equal(external.fileDirResolved, path.resolve('/mnt/persistent-durable'));
});

check('shallowHealth switches cleanly from ok to draining without leaking secrets', () => {
  const healthy = shallowHealth(false);
  assert.equal(healthy.status, 'ok');
  assert.equal(typeof healthy.uptimeSeconds, 'number');

  const draining = shallowHealth(true);
  assert.equal(draining.status, 'draining');
  assert.deepEqual(Object.keys(draining).sort(), ['status', 'time', 'uptimeSeconds']);
});

check('goLiveChecks surfaces Persistence & Scaling Topology status cleanly', () => {
  const prodOk = goLiveChecks({
    isProduction: true,
    env: {
      SESSION_SECRET: 'a'.repeat(64),
      CREDENTIAL_ENCRYPTION_KEY: 'b'.repeat(64),
      APP_URL: 'https://shop.example.com'
    },
    durableConfigured: true,
    persistenceTopology: {
      preference: 'supabase',
      disabled: false,
      activeBackend: 'supabase',
      persistenceMode: 'cloud-replicated',
      multiInstanceMode: 'single-writer-cloud-backed',
      dualCloudConfigured: false,
      warnings: []
    },
    credentialSource: 'file',
    emailConfigured: true,
    sessionSecretEnvSet: true
  });
  const topoCheck = prodOk.find((c) => c.name === 'Persistence & Scaling Topology');
  assert.ok(topoCheck, 'goLiveChecks must include Persistence & Scaling Topology check');
  assert.equal(topoCheck.level, 'ok');
  assert.ok(topoCheck.detail.includes('max-instances=1'));

  const prodFail = goLiveChecks({
    isProduction: true,
    env: {},
    durableConfigured: false,
    persistenceTopology: {
      preference: 'auto',
      disabled: false,
      activeBackend: 'none',
      persistenceMode: 'ephemeral-local',
      multiInstanceMode: 'single-instance-only',
      dualCloudConfigured: false,
      warnings: []
    },
    credentialSource: 'file',
    emailConfigured: true,
    sessionSecretEnvSet: true
  });
  const failTopo = prodFail.find((c) => c.name === 'Persistence & Scaling Topology');
  assert.equal(failTopo?.level, 'fail', 'Production ephemeral-local must fail topology readiness check');
});

check('server.ts wires idempotent 503 draining and awaits cloud flushes on graceful shutdown', () => {
  const srv = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');
  assert.ok(srv.includes('isDraining: () => shuttingDown'), 'server.ts must wire isDraining into opsDeps');
  assert.ok(srv.includes('if (shuttingDown) return;'), 'shutdown handler must be idempotent');
  assert.ok(srv.includes('Promise.allSettled(['), 'shutdown handler must await pending cloud/image flushes before exit');
  assert.ok(srv.includes("durableRef.pushNow('graceful-shutdown')"), 'shutdown handler must trigger final cloud mirror push');

  const opsIndex = fs.readFileSync(path.join(root, 'src/ops/index.ts'), 'utf8');
  assert.ok(opsIndex.includes('draining ? 503 : 200'), 'health endpoints must return HTTP 503 during draining');
});

console.log(`\n✔ Persistence Topology & Shutdown Tests passed (${passed}/${passed} checks).`);
