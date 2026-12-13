// Nightly Head Agent on the real server: runs by itself, is remembered in the cloud copy, is not repeated after a restart that wipes the disk
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'night-'));
const PORT = 3201, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
let child;
const boot = async (dataName) => {
  child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env: { ...process.env, DATA_DIR: path.join(T, dataName), CRED_BACKUP_FILE: path.join(T, 'o-' + dataName, 'c.json'), OPS_DURABLE_DIR: path.join(T, 'cloud'), PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off', OPS_NIGHT_START_HOUR: '0', OPS_NIGHT_END_HOUR: '24', OPS_NIGHT_CHECK_MS: '8000' }, stdio: 'ignore', detached: true });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(500); }
  return (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j?.token;
};
const stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} };
try {
  let tok = await boot('data1');
  let job = null;
  for (let i = 0; i < 70; i++) { job = (await call('GET', '/api/ops/head/latest', null, tok)).j?.job; if (job && job.state !== 'running') break; await sleep(1000); }
  ok(job?.by === 'night' && job.state === 'done', 'nobody pressed anything, and the Head Agent ran by itself (by: ' + job?.by + ', ' + job?.state + ')');
  ok(job?.percent === 100 && job.steps.every((s) => s.state === 'ok' || s.state === 'warn'), 'it went through all steps');
  const mark = fs.existsSync(path.join(T, 'cloud')) && JSON.stringify(fs.readdirSync(path.join(T, 'cloud'), { recursive: true })).includes('head-last');
  ok(mark, 'the time of the run is kept in the cloud copy');
  stop(); await sleep(1500);
  // the host restarts the app and the disk is wiped (new data folder), the cloud copy stays
  tok = await boot('data2');
  await sleep(30_000);
  const j2 = (await call('GET', '/api/ops/head/latest', null, tok)).j?.job;
  ok(!j2, 'after a restart with a wiped disk it does NOT run the night job again (' + (j2 ? j2.by + ' ' + j2.state : 'no new run') + ')');
} catch (e) { console.log('ERROR', e); fail++; }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); stop(); process.exit(fail ? 1 : 0);
