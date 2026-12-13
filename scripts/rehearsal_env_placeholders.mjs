// Real server started with the EXAMPLE text from .env.example in its environment: the server ignores it (as if not set), still works,
// keeps a real password, and the Ops center names the ignored settings (never the values).
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'envph-'));
const PORT = 3204, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', Origin: B, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
const env = { ...process.env, DATA_DIR: path.join(T, 'data'), CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'), OPS_DURABLE_DISABLE: '1', PORT: String(PORT), NODE_ENV: 'production',
  OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off', OPS_NIGHTLY: 'off', ORDER_GAP_SECONDS: '0',
  SESSION_SECRET: 'your-64-character-random-hex-session-secret', GEMINI_API_KEY: 'MY_GEMINI_API_KEY', SMTP_PASS: 'your-16-character-app-password' };
delete env.GROK_API_KEY; delete env.OPENROUTER_API_KEY;
let child;
try {
  child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(500); }
  const o = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j?.token;
  ok(!!o, 'the owner signs in with the real password');
  const h = await call('GET', '/api/ops/health', null, o);
  const line = (h.j?.checks || []).find((c) => c.name === 'Settings left at example text');
  ok(h.s === 200 && line?.level === 'warn', 'the Ops center warns about settings left at example text', JSON.stringify(line));
  ok(/SESSION_SECRET/.test(line?.detail || '') && /GEMINI_API_KEY/.test(line?.detail || '') && /SMTP_PASS/.test(line?.detail || ''), 'it names the three settings');
  ok(!/OWNER_PASSWORD|SERVICE_PASSKEY/.test(line?.detail || ''), 'it does not name the real passwords');
  ok(!JSON.stringify(h.j).includes('your-64-character') && !JSON.stringify(h.j).includes('MY_GEMINI') && !log.includes('your-64-character') && !log.includes('MY_GEMINI'), 'no example value appears in the Ops center or the server log');
  ok(/\[env\].*SESSION_SECRET/.test(log), 'the server log names the ignored settings at start');
  const m = await call('POST', '/api/auth/login', { role: 'service', id: 'manager', password: 'svcpass1' });
  ok(m.s === 200 && !!m.j?.token, 'the manager also signs in with the real passkey');
} catch (e) { fail++; console.log('  FAIL crashed: ' + (e?.stack || e)); }
finally { try { process.kill(-child.pid, 'SIGKILL'); } catch { child?.kill('SIGKILL'); } fs.rmSync(T, { recursive: true, force: true }); }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
