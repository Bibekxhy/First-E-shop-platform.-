// Redeploy rehearsal: the host kills the app again and again (like AI Studio does on every redeploy). Safe mode must NOT start and the agents must be working. Run: node scripts/rehearsal_redeploy.mjs
// The cloud is replaced by a folder (OPS_DURABLE_DIR). Everything else is the real server, the real HTTP API and real files.
// It uses its own temporary folders and port 3191 and never touches any real shop data.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'safe-'));
const PORT = 3194, B = `http://localhost:${PORT}`;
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
  console.log('REDEPLOY REHEARSAL');
  for (let i = 1; i <= 5; i++) { await start(); await sleep(1500); if (i < 5) await kill9(); }
  const o = await ownerTok('owner', 'ownerpass1'); ok(!!o, 'owner signs in after 5 starts in a row (4 forced kills)');
  let r = await call('GET', '/api/ops/center', null, o);
  ok(r.j?.jobs?.safeMode === false, 'safe mode is OFF (forced stops are not crashes)', JSON.stringify(r.j?.jobs)?.slice(0, 120));
  await sleep(14000);
  r = await call('GET', '/api/ops/live?since=0', null, o);
  const ev = r.j?.events || []; ok(ev.some((e) => e.kind === 'check'), 'the live feed already shows agent checks (' + ev.length + ' events)');
  r = await call('GET', '/api/ops/repair', null, o);
  ok(r.j.agents.every((a) => a.state !== 'paused'), 'no agent is paused');
  ok(r.j.agents.filter((a) => a.checks > 0).length >= 6, r.j.agents.filter((a) => a.checks > 0).length + ' of ' + r.j.agents.length + ' agents have already finished a check');
  ok(r.j.agents.some((a) => a.id === 'safemode') && r.j.agents.some((a) => a.id === 'solver'), 'Safe Mode Keeper and Problem Solver are on duty');
} catch (e) { fail++; console.log('  FAIL crashed: ' + (e?.stack || e)); }
finally { try { process.kill(-child.pid, 'SIGKILL'); } catch { child?.kill('SIGKILL'); } fs.rmSync(T, { recursive: true, force: true }); }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
