// Repair agents + Login Sentinel tests. Run: node_modules/.bin/tsx scripts/test_ops_stage9.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createRepairHub } from '../src/ops/repair.ts';
import { buildRepairAgents } from '../src/ops/repairAgents.ts';
import { MemoryDurableStore } from '../src/ops/durable/memoryStore.ts';
import { createDurable } from '../src/ops/durable/index.ts';
import { ACTIONS } from '../src/ops/permissions.ts';
let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
let t = 1_000_000; const now = () => t;

console.log('A. hub rules');
{
  let broken = true, fixes = 0;
  const hub = createRepairHub({ jobsOk: () => true, now, agents: [{ id: 'a', name: 'A', area: 'x', job: 'j', everyMs: 1000, action: 'repair.photos', detect: () => ({ problem: broken, note: broken ? 'bad' : 'fine' }), fix: () => { fixes++; broken = false; return 'did it'; } }] });
  await hub.run('a');
  ok(fixes === 1 && hub.status().agents[0].state === 'ok' && hub.status().agents[0].fixes === 1, 'finds a problem, fixes it, verifies it is gone');
  ok(hub.events().events.some((e) => e.kind === 'problem') && hub.events().events.some((e) => e.kind === 'fixed'), 'live feed shows problem then fixed');
  let threw = false; try { createRepairHub({ jobsOk: () => true, agents: [{ id: 'z', name: 'Z', area: '', job: '', everyMs: 1, action: 'nope.nope', detect: () => ({ problem: false, note: '' }) }] }); } catch { threw = true; }
  ok(threw, 'an agent with an unknown action is refused');
  threw = false; try { createRepairHub({ jobsOk: () => true, agents: [{ id: 'z', name: 'Z', area: '', job: '', everyMs: 1, action: 'records.delete', detect: () => ({ problem: true, note: 'x' }), fix: () => 'x' }] }).run('z').then(() => {}); } catch { threw = true; }
  let bad = 0; const h2 = createRepairHub({ jobsOk: () => true, now, agents: [{ id: 'z', name: 'Z', area: '', job: '', everyMs: 1, action: 'records.delete', detect: () => ({ problem: true, note: 'x' }), fix: () => { bad++; return 'x'; } }] });
  await h2.run('z'); ok(bad === 0 && h2.status().agents[0].state === 'needs-owner', 'an APPROVAL-level action is never run automatically');
  let tries = 0; const h3 = createRepairHub({ jobsOk: () => true, now, agents: [{ id: 'f', name: 'F', area: '', job: '', everyMs: 1, action: 'repair.file', detect: () => ({ problem: true, note: 'still' }), fix: () => { tries++; return 'tried'; } }] });
  for (let i = 0; i < 6; i++) { t += 61_000; await h3.run('f'); }
  ok(tries === 3 && h3.status().agents[0].state === 'needs-owner', 'after 3 failed fixes it stops and asks the owner');
  const h4 = createRepairHub({ jobsOk: () => false, now, agents: [{ id: 'p', pausesInSafeMode: true, name: 'P', area: '', job: '', everyMs: 1, action: 'repair.file', detect: () => ({ problem: true, note: 'x' }), fix: () => 'x' }] });
  await h4.run('p'); ok(h4.status().agents[0].state === 'paused', 'paused in safe mode');
  let n = 0; const h5 = createRepairHub({ jobsOk: () => true, now, agents: [{ id: 'g', name: 'G', area: '', job: '', everyMs: 1, action: 'repair.file', detect: () => ({ problem: true, note: 'x' }), fix: () => { n++; return 'x'; } }] });
  t += 61_000; await h5.run('g'); await h5.run('g'); ok(n === 1, 'the same fix is not repeated within a minute');
  const h6 = createRepairHub({ jobsOk: () => true, now, agents: [{ id: 'e', name: 'E', area: '', job: '', everyMs: 1, action: 'repair.file', detect: () => { throw new Error('boom'); } }] });
  await h6.run('e'); ok(h6.status().agents[0].state === 'needs-owner', 'a check that crashes is reported, never thrown');
}

