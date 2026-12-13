// Real server: out of stock and restock.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { signup } from './lib/rehearsal_signup.mjs';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'stk-'));
const PORT = 3196, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', Origin: B, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
const env = { ...process.env, DATA_DIR: path.join(T, 'data'), CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'), OPS_DURABLE_DIR: path.join(T, 'cloud'), PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off', OPS_NIGHTLY: 'off', ORDER_GAP_SECONDS: '0' };
let child;
const start = async () => { child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env, stdio: 'ignore', detached: true }); for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) return; } catch {} await sleep(500); } };
const stop = async () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} await sleep(800); };
const done = async (code) => { await stop(); process.exit(code); };
try {
  await start();
  const o = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j?.token;
  const m = (await call('POST', '/api/auth/login', { role: 'service', id: 'manager', password: 'svcpass1' })).j?.token;
  const mk = (id, name) => ({ id, name, price: 500, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'men', gender: 'men', availableSizes: ['M'] });
  await call('PUT', '/api/groups', { groups: [{ id: 'g1', name: 'G', category: 'men', gender: 'men', defaultPrice: 500, items: [mk('tee', 'White Tee')] }] }, o);
  const cs = [];
  for (let i = 1; i <= 5; i++) { const x = await signup(call, { name: 'C' + i, phone: '98000' + (10000 + i), district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' }); cs.push({ tok: x.j.token, num: x.j.customer?.customerNumber, phone: '98000' + (10000 + i) }); }
  for (let i = 0; i < 5; i++) await call('POST', '/api/orders', { orders: [{ id: 'o' + i, customerNumber: cs[i].num, customerName: 'C', phone: cs[i].phone, district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A', items: [{ productId: 'tee', name: 'White Tee', price: 500, quantity: 1, selectedSize: 'M' }], totalPrice: 500, status: 'pending', createdAt: new Date().toISOString() }] }, cs[i].tok);
  let r = await call('POST', '/api/stock/out-of-stock', { orderId: 'o0', productIds: ['tee'] }, m);
  ok(r.j?.ok, 'out of stock pressed once');
  const st = async () => (await call('GET', '/api/sync?ov=-1&gv=-5', null, o)).j;
  let y = await st();
  ok(y.orders.filter((x) => x.rejectReason === 'out_of_stock').length === 5, 'all 5 orders of the product are in Stock pending');
  r = await call('POST', '/api/stock/restock-orders', { orderIds: ['o0'] }, cs[0].tok);
  ok(r.s === 401 || r.s === 403, 'a customer cannot restock');
  r = await call('POST', '/api/stock/restock-orders', { orderIds: ['o0', 'o1'] }, m);
  ok(r.j?.ok && r.j.orders === 2 && r.j.customersTold === 2 && r.j.productsBack === 0, 'two chosen orders restocked, product stays out of stock');
  y = await st();
  ok(y.orders.filter((x) => x.rejectReason === 'out_of_stock' && !x.stockHold.restockedAt).length === 3 && y.groups[0].items[0].isOutOfStock === true, '3 still waiting');
  r = await call('POST', '/api/stock/restock-orders', { orderIds: ['o0'] }, m);
  ok(r.s === 400, 'an already restocked order is refused');
  r = await call('POST', '/api/stock/restock-orders', { orderIds: ['o2', 'o3', 'o4'] }, o);
  ok(r.j?.ok && r.j.orders === 3 && r.j.productsBack === 1, 'select all rest: product comes back');
  y = await st();
  ok(y.groups[0].items[0].isOutOfStock === false, 'product available again');
  const s = (await call('GET', '/api/sync?mv=0', null, cs[4].tok)).j;
  ok(s.messages?.some((x) => x.kind === 'restocked'), 'customer told');
} catch (e) { console.log('ERROR', e); fail++; }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); await done(fail ? 1 : 0);
