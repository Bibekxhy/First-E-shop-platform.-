// Stage 3 tests. Run: node_modules/.bin/tsx scripts/test_ops_stage3.mjs
// Uses an in-memory stand-in for the cloud store: proves OUR logic, not Google's service.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import zlib from 'node:zlib';
import { MemoryDurableStore } from '../src/ops/durable/memoryStore.ts';
import { buildDocs, assembleDocs, createMirror } from '../src/ops/durable/mirror.ts';
import { createDurable, mergeAdditive } from '../src/ops/durable/index.ts';
import { encodeBackup, decodeBackup, verifyBackup, selectToKeep } from '../src/ops/backups.ts';
import { scanData, growthAlert, validateOrder } from '../src/ops/guardian.ts';
import { levelOf, mayRunAutomatically } from '../src/ops/permissions.ts';

let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };

const mk = () => ({
  gv: 3, sv: 2, ov: 5,
  customers: [1, 2, 3].map((i) => ({ customerNumber: 'C' + i, name: 'Cust ' + i, phone: '98000000' + String(i).padStart(2, '0'), username: 'u' + i })),
  orders: [1, 2].map((i) => ({ id: 'O' + i, customerNumber: 'C1', status: 'pending', items: [{ productId: 'p1', quantity: 2, price: 500 }], totalPrice: 1000 })),
  groups: [{ id: 'g1', name: 'Men', items: [{ id: 'p1' }] }, { id: 'g2', name: 'Women', items: [] }],
  settings: { shopName: 'X', whatsapp: '+977' }
});

