// Hardening rehearsal against the real server (port 3198): private reset e-mail, code limits, cross-site guard, body limits, gzip
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'hard-'));
const PORT = 3198, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0, log = '';
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const raw = async (m, p, body, h = {}) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', ...h }, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) }); let j = null; const buf = Buffer.from(await r.arrayBuffer()); try { j = JSON.parse(buf.toString()); } catch {} return { s: r.status, j, headers: r.headers }; };
const child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env: { ...process.env, DATA_DIR: path.join(T, 'data'), CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'), OPS_DURABLE_DIR: path.join(T, 'cloud'), PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', RECOVERY_EMAIL: 'owner@example.com', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off' }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
const done = async (code) => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} process.exit(code); };
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(500); }
  const login = await raw('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' });
  const tok = login.j?.token; const A = { Authorization: 'Bearer ' + tok };
  const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
  ok(!!tok, 'owner signs in');

  console.log('A. the reset Gmail is private');
  await raw('PUT', '/api/settings', { settings: { email: 'shop@example.com', shopName: 'T' } }, A);
  const r0 = await raw('PUT', '/api/settings', { settings: { recoveryEmail: 'hacker@evil.com' } }, A);
  const own = await raw('GET', '/api/sync?gv=0&sv=0&ov=0', undefined, A);
  const guest = await raw('GET', '/api/sync?gv=0&sv=0&ov=0');
  ok(r0.s === 200 && own.j.settings?.recoveryEmail && own.j.settings.recoveryEmail !== 'hacker@evil.com', 'general settings update cannot replace the reset e-mail');
  ok(guest.j.settings && !('recoveryEmail' in guest.j.settings), 'visitors never see the reset e-mail');
  ok(guest.j.settings?.email === 'shop@example.com', 'the public shop contact e-mail is still shown');
  const own2 = await raw('GET', '/api/sync?gv=0&sv=' + own.j.sv, undefined, A);
  ok(!!own2.j.settings?.recoveryEmail, 'the owner still gets it on the next polls (first two polls always carry settings)');

  console.log('B. codes');
  const g1 = await raw('POST', '/api/auth/send-verification-code', { email: 'x@y.com', purpose: 'change_owner_credentials' });
  ok(g1.s === 403, 'a stranger cannot trigger owner-credential codes (' + g1.s + ')');
  let last; let cap = 0;
  for (let i = 0; i < 9; i++) { last = await raw('POST', '/api/auth/send-verification-code', { email: 'nobody@y.com', purpose: 'forgot_password' }); if (last.s === 429) { cap = i + 1; break; } }
  ok(cap > 0 && cap <= 8, 'flooding the reset e-mail is stopped after a few tries (stopped at try ' + cap + ')');
  let wrong = 0, blocked = false;
  for (let i = 0; i < 12; i++) { const v = await raw('POST', '/api/auth/verify-code', { email: 'owner@example.com', code: '000000', purpose: 'forgot_password' }); if (v.s === 429) { blocked = true; break; } wrong++; }
  ok(blocked && wrong <= 9, 'guessing codes is blocked after ' + wrong + ' wrong tries');
  ok(!/Code: \d{6}/.test(log) && !/\[AUTH CODE\][^\n]*\d{6}/.test(log), 'no code is written to the server log');

  console.log('C. cross-site guard');
  const mut = (h) => raw('PUT', '/api/settings', { settings: { shopName: 'T2' } }, h);
  ok((await mut({ Cookie: cookie, Origin: 'https://evil.example' })).s === 403, 'cookie + foreign website → blocked');
  ok((await mut({ Cookie: cookie, Origin: B })).s === 200, 'cookie + own origin → allowed');
  ok((await mut({ Cookie: cookie })).s === 200, 'cookie, no Origin (native app / curl) → allowed');
  ok((await mut({ ...A, Origin: 'https://other.example' })).s === 200, 'Authorization header from another origin → allowed (a website cannot add that header)');

  console.log('D. body limits');
  const big = JSON.stringify({ email: 'a', password: 'x'.repeat(300_000) });
  const realExpress = !/shim/i.test(fs.readFileSync(path.join(ROOT, 'node_modules/express/package.json'), 'utf8'));
  const bigRes = await raw('POST', '/api/auth/login', big);
  if (realExpress) ok(bigRes.s === 413, 'a 300 KB login body is refused', 'status ' + bigRes.s + ' ' + JSON.stringify(bigRes.j)?.slice(0, 120));
  else console.log('  skip a 300 KB login body is refused (this test machine has a stand-in for express that ignores size limits; the real one enforces it)');
  ok((await raw('PUT', '/api/settings', { settings: { shopName: 'x'.repeat(300_000) } }, A)).s === 200, 'the owner can still send large data');

  console.log('E. compression');
  const groups = [{ id: 'g1', name: 'G', items: Array.from({ length: 60 }, (_, i) => ({ id: 'p' + i, name: 'Product number ' + i, price: 100 + i, description: 'A nice shirt in cotton. '.repeat(5), sizes: ['S', 'M'] })) }];
  await raw('PUT', '/api/groups', { groups }, A);
  const rawGet = (enc) => new Promise((resolve, reject) => { http.get(B + '/api/sync?gv=0&sv=0&ov=0', { headers: { ...A, 'Accept-Encoding': enc } }, (res) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => resolve({ headers: res.headers, buf: Buffer.concat(c) })); }).on('error', reject); });
  const g = await rawGet('gzip');
  const plainLen = (await rawGet('identity')).buf.length;
  const body = JSON.parse(zlib.gunzipSync(g.buf).toString());
  ok(g.headers['content-encoding'] === 'gzip' && body.groups?.length === 1, 'the catalog answer is gzipped and readable (' + g.buf.length + ' bytes instead of ' + plainLen + ')');
  const r = { headers: { get: (k) => g.headers[k] } };
  const r2 = await fetch(B + '/api/sync?gv=0&sv=0&ov=0', { headers: { ...A, 'Accept-Encoding': 'identity' } });
  ok(!r2.headers.get('content-encoding') && (await r2.json()).groups?.length === 1, 'without gzip support it is sent normally');
  ok(r.headers.get('x-content-type-options') === 'nosniff', 'nosniff header present');
} catch (e) { console.log('ERROR', e); fail++; }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); await done(fail ? 1 : 0);
