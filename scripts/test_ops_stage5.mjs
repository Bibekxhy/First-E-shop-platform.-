// Stage 5 tests. Run: node_modules/.bin/tsx scripts/test_ops_stage5.mjs
// In-memory cloud stand-in + fake clocks: proves OUR logic (crash-loop detection, reset protection, restore rules, health levels).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { MemoryDurableStore } from '../src/ops/durable/memoryStore.ts';
import { createMirror } from '../src/ops/durable/mirror.ts';
import { createDurable } from '../src/ops/durable/index.ts';
import { createBootGuard } from '../src/ops/bootGuard.ts';
import { cleanupTemp } from '../src/ops/recovery.ts';
import { deepHealth } from '../src/ops/health.ts';
import { createEmailQueue, emailHealthChecks } from '../src/ops/emailQueue.ts';
import { initErrorLog, recentErrors } from '../src/ops/errorLog.ts';
import { levelOf } from '../src/ops/permissions.ts';

let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const mkdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ops5-'));
initErrorLog(mkdir());

const shop = (o = {}) => ({
  gv: 4, sv: 3, ov: 2,
  customers: [1, 2].map((i) => ({ customerNumber: 'C' + i, name: 'Cust ' + i, phone: '98000000' + String(i).padStart(2, '0'), username: 'u' + i })),
  orders: [{ id: 'O1', customerNumber: 'C1', status: 'pending', items: [{ productId: 'p', quantity: 1, price: 100 }], totalPrice: 100 }],
  groups: [{ id: 'g1', name: 'MY CUSTOM CATALOG', items: [] }], settings: { shopName: 'My Real Shop', ownerPasswordHash: 'LIVE' }, ...o
});
const wiped = () => ({ gv: 1, sv: 0, ov: 0, customers: [], orders: [], groups: [{ id: 'g1', name: 'DEFAULT', items: [] }, { id: 'g2', name: 'DEFAULT2', items: [] }], settings: { shopName: 'TrendWear Nepal', ownerPasswordHash: 'DEFAULT' } });

