// "Order placed" must mean "order is in the cloud copy". The cloud is replaced by a folder (OPS_DURABLE_DIR); everything else is the real server.
// 1) a customer places an order; the moment the answer arrives the order is already in the cloud folder, and the server is then killed hard (kill -9).
// 2) the cloud cannot be written: the customer still gets the answer within a few seconds (the shop never hangs on the cloud).
// Run: node scripts/rehearsal_order_in_cloud.mjs      (own temporary folders, port 3202, never touches real shop data)
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { signup, ensureCatalog } from './lib/rehearsal_signup.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'incloud-'));
const PORT = 3202, B = `http://localhost:${PORT}`;
const DATA = path.join(T, 'data'), CLOUD = path.join(T, 'cloud'), OUTSIDE = path.join(T, 'outside', 'cred.json');
let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ipSeq = 1;
const call = async (method, p, body, tok) => { const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.7.0.' + (ipSeq++ % 250 + 1), ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch { /* not json */ } return { s: r.status, j }; };
let child = null;
const start = async (extraEnv = {}) => {
  child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env: { ...process.env, DATA_DIR: DATA, CRED_BACKUP_FILE: OUTSIDE, OPS_DURABLE_DIR: CLOUD, PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', ORDER_GAP_SECONDS: '0', ...extraEnv }, stdio: 'ignore', detached: true });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) return; } catch { /* not up yet */ } await sleep(500); }
  throw new Error('server did not start');
};
const kill9 = async () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { child?.kill('SIGKILL'); } await sleep(1000); child = null; };
const inCloud = (id) => { try { return JSON.parse(JSON.parse(fs.readFileSync(path.join(CLOUD, 'docs', 'orders', encodeURIComponent(id) + '.json'), 'utf8')).json); } catch { return null; } };
const mkOrder = (c, item, id) => ({ id, orderNumber: 0, customerNumber: c.num, customerName: 'Cloud Tester', phone: c.phone, district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A', items: [{ productId: item.id, name: item.name, imageUrl: '', price: item.price, quantity: 1, selectedSize: 'M' }], totalPrice: item.price, status: 'pending', createdAt: new Date().toISOString() });

try {
  console.log('ORDER-IN-CLOUD REHEARSAL');
  await start(); await sleep(1500);
  const o = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j?.token; ok(!!o, 'owner signs in');
  const cat = await ensureCatalog(call, o); const item = cat.j.groups[0].items[0];
  const x = await signup(call, { name: 'Cloud Tester', phone: '9800000077', district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' });
  const c = { tok: x.j?.token, num: x.j?.customer?.customerNumber || x.j?.profile?.customerNumber, phone: '9800000077' };
  ok(!!c.tok && !!c.num, 'a customer signs up');
  await sleep(500);

  console.log('-- 1. the answer comes only after the cloud has the order --');
  for (let i = 1; i <= 3; i++) {
    const t0 = Date.now();
    const r = await call('POST', '/api/orders', { orders: [mkOrder(c, item, 'cloud-ord-' + i)] }, c.tok);
    const took = Date.now() - t0;
    const doc = inCloud('cloud-ord-' + i);
    ok(r.j?.ok, 'order ' + i + ' is accepted', JSON.stringify(r.j));
    ok(!!doc && doc.id === 'cloud-ord-' + i, 'order ' + i + ': it is ALREADY in the cloud folder when the answer arrives (answer took ' + took + ' ms)');
    ok(took < 4500, 'order ' + i + ': the wait is short (' + took + ' ms)');
  }
  console.log('-- the same for a manager moving an order on --');
  { const t0 = Date.now();
    const r = await call('POST', '/api/orders', { orders: [{ id: 'cloud-ord-1', status: 'out_for_delivery', assignedRider: '9800000000' }] }, o);
    const took = Date.now() - t0; const doc = inCloud('cloud-ord-1');
    ok(r.j?.ok, 'the manager moves order 1 on', JSON.stringify(r.j));
    ok(doc?.status === 'out_for_delivery', 'the cloud copy already shows the new status when the answer arrives (' + took + ' ms)', JSON.stringify(doc?.status));
    ok(took < 4500, 'the wait is short (' + took + ' ms)');
  }
  await kill9(); // the host dies right now, with no time for a normal sync
  fs.rmSync(DATA, { recursive: true, force: true }); fs.rmSync(path.dirname(OUTSIDE), { recursive: true, force: true }); // and the disk is gone too
  await start(); await sleep(2500);
  const o2 = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j?.token; ok(!!o2, 'after kill + wiped disk: owner signs in again');
  const ids = ['cloud-ord-1', 'cloud-ord-2', 'cloud-ord-3'];
  let back = [];
  for (let i = 0; i < 60 && back.length < 3; i++) { await sleep(2000); const s = await call('GET', '/api/sync?ov=-1&gv=-5', null, o2); back = (s.j?.orders || []).filter((q) => ids.includes(q.id)); }
  ok(back.length === 3 && back.find((q) => q.id === 'cloud-ord-1')?.status === 'out_for_delivery', 'the three orders all came back from the cloud (' + back.length + ' of 3)');
  await kill9();

  console.log('-- 2. the cloud cannot be written: the customer is not kept waiting --');
  fs.rmSync(DATA, { recursive: true, force: true }); fs.rmSync(path.dirname(OUTSIDE), { recursive: true, force: true }); fs.rmSync(CLOUD, { recursive: true, force: true });
  await start({ ORDER_CLOUD_WAIT_SECONDS: '3' }); await sleep(1500);
  const o3 = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j?.token;
  const cat3 = await ensureCatalog(call, o3); const item3 = cat3.j.groups[0].items[0];
  const x3 = await signup(call, { name: 'Cloud Tester', phone: '9800000078', district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' });
  const c3 = { tok: x3.j?.token, num: x3.j?.customer?.customerNumber || x3.j?.profile?.customerNumber, phone: '9800000078' };
  await sleep(1500);
  fs.rmSync(path.join(CLOUD, 'docs', 'orders'), { recursive: true, force: true }); fs.writeFileSync(path.join(CLOUD, 'docs', 'orders'), 'not a folder'); // from now on the cloud refuses new orders
  const t0 = Date.now();
  const r3 = await call('POST', '/api/orders', { orders: [mkOrder(c3, item3, 'cloud-ord-down')] }, c3.tok);
  const took3 = Date.now() - t0;
  ok(r3.j?.ok, 'cloud down: the order is still accepted', JSON.stringify(r3.j));
  ok(took3 < 6000, 'cloud down: the customer waits at most a few seconds (' + took3 + ' ms)');
  const mine = ((await call('GET', '/api/sync?ov=-1', null, c3.tok)).j?.orders || []).find((q) => q.id === 'cloud-ord-down');
  ok(!!mine, 'cloud down: the order is saved on the server');
} catch (e) { fail++; console.log('  FAIL crashed: ' + (e?.stack || e)); }
finally { try { process.kill(-child.pid, 'SIGKILL'); } catch { child?.kill('SIGKILL'); } fs.rmSync(T, { recursive: true, force: true }); }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
