/**
 * Fast deterministic regression suite for BUG-SIM-01 through BUG-SIM-07
 * uncovered and fixed by the 1,054-actor multi-agent shop simulation.
 */
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { registerOrdersAndSyncRoutes } from '../src/server/routes/orderssync.ts';
import { registerStockAndReviewRoutes } from '../src/server/routes/stock.ts';
import { registerPromoRoutes } from '../src/server/routes/promos.ts';
import { registerProfilePhotoRoutes } from '../src/server/routes/profilephotos.ts';

process.env.PROFILE_PHOTOS_ENABLED = '1';
process.env.ORDER_GAP_SECONDS = '0';
process.env.ORDER_CLOUD_WAIT_SECONDS = '0';

type MockSession = { token: string; role: 'owner' | 'service' | 'customer'; userId: string; customerNumber?: string };

const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let passed = 0;
const check = async (label: string, fn: () => Promise<void> | void) => {
  await fn();
  passed++;
  console.log(`  ok   ${label}`);
};

const shared: any = {
  gv: 1,
  sv: 1,
  ov: 1,
  mv: 1,
  pv: 1,
  cv: 1,
  settings: {
    shopName: 'Regression Test Shop',
    deliveryFee: 150,
    categorySale: {
      active: true,
      allCategories: false,
      categoryIds: ['kids'],
      salePrice: 0,
      discountPercent: 10,
      timerValue: 2,
      timerUnit: 'hours',
      startedAt: Date.now(),
      lowStockMap: { 'p-oos-full': 5 }
    }
  },
  groups: [
    {
      id: 'g-main',
      name: 'Main',
      category: 'men',
      items: [
        { id: 'p-coat', name: 'Wool Coat', code: 'C1', price: 2500, category: 'men', gender: 'men', sizes: ['L'] },
        { id: 'p-belt', name: 'Leather Belt', code: 'B1', price: 650, category: 'women', gender: 'women', sizes: ['Free'] },
        { id: 'p-lock', name: 'Kurta', code: 'K1', price: 800, category: 'men', gender: 'men', sizes: ['M'] },
        { id: 'p-part-a', name: 'Part A', code: 'PA', price: 700, stockQty: 10, category: 'men', gender: 'men', sizes: ['M'] },
        { id: 'p-part-b', name: 'Part B', code: 'PB', price: 500, stockQty: 10, category: 'men', gender: 'men', sizes: ['M'] },
        { id: 'p-oos-full', name: 'Full OOS', code: 'OF', price: 1500, stockQty: 5, saleStockManaged: true, category: 'men', gender: 'men', sizes: ['L'] }
      ]
    },
    {
      id: 'g-hidden',
      name: 'Hidden Group',
      category: 'men',
      hidden: true,
      items: [{ id: 'p-secret', name: 'Secret Item', code: 'SEC1', price: 4999, hidden: true, category: 'men' }]
    }
  ],
  orders: [],
  customers: [
    { customerNumber: 'NP-C1', name: 'Cust One', phone: '9800000001', loginPinHash: 'hashed' },
    { customerNumber: 'NP-BL', name: 'Blocked Cust', phone: '9800000002', loginPinHash: 'hashed', blacklisted: true },
    { customerNumber: 'NP-NOPIN', name: 'Legacy No Pin', phone: '9800000003', loginPinHash: '' }
  ],
  promos: [
    {
      id: 'pr-fs',
      code: 'FREESHIP2K',
      type: 'free_delivery',
      value: 0,
      minOrderAmount: 2000,
      allowWithSale: true,
      onePerCustomer: false,
      active: true,
      usedCount: 0,
      usedByCustomers: [],
      usedByAccounts: [],
      redemptions: [],
      createdAt: new Date().toISOString()
    },
    {
      id: 'pr-10',
      code: 'SAVE10',
      type: 'percent',
      value: 10,
      minOrderAmount: 0,
      allowWithSale: true,
      onePerCustomer: false,
      active: true,
      usedCount: 0,
      usedByCustomers: [],
      usedByAccounts: [],
      redemptions: [],
      createdAt: new Date().toISOString()
    }
  ],
  messages: [],
  reports: [],
  feedback: [],
  directChats: [],
  salesLedger: []
};

