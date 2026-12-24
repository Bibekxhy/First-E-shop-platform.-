// Real server: 2 devices per customer/owner, 20 managers at once, live changes between managers
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { signup } from './lib/rehearsal_signup.mjs';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'dv-'));
const PORT = 3199, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', Origin: B, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
const env = { ...process.env, DATA_DIR: path.join(T, 'data'), CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'), OPS_DURABLE_DIR: path.join(T, 'cloud'), PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off', OPS_NIGHTLY: 'off', ORDER_GAP_SECONDS: '0', OWNER_MAX_DEVICES: '2', CUSTOMER_MAX_DEVICES: '2' };
let child;
const start = async () => { child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env, stdio: 'ignore', detached: true }); for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) return; } catch {} await sleep(500); } };
const stop = async () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} await sleep(800); };
try {
  await start();
  const login = (b) => call('POST', '/api/auth/login', b);
  const ownerLogin = () => login({ role: 'owner', id: 'owner', password: 'ownerpass1' });
  const mgrLogin = () => login({ role: 'service', id: 'manager', password: 'svcpass1' });
  const sync = (tok) => call('GET', '/api/sync?ov=-1&gv=-5', null, tok);

  // owner: 2 devices
  const o1 = (await ownerLogin()).j.token, o2 = (await ownerLogin()).j.token;
  ok((await sync(o1)).j.authenticated && (await sync(o2)).j.authenticated, 'owner: two devices both signed in');
  const o3 = (await ownerLogin()).j.token;
  const s1 = (await sync(o1)).j;
  ok(s1.authenticated === false && s1.replaced === true, 'owner: 3rd device signs out the first, which is told it was replaced');
  ok((await sync(o2)).j.authenticated && (await sync(o3)).j.authenticated, 'owner: the 2nd and 3rd devices stay signed in');
  ok((await call('GET', '/api/auth/session', null, o1)).j.replaced === true, 'owner: session check also says "replaced"');

  // customer: 2 devices
  const reg = await signup(call, { name: 'Customer 1', phone: '9800000001', district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' });
  const cn = reg.j.customer.customerNumber; const c1 = reg.j.token;
  const c2 = (await call('POST', '/api/customers/login', { identifier: '9800000001', pin: '4827' })).j.token;
  ok(c2 && (await sync(c1)).j.authenticated, 'customer: two devices signed in');
  const c3 = (await call('POST', '/api/customers/login', { identifier: '9800000001', pin: '4827' })).j.token;
  ok((await sync(c1)).j.replaced === true && (await sync(c2)).j.authenticated && (await sync(c3)).j.authenticated, 'customer: 3rd device signs out the first only');
  const reg2 = await signup(call, { name: 'Customer 2', phone: '9800000002', district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' });
  ok((await sync(reg2.j.token)).j.authenticated, 'customer: another customer is not affected');

  // 22 managers
  const mt = [];
  for (let i = 0; i < 22; i++) mt.push((await mgrLogin()).j.token);
  const alive = await Promise.all(mt.map(async (t) => (await sync(t)).j.authenticated));
  ok(alive.filter(Boolean).length === 20 && !alive[0] && !alive[1] && alive.slice(2).every(Boolean), 'managers: 20 signed in at once; the 21st and 22nd logins signed out the two oldest');
  const [mA, mB, mC] = mt.slice(10, 13);

  // live: manager A accepts, manager B sees it at once
  await call('PUT', '/api/groups', { groups: [{ id: 'g1', name: 'G', category: 'men', gender: 'men', defaultPrice: 500, items: [{ id: 'prod-1', name: 'Tee', price: 500, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'men', gender: 'men', availableSizes: ['M'] }] }] }, o3);
  await call('POST', '/api/orders', { orders: [{ id: 'live-1', customerNumber: cn, items: [{ productId: 'prod-1', name: 'Tee', price: 500, quantity: 1, selectedSize: 'M' }], status: 'pending' }] }, c3);
  const ovB = (await sync(mB)).j.ov;
  const tk = (await call('POST', '/api/sync/ticket', {}, mB)).j?.ticket;
  const stream = await fetch(B + '/api/sync/stream?ticket=' + encodeURIComponent(tk || '')); const rd = stream.body.getReader(); let seen = '';
  (async () => { for (;;) { const { value, done } = await rd.read(); if (done) break; seen += Buffer.from(value).toString(); } })().catch(() => {});
  await sleep(300);
  await call('POST', '/api/orders', { orders: [{ id: 'live-1', status: 'accepted' }] }, mA);
  await sleep(500);
  ok(/"type":"orders"/.test(seen), 'live push: every open manager phone is told at the same moment an order changed');
  const bView = (await call('GET', '/api/sync?ov=' + ovB, null, mB)).j;
  ok((bView.orders || []).find((x) => x.id === 'live-1')?.status === 'accepted', 'manager B sees the order accepted by manager A');
  // manager B completes it; manager C (late) taps Accept again: must not undo
  await call('POST', '/api/orders', { orders: [{ id: 'live-1', status: 'completed' }] }, mB);
  await call('POST', '/api/orders', { orders: [{ id: 'live-1', status: 'accepted' }] }, mC);
  const fin = ((await call('GET', '/api/sync?ov=-1', null, mC)).j.orders || []).find((x) => x.id === 'live-1');
  ok(fin?.status === 'completed', 'a late Accept from a third manager does not undo manager B\'s Complete (' + fin?.status + ')');
  rd.cancel().catch(() => {});
} catch (e) { fail++; console.log('  FAIL crashed', e); }
finally { await stop(); fs.rmSync(T, { recursive: true, force: true }); }
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