console.log('mirror');
{
  const store = new MemoryDurableStore(); const st = mk();
  const m = createMirror({ store });
  let r = await m.sync(st);
  ok(r.ok && r.wrote > 0, 'first sync writes docs', JSON.stringify(r));
  r = await m.sync(st);
  ok(r.ok && r.wrote === 0, 'second sync writes nothing (diff by hash)');
  st.orders.push({ ...st.orders[0], id: 'O3' });
  r = await m.sync(st);
  ok(r.wrote === 1, 'new order => exactly 1 doc written', String(r.wrote));
  // no delete: remove an order locally, cloud keeps it
  st.orders = st.orders.filter((o) => o.id !== 'O1');
  await m.sync(st);
  ok(store.docs.has('orders/O1'), 'record removed locally is NOT removed in the cloud');
  const back = assembleDocs([...store.docs.values()]);
  ok(back.customers.length === 3 && back.orders.length === 3 && back.groups.length === 2 && back.settings.shopName === 'X', 'assemble gives the data back');
  ok(back.groups[0].id === 'g1' && back.groups[1].id === 'g2', 'catalog order preserved');
  ok(back.gv === 3 && back.ov === 5, 'versions preserved');
  const v = await m.verify(mk());
  ok(v.inSync, 'verify: in sync');
  const v2 = await m.verify({ ...mk(), customers: [...mk().customers, { customerNumber: 'C9', name: 'n', phone: '9800000099' }] });
  ok(!v2.inSync && v2.customers.missingInCloud === 1, 'verify: detects a customer missing in the cloud');
}
console.log('chunking');
{
  const big = { ...mk(), settings: { blob: 'x'.repeat(1_700_000), shopName: 'Big' } };
  const docs = buildDocs(big);
  ok(docs.every((d) => d.json.length <= 700_000), 'no doc exceeds the size limit');
  ok(docs.some((d) => /~part2$/.test(d.id)), 'large doc split into parts');
  const back = assembleDocs(docs);
  ok(back.settings.blob.length === 1_700_000 && back.settings.shopName === 'Big', 'chunked doc reassembles exactly');
  const missing = docs.filter((d) => !/settings~part1/.test(d.id));
  let threw = false; try { assembleDocs(missing); } catch { threw = true; }
  ok(threw, 'a missing part is detected, not silently accepted');
}
console.log('outage and retry');
{
  const store = new MemoryDurableStore(); const m = createMirror({ store });
  store.failNext = 1;
  const r = await m.sync(mk());
  ok(!r.ok && m.status().failures === 1 && m.status().nextTryAt, 'outage: failure counted, retry scheduled, no throw');
  const r2 = await m.sync(mk());
  ok(!r2.ok, 'inside the wait window: no hammering');
  const r3 = await m.sync(mk(), true);
  ok(r3.ok && m.status().failures === 0, 'forced retry succeeds and clears the failure count');
}
console.log('photos');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'img-')); const name = 'a'.repeat(40) + '.jpg';
  fs.writeFileSync(path.join(dir, name), 'pic'); fs.writeFileSync(path.join(dir, 'notaphoto.txt'), 'x');
  const store = new MemoryDurableStore(); const m = createMirror({ store, imgDir: dir });
  await m.sync(mk()); await m.sync(mk(), true);
  ok(store.files.size === 1 && store.files.has(name), 'photo uploaded once; other files ignored');
}
console.log('backups');
{
  const st = mk(); const b = encodeBackup(st, { ownerId: 'o' });
  ok(verifyBackup(b.data).ok, 'fresh backup verifies');
  const bad = Buffer.from(b.data); bad[bad.length - 12] ^= 0xff;
  ok(!verifyBackup(bad).ok, 'damaged file is rejected');
  const tampered = JSON.parse(zlib.gunzipSync(b.data).toString()); tampered.payload = tampered.payload.replace('Cust 1', 'Cust X');
  ok(!decodeBackup(zlib.gzipSync(JSON.stringify(tampered))).ok, 'edited content fails the checksum');
  ok(!JSON.stringify(decodeBackup(b.data).body.settings).includes('PasswordHash'), 'no password hashes inside settings');
  const mkName = (d) => `ops-backup-${d.toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')}.json.gz`;
  const names = []; for (let i = 0; i < 60; i++) names.push(mkName(new Date(Date.UTC(2026, 8, 1) + i * 86400000)));
  const keep = selectToKeep([...names, 'other.txt']);
  ok(keep.size < names.length && keep.size >= 14, 'retention thins a long history', String(keep.size));
  ok(names.slice(-14).every((n) => keep.has(n)), 'the newest 14 days are all kept');
  ok(keep.has('other.txt'), 'files that are not ours are never removed');
  ok(selectToKeep(names.slice(0, 2)).size === 2, 'a short history is never thinned');
}
console.log('guardian');
{
  const bad = { customers: [{ customerNumber: 'C1', name: 'a', phone: '9800000001' }, { customerNumber: 'C2', name: 'b', phone: '9800000001' }, { customerNumber: 'C1', name: 'c', phone: '9800000003' }, { name: 'x', phone: '12' }],
    orders: [{ id: 'O1', customerNumber: 'C1', items: [{ quantity: 1, price: 100 }], totalPrice: 100, status: 'pending' }, { id: 'O1', customerNumber: 'ZZ', items: [], status: 'weird' }], groups: null };
  const r = scanData(bad); const kinds = r.issues.map((i) => i.kind);
  ok(kinds.includes('customer.duplicate-phone'), 'duplicate phone found');
  ok(kinds.includes('customer.duplicate-number'), 'duplicate customer number found');
  ok(kinds.includes('customer.invalid'), 'invalid customer found');
  ok(kinds.includes('order.duplicate-id'), 'duplicate order id found');
  ok(kinds.includes('order.unknown-customer'), 'order for unknown customer found');
  ok(validateOrder({ id: 'x', customerNumber: 'c', items: [{ quantity: 1, price: 100 }], totalPrice: 900 }).length === 1, 'wrong order total found');
  ok(bad.customers.length === 4 && bad.orders.length === 2, 'scan changed nothing');
  const h = [{ t: Date.now() - 24 * 3600e3, bytes: 10 * 1048576 }];
  ok(!!growthAlert(h, 200 * 1048576), 'big growth raises an alert');
  ok(!growthAlert(h, 12 * 1048576), 'normal growth does not');
}
console.log('permissions');
ok(levelOf('records.delete') === 'APPROVAL' && !mayRunAutomatically('restore.production'), 'destructive actions need approval');
ok(levelOf('email.retry') === 'SAFE' && levelOf('does.not.exist') === 'APPROVAL', 'safe actions listed; unknown = approval');

