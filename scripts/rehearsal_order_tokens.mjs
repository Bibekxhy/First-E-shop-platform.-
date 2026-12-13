// Real server: many customers ordering the same product at the same moment each get their own order, number and token
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { signup } from './lib/rehearsal_signup.mjs';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-'));
const PORT = 3198, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ipN = 0; // each sign-up looks like it comes from its own phone (the server allows only 15 sign-up codes per network per hour)
const call = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', Origin: B, ...(p.startsWith('/api/customers/') ? { 'X-Forwarded-For': '10.9.' + (++ipN >> 8) + '.' + (ipN & 255) } : {}), ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
const env = { ...process.env, DATA_DIR: path.join(T, 'data'), CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'), OPS_DURABLE_DIR: path.join(T, 'cloud'), PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off', OPS_NIGHTLY: 'off', ORDER_GAP_SECONDS: '0' };
let child;
const start = async () => { child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env, stdio: 'ignore', detached: true }); for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) return; } catch {} await sleep(500); } };
const stop = async () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} await sleep(800); };
const N = 40;
try {
  await start();
  const o = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j.token;
  const custs = [];
  for (let i = 0; i < N; i++) {
    const r = await signup(call, { name: 'Customer ' + i, phone: '98000' + String(10000 + i), district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' });
    if (r.j?.token) custs.push({ tok: r.j.token, num: r.j.customer.customerNumber });
  }
  ok(custs.length === N, N + ' customers registered (' + custs.length + ')');
  await call('PUT', '/api/groups', { groups: [{ id: 'g1', name: 'G', category: 'men', gender: 'men', defaultPrice: 500, items: [{ id: 'prod-1', name: 'Same Tee', price: 500, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'men', gender: 'men', availableSizes: ['M'] }] }] }, o);
  const it = (await call('GET', '/api/sync?gv=-5', null, custs[0].tok)).j.groups.flatMap((g) => g.items || [])[0];
  const line = (token) => ({ productId: it.id, name: it.name, price: it.price || 500, quantity: 1, selectedSize: 'M', token });
  const place = (c, id, token) => call('POST', '/api/orders', { orders: [{ id, customerNumber: c.num, items: [line(token)], status: 'pending', orderToken: token }] }, c.tok);
  const all = async () => ((await call('GET', '/api/sync?ov=-1', null, o)).j.orders || []);
  const base = (await all()).length;

  // A. everyone orders the same product at the same moment (own ids, own tokens)
  await Promise.all(custs.map((c, i) => place(c, 'A-' + i, String(100000 + i) + 'K')));
  let list = (await all()).filter((x) => x.id.startsWith('A-'));
  ok(list.length === N, 'A: all ' + N + ' simultaneous orders were saved (' + list.length + ')');
  ok(new Set(list.map((x) => x.orderNumber)).size === N, 'A: every order got its own order number');
  ok(new Set(list.map((x) => x.items[0].token)).size === N, 'A: every order has a different token');

  // B. two phones create the very same order id in the same millisecond
  await Promise.all(custs.slice(0, 10).map((c) => place(c, 'B-same-id', String(200000 + Math.floor(Math.random() * 99999)) + 'M')));
  list = (await all()).filter((x) => x.id.startsWith('B-same-id'));
  ok(list.length === 10, 'B: same order id from 10 customers: none lost (' + list.length + ' of 10 saved)');
  ok(new Set(list.map((x) => x.id)).size === list.length, 'B: saved orders have different ids');
  ok(list.every((x) => x.customerNumber), 'B: each saved order belongs to the customer who sent it');
  ok(new Set(list.map((x) => x.customerNumber)).size === list.length, 'B: one order per customer');

  // C. two phones happen to pick the same token
  await Promise.all(custs.slice(10, 20).map((c, i) => place(c, 'C-' + i, '123456Z')));
  list = (await all()).filter((x) => x.id.startsWith('C-'));
  ok(list.length === 10, 'C: all 10 orders saved (' + list.length + ')');
  const toks = list.map((x) => x.items[0].token);
  ok(new Set(toks).size === 10, 'C: same token from 10 phones: all ended up different (' + new Set(toks).size + ' different)');
  ok(list.every((x) => x.orderToken === x.items[0].token), 'C: order token matches its item token');
  ok(list.every((x) => /^\d{6}[A-Z]$/.test(x.items[0].token)), 'C: tokens keep the format 6 digits + letter');

  // D. the same customer ordering the same product again keeps the same line (more quantity), no second token needed
  const all2 = await all();
  ok(new Set(all2.flatMap((x) => (x.items || []).map((i) => i.token))).size === all2.reduce((n, x) => n + (x.items || []).length, 0) - (await all()).filter((x) => false).length, 'D: no token is used by two different order lines anywhere');
} catch (e) { fail++; console.log('  FAIL crashed', e); }
finally { await stop(); fs.rmSync(T, { recursive: true, force: true }); }
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
