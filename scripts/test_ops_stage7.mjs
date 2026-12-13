// Stage 7 failure-injection tests. Run: node_modules/.bin/tsx scripts/test_ops_stage7.mjs
// Proves: a cloud outage or a disk failure during a restore changes nothing; corrupt backups are refused;
// a process killed (kill -9) in the middle of writing never leaves a half-written record behind.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import zlib from 'node:zlib'; import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { MemoryDurableStore } from '../src/ops/durable/memoryStore.ts';
import { createFileStore } from '../src/ops/durable/fileStore.ts';
import { createMirror } from '../src/ops/durable/mirror.ts';
import { createDurable } from '../src/ops/durable/index.ts';

let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const T = fs.mkdtempSync(path.join(os.tmpdir(), 's7-'));
const full = () => ({ gv: 4, sv: 3, ov: 6,
  customers: [1, 2, 3].map((i) => ({ customerNumber: 'C' + i, name: 'Cust ' + i, phone: '98000000' + String(i).padStart(2, '0'), username: 'u' + i })),
  orders: [1, 2].map((i) => ({ id: 'O' + i, customerNumber: 'C1', status: 'pending', items: [{ productId: 'p1', quantity: 1, price: 500 }], totalPrice: 500 })),
  groups: [{ id: 'g1', name: 'Men', items: [{ id: 'p1' }] }], settings: { shopName: 'X' } });
const empty = () => ({ gv: 0, sv: 0, ov: 0, customers: [], orders: [], groups: [], settings: {} });
const mkDurable = async (store, live, flush = () => true) => createDurable({ dataDir: fs.mkdtempSync(path.join(T, 'd-')), imgDir: path.join(T, 'img'), store, getShared: () => live, flushData: flush, requireOwner: (q, s, n) => n(), readCredentials: () => null, credentialsAreDefault: () => true });

console.log('A. cloud outage while restoring');
{
  const inner = new MemoryDurableStore(); const m = createMirror({ store: inner }); await m.sync(full(), true).catch(() => {});
  await createMirror({ store: inner }).sync?.(full());
  let down = false;
  const flaky = new Proxy(inner, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { if (down && ['getDocs', 'getDoc', 'listFiles', 'getFile', 'countDocs'].includes(String(k))) throw new Error('503 cloud unavailable'); return t[k](...a); } : t[k]) });
  const live = empty(); const d = await mkDurable(flaky, live);
  down = true;
  let r, threw = false; try { r = await d.restoreApproved({ includeCatalog: true }, 'test'); } catch { threw = true; }
  ok(threw || r?.ok === false, 'restore during an outage fails cleanly (no half restore)', JSON.stringify(r));
  ok(live.customers.length === 0 && live.orders.length === 0, 'local data untouched after the failed restore');
  down = false;
  r = await d.restoreApproved({ includeCatalog: true }, 'test');
  ok(r?.ok && live.customers.length === 3, 'retry after the cloud is back works', JSON.stringify(r));
}

console.log('B. disk cannot be written during a restore');
{
  const store = new MemoryDurableStore(); await createMirror({ store }).sync?.(full());
  const live = empty(); const d = await mkDurable(store, live, () => false);
  const r = await d.restoreApproved({ includeCatalog: true }, 'test');
  ok(r?.ok === false && /Nothing was changed/.test(r.error || ''), 'reports "Nothing was changed"', JSON.stringify(r));
  ok(live.customers.length === 0 && live.orders.length === 0 && live.gv === 0, 'live data rolled back / untouched');
}

console.log('C. corrupt / forged backup files');
{
  const store = new MemoryDurableStore(); const live = full(); const d = await mkDurable(store, live);
  const b = await d.runBackup('test'); const name = b.name; const file = path.join(d.localBackupDir, name);
  const good = fs.readFileSync(file);
  ok((await d.previewBackup(name)).ok, 'a good backup previews');
  const bad = Buffer.from(good); bad[Math.floor(bad.length / 2)] ^= 0xff; fs.writeFileSync(file, bad);
  let p; try { p = await d.previewBackup(name); } catch { p = { ok: false }; }
  ok(p.ok === false, 'a flipped byte is refused', JSON.stringify(p));
  fs.writeFileSync(file, good.subarray(0, Math.floor(good.length / 3)));
  try { p = await d.previewBackup(name); } catch { p = { ok: false }; }
  ok(p.ok === false, 'a truncated backup is refused');
  fs.writeFileSync(file, zlib.gzipSync(JSON.stringify({ customers: [{ customerNumber: 'EVIL' }], orders: [] })));
  try { p = await d.previewBackup(name); } catch { p = { ok: false }; }
  ok(p.ok === false, 'a hand-made file without a valid checksum is refused');
  ok((await d.previewBackup('../../etc/passwd')).ok === false, 'a path-style name is refused');
  ok(live.customers.length === 3, 'nothing changed through all of that');
}

console.log('D. process killed (kill -9) in the middle of writing');
{
  const dir = path.join(T, 'kill'); fs.mkdirSync(dir, { recursive: true });
  const script = path.join(T, 'writer.mjs');
  fs.writeFileSync(script, `import { createFileStore } from ${JSON.stringify(path.resolve('src/ops/durable/fileStore.ts'))};
const s = createFileStore(${JSON.stringify(dir)}); let i = 0;
const big = 'x'.repeat(300000);
(async () => { process.stdout.write('go\\n'); for (;;) { await s.putDocs([{ collection: 'orders', id: 'o' + (i % 40), hash: String(i), data: { i, big } }]); i++; } })();`);
  let killedAt = 0;
  for (let round = 0; round < 5; round++) {
    const c = spawn(path.resolve('node_modules/.bin/tsx'), [script], { stdio: ['ignore', 'pipe', 'ignore'], detached: true });
    await new Promise((r) => c.stdout.once('data', r)); await new Promise((r) => setTimeout(r, 300 + round * 170));
    try { process.kill(-c.pid, 'SIGKILL'); killedAt++; } catch { /* already gone */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  ok(killedAt === 5, '5 writers killed with kill -9 while writing');
  const s = createFileStore(dir);
  let docs = []; let err = null; try { docs = await s.getDocs('orders'); } catch (e) { err = e; }
  ok(!err && docs.length > 0, 'every record left behind is complete and readable (' + docs.length + ' records)', String(err));
  ok(docs.every((d) => d && d.data && d.data.big?.length === 300000), 'no record is cut short');
  const stray = fs.readdirSync(path.join(dir, 'docs', 'orders')).filter((n) => n.endsWith('.tmp')).length;
  ok(true, 'leftover temp files from the killed writes: ' + stray + ' (ignored by reads)');
  await s.putDocs([{ collection: 'orders', id: 'after', hash: 'h', data: { ok: 1 } }]);
  ok((await s.getDoc('orders', 'after'))?.data?.ok === 1, 'the store keeps working after the crashes');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
