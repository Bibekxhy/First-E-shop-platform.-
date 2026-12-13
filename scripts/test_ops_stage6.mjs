// Stage 6 backend tests. Run: node_modules/.bin/tsx scripts/test_ops_stage6.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { recordRequest, securitySummary } from '../src/ops/metrics.ts';
import { MemoryDurableStore } from '../src/ops/durable/memoryStore.ts';
import { createMirror } from '../src/ops/durable/mirror.ts';
import { createDurable } from '../src/ops/durable/index.ts';
import { createEmailQueue } from '../src/ops/emailQueue.ts';
import { createBootGuard } from '../src/ops/bootGuard.ts';
import { buildCenter } from '../src/ops/agents.ts';
import { initErrorLog } from '../src/ops/errorLog.ts';

let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const mkdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ops6-'));
initErrorLog(mkdir());
const shop = () => ({ gv: 4, sv: 3, ov: 2, customers: [1, 2, 3].map((i) => ({ customerNumber: 'C' + i, name: 'n' + i, phone: '98000000' + String(i).padStart(2, '0') })), orders: [], groups: [{ id: 'g', name: 'G', items: [] }], settings: { shopName: 'S' } });

console.log('cheap cloud reads');
{
  const store = new MemoryDurableStore();
  await createMirror({ store }).sync(shop());
  let docsRead = 0, countsRead = 0, oneRead = 0; const docCollections = [];
  const og = store.getDocs.bind(store), oc = store.countDocs.bind(store), od = store.getDoc.bind(store);
  store.getDocs = async (c) => { docsRead++; docCollections.push(c); return og(c); }; store.countDocs = async (c) => { countsRead++; return oc(c); }; store.getDoc = async (c, i) => { oneRead++; return od(c, i); };
  const m = createMirror({ store });
  await m.sync(shop(), true);
  // The only full read allowed is the small product list, once, to remove deleted products from the cloud copy (added 2026-11-16). Customers and orders (the big ones) are never downloaded.
  ok(!docCollections.some((c) => c === 'customers' || c === 'orders') && docsRead <= 1 && countsRead === 2 && oneRead === 1, 'the start-up protection check reads 2 counts + 1 small record, and never downloads customers or orders', `docs=${docsRead} (${docCollections.join()}) counts=${countsRead} one=${oneRead}`);
  await m.sync(shop(), true); await m.sync(shop(), true);
  ok(countsRead === 2, 'and only once per start');
  const dir = mkdir(); const live = shop();
  const d = await createDurable({ dataDir: dir, imgDir: path.join(dir, 'img'), store, getShared: () => live, flushData: () => true, requireOwner: (q, s, n) => n(), readCredentials: () => null, credentialsAreDefault: () => true });
  d.stop(); docsRead = 0;
  await d.runLossCheck(); await d.status(false);
  ok(docsRead === 0, 'hourly data-loss check and the screen refresh download no documents');
  await d.status(true);
  ok(docsRead > 0, 'a full comparison happens only when the owner asks for it ("Compare with cloud")');
  const wiped = { ...shop(), customers: [], orders: [], gv: 1, sv: 0 };
  const m2 = createMirror({ store }); const r = await m2.sync(wiped, true);
  ok(!r.ok && /customers/.test(m2.status().pausedReason), 'reset protection still works with counts only');
}
console.log('the 12 specialists + manager');
{
  const dir = mkdir(); const live = shop(); const store = new MemoryDurableStore();
  const d = await createDurable({ dataDir: dir, imgDir: path.join(dir, 'img'), store, getShared: () => live, flushData: () => true, requireOwner: (q, s, n) => n(), readCredentials: () => null, credentialsAreDefault: () => true });
  d.stop(); await d.runSync(true); await d.runBackup(); d.runScan();
  let fail421 = false;
  const email = createEmailQueue({ dataDir: dir, getTransport: () => ({ sendMail: async () => { if (fail421) throw Object.assign(new Error('421'), { responseCode: 421 }); return {}; } }), from: () => 'a@b.c' });
  const boot = createBootGuard(dir); boot.markClean(); boot.stop();
  const deps = () => ({ dataDir: dir, counts: () => ({ customers: 3, orders: 0, groups: 1 }), extraChecks: () => d.healthChecks(), email, boot, durableStatus: () => d.status(false) });
  const c = await buildCenter(deps());
  ok(c.agents.length === 12 && c.agents.map((a) => a.id).join() === '1,2,3,4,5,6,7,8,9,10,11,12', 'exactly 12 specialists, numbered 1 to 12');
  ok(c.agents.every((a) => a.name && a.job && a.summary && ['ok', 'warn', 'fail'].includes(a.level)), 'each has a name, a job, a summary and a level');
  ok(c.agents.every((a) => /READ/.test(a.can) && !/delete|credential/i.test(a.can)), 'no specialist is given delete or credential powers');
  ok(c.manager.name === 'Operations Manager' && c.manager.approvalNeeded.some((a) => a.action === 'restore.production') && c.manager.approvalNeeded.some((a) => a.action === 'records.delete'), 'manager lists what needs the owner approval');
  ok(c.manager.level === 'ok' && c.agents.find((a) => a.id === 2).level === 'ok', 'healthy shop: manager OK, backup specialist OK');
  fail421 = true; for (let i = 0; i < 3; i++) email.enqueue({ key: 'k' + i, kind: 'x', to: 'a@b.com', subject: 's', text: 't' }); await email.tick();
  const c2 = await buildCenter(deps());
  ok(c2.agents.find((a) => a.id === 3).level === 'fail' && c2.manager.level === 'fail' && c2.manager.needsAttention.includes('Email Delivery Specialist'), 'e-mail provider down: specialist 3 and the manager show a problem');
  ok(c2.email.recent.every((j) => !/@b\.com/.test(j.to) || j.to.includes('***')), 'addresses are masked in the snapshot');
  live.customers = []; const m = createMirror({ store }); await m.sync(live, true);
  await d.runLossCheck();
  const c3 = await buildCenter(deps());
  ok(c3.agents.find((a) => a.id === 12).level === 'fail' && c3.manager.pendingApprovals.length === 1, 'wiped shop with cloud data: specialist 12 problem + a pending approval for the owner');
  ok(c3.agents.find((a) => a.id === 1).level === 'fail', 'and the Database Guardian says so too');
  ok(!JSON.stringify(c3).match(/ownerPasswordHash|PasskeyHash|"password"|Bearer /), 'the snapshot contains no secrets');
  ok(c3.recovery.some((h) => h.action === 'loss.suspected'), 'the incident is in the recovery history');
}
console.log(); console.log('security counters');
{
  for (let i = 0; i < 16; i++) recordRequest('/api/auth/login', 5, 401);
  for (let i = 0; i < 6; i++) recordRequest('/api/ops/summary', 1, 401);
  for (let i = 0; i < 3; i++) recordRequest('/api/orders/ord-1', 3, 403);
  recordRequest('/api/auth/login', 5, 200); recordRequest('/api/products', 5, 404);
  const s = securitySummary();
  ok(s.last10Min['login-failed'] === 16, 'failed log-ins are counted (successful ones and ordinary 404s are not)', JSON.stringify(s.last10Min));
  ok(s.last10Min['blocked-ops'] === 6 && s.last10Min['forbidden'] === 3, 'refused ops requests and forbidden requests are counted');
  ok(s.alerts.some((a) => /password guessing/.test(a)) && s.alerts.some((a) => /operations pages/.test(a)), 'alerts raised for guessing and for probing the ops pages');
  ok(!JSON.stringify(s.recent).match(/\d+\.\d+\.\d+\.\d+|password|token|@/i) && s.recent.every((e) => Object.keys(e).sort().join() === 'at,kind,route,status'), 'only time, kind, route and status are kept (no IPs, names, tokens)');
  ok(s.recent.length <= 15, 'recent list is capped');
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
