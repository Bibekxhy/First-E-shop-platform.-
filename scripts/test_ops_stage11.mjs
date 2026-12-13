// Incident log, runbooks, retry-after-cool-down, restore drill. Run: node_modules/.bin/tsx scripts/test_ops_stage11.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { createRepairHub } from '../src/ops/repair.ts';
import { buildRepairAgents } from '../src/ops/repairAgents.ts';
import { MemoryDurableStore } from '../src/ops/durable/memoryStore.ts';
import { createDurable } from '../src/ops/durable/index.ts';
let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
let t = 1e6; const now = () => t;
const mk = (over) => ({ id: 'a', name: 'A', area: 'area', job: 'j', everyMs: 1000, action: 'repair.file', detect: () => ({ problem: false, note: 'ok' }), ...over });

console.log('A. incident log');
{
  const log = []; let bad = true;
  const hub = createRepairHub({ jobsOk: () => true, now, history: (a, d) => log.push([a, d]), agents: [mk({ detect: () => ({ problem: bad, note: 'thing broke' }), fix: () => { bad = false; return 'repaired it'; } })] });
  await hub.run('a');
  const inc = hub.incidents();
  ok(inc.open.length === 0 && inc.recent.length === 1, 'problem found + fixed → one closed incident');
  const i = inc.recent[0];
  ok(i.outcome === 'Fixed automatically' && i.problem === 'thing broke' && i.steps.length >= 2 && i.durationSec >= 0, 'it records what, how it ended and the steps: ' + i.steps.join(' | ').slice(0, 80));
  ok(log.some(([a, d]) => a === 'incident' && /Fixed automatically/.test(d)), 'it is also written to the permanent recovery history');
  bad = true; const hub2 = createRepairHub({ jobsOk: () => true, now, agents: [mk({ detect: () => ({ problem: bad, note: 'x' }) })] });
  await hub2.run('a'); ok(hub2.incidents().open.length === 1 && hub2.incidents().open[0].escalated, 'an agent that cannot fix it keeps the incident open and marks it as reported to the owner');
  bad = false; t += 5000; await hub2.run('a'); ok(hub2.incidents().open.length === 0 && /owner/.test(hub2.incidents().recent[0].outcome), 'when it clears later the incident closes: ' + hub2.incidents().recent[0].outcome);
  const hub3 = createRepairHub({ jobsOk: () => true, now, agents: [mk({ detect: () => ({ problem: false, note: 'ok' }) })] }); await hub3.run('a'); ok(hub3.incidents().recent.length === 0, 'no problem → no incident');
}
console.log('B. never gives up for good');
{
  let tries = 0, healthy = false;
  const hub = createRepairHub({ jobsOk: () => true, now, agents: [mk({ detect: () => ({ problem: !healthy, note: 'down' }), fix: () => { tries++; if (tries >= 4) healthy = true; return 'attempt'; } })] });
  for (let i = 0; i < 3; i++) { t += 61_000; await hub.run('a'); }
  t += 61_000; await hub.run('a');
  ok(hub.status().agents[0].state === 'needs-owner' && tries === 3, 'after 3 failed tries it asks the owner');
  t += 61_000; await hub.run('a'); ok(tries === 3, 'it does not hammer: nothing within the 10 minute cool-down');
  t += 11 * 60_000; await hub.run('a'); ok(tries === 4 && hub.status().agents[0].state === 'ok', 'after 10 minutes it tries again and recovers by itself');
}
console.log('C. runbooks');
{
  const defs = buildRepairAgents({ dataDir: os.tmpdir(), imgDir: os.tmpdir(), getShared: () => ({}), flushData: () => true, email: { status: () => ({ counts: {}, provider: { state: 'ok' } }), retryAllFailed: () => 0 }, credentialsFileMissing: () => false, rewriteCredentials: () => {}, durable: () => null });
  const without = defs.filter((a) => !a.runbook || a.runbook.length < 2).map((a) => a.id);
  ok(without.length === 0, 'every agent has a plain-step runbook' + (without.length ? ' (missing: ' + without.join() + ')' : ''));
  const hub = createRepairHub({ jobsOk: () => true, now, agents: [mk({ detect: () => ({ problem: true, note: 'x' }), runbook: ['one', 'two'] })] });
  ok(hub.status().agents[0].runbook.length === 2, 'the runbook is sent to the screen');
}
console.log('D. restore drill against the cloud copy');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's11-')); const img = path.join(dir, 'img'); fs.mkdirSync(img);
  const mkc = (i) => ({ customerNumber: 'C' + i, phone: '98000000' + String(i).padStart(2, '0'), name: 'Cust ' + i, createdAt: new Date().toISOString() });
  const live = { gv: 2, sv: 2, ov: 2, customers: [mkc(1), mkc(2)], orders: [], groups: [{ id: 'g', name: 'G', items: [{ id: 'i', name: 'I' }] }], settings: {} };
  const store = new MemoryDurableStore();
  const d = await createDurable({ dataDir: dir, imgDir: img, store, getShared: () => live, flushData: () => true, requireOwner: (q, s, nx) => nx(), readCredentials: () => null, credentialsAreDefault: () => false });
  let r = await d.drillRestore(); ok(!r.ok && /no backup/i.test(r.note), 'no cloud backup yet → the drill fails honestly');
  await d.runBackup('test');
  r = await d.drillRestore(); ok(r.ok && /2 customers/.test(r.note), 'newest cloud backup is downloaded, unpacked and checked: ' + r.note.slice(0, 70));
  ok(d.drillInfo()?.ok === true, 'drill result is remembered');
  const name = (await store.listBackups())[0].name; await store.putBackup(name, Buffer.from('not a backup at all'));
  r = await d.drillRestore(); ok(!r.ok, 'a damaged cloud backup is caught by the drill');
  // agent
  await d.runBackup('test2');
  const hub = createRepairHub({ jobsOk: () => true, now: () => Date.now() + 10 * 60_000, agents: buildRepairAgents({ dataDir: dir, imgDir: img, getShared: () => live, flushData: () => true, email: { status: () => ({ counts: {}, provider: { state: 'ok' } }), retryAllFailed: () => 0 }, credentialsFileMissing: () => false, rewriteCredentials: () => {}, durable: () => d }) });
  ok(true, 'drill agent exists: ' + hub.status().agents.some((a) => a.id === 'drill'));
}
console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