const sessionMap = new Map<string, MockSession>([
  ['tok-owner', { token: 'tok-owner', role: 'owner', userId: 'owner' }],
  ['tok-c1', { token: 'tok-c1', role: 'customer', userId: 'NP-C1', customerNumber: 'NP-C1' }],
  ['tok-bl', { token: 'tok-bl', role: 'customer', userId: 'NP-BL', customerNumber: 'NP-BL' }],
  ['tok-nopin', { token: 'tok-nopin', role: 'customer', userId: 'NP-NOPIN', customerNumber: 'NP-NOPIN' }]
]);

const getSessionFromRequest = (req: any): MockSession | null => {
  const auth = String(req.headers?.authorization || '');
  const tok = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  return sessionMap.get(tok) || null;
};

const findCustomerByNumber = (num: unknown) =>
  shared.customers.find((c: any) => c.customerNumber === String(num || '').trim()) || null;

const findProduct = (pid: string) => {
  for (const g of shared.groups || []) {
    for (const it of g?.items || []) {
      if (String(it?.id) === pid) return it;
    }
  }
  return null;
};

const rejectIfBlacklistedSession = (req: any, res: any): boolean => {
  const s = getSessionFromRequest(req);
  if (s?.role === 'customer' && s.customerNumber === 'NP-BL') {
    res.status(403).json({ ok: false, blacklisted: true, error: 'Blocked' });
    return true;
  }
  return false;
};

const requireRole = (...roles: string[]) => (req: any, res: any, next: any) => {
  const s = getSessionFromRequest(req);
  if (!s) return res.status(401).json({ ok: false });
  if (!roles.includes(s.role)) return res.status(403).json({ ok: false });
  next();
};

const requireSignedIn = (req: any, res: any, next: any) => {
  if (rejectIfBlacklistedSession(req, res)) return;
  if (!getSessionFromRequest(req)) return res.status(401).json({ ok: false });
  next();
};

const setProductStock = (pid: string, outOfStock: boolean) => {
  const p = findProduct(pid);
  if (!p) return false;
  p.isOutOfStock = outOfStock;
  return true;
};

const app = express();
app.use(express.json());

const photoMem = new Map<string, number>();
registerProfilePhotoRoutes(app, {
  getSessionFromRequest,
  rejectIfBlacklistedSession,
  photoStore: {
    version: (n: string) => photoMem.get(n) || 0,
    read: () => null,
    save: (n: string) => {
      const v = (photoMem.get(n) || 0) + 1;
      photoMem.set(n, v);
      return { ok: true, v };
    },
    remove: (n: string) => photoMem.delete(n)
  },
  profilePhotoVersionMap: new Map(),
  shared,
  broadcastRealtimeSync: () => {}
});

registerPromoRoutes(app, {
  requireRole,
  requireSignedIn,
  getSessionFromRequest,
  shared,
  flushShared: () => true,
  flushSharedAsync: async () => true,
  broadcastRealtimeSync: () => {},
  findCustomerByNumber
});

registerOrdersAndSyncRoutes(app, {
  pushToCloudAndWait: async () => true,
  purgeExpiredOrders: () => {},
  getSessionFromRequest,
  wasBlacklistedReason: () => ({ blacklisted: false, reason: '' }),
  clearSessionCookie: () => {},
  shared,
  persistShared: () => {},
  wasReplaced: () => false,
  customerStatsNow: () => ({}),
  publicSettings: (s: any) => s,
  requireRole,
  externalizePhotos: (x: any) => x,
  trash: { add: async () => {} },
  broadcastRealtimeSync: () => {},
  SECRET_SETTING_KEYS: [],
  emailQueue: { rewritePendingSubjects: () => {} },
  flushShared: () => true,
  flushSharedAsync: async () => true,
  rejectIfBlacklistedSession,
  DEMO_ORDER_ID: /^demo-/,
  findProduct,
  storeCustomerMessage: () => true,
  productExists: (pid: string) => Boolean(findProduct(pid)),
  productNameOf: (pid: string) => findProduct(pid)?.name || pid,
  categoryOfProduct: (pid: string) => findProduct(pid)?.category || 'men',
  findCustomerByNumber
});

registerStockAndReviewRoutes(app, {
  getSessionFromRequest,
  rejectIfBlacklistedSession,
  requireRole,
  shared,
  setProductStock,
  findProduct,
  flushShared: () => true,
  flushSharedAsync: async () => true,
  broadcastRealtimeSync: () => {},
  storeCustomerMessage: () => true,
  persistShared: () => {},
  purgeExpiredOrders: () => {},
  productExists: (pid: string) => Boolean(findProduct(pid)),
  pushCustomerNow: () => {},
  productNameOf: (pid: string) => findProduct(pid)?.name || pid,
  findCustomerByNumber
});

