// Real server: a customer can cancel / remove items; refusals come back with a reason (no more silent "comes back").
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { signup } from './lib/rehearsal_signup.mjs';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'can-'));
const PORT = 3198, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', Origin: B, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
const env = { ...process.env, DATA_DIR: path.join(T, 'data'), CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'), OPS_DURABLE_DIR: path.join(T, 'cloud'), PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off', OPS_NIGHTLY: 'off', ORDER_GAP_SECONDS: '0' };
const child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env, stdio: 'ignore', detached: true });
const stop = async () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} await sleep(500); };
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(500); }
  const o = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j.token;
  await call('PUT', '/api/groups', { groups: [{ id: 'g1', name: 'G', category: 'men', gender: 'men', defaultPrice: 500, items: ['a', 'b', 'c'].map((k) => ({ id: 'prod-' + k, name: 'Tee ' + k, price: 500, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'men', gender: 'men', availableSizes: ['M'] })) }] }, o); // the shop starts empty now, so the test adds its own products
  const reg = await signup(call, { name: 'Customer 1', phone: '9800000001', district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' });
  const tok = reg.j.token, cn = reg.j.customer.customerNumber;
  const groups = (await call('GET', '/api/sync?gv=-5', null, tok)).j.groups;
  const items = groups.flatMap((g) => g.items); const [a, b] = items;
  const line = (it) => ({ productId: it.id, name: it.name, price: it.price || 500, quantity: 1, selectedSize: 'M' });
  const place = async (id, its) => (await call('POST', '/api/orders', { orders: [{ id, customerNumber: cn, items: its.map(line), status: 'pending', createdAt: new Date().toISOString() }] }, tok));
  const mine = async () => ((await call('GET', '/api/sync?ov=-1', null, tok)).j.orders || []);
  const get = async (id) => (await mine()).find((x) => x.id === id);

  await place('t1', [a]);
  let r = await call('POST', '/api/orders', { orders: [{ ...(await get('t1')), status: 'cancelled' }] }, tok);
  ok((await get('t1')).status === 'cancelled' && !r.j.refused, 'customer cancels a pending order');

  await place('t2', [a, b]);
  let t2 = await get('t2');
  r = await call('POST', '/api/orders', { orders: [{ ...t2, items: [t2.items[1]] }] }, tok);
  t2 = await get('t2');
  ok(t2.items.length === 1 && t2.items[0].productId === b.id && t2.status === 'pending', 'removing one item works');
  r = await call('POST', '/api/orders', { orders: [{ ...t2, items: [] }] }, tok);
  ok((await get('t2')).status === 'cancelled', 'removing the last item cancels the order');

  // the remaining product was deleted from the shop: removing the other item must still work
  await place('t3', [a, b]);
  const sy = (await call('GET', '/api/sync?gv=-5', null, o)).j;
  const gs = sy.groups.map((g) => ({ ...g, items: (g.items || []).filter((x) => x.id !== b.id) })).filter((g) => g.items.length);
  const pr = await call('PUT', '/api/groups', { groups: gs }, o);
  let t3 = await get('t3');
  r = await call('POST', '/api/orders', { orders: [{ ...t3, items: [t3.items[0]] }] }, tok); // keep only a, remove b
  ok((await get('t3')).items.length === 1, 'removing an item works even if another product was deleted from the shop (' + pr.s + ')');
  t3 = await get('t3');
  r = await call('POST', '/api/orders', { orders: [{ ...t3, items: [t3.items[0]], status: 'pending' }] }, tok);
  ok((await get('t3')).items.length === 1, 'a repeated save does not lose the item');

  // accepted orders: refusal with a reason
  await place('t4', [a]);
  await call('POST', '/api/orders', { orders: [{ id: 't4', status: 'accepted' }] }, o);
  r = await call('POST', '/api/orders', { orders: [{ ...(await get('t4')), status: 'cancelled' }] }, tok);
  ok(Array.isArray(r.j.refused) && /already accepted/i.test(r.j.refused[0]?.message || ''), 'cancelling an accepted order is refused with a reason (' + JSON.stringify(r.j.refused) + ')');
  ok((await get('t4')).status === 'accepted', 'and the order stays accepted');
  // cancelling twice is quiet
  r = await call('POST', '/api/orders', { orders: [{ ...(await get('t1')), status: 'cancelled' }] }, tok);
  ok(!r.j.refused, 'cancelling an already cancelled order says nothing');
  // someone else cannot touch it
  const reg2 = await signup(call, { name: 'Customer 2', phone: '9800000002', district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'B' });
  r = await call('POST', '/api/orders', { orders: [{ id: 't3', customerNumber: reg2.j.customer.customerNumber, status: 'cancelled' }] }, reg2.j.token);
  ok((await get('t3')).status === 'pending', "another customer cannot cancel someone else's order");
} finally { await stop(); }
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