console.log('service: backup + restore into an EMPTY shop');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ops3-')); const imgDir = path.join(dir, 'img'); fs.mkdirSync(imgDir);
  fs.writeFileSync(path.join(imgDir, 'b'.repeat(40) + '.png'), 'PNG');
  const store = new MemoryDurableStore();
  const live = mk(); let saves = 0, saveOk = true; let creds = { ownerId: 'real' }; let credsDefault = false;
  const d = await createDurable({ dataDir: dir, imgDir, store, getShared: () => live, flushData: () => { saves++; return saveOk; }, requireOwner: (q, s, n) => n(),
    readCredentials: () => (credsDefault ? null : creds), credentialsAreDefault: () => credsDefault, restoreCredentials: (c) => { creds = c; } });
  d.stop();
  ok((await d.runSync(true)).ok, 'service: sync ok');
  const bk = await d.runBackup();
  ok(bk.verified && bk.savedToCloud && fs.existsSync(path.join(d.localBackupDir, bk.name)), 'service: backup saved locally + cloud, verified');
  ok(d.history, 'history function present');

  // the disk gets wiped (AI Studio restart)
  const wiped = { gv: 0, sv: 0, ov: 0, groups: null, settings: null, orders: [], customers: [] };
  fs.rmSync(path.join(imgDir, 'b'.repeat(40) + '.png')); Object.assign(live, wiped); credsDefault = true; creds = { ownerId: 'default' };
  const pv = await d.restorePreview();
  ok(pv.ok && pv.willAddCustomers === 3 && pv.willAddOrders === 2 && pv.catalogReplaceable && pv.credentialsRestorable, 'preview shows what would come back', JSON.stringify(pv));
  ok(live.customers.length === 0, 'preview changed nothing');
  const r = await d.restoreApproved({ includeCatalog: true, includeCredentials: true }, 'owner');
  ok(r.ok && r.customersAdded === 3 && r.ordersAdded === 2 && r.catalogRestored && r.credentialsRestored && r.photosRestored === 1, 'approved restore brings everything back', JSON.stringify(r));
  ok(live.groups.length === 2 && live.settings.shopName === 'X' && creds.ownerId === 'real', 'catalog, settings, credentials restored');
  const again = await d.restoreApproved({ includeCatalog: true, includeCredentials: true }, 'owner');
  ok(again.customersAdded === 0 && again.ordersAdded === 0 && live.customers.length === 3, 'running it twice adds nothing (no duplicates)');
  ok(fs.readFileSync(path.join(dir, 'ops', 'recovery-history.jsonl'), 'utf8').includes('restore.production'), 'restore is written to the recovery history');

  // live shop with existing data: nothing is overwritten
  live.customers[0].name = 'Edited locally'; live.groups = [{ id: 'g9', name: 'Mine', items: [] }];
  const r2 = await d.restoreApproved({ includeCatalog: true }, 'owner');
  ok(live.customers[0].name === 'Edited locally' && live.groups.length === 1 && !r2.catalogRestored, 'existing records and catalog are never overwritten');
  // disk write failure rolls back
  live.customers = []; live.orders = []; saveOk = false;
  const r3 = await d.restoreApproved({}, 'owner');
  ok(!r3.ok && live.customers.length === 0, 'if the disk cannot save, the restore is rolled back');
  saveOk = true;
  const emptyStore = await createDurable({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'ops3b-')), imgDir, store: new MemoryDurableStore(), getShared: () => live, flushData: () => true, requireOwner: (q, s, n) => n(), readCredentials: () => null, credentialsAreDefault: () => true });
  emptyStore.stop();
  ok(!(await emptyStore.restoreApproved({}, 'o')).ok, 'an empty cloud copy is refused, not applied');
  const unconf = await createDurable({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'ops3c-')), imgDir, getShared: () => live, flushData: () => true, requireOwner: (q, s, n) => n(), readCredentials: () => null, credentialsAreDefault: () => true });
  unconf.stop();
  ok(!unconf.configured && !(await unconf.runSync()).ok, 'without Firebase keys: shop runs, durable reports "not configured"');
  ok((await unconf.runBackup()).verified, 'local backups still work without Firebase');
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
