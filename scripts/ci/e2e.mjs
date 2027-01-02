// End-to-end check of the REAL server + the REAL built site. Run by GitHub Actions (.github/workflows/shop-checks.yml).
//
// SAFETY: this script never touches the live shop.
//  - the server starts on 127.0.0.1 with its OWN empty data folder (a temp directory that is deleted afterwards)
//  - the server gets a fixed, minimal environment: no Firebase / cloud copy, no Sentry, no AI keys, no real mail account
//  - "e-mails" go to a fake mail server inside this script (nothing is sent to anybody)
//  - it only ever talks to http://127.0.0.1
//
// Run by hand (after `npm install` and `npm run build`):  node scripts/ci/e2e.mjs
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const PORT = 18080;
const SMTP_PORT = 12525;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-e2e-'));
const LOG_FILE = path.join(os.tmpdir(), 'shop-e2e-server.log');

let pass = 0, fail = 0;
const ck = (name, cond, detail = '') => { if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, detail ? '| ' + String(detail).slice(0, 300) : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ───────────── fake mail server (collects every message, sends nothing anywhere) ─────────────
const mails = [];
const transcript = []; // first lines the fake mail server saw (printed only when something fails)
const note = (s) => { if (transcript.length < 80) transcript.push(s.slice(0, 140)); };
const smtp = net.createServer((sock) => {
  sock.setEncoding('utf8');
  note('-- connection opened');
  let buf = '', inData = false, data = '', rcpts = [], authStep = '';
  const w = (s) => { note('S: ' + s); sock.write(s + '\r\n'); };
  w('220 fake-smtp ready');
  sock.on('data', (chunk) => {
    buf += chunk;
    for (;;) {
      if (inData) {
        const i = buf.indexOf('\r\n.\r\n');
        if (i === -1) return; // the end marker may arrive split over two network chunks: keep everything and wait for more
        data = buf.slice(0, i); buf = buf.slice(i + 5); inData = false;
        mails.push({ to: rcpts.map((r) => r.toLowerCase()), raw: data, at: Date.now() }); data = ''; rcpts = [];
        w('250 queued'); continue;
      }
      const nl = buf.indexOf('\r\n'); if (nl === -1) return;
      const line = buf.slice(0, nl); buf = buf.slice(nl + 2);
      note('C: ' + line);
      const up = line.toUpperCase();
      if (authStep === 'plain') { authStep = ''; w('235 ok'); continue; }
      if (authStep === 'login-user') { authStep = 'login-pass'; w('334 UGFzc3dvcmQ6'); continue; }
      if (authStep === 'login-pass') { authStep = ''; w('235 ok'); continue; }
      if (up.startsWith('EHLO')) { sock.write('250-fake-smtp\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n'); }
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
  sock.on('error', (e) => note('socket error: ' + e.message));
});
const codeFor = async (email, since, timeoutMs = 20000) => {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const m = [...mails].reverse().find((x) => x.at >= since && x.to.includes(email.toLowerCase()));
    if (m) {
      // the code is in the plain-text part; mail libraries may wrap it as quoted-printable or base64, so look in both
      const parts = [m.raw.replace(/=\r?\n/g, '')];
      for (const b of m.raw.match(/(?:^|\r\n)(?:[A-Za-z0-9+/]{40,}={0,2}\r\n?)+/g) || []) { try { parts.push(Buffer.from(b.replace(/\s+/g, ''), 'base64').toString('utf8')); } catch { /* not base64 */ } }
      for (const t of parts) { const c = /(?:code is:|YOUR CODE[^\r\n]*:)\s*(\d{6})/i.exec(t); if (c) return c[1]; }
    }
    await sleep(250);
  }
  return '';
};

// ───────────── start the real server ─────────────
// an OLD account (made before PINs existed) is put on disk before the server starts, to test that path for real
fs.writeFileSync(path.join(DATA_DIR, 'store.json'), JSON.stringify({
  customers: [{ customerNumber: 'NP-900001', username: 'old_cust', name: 'Old Customer', phone: '9811111111', district: 'Kathmandu', municipality: 'Kathmandu Metropolitan City', wardNo: '1', createdAt: '2025-01-01T00:00:00.000Z' }]
}));
let server;
const tsxBin = path.join(ROOT, 'node_modules', '.bin', 'tsx');
const killServerProc = (sig = 'SIGTERM') => {
  if (!server?.pid) return;
  try { process.kill(-server.pid, sig); } catch {
    try { server.kill(sig); } catch { /* */ }
  }
};
const startServer = async () => {
  if (!smtp.listening) await new Promise((r) => smtp.listen(SMTP_PORT, '127.0.0.1', r));
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR || os.tmpdir(),
    NODE_ENV: 'production', PORT: String(PORT), DATA_DIR,
    SESSION_SECRET: crypto.randomBytes(32).toString('hex'),
    OWNER_PASSWORD: 'ci-owner-pass-1', SERVICE_PASSKEY: 'ci-manager-pass-1', ORDER_GAP_SECONDS: '0', // throw-away logins for THIS test server only (no wait between a customer's orders, the tests place many)
    OPS_DURABLE_DISABLE: '1', // no cloud copy
    PROFILE_PHOTOS_ENABLED: '1', // customer profile photos are off by default; the photo checks below need them on
    CRED_BACKUP_FILE: path.join(DATA_DIR, 'cred-out.json'), // the server's copy of the logins outside the data folder: keep it inside THIS test's folder
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String(SMTP_PORT), SMTP_USER: 'shop-test@example.test', SMTP_PASS: 'abcdefghijklmnop'
  };
  const out = fs.openSync(LOG_FILE, 'a');
  const cmd = fs.existsSync(tsxBin) ? tsxBin : 'npx';
  const args = fs.existsSync(tsxBin) ? ['server.ts'] : ['tsx', 'server.ts'];
  server = spawn(cmd, args, { cwd: ROOT, env, detached: true, stdio: ['ignore', out, out] });
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) return true; } catch { /* not up yet */ }
    await sleep(500);
  }
  return false;
};
const stopAll = async () => {
  if (server?.pid) {
    const exited = new Promise((res) => server.once('exit', res));
    killServerProc('SIGTERM');
    await Promise.race([exited, sleep(3000)]);
    killServerProc('SIGKILL');
  }
  try { smtp.close(); } catch { /* */ }
  await sleep(200);
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
};

