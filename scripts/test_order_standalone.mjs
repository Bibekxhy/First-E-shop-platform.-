// Every order stands on its own (the older "bundle a 2nd product into the pending order" idea was dropped on purpose):
// each product is its own order with the server's price, an order that already exists cannot be changed by the phone,
// out-of-stock products are refused, a customer waits a short time between two orders, and Cancel All works cleanly.
// (The wait is 3 seconds here via ORDER_GAP_SECONDS; the shop's own default is 5 seconds.)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { signup } from './lib/rehearsal_signup.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-'));
const PORT = 3197;
const B = `http://localhost:${PORT}`;
let pass = 0;
let fail = 0;

const ok = (c, n, x = '') => {
  if (c) {
    pass++;
    console.log('  ok   ' + n);
  } else {
    fail++;
    console.log('  FAIL ' + n + (x ? ' ' + x : ''));
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, body, tok) => {
  const r = await fetch(B + p, {
    method: m,
    headers: {
      'Content-Type': 'application/json',
      Origin: B,
      ...(tok ? { Authorization: 'Bearer ' + tok } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  let j = null;
  try {
    j = await r.json();
  } catch {}
  return { s: r.status, j };
};

const env = {
  ...process.env,
  DATA_DIR: path.join(T, 'data'),
  CRED_BACKUP_FILE: path.join(T, 'o', 'c.json'),
  OPS_DURABLE_DIR: path.join(T, 'cloud'),
  PORT: String(PORT),
  NODE_ENV: 'production',
  OWNER_PASSWORD: 'ownerpass1',
  SERVICE_PASSKEY: 'svcpass1',
  OPS_SENTINEL: 'off',
  OPS_NIGHTLY: 'off',
  ORDER_GAP_SECONDS: '3'
};

const child = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), ['server.ts'], {
  cwd: ROOT,
  env,
  stdio: 'ignore',
  detached: true
});
const stop = async () => {
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {}
  await sleep(500);
};

try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(B + '/api/health')).ok) break;
    } catch {}
    await sleep(500);
  }

  const o = (await call('POST', '/api/auth/login', { role: 'owner', id: 'owner', password: 'ownerpass1' })).j.token;

  await call(
    'PUT',
    '/api/groups',
    {
      groups: [
        {
          id: 'g1',
          name: 'G',
          category: 'men',
          gender: 'men',
          defaultPrice: 500,
          items: [
            { id: 'p1', name: 'Shirt One', price: 500, imageUrl: '/img1.jpg', images: ['/img1.jpg', '/img1b.jpg'], category: 'men', gender: 'men', availableSizes: ['M', 'L'] },
            { id: 'p2', name: 'Pant Two', price: 900, imageUrl: '/img2.jpg', images: ['/img2.jpg'], category: 'men', gender: 'men', availableSizes: ['32'] },
            { id: 'p3', name: 'Sold Out Cap', price: 300, imageUrl: '/img3.jpg', images: ['/img3.jpg'], category: 'men', gender: 'men', availableSizes: ['Free Size'], isOutOfStock: true }
          ]
        }
      ]
    },
    o
  );

  const reg = await signup(call, {
    name: 'Bundle Customer',
    phone: '9800000011',
    district: 'Kathmandu',
    municipality: 'KMC',
    wardNo: '2',
    place: 'B'
  });
  const tok = reg.j.token;
  const cn = reg.j.customer.customerNumber;
  const mine = async () => (await call('GET', '/api/sync?ov=-1', null, tok)).j.orders || [];

  const GAP = 3300; // a little more than the 3 seconds the server makes a customer wait
  const mk = (id, it, extra = {}) => ({ id, customerNumber: cn, items: [it], status: 'pending', createdAt: new Date().toISOString(), ...extra });
  const item1 = { productId: 'p1', name: 'Shirt One', imageUrl: '/img1.jpg', price: 1, quantity: 1, selectedSize: 'M', token: '123456A' };
  const item2 = { productId: 'p2', name: 'Pant Two', imageUrl: '/img2.jpg', price: 1, quantity: 1, selectedSize: '32', token: '234567B' };

  // 1. First order: the server's price counts, not the phone's
  await call('POST', '/api/orders', { orders: [mk('ord-s1', item1, { orderToken: '123456A' })] }, tok);
  let a = (await mine()).find((x) => x.id === 'ord-s1');
  ok(a && a.items.length === 1 && a.totalPrice === 500, '1st order saved with the server price 500 (' + a?.totalPrice + ')');

  // 2. A second order right away is told to wait
  const tooSoon = await call('POST', '/api/orders', { orders: [mk('ord-s2', item2)] }, tok);
  ok(Array.isArray(tooSoon.j?.refused) && tooSoon.j.refused.length === 1 && /seconds? left|wait/i.test(tooSoon.j.refused[0].message || ''), 'a second order straight away is asked to wait', JSON.stringify(tooSoon.j).slice(0, 160));
  ok(!(await mine()).some((x) => x.id === 'ord-s2'), 'and it was not saved');

  // 3. After the wait, the second product becomes its OWN order
  await sleep(GAP);
  await call('POST', '/api/orders', { orders: [mk('ord-s2', item2)] }, tok);
  const b = (await mine()).find((x) => x.id === 'ord-s2');
  ok(b && b.items.length === 1 && b.totalPrice === 900, '2nd product is its own order with server price 900 (' + b?.totalPrice + ')');
  a = (await mine()).find((x) => x.id === 'ord-s1');
  ok(a && a.items.length === 1 && a.totalPrice === 500, 'the 1st order is untouched');

  // 4. The phone cannot add products to an order that already exists
  await call('POST', '/api/orders', { orders: [{ ...a, items: [...a.items, item2] }] }, tok);
  a = (await mine()).find((x) => x.id === 'ord-s1');
  ok(a && a.items.length === 1 && a.totalPrice === 500, 're-sending an existing order with an extra item changes nothing (' + a?.items?.length + ' item)');

  // 5. Out-of-stock products are refused
  await sleep(GAP);
  const item3Oos = { productId: 'p3', name: 'Sold Out Cap', imageUrl: '/img3.jpg', price: 300, quantity: 1, selectedSize: 'Free Size', token: '456789D' };
  const oosRes = await call('POST', '/api/orders', { orders: [mk('ord-s3', item3Oos)] }, tok);
  ok(Array.isArray(oosRes.j?.refused) && oosRes.j.refused.length === 1 && !/seconds? left|wait/i.test(oosRes.j.refused[0].message || ''), 'an out-of-stock product is refused (not saved)', JSON.stringify(oosRes.j).slice(0, 160));
  ok(!(await mine()).some((x) => x.id === 'ord-s3'), 'the out-of-stock order does not exist');

  // 6. The manager accepts order 1; a new product afterwards is a new pending order
  await call('POST', '/api/orders', { orders: [{ id: 'ord-s1', status: 'accepted' }] }, o);
  await sleep(GAP);
  await call('POST', '/api/orders', { orders: [mk('ord-s4', { ...item2, token: '567890E' })] }, tok);
  const all = await mine();
  ok(all.some((x) => x.id === 'ord-s1' && x.status === 'accepted' && x.items.length === 1) && all.some((x) => x.id === 'ord-s4' && x.status === 'pending' && x.items.length === 1), 'after acceptance a new product is a new pending order; the accepted one stays as it was');

  // 7. Cancel All pending orders
  const pendingToCancel = all.filter((x) => x.status === 'pending').map((x) => ({ ...x, status: 'cancelled' }));
  await call('POST', '/api/orders', { orders: pendingToCancel }, tok);
  const afterCancelAll = await mine();
  ok(pendingToCancel.length >= 2 && afterCancelAll.filter((x) => x.status === 'pending').length === 0, 'Cancel All cancels all pending orders cleanly (' + pendingToCancel.length + ' of them)');
} catch (e) {
  fail++;
  console.log('  FAIL crashed', e);
} finally {
  await stop();
  fs.rmSync(T, { recursive: true, force: true });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
