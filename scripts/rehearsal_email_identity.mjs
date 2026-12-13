// REHEARSAL-SKIP: uses the removed change_email flow; port it to the Gmail + App Password flow first
// Real server (port 3198, temp folders): changing the reset e-mail removes the old address everywhere on the server.
// NOTE (2026-11): the "change_email" code steps below use the removed flow (server now answers 410). Keep this file: its checks (old address removed everywhere) are still valuable. To run it again, swap those steps for the Gmail connect route, which needs a mockable SMTP probe.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'ident-'));
const PORT = 3198, B = `http://localhost:${PORT}`;
const OLD = 'oldshop.owner@gmail.com', NEW = 'newshop.owner@gmail.com';
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', Origin: B, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
const child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env: { ...process.env, DATA_DIR: path.join(T, 'data'), CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'), OPS_DURABLE_DIR: path.join(T, 'cloud'), PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off', RECOVERY_EMAIL: OLD, SMTP_USER: '', SMTP_PASS: '' }, stdio: 'ignore', detached: true });
const done = (code) => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} process.exit(code); };
const walk = (d, out = []) => { for (const f of fs.existsSync(d) ? fs.readdirSync(d) : []) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p, out) : out.push(p); } return out; };
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(500); }
  const tok = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j?.token;
  ok(!!tok, 'owner signs in');
  await call('PUT', '/api/settings', { settings: { shopName: 'Himalaya Wear' } }, tok);
  let st = (await call('GET', '/api/sync?since=0', null, tok)).j?.settings;
  ok(st?.recoveryEmail === OLD, 'start state: reset e-mail is the old one (' + st?.recoveryEmail + ')');
  // the public contact e-mail is the old address too (the case the owner showed)
  await call('PUT', '/api/settings', { settings: { email: OLD } }, tok);
  const send = await call('POST', '/api/auth/send-verification-code', { email: NEW, purpose: 'change_email' }, tok);
  ok(send.j?.ok, 'code requested for the new address', JSON.stringify(send.j));
  const code = String(send.j?.message || '').match(/(\d{6})/)?.[1];
  ok(!!code, 'owner is shown the code when no mail can be sent (no old SMTP is used)');
  const ver = await call('POST', '/api/auth/verify-code', { email: NEW, code, purpose: 'change_email' }, tok);
  ok(ver.j?.ok && ver.j.verified, 'verified', JSON.stringify(ver.j));
  st = (await call('GET', '/api/sync?since=0', null, tok)).j?.settings;
  ok(st?.recoveryEmail === NEW, 'private reset e-mail is the new one');
  ok(st?.email === NEW, 'public contact e-mail (was the old address) is the new one');
  ok(st?.shopName === 'Himalaya Wear', 'shop name untouched');
  const creds = JSON.parse(fs.readFileSync(path.join(T, 'data', 'credentials.json'), 'utf8'));
  ok(creds.recoveryEmail === NEW, 'credentials file holds the new address');
  // forgot-password for the OLD address must be refused now
  const f = await call('POST', '/api/auth/send-verification-code', { email: OLD, purpose: 'forgot_password' });
  ok(f.s === 400, 'old address can no longer be used to reset the password (' + f.s + ')');
  // nothing on disk (data + temp copy + cloud copy) still names the old address
  await sleep(4000);
  const hits = walk(T).filter((p) => { try { return fs.readFileSync(p, 'utf8').toLowerCase().includes(OLD); } catch { return false; } });
  ok(hits.length === 0, 'no file on the server still contains the old address', hits.join(', '));
  // a second change: a different public e-mail the owner chose is left alone
  await call('PUT', '/api/settings', { settings: { email: 'hello@myshop.com' } }, tok);
  const s2 = await call('POST', '/api/auth/send-verification-code', { email: 'third.owner@gmail.com', purpose: 'change_email' }, tok);
  const c2 = String(s2.j?.message || '').match(/(\d{6})/)?.[1];
  const v2 = await call('POST', '/api/auth/verify-code', { email: 'third.owner@gmail.com', code: c2, purpose: 'change_email' }, tok);
  st = (await call('GET', '/api/sync?since=0', null, tok)).j?.settings;
  ok(v2.j?.ok && st.recoveryEmail === 'third.owner@gmail.com' && st.email === 'hello@myshop.com', 'own public contact address is not overwritten');
} catch (e) { console.log('ERROR', e); fail++; }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); done(fail ? 1 : 0);
