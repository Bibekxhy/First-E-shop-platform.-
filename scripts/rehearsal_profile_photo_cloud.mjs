// A customer's profile photo survives a host restart that wipes the disk: it is copied to the cloud copy (a folder here), comes back after the wipe,
// and a photo the customer removed stays removed. Real server, real HTTP; own temporary folders, port 3203.
// Run: node scripts/rehearsal_profile_photo_cloud.mjs
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import sharp from 'sharp';
import { signup, PIN } from './lib/rehearsal_signup.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'ppcloud-'));
const PORT = 3203, B = `http://localhost:${PORT}`;
const DATA = path.join(T, 'data'), CLOUD = path.join(T, 'cloud'), OUTSIDE = path.join(T, 'outside', 'cred.json');
let pass = 0, fail = 0;
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + ' ' + extra); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ipSeq = 1;
const call = async (method, p, body, tok, raw = false) => { const r = await fetch(B + p, { method, headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.8.0.' + (ipSeq++ % 250 + 1), ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); const buf = Buffer.from(await r.arrayBuffer()); let j = null; try { j = JSON.parse(buf.toString('utf8')); } catch { /* picture */ } return { s: r.status, j, buf }; };
let child = null;
const start = async (extraEnv = {}) => {
  child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], { cwd: ROOT, env: { ...process.env, DATA_DIR: DATA, CRED_BACKUP_FILE: OUTSIDE, OPS_DURABLE_DIR: CLOUD, PORT: String(PORT), NODE_ENV: 'production', OWNER_PASSWORD: 'ownerpass1', SERVICE_PASSKEY: 'svcpass1', PROFILE_PHOTOS_ENABLED: '1', ...extraEnv }, stdio: 'ignore', detached: true });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + '/api/health')).ok) return; } catch { /* not up yet */ } await sleep(500); }
  throw new Error('server did not start');
};
const kill9 = async () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { child?.kill('SIGKILL'); } await sleep(1000); child = null; };
const cloudPhotoFiles = () => { try { return fs.readdirSync(path.join(CLOUD, 'photos')).filter((n) => n.startsWith('profile-') && n.endsWith('.bin')); } catch { return []; } };
// a real-sized picture (a PNG with padding), so a truncated copy would be noticed
const PNG = (() => { const b = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'); return Buffer.concat([b, Buffer.alloc(150_000, 66)]); })();
const PHONE = '9800000091';

try {
  console.log('PROFILE-PHOTO-IN-CLOUD REHEARSAL');
  await start({ PROFILE_PHOTO_SHRINK: '0' }); await sleep(1500);
  const x = await signup(call, { name: 'Photo Person', phone: PHONE, district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' });
  const tok = x.j?.token; ok(!!tok, 'a customer signs up');
  let r = await call('PUT', '/api/customers/me/photo', { data: PNG.toString('base64') }, tok);
  ok(r.s === 200 && r.j?.ok, 'the customer sets a photo', JSON.stringify(r.j));
  let files = [];
  for (let i = 0; i < 20 && !files.length; i++) { await sleep(500); files = cloudPhotoFiles(); }
  ok(files.length === 1, 'the photo is in the cloud copy within seconds (' + files.join(',') + ')');
  const cloudBytes = files[0] ? fs.readFileSync(path.join(CLOUD, 'photos', files[0])) : Buffer.alloc(0);
  ok(cloudBytes.equals(PNG), 'the cloud copy is the same picture, byte for byte');
  await sleep(2000); // let the customer's own account reach the cloud copy too
  await kill9();
  fs.rmSync(DATA, { recursive: true, force: true }); fs.rmSync(path.dirname(OUTSIDE), { recursive: true, force: true }); // the host wipes the disk
  await start({ PROFILE_PHOTO_SHRINK: '0' });
  let tok2 = null;
  for (let i = 0; i < 60 && !tok2; i++) { await sleep(2000); const l = await call('POST', '/api/customers/login', { identifier: PHONE, pin: PIN }); tok2 = l.j?.token || null; }
  ok(!!tok2, 'after the wipe the customer account is back and signs in');
  r = await call('GET', '/api/customers/me/photo-info', null, tok2);
  ok(r.s === 200 && r.j?.v > 0, 'after the wipe the app is told there is a photo (' + JSON.stringify(r.j) + ')');
  r = await call('GET', '/api/customers/me/photo', null, tok2);
  ok(r.s === 200 && r.buf.equals(PNG), 'after the wipe the same picture comes back, byte for byte (' + r.s + ', ' + r.buf.length + ' bytes)');
  r = await call('DELETE', '/api/customers/me/photo', null, tok2);
  ok(r.s === 200, 'the customer removes the photo');
  for (let i = 0; i < 20 && cloudPhotoFiles().length; i++) await sleep(500);
  ok(cloudPhotoFiles().length === 0, 'it is removed from the cloud copy too, so a later restore cannot bring it back');

  // ---- the shop is nearly full: a new photo is shrunk instead of refused ----
  console.log('-- a full server shrinks new photos instead of refusing them --');
  const fresh = async (env) => { await kill9(); fs.rmSync(DATA, { recursive: true, force: true }); fs.rmSync(path.dirname(OUTSIDE), { recursive: true, force: true }); fs.rmSync(CLOUD, { recursive: true, force: true }); await start(env); await sleep(1500); };
  const noiseJpeg = (w, h, q) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 120, g: 120, b: 120 }, noise: { type: 'gaussian', mean: 128, sigma: 70 } } }).jpeg({ quality: q }).toBuffer();
  const small = await noiseJpeg(700, 700, 80), big = await noiseJpeg(3000, 3000, 95);
  ok(big.length > 3_000_000 && big.length < 10_000_000, 'the test photos are ready (small ' + Math.round(small.length / 1024) + ' KB, big ' + Math.round(big.length / 1e5) / 10 + ' MB)');
  await fresh({ PROFILE_PHOTO_TOTAL_MB: '2', PROFILE_PHOTO_SHRINK: '0', PROFILE_PHOTO_MAX_EDGE: '1280' }); // shrinking off, so only a full server shrinks
  const c1 = (await signup(call, { name: 'Small One', phone: '9800000092', district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' })).j?.token;
  const c2 = (await signup(call, { name: 'Big One', phone: '9800000093', district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' })).j?.token;
  ok(!!c1 && !!c2, 'two customers sign up on a server with only 2 MB for photos');
  r = await call('PUT', '/api/customers/me/photo', { data: small.toString('base64') }, c1);
  ok(r.s === 200, 'a small original fits and is accepted', r.s + ' ' + JSON.stringify(r.j));
  r = await call('GET', '/api/customers/me/photo', null, c1);
  ok(r.s === 200 && r.buf.equals(small), 'it is kept exactly as sent (original quality)');
  r = await call('PUT', '/api/customers/me/photo', { data: big.toString('base64') }, c2);
  ok(r.s === 200 && r.j?.ok, 'a big original that would not fit is still accepted (not refused)', r.s + ' ' + JSON.stringify(r.j));
  r = await call('GET', '/api/customers/me/photo', null, c2);
  const m2 = r.buf.length ? await sharp(r.buf).metadata().catch(() => ({})) : {};
  ok(r.s === 200 && r.buf.length < big.length / 3 && Math.max(m2.width || 0, m2.height || 0) === 1280, 'it was shrunk to a smaller picture (' + Math.round(r.buf.length / 1024) + ' KB, longest side ' + Math.max(m2.width || 0, m2.height || 0) + ')');

  // ---- the default: every new photo is shrunk to 640 px ----
  console.log('-- default settings: every new photo is shrunk to 640 px --');
  await fresh({});
  const c3 = (await signup(call, { name: 'Always Shrunk', phone: '9800000094', district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' })).j?.token;
  r = await call('PUT', '/api/customers/me/photo', { data: big.toString('base64') }, c3);
  ok(r.s === 200, 'a big photo is accepted');
  r = await call('GET', '/api/customers/me/photo', null, c3);
  const m3 = r.buf.length ? await sharp(r.buf).metadata().catch(() => ({})) : {};
  ok(r.s === 200 && r.buf.length < big.length / 3 && Math.max(m3.width || 0, m3.height || 0) === 640, 'and stored smaller, longest side 640 (' + Math.round(r.buf.length / 1024) + ' KB, ' + Math.max(m3.width || 0, m3.height || 0) + ' px)');
  const tiny = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await sleep(10_500); // the 10-second wait between two changes
  r = await call('PUT', '/api/customers/me/photo', { data: tiny.toString('base64') }, c3);
  r = await call('GET', '/api/customers/me/photo', null, c3);
  ok(r.s === 200 && r.buf.equals(tiny), 'a tiny picture is kept as it is (shrinking never makes it worse)');

  // ---- the default: profile photos are OFF (nothing in the environment turns them on) ----
  console.log('-- default: profile photos are turned off --');
  await fresh({ PROFILE_PHOTOS_ENABLED: '' });
  const c4 = (await signup(call, { name: 'No Photos', phone: '9800000095', district: 'Kathmandu', municipality: 'KMC', wardNo: '1', place: 'A' })).j?.token;
  ok(!!c4, 'a customer signs up');
  r = await call('GET', '/api/customers/me/photo-info', null, c4);
  ok(r.s === 200 && r.j?.v === 0 && r.j?.enabled === false, 'the page is told photos are off (so it shows the default avatar and no upload button)', r.s + ' ' + JSON.stringify(r.j));
  r = await call('PUT', '/api/customers/me/photo', { data: PNG.toString('base64') }, c4);
  ok(r.s === 403, 'an upload is refused', r.s + ' ' + JSON.stringify(r.j));
  r = await call('GET', '/api/customers/me/photo', null, c4);
  ok(r.s === 404, 'no photo is shown');
  ok(cloudPhotoFiles().length === 0 && !fs.existsSync(path.join(DATA, 'profile_photos')) || fs.readdirSync(path.join(DATA, 'profile_photos')).length === 0, 'nothing is stored on the disk or in the cloud copy');
} catch (e) { fail++; console.log('  FAIL crashed: ' + (e?.stack || e)); }
finally { try { process.kill(-child.pid, 'SIGKILL'); } catch { child?.kill('SIGKILL'); } fs.rmSync(T, { recursive: true, force: true }); }
console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