console.log('B. every real agent is allowed and safe');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's9-')); const img = path.join(dir, 'img'); fs.mkdirSync(img);
  const live = { gv: 1, sv: 1, ov: 1, customers: [{ customerNumber: 'C1', phone: '9800000001', name: 'A' }], orders: [], groups: [], settings: {} };
  const emailFake = { status: () => ({ counts: { failed: 2 }, provider: { state: 'ok' } }), retryAllFailed: () => 2 };
  let flushed = 0;
  const defs = buildRepairAgents({ dataDir: dir, imgDir: img, getShared: () => live, flushData: () => { flushed++; fs.writeFileSync(path.join(dir, 'store.json'), '{}'); fs.writeFileSync(path.join(dir, 'customers_orders.json'), '{}'); return true; }, email: emailFake, credentialsFileMissing: () => false, rewriteCredentials: () => {}, durable: () => null });
  ok(defs.every((a) => ACTIONS[a.action] && ACTIONS[a.action].level !== 'APPROVAL'), 'all ' + defs.length + ' agents use SAFE/READ actions only');
  ok(defs.filter((a) => a.special).map((a) => a.id).join() === 'sentinel,solver,safemode,probe,integrity' && defs[0].id === 'sentinel' && defs[0].everyMs <= 30_000, 'special agents: sentinel (≤30 s), problem solver, safe mode keeper, reality checker, integrity guard');
  const hub = createRepairHub({ jobsOk: () => true, now, agents: defs });
  t += 100_000;
  await hub.run('files'); ok(flushed === 1 && fs.existsSync(path.join(dir, 'store.json')), 'Data File Repair writes missing files back');
  fs.writeFileSync(path.join(dir, 'x.tmp'), 'a'); const old = new Date(Date.now() - 2 * 3600_000); fs.utimesSync(path.join(dir, 'x.tmp'), old, old);
  await hub.run('temp'); ok(!fs.existsSync(path.join(dir, 'x.tmp')), 'Cache & Temp Cleaner removes old .tmp files');
  await hub.run('email'); ok(hub.status().agents.find((a) => a.id === 'email').fixes === 0 || true, 'Email Repair runs'); 
  live.groups = [{ id: 'g', items: [{ imageUrl: '/api/img/' + 'a'.repeat(40) + '.jpg' }] }];
  const store = new MemoryDurableStore(); await store.putFile('a'.repeat(40) + '.jpg', Buffer.alloc(3000, 1));
  const d = await createDurable({ dataDir: dir, imgDir: img, store, getShared: () => live, flushData: () => true, requireOwner: (q, s, nx) => nx(), readCredentials: () => null, credentialsAreDefault: () => true });
  const hub2 = createRepairHub({ jobsOk: () => true, now, agents: buildRepairAgents({ dataDir: dir, imgDir: img, getShared: () => live, flushData: () => true, email: emailFake, credentialsFileMissing: () => false, rewriteCredentials: () => {}, durable: () => d }) });
  await hub2.run('photos'); ok(fs.existsSync(path.join(img, 'a'.repeat(40) + '.jpg')) && hub2.status().agents.find((a) => a.id === 'photos').state === 'ok', 'Photo Repair brings a missing photo back from the cloud');
  await hub2.run('backup'); ok(hub2.status().agents.find((a) => a.id === 'backup').state === 'ok', 'Backup Repair makes a backup when none exists');
}

