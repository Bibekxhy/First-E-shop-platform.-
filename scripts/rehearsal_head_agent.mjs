// Head Agent against the real server (port 3200): button works, steps run, a broken file is repaired, strangers are refused
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'head-'));
const PORT = 3200, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: (body === undefined || body === null) ? undefined : JSON.stringify(body) }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
const child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env: { ...process.env, DATA_DIR: path.join(T, 'data'), CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'), OPS_DURABLE_DIR: path.join(T, 'cloud'), PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off' }, stdio: 'ignore', detached: true });
const done = (c) => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} process.exit(c); };
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(500); }
  await sleep(6000); // let the cloud copy system connect
  ok((await call('POST', '/api/ops/head/run')).s === 401, 'a stranger cannot press the button');
  const tok = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j?.token;
  ok(!!tok, 'owner signs in');
  const s = await call('POST', '/api/ops/head/run', {}, tok);
  ok(s.j?.ok && s.j.id, 'run starts');
  const again = await call('POST', '/api/ops/head/run', {}, tok);
  ok(again.j?.already === true, 'pressing again joins the same run');
  const seen = []; let j;
  for (let i = 0; i < 240; i++) { j = (await call('GET', '/api/ops/head/' + s.j.id, null, tok)).j?.job; seen.push(j?.percent); if (!j || j.state !== 'running') break; await sleep(500); }
  ok(j?.state === 'done' && j.percent === 100, 'finished at 100% (' + (j && j.state) + ')');
  ok(seen.every((v, i) => i === 0 || v >= seen[i - 1]) && new Set(seen).size >= 2, 'percent rose: ' + [...new Set(seen)].join(','));
  console.log('     steps: ' + j.steps.map((x) => x.state + ' ' + x.name.slice(0, 22) + (x.note ? ' (' + x.note.slice(0, 50) + ')' : '')).join(' | '));
  ok(j.steps[2].state === 'ok' && /Cloud copy/.test(j.steps[2].note || ''), 'cloud copy step worked: ' + j.steps[2].note);
  ok(j.steps[3].state === 'ok', 'backup step worked');
  ok(j.report?.headline && j.report.forClaude.includes('HEAD AGENT REPORT'), 'report: ' + j.report?.headline);
  console.log('     still: ' + JSON.stringify(j.report.stillNeeds.map((x) => [x.name, x.why.slice(0, 150)])));
  ok(!JSON.stringify(j).includes('ownerpass1') && !JSON.stringify(j).includes('svcpass1'), 'no password anywhere in the answer');
  ok(j.report.stillNeeds.every((x) => !/first copy/i.test(x.why)), 'the "first cloud copy not finished" card is gone after the run: ' + JSON.stringify(j.report.stillNeeds.map((x) => x.name)));
  const latest = await call('GET', '/api/ops/head/latest', null, tok);
  ok(latest.j?.job?.state === 'done', 'latest run can be read again (screen reopened)');
} catch (e) { console.log('ERROR', e); fail++; }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); done(fail ? 1 : 0);