const server = http.createServer(app);
await new Promise<void>((res) => server.listen(0, '127.0.0.1', () => res()));
const addr = server.address() as { port: number };
const base = `http://127.0.0.1:${addr.port}`;

const api = async (method: string, url: string, token?: string, body?: any) => {
  const res = await fetch(base + url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const j = await res.json().catch(() => ({}));
  return { status: res.status, j };
};

try {
  await check('BUG-SIM-01: dropping below free_delivery minOrderAmount restores base deliveryFee (150)', async () => {
    const place = await api('POST', '/api/orders', 'tok-c1', {
      orders: [
        {
          id: 'ord-fs-1',
          customerNumber: 'NP-C1',
          items: [
            { productId: 'p-coat', name: 'Wool Coat', price: 2500, quantity: 1, selectedSize: 'L' },
            { productId: 'p-belt', name: 'Leather Belt', price: 650, quantity: 1, selectedSize: 'Free' }
          ],
          promoCode: 'FREESHIP2K',
          totalPrice: 3150,
          status: 'pending'
        }
      ]
    });
    const placed = place.j.syncedOrders?.[0];
    assert.equal(placed.deliveryCharge, 0);
    assert.equal(placed.promoFreeDelivery, true);

    const edit = await api('POST', '/api/orders', 'tok-c1', {
      orders: [{ ...placed, items: [placed.items.find((it: any) => it.productId === 'p-belt')] }]
    });
    const after = edit.j.syncedOrders?.[0];
    assert.equal(after.promoCode, undefined);
    assert.equal(after.promoFreeDelivery, undefined);
    assert.equal(after.deliveryCharge, 150);
  });

  await check('BUG-SIM-06: editing pending order after catalog price hike keeps locked lower unit price', async () => {
    const place = await api('POST', '/api/orders', 'tok-c1', {
      orders: [
        {
          id: 'ord-lock-1',
          customerNumber: 'NP-C1',
          items: [
            { productId: 'p-lock', name: 'Kurta', price: 800, quantity: 1, selectedSize: 'M' },
            { productId: 'p-belt', name: 'Leather Belt', price: 650, quantity: 1, selectedSize: 'Free' }
          ],
          totalPrice: 1450,
          status: 'pending'
        }
      ]
    });
    const placed = place.j.syncedOrders?.[0];
    assert.equal(placed.items.find((it: any) => it.productId === 'p-lock').price, 800);

    findProduct('p-lock').price = 1400;
    const edit = await api('POST', '/api/orders', 'tok-c1', {
      orders: [{ ...placed, items: [placed.items.find((it: any) => it.productId === 'p-lock')] }]
    });
    const after = edit.j.syncedOrders?.[0];
    assert.equal(after.items[0].price, 800);
    assert.equal(after.totalPrice, 800);
  });

  await check('BUG-SIM-03: staff cancelling an accepted order releases promo usage', async () => {
    const place = await api('POST', '/api/orders', 'tok-c1', {
      orders: [
        {
          id: 'ord-p3-1',
          customerNumber: 'NP-C1',
          items: [{ productId: 'p-belt', name: 'Leather Belt', price: 650, quantity: 1, selectedSize: 'Free' }],
          promoCode: 'SAVE10',
          totalPrice: 585,
          status: 'pending'
        }
      ]
    });
    assert.equal(place.j.syncedOrders?.length, 1);
    const savePromo = shared.promos.find((p: any) => p.code === 'SAVE10');
    const usedAfterPlace = savePromo.usedCount;
    assert.equal(usedAfterPlace, 1);

    await api('POST', '/api/orders', 'tok-owner', { orders: [{ id: 'ord-p3-1', status: 'accepted' }] });
    await api('POST', '/api/orders', 'tok-owner', { orders: [{ id: 'ord-p3-1', status: 'cancelled' }] });
    assert.equal(savePromo.usedCount, 0);
    assert.equal(shared.orders.find((o: any) => o.id === 'ord-p3-1').promoUsageReleased, true);
  });

  await check('BUG-SIM-02: partial OOS removes OOS product from stockReserved so restock+cancel adds no ghost stock', async () => {
    const place = await api('POST', '/api/orders', 'tok-c1', {
      orders: [
        {
          id: 'ord-part-1',
          customerNumber: 'NP-C1',
          items: [
            { productId: 'p-part-a', name: 'Part A', price: 700, quantity: 1, selectedSize: 'M' },
            { productId: 'p-part-b', name: 'Part B', price: 500, quantity: 1, selectedSize: 'M' }
          ],
          totalPrice: 1200,
          status: 'pending'
        }
      ]
    });
    assert.equal(place.j.syncedOrders?.[0].stockReserved['p-part-a'], 1);
    const oos = await api('POST', '/api/stock/out-of-stock', 'tok-owner', {
      orderId: 'ord-part-1',
      productIds: ['p-part-a']
    });
    assert.equal(oos.status, 200);
    assert.equal(oos.j.partial, true);
    const ord = shared.orders.find((o: any) => o.id === 'ord-part-1');
    assert.equal(ord.stockReserved['p-part-a'], undefined);
    assert.equal(ord.stockReserved['p-part-b'], 1);

    await api('POST', '/api/stock/restock', 'tok-owner', { productId: 'p-part-a' });
    await api('POST', '/api/orders', 'tok-owner', { orders: [{ id: 'ord-part-1', status: 'cancelled' }] });
    assert.equal(findProduct('p-part-a').stockQty, undefined);
  });

  await check('BUG-SIM-07: restock-orders clears isOutOfStock, stockQty, and lowStockMap', async () => {
    await api('POST', '/api/orders', 'tok-c1', {
      orders: [
        {
          id: 'ord-full-1',
          customerNumber: 'NP-C1',
          items: [{ productId: 'p-oos-full', name: 'Full OOS', price: 1500, quantity: 1, selectedSize: 'L' }],
          totalPrice: 1500,
          status: 'pending'
        }
      ]
    });
    await api('POST', '/api/stock/out-of-stock', 'tok-owner', { orderId: 'ord-full-1', productIds: ['p-oos-full'] });
    const rs = await api('POST', '/api/stock/restock-orders', 'tok-owner', { orderIds: ['ord-full-1'] });
    assert.equal(rs.status, 200);
    assert.equal(rs.j.productsBack, 1);
    const p = findProduct('p-oos-full');
    assert.equal(p.isOutOfStock, false);
    assert.equal(p.stockQty, undefined);
    assert.equal(p.saleStockManaged, undefined);
    assert.equal(shared.settings.categorySale.lowStockMap?.['p-oos-full'], undefined);
  });

  await check('BUG-SIM-04 & BUG-SIM-05: blacklisted & PIN-less sessions blocked 403; hidden product promo check returns 404', async () => {
    for (const [method, url, body] of [
      ['POST', '/api/messages/read', { ids: ['x'] }],
      ['POST', '/api/reports', { text: 'blocked report' }],
      ['POST', '/api/feedback', { productId: 'p-belt', rating: 5, comment: 'nice' }],
      ['DELETE', '/api/feedback/fake-id', undefined],
      ['GET', '/api/customers/me/photo-info', undefined],
      ['PUT', '/api/customers/me/photo', { data: `data:image/png;base64,${TINY_PNG_B64}` }],
      ['DELETE', '/api/customers/me/photo', undefined]
    ] as const) {
      const rBl = await api(method, url, 'tok-bl', body);
      assert.equal(rBl.status, 403, `blacklisted ${method} ${url} should be 403, got ${rBl.status}`);
      assert.equal(rBl.j.blacklisted, true);

      const rNp = await api(method, url, 'tok-nopin', body);
      assert.equal(rNp.status, 403, `no-pin ${method} ${url} should be 403, got ${rNp.status}`);
    }

    const pUsage = await api('GET', '/api/promos/usage/SAVE10', 'tok-nopin');
    assert.equal(pUsage.status, 403);
    const pCheckNp = await api('POST', '/api/promos/check', 'tok-nopin', { code: 'SAVE10', productId: 'p-belt', quantity: 1 });
    assert.equal(pCheckNp.status, 403);

    const pHidden = await api('POST', '/api/promos/check', 'tok-c1', { code: 'SAVE10', productId: 'p-secret', quantity: 1 });
    assert.equal(pHidden.status, 404, `hidden product promo oracle must return 404, got ${pHidden.status}`);
  });

  console.log(`\nMulti-agent bugfix checks: ${passed} passed`);
} finally {
  server.close();
}
process.exit(0);
