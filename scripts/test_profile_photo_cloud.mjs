// Customer profile photos survive a wipe: they are copied to the cloud copy, come back after a wipe, and a removed photo stays removed.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { MemoryDurableStore } from '../src/ops/durable/memoryStore.ts';
import { createProfilePhotoCloud, parseName } from '../src/ops/durable/profilePhotos.ts';
import { createProfilePhotoStore } from '../src/server/profilePhotos.ts';
let f = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) f++; };
const png = (n) => Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), Buffer.alloc(n, 65)]);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ppc-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

ok(JSON.stringify(parseName('profile-C-1042-1700000000000.bin')) === '{"id":"C-1042","v":1700000000000}', 'a cloud file name is read back into account and version');
ok(parseName('abcdef.jpg') === null && parseName('profile-x.bin') === null && parseName('profile-../etc-1.bin') === null, 'other file names are ignored');

{ // the store: space limit and restore
  const s = createProfilePhotoStore(tmp(), { maxTotalBytes: 500 });
  ok(s.save('C1', png(100)).ok === true, 'a photo is saved');
  const r2 = s.save('C2', png(400));
  ok(r2.ok === false && r2.full === true, 'a photo that would pass the shop-wide space limit is refused');
  ok(s.save('C1', png(300)).ok === true, 'replacing your own photo frees its old space first');
  ok(s.list().length === 1 && s.totalBytes() > 300, 'the list and the total reflect it');
  const v = s.version('C1');
  ok(s.restore('C1', v, png(10)) === false, 'restore never replaces a photo that is the same or newer');
  ok(s.restore('C9', 5, Buffer.from('not a picture at all')) === false, 'restore refuses something that is not a picture');
}
{ // push, wipe, heal
  const store = new MemoryDurableStore();
  const dirA = tmp(); const A = createProfilePhotoStore(dirA);
  const cloudA = createProfilePhotoCloud({ store, photos: A });
  const first = png(200); A.save('C1', first); A.save('C2', png(300));
  ok((await cloudA.pushOne('C1')).ok && [...store.files.keys()].some((n) => n.startsWith('profile-C1-')), 'a photo is copied to the cloud');
  ok((await cloudA.pushAll()) === 1 && [...store.files.keys()].filter((n) => n.startsWith('profile-')).length === 2, 'pushAll copies the ones the cloud does not have yet (and only those)');
  await sleep(5); A.save('C1', png(250)); await cloudA.pushOne('C1');
  ok([...store.files.keys()].filter((n) => n.startsWith('profile-C1-')).length === 1, 'a new photo replaces the old one in the cloud (no pile-up)');
  const newest = A.read('C1').bytes;
  // the server is wiped: a new empty folder, same cloud
  const dirB = tmp(); const B = createProfilePhotoStore(dirB);
  const cloudB = createProfilePhotoCloud({ store, photos: B });
  ok(B.version('C1') === 0, 'after the wipe the server has no photo');
  ok(await cloudB.fetchOne('C1') === true && B.read('C1').bytes.equals(newest), 'one photo is brought back when asked for (the newest version, byte for byte)');
  const h = await cloudB.heal();
  ok(h.inCloud === 2 && h.restored === 1 && B.list().length === 2, 'heal brings back the rest and skips what is already here');
  ok((await cloudB.heal()).restored === 0, 'a second heal changes nothing');
  // the customer removes their photo
  A.remove('C2'); await cloudA.removed('C2');
  const dirC = tmp(); const C = createProfilePhotoStore(dirC); const cloudC = createProfilePhotoCloud({ store, photos: C });
  await cloudC.heal();
  ok(C.version('C2') === 0 && C.version('C1') > 0, 'a removed photo does not come back after a wipe; the others do');
}
{ // the cloud is down: nothing throws
  const store = new MemoryDurableStore(); const P = createProfilePhotoStore(tmp()); P.save('C1', png(50));
  const c = createProfilePhotoCloud({ store, photos: P, log: () => {} });
  store.failNext = 50;
  const a = await c.pushOne('C1'); const b = await c.fetchOne('C1'); const h = await c.heal(); await c.removed('C1');
  ok(a.ok === false && b === false && h.restored === 0, 'cloud down: nothing throws, the answers say it did not work');
}
console.log(f ? 'FAILED' : 'all passed'); process.exit(f ? 1 : 0);
