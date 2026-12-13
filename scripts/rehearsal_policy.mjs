// Real server: delivery info + return policy reach customers, size chart survives a product update.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { signup, ensureCatalog } from './lib/rehearsal_signup.mjs';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'pol-'));
const PORT = 3199, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', Origin: B, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
const env = { ...process.env, DATA_DIR: path.join(T, 'data'), CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'), OPS_DURABLE_DIR: path.join(T, 'cloud'), PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off', OPS_NIGHTLY: 'off', ORDER_GAP_SECONDS: '0' };
let child;
const start = async () => { child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env, stdio: 'ignore', detached: true }); for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) return; } catch {} await sleep(500); } };
const stop = async () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} await sleep(800); };
try {
  await start();
  const o = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j?.token;
  const long = 'x'.repeat(5000);
  let r = await call('PUT', '/api/settings', { settings: { deliveryInfo: 'Itahari: Rs 100, 1-2 days', returnPolicy: long } }, o);
  ok(r.s === 200, 'owner saves delivery and return text (' + r.s + ')');
  const anon = (await call('GET', '/api/sync')).j;
  ok(anon.settings?.deliveryInfo === 'Itahari: Rs 100, 1-2 days', 'a visitor receives the delivery text');
  ok(anon.settings?.returnPolicy?.length === 1200, 'long text is cut to 1200 characters');
  r = await call('PUT', '/api/settings', { settings: { privacyNotice: 'We keep your name, phone and address to deliver your order.' } }, o);
  ok(r.s === 200 && (await call('GET', '/api/sync')).j.settings?.privacyNotice === 'We keep your name, phone and address to deliver your order.', 'owner saves a privacy notice and a visitor receives it');
  await call('PUT', '/api/settings', { settings: { privacyNotice: 'y'.repeat(5000) } }, o);
  ok((await call('GET', '/api/sync')).j.settings?.privacyNotice?.length === 1200, 'a long privacy notice is cut to 1200 characters');
  const noAuth = await call('PUT', '/api/settings', { settings: { deliveryInfo: 'hack' } });
  const noAuthP = await call('PUT', '/api/settings', { settings: { privacyNotice: 'hack' } });
  ok(noAuthP.s === 401 || noAuthP.s === 403, 'a visitor cannot change the privacy notice (' + noAuthP.s + ')');
  ok(noAuth.s === 401 || noAuth.s === 403, 'a visitor cannot change it (' + noAuth.s + ')');
  r = await call('PUT', '/api/settings', { settings: { deliveryInfo: 123 } }, o);
  ok((await call('GET', '/api/sync')).j.settings.deliveryInfo === '', 'a non-text value is stored as empty');
  await call('PUT', '/api/settings', { settings: { privacyNotice: 123 } }, o);
  ok((await call('GET', '/api/sync')).j.settings.privacyNotice === '', 'a non-text privacy notice is stored as empty');
  // size chart on a product survives a groups save
  const sy = (await ensureCatalog(call, o)).j;
  const groups = sy.groups; groups[0].items[0].sizeChart = 'Size | Chest\nM | 38';
  r = await call('PUT', '/api/groups', { groups }, o);
  const reg = await signup(call, { name: 'Customer 1', phone: '9800000001', district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' });
  const back = (await call('GET', '/api/sync?gv=-5', null, reg.j.token)).j.groups[0].items[0];
  ok(back.sizeChart === 'Size | Chest\nM | 38', 'size chart is saved with the product and visible to customers (' + r.s + ')');
  // contact e-mail: one clean address only
  r = await call('PUT', '/api/settings', { settings: { email: 'Size exchange within 3 days@gmail.com' } }, o);
  ok(r.s === 400, 'text inside the contact e-mail is refused (' + r.s + ')');
  r = await call('PUT', '/api/settings', { settings: { email: 'shop@gmail.com' } }, o);
  ok(r.s === 200 && (await call('GET', '/api/sync')).j.settings.email === 'shop@gmail.com', 'a clean e-mail is saved');
  // a broken e-mail already on disk is repaired at start-up from the owner address
  await stop();
  const rec = (JSON.parse(fs.readFileSync(path.join(T, 'o', 'c.json'), 'utf8')).recoveryEmail) || '';
  const file = path.join(T, 'data', 'store.json');
  const st = JSON.parse(fs.readFileSync(file, 'utf8'));
  const owner = rec || 'owner@example.com';
  st.settings.recoveryEmail = owner;
  st.settings.email = owner.slice(0, owner.lastIndexOf('.')) + '.coSize exchange within 3 days if unused and tags on.”m';
  fs.writeFileSync(file, JSON.stringify(st));
  await start();
  const fixed = (await call('GET', '/api/sync')).j.settings;
  ok(fixed.email === owner, 'broken contact e-mail is put back at start-up (' + fixed.email + ')');
  ok(String(fixed.emailBeforeRepair || '').includes('Size exchange'), 'the broken text is kept in emailBeforeRepair, nothing is lost');
} finally { await stop(); }
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
