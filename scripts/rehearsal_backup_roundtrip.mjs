// Real server: backup carries front+back photos and the sales history, and restoring puts them back
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-'));
const PORT = 3197, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', Origin: B, ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
const env = { ...process.env, DATA_DIR: path.join(T, 'data'), CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'), OPS_DURABLE_DIR: path.join(T, 'cloud'), PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off', OPS_NIGHTLY: 'off', ORDER_GAP_SECONDS: '0' };
let child;
const start = async () => { child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env, stdio: 'ignore', detached: true }); for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) return; } catch {} await sleep(500); } };
const stop = async () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} await sleep(800); };
import { catalogChecksum } from '../src/utils/shopBackup.ts';
import { signup } from './lib/rehearsal_signup.mjs';
const fake = (c) => 'data:image/png;base64,' + Buffer.from(c.repeat(3000)).toString('base64'); // bigger than 2000 chars, like a real photo
const PNG1 = fake('A');
const PNG2 = fake('B');
try {
  await start();
  const o = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j.token;
  const reg = await signup(call, { name: 'Customer 1', phone: '9800000001', district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' });
  const tok = reg.j.token;
  // 1. a single product with front + back saved by the owner
  const grp = { id: 'g-single', name: 'Single', category: 'men', gender: 'men', defaultPrice: 700, items: [{ id: 'p-fb', name: 'Front Back Tee', price: 700, imageUrl: PNG1, images: [PNG1], backImages: [PNG2], category: 'men', gender: 'men', availableSizes: ['M'] }] };
  const put = await call('PUT', '/api/groups', { groups: [grp] }, o);
  ok(put.j?.ok !== false, 'owner saved a single product with front and back');
  const live = (await call('GET', '/api/sync?gv=-5', null, tok)).j.groups.find((g) => g.id === 'g-single');
  const li = live?.items?.[0];
  ok(li?.backImages?.length === 1 && /^\/api\/img\//.test(li.backImages[0]), 'customer sees the back photo as a photo link (' + li?.backImages + ')');
  // 2. server backup file has the sales history + the back photo
  await call('POST', '/api/orders', { orders: [{ id: 'x1', customerNumber: reg.j.customer.customerNumber, items: [{ productId: 'p-fb', name: 'Front Back Tee', price: 700, quantity: 1 }], status: 'pending' }] }, tok);
  await call('POST', '/api/orders', { orders: [{ id: 'x1', status: 'accepted' }] }, o); await call('POST', '/api/orders', { orders: [{ id: 'x1', status: 'completed' }] }, o);
  const bk = (await call('GET', '/api/owner/backup', null, o)).j;
  ok(bk?.kind === 'shop-backup' && Array.isArray(bk.salesLedger) && bk.salesLedger.some((s) => s.id === 'x1'), 'server backup contains the sales history');
  ok(bk?.groups?.find((g) => g.id === 'g-single')?.items?.[0]?.backImages?.length === 1, 'server backup contains the back photo');
  // 3. restore a product backup file (client format) that has the back photo embedded
  const restoreGroups = [{ ...grp, id: 'g-restored', items: [{ ...grp.items[0], id: 'p-fb2', name: 'Restored Tee' }] }];
  const begin = (await call('POST', '/api/restore/begin', {}, o)).j;
  await call('POST', '/api/restore/chunk', { id: begin.id, seq: 0, groups: restoreGroups }, o);
  const com = await call('POST', '/api/restore/commit', { id: begin.id, checksum: catalogChecksum(restoreGroups) }, o);
  ok(com.j?.ok, 'restore accepted');
  const back = (await call('GET', '/api/sync?gv=-5', null, tok)).j.groups.find((g) => g.id === 'g-restored')?.items?.[0];
  ok(back?.backImages?.length === 1 && /^\/api\/img\//.test(back.backImages[0]), 'after restore the back photo is there (' + back?.backImages + ')');
  ok(back?.images?.length === 1 && back.images[0] !== back.backImages[0], 'front and back stay two different photos');
  // 4. restoring a customers/orders backup brings back missing sales lines once, never duplicates
  const file = { kind: 'shop-backup', version: 2, customers: [], orders: [], salesLedger: [{ id: 'old-sale', amount: 1234, at: new Date().toISOString() }, { id: 'x1', amount: 1, at: new Date().toISOString() }] };
  const r1 = (await call('POST', '/api/owner/backup/restore-people', { backup: file }, o)).j;
  ok(r1?.ok && r1.salesAdded === 1, 'missing sales line added back, the one already there left alone (' + r1?.salesAdded + ')');
  const r2 = (await call('POST', '/api/owner/backup/restore-people', { backup: file }, o)).j;
  ok(r2?.ok && r2.salesAdded === 0, 'second restore adds nothing');
  const led = (await call('GET', '/api/sales/ledger', null, o)).j.ledger;
  ok(led.filter((x) => x.id === 'x1').length === 1 && led.some((x) => x.id === 'old-sale' && x.amount === 1234), 'ledger holds each sale exactly once');
} catch (e) { fail++; console.log('  FAIL crashed', e); }
finally { await stop(); fs.rmSync(T, { recursive: true, force: true }); }
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
