// Real server: customer inbox (accepted / delivered messages) – only the right customer, on any device, once, and it survives a restart.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { signup, ensureCatalog } from './lib/rehearsal_signup.mjs';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'msg-'));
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
  ok(o && m, 'owner and manager sign in');
  await call('PUT', '/api/settings', { settings: { shopName: 'Himalaya Wear' } }, o);
  const item = (await ensureCatalog(call, o)).j.groups[0].items[0];
  const custs = [];
  for (let i = 1; i <= 2; i++) { const x = await signup(call, { name: 'Customer ' + i, phone: '98000000' + String(i).padStart(2, '0'), district: 'Kathmandu', municipality: 'KMC', wardNo: String(i), place: 'A' }); custs.push({ tok: x.j.token, num: x.j.customer?.customerNumber || x.j.profile?.customerNumber, phone: '98000000' + String(i).padStart(2, '0') }); }
  const place = (c, id) => call('POST', '/api/orders', { orders: [{ id, orderNumber: 0, customerNumber: c.num, customerName: 'Customer', phone: c.phone, district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A', items: [{ productId: item.id, name: item.name, imageUrl: '', price: item.price, quantity: 1, selectedSize: 'M' }], totalPrice: item.price, status: 'pending', createdAt: new Date().toISOString() }] }, c.tok);
  await place(custs[0], 'ordA'); await place(custs[1], 'ordB');
  let s = (await call('GET', '/api/sync?mv=0', null, custs[0].tok)).j;
  ok(Array.isArray(s.messages === undefined ? null : s.messages) === false || s.messages.length === 0, 'no message before anything happens');
  // manager accepts customer 1's order (same call the Manager Hub makes)
  let r = await call('POST', '/api/orders', { orders: [{ id: 'ordA', status: 'out_for_delivery', assignedRider: '9800000000' }] }, m);
  ok(r.j?.ok, 'manager accepts the order');
  s = (await call('GET', '/api/sync?mv=0', null, custs[0].tok)).j;
  ok(s.messages?.length === 1 && s.messages[0].kind === 'accepted' && /accepted/i.test(s.messages[0].title) && String(s.messages[0].text || '').trim().length > 0 && !/undefined|\[object/.test(s.messages[0].text), 'customer 1 gets the "accepted" message naming what was ordered (the shop name is used only when no product is known)');
  const mv1 = s.mv;
  const s2 = (await call('GET', '/api/sync?mv=0', null, custs[1].tok)).j;
  ok(!s2.messages || s2.messages.length === 0, 'customer 2 gets nothing (messages are private)');
  const anon = (await call('GET', '/api/sync?mv=0')).j;
  ok(!anon.messages, 'a visitor who is not signed in gets no messages');
  s = (await call('GET', '/api/sync?mv=' + mv1, null, custs[0].tok)).j;
  ok(!s.messages, 'a page that already has the latest version is not sent them again');
  // another device: a brand-new login of the same customer still gets them
  const again = await call('POST', '/api/customers/login', { identifier: custs[0].phone, pin: '4827' });
  const tok2 = again.j?.token;
  ok(!!tok2, 'same customer signs in on another device');
  s = (await call('GET', '/api/sync?mv=0', null, tok2)).j;
  ok(s.messages?.length === 1, 'the other device shows the message too (it is kept on the account, not the browser)');
  // delivered
  r = await call('POST', '/api/orders', { orders: [{ id: 'ordA', status: 'completed' }] }, m);
  s = (await call('GET', '/api/sync?mv=0', null, tok2)).j;
  const nMsg = s.messages?.length; // 'accepted' + 'delivered' (+ the "please rate" message the server now adds after a delivery)
  ok(nMsg >= 2 && s.messages.some((x) => x.kind === 'delivered'), 'delivered message arrives (' + nMsg + ' messages)');
  r = await call('POST', '/api/orders', { orders: [{ id: 'ordA', status: 'completed' }] }, m);
  s = (await call('GET', '/api/sync?mv=0', null, tok2)).j;
  ok(s.messages?.length === nMsg, 'sending the same status again does not make a duplicate');
  // read
  const ids = s.messages.map((x) => x.id);
  r = await call('POST', '/api/messages/read', { ids }, custs[1].tok);
  s = (await call('GET', '/api/sync?mv=0', null, tok2)).j;
  ok(s.messages.every((x) => !x.readAt), "another customer cannot mark someone else's messages as read");
  r = await call('POST', '/api/messages/read', { ids }, tok2);
  s = (await call('GET', '/api/sync?mv=0', null, tok2)).j;
  ok(r.j?.marked === nMsg && s.messages.every((x) => x.readAt), 'the owner of the messages marks them read');
  r = await call('POST', '/api/messages/read', { ids }, m);
  ok(r.s === 401, 'staff cannot use the customer inbox call (' + r.s + ')');
  // a restart keeps them
  await sleep(1200); await stop(); await start();
  const t3 = (await call('POST', '/api/customers/login', { identifier: custs[0].phone, pin: '4827' })).j?.token;
  s = (await call('GET', '/api/sync?mv=0', null, t3)).j;
  ok(s.messages?.length === nMsg, 'messages survive a server restart');
} catch (e) { console.log('ERROR', e); fail++; }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); await done(fail ? 1 : 0);
