// Real server: driver keys (short number, one phone, lockout, revoke, districts) and who may make them.
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'drv-'));
const PORT = 3196, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, n, x = '') => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n + ' ' + x); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok, hdr = {}) => { const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', Origin: B, ...(tok ? { Authorization: 'Bearer ' + tok } : {}), ...hdr }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
const env = { ...process.env, DATA_DIR: path.join(T, 'data'), CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'), OPS_DURABLE_DIR: path.join(T, 'cloud'), PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', OPS_SENTINEL: 'off', OPS_NIGHTLY: 'off', ORDER_GAP_SECONDS: '0' };
let child;
const start = async () => { child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env, stdio: 'ignore', detached: true }); for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) return; } catch {} await sleep(500); } };
const stop = async () => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} await sleep(800); };
const done = async (code) => { await stop(); process.exit(code); };
const PH1 = { 'X-Device-Id': 'phone-aaaaaaaa-1', 'X-Device-Name': 'Redmi' }, PH2 = { 'X-Device-Id': 'phone-bbbbbbbb-2' };
try {
  await start();
  const o = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j?.token;
  const mkKey = async (role) => (await call('POST', '/api/v1/integration/tokens', { name: 'T ' + role, role, expiresInDays: 30, scope: 'shop' }, o)).j?.token.apiKey;
  const mg = await mkKey('service');
  await call('POST', '/api/customers/email-code', { purpose: 'signup', email: 'sita@example.com' });
  const reg = await call('POST', '/api/customers/register', { pin: '4821', email: 'sita@example.com', skipVerify: true, profile: { name: 'Sita Rai', phone: '9800000001', district: 'Kathmandu', municipality: 'KMC', wardNo: '4', place: 'Baneshwor' } });
  const ct = reg.j.token;

  let r = await call('POST', '/api/v1/integration/drivers', { name: 'Ram', phone: '9811111111', districts: ['Sunsari', 'Morang'] }, mg);
  ok(r.s === 200 && /^\d{8}$/.test(r.j.code) && r.j.driver.districts.length === 2 && !('codeMac' in r.j.driver), 'a manager key makes a driver key (8 digits, shown once) (' + r.s + ')');
  const code = r.j.code, id = r.j.driver.id;
  r = await call('GET', '/api/v1/integration/drivers', null, mg); ok(r.s === 200 && r.j.drivers.length === 1 && !JSON.stringify(r.j).includes(code) && r.j.drivers[0].phoneBound === false, 'the list never shows the number');
  r = await call('POST', '/api/v1/integration/drivers', { name: 'X', phone: 'abc', districts: ['A'] }, mg); ok(r.s === 400, 'bad phone refused');
  r = await call('POST', '/api/v1/integration/drivers', { name: 'X', phone: '9811111112', districts: [] }, mg); ok(r.s === 400, 'no district refused');
  r = await call('POST', '/api/v1/integration/drivers', { name: '', phone: '9811111112', districts: ['A'] }, mg); ok(r.s === 400, 'no name refused');
  r = await call('POST', '/api/v1/integration/drivers', { name: 'Ct', phone: '9811111112', districts: ['A'] }, ct); ok(r.s === 403, 'a customer cannot make one (' + r.s + ')');
  r = await call('GET', '/api/v1/integration/drivers'); ok(r.s === 401, 'no sign-in, no list');
  r = await call('GET', '/api/v1/integration/drivers', null, null, { 'X-Driver-Key': code, ...PH1 }); ok(r.s === 401, 'a driver key opens no manager route');

  r = await call('POST', '/api/v1/driver/login', null, null, { 'X-Driver-Key': code, ...PH1 }); ok(r.s === 200 && r.j.driver.name === 'Ram' && r.j.driver.districts.includes('Sunsari'), 'driver logs in with the number (' + r.s + ')');
  r = await call('POST', '/api/v1/driver/login', null, null, { 'X-Driver-Key': code.slice(0, 4) + ' ' + code.slice(4), ...PH1 }); ok(r.s === 200, 'a space in the middle is fine');
  r = await call('POST', '/api/v1/driver/login', null, null, { 'X-Driver-Key': code, ...PH2 }); ok(r.s === 403, 'a second phone is refused (' + r.s + ')');
  r = await call('GET', '/api/v1/integration/drivers', null, mg); ok(r.j.drivers[0].phoneBound === true && r.j.drivers[0].deviceName === 'Redmi' && r.j.drivers[0].lastSeenAt !== '', 'the list shows the bound phone and last seen');
  r = await call('PATCH', '/api/v1/integration/drivers/' + id, { resetPhone: true }, mg); ok(r.s === 200 && r.j.driver.phoneBound === false, 'a manager frees the phone');
  r = await call('POST', '/api/v1/driver/login', null, null, { 'X-Driver-Key': code, ...PH2 }); ok(r.s === 200, 'the new phone works after the reset');
  r = await call('PATCH', '/api/v1/integration/drivers/' + id, { districts: ['Kathmandu'], name: 'Ram K', phone: '9822222222' }, mg); ok(r.s === 200 && r.j.driver.districts[0] === 'Kathmandu' && r.j.driver.name === 'Ram K', 'districts, name and phone can be changed');
  r = await call('POST', '/api/v1/driver/login', null, null, { 'X-Driver-Key': code, ...PH2 }); ok(r.j.driver.districts.length === 1 && r.j.driver.phone === '9822222222', 'the driver sees the change at once');
  r = await call('POST', '/api/v1/integration/drivers', { name: 'Prov', phone: '9833333333', province: 'koshi', districts: ['Kathmandu'] }, mg);
  ok(r.s === 200 && r.j.driver.province === 'Koshi' && r.j.driver.districts.length === 14 && r.j.driver.districts.includes('Sunsari') && !r.j.driver.districts.includes('Kathmandu'), 'a province driver covers all 14 Koshi districts and ignores single districts (' + r.s + ')');
  const pid = r.j.driver.id;
  r = await call('PATCH', '/api/v1/integration/drivers/' + pid, { districts: ['Kathmandu'] }, mg); ok(r.s === 400, 'districts cannot be edited while a province is set');
  r = await call('PATCH', '/api/v1/integration/drivers/' + pid, { province: 'Bagmati' }, mg); ok(r.s === 200 && r.j.driver.districts.length === 13 && r.j.driver.districts.includes('Kathmandu'), 'the province can change to Bagmati (13 districts)');
  r = await call('PATCH', '/api/v1/integration/drivers/' + pid, { province: 'none', districts: ['Morang', 'Ilam'] }, mg); ok(r.s === 200 && r.j.driver.province === '' && r.j.driver.districts.length === 2, 'None gives back single districts');
  r = await call('POST', '/api/v1/integration/drivers', { name: 'Bad', phone: '9844444444', province: 'Atlantis' }, mg); ok(r.s === 400, 'an unknown province is refused');
  { const all = ['Koshi', 'Madhesh', 'Bagmati', 'Gandaki', 'Lumbini', 'Karnali', 'Sudurpashchim']; const seen = new Set(); let n = 0; for (const pv of all) { const q = await call('POST', '/api/v1/integration/drivers', { name: 'P' + pv, phone: '98' + String(55000000 + n++), province: pv }, mg); q.j.driver.districts.forEach((d) => seen.add(d)); await call('DELETE', '/api/v1/integration/drivers/' + q.j.driver.id, null, mg); } ok(seen.size === 77, 'the 7 provinces together cover all 77 districts (' + seen.size + ')'); }
  await call('DELETE', '/api/v1/integration/drivers/' + pid, null, mg);
  r = await call('POST', '/api/v1/integration/drivers/' + id + '/reset-code', null, mg); const code2 = r.j.code; ok(r.s === 200 && /^\d{8}$/.test(code2) && code2 !== code, 'a new number can be made');
  r = await call('POST', '/api/v1/driver/login', null, null, { 'X-Driver-Key': code, ...PH2 }); ok(r.s === 401, 'the old number stops working');
  r = await call('POST', '/api/v1/driver/login', null, null, { 'X-Driver-Key': code2, ...PH2 }); ok(r.s === 200, 'the new number works');
  r = await call('DELETE', '/api/v1/integration/drivers/' + id, null, mg); ok(r.s === 200, 'cancel the key');
  r = await call('POST', '/api/v1/driver/login', null, null, { 'X-Driver-Key': code2, ...PH2 }); ok(r.s === 401 && /cancelled/.test(r.j.error), 'a cancelled key stops at once (' + r.s + ')');
  r = await call('DELETE', '/api/v1/integration/drivers/nope', null, mg); ok(r.s === 404, 'unknown driver 404');
  r = await call('GET', '/api/v1/integration/drivers', null, mg); ok(r.j.drivers[0].revoked === true, 'the list marks it cancelled');
  // ---- hand-off: Packing orders go to the drivers of their district ----
  const cn = reg.j.customer.customerNumber;
  await call('PUT', '/api/groups', { groups: [{ id: 'g1', name: 'G', category: 'men', gender: 'men', defaultPrice: 500, items: [{ id: 'tee', name: 'Blue Tee', price: 500, imageUrl: '/api/img/blue-tee.jpg', images: ['/api/img/blue-tee.jpg', '/api/img/red-tee.jpg'], backImages: ['/api/img/blue-back.jpg'], extraAngles: [['/api/img/blue-side.jpg']], category: 'men', gender: 'men', availableSizes: ['M'] }] }] }, o);
  const mkOrder = (i, district) => call('POST', '/api/orders', { orders: [{ id: 'dord-' + i, customerNumber: cn, customerName: 'Sita Rai', phone: '9800000001', district, municipality: 'KMC', wardNo: '4', place: 'Baneshwor', status: 'pending', createdAt: new Date().toISOString(), items: [{ productId: 'tee', name: 'Blue Tee', price: 500, quantity: 1, selectedSize: 'M', imageUrl: '/api/img/blue-tee.jpg' }], totalPrice: 500 }] }, ct);
  await mkOrder(1, 'Kathmandu'); await mkOrder(2, 'Kathmandu'); await mkOrder(3, 'Sunsari');
  const mact = (id, action, extra = {}) => call('POST', '/api/v1/integration/orders/' + id + '/action', { action, ...extra }, mg);
  const mk = async (name, phone, districts) => { const x = await call('POST', '/api/v1/integration/drivers', { name, phone, districts }, mg); return { id: x.j.driver.id, code: x.j.code }; };
  const dA = await mk('Anil', '9811000001', ['kathmandu']), dB = await mk('Bina', '9811000002', ['Sunsari']), dC = await mk('Chandra', '9811000003', ['Kathmandu', 'Lalitpur']);
  const H = (d, n) => ({ 'X-Driver-Key': d.code, 'X-Device-Id': 'phone-' + n + '-xxxxxxxx' });
  const dget = (d, n) => call('GET', '/api/v1/driver/orders', null, null, H(d, n));
  r = await dget(dA, 'a'); ok(r.s === 200 && r.j.orders.length === 0, 'a driver sees nothing before an order is Packing');
  for (const i of [1, 2, 3]) await mact('dord-' + i, 'accept');
  r = await dget(dA, 'a'); ok(r.j.orders.length === 0, 'an accepted order is not yet theirs');
  for (const i of [1, 2, 3]) await mact('dord-' + i, 'packing');
  r = await dget(dA, 'a'); ok(r.j.orders.length === 2 && r.j.orders.every((x) => x.district === 'Kathmandu' && x.step === 'packing') && r.j.counts.packing === 2, 'packing orders of the district appear (district name matched ignoring case)');
  ok(JSON.stringify(r.j.orders[0].items[0].gallery) === JSON.stringify(['/api/img/blue-tee.jpg', '/api/img/blue-back.jpg', '/api/img/blue-side.jpg', '/api/img/red-tee.jpg']), 'the driver gets every angle: front, back, extra, then the other colours (' + JSON.stringify(r.j.orders[0].items[0].gallery) + ')');
  const row = r.j.orders[0]; ok(row.items[0].imageUrl === '/api/img/blue-tee.jpg' && row.phone === '9800000001' && row.address.includes('Baneshwor') && row.toPay > 0 && JSON.stringify(row.actions) === '["out_for_delivery"]' && !('noteCount' in row) && !('lastBy' in row), 'the driver card has items with pictures, phone, address, cash to collect and no manager details');
  r = await dget(dB, 'b'); ok(r.j.orders.length === 1 && r.j.orders[0].district === 'Sunsari', 'another driver sees only their own district');
  r = await dget(dC, 'c'); ok(r.j.orders.length === 2, 'two drivers of one district both see the order');
  r = await call('POST', '/api/v1/driver/orders/dord-3/action', { action: 'out_for_delivery' }, null, H(dA, 'a')); ok(r.s === 409, 'a driver cannot take another district\'s order (' + r.s + ')');
  r = await call('POST', '/api/v1/driver/orders/dord-1/action', { action: 'completed' }, null, H(dA, 'a')); ok(r.s === 409, 'cannot deliver before taking it');
  // a manager gives dord-2 to Chandra only
  r = await call('POST', '/api/v1/integration/orders/dord-2/assign-driver', { driverId: dC.id }, mg); ok(r.s === 200 && r.j.order.assignedDriverId === dC.id, 'manager gives a packing order to one driver');
  r = await dget(dA, 'a'); ok(r.j.orders.length === 1 && r.j.orders[0].id === 'dord-1', 'the other driver no longer sees it');
  r = await dget(dC, 'c'); ok(r.j.orders.length === 2, 'the chosen driver still does');
  r = await call('POST', '/api/v1/driver/orders/dord-1/action', { action: 'out_for_delivery' }, null, H(dA, 'a')); ok(r.s === 200 && r.j.order.step === 'on_the_way' && JSON.stringify(r.j.order.actions) === '["completed"]', 'driver takes the order: On the way (' + r.s + ' ' + JSON.stringify(r.j).slice(0, 120) + ')');
  r = await call('POST', '/api/v1/driver/orders/dord-1/action', { action: 'out_for_delivery' }, null, H(dC, 'c')); ok(r.s === 409, 'the second driver is too late (' + r.s + ')');
  r = await dget(dC, 'c'); ok(r.j.orders.every((x) => x.id !== 'dord-1'), 'it left the other driver\'s list');
  r = await call('GET', '/api/v1/integration/orders?status=out_for_delivery', null, mg); { const x = r.j.orders.find((q) => q.id === 'dord-1'); ok(x && x.driverName === 'Anil' && x.assignedRider === '9811000001', 'managers see who has it (' + JSON.stringify(x && [x.driverName, x.assignedRider]) + ')'); }
  r = await call('POST', '/api/v1/driver/orders/dord-1/track', { lat: 27.7, lng: 85.3, minutes: 30 }, null, H(dA, 'a')); ok(r.s === 200, 'the driver shares the live position');
  r = await call('POST', '/api/v1/driver/orders/dord-1/track', { lat: 27.7, lng: 85.3 }, null, H(dC, 'c')); ok(r.s === 409, 'another driver cannot post a position for it');
  r = await call('GET', '/api/orders/dord-1/track', null, ct); ok(r.j.live === true, 'the customer can follow the driver');
  r = await call('GET', '/api/orders/dord-1/location-ask', null, ct); ok(r.j.asked === false, 'nobody has asked for the location yet');
  r = await call('POST', '/api/v1/driver/orders/dord-1/ask-location', {}, null, H(dC, 'c')); ok(r.s === 409, 'another driver cannot ask for it');
  r = await call('POST', '/api/v1/driver/orders/dord-1/ask-location', {}, null, H(dA, 'a')); ok(r.s === 200, 'the driver asks the customer for the location (' + r.s + ')');
  r = await call('GET', '/api/orders/dord-1/location-ask', null, ct); ok(r.j.asked === true && /Anil/.test(r.j.by), 'the customer sees the request (' + JSON.stringify(r.j) + ')');
  r = await call('POST', '/api/v1/driver/orders/dord-1/ask-location', {}, null, H(dA, 'a')); ok(r.s === 429, 'asking again at once is held back');
  r = await call('POST', '/api/orders/dord-1/share-location', { lat: 27.71, lng: 85.32, minutes: 15 }, ct); ok(r.s === 200, 'the customer shares');
  r = await call('GET', '/api/orders/dord-1/location-ask', null, ct); ok(r.j.asked === false, 'the request ends once they share');
  r = await dget(dA, 'a'); { const x = r.j.orders.find((q) => q.id === 'dord-1'); ok(x && Math.abs(x.custSeenLat - 27.71) < 1e-6 && x.custSeenAt && x.custLiveAt, 'the driver gets the customer spot (' + JSON.stringify(x && [x.custSeenLat, x.custSeenAt]) + ')'); }
  r = await call('GET', '/api/v1/integration/orders?status=out_for_delivery', null, mg); { const x = r.j.orders.find((q) => q.id === 'dord-1'); ok(x && Math.abs(x.custSeenLng - 85.32) < 1e-6, 'the manager gets the customer spot too'); }
  r = await call('DELETE', '/api/orders/dord-1/share-location', null, ct);
  r = await dget(dA, 'a'); { const x = r.j.orders.find((q) => q.id === 'dord-1'); ok(x && !x.custLiveAt && x.custSeenLat != null, 'after the customer stops, the last known spot stays'); }
  r = await call('POST', '/api/v1/driver/orders/dord-1/action', { action: 'completed' }, null, H(dC, 'c')); ok(r.s === 409, 'only its driver can deliver it');
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  r = await call('POST', '/api/v1/driver/orders/dord-1/proof', { image: png }, null, H(dA, 'a')); ok(r.s === 200, 'the driver saves the signature');
  r = await call('POST', '/api/v1/driver/orders/dord-1/action', { action: 'completed' }, null, H(dA, 'a')); ok(r.s === 200 && r.j.order.step === 'done', 'delivered (' + r.s + ')');
  r = await call('GET', '/api/orders/dord-1/track', null, ct); ok(r.j.live === false, 'the position is gone after delivery');
  r = await call('GET', '/api/v1/integration/day-summary', null, mg); ok((r.j.managers || []).some((m) => /Anil - driver/.test(m.by) && m.completed === 1), 'the day summary credits the driver');
  // a manager can move an on-the-way order to another driver
  r = await call('POST', '/api/v1/driver/orders/dord-2/action', { action: 'out_for_delivery' }, null, H(dC, 'c')); ok(r.s === 200, 'Chandra takes dord-2');
  r = await call('POST', '/api/v1/integration/orders/dord-2/assign-driver', { driverId: dA.id }, mg); ok(r.s === 200 && r.j.order.driverName === 'Anil', 'a manager moves it to another driver');
  r = await dget(dC, 'c'); ok(r.j.orders.every((x) => x.id !== 'dord-2'), 'the first driver loses it');
  r = await dget(dA, 'a'); ok(r.j.orders.some((x) => x.id === 'dord-2' && x.step === 'on_the_way'), 'the new driver has it');
  // a driver key never works as a manager, and a cancelled driver loses everything at once
  r = await call('POST', '/api/v1/integration/orders/dord-3/assign-driver', { driverId: dB.id }, null, H(dB, 'b')); ok(r.s === 401, 'a driver cannot assign orders');
  r = await call('POST', '/api/v1/integration/orders/dord-3/action', { action: 'out_for_delivery', rider: '9800000000' }, null, H(dB, 'b')); ok(r.s === 401, 'a driver key cannot use the manager action route');
  await call('DELETE', '/api/v1/integration/drivers/' + dB.id, null, mg);
  r = await dget(dB, 'b'); ok(r.s === 401, 'a cancelled driver sees nothing');
  // wrong guesses lock the sender out, even for a right number afterwards
  let last; for (let i = 0; i < 6; i++) last = await call('POST', '/api/v1/driver/login', null, null, { 'X-Driver-Key': String(10000000 + i * 7919), ...PH1 });
  ok(last.s === 429, 'six wrong tries lock the sender (' + last.s + ')');
  r = await call('POST', '/api/v1/driver/login', null, null, { 'X-Driver-Key': code2, ...PH2 }); ok(r.s === 429, 'still locked even with a known number');
  const file = fs.readFileSync(path.join(T, 'data', 'driver_keys.json'), 'utf8'); ok(!file.includes(code) && !file.includes(code2), 'the numbers are not stored in the file');
  console.log(`\n${pass} passed, ${fail} failed`);
  await done(fail ? 1 : 0);
} catch (e) { console.log('ERR', e); await done(1); }
