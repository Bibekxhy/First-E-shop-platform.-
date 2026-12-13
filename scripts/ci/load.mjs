// Load test of the REAL server with a realistically BIG shop. Run by GitHub Actions after the end-to-end test; never touches the live shop.
//
// What it does (all against http://127.0.0.1 with its own throw-away data folder):
//   seed:     300 products, 3,000 orders and 400 customers are put on disk before the server starts (the JSON file the shop really uses)
//   browse:   300 signed-in shoppers open the home page, download the catalog once, then ask "anything new?" every 4 s for 40 s (what phones do)
//             and the next two storms happen WHILE they browse
//   login:    60 customers sign in at the same moment (PIN check = real CPU work on the server)
//   orders:   those 60 customers place an order within a few seconds (every order is written to disk)
//   owner:    the owner opens the order list 10 times at once
// It FAILS on: any server error (5xx) or dropped connection, an order that was answered "ok" but is missing afterwards,
// the server not answering at the end, or memory growing by more than 400 MB. Speed numbers are printed and only
// fail when they are extreme (a collapse), because a shared GitHub runner is much slower and noisier than a real host.
// Honest limit: this is ONE small machine running both the server and the load; it says how the code behaves, not how Cloud Run will.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

const PORT = 18081;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-load-'));
const LOG_FILE = path.join(os.tmpdir(), 'shop-load-server.log');
const N_PRODUCTS = 300, N_ORDERS = 3000, N_CUSTOMERS = 400, N_BROWSE = 300, BROWSE_SECONDS = 40, N_BUYERS = 60;

