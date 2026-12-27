#!/usr/bin/env node
/**
 * Comprehensive Multi-Agent Shop Simulation (1 Owner + 1 Manager + 1 Driver + 1,051 Customers)
 * Runs against the real production-built Express server on an isolated temp DATA_DIR.
 * Never touches live data or Supabase. Cleans up temp files and server process group on exit.
 *
 * Personas (1,051 customers total):
 *   - 300 Standard Shoppers (150 pre-seeded + 150 brand-new live HTTP signups)
 *   - 120 Limited-Stock Racers (concurrent race on p-limited-15, qty 15)
 *   - 120 Promo Racers (80 race FLASH25 maxUses=25; 40 test ONCEONLY + WELCOME10 + FREESHIP2K)
 *   - 100 Order Editors (40 FREESHIP2K drop-below-min BUG-SIM-01; 30 price-lock BUG-SIM-06; 30 cancel/remove-all)
 *   -  80 Partial-OOS & Restock Watchers (40 partial OOS BUG-SIM-02; 40 full OOS + restock-orders BUG-SIM-07)
 *   -  90 Chatters, Reporters & Verified Reviewers
 *   -  80 Profile, PIN, Preference & Photo Mutators
 *   -  80 Guest & SEO Crawlers (leak detection)
 *   -  10 Mid-Session Blacklisted Customers (BUG-SIM-04)
 *   -  70 Adversarial Fuzzers (forged prices, IDOR, escalation, hidden-product promo oracle BUG-SIM-05)
 *   -   1 Legacy PIN-less Customer (NP-LEGACY01, BUG-SIM-04/05 403 enforcement)
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

const PORT = Number(process.env.SIM_PORT || 18091);
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'shop-sim1000-'));
const LOG_FILE = path.join(os.tmpdir(), 'shop-sim1000-server.log');
const SIM_JSON_OUT = process.env.SIM_JSON_OUT || '';
const CONCURRENCY = 48;

const OWNER_PASS = 'sim-owner-pass-987';
const MANAGER_PASS = 'sim-manager-pass-654';
const CUST_PIN = '4827';
const DELIVERY_FEE = 150;
const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ipFor = (idx) => `10.${Math.floor(idx / 250) + 1}.${(idx % 250) + 1}.10`;
const devFor = (tag) => `simdev-${tag}-${crypto.randomBytes(6).toString('hex')}`;

let pass = 0;
let fail = 0;
const checks = [];
const failures = [];
const ck = (name, cond, detail = '') => {
  const ok = Boolean(cond);
  checks.push({ name, ok, detail: ok ? '' : String(detail).slice(0, 400) });
  if (ok) {
    pass++;
    console.log(`PASS  ${name}`);
  } else {
    fail++;
    const msg = `${name}${detail ? ` | ${String(detail).slice(0, 400)}` : ''}`;
    failures.push(msg);
    console.error(`FAIL  ${msg}`);
  }
};

// Phase metrics
const phases = [];
const newPhase = (name) => {
  const p = { name, ms: [], ok: 0, clientErr: 0, serverErr: 0, network: 0, bytes: 0, secs: 0, statuses: {} };
  phases.push(p);
  return p;
};
const pct = (p, q) => {
  if (!p.ms.length) return 0;
  const a = [...p.ms].sort((x, y) => x - y);
  return Math.round(a[Math.min(a.length - 1, Math.floor(a.length * q))] || 0);
};

async function runPool(items, concurrency, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workerCount = Math.min(concurrency, Math.max(1, items.length));
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = next++;
        if (idx >= items.length) break;
        out[idx] = await fn(items[idx], idx);
      }
    })
  );
  return out;
}

async function req(phase, method, url, { token, body, ip, device, headers: extraHeaders, rawBody, origin = BASE, expect503 = false } = {}) {
  const t0 = performance.now();
  const baseHeaders = {
    'X-Forwarded-For': ip || ipFor(Math.floor(Math.random() * 5000) + 5000),
    'X-Device-Id': device || devFor('r'),
    ...(origin ? { Origin: origin } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(rawBody !== undefined ? {} : body !== undefined ? { 'Content-Type': 'application/json' } : {})
  };
  const merged = new Headers(baseHeaders);
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (v !== undefined) merged.set(k, String(v));
    }
  }
  try {
    const res = await fetch(BASE + url, {
      method,
      headers: merged,
      body: rawBody !== undefined ? rawBody : body !== undefined ? JSON.stringify(body) : undefined
    });
    const buf = await res.arrayBuffer();
    if (phase) {
      phase.bytes += buf.byteLength;
      phase.ms.push(performance.now() - t0);
      phase.statuses[res.status] = (phase.statuses[res.status] || 0) + 1;
      if (res.status >= 500) {
        if (expect503 && res.status === 503) phase.expected503 = (phase.expected503 || 0) + 1;
        else phase.serverErr++;
      } else if (res.status >= 400) phase.clientErr++;
      else phase.ok++;
    }
    const text = Buffer.from(buf).toString('utf8');
    let j = null;
    try {
      j = JSON.parse(text);
    } catch {
      /* non-json */
    }
    return { status: res.status, j: j || {}, text, headers: res.headers };
  } catch (err) {
    if (phase) {
      phase.network++;
      phase.ms.push(performance.now() - t0);
    }
    return { status: 0, j: {}, text: String(err?.message || err), headers: null };
  }
}