// ───────────── helpers ─────────────
const dev = () => 'dev' + crypto.randomBytes(12).toString('hex'); // a fresh "device" (16-64 safe characters)
// every call is a different "visitor" (own device id + own IP through X-Forwarded-For, which the server trusts one hop of, like behind Cloud Run),
// unless the test passes a fixed device / ip. Otherwise the server's per-network lock (15 wrong tries) would trip halfway through the run.
const randIp = () => `10.${1 + Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
const post = async (p, body, { token, device, ip } = {}) => {
  const r = await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Device-Id': device || dev(), 'X-Forwarded-For': ip || randIp(), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  let j = null; try { j = await r.json(); } catch { /* not json */ }
  return { status: r.status, j: j || {} };
};
let phoneSeq = 0;
const newPhone = () => '98' + String(40000000 + (phoneSeq++) * 137 + Math.floor(Math.random() * 100)).slice(0, 8);
const prof = (phone, name = 'Test Person') => ({ name, phone, district: 'Kathmandu', municipality: 'Kathmandu Metropolitan City', wardNo: '1' });

// ───────────── is the fake mail server usable at all? (separates "test setup problem" from "shop problem") ─────────────
async function mailPreflight() {
  console.log('\n== fake mail server preflight ==');
  try {
    const nodemailer = createRequire(path.join(ROOT, 'package.json'))('nodemailer');
    const t = nodemailer.createTransport({ host: '127.0.0.1', port: SMTP_PORT, secure: false, auth: { user: 'shop-test@example.test', pass: 'abcdefghijklmnop' }, connectionTimeout: 10000, greetingTimeout: 10000 });
    const t0 = Date.now();
    const info = await t.sendMail({ from: 'Shop <shop-test@example.test>', to: 'preflight@example.test', subject: 'preflight', text: 'Your code is: 424242' });
    ck('nodemailer can deliver a message to the fake mail server', Array.isArray(info.accepted) && info.accepted.length === 1, JSON.stringify({ accepted: info.accepted, rejected: info.rejected }));
    ck('and the code can be read back from it', (await codeFor('preflight@example.test', t0, 5000)) === '424242');
  } catch (e) {
    ck('nodemailer can deliver a message to the fake mail server', false, String(e && e.message || e));
    console.log('--- what the fake mail server saw ---\n' + transcript.join('\n'));
  }
}

// ───────────── API checks against the real routes ─────────────
async function apiChecks() {
  console.log('\n== headers (real server, built site) ==');
  const home = await fetch(BASE + '/');
  const csp = home.headers.get('content-security-policy') || '';
  ck('home page is served', home.status === 200);
  ck('CSP header is sent on the built site', /default-src 'self'/.test(csp) && /script-src 'self'/.test(csp) && /report-uri \/api\/csp-report/.test(csp), csp.slice(0, 120));
  ck('script-src has no unsafe-inline / unsafe-eval', !/script-src[^;]*'unsafe-(inline|eval)'/.test(csp));
  ck('nosniff + Permissions-Policy sent', home.headers.get('x-content-type-options') === 'nosniff' && /camera=\(self\)/.test(home.headers.get('permissions-policy') || ''));
  ck('no HSTS over plain http', !home.headers.get('strict-transport-security'));
  const https = await fetch(BASE + '/', { headers: { 'X-Forwarded-Proto': 'https' } });
  ck('HSTS sent when the request came in over https (as behind Cloud Run)', /max-age=31536000/.test(https.headers.get('strict-transport-security') || ''));
  const theme = await fetch(BASE + '/theme-init.js');
  ck('theme-init.js is served as JavaScript (no inline script needed)', theme.status === 200 && /javascript/.test(theme.headers.get('content-type') || ''));
  const html = await (await fetch(BASE + '/')).text();
  const inlineScriptRe = /<script(?![^>]*\bsrc=)(?![^>]*\btype=["']application\/(?:ld\+)?json["'])[^>]*>\s*\S/i;
  ck('built index.html has no inline <script> body', !inlineScriptRe.test(html), (html.match(inlineScriptRe) || [''])[0]);
  const rep = await post('/api/csp-report', { 'csp-report': { 'effective-directive': 'img-src', 'blocked-uri': 'https://x.test/a.png' } });
  ck('CSP violation reports are accepted (204)', rep.status === 204);

  console.log('\n== sign-up (compulsory PIN + verified e-mail) ==');
  const A = newPhone(), emailA = `a${Date.now()}@example.test`;
  let r = await post('/api/customers/register', { profile: prof(A) });
  ck('register without PIN / e-mail is refused', r.status === 400 && r.j.ok === false, JSON.stringify(r));
  r = await post('/api/customers/register', { profile: prof(A), pin: '1234', email: emailA, emailCode: '123456' });
  ck('weak PIN 1234 is refused', r.status === 400 && /easy|common/i.test(r.j.error || ''), JSON.stringify(r));
  r = await post('/api/customers/register', { profile: prof(A), pin: '4827', email: 'not-an-email', emailCode: '123456' });
  ck('bad e-mail is refused', r.status === 400, JSON.stringify(r));
  r = await post('/api/customers/register', { profile: prof(A), pin: '4827', email: emailA });
  ck('no code and no skip → refused', r.status === 400 && /code|verify|e-?mail/i.test(r.j.error || ''), JSON.stringify(r));
  r = await post('/api/customers/register', { profile: prof(A), pin: '4827', email: emailA, skipVerify: true });
  ck('skipVerify is NOT accepted when no send ever failed (cannot bypass the e-mail check)', r.status === 400, JSON.stringify(r));

  let t0 = Date.now();
  r = await post('/api/customers/email-code', { purpose: 'signup', email: emailA });
  ck('code request accepted', r.status === 200 && r.j.ok === true, JSON.stringify(r));
  const codeA = await codeFor(emailA, t0);
  ck('the e-mail really arrived (fake mail server) with a 6-digit code', /^\d{6}$/.test(codeA));
  r = await post('/api/customers/email-code', { purpose: 'signup', email: emailA });
  ck('asking again at once → 429 (30 s wait)', r.status === 429, JSON.stringify(r));
  r = await post('/api/customers/register', { profile: prof(A), pin: '4827', email: emailA, emailCode: codeA === '000000' ? '111111' : '000000' });
  ck('wrong code refused', r.status === 400, JSON.stringify(r));
  r = await post('/api/customers/register', { profile: prof(A), pin: '4827', email: emailA, emailCode: codeA });
  ck('right code + PIN + e-mail → account created with a session', r.status === 200 && r.j.ok && !!r.j.token && r.j.customer?.hasLoginPin === true && r.j.customer?.email === emailA && r.j.customer?.emailVerified === true, JSON.stringify(r).slice(0, 300));
  const tokenA = r.j.token;
  ck('the reply never contains the PIN or its hash', !/loginPinHash|"pin":"4827"|4827/.test(JSON.stringify(r.j)));
  r = await post('/api/customers/register', { profile: prof(A), pin: '4827', email: emailA, emailCode: codeA });
  ck('same phone again → refused', r.j.ok === false && /already exists/i.test(r.j.error || ''), JSON.stringify(r));
  const stored = fs.readFileSync(path.join(DATA_DIR, 'store.json'), 'utf8');
  ck('on disk: the PIN is a bcrypt hash, the plain PIN is not stored', /"loginPinHash":"\$2[aby]\$/.test(stored) && !stored.includes('"4827"'));

  console.log('\n== PIN login ==');
  r = await post('/api/customers/login', { identifier: A });
  ck('no PIN → needsPin', r.status === 401 && r.j.needsPin === true, JSON.stringify(r));
  r = await post('/api/customers/login', { identifier: A, pin: '9999' });
  ck('wrong PIN → 401', r.status === 401, JSON.stringify(r));
  r = await post('/api/customers/login', { identifier: A, pin: '4827' });
  ck('right PIN → in, no setup needed', r.status === 200 && r.j.ok && r.j.needsSetup === false && !!r.j.token, JSON.stringify(r).slice(0, 200));
  r = await post('/api/customers/login', { identifier: '9800000000', pin: '4827' });
  ck('unknown phone → 404', r.status === 404);

  console.log('\n== lock-out after wrong PINs ==');
  const B = newPhone(), emailB = `b${Date.now()}@example.test`;
  t0 = Date.now(); await post('/api/customers/email-code', { purpose: 'signup', email: emailB });
  const codeB = await codeFor(emailB, t0);
  r = await post('/api/customers/register', { profile: prof(B, 'Lock Test'), pin: '5938', email: emailB, emailCode: codeB });
  ck('second test account created', r.status === 200, JSON.stringify(r).slice(0, 200));
  const devL = dev(), ipL = '10.9.9.9'; let locked = null;
  for (let i = 0; i < 7 && !locked; i++) { const x = await post('/api/customers/login', { identifier: B, pin: '1111' }, { device: devL, ip: ipL }); if (x.status === 429) locked = x; }
  ck('5 wrong PINs from one device → locked with a timer', !!locked && Number(locked.j.retryAfterSeconds) > 0, JSON.stringify(locked));
  r = await post('/api/customers/login', { identifier: B, pin: '5938' }, { device: devL, ip: ipL });
  ck('while locked, even the RIGHT PIN from that device is refused', r.status === 429, JSON.stringify(r));

  console.log('\n== forgot PIN (code by e-mail → straight in) ==');
  r = await post('/api/customers/forgot', { phone: '9800000001' });
  ck('forgot: unknown phone → 404', r.status === 404);
  t0 = Date.now();
  r = await post('/api/customers/forgot', { phone: A });
  ck('forgot: code sent, e-mail shown masked only', r.status === 200 && r.j.maskedEmail && r.j.maskedEmail !== emailA && /\*/.test(r.j.maskedEmail), JSON.stringify(r));
  const codeReset = await codeFor(emailA, t0);
  ck('forgot: the code e-mail arrived', /^\d{6}$/.test(codeReset));
  r = await post('/api/customers/reset-pin', { phone: A, code: codeReset === '000000' ? '111111' : '000000', newPin: '7391' });
  ck('reset with a wrong code refused', r.status === 400, JSON.stringify(r));
  r = await post('/api/customers/reset-pin', { phone: A, code: codeReset, newPin: '1111' });
  ck('reset with a weak new PIN refused', r.status === 400, JSON.stringify(r));
  r = await post('/api/customers/reset-pin', { phone: A, code: codeReset, newPin: '7391' });
  ck('reset with the right code → signed in at once', r.status === 200 && r.j.ok && !!r.j.token && r.j.customer?.hasLoginPin === true, JSON.stringify(r).slice(0, 200));
  const tokenReset = r.j.token;
  const sess = await (await fetch(BASE + '/api/auth/session', { headers: { Authorization: `Bearer ${tokenReset}` } })).json();
  ck('the session from the reset is a real logged-in customer session', sess.authenticated === true && sess.session?.role === 'customer', JSON.stringify(sess).slice(0, 160));
  r = await post('/api/customers/reset-pin', { phone: A, code: codeReset, newPin: '8264' });
  ck('the code works only once', r.status === 400, JSON.stringify(r));
  r = await post('/api/customers/login', { identifier: A, pin: '4827' });
  ck('the OLD PIN no longer works', r.status === 401, JSON.stringify(r));
  r = await post('/api/customers/login', { identifier: A, pin: '7391' });
  ck('the NEW PIN works', r.status === 200 && r.j.ok, JSON.stringify(r).slice(0, 120));
  const tokenAfterResetLogin = r.j.token;

  console.log('\n== profile: change PIN / change e-mail ==');
  r = await post('/api/customers/change-pin', { currentPin: '0000', newPin: '6153' }, { token: tokenAfterResetLogin });
  ck('change PIN with a wrong current PIN → refused', r.status === 401, JSON.stringify(r));
  r = await post('/api/customers/change-pin', { currentPin: '7391', newPin: '6153' });
  ck('change PIN without being logged in → refused', r.status === 401, JSON.stringify(r));
  r = await post('/api/customers/change-pin', { currentPin: '7391', newPin: '615329485761' }, { token: tokenAfterResetLogin });
  ck('a long PIN (12 digits) is accepted', r.status === 200 && r.j.ok, JSON.stringify(r).slice(0, 160));
  r = await post('/api/customers/login', { identifier: A, pin: '615329485761' });
  ck('and it works for log-in', r.status === 200, JSON.stringify(r).slice(0, 120));
  // (a new log-in ends the customer's previous session on purpose, so carry on with the newest token)
  const tokenNow = r.j.token;
  r = await post('/api/customers/change-pin', { currentPin: '615329485761', newPin: '6'.repeat(65) }, { token: tokenNow });
  ck('65 characters refused', r.status === 400, JSON.stringify(r));
  const emailA2 = `a2${Date.now()}@example.test`;
  t0 = Date.now();
  r = await post('/api/customers/email-code', { purpose: 'email', email: emailA2 }, { token: tokenNow });
  ck('e-mail change: code sent to the NEW address', r.status === 200, JSON.stringify(r));
  const codeE = await codeFor(emailA2, t0);
  r = await post('/api/customers/set-email', { email: emailA2, code: codeE, currentPin: '999999' }, { token: tokenNow });
  ck('e-mail change with a wrong PIN → refused', r.status === 401, JSON.stringify(r));
  r = await post('/api/customers/set-email', { email: emailA2, code: codeE, currentPin: '615329485761' }, { token: tokenNow });
  ck('e-mail change with PIN + code → saved and verified', r.status === 200 && r.j.customer?.email === emailA2 && r.j.customer?.emailVerified === true, JSON.stringify(r).slice(0, 200));

  console.log('\n== profile: update name / phone / username ==');
  r = await post('/api/customers/login', { identifier: A, pin: '615329485761' });
  const tokenUp = r.j.token, numUp = r.j.customer?.customerNumber; ck('signed in again for the profile update checks', !!tokenUp && !!numUp, JSON.stringify(r).slice(0, 120));
  r = await post('/api/customers/update', { customerNumber: numUp, data: { name: 'No Session' } });
  ck('update without signing in → 401', r.status === 401, JSON.stringify(r));
  r = await post('/api/customers/update', { customerNumber: 'C-someone-else', data: { name: 'Hacker' } }, { token: tokenUp });
  ck('a customer cannot update another account → 403', r.status === 403, JSON.stringify(r));
  r = await post('/api/customers/update', { customerNumber: numUp, data: { phone: '1234567' } }, { token: tokenUp });
  ck('a phone that is not a Nepal mobile → 400', r.status === 400, JSON.stringify(r));
  r = await post('/api/customers/update', { customerNumber: numUp, data: { phone: B } }, { token: tokenUp });
  ck('a phone that another account already uses → 409', r.status === 409, JSON.stringify(r));
  r = await post('/api/customers/update', { customerNumber: numUp, data: { name: 'Renamed Tester', place: 'New Area', username: ' Ci_User-9! ' } }, { token: tokenUp });
  ck('name, place and username are saved (username cleaned to lower case letters, digits, _)', r.status === 200 && r.j.customer?.name === 'Renamed Tester' && r.j.customer?.place === 'New Area' && r.j.customer?.username === 'ci_user9', JSON.stringify(r).slice(0, 220));
  r = await post('/api/customers/login', { identifier: A, pin: '615329485761' });
  ck('the change is still there after signing in again', r.status === 200 && r.j.customer?.name === 'Renamed Tester', JSON.stringify(r).slice(0, 160));

  console.log('\n== OLD account (made before PINs; seeded on disk) ==');
  const OLD = '9811111111';
  r = await post('/api/customers/forgot', { phone: OLD });
  ck('old account without e-mail: forgot explains what to do (409)', r.status === 409, JSON.stringify(r));
  r = await post('/api/customers/login', { identifier: OLD, pin: '9999' });
  ck('old account: a random PIN is a wrong try', r.status === 401, JSON.stringify(r));
  r = await post('/api/customers/login', { identifier: OLD });
  ck('old account: empty PIN works once and says setup is needed', r.status === 200 && r.j.needsSetup === true && r.j.customer?.hasLoginPin === false, JSON.stringify(r).slice(0, 200));
  r = await post('/api/customers/login', { identifier: OLD, pin: '1234' });
  ck('old account: temporary PIN 1234 works and says setup is needed', r.status === 200 && r.j.needsSetup === true, JSON.stringify(r).slice(0, 200));
  const tokenOld = r.j.token;
  r = await post('/api/customers/change-pin', { newPin: '1234' }, { token: tokenOld });
  ck('old account cannot keep 1234 as its real PIN', r.status === 400, JSON.stringify(r));
  r = await post('/api/customers/change-pin', { newPin: '7391' }, { token: tokenOld });
  ck('old account sets its own PIN (no current PIN needed)', r.status === 200 && r.j.customer?.hasLoginPin === true, JSON.stringify(r).slice(0, 200));
  r = await post('/api/customers/login', { identifier: OLD, pin: '1234' });
  ck('after that 1234 is DEAD for this account (the default cannot come back)', r.status === 401, JSON.stringify(r));
  r = await post('/api/customers/login', { identifier: OLD });
  ck('and an empty PIN is refused too', r.status === 401 && r.j.needsPin === true, JSON.stringify(r));
  r = await post('/api/customers/login', { identifier: OLD, pin: '7391' });
  ck('the new PIN works; still needs an e-mail', r.status === 200 && r.j.needsSetup === true, JSON.stringify(r).slice(0, 200));
  void tokenA;
}


// ───────────── delivery fee: the server decides it, a phone cannot forge it ─────────────
async function deliveryChecks() {
  console.log('\n== delivery fee (real server) ==');
  const rq = async (method, p, body, token) => {
    const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', 'X-Device-Id': dev(), 'X-Forwarded-For': randIp(), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch { /* not json */ }
    return { status: r.status, j: j || {} };
  };
  let r = await post('/api/auth/login', { role: 'owner', id: 'owner', password: 'ci-owner-pass-1' });
  ck('owner signs in (throw-away test login)', r.status === 200 && !!r.j.token, JSON.stringify(r).slice(0, 160));
  const O = r.j.token;
  if (!O) return;
  r = await rq('PUT', '/api/groups', { groups: [{ id: 'g1', name: 'G', category: 'men', gender: 'men', defaultPrice: 500, items: [{ id: 'tee', name: 'White Tee', code: 'T1', price: 500, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'men', gender: 'men', availableSizes: ['M'] }] }] }, O);
  ck('owner saves a one-product catalog', r.status === 200 && r.j.ok, JSON.stringify(r).slice(0, 160));

  // a customer with a real account (PIN + e-mail code through the fake mail server)
  const phone = newPhone(), email = `fee${Date.now()}@example.test`;
  const t0 = Date.now();
  await post('/api/customers/email-code', { purpose: 'signup', email });
  const code = await codeFor(email, t0);
  r = await post('/api/customers/register', { profile: prof(phone, 'Fee Tester'), pin: '4827', email, emailCode: code });
  ck('test customer signs up', r.status === 200 && !!r.j.token, JSON.stringify(r).slice(0, 160));
  const C = r.j.token, num = r.j.customer?.customerNumber;
  const order = (id, extra = {}) => ({ id, orderNumber: 0, customerNumber: num, customerName: 'Fee Tester', phone, district: 'Kathmandu', municipality: 'Kathmandu Metropolitan City', wardNo: '1', place: 'A', items: [{ productId: 'tee', name: 'White Tee', imageUrl: '', price: 500, quantity: 1, selectedSize: 'M' }], totalPrice: 500, status: 'pending', createdAt: new Date().toISOString(), ...extra });
  const place = (id, extra) => rq('POST', '/api/orders', { orders: [order(id, extra)] }, C);
  const seen = async (id) => ((await rq('GET', '/api/sync', null, O)).j.orders || []).find((o) => o.id === id);

  r = await place('fee-default', { deliveryCharge: 0 });
  let o1 = await seen('fee-default');
  ck('shop never set a fee → the new order gets Rs. 100, even though the phone sent 0', r.status === 200 && o1?.deliveryCharge === 100 && o1?.totalPrice === 500, JSON.stringify(o1));
  r = await place('fee-forged', { deliveryCharge: 99999 });
  ck('a phone that sends a huge fee gets the shop fee, not its own', (await seen('fee-forged'))?.deliveryCharge === 100);

  console.log('-- the owner changes the fee --');
  for (const bad of ['abc', -5, 1.5, 100000, '', null, {}]) {
    r = await rq('PUT', '/api/settings', { settings: { deliveryFee: bad } }, O);
    ck(`fee ${JSON.stringify(bad)} is refused (400)`, r.status === 400, JSON.stringify(r).slice(0, 160));
  }
  r = await rq('PUT', '/api/settings', { settings: { deliveryFee: 150 } }, C);
  ck('a customer cannot change the fee', r.status === 401 || r.status === 403, JSON.stringify(r).slice(0, 120));
  r = await rq('PUT', '/api/settings', { settings: { deliveryFee: '150' } }, O);
  ck('owner sets Rs. 150 (typed text is accepted as a number)', r.status === 200 && r.j.ok, JSON.stringify(r).slice(0, 160));
  const pub = (await rq('GET', '/api/sync', null, C)).j.settings;
  ck('customers receive the fee as a number with the shop settings', pub?.deliveryFee === 150, JSON.stringify(pub?.deliveryFee));
  await place('fee-150');
  ck('a NEW order now gets Rs. 150', (await seen('fee-150'))?.deliveryCharge === 150);
  ck('the earlier order keeps its Rs. 100', (await seen('fee-default'))?.deliveryCharge === 100);

  r = await rq('PUT', '/api/settings', { settings: { deliveryFee: 0 } }, O);
  await place('fee-free');
  const free = await seen('fee-free');
  ck('fee 0 = free delivery: a new order has no delivery charge (0 is NOT turned into the default)', free && (free.deliveryCharge === 0 || free.deliveryCharge === undefined) && free.totalPrice === 500, JSON.stringify(free));

  console.log('-- nobody can rewrite the fee of an existing order --');
  r = await rq('POST', '/api/orders', { orders: [{ ...order('fee-default'), deliveryCharge: 1, totalPrice: 1, status: 'cancelled' }] }, C);
  const cancelled = await seen('fee-default');
  ck('the customer cancels their own order: the fee and the products total stay as the server saved them', cancelled?.status === 'cancelled' && cancelled.deliveryCharge === 100 && cancelled.totalPrice === 500, JSON.stringify(cancelled));
  r = await rq('POST', '/api/orders', { orders: [{ id: 'fee-150', status: 'accepted', deliveryCharge: 1, totalPrice: 1 }] }, O);
  const accepted = await seen('fee-150');
  ck('the owner accepts an order: only the status moves; fee and total are untouched', accepted?.status === 'accepted' && accepted.deliveryCharge === 150 && accepted.totalPrice === 500, JSON.stringify(accepted));

  r = await rq('PUT', '/api/settings', { settings: { deliveryFee: 100 } }, O); // leave the test shop as it was
  ck('owner sets the fee back to Rs. 100', r.status === 200 && r.j.ok);
}

// ───────────── the real built site in a real browser, under the real CSP ─────────────
async function browserChecks() {
  console.log('\n== real browser on the real built site (real CSP, real server, fake mail) ==');
  let chromium;
  try { ({ chromium } = await import('playwright')); } catch { console.log('SKIP browser checks (playwright is not installed)'); return; }
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 400, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  await page.addInitScript(() => { window.__v = []; document.addEventListener('securitypolicyviolation', (e) => window.__v.push(e.effectiveDirective + ' ' + (e.blockedURI || 'inline'))); });
  const txt = async () => (await page.innerText('body')).replace(/\s+/g, ' ');
  try {
    // Seed a verified test customer via the real API + fake SMTP inbox (Create Account UI uses Google Sign-In)
    const phone = newPhone(), email = `ui${Date.now()}@example.test`;
    const t0 = Date.now();
    await post('/api/customers/email-code', { purpose: 'signup', email });
    const regCode = await codeFor(email, t0);
    ck('browser seed: verification code e-mail arrived', /^\d{6}$/.test(regCode));
    const reg = await post('/api/customers/register', { profile: prof(phone, 'Browser Person'), pin: 'Shop@5829!', email, emailCode: regCode });
    ck('browser seed: verified test account created', reg.status === 200 && reg.j?.ok === true, JSON.stringify(reg).slice(0, 160));

    await page.goto(BASE + '/'); await page.waitForTimeout(1500);
    ck('the real site loads and shows the welcome screen', (await page.getByRole('button', { name: /sign in/i }).count()) > 0);
    await page.getByRole('button', { name: /sign in/i }).first().click(); await page.waitForTimeout(500);
    ck('login screen has a Password box and "Forgot password?"', (await page.locator('input[aria-label="Password *"]').count()) === 1 && (await txt()).includes('Forgot password?'));

    // Verify Create Account form keeps submit disabled until email is verified
    await page.getByText(/Create Account/i).first().click(); await page.waitForTimeout(400);
    await page.fill('input[aria-label^="Create a password"]', 'Shop@5829!');
    await page.fill('input[aria-label^="Confirm password"]', 'Shop@5829!');
    const sub = page.locator('button[type=submit]:has-text("Create Account")').first();
    ck('sign-up button stays disabled until the e-mail is verified', await sub.isDisabled());

    // Switch back to Sign In and log in with the verified test customer
    await page.getByText('Already have an account? Sign In').first().click(); await page.waitForTimeout(300);
    await page.fill('input[placeholder="Enter mobile number or email"]', phone);
    await page.fill('input[aria-label="Password *"]', 'Shop@5829!');
    await page.locator('button[type=submit]:has-text("Sign In")').first().click();
    await page.locator('button[aria-label="Customer Profile"]').first().waitFor({ timeout: 15000 });
    ck('browser: sign-in with password lands inside the shop', true);
    ck('browser: no "secure your account" screen for a complete account', (await page.locator('[data-testid=setup-gate]').count()) === 0);

    // Profile → Security tab → verify Verified email & Active password, then change password
    await page.locator('button[aria-label="Customer Profile"]').first().click(); await page.waitForTimeout(500);
    await page.locator('button[role="tab"]:has-text("Security")').first().click(); await page.waitForTimeout(400);
    const sec = page.locator('[data-testid=customer-security]');
    await sec.waitFor({ timeout: 5000 });
    const secText = await sec.innerText();
    ck('browser: profile shows the e-mail as verified and the password as active', secText.includes(email) && secText.includes('Verified') && secText.includes('Active'), secText.slice(0, 180));
    await sec.locator('button:has-text("Change password")').click(); await page.waitForTimeout(300);
    await sec.locator('input[aria-label="Current password / PIN"]').fill('Shop@5829!');
    await sec.locator('input[aria-label="New password / PIN"]').fill('Trend#3917');
    await sec.locator('input[aria-label="Confirm new password / PIN"]').fill('Trend#3917');
    await sec.locator('button:has-text("Update password")').click();
    await sec.getByText('Your login password / PIN has been updated.').waitFor({ timeout: 8000 });
    ck('browser: password changed from the profile', true);

    // Sign out → old password refused → new password works
    await page.getByRole('button', { name: /sign out/i }).first().click(); await page.waitForTimeout(800);
    await page.getByRole('button', { name: /sign in/i }).first().waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: /sign in/i }).first().click(); await page.waitForTimeout(500);
    await page.fill('input[placeholder="Enter mobile number or email"]', phone);
    await page.fill('input[aria-label="Password *"]', 'Shop@5829!');
    await page.locator('button[type=submit]:has-text("Sign In")').first().click(); await page.waitForTimeout(1200);
    const oldPwTxt = await txt();
    ck('browser: the OLD password is refused after the change', (await page.locator('button[aria-label="Customer Profile"]').count()) === 0 && /Invalid login details|Incorrect password/i.test(oldPwTxt), oldPwTxt.slice(0, 180));
    await page.fill('input[aria-label="Password *"]', 'Trend#3917');
    await page.locator('button[type=submit]:has-text("Sign In")').first().click();
    await page.locator('button[aria-label="Customer Profile"]').first().waitFor({ timeout: 15000 });
    ck('browser: sign-in with the new password works', true);

    // Sign out → Forgot Password → email code → set new password → straight into the shop
    await page.locator('button[aria-label="Customer Profile"]').first().click(); await page.waitForTimeout(400);
    await page.getByRole('button', { name: /sign out/i }).first().click(); await page.waitForTimeout(800);
    await page.getByRole('button', { name: /sign in/i }).first().waitFor({ timeout: 10000 });
    await page.getByRole('button', { name: /sign in/i }).first().click(); await page.waitForTimeout(500);
    await page.getByText('Forgot password?').first().click(); await page.waitForTimeout(300);
    await page.fill('input[aria-label="Registered mobile number"]', phone);
    const t1 = Date.now();
    await page.locator('button:has-text("Send code to my e-mail")').first().click();
    const code2 = await codeFor(email, t1);
    ck('browser: forgot-password e-mail arrived', /^\d{6}$/.test(code2));
    await page.locator('input[aria-label="Reset code"]').waitFor({ timeout: 8000 });
    await page.fill('input[aria-label="Reset code"]', code2);
    await page.fill('input[aria-label="New password"]', 'Nepal$6402');
    await page.fill('input[aria-label="Confirm new password"]', 'Nepal$6402');
    await page.locator('button:has-text("Set new password and sign in")').first().click();
    await page.locator('button[aria-label="Customer Profile"]').first().waitFor({ timeout: 15000 });
    ck('browser: forgot password → code → new password → straight into the shop', true);

    const v = await page.evaluate(() => window.__v);
    ck('browser: ZERO Content-Security-Policy violations through the whole flow', v.length === 0, JSON.stringify(v));
    ck('browser: no JavaScript errors on the page', errs.length === 0, errs.join(' | '));
  } catch (e) {
    ck('browser flow finished without crashing', false, String(e).slice(0, 300));
    try { console.log('--- what the page showed when it stopped ---\n' + (await txt()).slice(0, 500)); } catch { /* */ }
    try { await page.screenshot({ path: path.join(os.tmpdir(), 'shop-e2e-failure.png'), fullPage: true }); } catch { /* */ }
  } finally {
    await browser.close();
  }
}

// the routes that were moved out of server.ts (src/server/routes/*): still there, still guarded, still doing their job
async function movedRoutesChecks() {
  console.log('\n== routes moved out of server.ts: stock, reports, reviews, push, catalog reset ==');
  const rq = async (method, p, body, token) => {
    const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', 'X-Device-Id': dev(), 'X-Forwarded-For': randIp(), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch { /* not json */ }
    return { status: r.status, j: j || {} };
  };
  let r = await post('/api/auth/login', { role: 'owner', id: 'owner', password: 'ci-owner-pass-1' });
  const O = r.j.token; if (!O) { ck('owner signs in', false, JSON.stringify(r).slice(0, 120)); return; }
  const phone = newPhone(), email = `mv${Date.now()}@example.test`; const t0 = Date.now();
  await post('/api/customers/email-code', { purpose: 'signup', email });
  const code = await codeFor(email, t0);
  r = await post('/api/customers/register', { profile: prof(phone, 'Moved Tester'), pin: '3846', email, emailCode: code });
  const C = r.j.token, num = r.j.customer?.customerNumber; ck('test customer signs up', !!C && !!num, JSON.stringify(r).slice(0, 120));
  if (!C) return;
  const order = (id) => ({ id, orderNumber: 0, customerNumber: num, customerName: 'Moved Tester', phone, district: 'Kathmandu', municipality: 'Kathmandu Metropolitan City', wardNo: '1', place: 'A', items: [{ productId: 'tee', name: 'White Tee', imageUrl: '', price: 500, quantity: 1, selectedSize: 'M' }], totalPrice: 500, status: 'pending', createdAt: new Date().toISOString() });
  const sync = async (tok) => (await rq('GET', '/api/sync', null, tok)).j;
  const product = async () => { const g = (await sync(O)).groups || []; for (const x of g) for (const it of x.items || []) if (it.id === 'tee') return it; return null; };
  const denied = (x) => x.status === 401 || x.status === 403;

  console.log('-- push --');
  r = await rq('GET', '/api/push/key'); ck('the public push key is available to everyone', r.status === 200 && r.j.ok === true && 'publicKey' in r.j, JSON.stringify(r).slice(0, 120));
  r = await rq('GET', '/api/owner/push-keys', null, C); ck('push keys: a customer is refused', denied(r), String(r.status));
  r = await rq('GET', '/api/owner/push-keys', null, O); ck('push keys: the owner gets them', r.status === 200, String(r.status));
  r = await rq('POST', '/api/push/subscribe', { subscription: { endpoint: 'https://x.test/e', keys: { p256dh: 'a', auth: 'b' } } }); ck('subscribing without signing in is refused', denied(r) || r.status === 400, String(r.status));

  console.log('-- out of stock and restock --');
  await rq('POST', '/api/orders', { orders: [order('mv-oos')] }, C);
  r = await rq('POST', '/api/stock/out-of-stock', { orderId: 'mv-oos', productIds: ['tee'] }, C); ck('a customer cannot mark a product out of stock', denied(r), String(r.status));
  r = await rq('POST', '/api/stock/out-of-stock', { orderId: 'nope', productIds: ['tee'] }, O); ck('an unknown order is a clean 404', r.status === 404, JSON.stringify(r).slice(0, 100));
  r = await rq('POST', '/api/stock/out-of-stock', { orderId: 'mv-oos', productIds: [] }, O); ck('no product chosen is refused (400)', r.status === 400, JSON.stringify(r).slice(0, 100));
  r = await rq('POST', '/api/stock/out-of-stock', { orderId: 'mv-oos', productIds: ['tee'] }, O);
  ck('the owner marks it out of stock', r.status === 200 && r.j.ok === true, JSON.stringify(r).slice(0, 160));
  ck('...and the other waiting orders for that product are declined too (' + r.j.alsoDeclined + ')', r.j.alsoDeclined >= 1, JSON.stringify(r).slice(0, 160));
  const sold = await product(); ck('the product shows as out of stock to everyone', sold?.isOutOfStock === true, JSON.stringify(sold)?.slice(0, 120));
  const mine = ((await sync(O)).orders || []).find((o) => o.id === 'mv-oos'); ck('the order is no longer pending', !!mine && mine.status !== 'pending', mine?.status);
  r = await rq('POST', '/api/stock/restock', { productId: 'tee' }, C); ck('a customer cannot restock', denied(r), String(r.status));
  r = await rq('POST', '/api/stock/restock', { productId: 'tee' }, O); ck('the owner restocks', r.status === 200 && r.j.ok === true, JSON.stringify(r).slice(0, 160));
  const back = await product(); ck('the product is back in stock', back?.isOutOfStock === false || !back?.isOutOfStock, JSON.stringify(back)?.slice(0, 120));

  console.log('-- problem reports --');
  r = await rq('POST', '/api/reports', { text: 'The page froze when I paid' }); ck('a report without signing in is refused', r.status === 401, String(r.status));
  r = await rq('POST', '/api/reports', { text: 'ok' }, C); ck('a too-short report is refused (400)', r.status === 400, String(r.status));
  r = await rq('POST', '/api/reports', { text: 'The page froze when I paid' }, C); ck('a customer sends a report', r.status === 200 && r.j.ok, JSON.stringify(r).slice(0, 100));
  r = await rq('GET', '/api/reports', null, C); ck('a customer cannot read the reports', denied(r), String(r.status));
  r = await rq('GET', '/api/reports', null, O); ck('the owner reads it', r.status === 200 && JSON.stringify(r.j).includes('The page froze'), JSON.stringify(r).slice(0, 120));

  console.log('-- reviews, sales list --');
  r = await rq('GET', '/api/feedback/summary'); ck('the review summary is publicly readable without personal ratings', r.status === 200 && r.j?.ok === true && r.j?.myRatings === undefined, String(r.status));
  r = await rq('GET', '/api/feedback/summary', null, C); ck('a signed-in customer gets the review summary', r.status === 200 && r.j.ok === true, JSON.stringify(r).slice(0, 100));
  r = await rq('GET', '/api/owner/feedback', null, C); ck('the owner review list is refused to a customer', denied(r), String(r.status));
  r = await rq('GET', '/api/owner/feedback', null, O); ck('the owner sees the review list', r.status === 200, String(r.status));
  r = await rq('POST', '/api/feedback', { productId: 'tee', rating: 5, text: 'Great' }); ck('rating without signing in is refused', denied(r) || r.status === 400, String(r.status));
  r = await rq('GET', '/api/sales/ledger', null, C); ck('the sales ledger is refused to a customer', denied(r), String(r.status));
  r = await rq('GET', '/api/sales/ledger', null, O); ck('the owner reads the sales ledger', r.status === 200, String(r.status));

  console.log('-- delete-all-products timer and restore (nothing is really deleted here) --');
  r = await rq('POST', '/api/reset/start', {}, C); ck('a customer cannot start the delete timer', denied(r), String(r.status));
  r = await rq('POST', '/api/reset', {}, O); ck('deleting before the timer was started is refused', r.status === 403, String(r.status));
  r = await rq('POST', '/api/reset/start', {}, O); ck('the owner starts the 60-second timer', r.status === 200 && r.j.requiredSeconds > 0, JSON.stringify(r).slice(0, 100));
  r = await rq('POST', '/api/reset', {}, O); ck('deleting right away is still refused (the wait is enforced by the server)', r.status === 403, String(r.status));
  ck('...and the product is still there', !!(await product()));
  r = await rq('POST', '/api/reset/cancel', {}, O); ck('the owner cancels the timer', r.status === 200, String(r.status));
  r = await rq('POST', '/api/restore/begin', {}, C); ck('a customer cannot start a catalog restore', denied(r), String(r.status));
}

// owner backup, restore of customers/orders, and the Gmail connect routes (moved out of server.ts in part 2)
async function codOnlyChecks() {
  console.log('\n== online payments are OFF: the shop is cash on delivery only ==');
  const g = async (p, token) => { const r = await fetch(BASE + p, { headers: { 'X-Forwarded-For': randIp(), ...(token ? { Authorization: `Bearer ${token}` } : {}) } }); let j = null; try { j = await r.json(); } catch { /* not json */ } return { status: r.status, j: j || {} }; };
  let r = await g('/api/pay/config');
  ck('the shop is told: payments off, no payment method to show', r.status === 200 && r.j.mode === 'off' && Array.isArray(r.j.methods) && r.j.methods.length === 0, JSON.stringify(r).slice(0, 120));
  r = await post('/api/pay/start', { orderId: 'x', method: 'esewa' });
  ck('starting an online payment is refused', r.status === 401 || r.status === 400 || r.status === 403, String(r.status));
  r = await fetch(BASE + '/api/pay/mock/anything');
  ck('the test payment page does not exist', r.status === 404, String(r.status));
  const o = await post('/api/auth/login', { role: 'owner', id: 'owner', password: 'ci-owner-pass-1' });
  if (o.j.token) { r = await g('/api/pay/status', o.j.token); ck('the owner panel says payments are off, with no warnings and nothing waiting', r.j.mode === 'off' && (r.j.methods || []).length === 0 && !r.j.pending && !r.j.needsCheck, JSON.stringify(r.j).slice(0, 160)); }
}

async function authRoutesChecks() {
  console.log('\n== sign-in, session, sign-out and changing the owner / manager login ==');
  const get = async (p, token) => { const r = await fetch(BASE + p, { headers: { 'X-Forwarded-For': randIp(), ...(token ? { Authorization: `Bearer ${token}` } : {}) } }); let j = null; try { j = await r.json(); } catch { /* not json */ } return { status: r.status, j: j || {} }; };
  const OWN = 'ci-owner-pass-1', MGR = 'ci-manager-pass-1';
  let r = await post('/api/auth/login', { role: 'owner', id: 'owner', password: 'wrong-password' });
  ck('owner: a wrong password is refused', r.status === 401 && !r.j.token, JSON.stringify(r).slice(0, 120));
  r = await post('/api/auth/login', { role: 'owner', id: 'owner', password: OWN });
  const O = r.j.token; ck('owner: the right password signs in', r.status === 200 && r.j.ok && r.j.role === 'owner' && !!O, JSON.stringify(r).slice(0, 120));
  r = await post('/api/auth/login', { role: 'service', id: 'manager', password: 'wrong-pass' });
  ck('manager: a wrong passkey is refused', r.status === 401 && !r.j.token, JSON.stringify(r).slice(0, 120));
  r = await post('/api/auth/login', { role: 'service', id: 'manager', password: MGR });
  const M = r.j.token; ck('manager: the right passkey signs in', r.status === 200 && r.j.ok && r.j.role === 'service' && !!M, JSON.stringify(r).slice(0, 120));
  r = await post('/api/auth/login', { role: 'owner', id: 'manager', password: MGR });
  ck('the manager passkey does not open the owner door', r.status === 401, String(r.status));
  r = await get('/api/auth/session', O);
  ck('session: the owner token says owner', r.j.authenticated === true && r.j.role === 'owner' && r.j.session?.userId === 'owner', JSON.stringify(r.j).slice(0, 140));
  r = await get('/api/auth/session');
  ck('session: nobody signed in says not authenticated', r.j.ok === true && r.j.authenticated === false, JSON.stringify(r.j).slice(0, 100));
  r = await post('/api/auth/setup-owner', {});
  ck('setting up an owner over the web stays switched off (403)', r.status === 403, String(r.status));

  r = await post('/api/auth/credentials/owner', { ownerId: 'hacker', ownerPassword: 'hacker-pass' });
  ck('owner login change without signing in or a code is refused', r.status === 401 || r.status === 403, String(r.status));
  r = await post('/api/auth/credentials/owner', { ownerId: 'hacker', ownerPassword: 'hacker-pass' }, { token: M });
  ck('the manager cannot change the owner login', r.status === 401 || r.status === 403, String(r.status));
  r = await post('/api/auth/credentials/owner', { code: '000000', ownerPassword: 'hacker-pass' });
  ck('owner login change with a code nobody asked for is refused', r.status === 400 || r.status === 401, JSON.stringify(r).slice(0, 120));
  r = await post('/api/auth/credentials/owner', { ownerId: 'ab' }, { token: O });
  ck('an owner ID shorter than 3 characters is refused', r.status === 400, JSON.stringify(r).slice(0, 120));
  r = await post('/api/auth/credentials/owner', { ownerPassword: 'abc' }, { token: O });
  ck('an owner password shorter than 4 characters is refused', r.status === 400, JSON.stringify(r).slice(0, 120));
  r = await post('/api/auth/credentials/owner', { ownerId: 'manager' }, { token: O });
  ck('the owner cannot take the manager\'s username', r.status === 400, JSON.stringify(r).slice(0, 120));
  r = await post('/api/auth/credentials/owner', { ownerId: 'ci-owner-2', ownerPassword: 'ci-owner-pass-2' }, { token: O });
  ck('the signed-in owner changes the login (new ID + password)', r.status === 200 && r.j.ok, JSON.stringify(r).slice(0, 120));
  r = await post('/api/auth/login', { role: 'owner', id: 'owner', password: OWN });
  ck('after the change the old login is dead', r.status === 401, String(r.status));
  r = await post('/api/auth/login', { role: 'owner', id: 'ci-owner-2', password: 'ci-owner-pass-2' });
  const O2 = r.j.token; ck('and the new login works', r.status === 200 && !!O2, JSON.stringify(r).slice(0, 120));
  r = await post('/api/auth/credentials/owner', { ownerId: 'owner', ownerPassword: OWN }, { token: O2 });
  ck('the owner changes the login back (the later checks need it)', r.status === 200 && r.j.ok, JSON.stringify(r).slice(0, 120));
  r = await post('/api/auth/login', { role: 'owner', id: 'owner', password: OWN });
  const O3 = r.j.token; ck('the original owner login works again', r.status === 200 && !!O3, JSON.stringify(r).slice(0, 120));

  r = await post('/api/auth/credentials/service', { serviceId: 'hacker', servicePasskey: 'hacker-pass' });
  ck('manager login change without signing in or a code is refused', r.status === 401 || r.status === 403, String(r.status));
  r = await post('/api/auth/credentials/service', { serviceId: 'ab' }, { token: O3 });
  ck('a manager ID shorter than 3 characters is refused', r.status === 400, JSON.stringify(r).slice(0, 120));
  r = await post('/api/auth/credentials/service', { serviceId: 'ci-mgr-2', servicePasskey: 'ci-manager-pass-2' }, { token: O3 });
  ck('the owner changes the manager login', r.status === 200 && r.j.ok, JSON.stringify(r).slice(0, 120));
  r = await post('/api/auth/login', { role: 'service', id: 'manager', password: MGR });
  ck('the old manager login is dead', r.status === 401, String(r.status));
  r = await post('/api/auth/login', { role: 'service', id: 'ci-mgr-2', password: 'ci-manager-pass-2' });
  const M2 = r.j.token; ck('the new manager login works', r.status === 200 && !!M2, JSON.stringify(r).slice(0, 120));
  r = await post('/api/auth/credentials/service', { serviceId: 'manager', servicePasskey: MGR }, { token: M2 });
  ck('the manager can change their own login (here: back to the original)', r.status === 200 && r.j.ok, JSON.stringify(r).slice(0, 120));
  r = await post('/api/auth/login', { role: 'service', id: 'manager', password: MGR });
  ck('the original manager login works again', r.status === 200 && !!r.j.token, JSON.stringify(r).slice(0, 120));

  r = await post('/api/auth/logout', {}, { token: O3 });
  ck('sign out answers ok', r.status === 200 && r.j.ok, JSON.stringify(r).slice(0, 100));
  r = await get('/api/auth/session', O3);
  ck('after sign-out the token no longer works', r.j.authenticated === false, JSON.stringify(r.j).slice(0, 100));
}

async function aiRoutesChecks() {
  console.log('\n== AI routes: who may call them, what is checked first, and the answer when no Gemini key is set ==');
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const denied = (x) => x.status === 401 || x.status === 403;
  let r = await post('/api/auth/login', { role: 'owner', id: 'owner', password: 'ci-owner-pass-1' });
  const O = r.j.token; if (!O) { ck('owner signs in', false, JSON.stringify(r).slice(0, 100)); return; }
  const phone = newPhone(), email = `ai${Date.now()}@example.test`; const t0 = Date.now();
  await post('/api/customers/email-code', { purpose: 'signup', email });
  const code = await codeFor(email, t0);
  r = await post('/api/customers/register', { profile: prof(phone, 'Ai Tester'), pin: '3846', email, emailCode: code });
  const C = r.j.token; ck('test customer signs up', !!C, JSON.stringify(r).slice(0, 100)); if (!C) return;

  r = await post('/api/ai-classify-product', { imageBase64: PNG });
  ck('classify: nobody signed in is refused', denied(r), String(r.status));
  r = await post('/api/ai-classify-product', { imageBase64: PNG }, { token: C });
  ck('classify: a customer is refused', denied(r), String(r.status));
  r = await post('/api/ai-classify-product', { imageBase64: 'abc' }, { token: O });
  ck('classify: the owner with a broken image gets 400', r.status === 400, JSON.stringify(r).slice(0, 120));
  r = await post('/api/ai-classify-product', { imageBase64: PNG }, { token: O });
  ck('classify: the owner with a good image and no key gets 503 + requiresKey', r.status === 503 && r.j.requiresKey === true, JSON.stringify(r).slice(0, 140));

  r = await post('/api/ai-infer-size-chart', { name: 'Blue shirt' });
  ck('size chart: nobody signed in is refused', denied(r), String(r.status));
  r = await post('/api/ai-infer-size-chart', { name: 'Blue shirt' }, { token: C });
  ck('size chart: a customer is refused', denied(r), String(r.status));
  r = await post('/api/ai-infer-size-chart', {}, { token: O });
  ck('size chart: nothing to go on gets 400', r.status === 400, JSON.stringify(r).slice(0, 120));
  r = await post('/api/ai-infer-size-chart', { name: 'Blue shirt', category: 'shirt' }, { token: O });
  ck('size chart: a real request with no key gets 503 + requiresKey', r.status === 503 && r.j.requiresKey === true, JSON.stringify(r).slice(0, 140));

  r = await post('/api/owner/nepal-trends', {});
  ck('trends: nobody signed in is refused', denied(r), String(r.status));
  r = await post('/api/owner/nepal-trends', {}, { token: C });
  ck('trends: a customer is refused', denied(r), String(r.status));
  r = await post('/api/owner/nepal-trends', {}, { token: O });
  ck('trends: the owner with no key gets 503 + requiresKey', r.status === 503 && r.j.requiresKey === true, JSON.stringify(r).slice(0, 140));
}

async function backupChecks() {
  console.log('\n== owner backup, restore customers/orders, Gmail connect ==');
  const rq = async (method, p, body, token) => {
    const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', 'X-Device-Id': dev(), 'X-Forwarded-For': randIp(), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, j, text, headers: r.headers };
  };
  let r = await post('/api/auth/login', { role: 'owner', id: 'owner', password: 'ci-owner-pass-1' });
  const O = r.j.token; if (!O) { ck('owner signs in', false, JSON.stringify(r).slice(0, 120)); return; }
  const phone = newPhone(), email = `bk${Date.now()}@example.test`; const t0 = Date.now();
  await post('/api/customers/email-code', { purpose: 'signup', email });
  const code = await codeFor(email, t0);
  r = await post('/api/customers/register', { profile: prof(phone, 'Backup Tester'), pin: '5172', email, emailCode: code });
  const C = r.j.token; ck('test customer signs up', !!C, JSON.stringify(r).slice(0, 120)); if (!C) return;
  const denied = (x) => x.status === 401 || x.status === 403;

  console.log('-- download a backup --');
  r = await rq('GET', '/api/owner/backup', null, C); ck('a customer cannot download the backup', denied(r), String(r.status));
  r = await rq('GET', '/api/owner/backup'); ck('nobody signed in cannot download the backup', denied(r), String(r.status));
  r = await rq('GET', '/api/owner/backup', null, O);
  ck('the owner downloads it as a JSON file', r.status === 200 && /attachment; filename=".*\.json"/.test(r.headers.get('content-disposition') || '') && r.j.kind === 'shop-backup', r.status + ' ' + (r.headers.get('content-disposition') || '') + ' ' + r.text.slice(0, 80));
  ck('the backup holds customers and orders', Array.isArray(r.j.customers) && Array.isArray(r.j.orders) && r.j.customers.length >= 1);
  ck('the owner / manager / Gmail secrets are NOT in the backup file', !/ownerPasswordHash|servicePasskey|mailAppPassword|appPassword|ci-owner-pass|ci-manager-pass|abcdefghijklmnop/i.test(r.text), (r.text.match(/ownerPasswordHash|servicePasskey|mailAppPassword|appPassword|ci-owner-pass|ci-manager-pass|abcdefghijklmnop/i) || [])[0]);

  console.log('-- restore customers and orders from a backup file --');
  const bk = { kind: 'shop-backup', customers: [{ customerNumber: 'NP-BK-1', phone: '9877000001', username: 'bk_one', name: 'Backup One', createdAt: new Date().toISOString() }], orders: [{ id: 'bk-order-1', customerNumber: 'NP-BK-1', status: 'completed', items: [], totalPrice: 10, createdAt: new Date().toISOString() }], salesLedger: [], feedback: [] };
  r = await rq('POST', '/api/owner/backup/restore-people', { backup: bk }, C); ck('a customer cannot restore', denied(r), String(r.status));
  r = await rq('POST', '/api/owner/backup/restore-people', { backup: { kind: 'nope' } }, O); ck('a file that is not a backup is refused (400)', r.status === 400, JSON.stringify(r.j).slice(0, 100));
  r = await rq('POST', '/api/owner/backup/restore-people', { backup: bk }, O);
  ck('the owner restores: one customer and one order are added', r.status === 200 && r.j.ok && r.j.customersAdded === 1 && r.j.ordersAdded === 1, JSON.stringify(r.j).slice(0, 160));
  r = await rq('POST', '/api/owner/backup/restore-people', { backup: bk }, O);
  ck('restoring the same file again adds nothing (safe to repeat)', r.status === 200 && r.j.customersAdded === 0 && r.j.ordersAdded === 0 && r.j.customersSkipped === 1, JSON.stringify(r.j).slice(0, 160));
  const sy = (await rq('GET', '/api/sync', null, O)).j;
  ck('the restored order is in the shop', (sy.orders || []).some((o) => o.id === 'bk-order-1'));

  console.log('-- e-mail the backup --');
  r = await rq('POST', '/api/owner/backup/email', {}, C); ck('a customer cannot ask for the backup e-mail', denied(r), String(r.status));
  r = await rq('POST', '/api/owner/backup/email', {}, O); ck('the owner gets a clear yes or no (not a crash)', (r.status === 200 || r.status === 400) && typeof r.j.ok === 'boolean', r.status + ' ' + r.text.slice(0, 120));

  console.log('-- connect a Gmail --');
  r = await rq('POST', '/api/owner/mail/connect', { email: 'x@gmail.com', appPassword: 'abcdefghijklmnop' }, C); ck('a customer cannot start connecting a Gmail', denied(r), String(r.status));
  r = await rq('GET', '/api/owner/mail/connect/nope', null, C); ck('a customer cannot look at a connect check', denied(r), String(r.status));
  r = await rq('GET', '/api/owner/mail/connect/nope', null, O); ck('an unknown connect check is a clean 404', r.status === 404, r.status + ' ' + r.text.slice(0, 100));
  r = await rq('POST', '/api/owner/mail/connect/nope/confirm', { code: '123456' }, O); ck('confirming an unknown check is refused (not a crash)', r.status === 400 || r.status === 410 || r.status === 404, r.status + ' ' + r.text.slice(0, 100));
}

async function restartChecks() {
  console.log('\n== restart: lock-outs and sign-ins survive (real server, stopped and started again) ==');
  const P = newPhone(), em = `r${Date.now()}@example.test`;
  const t1 = Date.now(); await post('/api/customers/email-code', { purpose: 'signup', email: em });
  const code = await codeFor(em, t1);
  let r = await post('/api/customers/register', { profile: prof(P, 'Restart Test'), pin: '6149', email: em, emailCode: code });
  ck('restart test account created', r.status === 200 && !!r.j.token, JSON.stringify(r).slice(0, 160));
  const sessionToken = r.j.token;
  const devR = dev(), ipR = '10.8.8.8'; let locked = null;
  for (let i = 0; i < 7 && !locked; i++) { const x = await post('/api/customers/login', { identifier: P, pin: '1111' }, { device: devR, ip: ipR }); if (x.status === 429) locked = x; }
  ck('before the restart: wrong PINs lock this device', !!locked, JSON.stringify(locked));
  // a customer is waiting for a sign-up code when the server restarts
  const em2 = `s${Date.now()}@example.test`; const t2 = Date.now();
  r = await post('/api/customers/email-code', { purpose: 'signup', email: em2 });
  ck('a sign-up code was e-mailed before the restart', r.status === 200, JSON.stringify(r).slice(0, 160));
  const code2 = await codeFor(em2, t2);

  // planned stop (SIGTERM, like a deploy) and start again with the SAME data folder
  const exited = new Promise((res) => server.once('exit', res));
  killServerProc('SIGTERM'); await Promise.race([exited, sleep(15000)]);
  ck('the server wrote its short-lived state on a planned stop', fs.existsSync(path.join(DATA_DIR, 'volatile_state.json')));
  ck('the real server started again', await startServer());

  r = await post('/api/customers/login', { identifier: P, pin: '6149' }, { device: devR, ip: ipR });
  ck('after the restart the lock is still on: even the RIGHT PIN is refused (429)', r.status === 429, JSON.stringify(r).slice(0, 200));
  const s = await fetch(BASE + '/api/auth/session', { headers: { Authorization: `Bearer ${sessionToken}` } });
  const sj = await s.json().catch(() => ({}));
  ck('the sign-in made before the restart is still valid', s.status === 200 && sj.authenticated === true, JSON.stringify(sj).slice(0, 120));
  r = await post('/api/customers/login', { identifier: P, pin: '6149' });
  ck('another device and network can still sign in', r.status === 200 && !!r.j.token, JSON.stringify(r).slice(0, 160));
  const P2 = newPhone();
  r = await post('/api/customers/register', { profile: prof(P2, 'Code Survivor'), pin: '7251', email: em2, emailCode: code2 });
  ck('the sign-up code e-mailed before the restart still works after it', r.status === 200 && !!r.j.token, JSON.stringify(r).slice(0, 200));
  r = await post('/api/customers/register', { profile: prof(newPhone(), 'Code Replay'), pin: '7251', email: em2, emailCode: code2 });
  ck('... and works only once', r.status !== 200, JSON.stringify(r).slice(0, 200));
}

// owner "forgot password": e-mailed code -> reset token -> new password (moved out of server.ts in part 3). Runs last: it changes the owner password.
async function ownerResetChecks() {
  console.log('\n== owner password reset by e-mailed code (real server, fake mail) ==');
  const rq = async (method, p, body, token) => {
    const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', 'X-Device-Id': dev(), 'X-Forwarded-For': randIp(), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch { /* not json */ }
    return { status: r.status, j, text };
  };
  const ownerDev = dev();
  let r = await post('/api/auth/login', { role: 'owner', id: 'owner', password: 'ci-owner-pass-1' }, { device: ownerDev });
  const O = r.j.token; if (!O) { ck('owner signs in', false, JSON.stringify(r).slice(0, 120)); return; }
  const mail = 'owner-reset@example.test';
  r = await rq('PUT', '/api/settings', { settings: { email: mail, recoveryEmail: mail } }, O);
  ck('the owner has a reset e-mail saved', r.status === 200 && r.j.ok, r.status + ' ' + r.text.slice(0, 120));
  const denied = (x) => x.status === 401 || x.status === 403;

  console.log('-- who may ask for which code --');
  r = await rq('POST', '/api/auth/send-verification-code', { purpose: 'change_email', email: mail }); ck('the removed "change e-mail" way answers 410', r.status === 410, String(r.status));
  r = await rq('POST', '/api/auth/send-verification-code', { purpose: 'change_owner_credentials' }); ck('a code that changes the owner login needs the owner signed in', denied(r), String(r.status));
  r = await rq('POST', '/api/auth/send-verification-code', { email: 'nonsense' }); ck('a bad e-mail address is refused (400)', r.status === 400, String(r.status));
  r = await rq('POST', '/api/auth/send-verification-code', { email: 'someone-else@example.test' }); ck('forgot password: an e-mail that is not the shop reset e-mail is refused', r.status === 400, r.status + ' ' + r.text.slice(0, 100));

  console.log('-- forgot password --');
  r = await rq('POST', '/api/auth/verify-code', { email: mail, code: '123456' }); ck('a code nobody asked for is refused', r.status >= 400 && r.status < 500, String(r.status));
  const since = Date.now();
  r = await rq('POST', '/api/auth/send-verification-code', { email: mail }); ck('the owner asks for a code (no sign-in needed)', r.status === 200 && r.j.ok, r.status + ' ' + r.text.slice(0, 120));
  const code = await codeFor(mail, since); ck('the code arrives by e-mail', /^\d{6}$/.test(code || ''), String(code));
  r = await rq('POST', '/api/auth/send-verification-code', { email: mail }); ck('asking again at once is refused (30-second wait)', r.status === 429, String(r.status));
  const wrong = code === '000000' ? '111111' : '000000';
  r = await rq('POST', '/api/auth/verify-code', { email: mail, code: wrong }); ck('a wrong code is refused', r.status >= 400 && r.status < 500 && !r.j.resetToken, r.status + ' ' + r.text.slice(0, 100));
  r = await rq('POST', '/api/auth/verify-code', { email: mail, code }); ck('the right code gives a one-time reset token', r.status === 200 && r.j.ok && typeof r.j.resetToken === 'string' && r.j.resetToken.length >= 32, r.status + ' ' + r.text.slice(0, 100));
  const token = r.j.resetToken;
  r = await rq('POST', '/api/auth/verify-code', { email: mail, code }); ck('the same code cannot be used twice', r.status >= 400 && !r.j.resetToken, String(r.status));

  console.log('-- reset the password --');
  r = await rq('POST', '/api/auth/reset-password', { email: mail, resetToken: 'not-a-real-token', newPassword: 'brand-new-pass-9' }); ck('a made-up token is refused (403)', r.status === 403, String(r.status));
  r = await rq('POST', '/api/auth/reset-password', { email: mail, resetToken: token, newPassword: 'short' }); ck('a too-short new password is refused (400)', r.status === 400, String(r.status));
  r = await rq('POST', '/api/auth/reset-password', { email: mail, resetToken: token, newPassword: 'brand-new-pass-9' }); ck('the right token sets the new password', r.status === 200 && r.j.ok, r.status + ' ' + r.text.slice(0, 120));
  r = await rq('POST', '/api/auth/reset-password', { email: mail, resetToken: token, newPassword: 'another-pass-77' }); ck('the token works only once', r.status === 403, String(r.status));
  r = await post('/api/auth/login', { role: 'owner', id: 'owner', password: 'ci-owner-pass-1' }, { device: ownerDev }); ck('the OLD password no longer works', r.status === 401 || r.status === 403, String(r.status));
  r = await post('/api/auth/login', { role: 'owner', id: 'owner', password: 'brand-new-pass-9' }, { device: ownerDev }); ck('the NEW password works', r.status === 200 && !!r.j.token, r.status + ' ' + JSON.stringify(r.j).slice(0, 100));
  r = await rq('GET', '/api/owner/backup', null, O); ck('the owner session from before the reset was signed out', denied(r), String(r.status));
}

// ───────────── sync, catalog, prices: who sees what, and who decides the price ─────────────
async function ordersSyncChecks() {
  console.log('\n== sync / catalog / order prices (real server) ==');
  const rq = async (method, p, body, token) => {
    const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', 'X-Device-Id': dev(), 'X-Forwarded-For': randIp(), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch { /* not json */ }
    return { status: r.status, j: j || {} };
  };
  let r = await post('/api/auth/login', { role: 'owner', id: 'owner', password: 'ci-owner-pass-1' });
  const O = r.j.token;
  ck('owner signs in', !!O, JSON.stringify(r).slice(0, 120));
  if (!O) return;
  const catalog = (price) => [{ id: 'gs1', name: 'Sync Group', category: 'men', gender: 'men', defaultPrice: price, items: [{ id: 'sync-tee', name: 'Sync Tee', code: 'S1', price, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'men', gender: 'men', availableSizes: ['M'] }] }];
  const signUp = async (label) => {
    const phone = newPhone(), email = `sy${label}${Date.now()}@example.test`;
    const t0 = Date.now();
    await post('/api/customers/email-code', { purpose: 'signup', email });
    const code = await codeFor(email, t0);
    const x = await post('/api/customers/register', { profile: prof(phone, 'Sync ' + label), pin: '4827', email, emailCode: code });
    return { token: x.j?.token, num: x.j?.customer?.customerNumber, phone };
  };
  const mk = (c, id, extra = {}) => ({ id, orderNumber: 0, customerNumber: c.num, customerName: 'Sync', phone: c.phone, district: 'Kathmandu', municipality: 'Kathmandu Metropolitan City', wardNo: '1', place: 'A', items: [{ productId: 'sync-tee', name: 'Sync Tee', imageUrl: '', price: 500, quantity: 1, selectedSize: 'M' }], totalPrice: 500, status: 'pending', createdAt: new Date().toISOString(), ...extra });

  console.log('-- a visitor with no sign-in --');
  r = await rq('GET', '/api/sync?gv=0', null, null);
  ck('a visitor gets no catalog and no orders', r.status === 200 && r.j.authenticated === false && r.j.gv === -1 && !r.j.groups && (r.j.orders || []).length === 0, JSON.stringify(r.j).slice(0, 200));
  r = await rq('PUT', '/api/groups', { groups: catalog(500) }, null);
  ck('a visitor cannot publish a catalog', r.status === 401 || r.status === 403, String(r.status));

  console.log('-- the owner publishes --');
  r = await rq('PUT', '/api/groups', { groups: 'nope' }, O);
  ck('a catalog that is not a list is refused (400)', r.status === 400, JSON.stringify(r).slice(0, 120));
  r = await rq('PUT', '/api/groups', { groups: catalog(500) }, O);
  ck('owner publishes a catalog', r.status === 200 && r.j.ok && typeof r.j.gv === 'number', JSON.stringify(r).slice(0, 120));
  const gvNow = r.j.gv;

  const A = await signUp('A'), B = await signUp('B');
  ck('two customers signed up', !!A.token && !!B.token && !!A.num && !!B.num && A.num !== B.num, JSON.stringify({ a: !!A.token, b: !!B.token }));
  if (!A.token || !B.token) return;
  r = await rq('PUT', '/api/groups', { groups: catalog(1) }, A.token);
  ck('a customer cannot publish a catalog', r.status === 401 || r.status === 403, String(r.status));
  r = await rq('GET', `/api/sync?gv=${gvNow}`, null, O);
  ck('a screen that is up to date is not sent the catalog again', r.status === 200 && !r.j.groups, Object.keys(r.j).join(','));
  r = await rq('GET', '/api/sync?gv=-5', null, A.token);
  ck('a customer receives the catalog with the right price', Array.isArray(r.j.groups) && r.j.groups[0]?.items?.[0]?.price === 500, JSON.stringify(r.j.groups || null).slice(0, 160));
  ck('the customer settings do not carry the private owner e-mails', r.j.settings && r.j.settings.recoveryEmail === undefined, JSON.stringify(Object.keys(r.j.settings || {})));

  console.log('-- orders: the server sets the price, and customers only see their own --');
  r = await rq('POST', '/api/orders', { orders: [mk(A, 'sy-a1', { items: [{ productId: 'sync-tee', name: 'Sync Tee', imageUrl: '', price: 1, quantity: 2, selectedSize: 'M' }], totalPrice: 2 })] }, A.token);
  ck('customer A places an order', r.status === 200, JSON.stringify(r).slice(0, 160));
  const seeA = async (tok) => ((await rq('GET', '/api/sync?ov=-1', null, tok)).j.orders || []);
  let mineA = (await seeA(A.token)).find((o) => o.id === 'sy-a1');
  ck('a price the phone made up (Rs. 1) is replaced by the shop price (Rs. 500)', mineA?.items?.[0]?.price === 500 && mineA.items[0].quantity === 2, JSON.stringify(mineA?.items));
  ck('the order total is worked out by the server', (mineA?.totalPrice === 1000) || (mineA?.totalPrice === 1100), JSON.stringify(mineA?.totalPrice));
  ck('customer B does not see customer A\'s order', !(await seeA(B.token)).some((o) => o.id === 'sy-a1'));
  ck('a visitor does not see any order', ((await rq('GET', '/api/sync?ov=-1', null, null)).j.orders || []).length === 0);
  ck('the owner sees it', (await seeA(O)).some((o) => o.id === 'sy-a1'));
  r = await rq('POST', '/api/orders', { orders: [mk(B, 'sy-ghost', { items: [{ productId: 'no-such-product', name: 'Ghost', imageUrl: '', price: 1, quantity: 1, selectedSize: 'M' }] })] }, B.token);
  ck('an order for a product that is not in the shop is not accepted', r.status >= 400 || !(await seeA(O)).some((o) => o.id === 'sy-ghost'), JSON.stringify(r).slice(0, 160));
  r = await rq('POST', '/api/orders', { orders: [mk(A, 'sy-a1-copy', { customerNumber: B.num })] }, A.token);
  ck('a customer cannot place an order in another customer\'s name', !(await seeA(B.token)).some((o) => o.id === 'sy-a1-copy'), JSON.stringify(r).slice(0, 160));

  console.log('-- a price drop reaches waiting orders, a price rise does not --');
  r = await rq('PUT', '/api/groups', { groups: catalog(400) }, O);
  mineA = (await seeA(A.token)).find((o) => o.id === 'sy-a1');
  ck('owner lowers the price: the order that is still waiting follows it (Rs. 400)', r.status === 200 && mineA?.items?.[0]?.price === 400, JSON.stringify(mineA?.items));
  r = await rq('PUT', '/api/groups', { groups: catalog(900) }, O);
  mineA = (await seeA(A.token)).find((o) => o.id === 'sy-a1');
  ck('owner raises the price: the waiting order keeps its lower price', mineA?.items?.[0]?.price === 400, JSON.stringify(mineA?.items));
  r = await rq('PUT', '/api/groups', { groups: catalog(500) }, O); // leave the shop as it was
  ck('owner publishes the catalog again', r.status === 200 && r.j.ok);
}

// ───────────── direct chat between a customer and the shop ─────────────
async function chatChecks() {
  console.log('\n== direct chat (real server) ==');
  const rq = async (method, p, body, token) => {
    const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', 'X-Device-Id': dev(), 'X-Forwarded-For': randIp(), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch { /* not json */ }
    return { status: r.status, j: j || {} };
  };
  let r = await post('/api/auth/login', { role: 'owner', id: 'owner', password: 'ci-owner-pass-1' });
  const O = r.j.token;
  ck('owner signs in', !!O, JSON.stringify(r).slice(0, 120));
  if (!O) return;
  r = await rq('PUT', '/api/groups', { groups: [{ id: 'gc1', name: 'Chat Group', category: 'men', gender: 'men', defaultPrice: 500, items: [{ id: 'chat-tee', name: 'Chat Tee', code: 'C1', price: 500, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'men', gender: 'men', availableSizes: ['M'] }] }] }, O);
  ck('owner publishes a one-product catalog', r.status === 200 && r.j.ok);
  const signUp = async (label) => {
    const phone = newPhone(), email = `ch${label}${Date.now()}@example.test`;
    const t0 = Date.now();
    await post('/api/customers/email-code', { purpose: 'signup', email });
    const code = await codeFor(email, t0);
    const x = await post('/api/customers/register', { profile: prof(phone, 'Chat ' + label), pin: '4827', email, emailCode: code });
    return { token: x.j?.token, num: x.j?.customer?.customerNumber, phone };
  };
  const A = await signUp('A'), B = await signUp('B');
  ck('two customers signed up', !!A.token && !!B.token && !!A.num && !!B.num, '');
  if (!A.token || !B.token) return;

  r = await rq('POST', '/api/chat/messages', { text: 'hello' }, null);
  ck('a visitor cannot send a chat message', r.status === 401 || r.status === 403, String(r.status));
  r = await rq('POST', '/api/chat/read', {}, null);
  ck('a visitor cannot mark a chat as read', r.status === 401 || r.status === 403, String(r.status));
  r = await rq('POST', '/api/chat/messages', { text: 'hello' }, A.token);
  ck('before an order is accepted the customer can message their own support chat', r.status === 200 && r.j?.ok === true && r.j?.thread?.customerNumber === A.num, JSON.stringify(r).slice(0, 160));

  const order = { id: 'chat-o1', orderNumber: 0, customerNumber: A.num, customerName: 'Chat A', phone: A.phone, district: 'Kathmandu', municipality: 'Kathmandu Metropolitan City', wardNo: '1', place: 'A', items: [{ productId: 'chat-tee', name: 'Chat Tee', imageUrl: '', price: 500, quantity: 1, selectedSize: 'M' }], totalPrice: 500, status: 'pending', createdAt: new Date().toISOString() };
  r = await rq('POST', '/api/orders', { orders: [order] }, A.token);
  ck('customer A places an order', r.status === 200, JSON.stringify(r).slice(0, 160));
  r = await rq('POST', '/api/orders', { orders: [{ id: 'chat-o1', status: 'accepted' }] }, O);
  ck('the owner accepts it', r.status === 200, JSON.stringify(r).slice(0, 160));

  r = await rq('POST', '/api/chat/messages', { text: '   ' }, A.token);
  ck('an empty message is refused (400)', r.status === 400, JSON.stringify(r).slice(0, 120));
  r = await rq('POST', '/api/chat/messages', { text: 'Where is my parcel?', channel: 'owner' }, A.token);
  ck('after acceptance the customer can write', r.status === 200 && r.j.ok && r.j.thread?.customerNumber === A.num && r.j.message?.text === 'Where is my parcel?', JSON.stringify(r).slice(0, 220));
  const cv1 = r.j.cv;
  ck('the chat version moved up (open screens will refresh)', typeof cv1 === 'number' && cv1 > 0);

  r = await rq('GET', '/api/sync?cv=-1&gv=999999&sv=999999&ov=999999&mv=999999', null, A.token);
  ck('customer A sees their own chat thread in the sync', r.j.chatThread?.customerNumber === A.num && (r.j.chatThread.messages || []).some((m) => m.text === 'Where is my parcel?'), JSON.stringify(r.j.chatThread || null).slice(0, 200));
  r = await rq('GET', '/api/sync?cv=-1&gv=999999&sv=999999&ov=999999&mv=999999', null, B.token);
  ck('customer B does not see it', !r.j.chatThread || r.j.chatThread.customerNumber !== A.num, JSON.stringify(r.j.chatThread || null).slice(0, 120));
  r = await rq('GET', '/api/sync?cv=-1&gv=999999&sv=999999&ov=999999&mv=999999', null, O);
  ck('the owner sees the thread in the staff list', (r.j.chatThreads || []).some((t) => t.customerNumber === A.num), JSON.stringify(r.j.chatThreads || null).slice(0, 120));

  console.log('-- the shop answers --');
  r = await rq('POST', '/api/chat/messages', { text: 'On its way' }, O);
  ck('a reply without saying which customer is refused (400)', r.status === 400, JSON.stringify(r).slice(0, 120));
  r = await rq('POST', '/api/chat/messages', { text: 'On its way', customerNumber: 'C-does-not-exist-999' }, O);
  ck('a reply to a customer that does not exist is refused (404)', r.status === 404, JSON.stringify(r).slice(0, 120));
  r = await rq('POST', '/api/chat/messages', { text: 'On its way', customerNumber: A.num }, O);
  ck('the owner replies to customer A', r.status === 200 && r.j.ok && r.j.message?.text === 'On its way', JSON.stringify(r).slice(0, 220));
  r = await rq('GET', '/api/sync?cv=-1&gv=999999&sv=999999&ov=999999&mv=999999', null, A.token);
  const reply = (r.j.chatThread?.messages || []).find((m) => m.text === 'On its way');
  ck('customer A receives the reply, marked as from the shop', !!reply && (reply.senderRole === 'owner' || reply.senderRole === 'manager'), JSON.stringify(r.j.chatThread?.messages || []).slice(0, 240));

  console.log('-- read marks --');
  r = await rq('POST', '/api/chat/read', {}, A.token);
  ck('customer A marks the thread read', r.status === 200 && r.j.ok, JSON.stringify(r).slice(0, 160));
  r = await rq('POST', '/api/chat/read', {}, O);
  ck('the owner must say which customer (400)', r.status === 400, JSON.stringify(r).slice(0, 120));
  r = await rq('POST', '/api/chat/read', { customerNumber: A.num }, O);
  ck('the owner marks the thread read', r.status === 200 && r.j.ok, JSON.stringify(r).slice(0, 160));
  r = await rq('POST', '/api/chat/messages', { text: 'sneaky', customerNumber: A.num }, B.token);
  ck('customer B cannot write into customer A\'s chat (scoped to B\'s own thread)', r.status === 200 && r.j?.thread?.customerNumber === B.num, JSON.stringify(r).slice(0, 160));
}

// ───────────── the app / integration routes (products, shop info, order moves, keys) ─────────────
async function integrationChecks() {
  console.log('\n== app / integration routes (real server) ==');
  const rq = async (method, p, body, token) => {
    const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', 'X-Device-Id': dev(), 'X-Forwarded-For': randIp(), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let j = null; try { j = await r.json(); } catch { /* not json */ }
    return { status: r.status, j: j || {} };
  };
  const I = '/api/v1/integration';
  let r = await post('/api/auth/login', { role: 'owner', id: 'owner', password: 'ci-owner-pass-1' });
  const O = r.j.token;
  ck('owner signs in', !!O, JSON.stringify(r).slice(0, 120));
  if (!O) return;
  const phone = newPhone(), email = `ig${Date.now()}@example.test`; const t0 = Date.now();
  await post('/api/customers/email-code', { purpose: 'signup', email });
  const code = await codeFor(email, t0);
  r = await post('/api/customers/register', { profile: prof(phone, 'Integ Tester'), pin: '4827', email, emailCode: code });
  const C = r.j.token, num = r.j.customer?.customerNumber;
  ck('a customer signs up', !!C && !!num);

  console.log('-- who may use them --');
  for (const p of ['/whoami', '/overview', '/products', '/groups', '/orders', '/shop', '/staff-keys', '/customers', '/drivers']) {
    r = await rq('GET', I + p, null, null);
    ck(`a visitor is refused on ${p}`, r.status === 401 || r.status === 403, String(r.status));
  }
  for (const p of ['/overview', '/products', '/shop', '/staff-keys', '/customers']) {
    r = await rq('GET', I + p, null, C);
    ck(`a customer is refused on ${p}`, r.status === 401 || r.status === 403, String(r.status));
  }
  r = await rq('GET', I + '/whoami', null, O);
  ck('the owner is recognised', r.status === 200, JSON.stringify(r).slice(0, 160));
  r = await rq('GET', I + '/overview', null, O);
  ck('the owner overview answers, with the online/registered customer counts', r.status === 200 && r.j.ok && typeof r.j.customers?.online === 'number' && r.j.customers.registered >= 1, JSON.stringify(r.j.customers || r.j).slice(0, 200));
  r = await rq('GET', I + '/staff-keys', null, O);
  ck('the owner can list the app keys', r.status === 200 && r.j.ok !== false, JSON.stringify(r).slice(0, 160));

  console.log('-- products from the app --');
  r = await rq('GET', I + '/groups', null, O);
  const gid = r.j.groups?.[0]?.id;
  ck('the owner sees the groups a product can go to', r.status === 200 && !!gid, JSON.stringify(r).slice(0, 200));
  r = await rq('POST', I + '/products', { groupId: 'no-such-group', name: 'X', price: 5 }, O);
  ck('a product for a group that does not exist is refused (400)', r.status === 400, String(r.status));
  r = await rq('POST', I + '/products', { groupId: gid, name: '', price: 5 }, O);
  ck('a product with no name is refused (400)', r.status === 400, String(r.status));
  r = await rq('POST', I + '/products', { groupId: gid, name: 'App Tee', price: -1 }, O);
  ck('a negative price is refused (400)', r.status === 400, String(r.status));
  r = await rq('POST', I + '/products', { groupId: gid, name: 'App Tee', price: 700, sizes: ['M', 'L'] }, O);
  const pid = r.j.product?.id;
  ck('the owner adds a product (it gets a code)', r.status === 200 && r.j.ok && !!pid && !!r.j.product.code, JSON.stringify(r).slice(0, 220));
  if (!pid) return;
  r = await rq('GET', I + '/products?q=app%20tee', null, O);
  ck('the product is found by name', r.j.products?.some((x) => x.id === pid), JSON.stringify(r.j).slice(0, 200));
  r = await rq('GET', '/api/sync?gv=-5', null, C);
  ck('customers see the new product in the shop', JSON.stringify(r.j.groups || []).includes(pid));
  r = await rq('PATCH', I + '/products/nope', { price: 5 }, O);
  ck('changing a product that does not exist is a 404', r.status === 404, String(r.status));
  r = await rq('PATCH', I + '/products/' + pid, { price: 'abc' }, O);
  ck('a price that is not a number is refused (400)', r.status === 400, String(r.status));
  r = await rq('PATCH', I + '/products/' + pid, {}, O);
  ck('a change with nothing in it is refused (400)', r.status === 400, String(r.status));

  console.log('-- a price change reaches orders that are still waiting --');
  const order = { id: 'ig-o1', orderNumber: 0, customerNumber: num, customerName: 'Integ', phone, district: 'Kathmandu', municipality: 'Kathmandu Metropolitan City', wardNo: '1', place: 'A', items: [{ productId: pid, name: 'App Tee', imageUrl: '', price: 700, quantity: 1, selectedSize: 'M' }], totalPrice: 700, status: 'pending', createdAt: new Date().toISOString() };
  r = await rq('POST', '/api/orders', { orders: [order] }, C);
  ck('the customer orders the new product', r.status === 200, JSON.stringify(r).slice(0, 160));
  r = await rq('PATCH', I + '/products/' + pid, { price: 650 }, O);
  ck('the owner lowers the price from the app', r.status === 200 && r.j.ok && r.j.product.price === 650, JSON.stringify(r).slice(0, 200));
  const mine = async () => ((await rq('GET', '/api/sync?ov=-1', null, C)).j.orders || []).find((o) => o.id === 'ig-o1');
  ck('the waiting order follows the new price (Rs. 650)', (await mine())?.items?.[0]?.price === 650, JSON.stringify((await mine())?.items));
  r = await rq('PATCH', I + '/products/' + pid, { isOutOfStock: true }, O);
  ck('the owner marks it out of stock from the app', r.status === 200 && r.j.product.isOutOfStock === true, JSON.stringify(r).slice(0, 200));
  r = await rq('PATCH', I + '/products/' + pid, { isOutOfStock: 'yes' }, O);
  ck('out-of-stock must be true or false (400)', r.status === 400, String(r.status));

  console.log('-- moving an order from the app --');
  r = await rq('POST', I + '/orders/ig-o1/action', { action: 'fly' }, O);
  ck('an unknown action is refused (400)', r.status === 400, String(r.status));
  r = await rq('POST', I + '/orders/nope/action', { action: 'accept' }, O);
  ck('an order that does not exist is a 404', r.status === 404, String(r.status));
  r = await rq('POST', I + '/orders/ig-o1/action', { action: 'accept', by: 'CI Manager' }, O);
  ck('the owner accepts the order from the app', r.status === 200 && r.j.ok && r.j.order?.id === 'ig-o1', JSON.stringify(r).slice(0, 220));
  ck('the customer sees it as accepted', (await mine())?.status === 'accepted', JSON.stringify((await mine())?.status));
  r = await rq('POST', I + '/orders/ig-o1/action', { action: 'accept' }, O);
  ck('accepting it a second time is refused (409)', r.status === 409, String(r.status));
  r = await rq('GET', I + '/orders', null, O);
  ck('the order list answers', r.status === 200 && r.j.ok, JSON.stringify(r).slice(0, 160));

  console.log('-- shop information from the app --');
  r = await rq('GET', I + '/shop', null, O);
  const before = r.j.shop || {};
  ck('the owner reads the shop information', r.status === 200 && r.j.ok && typeof before.shopName === 'string', JSON.stringify(r).slice(0, 200));
  r = await rq('PATCH', I + '/shop', {}, O);
  ck('a shop change with nothing in it is refused (400)', r.status === 400, String(r.status));
  r = await rq('PATCH', I + '/shop', { shopName: '   ' }, O);
  ck('an empty shop name is refused (400)', r.status === 400, String(r.status));
  r = await rq('PATCH', I + '/shop', { shopName: 12 }, O);
  ck('a shop name that is not text is refused (400)', r.status === 400, String(r.status));
  r = await rq('PATCH', I + '/shop', { shopName: 'CI Test Shop' }, O);
  ck('the owner renames the shop from the app', r.status === 200 && r.j.shop?.shopName === 'CI Test Shop', JSON.stringify(r).slice(0, 200));
  r = await rq('GET', '/api/sync?sv=-1', null, C);
  ck('customers receive the new shop name', r.j.settings?.shopName === 'CI Test Shop', JSON.stringify(r.j.settings?.shopName));
  if (before.shopName) await rq('PATCH', I + '/shop', { shopName: before.shopName }, O);

  console.log('-- deleting a product from the app --');
  r = await rq('DELETE', I + '/products/nope', null, O);
  ck('deleting a product that does not exist is a 404', r.status === 404, String(r.status));
  r = await rq('DELETE', I + '/products/' + pid, null, O);
  ck('the owner deletes the product from the app', r.status === 200 && r.j.ok, JSON.stringify(r).slice(0, 200));
  r = await rq('GET', I + '/products?q=app%20tee', null, O);
  ck('it is gone from the list', !(r.j.products || []).some((x) => x.id === pid), JSON.stringify(r.j).slice(0, 160));
  r = await rq('GET', '/api/ops/trash', null, O);
  ck('it went to the recycle bin first', r.status === 200 && (r.j.items || []).some((x) => x.name === 'App Tee' && x.state === 'deleted'), JSON.stringify(r.j).slice(0, 200));
}

// ───────────── customer profile photos ─────────────
async function profilePhotoChecks() {
  console.log('\n== customer profile photos (real server) ==');
  const raw = async (method, p, body, token) => {
    const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', 'X-Device-Id': dev(), 'X-Forwarded-For': randIp(), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const buf = Buffer.from(await r.arrayBuffer()); let j = null; try { j = JSON.parse(buf.toString('utf8')); } catch { /* picture */ }
    return { status: r.status, j: j || {}, buf, type: r.headers.get('content-type') || '' };
  };
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  let r = await post('/api/auth/login', { role: 'owner', id: 'owner', password: 'ci-owner-pass-1' });
  const O = r.j.token;
  const mk = async (label) => { const phone = newPhone(), email = `pp${label}${Date.now()}@example.test`; const t0 = Date.now(); await post('/api/customers/email-code', { purpose: 'signup', email }); const code = await codeFor(email, t0); const x = await post('/api/customers/register', { profile: prof(phone, 'Photo ' + label), pin: '4827', email, emailCode: code }); return { token: x.j?.token, num: x.j?.customer?.customerNumber }; };
  const A = await mk('A'), B = await mk('B');
  ck('two customers and the owner are signed in', !!A.token && !!B.token && !!O && !!A.num);
  if (!A.token || !B.token || !O) return;
  r = await raw('PUT', '/api/customers/me/photo', { data: png.toString('base64') }, null);
  ck('a visitor cannot set a photo', r.status === 401, String(r.status));
  r = await raw('PUT', '/api/customers/me/photo', { data: Buffer.from('this is not a picture at all').toString('base64') }, A.token);
  ck('something that is not a picture is refused (400)', r.status === 400, String(r.status));
  r = await raw('PUT', '/api/customers/me/photo', { data: png.toString('base64') }, A.token);
  ck('customer A sets a photo', r.status === 200 && r.j.ok && r.j.v > 0, JSON.stringify(r.j));
  r = await raw('GET', '/api/customers/me/photo', null, A.token);
  ck('customer A gets the same picture back, byte for byte', r.status === 200 && /image\/png/.test(r.type) && r.buf.equals(png), r.status + ' ' + r.type);
  r = await raw('PUT', '/api/customers/me/photo', { data: png.toString('base64') }, A.token);
  ck('changing it again at once is held back (429)', r.status === 429, String(r.status));
  r = await raw('GET', '/api/customers/' + A.num + '/photo', null, B.token);
  ck('customer B cannot see customer A\'s photo', r.status === 404, String(r.status));
  r = await raw('GET', '/api/customers/' + A.num + '/photo', null, O);
  ck('the owner can see it', r.status === 200 && r.buf.equals(png), String(r.status));
  r = await raw('GET', '/api/customers/' + A.num + '/photo', null, null);
  ck('a visitor cannot see it', r.status === 404, String(r.status));
  r = await raw('GET', '/api/customers/me/photo-info', null, A.token);
  ck('the photo version is reported', r.status === 200 && r.j.v > 0, JSON.stringify(r.j));
  r = await raw('DELETE', '/api/customers/me/photo', null, A.token);
  ck('customer A removes the photo', r.status === 200 && r.j.v === 0, JSON.stringify(r.j));
  r = await raw('GET', '/api/customers/me/photo', null, A.token);
  ck('it is gone', r.status === 404, String(r.status));
}

// ───────────── run ─────────────
let exitCode = 1;
try {
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) { console.log('FAIL the site is not built (run `npm run build` first)'); }
  else if (!(await startServer())) { console.log('FAIL the real server did not start in 60 s. Last lines of its log:\n' + fs.readFileSync(LOG_FILE, 'utf8').split('\n').slice(-60).join('\n')); }
  else {
    ck('the REAL server started (production mode, empty data folder, no cloud copy)', true);
    await mailPreflight();
    await apiChecks();
    await browserChecks();
    await deliveryChecks();
    await movedRoutesChecks();
    await codOnlyChecks();
    await authRoutesChecks();
    await aiRoutesChecks();
    await ordersSyncChecks();
    await chatChecks();
    await integrationChecks();
    await profilePhotoChecks();
    await backupChecks();
    await restartChecks();
    await ownerResetChecks();
    console.log(`\n${pass} passed, ${fail} failed`);
    if (fail) console.log('--- what the fake mail server saw ---\n' + transcript.join('\n') + '\n--- last lines of the server log ---\n' + fs.readFileSync(LOG_FILE, 'utf8').split('\n').slice(-40).join('\n'));
    exitCode = fail ? 1 : 0;
  }
} catch (e) {
  console.log('FAIL e2e script crashed:', e);
} finally {
  await stopAll();
}
process.exit(exitCode);