let pass = 0, fail = 0;
const ck = (name, cond, detail = '') => { if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, detail ? '| ' + String(detail).slice(0, 300) : ''); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const randIp = () => `10.${1 + Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
const dev = () => 'dev' + crypto.randomBytes(12).toString('hex');

// ───── seed a big shop on disk ─────
const PIN = '4827';
const pinHash = await bcrypt.hash(PIN, 10);
const now = Date.now();
const items = (g) => Array.from({ length: N_PRODUCTS / 30 }, (_, i) => { const n = g * (N_PRODUCTS / 30) + i; return { id: `p${n}`, name: `Product ${n}`, code: `P${n}`, price: 400 + (n % 7) * 50, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'men', gender: 'men', sizes: ['S', 'M', 'L'] }; });
const groups = Array.from({ length: 30 }, (_, g) => ({ id: `g${g}`, name: `Group ${g}`, category: 'men', gender: 'men', defaultPrice: 500, items: items(g) }));
const customers = Array.from({ length: N_CUSTOMERS }, (_, i) => ({ customerNumber: `NP-${100000 + i}`, username: `load_${i}`, name: `Load Customer ${i}`, phone: `98${String(10000000 + i * 13).slice(0, 8)}`, district: 'Kathmandu', municipality: 'Kathmandu Metropolitan City', wardNo: '1', loginPinHash: pinHash, email: `load${i}@example.test`, emailVerified: true, createdAt: new Date(now - 30 * 86400000).toISOString() }));
const orders = Array.from({ length: N_ORDERS }, (_, i) => { const c = customers[i % N_CUSTOMERS]; return { id: `seed-${i}`, orderNumber: i + 1, customerNumber: c.customerNumber, customerName: c.name, phone: c.phone, district: 'Kathmandu', municipality: 'Kathmandu Metropolitan City', wardNo: '1', place: 'A', items: [{ productId: `p${i % N_PRODUCTS}`, name: `Product ${i % N_PRODUCTS}`, imageUrl: '', price: 500, quantity: 1 + (i % 3), selectedSize: 'M' }], totalPrice: 500 * (1 + (i % 3)), status: i % 4 === 0 ? 'accepted' : 'completed', createdAt: new Date(now - (i % 600) * 60000).toISOString() }; });
fs.writeFileSync(path.join(DATA_DIR, 'store.json'), JSON.stringify({ gv: 1, sv: 1, ov: 1, groups, orders, customers }));
const seedMB = (fs.statSync(path.join(DATA_DIR, 'store.json')).size / 1048576).toFixed(2);

// ───── start the real server ─────
let server;
const env = {
  PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR || os.tmpdir(),
  NODE_ENV: 'production', PORT: String(PORT), DATA_DIR,
  SESSION_SECRET: crypto.randomBytes(32).toString('hex'),
  OWNER_PASSWORD: 'ci-owner-pass-1', SERVICE_PASSKEY: 'ci-manager-pass-1', ORDER_GAP_SECONDS: '0', // throw-away logins for THIS test server only
  OPS_DURABLE_DISABLE: '1',
  CRED_BACKUP_FILE: path.join(DATA_DIR, 'cred-out.json') // the server's copy of the logins outside the data folder: keep it inside THIS test's folder, never in the machine's home
};
const tsxBin = path.join(ROOT, 'node_modules', '.bin', 'tsx');
const killServerProc = (sig = 'SIGTERM') => {
  if (!server?.pid) return;
  try { process.kill(-server.pid, sig); } catch {
    try { server.kill(sig); } catch { /* */ }
  }
};
const stop = async () => {
  if (server?.pid) {
    const exited = new Promise((res) => server.once('exit', res));
    killServerProc('SIGTERM');
    await Promise.race([exited, sleep(3000)]);
    killServerProc('SIGKILL');
  }
  await sleep(200);
  try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
};

// ───── measuring ─────
const phases = [];
const newPhase = (name) => { const p = { name, ms: [], ok: 0, clientErr: 0, serverErr: 0, network: 0, bytes: 0, secs: 0 }; phases.push(p); return p; };
const call = async (p, method, url, { token, body, ip, device } = {}) => {
  const t0 = performance.now();
  try {
    const r = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', 'X-Device-Id': device || dev(), 'X-Forwarded-For': ip || randIp(), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const buf = await r.arrayBuffer(); p.bytes += buf.byteLength;
    if (r.status >= 500) p.serverErr++; else if (r.status >= 400) p.clientErr++; else p.ok++;
    p.ms.push(performance.now() - t0);
    let j = null; try { j = JSON.parse(Buffer.from(buf).toString('utf8')); } catch { /* not json */ }
    return { status: r.status, j: j || {} };
  } catch { p.network++; p.ms.push(performance.now() - t0); return { status: 0, j: {} }; }
};
const pct = (p, q) => { const a = [...p.ms].sort((x, y) => x - y); return Math.round(a[Math.min(a.length - 1, Math.floor(a.length * q))] || 0); };
const rss = async (ownerToken, p) => { const r = await call(p, 'GET', '/api/ops/summary', { token: ownerToken }); return { rssMB: r.j?.memory?.rssMB ?? null, lagMs: r.j?.eventLoop ?? null }; };

const run = async () => {
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) { console.log('FAIL the site is not built (run `npm run build` first)'); fail++; return; }
  const out = fs.openSync(LOG_FILE, 'w');
  const cmd = fs.existsSync(tsxBin) ? tsxBin : 'npx';
  const args = fs.existsSync(tsxBin) ? ['server.ts'] : ['tsx', 'server.ts'];
  server = spawn(cmd, args, { cwd: ROOT, env, detached: true, stdio: ['ignore', out, out] });
  let up = false;
  for (let i = 0; i < 120 && !up; i++) { try { up = (await fetch(BASE + '/api/health')).ok; } catch { /* not yet */ } if (!up) await sleep(500); }
  ck(`the real server started with a big shop on disk (${N_PRODUCTS} products, ${N_ORDERS} orders, ${N_CUSTOMERS} customers, ${seedMB} MB file)`, up);
  if (!up) return;
  const warm = newPhase('warm-up');
  let r = await call(warm, 'POST', '/api/auth/login', { body: { role: 'owner', id: 'owner', password: 'ci-owner-pass-1' } });
  const O = r.j.token; ck('owner signs in', !!O, JSON.stringify(r).slice(0, 120)); if (!O) return;
  const before = await rss(O, warm);
  const sync0 = await call(warm, 'GET', '/api/sync', { token: O });
  ck('the big shop loaded: the owner sees the seeded orders', Array.isArray(sync0.j.orders) && sync0.j.orders.length >= N_ORDERS * 0.9, `orders=${sync0.j.orders?.length}`);
  const seededSeen = sync0.j.orders?.length || 0;

  // 1. browsing: 300 shoppers who are ALREADY signed in (phones keep the sign-in for 7 days). They are signed in first (not measured), then they
  //    open the home page, download the catalog once and ask "anything new?" every 4 s, like the app does. This runs for the whole test,
  //    so the sign-in storm and the order burst below happen WHILE 300 people are browsing.
  const setup = newPhase('setup');
  const shoppers = [];
  for (let i = 0; i < N_BROWSE; i += 20) {
    await Promise.all(Array.from({ length: Math.min(20, N_BROWSE - i) }, async (_, k) => { const c = customers[100 + i + k]; const x = await call(setup, 'POST', '/api/customers/login', { body: { identifier: c.phone, pin: PIN } }); if (x.j.token) shoppers.push({ token: x.j.token, ip: randIp(), device: dev() }); }));
  }
  ck(`${N_BROWSE} shoppers are signed in and browsing`, shoppers.length === N_BROWSE, `${shoppers.length} of ${N_BROWSE} (${setup.clientErr} refused, ${setup.serverErr} server errors)`);
  const br = newPhase('browse (home page, catalog once, then "anything new?" every 4 s)');
  const first = newPhase('browse: first catalog download (signed in)');
  const t0 = performance.now(); const end = Date.now() + BROWSE_SECONDS * 1000;
  const browsing = Promise.all(shoppers.map(async (sh) => {
    await sleep(Math.random() * 3000);
    await call(br, 'GET', '/', { ip: sh.ip, device: sh.device });
    const v = { gv: 0, sv: 0, ov: 0, mv: 0 };
    let firstPoll = true;
    while (Date.now() < end) {
      const x = await call(firstPoll ? first : br, 'GET', `/api/sync?gv=${v.gv}&sv=${v.sv}&ov=${v.ov}&mv=${v.mv}`, { token: sh.token, ip: sh.ip, device: sh.device });
      firstPoll = false; for (const k of ['gv', 'sv', 'ov', 'mv']) if (typeof x.j[k] === 'number') v[k] = x.j[k];
      await sleep(4000);
    }
  }));
  await sleep(6000); // let them settle in, then the storms hit

  // 2. many customers sign in at once
  const lg = newPhase(`login (${N_BUYERS} customers at once)`);
  const t1 = performance.now();
  const sessions = await Promise.all(Array.from({ length: N_BUYERS }, (_, i) => call(lg, 'POST', '/api/customers/login', { body: { identifier: customers[i].phone, pin: PIN } }).then((x) => ({ i, token: x.j.token, num: x.j.customer?.customerNumber || customers[i].customerNumber }))));
  lg.secs = (performance.now() - t1) / 1000;
  const loggedIn = sessions.filter((s) => s.token);
  ck(`all ${N_BUYERS} customers signed in`, loggedIn.length === N_BUYERS, `${loggedIn.length} of ${N_BUYERS}; statuses: ${lg.ok} ok, ${lg.clientErr} refused, ${lg.serverErr} server errors`);

  // 3. they all order
  const od = newPhase(`orders (${N_BUYERS} placed at once)`);
  const t2 = performance.now(); const placedIds = [];
  await Promise.all(loggedIn.map(async (s) => {
    const c = customers[s.i]; const id = `load-order-${s.i}-${Date.now()}`;
    const x = await call(od, 'POST', '/api/orders', { token: s.token, body: { orders: [{ id, orderNumber: 0, customerNumber: s.num, customerName: c.name, phone: c.phone, district: 'Kathmandu', municipality: 'Kathmandu Metropolitan City', wardNo: '1', place: 'A', items: [{ productId: `p${s.i}`, name: `Product ${s.i}`, imageUrl: '', price: 500, quantity: 1, selectedSize: 'M' }], totalPrice: 500, status: 'pending', createdAt: new Date().toISOString() }] } });
    if (x.status === 200 && x.j.ok !== false) placedIds.push(id);
  }));
  od.secs = (performance.now() - t2) / 1000;
  ck(`all ${N_BUYERS} orders were accepted`, placedIds.length === N_BUYERS, `${placedIds.length} of ${N_BUYERS}; ${od.ok} ok, ${od.clientErr} refused, ${od.serverErr} server errors`);

  // 4. the owner opens the order list, 10 at once
  const ow = newPhase('owner opens the order list (10 at once)');
  const t3 = performance.now();
  const lists = await Promise.all(Array.from({ length: 10 }, () => call(ow, 'GET', '/api/sync', { token: O })));
  ow.secs = (performance.now() - t3) / 1000;
  const seenIds = new Set((lists[0].j.orders || []).map((o) => o.id));
  const missing = placedIds.filter((id) => !seenIds.has(id));
  ck('no accepted order is missing afterwards', missing.length === 0, `${missing.length} missing, e.g. ${missing.slice(0, 2).join(', ')}`);
  ck('the old orders are all still there', (lists[0].j.orders || []).length >= seededSeen, `${(lists[0].j.orders || []).length} < ${seededSeen}`);

  await browsing; br.secs = (performance.now() - t0) / 1000; first.secs = br.secs;

  // 5. after the storm
  const post = newPhase('after');
  const after = await rss(O, post);
  const health = await call(post, 'GET', '/api/health');
  ck('the server still answers /api/health afterwards', health.status === 200 && health.j.status === 'ok', JSON.stringify(health));
  if (before.rssMB != null && after.rssMB != null) ck(`memory did not run away (${before.rssMB} MB before, ${after.rssMB} MB after)`, after.rssMB - before.rssMB < 400, `${after.rssMB - before.rssMB} MB more`);
  else console.log('NOTE memory figures were not available from /api/ops/summary');
  // the saved file must still be valid JSON with every order (what a restart would read)
  await sleep(1500);
  try { const saved = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'store.json'), 'utf8')); const ids = new Set(saved.orders.map((o) => o.id)); ck('the file on disk holds every accepted order (a restart would not lose them)', placedIds.every((id) => ids.has(id)), `${placedIds.filter((id) => !ids.has(id)).length} not on disk`); }
  catch (e) { ck('the file on disk is valid JSON', false, String(e)); }

  // verdicts per phase
  for (const p of phases) {
    if (!p.ms.length || ['warm-up', 'after', 'setup'].includes(p.name)) continue;
    ck(`${p.name}: no server errors and no dropped connections`, p.serverErr === 0 && p.network === 0, `${p.serverErr} server errors, ${p.network} dropped`);
  }
  // Speed on a shared 2-core GitHub machine (that also runs the load itself) swings a lot from run to run (browse p95 between 0.4 s and 5.8 s
  // for the very same code), so speed only FAILS on a real collapse (95% of answers slower than 20 s); otherwise it is just reported below.
  for (const p of phases) { if (['warm-up', 'after', 'setup'].includes(p.name) || !p.ms.length) continue; ck(`${p.name}: no collapse (95% of answers within 20 s; it was ${pct(p, 0.95)} ms)`, pct(p, 0.95) <= 20000, `p95 ${pct(p, 0.95)} ms`); }

  // the table
  const rows = phases.filter((p) => p.ms.length && !['after', 'setup'].includes(p.name)).map((p) => `| ${p.name} | ${p.ms.length} | ${(p.ms.length / Math.max(p.secs || 1, 0.001)).toFixed(0)}/s | ${pct(p, 0.5)} | ${pct(p, 0.95)} | ${Math.round(Math.max(...p.ms))} | ${p.serverErr + p.network} | ${(p.bytes / p.ms.length / 1024).toFixed(0)} KB |`);
  const table = ['| phase | requests | rate | median ms | p95 ms | slowest ms | errors | avg answer |', '|---|---|---|---|---|---|---|---|', ...rows].join('\n');
  console.log('\n' + table + `\nmemory: ${before.rssMB} MB -> ${after.rssMB} MB | event-loop lag now: ${JSON.stringify(after.lagMs)}`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Load test${process.env.LOAD_LABEL ? ' - ' + process.env.LOAD_LABEL : ''} (one small CI machine: server and load together)\n${N_PRODUCTS} products, ${N_ORDERS} orders, ${N_CUSTOMERS} customers (${seedMB} MB data file)\n\n${table}\n\nMemory ${before.rssMB} MB -> ${after.rssMB} MB\n`);
};

let code = 1;
try { await run(); console.log(`\n${pass} passed, ${fail} failed`); if (fail) console.log('--- last lines of the server log ---\n' + fs.readFileSync(LOG_FILE, 'utf8').split('\n').slice(-40).join('\n')); code = fail ? 1 : 0; }
catch (e) { console.log('FAIL load test crashed:', e); }
finally { await stop(); }
process.exit(code);
