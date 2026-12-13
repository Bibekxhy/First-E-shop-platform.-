// Real server: customer profile photo.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'ppr-'));
const PORT = 3197, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', Origin: B, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
const env = { ...process.env, DATA_DIR: path.join(T, 'data'), CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'), OPS_DURABLE_DIR: path.join(T, 'cloud'), PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off', OPS_NIGHTLY: 'off', ORDER_GAP_SECONDS: '0', PROFILE_PHOTOS_ENABLED: '1' };
let child;
const start = async () => { child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env, stdio: 'ignore', detached: true }); for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) return; } catch {} await sleep(500); } };
const stop = async () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} await sleep(800); };
const done = async (code) => { await stop(); process.exit(code); };
try {
  await start();
  const o = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j?.token;
  const mg = (await call('POST', '/api/v1/integration/tokens', { name: 'T', role: 'service', expiresInDays: 30, scope: 'shop' }, o)).j?.token.apiKey;
  const mk = async (email, phone) => { await call('POST', '/api/customers/email-code', { purpose: 'signup', email }); const reg = await call('POST', '/api/customers/register', { pin: '4821', email, skipVerify: true, profile: { name: 'Cust ' + phone, phone, district: 'Kathmandu', municipality: 'KMC', wardNo: '4' } }); return { n: reg.j.customer.customerNumber, t: reg.j.token }; };
  const a = await mk('a@example.com', '9800000011'), b = await mk('b@example.com', '9800000012');
  // a real PNG (not re-encoded by the shop: the same bytes must come back)
  const png = Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]), Buffer.alloc(3000, 7)]);
  const get = async (p, tok) => { const r = await fetch(B + p, { headers: tok ? { Authorization: 'Bearer ' + tok } : {} }); return { s: r.status, ct: r.headers.get('content-type'), buf: Buffer.from(await r.arrayBuffer()) }; };
  let r = await call('GET', '/api/customers/me/photo-info', null, a.t); ok(r.s === 200 && r.j.v === 0, 'no photo at first');
  r = await call('PUT', '/api/customers/me/photo', { data: png.toString('base64') }); ok(r.s === 401, 'signed-out upload refused');
  r = await call('PUT', '/api/customers/me/photo', { data: Buffer.from('not a picture at all, just text').toString('base64') }, a.t); ok(r.s === 400, 'a non-picture is refused');
  r = await call('PUT', '/api/customers/me/photo', { data: png.toString('base64') }, a.t); ok(r.s === 200 && r.j.v > 0, 'a picture is accepted');
  const v = r.j.v;
  let g = await get('/api/customers/me/photo', a.t); ok(g.s === 200 && g.ct === 'image/png' && g.buf.equals(png), 'the customer gets back exactly the same bytes');
  g = await get('/api/customers/' + a.n + '/photo', mg); ok(g.s === 200 && g.buf.equals(png), 'a manager key can open it');
  g = await get('/api/customers/' + a.n + '/photo', o); ok(g.s === 200, 'the owner can open it');
  g = await get('/api/customers/' + a.n + '/photo', b.t); ok(g.s === 404, 'another customer cannot open it');
  g = await get('/api/customers/' + a.n + '/photo'); ok(g.s === 404, 'a stranger cannot open it');
  r = await call('GET', '/api/customers/me/photo-info', null, a.t); ok(r.j.v === v, 'the version is the same');
  // the order row carries the version so the app knows there is a photo
  await call('PUT', '/api/groups', { groups: [{ id: 'g1', name: 'G', category: 'men', gender: 'men', defaultPrice: 500, items: [{ id: 'tee', name: 'Blue Tee', price: 500, imageUrl: '/api/img/blue-tee.jpg', images: ['/a.jpg'], category: 'men', gender: 'men', availableSizes: ['M'] }] }] }, o);
  await call('POST', '/api/orders', { orders: [{ id: 'ord-1', customerNumber: a.n, customerName: 'Cust', phone: '9800000011', district: 'Kathmandu', municipality: 'KMC', wardNo: '4', status: 'pending', createdAt: new Date().toISOString(), items: [{ productId: 'tee', name: 'Blue Tee', price: 500, quantity: 1, selectedSize: 'M', imageUrl: '/api/img/blue-tee.jpg' }], totalPrice: 500 }] }, a.t);
  r = await call('GET', '/api/v1/integration/orders?status=all', null, mg);
  const row = (r.j?.orders || []).find((x) => x.customerNumber === a.n);
  ok(row && row.custPhotoV === v, 'the manager order row has customerNumber and the photo version (' + JSON.stringify(row && row.custPhotoV) + ')');
  r = await call('DELETE', '/api/customers/me/photo', null, a.t); ok(r.s === 200 && r.j.v === 0, 'remove works');
  g = await get('/api/customers/me/photo', a.t); ok(g.s === 404, 'removed: nothing to show');
  r = await call('PUT', '/api/customers/me/photo', { data: 'x'.repeat(15 * 1024 * 1024) }, a.t); ok(r.s === 400, 'too big is refused');
} catch (e) { fail++; console.log('  FAIL crashed ' + e); }
console.log(pass + ' passed, ' + fail + ' failed');
await done(fail ? 1 : 0);
