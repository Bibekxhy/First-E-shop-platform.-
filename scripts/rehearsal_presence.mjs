// Real server: out of stock and restock.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'stk-'));
const PORT = 3197, B = `http://localhost:${PORT}`;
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
  const cs = [];
  for (let i = 1; i <= 4; i++) { const em = 'c' + i + '@example.com'; await call('POST', '/api/customers/email-code', { purpose: 'signup', email: em }); const x = await call('POST', '/api/customers/register', { pin: '4821', email: em, skipVerify: true, profile: { name: 'Cust ' + i, phone: '98000' + (20000 + i), district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' } }); cs.push({ tok: x.j.token, num: x.j.customer?.customerNumber }); }
  let r = await call('GET', '/api/owner/customers-live', null, cs[0].tok);
  ok(r.s === 401 || r.s === 403, 'a customer cannot read the live list (' + r.s + ')');
  r = await call('GET', '/api/owner/customers-live', null, o);
  ok(r.j?.ok && r.j.totalRegisteredCustomers === 4 && r.j.activeCustomers === 0, 'owner sees 4 registered, 0 online at the start (' + r.j?.totalRegisteredCustomers + '/' + r.j?.activeCustomers + ')');
  r = await call('POST', '/api/presence/ping', { cid: 'tabA' }, null);
  ok(r.s === 401, 'a ping without sign-in is refused');
  await call('POST', '/api/presence/ping', { cid: 'tabA' }, cs[0].tok);
  await call('POST', '/api/presence/ping', { cid: 'tabB' }, cs[0].tok);
  await call('POST', '/api/presence/ping', { cid: 'tabA' }, cs[1].tok);
  r = await call('GET', '/api/owner/customers-live', null, o);
  ok(r.j.activeCustomers === 2 && r.j.activeList.length === 2, 'two customers online (one with 2 tabs counts once)');
  ok(r.j.activeList.some((x) => x.name === 'Cust 1' && x.tabs === 2) && r.j.activeList.some((x) => x.name === 'Cust 2'), 'names and tabs are listed');
  let sy = (await call('GET', '/api/sync', null, o)).j;
  ok(sy.customerStats?.activeCustomers === 2 && sy.customerStats?.totalRegisteredCustomers === 4, 'the normal sync carries the same numbers for the owner');
  ok(!(await call('GET', '/api/sync', null, cs[0].tok)).j.customerStats, 'customers do not get the numbers');
  await call('POST', '/api/presence/leave', { cid: 'tabA', token: cs[0].tok }, null);
  r = await call('GET', '/api/owner/customers-live', null, o);
  ok(r.j.activeCustomers === 2, 'one tab closed, the customer is still online');
  await call('POST', '/api/presence/leave', { cid: 'tabB', token: cs[0].tok }, null);
  await call('POST', '/api/presence/leave', { cid: 'tabA', token: cs[1].tok }, null);
  r = await call('GET', '/api/owner/customers-live', null, o);
  ok(r.j.activeCustomers === 0 && r.j.totalRegisteredCustomers === 4, 'all tabs closed: nobody online, 4 still registered');
  await sleep(1200); await stop(); await start();
  const o2 = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j?.token;
  r = await call('GET', '/api/owner/customers-live', null, o2);
  ok(r.j?.totalRegisteredCustomers === 4, 'registered count survives a restart');
} catch (e) { console.log('ERROR', e); fail++; }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); await done(fail ? 1 : 0);
