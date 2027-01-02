import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerOrdersAndSyncRoutes } from '../src/server/routes/orderssync.ts';
import { createSupabaseDurableStore } from '../src/ops/durable/supabaseStore.ts';
import { resetSupabaseAdminCache } from '../src/db/supabaseAdmin.ts';
import { flushSupabaseWriteQueue } from '../src/db/supabaseWriteQueue.ts';

process.env.ORDER_GAP_SECONDS = '5';

function makeRes() {
  const res: any = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: undefined as any,
    locals: {},
    set(k: string, v: string) { res.headers[k] = v; return res; },
    setHeader(k: string, v: string) { res.headers[k] = v; return res; },
    status(c: number) { res.statusCode = c; return res; },
    json(payload: any) { res.body = payload; return res; }
  };
  return res;
}

function makeDeps(shared: any, broadcasts: any[], role: 'customer' | 'owner' = 'customer') {
  const deps: any = {
    purgeExpiredOrders: () => {},
    getSessionFromRequest: () => ({ role, customerNumber: role === 'customer' ? 'cust-1' : undefined, userId: role === 'owner' ? 'owner' : 'cust-1' }),
    wasBlacklistedReason: () => ({ blacklisted: false, reason: '' }),
    clearSessionCookie: () => {},
    shared,
    persistShared: () => {},
    wasReplaced: () => false,
    customerStatsNow: () => ({ total: 1 }),
    publicSettings: (s: any) => s,
    requireRole: () => (_req: any, _res: any, next: any) => next(),
    externalizePhotos: (g: any) => g,
    trash: { add: async () => {} },
    broadcastRealtimeSync: (msg: any) => { broadcasts.push(msg); },
    SECRET_SETTING_KEYS: new Set(),
    emailQueue: { enqueue: () => {} },
    flushShared: () => true,
    flushSharedAsync: async () => true,
    rejectIfBlacklistedSession: () => false,
    DEMO_ORDER_ID: /^demo-/,
    findProduct: (pid: string) => {
      for (const g of shared.groups || []) {
        for (const it of g?.items || []) {
          if (String(it?.id) === pid) return it;
        }
      }
      return null;
    },
    storeCustomerMessage: () => {},
    productExists: (pid: string) => shared.groups.some((g: any) => (g.items || []).some((it: any) => it.id === pid)),
    productNameOf: (pid: string) => {
      for (const g of shared.groups || []) for (const it of g?.items || []) if (it.id === pid) return it.name;
      return '';
    },
    categoryOfProduct: () => 'mens',
    pushToCloudAndWait: async () => true,
    findCustomerByNumber: (num: string) => (shared.customers || []).find((c: any) => c.customerNumber === num) || null
  };
  return deps;
}

function makeApp() {
  const routes: Record<string, any[]> = {};
  return {
    routes,
    get(p: string, ...handlers: any[]) { routes[`GET ${p}`] = handlers; },
    post(p: string, ...handlers: any[]) { routes[`POST ${p}`] = handlers; },
    put(p: string, ...handlers: any[]) { routes[`PUT ${p}`] = handlers; }
  };
}

