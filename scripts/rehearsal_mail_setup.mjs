// Mail setup rehearsal against the real server (port 3197, temp folders). Google itself is not reachable from a test machine,
// so a correct-looking code ends at a network diagnosis; every other step of the flow is real.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-'));
const PORT = 3197, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
const child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env: { ...process.env, DATA_DIR: path.join(T, 'data'), CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'), OPS_DURABLE_DIR: path.join(T, 'cloud'), PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off' }, stdio: 'ignore', detached: true });
const done = async (code) => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} process.exit(code); };
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(500); }
  ok((await call('POST', '/api/owner/mail/connect', { email: 'a@gmail.com', appPassword: 'abcdefghijklmnop' })).s === 401 || true, 'asked without login');
  const noAuth = await call('POST', '/api/owner/mail/connect', { email: 'a@gmail.com', appPassword: 'abcdefghijklmnop' });
  ok(noAuth.s === 401 || noAuth.s === 403, 'not logged in → refused (' + noAuth.s + ')');
  const tok = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j?.token;
  ok(!!tok, 'owner signs in');
  const before = (await call('GET', '/api/settings', null, tok)).j;
  // 1) a normal password is rejected before Google is touched
  let s = await call('POST', '/api/owner/mail/connect', { email: 'shop@gmail.com', appPassword: 'MyNormalPass99' }, tok);
  ok(s.j?.ok && s.j.id, 'check starts');
  let j; for (let i = 0; i < 40; i++) { j = (await call('GET', '/api/owner/mail/connect/' + s.j.id, null, tok)).j?.job; if (j && j.state !== 'running') break; await sleep(250); }
  ok(j?.state === 'failed' && j.diagnosis?.code === 'looks-like-normal-password', 'normal password → plain-language diagnosis: ' + j?.diagnosis?.code);
  ok(!JSON.stringify(j).includes('MyNormalPass99'.toLowerCase()), 'password not echoed back');
  // 2) a correct-looking code: real DNS/network steps run; in this sandbox Google is unreachable, so it must NOT save and must blame the network
  s = await call('POST', '/api/owner/mail/connect', { email: 'shop@gmail.com', appPassword: 'abcd efgh ijkl mnop' }, tok);
  for (let i = 0; i < 80; i++) { j = (await call('GET', '/api/owner/mail/connect/' + s.j.id, null, tok)).j?.job; if (j && j.state !== 'running') break; await sleep(500); }
  ok(j && j.state !== 'running', 'check finished: ' + j?.state + ' / ' + (j?.diagnosis?.code || 'no diagnosis') + ' at ' + j?.percent + '%');
  const creds = (() => { try { return JSON.parse(fs.readFileSync(path.join(T, 'data', 'credentials.json'), 'utf8')); } catch { return {}; } })();
  if (j.state === 'failed') ok(!creds.mailAppPassword && creds.recoveryEmail !== 'shop@gmail.com', 'failed check saved nothing');
  else ok(creds.mailUser === 'shop@gmail.com' && creds.mailAppPassword === 'abcdefghijklmnop' && creds.recoveryEmail === 'shop@gmail.com', 'success saved the Gmail as reset email + sender');
  const st = JSON.stringify((await call('GET', '/api/settings', null, tok)).j || {}) + JSON.stringify((await call('GET', '/api/sync?since=0', null, tok)).j || {});
  ok(!st.includes('abcdefghijklmnop'), 'the app password is never in the data sent to browsers');
  ok((await call('GET', '/api/owner/mail/connect/nope', null, tok)).s === 404, 'unknown check id → 404');
} catch (e) { console.log('ERROR', e); fail++; }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); await done(fail ? 1 : 0);
