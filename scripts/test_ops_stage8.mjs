// Missing-photo protection tests. Run: node_modules/.bin/tsx scripts/test_ops_stage8.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';
import { createBlobStore, FILE_PART } from '../src/ops/durable/blobStore.ts';
import { MemoryDurableStore } from '../src/ops/durable/memoryStore.ts';
import { createDurable } from '../src/ops/durable/index.ts';

let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };

// a tiny fake of the Firestore calls the blob store uses
const fakeDb = () => { const cols = new Map(); const col = (n) => { if (!cols.has(n)) cols.set(n, new Map()); return cols.get(n); };
  return { cols, collection: (n) => ({
    doc: (id) => ({ set: async (v) => { col(n).set(id, JSON.parse(JSON.stringify(v))); }, get: async () => ({ exists: col(n).has(id), data: () => col(n).get(id) }), delete: async () => { col(n).delete(id); } }),
    where: (f, op, val) => ({ select: () => ({ get: async () => ({ docs: [...col(n).values()].filter((v) => v[f] === val).map((v) => ({ data: () => v })) }) }) })
  }) }; };

console.log('A. photos kept inside Firestore when there is no Storage bucket');
{
  const db = fakeDb(); const b = createBlobStore(db, 'shop_');
  const big = crypto.randomBytes(FILE_PART * 2 + 1234), small = crypto.randomBytes(900);
  await b.putBlob('photos', 'a.jpg', big); await b.putBlob('photos', 'b.png', small);
  ok(db.cols.get('shop__files_photos').size === 4, 'a 1.2 MB photo is split into 3 pieces, a small one is 1 piece');
  ok([...db.cols.get('shop__files_photos').values()].every((v) => Buffer.byteLength(JSON.stringify(v)) < 1_000_000), 'every piece is under the 1 MB document limit');
  ok(Buffer.compare(await b.getBlob('photos', 'a.jpg'), big) === 0, 'the big photo comes back byte-for-byte');
  ok(Buffer.compare(await b.getBlob('photos', 'b.png'), small) === 0, 'the small photo comes back byte-for-byte');
  ok((await b.listBlobs('photos')).sort().join() === 'a.jpg,b.png', 'listing shows each photo once');
  db.cols.get('shop__files_photos').delete(encodeURIComponent('a.jpg') + '~1');
  ok((await b.getBlob('photos', 'a.jpg')) === null, 'a photo with a missing piece is treated as missing, never served half');
  ok((await b.getBlob('photos', 'nope.jpg')) === null, 'unknown photo → null');
  await b.delBlob('photos', 'b.png'); ok((await b.listBlobs('photos')).join() === 'a.jpg', 'delete removes it');
  await b.putBlob('backups', 'ops-backup-20260101-000000.json.gz', small);
  ok((await b.listBlobInfo('backups'))[0].size === 900, 'backup files are kept separately, with size');
}

console.log('B. missing photos are brought back from the cloud');
{
  const store = new MemoryDurableStore(); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's8-')); const img = path.join(dir, 'img');
  const n1 = crypto.randomBytes(20).toString('hex') + '.jpg', n2 = crypto.randomBytes(20).toString('hex') + '.png', n3 = crypto.randomBytes(20).toString('hex') + '.webp';
  const bytes = crypto.randomBytes(5000);
  await store.putFile(n1, bytes); await store.putFile(n2, bytes);
  const live = { gv: 1, sv: 1, ov: 1, customers: [], orders: [], groups: [{ id: 'g', items: [{ id: 'p', imageUrl: '/api/img/' + n1, images: ['/api/img/' + n1, '/api/img/' + n3] }] }], settings: { logoUrl: '/api/img/' + n2 } };
  const d = await createDurable({ dataDir: dir, imgDir: img, store, getShared: () => live, flushData: () => true, requireOwner: (q, s, n) => n(), readCredentials: () => null, credentialsAreDefault: () => true });
  const r = await d.healPhotos();
  ok(r.referenced === 3 && r.missingBefore === 3, 'finds the 3 photos the shop uses (product + logo) are missing on disk');
  ok(r.restored === 2 && fs.existsSync(path.join(img, n1)) && fs.existsSync(path.join(img, n2)), 'the 2 that exist in the cloud (incl. the logo) are put back on disk');
  ok(Buffer.compare(fs.readFileSync(path.join(img, n2)), bytes) === 0, 'restored bytes are identical');
  ok(r.stillMissing === 1 && r.names[0] === n3, 'the 1 that exists nowhere is reported by name');
  const chk = d.healthChecks().find((c) => c.name === 'Photos');
  ok(chk?.level === 'fail' && /1 photo/.test(chk.detail), 'health shows a clear Photos problem');
  ok((await d.fetchPhoto('../../etc/passwd')) === null && (await d.fetchPhoto('x.jpg')) === null, 'only real photo file names are fetched');
  const again = await d.healPhotos(); ok(again.missingBefore === 1, 'a second pass only has the 1 lost photo left');
  await store.putFile(n3, bytes); const third = await d.healPhotos();
  ok(third.stillMissing === 0 && d.healthChecks().find((c) => c.name === 'Photos')?.level === 'ok', 'once it is in the cloud, everything is OK again');
}
console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
