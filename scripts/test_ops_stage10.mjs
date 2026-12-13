// Recycle bin tests. Run: node_modules/.bin/tsx scripts/test_ops_stage10.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { diffDeleted, catalogEntry, applyRecovery, createTrash, trashPhotoNames } from '../src/ops/trash.ts';
import { createRepairHub } from '../src/ops/repair.ts';
import { buildRepairAgents } from '../src/ops/repairAgents.ts';
let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const H = 'a'.repeat(40);
const G = () => [
  { id: 'g1', name: 'Shirts', items: [{ id: 'p1', name: 'Blue Shirt', images: ['/api/img/' + H + '.jpg'] }, { id: 'p2', name: 'Red Shirt' }] },
  { id: 'g2', name: 'Shoes', items: [{ id: 'p3', name: 'Sneaker' }] },
  { id: 'g3', name: 'Caps', items: [{ id: 'p4', name: 'Cap' }] }
];
console.log('A. what counts as deleted');
{
  let d = diffDeleted(G(), G().filter((g) => g.id !== 'g2'), 'owner');
  ok(d.length === 1 && d[0].kind === 'group' && d[0].name === 'Shoes', 'one group removed → one "group" entry');
  const g = G(); g[0].items = g[0].items.filter((i) => i.id !== 'p2');
  d = diffDeleted(G(), g, 'owner'); ok(d.length === 1 && d[0].kind === 'product' && d[0].name === 'Red Shirt', 'one product removed from a group → one "product" entry');
  d = diffDeleted(G(), [], 'owner'); ok(d.length === 1 && d[0].kind === 'catalog' && d[0].count === 4, 'everything removed → one "catalog" entry with 4 products');
  ok(diffDeleted(G(), G(), 'owner').length === 0, 'an ordinary save deletes nothing → no entries');
  const edited = G(); edited[0].name = 'Tees'; edited[0].items[0].price = 5; ok(diffDeleted(G(), edited, 'owner').length === 0, 'editing a name or price is not a deletion');
  ok(diffDeleted(null, G(), 'owner').length === 0, 'first save (no old catalog) → nothing');
  ok(trashPhotoNames(diffDeleted(G(), [], 'o')).has(H + '.jpg'), 'photos of deleted products are known (kept on disk)');
}
console.log('B. recover');
{
  const e = diffDeleted(G(), G().filter((g) => g.id !== 'g2'), 'o')[0];
  const now = G().filter((g) => g.id !== 'g2');
  const r = applyRecovery(now, e); ok(r.groups.length === 3 && r.added === 1, 'a deleted group comes back');
  const again = applyRecovery(r.groups, e); ok(again.groups.length === 3 && again.added === 0, 'recovering twice never makes duplicates');
  const g = G(); g[0].items = g[0].items.filter((i) => i.id !== 'p2'); const pe = diffDeleted(G(), g, 'o')[0];
  const back = applyRecovery(g, pe); ok(back.groups[0].items.length === 2, 'a deleted product goes back into its group');
  const gone = applyRecovery([], pe); ok(gone.groups.length === 1 && gone.groups[0].items[0].id === 'p2', 'if its group is gone too, the group is re-created with that product');
  const cat = applyRecovery([{ id: 'new', name: 'New', items: [{ id: 'n1' }] }], catalogEntry(G(), 'o')); ok(cat.groups.length === 4, 'a deleted catalog is added back next to what the owner has now (nothing overwritten)');
}
console.log('C. bin + cloud');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's10-')); const f = path.join(dir, 'trash.json');
  const cloudDocs = new Map(); let down = false;
  const cloud = { put: async (e) => { if (down) throw new Error('offline'); cloudDocs.set(e.id, JSON.parse(JSON.stringify(e))); }, list: async () => { if (down) throw new Error('offline'); return [...cloudDocs.values()]; }, count: async () => cloudDocs.size };
  const t = createTrash(f, () => cloud);
  await t.add(diffDeleted(G(), G().filter((g) => g.id !== 'g2'), 'owner'));
  ok(fs.existsSync(f) && cloudDocs.size === 1 && t.unsynced() === 0, 'saved on disk and in the cloud at once');
  down = true; await t.add(diffDeleted(G(), G().filter((g) => g.id !== 'g3'), 'owner'));
  ok(t.all().length === 2 && t.unsynced() === 1, 'cloud offline: still saved locally, flagged "not in the cloud yet"');
  down = false; const s = await t.sync(); ok(s.pushed === 1 && t.unsynced() === 0 && cloudDocs.size === 2, 'the guard sends it up when the cloud is back');
  fs.rmSync(f); const t2 = createTrash(f, () => cloud); ok(t2.all().length === 0, 'disk wiped: local bin is empty');
  const s2 = await t2.sync(); ok(s2.adopted === 2 && t2.all().length === 2 && t2.all()[0].payload, 'bin comes back from the cloud with full content');
  const e = t2.get(t2.all()[0].id); await t2.markRecovered(e); ok(cloudDocs.get(e.id).state === 'recovered', 'recovered state is saved in the cloud too');
  const e2 = t2.all().find((x) => x.state === 'deleted'); await t2.purge(e2);
  ok(cloudDocs.get(e2.id).state === 'purged' && cloudDocs.get(e2.id).payload === null && !JSON.stringify(cloudDocs.get(e2.id)).includes('"items"'), 'delete forever erases the content here AND in the cloud');
  ok(t2.summary().every((x) => !('payload' in x)), 'the list sent to the screen carries no heavy data');
  const t3 = createTrash(f, () => cloud); fs.rmSync(f); const t4 = createTrash(f, () => cloud); await t4.sync();
  ok(t4.all().find((x) => x.id === e2.id).state === 'purged' && t4.all().find((x) => x.id === e2.id).payload === null, 'a forever-deleted item does not come back after a wipe');
}
console.log('D. guard agent');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's10d-')); const cloudDocs = new Map(); let down = true;
  const cloud = { put: async (e) => { if (down) throw new Error('x'); cloudDocs.set(e.id, e); }, list: async () => [...cloudDocs.values()], count: async () => cloudDocs.size };
  const t = createTrash(path.join(dir, 't.json'), () => cloud);
  await t.add(diffDeleted(G(), [], 'o'));
  let tm = 1e6; const hub = createRepairHub({ jobsOk: () => true, now: () => tm, agents: buildRepairAgents({ dataDir: dir, imgDir: dir, getShared: () => ({}), flushData: () => true, email: { status: () => ({ counts: {}, provider: { state: 'ok' } }), retryAllFailed: () => 0 }, credentialsFileMissing: () => false, rewriteCredentials: () => {}, durable: () => ({ trashCloud: cloud }), trash: t }) });
  tm += 100000; await hub.run('trash'); ok(hub.status().agents.find((a) => a.id === 'trash').state === 'problem', 'cloud down: guard reports the unsaved item');
  down = false; tm += 100000; await hub.run('trash'); ok(hub.status().agents.find((a) => a.id === 'trash').state === 'ok' && cloudDocs.size === 1, 'cloud back: guard saves it');
}
console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
