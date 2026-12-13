// Tests for: benign WebSocket client error filtering, safe paused-sync reconciliation,
// forced repair lockout bypass, and Head Agent escalated resolution.
// Run: node_modules/.bin/tsx scripts/test_ops_escalation.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDurable } from '../src/ops/durable/index.ts';
import { MemoryDurableStore } from '../src/ops/durable/memoryStore.ts';
import { createRepairHub } from '../src/ops/repair.ts';
import { buildRepairAgents } from '../src/ops/repairAgents.ts';
import { createHeadAgent } from '../src/ops/headAgent.ts';
import { registerOpsRoutes } from '../src/ops/index.ts';
import { errorsInLast, recentErrors } from '../src/ops/errorLog.ts';

let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

console.log('1. Cloud Sync Repair & Head Agent reconcile paused sync (catalog/version older than cloud)');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-esc-'));
  const img = path.join(dir, 'img');
  fs.mkdirSync(img, { recursive: true });

  // Cloud store already holds newer catalog (gv=10) + customer C2 + order O2
  const store = new MemoryDurableStore();
  const cloudLive = {
    gv: 10, sv: 5, ov: 3,
    customers: [
      { customerNumber: 'C1', phone: '9800000001', name: 'Asha' },
      { customerNumber: 'C2', phone: '9800000002', name: 'Bikash' }
    ],
    orders: [
      { id: 'O2', customerNumber: 'C2', total: 1200, status: 'pending' }
    ],
    groups: [
      { id: 'mens', title: 'Mens', items: [{ id: 'p1', name: 'Tee' }, { id: 'p2', name: 'Cloud Jacket' }] }
    ],
    settings: { shopName: 'Himalaya Threads', currency: 'NPR' }
  };
  const seeder = await createDurable({
    dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'ops-seed-')),
    imgDir: img,
    store,
    getShared: () => cloudLive,
    flushData: () => true,
    requireOwner: (_q, _s, n) => n(),
    readCredentials: () => ({ ownerId: 'owner1', ownerPasswordHash: 'hash1' }),
    credentialsAreDefault: () => false
  });
  await seeder.runSync(true);

  // Live container restarted with older gv=2, missing C2, O2, and p2, plus a new local customer C3
  const live = {
    gv: 2, sv: 2, ov: 1,
    customers: [
      { customerNumber: 'C1', phone: '9800000001', name: 'Asha' },
      { customerNumber: 'C3', phone: '9800000003', name: 'Local New' }
    ],
    orders: [],
    groups: [
      { id: 'mens', title: 'Mens', items: [{ id: 'p1', name: 'Tee' }, { id: 'p3', name: 'Local New Shirt' }] }
    ],
    settings: { shopName: 'Himalaya Threads Local' }
  };

  let onOrders = 0;
  const dur = await createDurable({
    dataDir: dir,
    imgDir: img,
    store,
    getShared: () => live,
    flushData: () => { fs.writeFileSync(path.join(dir, 'store.json'), JSON.stringify({ groups: live.groups, settings: live.settings, gv: live.gv, sv: live.sv })); fs.writeFileSync(path.join(dir, 'customers_orders.json'), JSON.stringify({ customers: live.customers, orders: live.orders, ov: live.ov })); return true; },
    requireOwner: (_q, _s, n) => n(),
    readCredentials: () => ({ ownerId: 'owner1', ownerPasswordHash: 'hash1' }),
    credentialsAreDefault: () => false,
    onOrdersChanged: () => { onOrders++; }
  });

  // First normal sync pauses to protect cloud copy
  const s1 = await dur.runSync(true);
  ok(!s1.ok && /paused/i.test(s1.error || ''), 'initial runSync pauses when local catalog is older than cloud');

  // Wire RepairHub + HeadAgent
  let t = 10_000_000;
  const hub = createRepairHub({
    jobsOk: () => true,
    now: () => t,
    agents: buildRepairAgents({
      dataDir: dir,
      imgDir: img,
      getShared: () => live,
      flushData: () => true,
      email: { status: () => ({ counts: { failed: 0 }, provider: { state: 'ok' } }), retryAllFailed: () => 0 },
      credentialsFileMissing: () => false,
      rewriteCredentials: () => {},
      durable: () => dur,
      hub: () => hub
    })
  });

  t += 65_000;
  await hub.run('sync', false);
  const syncAgent = hub.status().agents.find((a) => a.id === 'sync');
  ok(syncAgent.state === 'ok' && syncAgent.fixes === 1, 'Cloud Sync Repair automatically reconciles paused sync to ok (state=' + syncAgent.state + ')');
  ok(live.customers.some((c) => c.customerNumber === 'C2') && live.customers.some((c) => c.customerNumber === 'C3'), 'both cloud customer (C2) and local customer (C3) are preserved');
  ok(live.orders.some((o) => o.id === 'O2') && onOrders === 1, 'missing cloud order O2 merged additively');
  const mensItems = live.groups[0].items.map((x) => x.id);
  // Since 2026-11-16 a catalog that already has products is never topped up from the cloud (a product the owner deleted must not come back).
  // A completely empty / default catalog IS restored from the cloud (covered by the wipe-and-restore tests).
  ok(mensItems.includes('p3') && !mensItems.includes('p2'), 'a populated local catalog keeps its own items and does not resurrect cloud-only item p2');
  ok(live.gv > 10 && live.sv > 5, 'version counters advanced past cloud (' + live.gv + '/' + live.sv + ')');
  ok(!(await dur.status(false)).durable.mirror.pausedReason, 'mirror pause cleared');
}