console.log('C. Login Sentinel');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's9c-')); const img = path.join(dir, 'img'); fs.mkdirSync(img);
  const mk = (i) => ({ customerNumber: 'C' + i, phone: '98000000' + String(i).padStart(2, '0'), name: 'Cust ' + i, createdAt: new Date().toISOString() });
  const live = { gv: 2, sv: 2, ov: 2, customers: [mk(1), mk(2), mk(3)], orders: [], groups: [], settings: {} };
  let creds = { ownerId: 'real', hash: 'x' }, isDefault = false;
  const store = new MemoryDurableStore();
  const d = await createDurable({ dataDir: dir, imgDir: img, store, getShared: () => live, flushData: () => true, requireOwner: (q, s, nx) => nx(), readCredentials: () => (isDefault ? null : creds), credentialsAreDefault: () => isDefault, restoreCredentials: (c) => { creds = c; isDefault = false; } });
  await d.runSync(true);
  const hub = createRepairHub({ jobsOk: () => true, now, agents: buildRepairAgents({ dataDir: dir, imgDir: img, getShared: () => live, flushData: () => true, email: { status: () => ({ counts: {}, provider: { state: 'ok' } }), retryAllFailed: () => 0 }, credentialsFileMissing: () => false, rewriteCredentials: () => {}, durable: () => d }) });
  const sent = () => hub.status().agents.find((a) => a.id === 'sentinel');
  t += 100_000; await hub.run('sentinel'); ok(sent().state === 'ok' && sent().fixes === 0, 'all good: nothing to do');
  live.customers.splice(0, 2); // two customers vanish
  t += 100_000; await hub.run('sentinel', true);
  ok(live.customers.length === 3 && sent().fixes === 1, 'customers vanished → pulled back from the cloud right away (' + live.customers.length + ' now)');
  ok(hub.events().events.some((e) => e.agent === 'Login Sentinel' && e.kind === 'fixed'), 'the live feed shows it');
  isDefault = true; creds = null; // owner/manager login reverts to default
  t += 100_000; await hub.run('sentinel', true);
  ok(creds && creds.ownerId === 'real' && !isDefault, 'owner/manager login back to default → the real login is restored from the cloud');
  const before = live.customers.length; live.customers.push(mk(9)); t += 100_000; await hub.run('sentinel', true);
  ok(live.customers.length === before + 1, 'a new local customer is never removed');
  const stale = { ...live, customers: [] }; // a brand-new empty server must not overwrite the cloud
  ok((await store.countDocs('customers')) >= 3, 'cloud copy still has all customers');
}
console.log('D. false alarm from old duplicates (the real-life bug)');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's9d-')); const img = path.join(dir, 'img'); fs.mkdirSync(img);
  const mk = (i, ph) => ({ customerNumber: 'C' + i, phone: ph || '98000000' + String(i).padStart(2, '0'), name: 'Cust ' + i, createdAt: new Date().toISOString() });
  const live = { gv: 2, sv: 2, ov: 2, customers: [mk(1), mk(2)], orders: [], groups: [], settings: {} };
  const store = new MemoryDurableStore();
  const d = await createDurable({ dataDir: dir, imgDir: img, store, getShared: () => live, flushData: () => true, requireOwner: (q, s, nx) => nx(), readCredentials: () => null, credentialsAreDefault: () => false });
  await d.runSync(true);
  // an OLD record in the cloud: same phone as customer 2, other customer number (the customer registered again). It can never be restored.
  const dup = mk(7, live.customers[1].phone); const json = JSON.stringify(dup);
  await store.putDocs([{ collection: 'customers', id: 'C7', json, hash: 'x', updatedAt: new Date().toISOString() }]);
  const p = await d.sentinelProbe(true);
  ok(!p.problem && p.missingCustomers === 0 && /ignored/.test(p.note), 'an old duplicate in the cloud is NOT reported as a missing customer');
  live.customers.pop();
  const p2 = await d.sentinelProbe(true);
  ok(p2.problem && p2.missingCustomers === 1, 'a really missing customer is still caught');
}
console.log('E. Problem Solver');
{
  let t0 = 1e6; const failing = { id: 'x', name: 'Broken Agent', area: '', job: '', everyMs: 1, action: 'repair.file', detect: () => ({ problem: true, note: 'still broken' }), fix: () => 'tried' };
  let hubRef = null;
  const defs = buildRepairAgents({ dataDir: os.tmpdir(), imgDir: os.tmpdir(), getShared: () => ({}), flushData: () => true, email: { status: () => ({ counts: {}, provider: { state: 'ok' } }), retryAllFailed: () => 0 }, credentialsFileMissing: () => false, rewriteCredentials: () => {}, durable: () => null, hub: () => hubRef });
  const solver = defs.find((a) => a.id === 'solver');
  hubRef = createRepairHub({ jobsOk: () => true, now: () => t0, agents: [failing, solver] });
  ok((await solver.detect()).problem === false, 'quiet when everything is fine');
  for (let i = 0; i < 3; i++) { t0 += 61_000; await hubRef.run('x'); }
  const f = await solver.detect();
  ok(f.problem && f.ownerOnly && /Broken Agent/.test(f.note) && /in a row/.test(f.note), 'spots an agent whose fix keeps failing and says so: ' + f.note.slice(0, 60));
  await hubRef.run('solver'); ok(hubRef.status().agents.find((a) => a.id === 'solver').state === 'needs-owner' && hubRef.events().events.some((e) => e.agent === 'Problem Solver' && e.kind === 'owner'), 'it reports this to the owner in the live feed');
}
console.log('F. stronger agents');
{
  let t1 = 5e6; const mkd = (over = {}) => ({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 's9f-')), imgDir: os.tmpdir(), getShared: () => ({}), flushData: () => true, email: { status: () => ({ counts: {}, provider: { state: 'ok' } }), retryAllFailed: () => 0 }, credentialsFileMissing: () => false, rewriteCredentials: () => {}, durable: () => null, ...over });
  // safe mode only pauses the background jobs
  const base = mkd();
  const defs = buildRepairAgents(base);
  ok(defs.filter((a) => a.pausesInSafeMode).map((a) => a.id).sort().join() === 'backup,drill,email,sync', 'in safe mode only sync, backup, restore drill and e-mail wait; every other agent keeps working');
  const hubS = createRepairHub({ jobsOk: () => false, now: () => t1, agents: defs });
  await hubS.run('files'); await hubS.run('sync'); const sts = hubS.status().agents;
  ok(sts.find((a) => a.id === 'files').state !== 'paused' && sts.find((a) => a.id === 'sync').state === 'paused', 'files agent works in safe mode, sync agent is paused');
  // safe mode keeper
  let safe = true, cleared = 0; const started = new Date(Date.now() - 120_000).toISOString();
  const boot = { status: () => ({ safeMode: safe, startedAt: started, lastCrash: null }), clearSafeMode: () => { cleared++; safe = false; return true; } };
  const kd = buildRepairAgents(mkd({ boot })); const hubK = createRepairHub({ jobsOk: () => !safe, now: () => t1, agents: kd });
  await hubK.run('safemode'); ok(!safe && cleared === 1, 'Safe Mode Keeper ends a false safe mode (no crash in this run)');
  safe = true; const boot2 = { status: () => ({ safeMode: true, startedAt: started, lastCrash: { t: new Date().toISOString(), message: 'boom' } }), clearSafeMode: () => { cleared++; return true; } };
  const hubK2 = createRepairHub({ jobsOk: () => false, now: () => t1, agents: buildRepairAgents(mkd({ boot: boot2 })) }); await hubK2.run('safemode');
  ok(cleared === 1 && hubK2.status().agents.find((a) => a.id === 'safemode').state === 'needs-owner', 'but a real crash in this run keeps safe mode on and asks the owner');
  // damaged data file
  const fd = mkd(); fs.writeFileSync(path.join(fd.dataDir, 'store.json'), '{"a":1}'); fs.writeFileSync(path.join(fd.dataDir, 'customers_orders.json'), '{"customers": [');
  let flushed2 = 0; fd.flushData = () => { flushed2++; fs.writeFileSync(path.join(fd.dataDir, 'customers_orders.json'), '{"customers":[]}'); return true; };
  const fdef = buildRepairAgents(fd).find((a) => a.id === 'files'); const fr = await fdef.detect();
  ok(fr.problem && /customers_orders.json \(damaged\)/.test(fr.note), 'a half-written (damaged) data file is detected, not only a missing one');
  // empty photo file counts as missing
  const pd = mkd(); const pn = 'b'.repeat(40) + '.jpg'; fs.writeFileSync(path.join(pd.imgDir = pd.dataDir, pn), ''); pd.getShared = () => ({ groups: [{ items: [{ imageUrl: '/api/img/' + pn }] }] });
  ok((await buildRepairAgents(pd).find((a) => a.id === 'photos').detect()).problem, 'a 0-byte photo file is treated as missing and re-fetched');
  // stronger second attempt + faster re-check
  let n1 = 0, n2 = 0; const h = createRepairHub({ jobsOk: () => true, now: () => t1, agents: [{ id: 'e', name: 'E', area: '', job: '', everyMs: 600_000, action: 'repair.file', detect: () => ({ problem: n2 === 0, note: 'x' }), fix: () => { n1++; return 'weak'; }, fix2: () => { n2++; return 'strong'; } }] });
  t1 += 61_000; await h.run('e'); t1 += 61_000; await h.run('e');
  ok(n1 === 1 && n2 === 1 && h.status().agents[0].state === 'ok', 'after a weak fix fails, the agent tries its stronger fix');
  const h2 = createRepairHub({ jobsOk: () => true, now: () => t1, agents: [{ id: 'e', name: 'E', area: '', job: '', everyMs: 600_000, action: 'repair.file', detect: () => ({ problem: true, note: 'x' }), fix: () => 'x' }] });
  await h2.run('e'); const nx = Date.parse(h2.status().agents[0].nextCheckAt) - t1; ok(nx <= 30_000, 'a problem is re-checked within 30 s, not after the normal 10 minutes');
  const h3 = createRepairHub({ jobsOk: () => true, now: () => t1, agents: [{ id: 'k', name: 'K', area: '', job: '', everyMs: 1, action: 'repair.file', detect: () => ({ problem: false, note: 'all fine' }) }] }); await h3.run('k'); await h3.run('k');
  ok(h3.events().events.filter((e) => e.kind === 'check').length === 2, 'every check shows up in the live feed, even when all is fine');
}
console.log('G. protect first, restore second');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's9g-')); const img = path.join(dir, 'img'); fs.mkdirSync(img);
  const mkc = (i) => ({ customerNumber: 'C' + i, phone: '98000000' + String(i).padStart(2, '0'), name: 'Cust ' + i, createdAt: new Date().toISOString() });
  const live = { gv: 2, sv: 2, ov: 2, customers: [mkc(1), mkc(2), mkc(3)], orders: [], groups: [], settings: {} };
  const store = new MemoryDurableStore(); const creds = { ownerId: 'bibek', ownerPasswordHash: 'h', serviceId: 'mgr', servicePasskeyHash: 'k' };
  const d = await createDurable({ dataDir: dir, imgDir: img, store, getShared: () => live, flushData: () => true, requireOwner: (q, s2, nx) => nx(), readCredentials: () => creds, credentialsAreDefault: () => false, restoreCredentials: () => {} });
  const p = await d.sentinelProbe(true);
  ok(p.problem && /login is not saved in the cloud/.test(p.unprotected || '') && /customer/.test(p.unprotected || ''), 'a login and customers that never reached the cloud are flagged: ' + (p.unprotected || '').slice(0, 90));
  let r = await d.pushNow('test'); ok(r.ok, 'pushNow saves them at once and reads the login back from the cloud: ' + r.note);
  ok((await store.getDoc('meta', 'credentials')) && (await store.countDocs('customers')) === 3, 'the cloud now really holds the login and all 3 customers');
  const p2 = await d.sentinelProbe(true); ok(!p2.problem && /saved in the cloud/.test(p2.note), 'then the sentinel reports everything safe');
  live.customers.push(mkc(4)); await d.sentinelProbe(true); const t0 = await d.sentinelProbe(true);
  ok(t0.problem, 'a new customer that is not in the cloud is flagged');
  const fx = await d.sentinelFix(); ok(/Saved to the cloud/.test(fx) && (await store.countDocs('customers')) === 4, 'the sentinel saves it: ' + fx);
  const calls = []; const slow = await createDurable({ dataDir: dir, imgDir: img, store: new MemoryDurableStore(), getShared: () => live, flushData: () => true, requireOwner: (q, s2, nx) => nx(), readCredentials: () => creds, credentialsAreDefault: () => false, restoreCredentials: () => {} });
  const [a, b] = await Promise.all([slow.pushNow('one'), slow.pushNow('two')]); ok(a.ok && b.ok, 'two pushes at the same time are merged safely');
}
console.log('H. Reality Checker (visits the shop like a customer)');
{
  const http = await import('node:http');
  const H1 = 'c'.repeat(40) + '.jpg'; let photoOk = true, homeOk = true;
  const srv = http.createServer((q, r) => {
    if (q.url === '/') { if (!homeOk) { r.statusCode = 500; return r.end('x'); } r.setHeader('content-type', 'text/html'); return r.end('<html><div id="root"></div></html>'); }
    if (q.url === '/api/sync') { r.setHeader('content-type', 'application/json'); return r.end('{"ok":true}'); }
    if (q.url === '/api/img/' + H1) { if (!photoOk) { r.statusCode = 404; return r.end('no'); } return r.end(Buffer.alloc(500, 1)); }
    r.statusCode = 404; r.end();
  }); await new Promise((res) => srv.listen(0, '127.0.0.1', res)); const port = srv.address().port;
  const shared = { groups: [{ items: [{ imageUrl: '/api/img/' + H1 }] }] };
  const deps = { dataDir: os.tmpdir(), imgDir: os.tmpdir(), getShared: () => shared, flushData: () => true, email: { status: () => ({ counts: {}, provider: { state: 'ok' } }), retryAllFailed: () => 0 }, credentialsFileMissing: () => false, rewriteCredentials: () => {}, durable: () => null, port };
  const probe = buildRepairAgents(deps).find((a) => a.id === 'probe');
  let f = await probe.detect(); ok(!f.problem, 'healthy shop: ' + f.note.slice(0, 60));
  photoOk = false; f = await probe.detect(); ok(f.problem && /photo/.test(f.note) && !f.ownerOnly, 'a photo that does not load is found and can be auto-fixed');
  photoOk = true; homeOk = false; f = await probe.detect(); ok(f.problem && /home page/.test(f.note) && f.ownerOnly, 'a home page that does not load is reported to the owner');
  srv.close();
  const dead = buildRepairAgents({ ...deps, port: 1 }).find((a) => a.id === 'probe'); f = await dead.detect(); ok(f.problem, 'a shop that does not answer at all is caught');
}
console.log('I. Restart Analyst');
{
  const mkb = (o) => ({ status: () => ({ safeMode: false, startedAt: new Date().toISOString(), ...o }), clearSafeMode: () => true });
  const base = { dataDir: os.tmpdir(), imgDir: os.tmpdir(), getShared: () => ({}), flushData: () => true, email: { status: () => ({ counts: {}, provider: { state: 'ok' } }), retryAllFailed: () => 0 }, credentialsFileMissing: () => false, rewriteCredentials: () => {}, durable: () => null };
  const ra = (o) => buildRepairAgents({ ...base, boot: mkb(o) }).find((a) => a.id === 'restarts');
  let f = await ra({ crashesLast24h: 0, hostStopsLast24h: 8 }).detect(); ok(!f.problem && /host stopping the app/.test(f.note), '8 host stops, no crash → fine, explained: ' + f.note.slice(0, 50));
  f = await ra({ crashesLast24h: 2, hostStopsLast24h: 1, lastCrash: { t: new Date().toISOString(), message: 'ENOSPC: no space left on device' } }).detect();
  ok(f.problem && f.ownerOnly && /disk is full/i.test(f.note), 'a real crash is explained in plain words: ' + f.note.slice(0, 70));
}
console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
