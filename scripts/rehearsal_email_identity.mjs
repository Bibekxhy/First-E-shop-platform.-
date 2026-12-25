// Real server (port 3198, temp folders, local fake SMTP): connecting a new Gmail + App Password removes the old address everywhere on the server.
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'ident-'));
const PORT = 3198, B = `http://localhost:${PORT}`;
const OLD = 'oldshop.owner@gmail.com', NEW = 'newshop.owner@gmail.com', THIRD = 'third.owner@gmail.com';
const APP_PASS_1 = 'abcd efgh ijkl mnop';
const APP_PASS_2 = 'qrst uvwx yzab cdef';
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', Origin: B, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };

// Local fake SMTP server on 127.0.0.1 (collects messages in memory, sends nothing outside)
const mails = [];
const smtp = net.createServer((sock) => {
  sock.setEncoding('utf8');
  let buf = '', inData = false, rcpts = [], authStep = '';
  const w = (s) => sock.write(s + '\r\n');
  w('220 fake-smtp ready');
  sock.on('data', (chunk) => {
    buf += chunk;
    for (;;) {
      if (inData) {
        const i = buf.indexOf('\r\n.\r\n');
        if (i === -1) return;
        const raw = buf.slice(0, i); buf = buf.slice(i + 5); inData = false;
        mails.push({ to: rcpts.map((r) => r.toLowerCase()), raw, at: Date.now() });
        rcpts = []; w('250 queued'); continue;
      }
      const nl = buf.indexOf('\r\n'); if (nl === -1) return;
      const line = buf.slice(0, nl); buf = buf.slice(nl + 2);
      const up = line.toUpperCase();
      if (authStep === 'plain') { authStep = ''; w('235 ok'); continue; }
      if (authStep === 'login-user') { authStep = 'login-pass'; w('334 UGFzc3dvcmQ6'); continue; }
      if (authStep === 'login-pass') { authStep = ''; w('235 ok'); continue; }
      if (up.startsWith('EHLO')) sock.write('250-fake-smtp\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n');
      else if (up.startsWith('HELO')) w('250 fake-smtp');
      else if (up.startsWith('AUTH PLAIN')) { if (line.trim().split(/\s+/).length > 2) w('235 ok'); else { authStep = 'plain'; w('334 '); } }
      else if (up.startsWith('AUTH LOGIN')) { authStep = 'login-user'; w('334 VXNlcm5hbWU6'); }
      else if (up.startsWith('MAIL FROM')) w('250 ok');
      else if (up.startsWith('RCPT TO')) { rcpts.push((line.match(/<([^>]+)>/) || [, ''])[1]); w('250 ok'); }
      else if (up === 'DATA') { inData = true; w('354 go'); }
      else if (up === 'QUIT') { w('221 bye'); sock.end(); return; }
      else w('250 ok');
    }
  });
  sock.on('error', () => {});
});
await new Promise((res) => smtp.listen(0, '127.0.0.1', res));
const SMTP_PORT = smtp.address().port;

const codeFor = async (email, since, timeoutMs = 10000) => {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const m = [...mails].reverse().find((x) => x.at >= since && x.to.includes(email.toLowerCase()));
    if (m) {
      const clean = m.raw.replace(/=\r?\n/g, '');
      const hit = clean.match(/\b(\d{6})\b/);
      if (hit) return hit[1];
    }
    await sleep(100);
  }
  return '';
};

const child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], {
  cwd: ROOT,
  env: {
    ...process.env,
    DATA_DIR: path.join(T, 'data'),
    CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'),
    OPS_DURABLE_DIR: path.join(T, 'cloud'),
    PORT: String(PORT),
    NODE_ENV: 'production',
    OWNER_PASSWORD: 'ownerpass1',
    SERVICE_PASSKEY: 'svcpass1',
    OPS_SENTINEL: 'off',
    RECOVERY_EMAIL: OLD,
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(SMTP_PORT),
    SMTP_USER: '',
    SMTP_PASS: '',
    MAIL_SETUP_TEST_SMTP_HOST: '127.0.0.1',
    MAIL_SETUP_TEST_SMTP_PORT: String(SMTP_PORT)
  },
  stdio: 'ignore',
  detached: true
});
const done = (code) => {
  try { process.kill(-child.pid, 'SIGKILL'); } catch {}
  try { smtp.close(); } catch {}
  try { fs.rmSync(T, { recursive: true, force: true }); } catch {}
  process.exit(code);
};
const walk = (d, out = []) => { for (const f of fs.existsSync(d) ? fs.readdirSync(d) : []) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p, out) : out.push(p); } return out; };