console.log('2. Head Agent bypasses MAX_FAILS lockout and escalates stuck agents');
{
  let solved = false;
  let t = 20_000_000;
  const hub = createRepairHub({
    jobsOk: () => true,
    now: () => t,
    agents: [
      {
        id: 'sync',
        name: 'Cloud Sync Repair',
        area: 'cloud',
        job: 'sync',
        everyMs: 60_000,
        action: 'mirror.reconcile',
        detect: () => ({ problem: !solved, note: solved ? 'ok' : 'Syncing is paused' }),
        fix: () => { throw new Error('weak fix failed'); },
        fix2: () => { if (!solved) throw new Error('needs head agent reconcileSync'); return 'verified ok'; }
      },
      {
        id: 'solver',
        name: 'Problem Solver',
        area: 'all',
        job: 'watch',
        special: true,
        everyMs: 60_000,
        action: 'status.read',
        detect: () => {
          const s = hub.status().agents.find((a) => a.id === 'sync');
          if (s && s.consecutiveFails >= 2 && s.state !== 'ok') return { problem: true, ownerOnly: true, note: 'Cloud Sync Repair: its fix has failed ' + s.consecutiveFails + ' times in a row' };
          return { problem: false, note: 'All fine' };
        }
      }
    ]
  });

  // Fail 3 times -> locked out in needs-owner on next check
  for (let i = 0; i < 4; i++) { t += 65_000; await hub.run('sync', false); }
  await hub.run('solver', false);
  ok(hub.status().agents.find((a) => a.id === 'sync').state === 'needs-owner', 'sync locked out into needs-owner after 3 fails');
  ok(hub.status().agents.find((a) => a.id === 'solver').state === 'needs-owner', 'solver flags stuck sync agent');

  const head = createHeadAgent({
    hubStatus: () => hub.status(),
    hubRun: (id, force) => hub.run(id, force),
    resetAgentLockouts: () => hub.resetLockouts(),
    reconcileSync: async () => { solved = true; return { ok: true, wrote: 5 }; },
    center: async () => ({ agents: [{ name: 'Backup and Recovery Specialist', level: solved ? 'ok' : 'warn', summary: solved ? 'ok' : 'paused' }] }),
    sync: async () => ({ ok: solved, wrote: 5, error: solved ? undefined : 'paused' }),
    backup: async () => ({}),
    drill: async () => ({ ok: true, note: 'ok' }),
    securityRecent: () => [],
    recentErrors: () => [],
    stepTimeoutMs: 500
  });

  const jobInfo = head.start('owner');
  let job;
  for (let i = 0; i < 200; i++) {
    job = head.get(jobInfo.id);
    if (job && job.state !== 'running') break;
    await new Promise((r) => setTimeout(r, 15));
  }
  ok(job.state === 'done', 'Head Agent finished');
  ok(hub.status().agents.find((a) => a.id === 'sync').state === 'ok', 'Head Agent unlocked & escalated Cloud Sync Repair back to ok');
  ok(hub.status().agents.find((a) => a.id === 'solver').state === 'ok', 'Problem Solver cleared back to ok automatically');
  ok(job.report.stillNeeds.length === 0, 'Head Agent report shows zero remaining issues');
}

