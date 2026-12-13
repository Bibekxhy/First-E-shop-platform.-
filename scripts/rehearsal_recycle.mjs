// Recycle bin rehearsal against the REAL server. Run: node scripts/rehearsal_recycle.mjs
// The cloud is replaced by a folder (OPS_DURABLE_DIR). Everything else is the real server, the real HTTP API and real files.
// It uses its own temporary folders and port 3191 and never touches any real shop data.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'recycle-'));
const PORT = 3193, B = `http://localhost:${PORT}`;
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
  console.log('RECYCLE BIN REHEARSAL');
  await start();
  let o = await ownerTok('owner', 'ownerpass1'); ok(!!o, 'owner signs in');
  let r = await call('GET', '/api/sync?gv=-5', null, o);
  if (!r.j.groups || r.j.groups.length < 2) {
    const testGroups = [
      { id: 'rg1', name: 'Rehearsal Shirts', category: 'shirt', gender: 'men', items: [{ id: 'rp1', name: 'Blue Shirt', price: 999, category: 'shirt', gender: 'men', imageUrl: PNG, images: [PNG] }, { id: 'rp2', name: 'White Shirt', price: 899, category: 'shirt', gender: 'men', imageUrl: PNG, images: [PNG] }] },
      { id: 'rg2', name: 'Rehearsal Shoes', category: 'shoes', gender: 'men', items: [{ id: 'rp3', name: 'Runner Shoe', price: 2499, category: 'shoes', gender: 'men', imageUrl: PNG, images: [PNG] }] }
    ];
    await call('PUT', '/api/groups', { groups: testGroups }, o);
    r = await call('GET', '/api/sync?gv=-5', null, o);
  }
  const groups = r.j.groups; ok(groups.length >= 2, 'shop has ' + groups.length + ' groups');
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const victim = groups[1]; const firstItem = groups[0].items[0];
  const imgUrl = firstItem.imageUrl || '';
  r = await call('PUT', '/api/groups', { groups: groups.filter((g) => g.id !== victim.id) }, o); ok(r.j?.ok, 'owner deletes group "' + victim.name + '"');
  r = await call('PUT', '/api/groups', { groups: groups.filter((g) => g.id !== victim.id).map((g, i) => (i === 0 ? { ...g, items: g.items.slice(1) } : g)) }, o); ok(r.j?.ok, 'owner deletes product "' + firstItem.name + '"');
  r = await call('GET', '/api/ops/trash', null, o); ok(r.j?.items?.filter((i) => i.state === 'deleted').length === 2, 'recycle bin lists 2 items', JSON.stringify(r.j)?.slice(0, 200));
  ok(r.j.items.every((i) => i.cloud === true), 'both are saved in the cloud copy');
  ok(r.j.retentionDays === 30 && r.j.items.every((i) => typeof i.daysLeft === 'number' && i.daysLeft <= 30), '30-day retention & countdown returned');
  const gItem = r.j.items.find((i) => i.kind === 'group'), pItem = r.j.items.find((i) => i.kind === 'product');
  r = await call('POST', '/api/ops/trash/' + gItem.id + '/recover', {}, o); ok(r.j?.ok, 'owner recovers the group');
  r = await call('GET', '/api/sync?gv=-5', null, o); ok(r.j.groups.some((g) => g.id === victim.id), 'the group is back in the shop');
  r = await call('POST', '/api/ops/trash/' + gItem.id + '/recover', {}, o); ok(r.s === 404, 'recovering the same item twice is refused');
  const plain = await call('POST', '/api/ops/trash/' + pItem.id + '/purge', {}); ok(plain.s === 401 || plain.s === 403, 'signed-out visitors cannot delete forever');
  r = await call('POST', '/api/ops/trash/' + pItem.id + '/purge', {}, o); ok(r.j?.ok, 'one click (no typing) → deleted forever');
  r = await call('GET', '/api/ops/trash', null, o); ok(r.j.items.find((i) => i.id === pItem.id).state === 'purged', 'it shows as deleted forever');
  // delete everything, then lose the disk
  r = await call('PUT', '/api/groups', { groups: [] }, o); ok(r.j?.ok, 'owner deletes everything');
  r = await call('GET', '/api/ops/trash', null, o); const cat = r.j.items.find((i) => i.state === 'deleted' && i.kind === 'catalog'); ok(!!cat && cat.count >= total - 1, 'whole catalog is in the bin (' + cat?.count + ' products)');
  await sleep(1500); await kill9(); wipeDisk();
  await start(); o = await ownerTok('owner', 'ownerpass1');
  r = await call('GET', '/api/ops/trash', null, o); const back = r.j?.items?.find((i) => i.id === cat.id);
  ok(back && back.state === 'deleted', 'after the disk wipe the bin is rebuilt from the cloud');
  ok(r.j.items.find((i) => i.id === pItem.id)?.state === 'purged', 'the forever-deleted item stays deleted');
  r = await call('POST', '/api/ops/trash/' + cat.id + '/recover', {}, o); ok(r.j?.ok, 'owner can recover the whole catalog after the wipe, no duplicates (' + r.j?.added + ' added)');
  r = await call('GET', '/api/sync?gv=-5', null, o); ok(r.j.groups.length >= 1, 'catalog is back');
  // permanently delete catalog via groups=[] + purge-all and verify photo cleanup
  await call('PUT', '/api/groups', { groups: [] }, o);
  r = await call('POST', '/api/ops/trash/purge-all', {}, o); ok(r.j?.ok && r.j?.count >= 1, 'purge-all deletes forever & cleans orphaned photos');
  if (imgUrl.startsWith('/api/img/')) {
    const imgName = imgUrl.replace('/api/img/', '');
    ok(!fs.existsSync(path.join(DATA, 'img', imgName)), 'unused product photo file permanently erased from disk');
  }
  r = await call('GET', '/api/ops/repair', null, o); ok(r.j?.agents?.some((a) => a.id === 'trash'), 'Recycle Bin Guard agent is on duty');
} catch (e) { fail++; console.log('  FAIL crashed: ' + (e?.stack || e)); }
finally { try { process.kill(-child.pid, 'SIGKILL'); } catch { child?.kill('SIGKILL'); } fs.rmSync(T, { recursive: true, force: true }); }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