function buildOrderPayload(cust, items, overrides = {}) {
  const id = overrides.id || `sim-${cust.customerNumber}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const total = items.reduce((s, it) => s + (Number(it.price) || 0) * (Number(it.quantity) || 1), 0);
  return {
    id,
    orderNumber: 0,
    customerNumber: cust.customerNumber,
    customerName: cust.name,
    phone: cust.phone,
    district: cust.district || 'Kathmandu',
    municipality: cust.municipality || 'Kathmandu Metropolitan City',
    wardNo: cust.wardNo || '1',
    place: cust.place || 'Sim Marg',
    items,
    totalPrice: total,
    status: 'pending',
    createdAt: new Date().toISOString(),
    ...overrides
  };
}

// ───── Seed 900 customers + 1 legacy PIN-less customer + active sessions.json ─────
const now = Date.now();
const nowIso = new Date(now).toISOString();
const pinHash = await bcrypt.hash(CUST_PIN, 10);

const makePhone = (idx) => `98${String(10000000 + idx * 73).padStart(8, '0').slice(-8)}`;
const preSeededCustomers = [];
const seededSessions = [];

// 900 pre-seeded customers (indices 0..899)
for (let i = 0; i < 900; i++) {
  const customerNumber = `NP-S${String(100000 + i)}`;
  const phone = makePhone(i);
  const email = `simcust${i}@example.test`;
  const username = `simcust_${i}`;
  const c = {
    customerNumber,
    username,
    name: `Sim Customer ${i}`,
    phone,
    district: 'Kathmandu',
    municipality: 'Kathmandu Metropolitan City',
    wardNo: String((i % 32) + 1),
    place: `Block ${i % 20}`,
    loginPinHash: pinHash,
    email,
    emailVerified: true,
    createdAt: new Date(now - (i % 20) * 86400_000).toISOString()
  };
  const token = `simtok_${i}_${crypto.randomBytes(16).toString('hex')}`;
  preSeededCustomers.push({ ...c, token, ip: ipFor(i), device: devFor(`c${i}`) });
  seededSessions.push({
    token,
    role: 'customer',
    userId: customerNumber,
    username,
    customerNumber,
    createdAt: now,
    expiresAt: now + 7 * 86400_000
  });
}

// 1 legacy PIN-less customer (NP-LEGACY01)
const legacyCust = {
  customerNumber: 'NP-LEGACY01',
  username: 'legacy_nopin',
  name: 'Legacy No Pin',
  phone: '9800099999',
  district: 'Kathmandu',
  municipality: 'Kathmandu Metropolitan City',
  wardNo: '1',
  place: 'Old Lane',
  loginPinHash: '',
  email: 'legacy@example.test',
  emailVerified: false,
  createdAt: new Date(now - 90 * 86400_000).toISOString(),
  token: `simtok_legacy_${crypto.randomBytes(16).toString('hex')}`,
  ip: ipFor(1150),
  device: devFor('legacy')
};
seededSessions.push({
  token: legacyCust.token,
  role: 'customer',
  userId: legacyCust.customerNumber,
  username: legacyCust.username,
  customerNumber: legacyCust.customerNumber,
  createdAt: now,
  expiresAt: now + 7 * 86400_000
});

// Strip runtime-only fields before writing store.json
const diskCustomers = [
  ...preSeededCustomers.map(({ token, ip, device, ...rest }) => rest),
  (({ token, ip, device, ...rest }) => rest)(legacyCust)
];

fs.writeFileSync(
  path.join(DATA_DIR, 'store.json'),
  JSON.stringify({ gv: 1, sv: 1, ov: 1, groups: [], orders: [], customers: diskCustomers, promos: [] })
);
fs.writeFileSync(path.join(DATA_DIR, 'sessions.json'), JSON.stringify(seededSessions), { mode: 0o600 });

// ───── Server lifecycle ─────
let server = null;
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR || os.tmpdir(),
  NODE_ENV: 'production',
  PORT: String(PORT),
  DATA_DIR,
  CRED_BACKUP_FILE: path.join(DATA_DIR, 'cred-out.json'),
  SESSION_SECRET: crypto.randomBytes(32).toString('hex'),
  OWNER_PASSWORD: OWNER_PASS,
  SERVICE_PASSKEY: MANAGER_PASS,
  ORDER_GAP_SECONDS: '0',
  ORDER_CLOUD_WAIT_SECONDS: '0',
  WRITE_RATE_LIMIT: '10000',
  OPS_DURABLE_DISABLE: '1',
  OPS_SENTINEL: 'off',
  OPS_NIGHTLY: 'off',
  PROFILE_PHOTOS_ENABLED: '1'
};
const tsxBin = path.join(ROOT, 'node_modules', '.bin', 'tsx');

const killServerProc = (sig = 'SIGTERM') => {
  if (!server?.pid) return;
  try {
    process.kill(-server.pid, sig);
  } catch {
    try {
      server.kill(sig);
    } catch {
      /* ignore */
    }
  }
};

async function startServer(appendLog = false) {
  const out = fs.openSync(LOG_FILE, appendLog ? 'a' : 'w');
  const cmd = fs.existsSync(tsxBin) ? tsxBin : 'npx';
  const args = fs.existsSync(tsxBin) ? ['server.ts'] : ['tsx', 'server.ts'];
  server = spawn(cmd, args, { cwd: ROOT, env, detached: true, stdio: ['ignore', out, out] });
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      up = r.ok;
    } catch {
      /* wait */
    }
    if (!up) await sleep(250);
  }
  return up;
}

async function stopServer(cleanDir = false) {
  if (server?.pid) {
    const exited = new Promise((res) => server.once('exit', res));
    killServerProc('SIGTERM');
    await Promise.race([exited, sleep(5000)]);
    killServerProc('SIGKILL');
    server = null;
  }
  await sleep(250);
  if (cleanDir) {
    try {
      fs.rmSync(DATA_DIR, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

// ───── Main simulation ─────
const run = async () => {
  const tAll = performance.now();
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    ck('dist/index.html exists (run npm run build first)', false, 'missing dist/index.html');
    return;
  }

  const up = await startServer(false);
  ck('Production server booted on isolated temp DATA_DIR', up);
  if (!up) return;

  // Assign personas cleanly from preSeededCustomers (indices 0..899 = 900)
  const stdPreSeeded = preSeededCustomers.slice(0, 150);      // 150 (+ 150 live signups = 300)
  const limitedRacers = preSeededCustomers.slice(150, 270);   // 120
  const promoRacers = preSeededCustomers.slice(270, 390);     // 120 (80 FLASH25, 40 ONCEONLY/other)
  const orderEditors = preSeededCustomers.slice(390, 490);    // 100 (40 FREESHIP2K, 30 price-lock, 30 cancel)
  const oosWatchers = preSeededCustomers.slice(490, 570);     //  80 (40 partial OOS, 40 full OOS restock-orders)
  const chatters = preSeededCustomers.slice(570, 660);        //  90
  const profileMutators = preSeededCustomers.slice(660, 740); //  80
  const blacklisted = preSeededCustomers.slice(740, 750);     //  10
  const fuzzers = preSeededCustomers.slice(750, 820);         //  70
  const loginStormPool = preSeededCustomers.slice(0, 200);    // 200 concurrent HTTP logins
  const guestCount = 80;                                      //  80 unauth guest/SEO crawlers
  const spareKeep = preSeededCustomers.slice(820, 900);       //  80 extra active browsers for total=900 pre-seeded

  // ── Phase 1: Owner & Manager Login + Initial Setup ──
  const pSetup = newPhase('1. owner & manager setup');
  const ownerLogin = await req(pSetup, 'POST', '/api/auth/login', {
    body: { role: 'owner', id: 'owner', password: OWNER_PASS },
    ip: '10.99.0.1',
    device: 'sim-owner-dev'
  });
  const O = ownerLogin.j.token;
  ck('Owner agent signed in', ownerLogin.status === 200 && Boolean(O), ownerLogin.text);

  const mgrLogin = await req(pSetup, 'POST', '/api/auth/login', {
    body: { role: 'service', id: 'manager', password: MANAGER_PASS },
    ip: '10.99.0.2',
    device: 'sim-mgr-dev'
  });
  const M = mgrLogin.j.token;
  ck('Manager agent signed in', mgrLogin.status === 200 && Boolean(M), mgrLogin.text);
  if (!O || !M) return;

  // Build 40 catalog groups including special test products, combo, hidden secret, and trash group
  const catalogGroups = [];
  for (let g = 0; g < 35; g++) {
    catalogGroups.push({
      id: `g-${g}`,
      name: `Category Group ${g}`,
      category: g % 2 === 0 ? 'men' : 'women',
      gender: g % 2 === 0 ? 'men' : 'women',
      defaultPrice: 600 + g * 20,
      items: Array.from({ length: 4 }, (_, k) => ({
        id: `p-${g}-${k}`,
        name: `Item ${g}-${k}`,
        code: `C${g}K${k}`,
        price: 500 + (g % 5) * 100 + k * 50,
        imageUrl: '/x.jpg',
        images: ['/x.jpg'],
        category: g % 2 === 0 ? 'men' : 'women',
        gender: g % 2 === 0 ? 'men' : 'women',
        sizes: ['S', 'M', 'L', 'XL']
      }))
    });
  }
  // Group 35: Limited stock + Partial OOS + Full OOS + Price lock
  catalogGroups.push({
    id: 'g-special',
    name: 'Special Stress Items',
    category: 'men',
    gender: 'men',
    defaultPrice: 1000,
    items: [
      { id: 'p-limited-15', name: 'Limited Drop Jacket', code: 'LTD15', price: 1200, stockQty: 15, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'men', gender: 'men', sizes: ['M', 'L'] },
      { id: 'p-partial-a', name: 'Partial A Tee', code: 'PARTA', price: 700, stockQty: 60, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'men', gender: 'men', sizes: ['M'] },
      { id: 'p-partial-b', name: 'Partial B Cap', code: 'PARTB', price: 500, stockQty: 60, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'men', gender: 'men', sizes: ['Free'] },
      { id: 'p-oos-full', name: 'Full OOS Hoodie', code: 'OOSF', price: 1500, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'men', gender: 'men', sizes: ['L'] },
      { id: 'p-price-lock', name: 'Price Lock Kurta', code: 'PLOCK', price: 800, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'men', gender: 'men', sizes: ['M'] },
      { id: 'p-big-2500', name: 'Premium Wool Coat', code: 'COAT25', price: 2500, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'men', gender: 'men', sizes: ['L'] }
    ]
  });
  // Group 36: Combo product
  catalogGroups.push({
    id: 'g-combo',
    name: 'Combo Sets',
    category: 'men',
    gender: 'men',
    defaultPrice: 2000,
    items: [
      {
        id: 'p-combo-1',
        name: 'Winter Combo Pack',
        code: 'CMB1',
        price: 2200,
        imageUrl: '/x.jpg',
        images: ['/x.jpg'],
        category: 'men',
        gender: 'men',
        sizes: ['M', 'L'],
        comboParts: [
          { id: 'cp-hat', name: 'Beanie', price: 700, code: 'CMBH' },
          { id: 'cp-scarf', name: 'Scarf', price: 1500, code: 'CMBS' }
        ]
      }
    ]
  });
  // Group 37: Hidden unpublished product with owner secrets
  catalogGroups.push({
    id: 'g-hidden',
    name: 'Draft Unpublished',
    category: 'men',
    gender: 'men',
    hidden: true,
    items: [
      {
        id: 'p-hidden-secret',
        name: 'Secret Prototype Coat',
        code: 'HID999',
        price: 4999,
        hidden: true,
        costPrice: 333,
        supplierNotes: 'TOP_SECRET_SUPPLIER',
        imageUrl: '/x.jpg',
        images: ['/x.jpg'],
        category: 'men',
        gender: 'men',
        sizes: ['M']
      }
    ]
  });
  // Group 38: Regular filler + Group 39: Trash delete/recover test
  catalogGroups.push({
    id: 'g-filler',
    name: 'Accessories',
    category: 'women',
    gender: 'women',
    items: [{ id: 'p-acc-1', name: 'Leather Belt', code: 'BELT1', price: 650, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'women', gender: 'women', sizes: ['Free'] }]
  });
  catalogGroups.push({
    id: 'g-trash-test',
    name: 'Temporary Trash Group',
    category: 'women',
    gender: 'women',
    items: [{ id: 'p-trash-1', name: 'Recoverable Shawl', code: 'TRSH1', price: 900, imageUrl: '/x.jpg', images: ['/x.jpg'], category: 'women', gender: 'women', sizes: ['Free'] }]
  });

  const putGroupsRes = await req(pSetup, 'PUT', '/api/groups', { token: O, body: { groups: catalogGroups } });
  ck('Owner published 40 catalog groups', putGroupsRes.status === 200 && putGroupsRes.j.ok === true, putGroupsRes.text);
  let currentGv = Number(putGroupsRes.j.gv) || 2;

  // Settings: deliveryFee=150 (inactive sale; limited stock lives on product.stockQty directly)
  const putSettingsRes = await req(pSetup, 'PUT', '/api/settings', {
    token: O,
    body: {
      partial: true,
      settings: {
        shopName: 'Sim Nepal E-Shop',
        deliveryFee: DELIVERY_FEE,
        categorySale: {
          active: false,
          allCategories: false,
          categoryIds: [],
          salePrice: 0,
          discountPercent: 0,
          timerValue: 0
        }
      }
    }
  });
  ck('Owner saved deliveryFee=150 and inactive categorySale', putSettingsRes.status === 200 && putSettingsRes.j.ok === true, putSettingsRes.text);

  // Create 4 promos
  const promoDefs = [
    { code: 'WELCOME10', type: 'percent', value: 10, minOrderAmount: 0, active: true, allowWithSale: true, onePerCustomer: true },
    { code: 'FLASH25', type: 'percent', value: 25, minOrderAmount: 0, maxUses: 25, active: true, allowWithSale: true, onePerCustomer: true },
    { code: 'FREESHIP2K', type: 'free_delivery', value: 0, minOrderAmount: 2000, active: true, allowWithSale: true, onePerCustomer: true },
    { code: 'ONCEONLY', type: 'fixed', value: 100, minOrderAmount: 0, active: true, allowWithSale: true, onePerCustomer: true }
  ];
  const promoIds = {};
  for (const pd of promoDefs) {
    const pr = await req(pSetup, 'POST', '/api/promos', { token: O, body: pd });
    ck(`Owner created promo ${pd.code}`, pr.status === 201 && pr.j.ok === true, pr.text);
    if (pr.j.promo?.id) promoIds[pd.code] = pr.j.promo.id;
  }

  // Manager creates 1 delivery driver & driver logs in
  const createDriver = await req(pSetup, 'POST', '/api/v1/integration/drivers', {
    token: M,
    body: { name: 'Sim Driver One', phone: '9801122334', districts: ['Kathmandu'] }
  });
  ck('Manager created delivery driver', createDriver.status === 200 && createDriver.j.ok && Boolean(createDriver.j.code), createDriver.text);
  const driverId = createDriver.j.driver?.id;
  const driverCode = createDriver.j.code;
  const driverDev = devFor('driver1');
  const drvLogin = await req(pSetup, 'POST', '/api/v1/driver/login', {
    headers: { 'x-driver-key': driverCode, 'x-device-id': driverDev, 'x-device-name': 'Sim Phone' }
  });
  ck('Delivery driver authenticated via x-driver-key', drvLogin.status === 200 && drvLogin.j.ok === true, drvLogin.text);

  // Trash delete + recover round-trip
  const withoutTrash = catalogGroups.filter((g) => g.id !== 'g-trash-test');
  const delTrashRes = await req(pSetup, 'PUT', '/api/groups', { token: O, body: { groups: withoutTrash, baseGv: currentGv } });
  ck('Owner deleted g-trash-test into recycle bin', delTrashRes.status === 200 && delTrashRes.j.ok, delTrashRes.text);
  currentGv = Number(delTrashRes.j.gv) || currentGv + 1;
  await sleep(150);
  const trashList = await req(pSetup, 'GET', '/api/ops/trash', { token: O });
  const trashEntry = (trashList.j.items || []).find((it) => it.name === 'Temporary Trash Group');
  ck('Deleted group visible in /api/ops/trash', Boolean(trashEntry), JSON.stringify(trashList.j).slice(0, 250));
  if (trashEntry) {
    const recRes = await req(pSetup, 'POST', `/api/ops/trash/${trashEntry.id}/recover`, { token: O });
    ck('Owner recovered g-trash-test from trash', recRes.status === 200 && recRes.j.ok, recRes.text);
    const syncAfterRec = await req(pSetup, 'GET', '/api/sync', { token: O });
    currentGv = Number(syncAfterRec.j.gv) || currentGv + 1;
    ck('Recovered group restored in catalog', (syncAfterRec.j.groups || []).some((g) => g.id === 'g-trash-test'));
  }

  // ── Phase 2: 200-Customer Concurrent Login Storm ──
  const pLogin = newPhase('2. login storm (200 concurrent)');
  const tLogin = performance.now();
  const loginResults = await runPool(loginStormPool, CONCURRENCY, (c) =>
    req(pLogin, 'POST', '/api/customers/login', {
      body: { identifier: c.phone, pin: CUST_PIN },
      ip: c.ip,
      device: devFor(`ls-${c.customerNumber}`)
    }).then((r) => {
      if (r.status === 200 && r.j.token) c.token = r.j.token;
      return r;
    })
  );
  pLogin.secs = (performance.now() - tLogin) / 1000;
  const loginOk = loginResults.filter((r) => r.status === 200 && Boolean(r.j.token)).length;
  ck('200-customer concurrent login storm succeeded', loginOk === 200, `${loginOk}/200`);

  // ── Phase 3: 150 Brand-New Live HTTP Signups ──
  const pSignup = newPhase('3. live HTTP signups (150)');
  const tSignup = performance.now();
  const liveSignups = [];
  const signupIndices = Array.from({ length: 150 }, (_, i) => i);
  await runPool(signupIndices, CONCURRENCY, async (i) => {
    const ip = ipFor(950 + i);
    const device = devFor(`live-${i}`);
    const phone = `97${String(20000000 + i * 37).padStart(8, '0').slice(-8)}`;
    const email = `livesim${i}@example.test`;
    const ec = await req(pSignup, 'POST', '/api/customers/email-code', {
      body: { purpose: 'signup', email },
      ip,
      device,
      expect503: true
    });
    if (ec.status !== 503 || !ec.j.canSkip) {
      return;
    }
    const reg = await req(pSignup, 'POST', '/api/customers/register', {
      body: {
        profile: { name: `Live Shopper ${i}`, phone, district: 'Kathmandu', municipality: 'Kathmandu Metropolitan City', wardNo: '5', place: 'New Rd' },
        pin: CUST_PIN,
        email,
        skipVerify: true
      },
      ip,
      device
    });
    if (reg.status === 200 && reg.j.ok && reg.j.token && reg.j.customer?.customerNumber) {
      liveSignups.push({
        customerNumber: reg.j.customer.customerNumber,
        name: reg.j.customer.name,
        phone,
        email,
        district: 'Kathmandu',
        municipality: 'Kathmandu Metropolitan City',
        wardNo: '5',
        place: 'New Rd',
        token: reg.j.token,
        ip,
        device
      });
    }
  });
  pSignup.secs = (performance.now() - tSignup) / 1000;
  ck('150 live HTTP signups completed (no-mail skipVerify)', liveSignups.length === 150, `${liveSignups.length}/150`);

  const standardShoppers = [...stdPreSeeded, ...liveSignups]; // 300 total

  // ── Phase 4: Category Sale Toggle Check (Owner) ──
  const pSale = newPhase('4. category sale start/end');
  const startSale = await req(pSale, 'PUT', '/api/settings', {
    token: O,
    body: {
      partial: true,
      settings: {
        categorySale: {
          active: true,
          allCategories: false,
          categoryIds: ['men'],
          salePrice: 0,
          discountPercent: 10,
          timerValue: 2,
          timerUnit: 'hours',
          startedAt: Date.now()
        }
      }
    }
  });
  ck('Owner started 10% men category sale', startSale.status === 200 && startSale.j.ok, startSale.text);
  const saleCheck = await req(pSale, 'POST', '/api/promos/check', {
    token: standardShoppers[0].token,
    ip: standardShoppers[0].ip,
    device: standardShoppers[0].device,
    body: { code: 'WELCOME10', productId: 'p-0-0', quantity: 1 }
  });
  ck('Promo check runs cleanly during active sale', saleCheck.status === 200 && saleCheck.j.ok, saleCheck.text);
  const endSale = await req(pSale, 'PUT', '/api/settings', {
    token: O,
    body: {
      partial: true,
      settings: {
        categorySale: {
          active: false,
          allCategories: false,
          categoryIds: [],
          salePrice: 0,
          discountPercent: 0,
          timerValue: 0
        }
      }
    }
  });
  ck('Owner ended category sale', endSale.status === 200 && endSale.j.ok, endSale.text);

  // ── Phase 5: 120-Way Limited-Stock Race on p-limited-15 (qty=15) ──
  const pStockRace = newPhase('5. limited-stock race (120 -> 15)');
  const tStock = performance.now();
  const raceResults = await runPool(limitedRacers, CONCURRENCY, (c) => {
    const o = buildOrderPayload(c, [{ productId: 'p-limited-15', name: 'Limited Drop Jacket', imageUrl: '/x.jpg', price: 1200, quantity: 1, selectedSize: 'M' }]);
    return req(pStockRace, 'POST', '/api/orders', { token: c.token, ip: c.ip, device: c.device, body: { orders: [o] } }).then((r) => ({ o, r }));
  });
  pStockRace.secs = (performance.now() - tStock) / 1000;
  const raceAccepted = raceResults.filter(({ o, r }) => r.status === 200 && (r.j.syncedOrders || []).some((x) => x.id === o.id));
  const raceRefused = raceResults.filter(({ o, r }) => (r.j.refused || []).some((x) => x.id === o.id));
  ck('Limited-stock race: strictly 15 of 120 accepted (0 oversell)', raceAccepted.length === 15, `accepted=${raceAccepted.length}, refused=${raceRefused.length}`);
  ck('Limited-stock race: remaining 105 cleanly refused', raceRefused.length === 105, `refused=${raceRefused.length}`);
  const syncAfterStock = await req(pStockRace, 'GET', '/api/sync', { token: O });
  const limProd = (syncAfterStock.j.groups || []).flatMap((g) => g.items || []).find((it) => it.id === 'p-limited-15');
  ck('Limited-stock product auto-marked OOS at stockQty=0', Boolean(limProd?.isOutOfStock) && Number(limProd?.stockQty) === 0, JSON.stringify({ isOOS: limProd?.isOutOfStock, qty: limProd?.stockQty }));

  // ── Phase 6: 120-Way Promo Race (80 FLASH25 maxUses=25 + 40 ONCEONLY/WELCOME10) ──
  const pPromoRace = newPhase('6. promo race (80 FLASH25 + 40 ONCEONLY)');
  const tPromo = performance.now();
  const flashRacers = promoRacers.slice(0, 80);
  const onceRacers = promoRacers.slice(80, 120);
  const flashRes = await runPool(flashRacers, CONCURRENCY, (c) => {
    const o = buildOrderPayload(c, [{ productId: 'p-0-0', name: 'Item 0-0', imageUrl: '/x.jpg', price: 500, quantity: 1, selectedSize: 'M' }], { promoCode: 'FLASH25' });
    return req(pPromoRace, 'POST', '/api/orders', { token: c.token, ip: c.ip, device: c.device, body: { orders: [o] } }).then((r) => ({ o, r }));
  });
  const flashAccepted = flashRes.filter(({ o, r }) => r.status === 200 && (r.j.syncedOrders || []).some((x) => x.id === o.id));
  const flashRefused = flashRes.filter(({ o, r }) => (r.j.refused || []).some((x) => x.id === o.id));
  ck('FLASH25 race: strictly 25 of 80 accepted (maxUses=25)', flashAccepted.length === 25, `accepted=${flashAccepted.length}, refused=${flashRefused.length}`);
  ck('FLASH25 race: remaining 55 refused', flashRefused.length === 55, `refused=${flashRefused.length}`);

  const onceFirst = await runPool(onceRacers, CONCURRENCY, (c) => {
    const o = buildOrderPayload(c, [{ productId: 'p-1-0', name: 'Item 1-0', imageUrl: '/x.jpg', price: 600, quantity: 1, selectedSize: 'M' }], { promoCode: 'ONCEONLY' });
    return req(pPromoRace, 'POST', '/api/orders', { token: c.token, ip: c.ip, device: c.device, body: { orders: [o] } }).then((r) => ({ o, r, c }));
  });
  const onceSecond = await runPool(onceRacers, CONCURRENCY, (c) => {
    const o = buildOrderPayload(c, [{ productId: 'p-1-0', name: 'Item 1-0', imageUrl: '/x.jpg', price: 600, quantity: 1, selectedSize: 'M' }], { promoCode: 'ONCEONLY' });
    return req(pPromoRace, 'POST', '/api/orders', { token: c.token, ip: c.ip, device: c.device, body: { orders: [o] } }).then((r) => ({ o, r }));
  });
  pPromoRace.secs = (performance.now() - tPromo) / 1000;
  const once1Ok = onceFirst.filter(({ o, r }) => r.status === 200 && (r.j.syncedOrders || []).some((x) => x.id === o.id)).length;
  const once2Refused = onceSecond.filter(({ o, r }) => (r.j.refused || []).some((x) => x.id === o.id)).length;
  ck('ONCEONLY: all 40 first uses accepted, all 40 second uses refused', once1Ok === 40 && once2Refused === 40, `first=${once1Ok}, secondRefused=${once2Refused}`);

  // Verify FLASH25 usedCount via owner endpoint
  const promosNow = await req(pPromoRace, 'GET', '/api/promos', { token: O });
  const flashObj = (promosNow.j.promos || []).find((p) => p.code === 'FLASH25');
  ck('FLASH25 persisted usedCount === 25', Number(flashObj?.usedCount) === 25, `usedCount=${flashObj?.usedCount}`);

  // ── Phase 7: Order Editors (BUG-SIM-01, BUG-SIM-06, Cancel/Remove-All) ──
  const pEdit = newPhase('7. order editors (BUG-SIM-01/06)');
  const freeShipEditors = orderEditors.slice(0, 40);
  const priceLockEditors = orderEditors.slice(40, 70);
  const cancelEditors = orderEditors.slice(70, 100);

  // BUG-SIM-01: Place orders >= 2000 with FREESHIP2K (p-big-2500 + p-acc-1), then remove p-big-2500 -> subtotal 650 < 2000
  const fsOrders = await runPool(freeShipEditors, CONCURRENCY, async (c) => {
    const o = buildOrderPayload(
      c,
      [
        { productId: 'p-big-2500', name: 'Premium Wool Coat', imageUrl: '/x.jpg', price: 2500, quantity: 1, selectedSize: 'L' },
        { productId: 'p-acc-1', name: 'Leather Belt', imageUrl: '/x.jpg', price: 650, quantity: 1, selectedSize: 'Free' }
      ],
      { promoCode: 'FREESHIP2K' }
    );
    const r = await req(pEdit, 'POST', '/api/orders', { token: c.token, ip: c.ip, device: c.device, body: { orders: [o] } });
    return { c, placed: (r.j.syncedOrders || []).find((x) => x.id === o.id) };
  });
  const fsPlacedOk = fsOrders.filter((x) => x.placed && Number(x.placed.deliveryCharge) === 0 && x.placed.promoFreeDelivery === true);
  ck('BUG-SIM-01 setup: 40 FREESHIP2K orders placed with deliveryCharge=0', fsPlacedOk.length === 40, `${fsPlacedOk.length}/40`);

  const fsEdits = await runPool(fsPlacedOk, CONCURRENCY, async ({ c, placed }) => {
    const r = await req(pEdit, 'POST', '/api/orders', {
      token: c.token,
      ip: c.ip,
      device: c.device,
      body: { orders: [{ ...placed, items: [placed.items.find((it) => it.productId === 'p-acc-1')] }] }
    });
    return (r.j.syncedOrders || []).find((x) => x.id === placed.id);
  });
  const fsRestored = fsEdits.filter((ord) => ord && !ord.promoCode && !ord.promoFreeDelivery && Number(ord.deliveryCharge) === DELIVERY_FEE);
  ck('BUG-SIM-01: dropping below FREESHIP2K minOrderAmount restores deliveryCharge=150', fsRestored.length === 40, `${fsRestored.length}/40`);

  // BUG-SIM-06: Place orders with p-price-lock @ 800 + p-acc-1 @ 650, owner hikes p-price-lock -> 1400, customer removes p-acc-1
  const plOrders = await runPool(priceLockEditors, CONCURRENCY, async (c) => {
    const o = buildOrderPayload(c, [
      { productId: 'p-price-lock', name: 'Price Lock Kurta', imageUrl: '/x.jpg', price: 800, quantity: 1, selectedSize: 'M' },
      { productId: 'p-acc-1', name: 'Leather Belt', imageUrl: '/x.jpg', price: 650, quantity: 1, selectedSize: 'Free' }
    ]);
    const r = await req(pEdit, 'POST', '/api/orders', { token: c.token, ip: c.ip, device: c.device, body: { orders: [o] } });
    return { c, placed: (r.j.syncedOrders || []).find((x) => x.id === o.id) };
  });
  const plPlacedOk = plOrders.filter((x) => x.placed && x.placed.items.find((it) => it.productId === 'p-price-lock')?.price === 800);
  ck('BUG-SIM-06 setup: 30 pending orders placed with p-price-lock at 800', plPlacedOk.length === 30, `${plPlacedOk.length}/30`);

  // Owner hikes p-price-lock from 800 to 1400
  const syncBeforeHike = await req(pEdit, 'GET', '/api/sync', { token: O });
  const hikedGroups = JSON.parse(JSON.stringify(syncBeforeHike.j.groups || []));
  for (const g of hikedGroups) {
    for (const it of g.items || []) {
      if (it.id === 'p-price-lock') it.price = 1400;
    }
  }
  const hikeRes = await req(pEdit, 'PUT', '/api/groups', { token: O, body: { groups: hikedGroups, baseGv: syncBeforeHike.j.gv } });
  ck('Owner hiked p-price-lock price from 800 to 1400', hikeRes.status === 200 && hikeRes.j.ok, hikeRes.text);
  currentGv = Number(hikeRes.j.gv) || currentGv + 1;

  const plEdits = await runPool(plPlacedOk, CONCURRENCY, async ({ c, placed }) => {
    const r = await req(pEdit, 'POST', '/api/orders', {
      token: c.token,
      ip: c.ip,
      device: c.device,
      body: { orders: [{ ...placed, items: [placed.items.find((it) => it.productId === 'p-price-lock')] }] }
    });
    return (r.j.syncedOrders || []).find((x) => x.id === placed.id);
  });
  const plLockedOk = plEdits.filter((ord) => ord && ord.items.length === 1 && Number(ord.items[0].price) === 800 && Number(ord.totalPrice) === 800);
  ck('BUG-SIM-06: editing pending order keeps locked lower unit price 800 (not 1400)', plLockedOk.length === 30, `${plLockedOk.length}/30`);

  // Cancel / remove-all (15 explicit cancel, 15 empty items = auto-cancel)
  const cancelRes = await runPool(cancelEditors, CONCURRENCY, async (c, idx) => {
    const o = buildOrderPayload(
      c,
      [{ productId: 'p-2-0', name: 'Item 2-0', imageUrl: '/x.jpg', price: 700, quantity: 1, selectedSize: 'M' }],
      { promoCode: 'WELCOME10' }
    );
    const cr = await req(pEdit, 'POST', '/api/orders', { token: c.token, ip: c.ip, device: c.device, body: { orders: [o] } });
    const placed = (cr.j.syncedOrders || []).find((x) => x.id === o.id);
    if (!placed) return false;
    const patch = idx < 15 ? { ...placed, status: 'cancelled' } : { ...placed, items: [] };
    const er = await req(pEdit, 'POST', '/api/orders', { token: c.token, ip: c.ip, device: c.device, body: { orders: [patch] } });
    const after = (er.j.syncedOrders || []).find((x) => x.id === placed.id);
    return after?.status === 'cancelled' && after?.promoUsageReleased === true;
  });
  ck('Cancel & remove-all cancel orders and release promo usage', cancelRes.filter(Boolean).length === 30, `${cancelRes.filter(Boolean).length}/30`);

  // ── Phase 8: Partial-OOS & Restock-Orders (BUG-SIM-02 & BUG-SIM-07) ──
  const pOos = newPhase('8. partial-OOS & restock (BUG-SIM-02/07)');
  const partialWatchers = oosWatchers.slice(0, 40);
  const fullOosWatchers = oosWatchers.slice(40, 80);

  const partialPlaced = await runPool(partialWatchers, CONCURRENCY, async (c) => {
    const o = buildOrderPayload(c, [
      { productId: 'p-partial-a', name: 'Partial A Tee', imageUrl: '/x.jpg', price: 700, quantity: 1, selectedSize: 'M' },
      { productId: 'p-partial-b', name: 'Partial B Cap', imageUrl: '/x.jpg', price: 500, quantity: 1, selectedSize: 'Free' }
    ]);
    const r = await req(pOos, 'POST', '/api/orders', { token: c.token, ip: c.ip, device: c.device, body: { orders: [o] } });
    return { c, placed: (r.j.syncedOrders || []).find((x) => x.id === o.id) };
  });
  const partialOk = partialPlaced.filter((x) => x.placed);
  ck('BUG-SIM-02 setup: 40 partial-OOS multi-item orders placed', partialOk.length === 40, `${partialOk.length}/40`);

  if (partialOk.length > 0) {
    const oosPartRes = await req(pOos, 'POST', '/api/stock/out-of-stock', {
      token: M,
      body: { orderId: partialOk[0].placed.id, productIds: ['p-partial-a'] }
    });
    ck('Manager marked p-partial-a out of stock (cascading partial OOS)', oosPartRes.status === 200 && oosPartRes.j.partial === true, oosPartRes.text);
    const syncAfterPart = await req(pOos, 'GET', '/api/sync', { token: O });
    const partialIds = new Set(partialOk.map((x) => x.placed.id));
    const afterPartOrders = (syncAfterPart.j.orders || []).filter((o) => partialIds.has(o.id));
    const cleanedResv = afterPartOrders.every((o) => o.stockReserved && o.stockReserved['p-partial-a'] === undefined && o.stockReserved['p-partial-b'] === 1);
    ck('BUG-SIM-02: p-partial-a removed from stockReserved on all 40 partial-OOS orders', cleanedResv, JSON.stringify(afterPartOrders[0]?.stockReserved));

    // Restock p-partial-a, then cancel one partial order -> verify p-partial-a stockQty stays unlimited (not phantom incremented)
    const restockPart = await req(pOos, 'POST', '/api/stock/restock', { token: O, body: { productId: 'p-partial-a' } });
    ck('Owner restocked p-partial-a', restockPart.status === 200 && restockPart.j.ok, restockPart.text);
    await req(pOos, 'POST', '/api/orders', {
      token: M,
      body: { orders: [{ id: partialOk[0].placed.id, status: 'cancelled' }] }
    });
    const syncAfterPartCancel = await req(pOos, 'GET', '/api/sync', { token: O });
    const partAProd = (syncAfterPartCancel.j.groups || []).flatMap((g) => g.items || []).find((it) => it.id === 'p-partial-a');
    ck('BUG-SIM-02: cancelling partial-OOS order after restock creates zero phantom stockQty', !partAProd?.isOutOfStock && (partAProd?.stockQty === undefined || partAProd?.stockQty === null), JSON.stringify({ isOOS: partAProd?.isOutOfStock, qty: partAProd?.stockQty }));
  }

  // BUG-SIM-07: Activate a live kids categorySale with lowStockMap['p-oos-full'] = 60 (leaves men/women prices untouched),
  // then run full OOS on p-oos-full followed by POST /api/stock/restock-orders
  const enableKidsSale = await req(pOos, 'PUT', '/api/settings', {
    token: O,
    body: {
      partial: true,
      settings: {
        categorySale: {
          active: true,
          allCategories: false,
          categoryIds: ['kids'],
          salePrice: 0,
          discountPercent: 10,
          timerValue: 2,
          timerUnit: 'hours',
          startedAt: Date.now(),
          lowStockMap: { 'p-oos-full': 60 }
        }
      }
    }
  });
  ck('Enabled live kids sale with lowStockMap for p-oos-full=60', enableKidsSale.status === 200 && enableKidsSale.j.ok, enableKidsSale.text);

  const fullOosPlaced = await runPool(fullOosWatchers, CONCURRENCY, async (c) => {
    const o = buildOrderPayload(
      c,
      [{ productId: 'p-oos-full', name: 'Full OOS Hoodie', imageUrl: '/x.jpg', price: 1500, quantity: 1, selectedSize: 'L' }],
      { promoCode: 'WELCOME10' }
    );
    const r = await req(pOos, 'POST', '/api/orders', { token: c.token, ip: c.ip, device: c.device, body: { orders: [o] } });
    return { c, placed: (r.j.syncedOrders || []).find((x) => x.id === o.id) };
  });
  const fullOosOk = fullOosPlaced.filter((x) => x.placed);
  ck('BUG-SIM-07 setup: 40 full-OOS orders placed', fullOosOk.length === 40, `${fullOosOk.length}/40`);
  if (fullOosOk.length > 0) {
    const fullOosRes = await req(pOos, 'POST', '/api/stock/out-of-stock', {
      token: M,
      body: { orderId: fullOosOk[0].placed.id, productIds: ['p-oos-full'] }
    });
    ck('Manager marked p-oos-full OOS (cascading full decline)', fullOosRes.status === 200 && fullOosRes.j.ok, fullOosRes.text);
    const restockOrdersRes = await req(pOos, 'POST', '/api/stock/restock-orders', {
      token: O,
      body: { orderIds: fullOosOk.map((x) => x.placed.id) }
    });
    ck('Owner ran /api/stock/restock-orders for all 40 orders', restockOrdersRes.status === 200 && restockOrdersRes.j.productsBack === 1, restockOrdersRes.text);
    const syncAfterRestockOrders = await req(pOos, 'GET', '/api/sync', { token: O });
    const oosFullProd = (syncAfterRestockOrders.j.groups || []).flatMap((g) => g.items || []).find((it) => it.id === 'p-oos-full');
    const lowMapFull = syncAfterRestockOrders.j.settings?.categorySale?.lowStockMap?.['p-oos-full'];
    ck(
      'BUG-SIM-07: restock-orders clears isOutOfStock, stockQty, and lowStockMap (not stuck at 0)',
      !oosFullProd?.isOutOfStock && (oosFullProd?.stockQty === undefined || oosFullProd?.stockQty === null) && lowMapFull === undefined,
      JSON.stringify({ isOOS: oosFullProd?.isOutOfStock, qty: oosFullProd?.stockQty, lowMap: lowMapFull })
    );
    // Customer marks restocked inbox message as read
    const msgCust = fullOosOk[0].c;
    const custSyncMsgs = await req(pOos, 'GET', '/api/sync', { token: msgCust.token, ip: msgCust.ip, device: msgCust.device });
    const msgIds = (custSyncMsgs.j.messages || []).map((m) => m.id).filter(Boolean);
    if (msgIds.length > 0) {
      const rd = await req(pOos, 'POST', '/api/messages/read', { token: msgCust.token, ip: msgCust.ip, device: msgCust.device, body: { ids: msgIds } });
      ck('Restocked customer marked inbox messages read', rd.status === 200 && rd.j.ok, rd.text);
    }
  }
  await req(pOos, 'PUT', '/api/settings', {
    token: O,
    body: {
      partial: true,
      settings: {
        categorySale: { active: false, allCategories: false, categoryIds: [], salePrice: 0, discountPercent: 0, timerValue: 0 }
      }
    }
  });

  // ── Phase 9: 300 Standard Shoppers Placing Orders + Driver Delivery Lifecycle + BUG-SIM-03 ──
  const pStd = newPhase('9. standard orders (300 shoppers)');
  const tStd = performance.now();
  const stdPlaced = await runPool(standardShoppers, CONCURRENCY, async (c, idx) => {
    const useCombo = idx % 10 === 0;
    const item = useCombo
      ? { productId: 'p-combo-1', comboPartId: 'cp-hat', name: 'Winter Combo Pack', imageUrl: '/x.jpg', price: 700, quantity: 1, selectedSize: 'M' }
      : { productId: `p-${idx % 30}-${idx % 4}`, name: `Item ${idx % 30}-${idx % 4}`, imageUrl: '/x.jpg', price: 500, quantity: (idx % 2) + 1, selectedSize: 'M' };
    const useWelcome = idx % 8 === 0;
    const o = buildOrderPayload(c, [item], useWelcome ? { promoCode: 'WELCOME10' } : {});
    const r = await req(pStd, 'POST', '/api/orders', { token: c.token, ip: c.ip, device: c.device, body: { orders: [o] } });
    return { c, placed: (r.j.syncedOrders || []).find((x) => x.id === o.id), useWelcome };
  });
  pStd.secs = (performance.now() - tStd) / 1000;
  const stdOk = stdPlaced.filter((x) => x.placed);
  ck('All 300 standard shoppers placed orders (incl. combos & WELCOME10)', stdOk.length === 300, `${stdOk.length}/300`);

  // BUG-SIM-03: Manager accepts a WELCOME10 order, then cancels it -> verify promo usedCount drops
  const pStaff = newPhase('10. manager & driver lifecycle + BUG-SIM-03');
  const welcomeOrderEntry = stdOk.find((x) => x.useWelcome && x.placed?.promoCode === 'WELCOME10');
  if (welcomeOrderEntry) {
    const pBefore = await req(pStaff, 'GET', '/api/promos', { token: O });
    const wBefore = Number((pBefore.j.promos || []).find((p) => p.code === 'WELCOME10')?.usedCount || 0);
    const accRes = await req(pStaff, 'POST', '/api/orders', {
      token: M,
      body: { orders: [{ id: welcomeOrderEntry.placed.id, status: 'accepted' }] }
    });
    const mgrCancelRes = await req(pStaff, 'POST', '/api/orders', {
      token: M,
      body: { orders: [{ id: welcomeOrderEntry.placed.id, status: 'cancelled' }] }
    });
    const owCancelRes = await req(pStaff, 'POST', '/api/orders', {
      token: O,
      body: { orders: [{ id: welcomeOrderEntry.placed.id, status: 'cancelled' }] }
    });
    const pAfter = await req(pStaff, 'GET', '/api/promos', { token: O });
    const wAfter = Number((pAfter.j.promos || []).find((p) => p.code === 'WELCOME10')?.usedCount || 0);
    ck(
      'Manager cannot cancel an already-accepted order (forward-only guard)',
      (mgrCancelRes.j.refused || []).length === 1,
      mgrCancelRes.text
    );
    ck(
      'BUG-SIM-03: owner cancelling an accepted order releases promo usage',
      accRes.status === 200 && owCancelRes.status === 200 && !(owCancelRes.j.refused || []).length && wAfter === wBefore - 1,
      `before=${wBefore}, after=${wAfter}, owRefused=${JSON.stringify(owCancelRes.j.refused)}`
    );
  }

  // Advance 10 standard orders through full manager -> packing -> driver -> GPS track -> completed
  const deliveryBatch = stdOk.filter((x) => !x.useWelcome).slice(0, 10);
  let deliveredCount = 0;
  for (const { placed } of deliveryBatch) {
    await req(pStaff, 'POST', '/api/orders', { token: M, body: { orders: [{ id: placed.id, status: 'accepted' }] } });
    await req(pStaff, 'POST', '/api/orders', { token: M, body: { orders: [{ id: placed.id, status: 'accepted', packingAt: new Date().toISOString() }] } });
    await req(pStaff, 'POST', `/api/v1/integration/orders/${placed.id}/assign-driver`, { token: M, body: { driverId } });
    const dHeaders = { 'x-driver-key': driverCode, 'x-device-name': 'Sim Phone' };
    const take = await req(pStaff, 'POST', `/api/v1/driver/orders/${placed.id}/action`, { device: driverDev, headers: dHeaders, body: { action: 'out_for_delivery' } });
    const trk = await req(pStaff, 'POST', `/api/v1/driver/orders/${placed.id}/track`, { device: driverDev, headers: dHeaders, body: { lat: 27.7172, lng: 85.324, accuracy: 12, minutes: 10 } });
    const done = await req(pStaff, 'POST', `/api/v1/driver/orders/${placed.id}/action`, { device: driverDev, headers: dHeaders, body: { action: 'completed' } });
    if (take.status === 200 && trk.status === 200 && done.status === 200) deliveredCount++;
  }
  ck('Driver completed 10 full deliveries with GPS tracking', deliveredCount === 10, `${deliveredCount}/10`);

  // Illegal transition refusal: completed -> pending must be refused
  if (deliveryBatch.length > 0) {
    const illRes = await req(pStaff, 'POST', '/api/orders', {
      token: M,
      body: { orders: [{ id: deliveryBatch[0].placed.id, status: 'pending' }] }
    });
    ck('Illegal status transition (completed -> pending) refused', (illRes.j.refused || []).length === 1, illRes.text);
  }

  // ── Phase 11: 90 Chatters, Reporters & Verified Reviewers ──
  const pChat = newPhase('11. chatters, reporters & reviews (90)');
  const chatOrders = await runPool(chatters, CONCURRENCY, async (c, idx) => {
    const o = buildOrderPayload(c, [{ productId: 'p-3-0', name: 'Item 3-0', imageUrl: '/x.jpg', price: 800, quantity: 1, selectedSize: 'M' }]);
    const r = await req(pChat, 'POST', '/api/orders', { token: c.token, ip: c.ip, device: c.device, body: { orders: [o] } });
    return { c, placed: (r.j.syncedOrders || []).find((x) => x.id === o.id), idx };
  });
  const chatSent = await runPool(chatOrders, CONCURRENCY, ({ c, placed, idx }) =>
    req(pChat, 'POST', '/api/chat/messages', {
      token: c.token,
      ip: c.ip,
      device: c.device,
      body: { channel: idx % 2 === 0 ? 'owner' : 'manager', text: `Hello from chatter ${idx}`, orderNumber: placed?.orderNumber }
    })
  );
  ck('All 90 customers sent direct chat messages', chatSent.filter((r) => r.status === 200 && r.j.ok).length === 90, `${chatSent.filter((r) => r.status === 200).length}/90`);
  const owReply = await req(pChat, 'POST', '/api/chat/messages', { token: O, body: { customerNumber: chatters[0].customerNumber, text: 'Owner reply ok!' } });
  const mgReply = await req(pChat, 'POST', '/api/chat/messages', { token: M, body: { customerNumber: chatters[1].customerNumber, text: 'Manager reply ok!' } });
  ck('Owner and Manager replied to direct chats', owReply.status === 200 && mgReply.status === 200);

  // Reports
  const repRes = await runPool(chatters.slice(0, 15), 15, (c, i) =>
    req(pChat, 'POST', '/api/reports', { token: c.token, ip: c.ip, device: c.device, body: { text: `Simulated report item ${i} checking bug grouping` } })
  );
  ck('15 customers submitted issue reports', repRes.filter((r) => r.status === 200 && r.j.ok).length === 15);

  // Verified buyer review on a completed order from deliveryBatch
  const revBuyer = deliveryBatch[0];
  const revPid = revBuyer.placed.items[0].productId;
  const revPost = await req(pChat, 'POST', '/api/feedback', {
    token: revBuyer.c.token,
    ip: revBuyer.c.ip,
    device: revBuyer.c.device,
    body: { productId: revPid, rating: 5, comment: 'Great quality delivered fast!' }
  });
  ck('Verified buyer posted product review', revPost.status === 200 && revPost.j.ok && Boolean(revPost.j.id), revPost.text);
  if (revPost.j.id) {
    const hideRev = await req(pChat, 'POST', `/api/owner/feedback/${revPost.j.id}/hide`, { token: O, body: { hidden: true } });
    const unhideRev = await req(pChat, 'POST', `/api/owner/feedback/${revPost.j.id}/hide`, { token: O, body: { hidden: false } });
    ck('Owner hid and unhid verified review', hideRev.status === 200 && unhideRev.status === 200);
  }

  // ── Phase 12: 80 Profile, PIN, Preference & Photo Mutators ──
  const pProf = newPhase('12. profile/prefs/photo mutators (80)');
  const profOk = await runPool(profileMutators, CONCURRENCY, async (c, idx) => {
    const u = await req(pProf, 'POST', '/api/customers/update', {
      token: c.token,
      ip: c.ip,
      device: c.device,
      body: { customerNumber: c.customerNumber, data: { place: `Updated Lane ${idx}`, pin: { lat: 27.71 + idx * 0.0001, lng: 85.32 } } }
    });
    const pref = await req(pProf, 'POST', '/api/customers/preferences', {
      token: c.token,
      ip: c.ip,
      device: c.device,
      body: idx % 2 === 0 ? { closeGridPopup: false, gridAnimations: idx % 3 === 0 } : { closeGridPopup: true, gridAnimations: false }
    });
    if (idx < 10) {
      const upPhoto = await req(pProf, 'PUT', '/api/customers/me/photo', {
        token: c.token,
        ip: c.ip,
        device: c.device,
        body: { data: `data:image/png;base64,${TINY_PNG_B64}` }
      });
      const info = await req(pProf, 'GET', '/api/customers/me/photo-info', { token: c.token, ip: c.ip, device: c.device });
      const del = idx % 2 === 0 ? await req(pProf, 'DELETE', '/api/customers/me/photo', { token: c.token, ip: c.ip, device: c.device }) : { status: 200 };
      return u.status === 200 && pref.status === 200 && upPhoto.status === 200 && info.status === 200 && del.status === 200;
    }
    return u.status === 200 && pref.status === 200;
  });
  ck('80 profile/prefs/photo mutators succeeded', profOk.filter(Boolean).length === 80, `${profOk.filter(Boolean).length}/80`);

  const badPrefRes = await req(pProf, 'POST', '/api/customers/preferences', {
    token: profileMutators[0].token,
    ip: profileMutators[0].ip,
    device: profileMutators[0].device,
    body: { closeGridPopup: true, gridAnimations: true }
  });
  ck('Invalid preferences combo (closeGridPopup=true, gridAnimations=true) refused 400', badPrefRes.status === 400, badPrefRes.text);

  // Verify single-device eviction (CUSTOMER_MAX_DEVICES=1) & PIN change updates credentials
  const pinCust = profileMutators[79];
  const secondDev = devFor('pin-second');
  const otherTokRes = await req(pProf, 'POST', '/api/customers/login', {
    body: { identifier: pinCust.phone, pin: CUST_PIN },
    ip: pinCust.ip,
    device: secondDev
  });
  const oldEvictedCheck = await req(pProf, 'GET', '/api/sync', { token: pinCust.token, ip: pinCust.ip, device: pinCust.device });
  const chPin = await req(pProf, 'POST', '/api/customers/change-pin', {
    token: otherTokRes.j.token,
    ip: pinCust.ip,
    device: secondDev,
    body: { currentPin: CUST_PIN, newPin: '6193' }
  });
  const oldPinFail = await req(pProf, 'POST', '/api/customers/login', {
    body: { identifier: pinCust.phone, pin: CUST_PIN },
    ip: pinCust.ip,
    device: devFor('pin-old-try')
  });
  const newPinOk = await req(pProf, 'POST', '/api/customers/login', {
    body: { identifier: pinCust.phone, pin: '6193' },
    ip: pinCust.ip,
    device: devFor('pin-new-try')
  });
  ck(
    'Single-device session eviction & PIN change enforced (old PIN 401, new PIN 200)',
    otherTokRes.status === 200 &&
      oldEvictedCheck.j.authenticated === false &&
      oldEvictedCheck.j.replaced === true &&
      chPin.status === 200 &&
      oldPinFail.status === 401 &&
      newPinOk.status === 200,
    `secondLogin=${otherTokRes.status}, auth=${oldEvictedCheck.j.authenticated}, replaced=${oldEvictedCheck.j.replaced}, chPin=${chPin.status}, oldPin=${oldPinFail.status}, newPin=${newPinOk.status}`
  );

  // ── Phase 13: 80 Guest & SEO Crawlers + Zero Secret Leaks ──
  const pGuest = newPhase('13. guest & SEO crawlers (80)');
  const guestPaths = ['/', '/api/sync', '/api/public/catalog', '/robots.txt', '/llms.txt', '/sitemap.xml', '/feeds/google-shopping.xml', '/api/feedback/summary'];
  const guestHits = await runPool(Array.from({ length: guestCount }, (_, i) => i), CONCURRENCY, (i) =>
    req(pGuest, 'GET', guestPaths[i % guestPaths.length], { ip: ipFor(1200 + i), device: devFor(`g${i}`) })
  );
  const leaked = guestHits.some((r) => /TOP_SECRET_SUPPLIER|"costPrice"|p-hidden-secret|loginPinHash/.test(r.text));
  const hiddenProd = await req(pGuest, 'GET', '/api/public/products/p-hidden-secret', { ip: ipFor(1299) });
  const ogImg = await req(pGuest, 'GET', '/api/og/storefront.jpg', { ip: ipFor(1298) });
  ck('80 guest & SEO crawlers returned 0 secret/hidden-item leaks', !leaked && hiddenProd.status === 404, `leaked=${leaked}, hiddenStatus=${hiddenProd.status}`);
  ck('OG storefront image endpoint healthy', ogImg.status === 200 || ogImg.status === 404, `status=${ogImg.status}`);

  // ── Phase 14: 10 Mid-Session Blacklisted Customers (BUG-SIM-04) ──
  const pBl = newPhase('14. blacklisted session lock (BUG-SIM-04)');
  for (const bc of blacklisted) {
    const blRes = await req(pBl, 'POST', '/api/owner/blacklist', {
      token: O,
      body: { customerNumber: bc.customerNumber, blockPhone: true, blockEmail: true, reason: 'Sim fraud test' }
    });
    if (blRes.status !== 200) ck(`Blacklist ${bc.customerNumber}`, false, blRes.text);
  }
  const blChecks = await runPool(blacklisted, 10, async (bc) => {
    const rSync = await req(pBl, 'GET', '/api/sync', { token: bc.token, ip: bc.ip, device: bc.device });
    const rOrd = await req(pBl, 'POST', '/api/orders', { token: bc.token, ip: bc.ip, device: bc.device, body: { orders: [buildOrderPayload(bc, [{ productId: 'p-0-0', price: 500, quantity: 1 }])] } });
    const rMsg = await req(pBl, 'POST', '/api/messages/read', { token: bc.token, ip: bc.ip, device: bc.device, body: { ids: ['x'] } });
    const rRep = await req(pBl, 'POST', '/api/reports', { token: bc.token, ip: bc.ip, device: bc.device, body: { text: 'Blocked report test' } });
    const rFb = await req(pBl, 'POST', '/api/feedback', { token: bc.token, ip: bc.ip, device: bc.device, body: { productId: 'p-0-0', rating: 5, comment: 'bad' } });
    const rFbDel = await req(pBl, 'DELETE', '/api/feedback/fake-id', { token: bc.token, ip: bc.ip, device: bc.device });
    const rPhInfo = await req(pBl, 'GET', '/api/customers/me/photo-info', { token: bc.token, ip: bc.ip, device: bc.device });
    const rPhPut = await req(pBl, 'PUT', '/api/customers/me/photo', { token: bc.token, ip: bc.ip, device: bc.device, body: { data: `data:image/png;base64,${TINY_PNG_B64}` } });
    const rPhDel = await req(pBl, 'DELETE', '/api/customers/me/photo', { token: bc.token, ip: bc.ip, device: bc.device });
    const syncBlocked = rSync.status === 200 && rSync.j.authenticated === false && rSync.j.blacklisted === true;
    const routes403 = [rOrd, rMsg, rRep, rFb, rFbDel, rPhInfo, rPhPut, rPhDel];
    return syncBlocked && routes403.every((x) => x.status === 403 && x.j.blacklisted === true);
  });
  ck('BUG-SIM-04: all 10 mid-session blacklisted customers blocked (/api/sync unauth+blacklisted, 8 routes 403)', blChecks.filter(Boolean).length === 10, `${blChecks.filter(Boolean).length}/10`);

  // Unblacklist 2 and confirm login restored
  let unblOk = 0;
  for (const bc of blacklisted.slice(0, 2)) {
    const u = await req(pBl, 'POST', '/api/owner/unblacklist', { token: O, body: { customerNumber: bc.customerNumber } });
    const lg = await req(pBl, 'POST', '/api/customers/login', { body: { identifier: bc.phone, pin: CUST_PIN }, ip: bc.ip, device: devFor(`unbl-${bc.customerNumber}`) });
    if (u.status === 200 && lg.status === 200 && lg.j.token) unblOk++;
  }
  ck('Owner unblacklisted 2 customers and login restored', unblOk === 2, `${unblOk}/2`);

  // ── Phase 15: 70 Adversarial Fuzzers + Legacy PIN-less Customer (BUG-SIM-05) ──
  const pAdv = newPhase('15. adversarial fuzzers (70) & legacy');
  const forgedCustomer = fuzzers[0];
  const forgedO = buildOrderPayload(
    forgedCustomer,
    [{ productId: 'p-big-2500', name: 'Forged', price: 1, quantity: 1, selectedSize: 'L' }],
    { totalPrice: 1, deliveryCharge: 0, payment: 'paid', status: 'completed' }
  );
  const forgedRes = await req(pAdv, 'POST', '/api/orders', { token: forgedCustomer.token, ip: forgedCustomer.ip, device: forgedCustomer.device, body: { orders: [forgedO] } });
  const fp = (forgedRes.j.syncedOrders || []).find((x) => x.id === forgedO.id);
  ck(
    'Forged price/total/delivery/payment/status overwritten by server',
    fp && fp.totalPrice === 2500 && fp.deliveryCharge === DELIVERY_FEE && fp.status === 'pending' && fp.payment === undefined,
    JSON.stringify(fp)
  );

  // BUG-SIM-05: hidden-product promo oracle
  const oracleRes = await req(pAdv, 'POST', '/api/promos/check', {
    token: fuzzers[1].token,
    ip: fuzzers[1].ip,
    device: fuzzers[1].device,
    body: { code: 'WELCOME10', productId: 'p-hidden-secret', quantity: 1 }
  });
  ck('BUG-SIM-05: promo check rejects hidden unpublished product (404, no price leak)', oracleRes.status === 404, oracleRes.text);

  // Legacy PIN-less customer blocked 403 on all sensitive routes
  const legChecks = await Promise.all([
    req(pAdv, 'GET', '/api/promos/usage/WELCOME10', { token: legacyCust.token, ip: legacyCust.ip, device: legacyCust.device }),
    req(pAdv, 'POST', '/api/promos/check', { token: legacyCust.token, ip: legacyCust.ip, device: legacyCust.device, body: { code: 'WELCOME10', productId: 'p-0-0', quantity: 1 } }),
    req(pAdv, 'POST', '/api/messages/read', { token: legacyCust.token, ip: legacyCust.ip, device: legacyCust.device, body: { ids: ['x'] } }),
    req(pAdv, 'POST', '/api/reports', { token: legacyCust.token, ip: legacyCust.ip, device: legacyCust.device, body: { text: 'legacy report' } }),
    req(pAdv, 'POST', '/api/feedback', { token: legacyCust.token, ip: legacyCust.ip, device: legacyCust.device, body: { productId: 'p-0-0', rating: 5, comment: 'legacy' } }),
    req(pAdv, 'DELETE', '/api/feedback/fake-id', { token: legacyCust.token, ip: legacyCust.ip, device: legacyCust.device }),
    req(pAdv, 'GET', '/api/customers/me/photo-info', { token: legacyCust.token, ip: legacyCust.ip, device: legacyCust.device }),
    req(pAdv, 'PUT', '/api/customers/me/photo', { token: legacyCust.token, ip: legacyCust.ip, device: legacyCust.device, body: { data: `data:image/png;base64,${TINY_PNG_B64}` } }),
    req(pAdv, 'DELETE', '/api/customers/me/photo', { token: legacyCust.token, ip: legacyCust.ip, device: legacyCust.device })
  ]);
  ck('BUG-SIM-04/05: PIN-less legacy customer blocked 403 on all 9 routes', legChecks.every((r) => r.status === 403), legChecks.map((r) => r.status).join(','));

  // IDOR, privilege escalation, unverified review, malformed JSON
  const advResults = await runPool(fuzzers.slice(2), CONCURRENCY, async (c, idx) => {
    const mode = idx % 5;
    if (mode === 0) {
      // Customer tries owner endpoints
      const r = await req(pAdv, 'GET', '/api/promos', { token: c.token, ip: c.ip, device: c.device });
      return r.status === 403 || r.status === 401;
    }
    if (mode === 1) {
      // IDOR edit another customer's profile
      const r = await req(pAdv, 'POST', '/api/customers/update', {
        token: c.token,
        ip: c.ip,
        device: c.device,
        body: { customerNumber: standardShoppers[0].customerNumber, data: { place: 'HACKED' } }
      });
      return r.status === 403;
    }
    if (mode === 2) {
      // Unverified buyer review attempt
      const r = await req(pAdv, 'POST', '/api/feedback', {
        token: c.token,
        ip: c.ip,
        device: c.device,
        body: { productId: 'p-big-2500', rating: 1, comment: 'Fake review' }
      });
      return r.status === 403;
    }
    if (mode === 3) {
      // Customer tries PUT /api/groups & GET /api/sales/ledger
      const r1 = await req(pAdv, 'PUT', '/api/groups', { token: c.token, ip: c.ip, device: c.device, body: { groups: [] } });
      const r2 = await req(pAdv, 'GET', '/api/sales/ledger', { token: c.token, ip: c.ip, device: c.device });
      return r1.status === 403 && r2.status === 403;
    }
    // Malformed JSON fuzz
    const r = await req(pAdv, 'POST', '/api/orders', {
      token: c.token,
      ip: c.ip,
      device: c.device,
      headers: { 'Content-Type': 'application/json' },
      rawBody: '{"orders":[{"id":bad'
    });
    return r.status >= 400 && r.status < 500;
  });
  ck('68 adversarial fuzzer probes all rejected safely (4xx, 0 5xx)', advResults.filter(Boolean).length === 68, `${advResults.filter(Boolean).length}/68`);

  // Extra 80 active browsers polling /api/sync (so all 900 pre-seeded + 150 live + 1 legacy participated!)
  const pPoll = newPhase('16. spare browsers polling (80)');
  const pollHits = await runPool(spareKeep, CONCURRENCY, (c) =>
    req(pPoll, 'GET', '/api/sync?gv=0&sv=0&ov=0&mv=0', { token: c.token, ip: c.ip, device: c.device })
  );
  ck('80 additional signed-in shoppers polled /api/sync cleanly', pollHits.every((r) => r.status === 200));

  // ── Phase 17: Owner Ops, SEO, Ledger, Data-Heal ──
  const pOps = newPhase('17. owner ops/seo/data-heal');
  const opsSummary = await req(pOps, 'GET', '/api/ops/summary', { token: O });
  const seoAudit = await req(pOps, 'GET', '/api/owner/seo/audit', { token: O });
  const ledger = await req(pOps, 'GET', '/api/sales/ledger', { token: O });
  const repList = await req(pOps, 'GET', '/api/reports', { token: O });
  const dailyRep = await req(pOps, 'GET', '/api/v1/integration/daily-report', { token: O });
  const intProds = await req(pOps, 'GET', '/api/v1/integration/products', { token: O });
  const intCusts = await req(pOps, 'GET', '/api/v1/integration/customers', { token: O });
  const owFb = await req(pOps, 'GET', '/api/owner/feedback', { token: O });
  const keysBk = await req(pOps, 'GET', '/api/ops/keys-backup', { token: O });
  const heal = await req(pOps, 'POST', '/api/ops/data-heal', { token: O });
  ck(
    'Owner ops/seo/ledger/reports/integration/data-heal endpoints all healthy',
    [opsSummary, seoAudit, ledger, repList, dailyRep, intProds, intCusts, owFb, keysBk, heal].every((r) => r.status === 200),
    [opsSummary, seoAudit, ledger, repList, dailyRep, intProds, intCusts, owFb, keysBk, heal].map((r) => r.status).join(',')
  );

  // Snapshot counts before cold restart
  const preRestartSync = await req(pOps, 'GET', '/api/sync', { token: O });
  const preOrdersCount = (preRestartSync.j.orders || []).length;
  const prePromosCount = (preRestartSync.j.promos || []).length || (await req(pOps, 'GET', '/api/promos', { token: O })).j.promos?.length || 0;
  const preReviewsCount = (owFb.j.reviews || []).length;

  // ── Phase 18: Cold Restart Durability Audit ──
  const pRestart = newPhase('18. cold-restart durability');
  await sleep(800);
  await stopServer(false);
  let validJson = false;
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'store.json'), 'utf8'));
    validJson = Array.isArray(saved.orders) && saved.orders.length === preOrdersCount && Array.isArray(saved.customers) && saved.customers.length === 1051;
    ck('store.json valid JSON with exact 1,051 customers & orders before restart', validJson, `orders=${saved.orders?.length}/${preOrdersCount}, customers=${saved.customers?.length}/1051`);
  } catch (e) {
    ck('store.json valid JSON before restart', false, String(e));
  }

  const up2 = await startServer(true);
  ck('Server cold-restarted cleanly on same DATA_DIR', up2);
  if (up2) {
    const O2 = (await req(pRestart, 'POST', '/api/auth/login', { body: { role: 'owner', id: 'owner', password: OWNER_PASS }, ip: '10.99.0.1', device: 'sim-owner-dev' })).j.token;
    const postSync = await req(pRestart, 'GET', '/api/sync', { token: O2 });
    const postPromos = await req(pRestart, 'GET', '/api/promos', { token: O2 });
    const postFb = await req(pRestart, 'GET', '/api/owner/feedback', { token: O2 });
    const postOrdersCount = (postSync.j.orders || []).length;
    const postFlash = (postPromos.j.promos || []).find((p) => p.code === 'FLASH25');
    const postBlCheck = await req(pRestart, 'GET', '/api/sync', { token: blacklisted[5].token, ip: blacklisted[5].ip, device: blacklisted[5].device });
    const postTrashGroup = (postSync.j.groups || []).some((g) => g.id === 'g-trash-test');
    const postOosFull = (postSync.j.groups || []).flatMap((g) => g.items || []).find((it) => it.id === 'p-oos-full');
    ck('Orders survived cold restart', postOrdersCount === preOrdersCount, `${postOrdersCount} vs ${preOrdersCount}`);
    ck('Promos & FLASH25 usedCount=25 survived cold restart', (postPromos.j.promos || []).length === prePromosCount && Number(postFlash?.usedCount) === 25);
    ck('Reviews survived cold restart', (postFb.j.reviews || []).length === preReviewsCount);
    ck('Recovered trash group survived cold restart', postTrashGroup);
    ck('Restocked p-oos-full state survived cold restart', !postOosFull?.isOutOfStock && postOosFull?.stockQty == null);
    ck('Blacklist revocation survived cold restart', postBlCheck.status === 200 && postBlCheck.j.authenticated === false && postBlCheck.j.blacklisted === true, `status=${postBlCheck.status}, auth=${postBlCheck.j.authenticated}, bl=${postBlCheck.j.blacklisted}`);
  }

  // Global zero unexpected 5xx & zero dropped connection invariants
  const totalReq = phases.reduce((s, p) => s + p.ms.length, 0);
  const total5xx = phases.reduce((s, p) => s + p.serverErr, 0);
  const totalExpected503 = phases.reduce((s, p) => s + (p.expected503 || 0), 0);
  const totalNet = phases.reduce((s, p) => s + p.network, 0);
  ck('Zero unexpected 5xx server errors across entire simulation', total5xx === 0, `unexpected5xx=${total5xx}, expectedSmtp503=${totalExpected503}`);
  ck('Zero dropped network connections across entire simulation', totalNet === 0, `dropped=${totalNet}`);

  const elapsedSec = ((performance.now() - tAll) / 1000).toFixed(1);
  console.log('\n| Phase | Reqs | OK | 4xx | Exp503 | 5xx | Net | Med ms | p95 ms | Max ms |');
  console.log('|---|---|---|---|---|---|---|---|---|---|');
  const summaryRows = phases.map((p) => {
    const row = {
      name: p.name,
      reqs: p.ms.length,
      ok: p.ok,
      clientErr: p.clientErr,
      expected503: p.expected503 || 0,
      serverErr: p.serverErr,
      network: p.network,
      medMs: pct(p, 0.5),
      p95Ms: pct(p, 0.95),
      maxMs: Math.round(p.ms.length ? Math.max(...p.ms) : 0)
    };
    console.log(`| ${row.name} | ${row.reqs} | ${row.ok} | ${row.clientErr} | ${row.expected503} | ${row.serverErr} | ${row.network} | ${row.medMs} | ${row.p95Ms} | ${row.maxMs} |`);
    return row;
  });

  if (SIM_JSON_OUT) {
    fs.mkdirSync(path.dirname(SIM_JSON_OUT), { recursive: true });
    fs.writeFileSync(
      SIM_JSON_OUT,
      JSON.stringify(
        {
          totalActors: 1 + 1 + 1 + 1051,
          breakdown: { owner: 1, manager: 1, driver: 1, customers: 1051, liveSignups: 150, preSeeded: 900, legacyNoPin: 1 },
          totalRequests: totalReq,
          totalExpected503,
          total5xx,
          totalNetworkErrors: totalNet,
          elapsedSec: Number(elapsedSec),
          pass,
          fail,
          failures,
          phases: summaryRows,
          checks
        },
        null,
        2
      )
    );
  }
  console.log(`\nActors: 1,054 (1 Owner, 1 Manager, 1 Driver, 1,051 Customers) | Requests: ${totalReq} | Exp503: ${totalExpected503} | Unexpected 5xx: ${total5xx} | Dropped: ${totalNet} | Time: ${elapsedSec}s`);
  console.log(`Assertions: ${pass} passed, ${fail} failed`);
};

let exitCode = 1;
try {
  await run();
  if (fail > 0) {
    console.error('\n--- Last 40 lines of server log ---');
    try {
      console.error(fs.readFileSync(LOG_FILE, 'utf8').split('\n').slice(-40).join('\n'));
    } catch {
      /* ignore */
    }
  }
  exitCode = fail === 0 ? 0 : 1;
} catch (err) {
  console.error('FAIL simulation crashed:', err);
} finally {
  await stopServer(true);
}
process.exit(exitCode);