console.log('crash-loop guard');
{
  const dir = mkdir(); let t = 1_800_000_000_000;
  const g1 = createBootGuard(dir, () => t); 
  ok(!g1.isSafeMode() && !g1.status().previousRunEndedBadly, 'first start: normal');
  g1.markClean(); g1.stop();
  t += 60_000; const g2 = createBootGuard(dir, () => t); ok(!g2.status().previousRunEndedBadly, 'start after a planned stop is NOT counted as a crash'); g2.noteCrash(new Error('crash 1')); g2.stop();
  t += 60_000; const g3 = createBootGuard(dir, () => t); ok(g3.status().previousRunEndedBadly && !g3.isSafeMode(), 'killed without a clean stop: noticed, but one crash is not a loop'); g3.noteCrash(new Error('crash 2')); g3.stop();
  { const kdir = mkdir(); let kt = 1_800_000_000_000; for (let i = 0; i < 4; i++) { const g = createBootGuard(kdir, () => kt); ok(!g.isSafeMode(), 'forced stop #' + i + ' (host redeploy, no crash recorded) never starts safe mode'); g.stop(); kt += 20_000; }
    const gk = createBootGuard(kdir, () => kt); const hc = gk.healthChecks().find((c) => /Restarts after/.test(c.name)); const st = gk.status();
    ok(hc.level === 'ok' && /host stopping the app/.test(hc.detail) && st.crashesLast24h === 0 && st.hostStopsLast24h >= 4, 'four host stops are shown as normal (ok), not as crashes: ' + hc.detail.slice(0, 60));
    gk.noteCrash(new Error('boom')); gk.stop(); kt += 20_000; const g2k = createBootGuard(kdir, () => kt); gk.stop(); g2k.noteCrash(new Error('boom 2')); g2k.stop(); kt += 20_000; const g3k = createBootGuard(kdir, () => kt);
    ok(g3k.healthChecks().find((c) => /Restarts after/.test(c.name)).level === 'warn' && g3k.status().crashesLast24h >= 2, 'real crashes still raise the warning'); g3k.stop(); }
  t += 30_000; const g4 = createBootGuard(dir, () => t);
  ok(g4.isSafeMode() && !g4.jobsAllowed(), '3 starts in 10 min with 2 bad ends = SAFE MODE, background jobs paused');
  ok(g4.healthChecks().some((c) => c.level === 'fail' && /SAFE MODE/.test(c.detail)), 'health page shows the loop as a failure');
  t += 9 * 60_000; ok(g4.isSafeMode(), 'still on before 10 minutes of stable running');
  t += 2 * 60_000; ok(!g4.isSafeMode() && g4.jobsAllowed(), 'ends by itself after 10 stable minutes');
  g4.noteCrash(new Error('crash 3')); g4.stop();
  t += 5_000; const g5 = createBootGuard(dir, () => t); g5.noteCrash(new Error('crash 4')); g5.stop();
  t += 5_000; const g5b = createBootGuard(dir, () => t); g5b.noteCrash(new Error('crash 5')); g5b.stop();
  t += 5_000; const g6 = createBootGuard(dir, () => t); ok(g6.isSafeMode(), 'comes back if it keeps crashing'); ok(g6.clearSafeMode('owner') && !g6.isSafeMode(), 'owner can clear safe mode'); g6.stop();
  // cleared by the owner: a normal restart right after must not bring safe mode back, and the old crashes stay forgotten across restarts
  g6.markClean(); t += 20_000; const g6b = createBootGuard(dir, () => t); ok(!g6b.isSafeMode(), 'after the owner cleared it, a planned restart does NOT bring safe mode back'); g6b.stop();
  t += 5_000; const g6c = createBootGuard(dir, () => t); ok(!g6c.isSafeMode() && g6c.status().badEndsLast10Min === 1, 'one more crash after the clear is just one crash, not a loop'); g6c.stop();
  t += 3 * 3600_000; const g7 = createBootGuard(dir, () => t); ok(!g7.isSafeMode(), 'old crashes (hours ago) do not count'); g7.stop();
  g7.noteCrash(new Error('boom ' + 'x'.repeat(500)));
  ok(JSON.parse(fs.readFileSync(path.join(dir, 'ops', 'boots.json'), 'utf8')).lastCrash.message.length <= 200, 'last crash is remembered (trimmed)');
}
console.log('reset protection: a wiped shop must NOT overwrite the cloud copy');
{
  const store = new MemoryDurableStore();
  await createMirror({ store }).sync(shop());
  const before = JSON.stringify([...store.docs.entries()].sort());
  const m = createMirror({ store }); // the server restarted with a wiped disk: a fresh mirror
  const r = await m.sync(wiped(), true);
  ok(!r.ok && /paused/.test(r.error) && m.status().pausedReason, 'empty shop + cloud with data: sync is PAUSED');
  ok(JSON.stringify([...store.docs.entries()].sort()) === before, 'the cloud copy is byte-for-byte unchanged (custom catalog + settings safe)');
  ok(JSON.parse(store.docs.get('groups/g1').json).name === 'MY CUSTOM CATALOG', 'cloud still has the custom catalog, not the default');
  const r2 = await m.sync(wiped(), true);
  ok(!r2.ok && JSON.stringify([...store.docs.entries()].sort()) === before, 'stays paused on every later try');
  m.release();
  const r3 = await m.sync(wiped(), true);
  ok(r3.ok && JSON.parse(store.docs.get('groups/g1').json).name === 'DEFAULT', 'only after the owner approves (release) is the cloud copy replaced');
}
{
  const store = new MemoryDurableStore();
  await createMirror({ store }).sync(shop());
  const m = createMirror({ store });
  const older = shop({ gv: 2 });
  const r = await m.sync(older, true);
  ok(!r.ok && /catalog/.test(m.status().pausedReason), 'catalog older than the cloud one: paused (even with customers present)');
  const store2 = new MemoryDurableStore(); const m2 = createMirror({ store: store2 });
  await m2.sync(shop());
  const r2 = await m2.sync(shop({ customers: [...shop().customers, { customerNumber: 'C3', name: 'n', phone: '9800000003' }] }), true);
  ok(r2.ok && !m2.status().pausedReason, 'normal growth is never paused');
  const r3 = await m2.sync(shop({ customers: [shop().customers[0]], orders: shop().orders }), true);
  ok(r3.ok, 'the owner deleting a customer does not pause sync (cloud simply keeps its copy)');
  const m3 = createMirror({ store: new MemoryDurableStore() });
  ok((await m3.sync(wiped())).ok, 'brand-new cloud (empty): first sync is allowed');
  const s4 = new MemoryDurableStore(); const m4 = createMirror({ store: s4 }); await m4.sync(shop());
  const snap = JSON.stringify([...s4.docs.entries()]); s4.failNext = 1;
  const r4 = await m4.sync(wiped(), true);
  ok(!r4.ok && JSON.stringify([...s4.docs.entries()]) === snap, 'if the cloud cannot be read during the check, nothing is written');
}
console.log('restore after a wipe (catalog + settings come back)');
{
  const dir = mkdir(); const img = path.join(dir, 'img'); fs.mkdirSync(img);
  const store = new MemoryDurableStore(); await createMirror({ store }).sync({ ...shop(), credentials: { ownerId: 'real' } });
  const live = wiped(); let creds = { ownerId: 'default' };
  const d = await createDurable({ dataDir: dir, imgDir: img, store, getShared: () => live, flushData: () => true, requireOwner: (q, s, n) => n(),
    readCredentials: () => null, credentialsAreDefault: () => true, restoreCredentials: (c) => { creds = c; } });
  d.stop();
  ok(!(await d.runSync(true)).ok, 'service: the wiped shop cannot overwrite the cloud');
  const pv = await d.restorePreview();
  ok(pv.catalogReplaceable && pv.settingsReplaceable && pv.willAddCustomers === 2, 'preview: catalog, settings and people can come back', JSON.stringify(pv));
  const r = await d.restoreApproved({ includeCatalog: true, includeCredentials: true }, 'owner');
  ok(r.ok && r.catalogRestored && r.settingsRestored && r.credentialsRestored, 'restore ok', JSON.stringify(r));
  ok(live.groups[0].name === 'MY CUSTOM CATALOG' && live.settings.shopName === 'My Real Shop', 'custom catalog and settings are back');
  ok(live.settings.ownerPasswordHash === 'DEFAULT' && creds.ownerId === 'real', 'local login fields kept in settings; real credentials restored separately');
  ok(live.gv > 4 && live.sv > 3, 'version numbers moved past the cloud ones (browsers refresh)');
  ok((await d.runSync(true)).ok, 'after the restore the mirror is no longer paused');
  live.groups = [{ id: 'g1', name: 'EDITED LATER', items: [] }]; live.gv = 20;
  const r2 = await d.restoreApproved({ includeCatalog: true }, 'owner');
  ok(!r2.catalogRestored && live.groups[0].name === 'EDITED LATER', 'a newer local catalog is never replaced');
}
console.log('data-loss check + auto-restore flag');
{
  const mk = async (auto) => {
    const dir = mkdir(); const store = new MemoryDurableStore(); await createMirror({ store }).sync(shop());
    const live = wiped();
    const d = await createDurable({ dataDir: dir, imgDir: path.join(dir, 'img'), store, getShared: () => live, flushData: () => true, requireOwner: (q, s, n) => n(), readCredentials: () => null, credentialsAreDefault: () => true, autoRestoreWhenEmpty: auto });
    d.stop(); return { d, live, dir };
  };
  const a = await mk(false);
  const c = await a.d.runLossCheck();
  ok(c.suspected && c.cloudCustomers === 2, 'empty shop + cloud data = possible data loss flagged');
  ok(a.live.customers.length === 0, 'auto-restore is OFF by default: nothing restored without approval');
  ok(a.d.healthChecks().some((x) => x.name === 'Possible data loss' && x.level === 'fail'), 'health page: FAIL "possible data loss"');
  ok(recentErrors(5).some((e) => /Possible data loss/.test(JSON.stringify(e))), 'reported as an error (Sentry / error list)');
  const b = await mk(true);
  await b.d.runLossCheck();
  ok(b.live.customers.length === 2 && b.live.groups[0].name === 'MY CUSTOM CATALOG', 'with OPS_AUTO_RESTORE_EMPTY=true the empty shop is restored');
  ok(fs.readFileSync(path.join(b.dir, 'ops', 'recovery-history.jsonl'), 'utf8').includes('auto-restore'), 'and the history says it was automatic');
}
console.log('safe mode pauses background jobs');
{
  const dir = mkdir(); const store = new MemoryDurableStore(); let allowed = false;
  const live = shop();
  const d = await createDurable({ dataDir: dir, imgDir: path.join(dir, 'img'), store, getShared: () => live, flushData: () => true, requireOwner: (q, s, n) => n(), readCredentials: () => null, credentialsAreDefault: () => true, jobsAllowed: () => allowed });
  d.stop();
  const r = await d.scheduledSync();
  ok(!r.ok && store.docs.size === 0, 'safe mode: scheduled cloud sync does nothing');
  allowed = true;
  ok((await d.scheduledSync()).ok && store.docs.size > 0, 'safe mode over: it runs again');
}
console.log('health levels');
{
  const dir = mkdir(); const store = new MemoryDurableStore(); const live = shop();
  const d = await createDurable({ dataDir: dir, imgDir: path.join(dir, 'img'), store, getShared: () => live, flushData: () => true, requireOwner: (q, s, n) => n(), readCredentials: () => null, credentialsAreDefault: () => true });
  d.stop();
  const lvl = (n) => d.healthChecks().find((x) => x.name === n)?.level;
  ok(lvl('Cloud copy') === 'warn' && lvl('Backup') === 'warn', 'before the first copy / backup: warnings, not failures');
  await d.runSync(true); await d.runBackup(); d.runScan();
  ok(lvl('Cloud copy') === 'ok' && lvl('Backup') === 'ok' && lvl('Data checks') === 'ok', 'after them: all ok');
  const none = await createDurable({ dataDir: mkdir(), imgDir: '/x', getShared: () => live, flushData: () => true, requireOwner: (q, s, n) => n(), readCredentials: () => null, credentialsAreDefault: () => true }); none.stop();
  ok(none.healthChecks()[0].level === 'warn' && /Not set up/.test(none.healthChecks()[0].detail), 'no Firebase: honest "not set up" warning');
  const h = deepHealth({ dataDir: dir, counts: () => ({ customers: 2, orders: 1, groups: 1 }), extraChecks: () => d.healthChecks() });
  ok(h.checks.some((c) => c.name === 'Backup') && !h.checks.some((c) => c.name === 'Data durability'), 'deep health includes the new checks');
  const h2 = deepHealth({ dataDir: dir, counts: () => ({ customers: 0, orders: 0, groups: 0 }), extraChecks: () => { throw new Error('x'); } });
  ok(h2.checks.some((c) => c.name === 'Operations checks'), 'a failing check never breaks the health page');
  const q = createEmailQueue({ dataDir: mkdir(), getTransport: () => ({ sendMail: async () => { throw Object.assign(new Error('421'), { responseCode: 421 }); } }), from: () => 'a@b.c' });
  for (let i = 0; i < 3; i++) q.enqueue({ key: 'k' + i, kind: 'x', to: 'a@b.com', subject: 's', text: 't' });
  await q.tick();
  ok(emailHealthChecks(q).some((c) => c.name === 'E-mail provider' && c.level === 'fail'), 'e-mail provider down shows as a failure');
}
console.log('safe temp cleanup');
{
  const dir = mkdir(); fs.mkdirSync(path.join(dir, 'ops')); fs.mkdirSync(path.join(dir, 'backups'));
  const old = Date.now() - 2 * 3600_000;
  for (const f of ['store.json.tmp', 'ops/email-queue.json.tmp']) { fs.writeFileSync(path.join(dir, f), 'x'); fs.utimesSync(path.join(dir, f), old / 1000, old / 1000); }
  fs.writeFileSync(path.join(dir, 'fresh.json.tmp'), 'x'); fs.writeFileSync(path.join(dir, 'store.json'), '{}');
  fs.writeFileSync(path.join(dir, 'backups', 'x.tmp'), 'x'); fs.utimesSync(path.join(dir, 'backups', 'x.tmp'), old / 1000, old / 1000);
  const r = cleanupTemp(dir);
  ok(r.removed === 2 && !fs.existsSync(path.join(dir, 'store.json.tmp')), 'old .tmp files removed');
  ok(fs.existsSync(path.join(dir, 'fresh.json.tmp')) && fs.existsSync(path.join(dir, 'store.json')) && fs.existsSync(path.join(dir, 'backups', 'x.tmp')), 'a recent .tmp (maybe being written), real files and the backups folder are never touched');
}
console.log('recovery run');
{
  const dir = mkdir(); const store = new MemoryDurableStore(); const live = shop(); let retried = 0;
  const d = await createDurable({ dataDir: dir, imgDir: path.join(dir, 'img'), store, getShared: () => live, flushData: () => true, requireOwner: (q, s, n) => n(), readCredentials: () => null, credentialsAreDefault: () => true, retryFailedEmails: () => ++retried });
  d.stop();
  const r = await d.recoveryRun('owner');
  ok(r.ok && r.steps.length === 4 && store.docs.size > 0 && retried === 1, 'runs all four safe steps');
  const nodur = await createDurable({ dataDir: mkdir(), imgDir: '/x', getShared: () => live, flushData: () => true, requireOwner: (q, s, n) => n(), readCredentials: () => null, credentialsAreDefault: () => true }); nodur.stop();
  const rn = await nodur.recoveryRun('owner');
  ok(rn.ok && rn.steps[1].detail.startsWith('skipped'), 'without a cloud copy the step is skipped, not reported as a failure');
  ok(fs.readFileSync(path.join(dir, 'ops', 'recovery-history.jsonl'), 'utf8').includes('recovery.run'), 'recorded in the recovery history');
  live.customers.push({ customerNumber: 'C9', name: 'new', phone: '9800000009' });
  store.failNext = 1; const r2 = await d.recoveryRun('owner');
  ok(!r2.ok && r2.steps.filter((x) => x.ok).length === 3, 'one failing step does not stop the others');
  ok(levelOf('recovery.run') === 'SAFE' && levelOf('safemode.clear') === 'SAFE' && levelOf('mirror.release') === 'APPROVAL', 'permission levels: recovery SAFE, overwriting the cloud needs approval');
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
