// Full rehearsal of "the host wiped the disk" against the REAL server process. Run: node scripts/rehearsal_wipe_restore.mjs
// The cloud is replaced by a folder (OPS_DURABLE_DIR). Everything else is the real server, the real HTTP API and real files.
// It uses its own temporary folders and port 3191 and never touches any real shop data.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';
import { signup, ensureCatalog } from './lib/rehearsal_signup.mjs';

process.env.OPS_REPAIR_AGENTS = 'off'; // the repair agents would fix the wipe by themselves within a minute; PHASE 7 below shows that on purpose
process.env.OPS_SENTINEL = 'off'; // this rehearsal shows the loss itself and the manual restore; the sentinel has its own rehearsal
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'rehearsal-'));
const PORT = 3191, B = `http://localhost:${PORT}`;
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
  console.log('PHASE 1: build a shop with real data');
  await start();
  let o = await ownerTok('owner', 'ownerpass1'); ok(!!o, 'owner signs in');
  let r = await call('POST', '/api/auth/send-verification-code', { purpose: 'change_owner_credentials' }, o);
  r = await call('POST', '/api/auth/credentials/owner', { ownerId: 'bibek', ownerPassword: 'newpass99', code: r.j?.devCode }, o); ok(r.j?.ok, 'owner changes username + password', JSON.stringify(r.j));
  o = await ownerTok('bibek', 'newpass99'); ok(!!o, 'owner signs in with the NEW credentials');
  r = await call('PUT', '/api/settings', { settings: { shopName: 'Rehearsal Shop', facebookUrl: 'https://facebook.com/rehearsal' } }, o); ok(r.s === 200, 'owner edits settings');
  r = await ensureCatalog(call, o); const groups = r.j.groups; const item = groups[0].items[0];
  const edited = groups.map((g, i) => (i === 0 ? { ...g, name: 'REHEARSAL CATALOG', items: g.items.map((x, k) => (k === 0 ? { ...x, images: [PNG, ...(x.images || [])] } : x)) } : g));
  r = await call('PUT', '/api/groups', { groups: edited }, o); ok(r.j?.ok, 'owner edits the catalog (with a photo)');
  const custs = [];
  for (let i = 1; i <= 4; i++) { const x = await signup(call, { name: 'Customer ' + i, phone: '98000000' + String(i).padStart(2, '0'), district: 'Kathmandu', municipality: 'KMC', wardNo: String(i), place: 'Area ' + i }); custs.push({ tok: x.j.token, num: x.j.customer?.customerNumber || x.j.profile?.customerNumber, phone: '98000000' + String(i).padStart(2, '0') }); }
  ok(custs.every((c) => c.tok), '4 customers register');
  for (let i = 0; i < 3; i++) { const c = custs[i]; const x = await call('POST', '/api/orders', { orders: [{ id: 'ord-reh' + i, orderNumber: 0, customerNumber: c.num, customerName: 'Customer ' + (i + 1), phone: c.phone, district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A', items: [{ productId: item.id, name: item.name, imageUrl: '', price: item.price, quantity: 1 + i, selectedSize: 'M' }], totalPrice: item.price * (1 + i), status: 'pending', createdAt: new Date().toISOString() }] }, c.tok); ok(x.j?.ok, 'customer ' + (i + 1) + ' places an order'); }
  r = await call('GET', '/api/owner/backup', null, o); ok(r.j.counts.customers === 4 && r.j.counts.orders === 3, '4 customers and 3 orders stored', JSON.stringify(r.j.counts));
  r = await call('POST', '/api/ops/mirror/sync', {}, o); ok(r.j?.ok, 'cloud copy synced', JSON.stringify(r.j));
  r = await call('POST', '/api/ops/backup/run', {}, o); ok(r.j?.verified && r.j?.savedToCloud, 'backup made, test-restored, saved to the cloud');
  const backupName = r.j.name;
  r = await call('GET', '/api/ops/durable?compare=1', null, o); ok(r.j.durable.comparison.inSync && r.j.durable.comparison.customers.cloud === 4, 'compare: cloud has everything');
  ok(fs.readdirSync(path.join(CLOUD, 'photos')).length === 1, 'the product photo is in the cloud');
  const cloudBefore = treeHash(path.join(CLOUD, 'docs'));
  await kill9();

  console.log('\nPHASE 2: the host wipes the disk (data folder AND the password copy are gone), the server restarts');
  wipeDisk(); ok(!fs.existsSync(DATA), 'disk wiped');
  await start();
  r = await call('POST', '/api/customers/login', { identifier: custs[0].phone, pin: '4827' }); ok(r.j?.ok === false || r.s >= 400, 'customers now get "account not found" (the original problem)');
  ok(!(await ownerTok('bibek', 'newpass99')), 'the changed owner password is gone (back to default)');
  o = await ownerTok('owner', 'ownerpass1');
  console.log('   waiting ~50 s for the start-up checks to run...'); await sleep(50_000);
  r = await call('GET', '/api/ops/health', null, o); const chk = (n) => r.j.checks.find((c) => c.name === n);
  // diagnostics, one short line each (the CI log only shows the first lines of a failing rehearsal)
  console.log('   PHASE-DBG not-ok checks: ' + (r.j.checks || []).filter((c) => c.level !== 'ok').map((c) => c.name + '=' + c.level).join(' ; '));
  console.log('   PHASE-DBG shop data: ' + ((r.j.checks || []).find((c) => c.name === 'Shop data loaded')?.detail || '?').slice(0, 80));
  try { const hf = path.join(DATA, 'ops', 'recovery-history.jsonl'); console.log('   PHASE-DBG history: ' + (fs.existsSync(hf) ? fs.readFileSync(hf, 'utf8').trim().split('\n').map((l) => { try { const e = JSON.parse(l); return (e.action || '?') + '(' + (e.by || '') + ')'; } catch { return '?'; } }).join(' ') : 'none')); } catch (e) { console.log('   PHASE-DBG history error ' + e.message); }
  ok(chk('Possible data loss')?.level === 'fail', 'health says: POSSIBLE DATA LOSS', JSON.stringify(chk('Possible data loss')));
  ok(chk('Cloud copy')?.level === 'fail' && /PAUSED/.test(chk('Cloud copy')?.detail || ''), 'cloud sync is PAUSED to protect the cloud copy');
  ok(treeHash(path.join(CLOUD, 'docs')) === cloudBefore, 'THE CLOUD COPY IS BYTE-FOR-BYTE UNCHANGED (the empty shop did not overwrite it)');
  r = await call('GET', '/api/ops/center', null, o); ok(r.j.manager.level === 'fail' && r.j.manager.pendingApprovals.length === 1, 'Operations Center: manager shows a problem and a pending approval');
  ok(r.j.agents.find((a) => a.id === 12).level === 'fail', 'specialist 12 (Incident Recovery) reports the problem');

  console.log('\nPHASE 3: restore, with the owner\'s typed approval');
  // (the typed RESTORE word was replaced by a click-to-confirm in the Operations Center; the route itself is owner-only)
  r = await call('POST', '/api/ops/restore/approve', {}); ok(r.s === 401 || r.s === 403, 'without the owner\'s sign-in a restore is refused (' + r.s + ')');
  r = await call('GET', '/api/ops/restore/preview'); ok(r.s === 401 || r.s === 403, 'and so is the preview (' + r.s + ')');
  r = await call('POST', '/api/ops/restore/approve', { confirm: 'RESTORE' }); ok(r.s === 401, 'no owner sign-in: refused');
  r = await call('GET', '/api/ops/restore/preview', null, o); ok(r.j.willAddCustomers === 4 && r.j.willAddOrders === 3 && r.j.catalogReplaceable && r.j.settingsReplaceable && r.j.credentialsRestorable, 'preview: 4 customers, 3 orders, catalog, settings, passwords', JSON.stringify(r.j));
  ok((await call('GET', '/api/owner/backup', null, o)).j.counts.customers === 0, 'preview changed nothing');
  r = await call('POST', '/api/ops/restore/approve', { confirm: 'RESTORE', includeCatalog: true, includeCredentials: true }, o);
  ok(r.j?.ok && r.j.customersAdded === 4 && r.j.ordersAdded === 3 && r.j.catalogRestored && r.j.settingsRestored && r.j.credentialsRestored && r.j.photosRestored === 1, 'RESTORE done', JSON.stringify(r.j));
  r = await call('POST', '/api/customers/login', { identifier: custs[0].phone, pin: '4827' }); ok(r.j?.ok && r.j.token, 'customer 1 can log in again (same phone)');
  const ct = r.j.token; r = await call('GET', '/api/sync?gv=-5', null, ct); ok(r.j.orders.some((x) => x.id === 'ord-reh0'), 'customer 1 sees their order again');
  ok(r.j.groups[0].name === 'REHEARSAL CATALOG' && r.j.settings.shopName === 'Rehearsal Shop' && r.j.settings.facebookUrl === 'https://facebook.com/rehearsal', 'custom catalog and settings are back');
  const imgUrl = r.j.groups[0].items[0].images.find((x) => String(x).startsWith('/api/img/')); const ir = await fetch(B + imgUrl); ok(ir.ok && ir.headers.get('content-type')?.startsWith('image/'), 'the product photo is served again');
  ok(!!(await ownerTok('bibek', 'newpass99')) && !(await ownerTok('owner', 'ownerpass1')), 'owner can use the CHANGED username + password again; the default no longer works');
  o = await ownerTok('bibek', 'newpass99');
  r = await call('POST', '/api/ops/restore/approve', { confirm: 'RESTORE', includeCatalog: true, includeCredentials: true }, o); ok(r.j?.ok && r.j.customersAdded === 0 && r.j.ordersAdded === 0, 'restoring a second time adds nothing (no duplicates)');
  r = await call('GET', '/api/owner/backup', null, o); ok(r.j.counts.customers === 4 && r.j.counts.orders === 3, 'exactly 4 customers and 3 orders', JSON.stringify(r.j.counts));
  r = await call('POST', '/api/ops/data-check', {}, o); ok(r.j.counts.error === 0, 'data check: no errors');
  r = await call('POST', '/api/ops/mirror/sync', {}, o); ok(r.j?.ok, 'cloud sync is running again after the restore', JSON.stringify(r.j));
  r = await call('GET', '/api/ops/durable', null, o); ok(r.j.recovery.some((h) => h.action === 'restore.production') && r.j.recovery.some((h) => h.action === 'loss.suspected'), 'the incident and the restore are in the recovery history');
  await kill9();

  console.log('\nPHASE 4: wipe again, this time with OPS_AUTO_RESTORE_EMPTY=true');
  wipeDisk(); await start({ OPS_AUTO_RESTORE_EMPTY: 'true' });
  console.log('   waiting ~50 s...'); await sleep(50_000);
  o = await ownerTok('bibek', 'newpass99'); ok(!!o, 'owner password came back by itself');
  r = await call('GET', '/api/owner/backup', null, o); ok(r.j.counts.customers === 4 && r.j.counts.orders === 3, 'customers and orders came back by themselves', JSON.stringify(r.j.counts));
  r = await call('GET', '/api/ops/durable', null, o); ok(r.j.recovery.some((h) => /auto-restore/.test(h.by + h.action)), 'history says it was an automatic restore');
  await kill9();

  console.log('\nPHASE 5: the cloud records are damaged, but a backup file survives');
  wipeDisk(); fs.rmSync(path.join(CLOUD, 'docs'), { recursive: true, force: true });
  await start({ OPS_AUTO_RESTORE_EMPTY: 'false' }); o = await ownerTok('owner', 'ownerpass1');
  r = await call('GET', '/api/ops/restore/preview?backup=' + backupName, null, o); ok(r.j.ok && r.j.willAddCustomers === 4 && r.j.willAddOrders === 3, 'preview from the backup file', JSON.stringify(r.j));
  r = await call('GET', '/api/ops/restore/preview?backup=../../etc/passwd', null, o); ok(r.j.ok === false, 'a path-style backup name is refused');
  r = await call('POST', '/api/ops/restore/approve', { confirm: 'RESTORE', backup: backupName, includeCatalog: true, includeCredentials: true }, o); ok(r.j?.ok && r.j.customersAdded === 4 && r.j.ordersAdded === 3 && r.j.catalogRestored, 'restored from the backup file', JSON.stringify(r.j));
  r = await call('POST', '/api/customers/login', { identifier: custs[1].phone, pin: '4827' }); ok(r.j?.ok, 'customers can log in again');
  const bad = path.join(CLOUD, 'backups', backupName); const buf = fs.readFileSync(bad); buf[buf.length - 20] ^= 0xff; fs.writeFileSync(bad, buf);
  const dl = path.join(DATA, 'backups', 'ops'); if (fs.existsSync(dl)) for (const n of fs.readdirSync(dl)) fs.rmSync(path.join(dl, n));
  r = await call('POST', '/api/ops/restore/approve', { confirm: 'RESTORE', backup: backupName }, o); ok(r.j?.ok === false && /cannot be used|could not be found/.test(r.j.error), 'a damaged backup file is refused, nothing changes', JSON.stringify(r.j));

  console.log('\nPHASE 6: only the PHOTO files vanish from the disk (the logo / product photo problem)');
  await kill9(); // (without this the previous server keeps answering on the port and the next start is a silent no-op)
  await start({ OPS_AUTO_RESTORE_EMPTY: 'true' });
  o = await ownerTok('bibek', 'newpass99');
  r = await call('GET', '/api/sync?gv=-5', null, o); const url2 = r.j.groups[0].items[0].images.find((x) => String(x).startsWith('/api/img/'));
  const imgDir = path.join(DATA, 'img'); for (const n of fs.readdirSync(imgDir)) fs.rmSync(path.join(imgDir, n));
  ok(fs.readdirSync(imgDir).length === 0, 'photo files deleted from the disk');
  const back = await fetch(B + url2); ok(back.ok && back.headers.get('content-type')?.startsWith('image/'), 'opening the photo fetches it back from the cloud by itself');
  ok(fs.readdirSync(imgDir).length === 1, 'and it is stored on the disk again');
  for (const n of fs.readdirSync(imgDir)) fs.rmSync(path.join(imgDir, n));
  console.log('   waiting ~20 s for the photo self-check...'); await sleep(20_000);
  ok(fs.readdirSync(imgDir).length === 1, 'the hourly self-check also puts missing photos back');
  r = await call('GET', '/api/ops/health', null, o); ok(r.j.checks.find((c) => c.name === 'Photos')?.level === 'ok', 'health: Photos OK');
  await kill9();

  console.log('\nPHASE 7: the repair agents ON (the real setting): a wipe repairs itself without anyone pressing a button');
  wipeDisk(); await start({ OPS_REPAIR_AGENTS: 'on', OPS_AUTO_RESTORE_EMPTY: 'false' });
  let back7 = null; const t7 = Date.now();
  for (let i = 0; i < 40 && !back7; i++) { await sleep(3000); const ow = await ownerTok('bibek', 'newpass99'); if (ow) { const c = (await call('GET', '/api/owner/backup', null, ow)).j?.counts; if (c?.customers === 4 && c?.orders === 3) back7 = c; } }
  ok(!!back7, 'customers, orders and the owner login came back by themselves after ' + Math.round((Date.now() - t7) / 1000) + ' s', JSON.stringify(back7));
  try { const hf = path.join(DATA, 'ops', 'recovery-history.jsonl'); const acts = fs.readFileSync(hf, 'utf8').trim().split('\n').map((l) => { try { return JSON.parse(l); } catch { return {}; } }); ok(acts.some((e) => e.action === 'mirror.reconcile'), 'history records the automatic repair'); ok(acts.some((e) => e.action === 'backup.create'), 'a safety backup was taken before the repair'); } catch (e) { ok(false, 'history readable', e.message); }
  r = await call('POST', '/api/customers/login', { identifier: custs[2].phone, pin: '4827' }); ok(r.j?.ok && r.j.token, 'a customer can sign in again');
  await kill9();
} catch (e) { fail++; console.log('  CRASH ' + (e?.stack || e)); }
finally { await kill9(); fs.rmSync(T, { recursive: true, force: true }); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