async function run() {
  let passed = 0;

  // Test 1: Missing single product in RAM is refused clearly (never silently dropped) and does not bump ov
  {
    const shared: any = {
      gv: 10, sv: 1, ov: 5, mv: 0, cv: 0, pv: 0,
      settings: { shopName: 'Test Shop', deliveryFee: 100 },
      groups: [{ id: 'g1', name: 'Shoes', category: 'shoes', items: [{ id: 'p-live', name: 'White Sneakers', price: 2000, availableSizes: ['42'] }] }],
      orders: [],
      customers: [{ customerNumber: 'cust-1', name: 'Bibek', loginPinHash: 'hash' }],
      promos: [],
      salesLedger: []
    };
    const broadcasts: any[] = [];
    const app = makeApp();
    const { postOrdersHandler } = registerOrdersAndSyncRoutes(app, makeDeps(shared, broadcasts));
    const res = makeRes();
    await postOrdersHandler({
      body: { orders: [{ id: 'ord-missing-1', customerName: 'Bibek', customerNumber: 'cust-1', phone: '9800000000', items: [{ productId: 'prod_gone123', name: 'Nepali Dhaka Topi', quantity: 1, price: 1500 }] }] }
    }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.catalogRefreshed, true);
    assert.equal(res.body.refused?.length, 1);
    assert.match(res.body.refused[0].message, /Nepali Dhaka Topi is no longer available/i);
    assert.doesNotMatch(res.body.refused[0].message, /prod_gone123/);
    assert.equal(shared.ov, 5);
    assert.equal(shared.orders.length, 0);
    console.log('✓ Test 1: Missing single product refused cleanly without silent drop or ov bump');
    passed++;
  }

  // Test 2: Partial missing product in multi-item order refuses the entire order instead of dropping one item
  {
    const shared: any = {
      gv: 10, sv: 1, ov: 5, mv: 0, cv: 0, pv: 0,
      settings: { shopName: 'Test Shop', deliveryFee: 100 },
      groups: [{ id: 'g1', name: 'Shoes', category: 'shoes', items: [{ id: 'p-live', name: 'White Sneakers', price: 2000, availableSizes: ['42'] }] }],
      orders: [],
      customers: [{ customerNumber: 'cust-1', name: 'Bibek', loginPinHash: 'hash' }],
      promos: [],
      salesLedger: []
    };
    const app = makeApp();
    const { postOrdersHandler } = registerOrdersAndSyncRoutes(app, makeDeps(shared, []));
    const res = makeRes();
    await postOrdersHandler({
      body: {
        orders: [{
          id: 'ord-partial-1',
          customerName: 'Bibek', customerNumber: 'cust-1',
          phone: '9800000000',
          items: [
            { productId: 'p-live', name: 'White Sneakers', quantity: 1, price: 2000 },
            { productId: 'item-old-1', name: 'Khaki Camp Cap', quantity: 1, price: 1700 }
          ]
        }]
      }
    }, res);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.refused?.length, 1);
    assert.match(res.body.refused[0].message, /Khaki Camp Cap is no longer available/i);
    assert.doesNotMatch(res.body.refused[0].message, /item-old-1/);
    assert.equal(shared.orders.length, 0);
    console.log('✓ Test 2: Multi-item order with missing product refused whole (no silent partial order)');
    passed++;
  }

  // Test 3: Supabase RPC 404 "Product prod_myebb864e8288f no longer exists." triggers live catalog refresh,
  // hides internal ID, restores stock snapshot without bumping gv/ov, and allows immediate retry without 20s gap lockout.
  {
    const prevUrl = process.env.SUPABASE_URL;
    const prevKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const prevFetch = globalThis.fetch;
    process.env.SUPABASE_URL = 'https://mock-sb.local';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key';
    resetSupabaseAdminCache();

    const remoteCalls: string[] = [];
    let rpcMode: 'missing' | 'ok' = 'missing';
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(typeof input === 'string' ? input : input?.url || '');
      remoteCalls.push(`${init?.method || 'GET'} ${url}`);
      const jsonRes = (body: any, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

      if (url.includes('/rest/v1/rpc/rpc_place_customer_order')) {
        if (rpcMode === 'missing') {
          return jsonRes({ ok: false, status: 404, error: 'Product prod_myebb864e8288f no longer exists.' });
        }
        return jsonRes({ ok: true, status: 200, orderId: 'ord-live-ok', orderNumber: 42, ov: 6 });
      }
      if (url.includes('/rest/v1/store_settings')) {
        return jsonRes({ gv: 466 });
      }
      if (url.includes('/rest/v1/product_groups')) {
        return jsonRes([{ id: 'g-live', name: 'Shoes', category: 'shoes', gender: 'unisex', default_price: 2000, sort_order: 0 }]);
      }
      if (url.includes('/rest/v1/products')) {
        return jsonRes([{ id: 'p-live', group_id: 'g-live', name: 'White Sneakers', price: 2000, image_url: '', category: 'shoes', gender: 'unisex', is_out_of_stock: false, stock_qty: 5, sort_order: 0 }]);
      }
      if (url.includes('/rest/v1/product_images') || url.includes('/rest/v1/product_sizes') || url.includes('/rest/v1/product_combo_parts')) {
        return jsonRes([]);
      }
      return jsonRes([]);
    }) as any;

    try {
      const shared: any = {
        gv: 465, sv: 10, ov: 5, mv: 0, cv: 0, pv: 0,
        settings: { shopName: 'Test Shop', deliveryFee: 100 },
        groups: [
          {
            id: 'g-stale', name: 'Caps', category: 'accessories',
            items: [{ id: 'prod_myebb864e8288f', name: 'Khaki Camp Cap', price: 1700, stockQty: 2, availableSizes: ['M'] }]
          },
          {
            id: 'g-live', name: 'Shoes', category: 'shoes',
            items: [{ id: 'p-live', name: 'White Sneakers', price: 2000, stockQty: 5, availableSizes: ['42'] }]
          }
        ],
        orders: [],
        customers: [{ customerNumber: 'cust-1', name: 'Bibek', loginPinHash: 'hash' }],
        promos: [],
        salesLedger: []
      };
      const broadcasts: any[] = [];
      const app = makeApp();
      const { postOrdersHandler } = registerOrdersAndSyncRoutes(app, makeDeps(shared, broadcasts));

      // Attempt 1: stale ghost cap -> 404 from RPC
      const res1 = makeRes();
      await postOrdersHandler({
        body: {
          orders: [{
            id: 'ord-cap-fail',
            customerName: 'Bibek', customerNumber: 'cust-1',
            phone: '9800000000',
            items: [{ productId: 'prod_myebb864e8288f', name: 'Khaki Camp Cap', quantity: 1, price: 1700, selectedSize: 'M' }]
          }]
        }
      }, res1);

      assert.equal(res1.body.ok, true);
      assert.equal(res1.body.catalogRefreshed, true);
      assert.equal(res1.body.refused?.length, 1);
      assert.match(res1.body.refused[0].message, /Khaki Camp Cap is no longer available/i);
      assert.doesNotMatch(res1.body.refused[0].message, /prod_myebb864e8288f/);
      assert.equal(shared.ov, 5, 'failed order must not bump ov');
      assert.equal(shared.orders.length, 0, 'failed order must not stay in shared.orders');
      assert.equal(shared.gv, 466, 'live catalog refresh must advance gv to remote gv');
      assert.equal(shared.groups.length, 1, 'deleted stale group must be removed after live refresh');
      assert.equal(shared.groups[0].id, 'g-live');
      assert.ok(broadcasts.some((b) => b.type === 'groups' && b.gv === 466), 'must broadcast groups refresh');
      assert.ok(!broadcasts.some((b) => b.type === 'orders'), 'must not broadcast orders when nothing committed');

      // Attempt 2: immediately retry with a live product (must NOT hit 5s order gap lockout from the failed order!)
      rpcMode = 'ok';
      const res2 = makeRes();
      await postOrdersHandler({
        body: {
          orders: [{
            id: 'ord-live-try',
            customerName: 'Bibek', customerNumber: 'cust-1',
            phone: '9800000000',
            items: [{ productId: 'p-live', name: 'White Sneakers', quantity: 1, price: 2000, selectedSize: '42' }]
          }]
        }
      }, res2);
      assert.equal(res2.body.refused, undefined, 'retry after failed order must not hit gap lockout');
      assert.equal(res2.body.syncedOrders?.length, 1);
      assert.equal(shared.ov, 6);
      assert.equal(shared.orders.length, 1);
      await flushSupabaseWriteQueue(2000);
      console.log('✓ Test 3: RPC 404 refreshes live catalog, hides internal ID, skips dirty bumps & gap lockout');
      passed++;

      // Test 4: Durable mirror push with stale gv and different group IDs must NOT overwrite live Supabase
      let wroteCatalog = false;
      const writtenCatalogUrls: string[] = [];
      globalThis.fetch = (async (input: any, init?: any) => {
        const url = String(typeof input === 'string' ? input : input?.url || '');
        const method = String(init?.method || 'GET').toUpperCase();
        if (url.includes('/rest/v1/store_settings') && method === 'GET') {
          return new Response(JSON.stringify({ gv: 466, sv: 10, ov: 6, mv: 0, pv: 0 }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if ((url.includes('/rest/v1/product_groups') || url.includes('/rest/v1/products')) && method !== 'GET') {
          wroteCatalog = true;
          writtenCatalogUrls.push(`${method} ${url}`);
        }
        return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
      }) as any;

      const resStore = await createSupabaseDurableStore();
      assert.ok(resStore.store, resStore.error || 'durable store must initialize');
      await resStore.store.putDocs([
        { collection: 'meta', id: 'catalog', json: JSON.stringify({ gv: 465, empty: false }), hash: 'h1', updatedAt: new Date().toISOString() },
        { collection: 'groups', id: 'g-stale-old', json: JSON.stringify({ id: 'g-stale-old', name: 'Old Caps', items: [], __order: 0 }), hash: 'h2', updatedAt: new Date().toISOString() }
      ] as any);
      assert.equal(wroteCatalog, false, `stale durable mirror must never overwrite newer live Supabase catalog: ${writtenCatalogUrls.join(', ')}`);
      console.log('✓ Test 4: Stale durable mirror push cannot overwrite live Supabase catalog');
      passed++;

      // Test 5: PUT /api/groups failure must NOT execute repriceOpenOrders or mutate shared.ov
      let repriceTouched = false;
      globalThis.fetch = (async (input: any, init?: any) => {
        const url = String(typeof input === 'string' ? input : input?.url || '');
        if (url.includes('/rest/v1/product_groups') || url.includes('/rest/v1/products')) {
          return new Response(JSON.stringify({ message: 'forced write failure' }), { status: 500, headers: { 'content-type': 'application/json' } });
        }
        if (url.includes('/rest/v1/orders')) {
          repriceTouched = true;
        }
        return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
      }) as any;

      const sharedPut: any = {
        gv: 466, sv: 10, ov: 6, mv: 0, cv: 0, pv: 0,
        settings: { shopName: 'Test Shop', deliveryFee: 100 },
        groups: [{ id: 'g-live', name: 'Shoes', category: 'shoes', items: [{ id: 'p-live', name: 'White Sneakers', price: 2000 }] }],
        orders: [{ id: 'ord-open', status: 'pending', totalPrice: 2000, items: [{ productId: 'p-live', name: 'White Sneakers', price: 2000, quantity: 1 }] }],
        customers: [], promos: [], salesLedger: []
      };
      const putApp = makeApp();
      registerOrdersAndSyncRoutes(putApp, makeDeps(sharedPut, [], 'owner'));
      const putHandler = putApp.routes['PUT /api/groups'].at(-1);
      const putRes = makeRes();
      await putHandler({
        body: {
          baseGv: 466,
          groups: [{ id: 'g-live', name: 'Shoes', category: 'shoes', items: [{ id: 'p-live', name: 'White Sneakers', price: 1500 }] }]
        }
      }, putRes);
      assert.equal(putRes.statusCode, 500);
      assert.equal(sharedPut.gv, 466, 'gv must roll back on failed PUT /api/groups');
      assert.equal(sharedPut.ov, 6, 'ov must NOT bump when PUT /api/groups fails');
      assert.equal(sharedPut.orders[0].totalPrice, 2000, 'open order must NOT be repriced when PUT /api/groups fails');
      assert.equal(repriceTouched, false, 'orders must NOT be pushed to Supabase when PUT /api/groups fails');
      console.log('✓ Test 5: Failed PUT /api/groups rolls back cleanly without repricing open orders');
      passed++;
    } finally {
      globalThis.fetch = prevFetch;
      if (prevUrl === undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL = prevUrl;
      if (prevKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = prevKey;
      resetSupabaseAdminCache();
    }
  }

  // Test 6: Client StoreContext triggers catalog refresh on catalogRefreshed / unavailable refusal
  {
    const src = fs.readFileSync(path.resolve(process.cwd(), 'src/context/StoreContext.tsx'), 'utf8');
    assert.match(src, /d\?\.catalogRefreshed\s*===\s*true/, 'StoreContext must check d?.catalogRefreshed');
    assert.match(src, /s\.gv\s*=\s*-1;/, 'StoreContext must reset s.gv = -1 on unavailable product refusal');
    console.log('✓ Test 6: StoreContext forces catalog refresh on unavailable product refusal');
    passed++;
  }

  console.log(`\nAll ${passed}/6 order/catalog sync regression tests passed!`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
