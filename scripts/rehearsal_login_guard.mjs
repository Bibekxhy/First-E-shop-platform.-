// Login guard rehearsal: the owner changes the login and customers register, NO manual sync, and the host kills the app a few seconds later and wipes the disk. Run: node scripts/rehearsal_login_guard.mjs
// The cloud is replaced by a folder (OPS_DURABLE_DIR). Everything else is the real server, the real HTTP API and real files.
// It uses its own temporary folders and port 3191 and never touches any real shop data.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';
import { signup } from './lib/rehearsal_signup.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-'));
const PORT = 3195, B = `http://localhost:${PORT}`;
const DATA = path.join(T, 'data'), CLOUD = path.join(T, 'cloud'), OUTSIDE = path.join(T, 'outside', 'cred.json');
let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (method, p, body, tok) => { const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch { /* not json */ } return { s: r.status, j }; };

let child = null;
const start = async (extraEnv = {}) => {
  child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env: { ...process.env, DATA_DIR: DATA, CRED_BACKUP_FILE: OUTSIDE, OPS_DURABLE_DIR: CLOUD, PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', ...extraEnv }, stdio: 'ignore', detached: true });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) return; } catch { /* not up yet */ } await sleep(500); }
  throw new Error('server did not start');
};
// tsx runs the server as a child process, so kill the whole process group (otherwise the old server keeps running)
const kill9 = async () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { child?.kill('SIGKILL'); } await sleep(1000); child = null; };
const wipeDisk = () => { fs.rmSync(DATA, { recursive: true, force: true }); fs.rmSync(path.dirname(OUTSIDE), { recursive: true, force: true }); };
const treeHash = (dir) => { const h = crypto.createHash('sha1'); const walk = (d) => { for (const n of fs.readdirSync(d).sort()) { const f = path.join(d, n); fs.statSync(f).isDirectory() ? walk(f) : (h.update(path.relative(dir, f)), h.update(fs.readFileSync(f))); } }; walk(dir); return h.digest('hex'); };
const ownerTok = async (id, pw) => (await call('POST', '/api/auth/login', { role: 'owner', id, password: pw })).j?.token;
// A real-sized photo: the server keeps tiny images (< 2000 characters) inline in the data, so pad the test PNG with a comment chunk.
const PNG = (() => { const b = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'); const pad = Buffer.alloc(4000, 65); const len = Buffer.alloc(4); len.writeUInt32BE(pad.length + 5); const chunk = Buffer.concat([len, Buffer.from('tEXt'), Buffer.from('c\0'), pad, Buffer.alloc(4)]); return 'data:image/png;base64,' + Buffer.concat([b.subarray(0, 33), chunk, b.subarray(33)]).toString('base64'); })();

try {
  console.log('LOGIN GUARD REHEARSAL (no manual sync, kill a few seconds after the change)');
  await start();
  let o = await ownerTok('owner', 'ownerpass1'); ok(!!o, 'owner signs in with the default login');
  let r = await call('POST', '/api/auth/send-verification-code', { purpose: 'change_owner_credentials' }, o);
  r = await call('POST', '/api/auth/credentials/owner', { ownerId: 'bibek', ownerPassword: 'newpass99', code: r.j?.devCode }, o); ok(r.j?.ok, 'owner changes id + password');
  for (let i = 1; i <= 3; i++) await signup(call, { name: 'Customer ' + i, phone: '98000000' + String(i).padStart(2, '0'), district: 'Kathmandu', municipality: 'KMC', wardNo: String(i), place: 'Area ' + i });
  await sleep(6000);                       // a few seconds, far less than the 5 minute timer
  await kill9(); wipeDisk();               // the host restarts the app and loses the disk
  await start();                           // default logins again, empty shop
  const t0 = Date.now(); let owner = null, cust = false;
  for (let i = 0; i < 40 && !(owner && cust); i++) {
    owner = owner || await ownerTok('bibek', 'newpass99');
    if (!cust) { const x = await call('POST', '/api/customers/login', { identifier: '9800000002', pin: '4827' }); cust = !!(x.j?.ok && x.j.token); }
    if (!(owner && cust)) await sleep(1500);
  }
  ok(!!owner, 'the owner\'s OWN id and password (bibek) work again by themselves after ' + Math.round((Date.now() - t0) / 1000) + ' s');
  ok(cust, 'customer 9800000002 can log in again by themselves');
  const d = await ownerTok('owner', 'ownerpass1'); ok(!d, 'the default owner login no longer works (it was replaced, not duplicated)');
} catch (e) { fail++; console.log('  FAIL crashed: ' + (e?.stack || e)); }
finally { try { process.kill(-child.pid, 'SIGKILL'); } catch { child?.kill('SIGKILL'); } fs.rmSync(T, { recursive: true, force: true }); }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
