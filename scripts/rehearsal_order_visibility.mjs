// Real server: delivered orders leave the manager/owner list after 24 h, stay for the customer for 7 days; cancelled go after 24 h; sales are kept.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { signup } from './lib/rehearsal_signup.mjs';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'vis-'));
const PORT = 3196, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', Origin: B, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
const env = { ...process.env, DATA_DIR: path.join(T, 'data'), CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'), OPS_DURABLE_DIR: path.join(T, 'cloud'), PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off', OPS_NIGHTLY: 'off', ORDER_GAP_SECONDS: '0' };
let child;
const start = async () => { child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env, stdio: 'ignore', detached: true }); for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) return; } catch {} await sleep(500); } };
const stop = async () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} await sleep(800); };
const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
try {
  await start();
  let o = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j.token;
  await call('PUT', '/api/groups', { groups: [{ id: 'g1', name: 'G', category: 'men', gender: 'men', defaultPrice: 500, items: ['a', 'b', 'c'].map((k) => ({ id: 'prod-' + k, name: 'Tee ' + k, price: 500, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'men', gender: 'men', availableSizes: ['M'] })) }] }, o); // the shop starts empty now, so the test adds its own products
  const reg = await signup(call, { name: 'Customer 1', phone: '9800000001', district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' });
  let tok = reg.j.token; const cn = reg.j.customer.customerNumber;
  const it = (await call('GET', '/api/sync?gv=-5', null, tok)).j.groups[0].items[0];
  const place = (id) => call('POST', '/api/orders', { orders: [{ id, customerNumber: cn, items: [{ productId: it.id, name: it.name, price: it.price || 500, quantity: 1, selectedSize: 'M' }], status: 'pending', createdAt: new Date().toISOString() }] }, tok);
  for (const id of ['d1', 'd2', 'd3', 'c1', 'p1']) await place(id);
  for (const id of ['d1', 'd2', 'd3']) { await call('POST', '/api/orders', { orders: [{ id, status: 'accepted' }] }, o); await call('POST', '/api/orders', { orders: [{ id, status: 'completed' }] }, o); }
  await call('POST', '/api/orders', { orders: [{ id: 'c1', customerNumber: cn, status: 'cancelled' }] }, tok);
  const ids = async (t) => ((await call('GET', '/api/sync?ov=-1', null, t)).j.orders || []).map((x) => x.id).sort().join(',');
  ok(await ids(o) === 'c1,d1,d2,d3,p1', 'fresh: manager sees everything');
  const led = async () => ((await call('GET', '/api/sales/ledger', null, o)).j?.ledger || []);
  ok((await led()).length >= 3, 'delivered orders were saved in the sales record when delivered (' + (await led()).length + ')');
  await sleep(2500); // let the server finish writing its files
  await stop();
  const file = path.join(T, 'data', 'store.json'); const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  const set = (id, patch) => Object.assign(st.orders.find((x) => x.id === id), patch);
  set('d1', { deliveredAt: ago(30) });                 // delivered 30 h ago
  set('d2', { deliveredAt: ago(24 * 8) });             // delivered 8 days ago
  set('d3', { deliveredAt: ago(2) });                  // delivered 2 h ago
  set('c1', { cancelledAt: ago(30) });                 // cancelled 30 h ago
  fs.writeFileSync(file, JSON.stringify(st));
  const crit = path.join(T, 'data', 'customers_orders.json'); const cr = JSON.parse(fs.readFileSync(crit, 'utf8')); cr.orders = st.orders; fs.writeFileSync(crit, JSON.stringify(cr));
  await start();
  o = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j.token;
  tok = (await call('POST', '/api/auth/login', { role: 'customer', customerNumber: cn, phone: '9800000001' })).j?.token || tok;
  const mgr = await ids(o);
  ok(mgr === 'd3,p1', 'manager / owner: only the recent delivered order and the pending one remain (' + mgr + ')');
  const cust = await ids(tok);
  ok(cust === 'd1,d3,p1', 'customer: delivered 30 h ago is still there, delivered 8 days ago and cancelled 30 h ago are gone (' + cust + ')');
  const total = (await led()).reduce((s, l) => s + (l.amount || 0), 0);
  ok(total >= 3 * (it.price || 500) * 0.5, 'sales are still counted for all three delivered orders (' + total + ')');
  ok((await led()).filter((l) => ['d1', 'd2', 'd3'].includes(l.id)).length === 3, 'each delivered order is in the sales record exactly once');
} finally { await stop(); }
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