console.log('3. Server /api/ops/client-error ignores WebSocket closed without opened');
{
  const beforeClientErrors = errorsInLast(24 * 3600_000, 'client');
  let handler = null;
  const fakeApp = {
    get: () => {},
    post: (route, fn) => { if (route === '/api/ops/client-error') handler = fn; }
  };
  registerOpsRoutes(fakeApp, {
    dataDir: os.tmpdir(),
    counts: () => ({ customers: 0, orders: 0, groups: 0 }),
    requireOwner: (_q, _s, n) => n(),
    flushData: () => true,
    extraChecks: () => []
  });
  let payload = null;
  const fakeRes = { status: () => fakeRes, json: (obj) => { payload = obj; return obj; } };
  handler({ ip: '1.2.3.4', body: { message: 'WebSocket closed without opened.', page: '/' } }, fakeRes);
  const afterIgnored = errorsInLast(24 * 3600_000, 'client');
  ok(payload && payload.ok && payload.ignored === true && afterIgnored === beforeClientErrors, 'benign WebSocket closed without opened ignored without recording error');

  handler({ ip: '1.2.3.5', body: { message: 'TypeError: Cannot read properties of undefined', page: '/checkout' } }, fakeRes);
  const afterReal = errorsInLast(24 * 3600_000, 'client');
  ok(afterReal === beforeClientErrors + 1 && recentErrors(1)[0].message.includes('Cannot read properties'), 'real client error is still recorded');
}

console.log('4. an EMPTY local catalog is brought back from the cloud by the automatic reconcile (wiped disk)');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-empty-')); const img = path.join(dir, 'img'); fs.mkdirSync(img, { recursive: true });
  const store = new MemoryDurableStore();
  const cloudLive = { gv: 10, sv: 5, ov: 3, customers: [{ customerNumber: 'C1', phone: '9800000001', name: 'Asha' }], orders: [],
    groups: [{ id: 'mens', title: 'Mens', items: [{ id: 'p1', name: 'Tee' }, { id: 'p2', name: 'Cloud Jacket' }] }], settings: { shopName: 'Himalaya Threads' } };
  const mkD = (live, d) => createDurable({ dataDir: d, imgDir: img, store, getShared: () => live, flushData: () => true, requireOwner: (_q, _s, n) => n(), readCredentials: () => ({ ownerId: 'o', ownerPasswordHash: 'h' }), credentialsAreDefault: () => false });
  await (await mkD(cloudLive, fs.mkdtempSync(path.join(os.tmpdir(), 'ops-e1-')))).runSync(true);
  const wiped = { gv: 0, sv: 0, ov: 0, customers: [], orders: [], groups: [], settings: {} };
  const d = await mkD(wiped, dir);
  await d.runSync(true); // paused: protects the cloud copy
  const r = await d.reconcilePausedSync('test');
  const items = (wiped.groups[0]?.items || []).map((x) => x.id);
  ok(r?.ok !== false && items.includes('p1') && items.includes('p2'), 'products come back from the cloud when the local catalog is empty', JSON.stringify(items));
  ok(wiped.customers.some((c) => c.customerNumber === 'C1'), 'and the customer too');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
