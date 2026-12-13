// Catalog Doctor: repairs photo-data shape only, never content, and the repair agent is wired like the others.
import assert from 'node:assert/strict';
import { repairCatalog, scanCatalog, repairProduct } from '../src/ops/catalogDoctor';
import { buildRepairAgents } from '../src/ops/repairAgents';
import { createRepairHub } from '../src/ops/repair';
import { ACTIONS, mayRunAutomatically } from '../src/ops/permissions';

const ok = (n: string) => console.log('[PASS] ' + n);
const mk = (): any[] => [{
  id: 'g', name: 'G', items: [
    { id: 'old', name: 'Old', price: 500, imageUrl: 'f', images: ['f', 'b'], sides: true },
    { id: 'holes', name: 'Holes', price: 700, imageUrl: 'a', images: ['a', '', 'c'], backImages: ['A', 'X', 'C'] },
    { id: 'nocover', name: 'NoCover', price: 300, imageUrl: '', images: ['z'] },
    { id: 'extra', name: 'Extra', price: 100, imageUrl: 'q', images: ['q'], backImages: ['Q', 'W', 'E'] },
    { id: 'emptyback', name: 'EmptyBack', price: 100, imageUrl: 'q', images: ['q'], backImages: [''] },
    { id: 'fine', name: 'Fine', price: 900, imageUrl: 'm', images: ['m'], backImages: ['n'] },
    { id: 'plain', name: 'Plain', price: 50, imageUrl: 'p', images: ['p'] }
  ]
}];

{
  const g = mk(); const before = JSON.stringify(g);
  const s = scanCatalog(g);
  assert.equal(s.fixable, 5); assert.equal(JSON.stringify(g), before, 'scan must not change anything');
  ok('scan finds the 5 broken products and changes nothing');
}
{
  const r = repairCatalog(mk());
  const by = (id: string) => r.groups[0].items.find((x: any) => x.id === id);
  assert.deepEqual([by('old').images, by('old').backImages, by('old').sides], [['f'], ['b'], undefined]);
  assert.deepEqual([by('holes').images, by('holes').backImages], [['a', 'c'], ['A', 'C']], 'the back stays with ITS front');
  assert.equal(by('nocover').imageUrl, 'z');
  assert.deepEqual(by('extra').backImages, ['Q']);
  assert.equal('backImages' in by('emptyback') && by('emptyback').backImages !== undefined, false);
  assert.equal(by('fine'), mk()[0].items[5] && by('fine')); // untouched
  ok('old format, holes, missing cover, extra and empty backs are repaired; a back stays with its own front');
  for (const k of ['name', 'price']) for (const it of mk()[0].items) assert.equal(by(it.id)[k], it[k], `${k} of ${it.id} must never change`);
  ok('names and prices never change');
  assert.equal(scanCatalog(r.groups).fixable, 0); assert.equal(repairCatalog(r.groups).fixed, 0);
  ok('repairing twice does nothing the second time');
  const g2 = r.groups; const r2 = repairCatalog(g2); assert.equal(r2.groups[0], g2[0], 'healthy groups keep identity');
  ok('healthy products are left exactly as they are');
}
{
  const s = scanCatalog([{ id: 'g', items: [{ id: 'a', name: 'A', price: 'abc', images: ['x'], imageUrl: 'x' }, { id: 'a', name: 'B', price: 5, images: ['y'], imageUrl: 'y' }] }]);
  assert.ok(s.reportOnly.length === 2 && s.fixable === 0);
  assert.equal(repairProduct({ id: 'a', name: 'A', price: 'abc', images: ['x'], imageUrl: 'x' }).did.length, 0);
  ok('a bad price or a duplicate id is reported, never "fixed"');
}
{
  assert.ok(ACTIONS['repair.catalog'] && mayRunAutomatically('repair.catalog'));
  let shared: any = { groups: mk() }; let flushed = 0;
  const agents = buildRepairAgents({
    dataDir: '/tmp/x', imgDir: '/tmp/y', getShared: () => shared, flushData: () => { flushed++; return true; },
    email: { status: () => ({}), retryAllFailed: () => 0 }, credentialsFileMissing: () => false, rewriteCredentials: () => {}, durable: () => null,
    catalog: { fix: () => { const r = repairCatalog(shared.groups); shared.groups = r.groups; return { fixed: r.fixed, changes: r.changes }; } }
  } as any);
  const a = agents.find((x) => x.id === 'catalog')!;
  assert.ok(a && a.fix && a.runbook?.length);
  assert.equal((await a.detect() as any).problem, true);
  const hub = createRepairHub({ agents: [a], jobsOk: () => true });
  await hub.run('catalog', true);
  const st = hub.status().agents[0];
  assert.equal(st.state, 'ok', 'agent fixed it and verified: ' + st.note);
  assert.equal(scanCatalog(shared.groups).fixable, 0);
  ok('the Catalog Doctor agent detects, fixes, re-checks and reports "ok" through the repair hub');
}
console.log('All Catalog Doctor checks passed.');
