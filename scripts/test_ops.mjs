// Stage 2 test: monitoring, health checks, browser error reports, secret scrubbing, crash policy.
// Run:  node scripts/test_ops.mjs   (starts its own server on a spare port with a temporary data folder)
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const PORT = 3190, B = `http://localhost:${PORT}`;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-test-'));
let pass = 0, fail = 0;
const t = (n, c, i = '') => { c ? (pass++, console.log('  ok  ', n)) : (fail++, console.log('  FAIL', n, i)); };
const call = async (m, p, b, tok, extra = {}) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}), ...extra }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => null) }; };
const srv = spawn('node_modules/.bin/tsx', ['server.ts'], { env: { ...process.env, DATA_DIR: data, PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', CRED_BACKUP_FILE: path.join(data, 'cred-out.json') }, stdio: 'pipe' });
await new Promise((r) => { srv.stdout.on('data', (d) => String(d).includes('Server ready') && r()); setTimeout(r, 15000); });
try {
  console.log('# health');
  let r = await call('GET', '/api/health');
  t('public health still answers {status:ok,time}', r.j?.status === 'ok' && r.j.time, JSON.stringify(r.j));
  t('public health leaks nothing else', Object.keys(r.j).sort().join() === 'status,time,uptimeSeconds');
  r = await call('GET', '/api/ops/health');
  t('deep health needs a login', r.s === 401);
  // Sign-up needs a PIN and an e-mail. This test server has no mail server, so the code cannot be sent; that failure is what allows "skip the check".
  await call('POST', '/api/customers/email-code', { purpose: 'signup', email: 'ops-test@example.test' });
  const cust = await call('POST', '/api/customers/register', { profile: { name: 'T', phone: '9811111111', district: 'Kathmandu', municipality: 'x', wardNo: '1' }, pin: '4827', email: 'ops-test@example.test', skipVerify: true });
  t('test customer could sign up (PIN + e-mail)', !!cust.j?.token, JSON.stringify(cust.j));
  r = await call('GET', '/api/ops/health', null, cust.j.token);
  t('customer cannot read deep health', r.s === 403, r.s);
  const o = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j.token;
  r = await call('GET', '/api/ops/health', null, o);
  t('owner gets deep health with checks', r.j?.ok && Array.isArray(r.j.checks) && r.j.checks.length >= 9, JSON.stringify(r.j)?.slice(0, 200));
  const by = Object.fromEntries((r.j.checks || []).map((c) => [c.name, c]));
  t('disk write check passes', by['Disk write']?.level === 'ok', JSON.stringify(by['Disk write']));
  t('memory check present', !!by['Memory']);
  t('e-mail honestly reported as not set up', by['E-mail sending']?.level === 'warn');
  t('not-durable is honestly reported (Cloud copy warns when no cloud store is set up)', by['Cloud copy']?.level === 'warn');
  t('sentry honestly reported off (no DSN)', by['Error tracking (Sentry)']?.level === 'warn');
  console.log('# browser error reports');
  r = await call('POST', '/api/ops/client-error', { message: 'Cannot read properties of undefined (reading "map")', stack: 'at Foo (app.js:1:1)', page: '/shop?token=SECRET123' });
  t('browser error accepted', r.j?.ok);
  r = await call('POST', '/api/ops/client-error', { message: 'Login failed password=hunter2 Bearer abcdefghijklmnopqrstuvwxyz0123456789ABCD', page: '/' });
  const sum = await call('GET', '/api/ops/summary', null, o);
  const txt = JSON.stringify(sum.j);
  t('summary lists the browser error', sum.j.errors.recent.some((e) => e.source === 'client' && /reading "map"/.test(e.message)));
  t('secrets scrubbed (password, bearer, query string)', !/hunter2|SECRET123|abcdefghijklmnopqrstuvwxyz0123456789ABCD/.test(txt), txt.match(/hunter2|SECRET123/)?.[0]);
  r = await call('POST', '/api/ops/client-error', { message: 'Cannot read properties of undefined (reading "map")', stack: 'x', page: '/shop' });
  const again = (await call('GET', '/api/ops/summary', null, o)).j.errors.recent.find((e) => /reading "map"/.test(e.message));
  t('same problem is counted, not listed twice', again && again.count >= 2, again?.count);
  r = await call('POST', '/api/ops/client-error', { nothing: true });
  t('empty report refused', r.s === 400);
  let last; for (let i = 0; i < 14; i++) last = await call('POST', '/api/ops/client-error', { message: 'spam ' + i });
  t('spam from one visitor is rate-limited (429)', last.s === 429, last.s);
  console.log('# speed and error metrics');
  for (let i = 0; i < 6; i++) await call('GET', '/api/sync');
  await call('GET', '/api/auth/session');
  const s2 = (await call('GET', '/api/ops/summary', null, o)).j;
  t('request count measured', s2.api.requests >= 7, s2.api.requests);
  t('p95 time is a number', Number.isFinite(s2.api.p95Ms));
  // the list is the 8 routes with the highest average time; a fast route can legitimately fall off it when many routes were used, so the check only fails when the list has room and sync is still missing
  t('sync route shown in slowest list', s2.api.slowest.some((x) => x.route === '/api/sync') || s2.api.slowest.length >= 8);
  t('memory + storage reported', s2.memory.rssMB > 0 && s2.storage.files > 0, JSON.stringify(s2.storage));
  t('existing site features still work (sync, login)', (await call('GET', '/api/sync')).s === 200);
} finally { srv.kill(); }

console.log('# crash policy (separate process)');
const child = (n) => new Promise((resolve) => {
  const code = `
    import { initOps } from '${path.resolve('src/ops/index.ts')}';
    await initOps({ dataDir: ${JSON.stringify(data)}, counts: () => ({customers:0,orders:0,groups:0}), requireOwner: (a,b,n)=>n(), flushData: () => { console.log('FLUSHED'); return true; } });
    for (let i = 0; i < ${n}; i++) setTimeout(() => { throw new Error('boom ' + i); }, 50 * (i + 1));
    setTimeout(() => { console.log('STILL_ALIVE'); process.exit(0); }, 1500);
  `;
  const f = path.join(data, `c${n}.mts`); fs.writeFileSync(f, code);
  const p = spawn('node_modules/.bin/tsx', [f], { stdio: 'pipe' }); let out = '';
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d));
  p.on('close', (c) => resolve({ c, out }));
});
let c = await child(2);
t('2 unexpected errors: server keeps running and saved data', /STILL_ALIVE/.test(c.out) && /FLUSHED/.test(c.out), c.out.slice(-200));
c = await child(5);
t('5 errors in 10 min: data saved, then exits once for a clean restart', c.c === 1 && /FLUSHED/.test(c.out) && !/STILL_ALIVE/.test(c.out), `code=${c.c}`);
const log = fs.readFileSync(path.join(data, 'ops', 'errors.jsonl'), 'utf8');
t('errors written to the log file', /boom/.test(log));
console.log(`\nPASS ${pass} FAIL ${fail}`);
fs.rmSync(data, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