const connectGmail = async (tok, email, appPassword) => {
  const t0 = Date.now();
  const start = await call('POST', '/api/owner/mail/connect', { email, appPassword }, tok);
  if (!start.j?.ok || !start.j.id) return { ok: false, start };
  let job = null;
  for (let i = 0; i < 60; i++) {
    job = (await call('GET', '/api/owner/mail/connect/' + start.j.id, null, tok)).j?.job;
    if (job && job.state !== 'running') break;
    await sleep(150);
  }
  if (job?.state !== 'awaiting-code') return { ok: false, job };
  const code = await codeFor(email, t0);
  if (!code) return { ok: false, job, code };
  const conf = await call('POST', '/api/owner/mail/connect/' + start.j.id + '/confirm', { code }, tok);
  return { ok: Boolean(conf.j?.ok), job, code, conf };
};

try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(500); }
  const tok = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j?.token;
  ok(!!tok, 'owner signs in');
  await call('PUT', '/api/settings', { settings: { shopName: 'Himalaya Wear' } }, tok);
  let st = (await call('GET', '/api/sync?since=0', null, tok)).j?.settings;
  ok(st?.recoveryEmail === OLD, 'start state: reset e-mail is the old one (' + st?.recoveryEmail + ')');
  // the public contact e-mail is the old address too
  await call('PUT', '/api/settings', { settings: { email: OLD } }, tok);

  // Removed legacy change_email flow must answer 410
  const legacy = await call('POST', '/api/auth/send-verification-code', { email: NEW, purpose: 'change_email' }, tok);
  ok(legacy.s === 410, 'legacy change_email route stays retired (410, got ' + legacy.s + ')');

  // Connect new Gmail + 16-letter App Password and confirm with the e-mailed 6-digit code
  const r1 = await connectGmail(tok, NEW, APP_PASS_1);
  ok(r1.job?.state === 'awaiting-code', 'Gmail connect job reached awaiting-code');
  ok(/^\d{6}$/.test(r1.code || ''), '6-digit verification code delivered to new Gmail');
  ok(r1.ok, 'confirming the 6-digit code replaced the old Gmail', JSON.stringify(r1.conf?.j));

  st = (await call('GET', '/api/sync?since=0', null, tok)).j?.settings;
  ok(st?.recoveryEmail === NEW, 'private reset e-mail is the new one');
  ok(st?.email === NEW, 'public contact e-mail (was the old address) is the new one');
  ok(st?.shopName === 'Himalaya Wear', 'shop name untouched');
  const creds = JSON.parse(fs.readFileSync(path.join(T, 'data', 'credentials.json'), 'utf8'));
  ok(creds.recoveryEmail === NEW && creds.mailUser === NEW, 'credentials file holds the new Gmail + sender');

  // forgot-password for the OLD address must be refused now
  const f = await call('POST', '/api/auth/send-verification-code', { email: OLD, purpose: 'forgot_password' });
  ok(f.s === 400, 'old address can no longer be used to reset the password (' + f.s + ')');

  // nothing on disk (data + temp copy + cloud copy) still names the old address
  await sleep(3500);
  const hits = walk(T).filter((p) => { try { return fs.readFileSync(p, 'utf8').toLowerCase().includes(OLD); } catch { return false; } });
  ok(hits.length === 0, 'no file on the server still contains the old address', hits.join(', '));

  // courtesy notice sent to OLD without leaking the App Password
  const notice = mails.find((m) => m.to.includes(OLD));
  ok(Boolean(notice) && !notice.raw.includes('abcdefghijklmnop'), 'courtesy notice sent to old address without leaking App Password');

  // a second change: a different public e-mail the owner chose is left alone
  await call('PUT', '/api/settings', { settings: { email: 'hello@myshop.com' } }, tok);
  const r2 = await connectGmail(tok, THIRD, APP_PASS_2);
  st = (await call('GET', '/api/sync?since=0', null, tok)).j?.settings;
  ok(r2.ok && st?.recoveryEmail === THIRD && st?.email === 'hello@myshop.com', 'own public contact address is not overwritten');
} catch (e) { console.log('ERROR', e); fail++; }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); done(fail ? 1 : 0);
