// Real server: the Android integration documents show the live code, with no password/secret values.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'intg-'));
const PORT = 3197, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', Origin: B, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; const t = await r.text(); try { j = JSON.parse(t); } catch {} return { s: r.status, j, t }; };
const child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env: { ...process.env, DATA_DIR: path.join(T, 'data'), CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'), OPS_DURABLE_DIR: path.join(T, 'cloud'), PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off', OPS_NIGHTLY: 'off' }, stdio: 'ignore', detached: true });
const done = (code) => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} process.exit(code); };
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) break; } catch {} await sleep(500); }
  const tok = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j?.token;
  ok(!!tok, 'owner signs in');
  const I = '/api/v1/integration';
  const man = (await call('GET', I + '/manifest', null, tok)).j?.manifest;
  ok(man?.apiOperationsCount > 60, 'manifest counts the real endpoints: ' + man?.apiOperationsCount);
  ok(man?.live?.routes === man?.apiOperationsCount && man?.live?.repairAgents >= 10, 'live block: ' + JSON.stringify(man?.live));
  ok(!/11 health monitors, 8 automated/.test(JSON.stringify(man.hubs)), 'ops hub text no longer the old hand-written numbers');
  const lv = (await call('GET', I + '/live', null, tok)).j;
  ok(lv?.autoUpdates && lv.routes.some((r) => r.path === '/api/ops/head/run'), 'Head Agent endpoint listed by the live scan');
  ok(lv.routes.some((r) => r.path === '/api/owner/mail/connect' && r.guard === 'owner' && r.bodyFields.includes('email')), 'Gmail connect: owner only, body field "email" read from the code');
  ok(lv.components.some((c) => c.name === 'OperationsCenterModal'), 'screens listed');
  ok(lv.repairAgents.length >= 10 && lv.repairAgents.some((a) => /Login Sentinel/.test(a.name)), 'repair agents come from the running server (' + lv.repairAgents.length + ')');
  const dump = JSON.stringify(lv);
  ok(!/ownerpass1|svcpass1/.test(dump), 'no password value anywhere in the live report');
  ok(!lv.fields.customer.some((f) => /pass|hash|token/i.test(f.name)), 'customer fields: no secret field names');
  const feats = (await call('GET', I + '/features', null, tok)).j;
  const hasHeadFeature = (feats.autoDiscovered || []).some((g) => /Head Agent/.test(g.name)) || (feats.features || []).some((f) => /Head Agent/.test(f.name || f.title || ''));
  ok(hasHeadFeature, 'features: Head Agent is listed (documented or auto-discovered)');
  const oa = (await call('GET', '/api/v1/openapi.json', null, tok)).j;
  ok(oa?.paths?.['/api/ops/head/run']?.post?.['x-guard'] === 'owner', 'OpenAPI contains the auto endpoint with its guard');
  ok(Object.keys(oa.paths).length > 50, 'OpenAPI paths: ' + Object.keys(oa.paths).length);
  const comp = (await call('GET', I + '/completeness', null, tok)).j?.report?.summary;
  ok(comp?.discoveredPercent === 100 && comp.describedPercent < 100 && comp.describedPercent >= 0, 'honest numbers: discovered ' + comp?.discoveredPercent + '%, written up ' + comp?.describedPercent + '%');
  const sch = (await call('GET', I + '/schema', null, tok)).j;
  ok(sch?.liveFields && Array.isArray(sch.liveFields.settings), 'schema carries the live field list');
  const cs = man.checksum;
  const d1 = (await call('POST', I + '/diff', { savedChecksum: cs }, tok)).j;
  ok(d1?.isUpToDate === true, 'update check: same code, same checksum → up to date');
  const d2 = (await call('POST', I + '/diff', { savedChecksum: 'old' }, tok)).j;
  ok(d2?.isUpToDate === false && !!d2.liveChangedAt, 'update check: different checksum → says to re-sync');
  const anon = await call('GET', I + '/live');
  ok(anon.s === 401 || anon.s === 403, 'live report needs sign-in (' + anon.s + ')');
} catch (e) { console.log('ERROR', e); fail++; }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); done(fail ? 1 : 0);
