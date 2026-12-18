import assert from 'node:assert/strict';
import {
  customerAccountKeysFor,
  evaluatePromo,
  validatePromoDraft,
  listPublicAssistantPromos,
  promoTimerMs,
  type PromoCode
} from '../src/utils/promos.ts';
import { orderValue } from '../src/utils/sales.ts';
import { orderDeliveryCharge, orderToPay } from '../src/utils/delivery.ts';
import { batchToPay, groupOrdersIntoBatches } from '../src/utils/orderBatch.ts';
import { validateOrder } from '../src/ops/guardian.ts';
import { repriceOrderLower } from '../src/server/orderPricing.ts';
import { goLiveChecks } from '../src/ops/goLiveCheck.ts';
import { registerPromoRoutes } from '../src/server/routes/promos.ts';
import { registerOrdersAndSyncRoutes } from '../src/server/routes/orderssync.ts';
import type { CustomerOrder } from '../src/types/store.ts';

// 1. validatePromoDraft
{
  const bad = validatePromoDraft({ code: 'x', type: 'percent', value: 10 });
  assert.equal(bad.ok, false);

  // onePerCustomer is strictly enforced true even if caller passes false
  const pct = validatePromoDraft({
    code: '  festive20 ',
    type: 'percent',
    value: 20,
    maxDiscountAmount: 250,
    minOrderAmount: 1000,
    onePerCustomer: false
  });
  assert.equal(pct.ok, true);
  if (pct.ok) {
    assert.equal(pct.data.code, 'FESTIVE20');
    assert.equal(pct.data.value, 20);
    assert.equal(pct.data.maxDiscountAmount, 250);
    assert.equal(pct.data.minOrderAmount, 1000);
    assert.equal(pct.data.onePerCustomer, true);
    assert.equal(pct.data.allowWithSale, false);
  }

  // Expiry duration validation (numbers only + hours/days/months/years)
  const textDur = validatePromoDraft({
    code: 'SAVE10',
    type: 'percent',
    value: 10,
    durationValue: '5days',
    durationUnit: 'days'
  });
  assert.equal(textDur.ok, false);

  const nowFixed = Date.parse('2026-06-01T00:00:00.000Z');
  for (const [dv, unit] of [
    [12, 'hours'],
    [3, 'days'],
    [2, 'months'],
    [1, 'years']
  ] as const) {
    const durRes = validatePromoDraft(
      { code: `DUR_${unit.toUpperCase()}`, type: 'fixed', value: 100, durationValue: dv, durationUnit: unit },
      nowFixed
    );
    assert.equal(durRes.ok, true);
    if (durRes.ok) {
      assert.equal(durRes.data.durationValue, dv);
      assert.equal(durRes.data.durationUnit, unit);
      assert.equal(Date.parse(String(durRes.data.expiresAt)), nowFixed + promoTimerMs(dv, unit));
    }
  }

  const fixed = validatePromoDraft({ code: 'SAVE150', type: 'fixed', value: 150 });
  assert.equal(fixed.ok, true);

  const freeDel = validatePromoDraft({ code: 'FREEDEL', type: 'free_delivery', value: 0 });
  assert.equal(freeDel.ok, true);
}

// 2. evaluatePromo
{
  const acctKeys1 = customerAccountKeysFor('NP-0001', { phone: '9800000001', email: 'asha@example.com' });
  const pctPromo: PromoCode = {
    id: 'p1',
    code: 'FESTIVE20',
    type: 'percent',
    value: 20,
    minOrderAmount: 1000,
    maxDiscountAmount: 250,
    allowWithSale: false,
    onePerCustomer: true,
    maxUses: 5,
    usedCount: 1,
    usedByCustomers: ['NP-0001'],
    usedByAccounts: acctKeys1,
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z'
  };

  // Cap applies: 20% of 2000 = 400 -> capped at 250
  const okRes = evaluatePromo({
    promo: pctPromo,
    subtotal: 2000,
    deliveryFee: 100,
    customerNumber: 'NP-0002',
    customerAccountKeys: customerAccountKeysFor('NP-0002', { phone: '9800000002', email: 'other@example.com' })
  });
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.promoDiscount, 250);
    assert.equal(okRes.finalSubtotal, 1750);
    assert.equal(okRes.finalDeliveryFee, 100);
    assert.equal(okRes.totalPayable, 1850);
  }

  // Min order fail
  const lowRes = evaluatePromo({ promo: pctPromo, subtotal: 900, deliveryFee: 100, customerNumber: 'NP-0002' });
  assert.equal(lowRes.ok, false);

  // Sale stack disallow
  const saleRes = evaluatePromo({ promo: pctPromo, subtotal: 2000, hasSaleItem: true, deliveryFee: 100, customerNumber: 'NP-0002' });
  assert.equal(saleRes.ok, false);

  // Strict 1-use-per-customer disallow (customerNumber match)
  const repeatRes = evaluatePromo({ promo: pctPromo, subtotal: 2000, deliveryFee: 100, customerNumber: 'NP-0001' });
  assert.equal(repeatRes.ok, false);
  if (!repeatRes.ok) {
    assert.equal(repeatRes.alreadyUsed, true);
    assert.match(repeatRes.reason, /already used/i);
  }

  // Account identity match even if promo has legacy onePerCustomer=false or different customerNumber sharing phone/email
  const repeatAcctRes = evaluatePromo({
    promo: { ...pctPromo, onePerCustomer: false },
    subtotal: 2000,
    deliveryFee: 100,
    customerNumber: 'NP-9999',
    customerAccountKeys: customerAccountKeysFor('NP-9999', { phone: '+9779800000001', email: 'ASHA@example.com' })
  });
  assert.equal(repeatAcctRes.ok, false);
  if (!repeatAcctRes.ok) {
    assert.equal(repeatAcctRes.alreadyUsed, true);
    assert.match(repeatAcctRes.reason, /already used/i);
  }

  // Order history fallback blocks reuse on active/completed orders, allows after cancelled/released
  const orderBlocked = evaluatePromo({
    promo: { ...pctPromo, usedByCustomers: [], usedByAccounts: [] },
    subtotal: 2000,
    deliveryFee: 100,
    customerNumber: 'NP-0055',
    orders: [{ promoCode: 'FESTIVE20', status: 'accepted', customerNumber: 'NP-0055' }]
  });
  assert.equal(orderBlocked.ok, false);
  if (!orderBlocked.ok) assert.equal(orderBlocked.alreadyUsed, true);

  const cancelledAllowed = evaluatePromo({
    promo: { ...pctPromo, usedByCustomers: [], usedByAccounts: [] },
    subtotal: 2000,
    deliveryFee: 100,
    customerNumber: 'NP-0055',
    orders: [{ promoCode: 'FESTIVE20', status: 'cancelled', promoUsageReleased: true, customerNumber: 'NP-0055' }]
  });
  assert.equal(cancelledAllowed.ok, true);

  // Max uses reached
  const maxed = evaluatePromo({
    promo: { ...pctPromo, usedCount: 5 },
    subtotal: 2000,
    deliveryFee: 100,
    customerNumber: 'NP-0003'
  });
  assert.equal(maxed.ok, false);

  // Expired
  const expired = evaluatePromo({
    promo: { ...pctPromo, expiresAt: '2026-01-01T00:00:00.000Z' },
    subtotal: 2000,
    deliveryFee: 100,
    customerNumber: 'NP-0003',
    nowMs: Date.parse('2026-02-01T00:00:00.000Z')
  });
  assert.equal(expired.ok, false);

  // Fixed clamped at subtotal
  const fixedPromo: PromoCode = {
    id: 'p2',
    code: 'FLAT500',
    type: 'fixed',
    value: 500,
    allowWithSale: true,
    onePerCustomer: false,
    usedCount: 0,
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z'
  };
  const fixedRes = evaluatePromo({ promo: fixedPromo, subtotal: 300, deliveryFee: 100 });
  assert.equal(fixedRes.ok, true);
  if (fixedRes.ok) {
    assert.equal(fixedRes.promoDiscount, 300);
    assert.equal(fixedRes.finalSubtotal, 0);
    assert.equal(fixedRes.totalPayable, 100);
  }

  // Free delivery promo
  const freePromo: PromoCode = {
    id: 'p3',
    code: 'SHIPFREE',
    type: 'free_delivery',
    value: 0,
    allowWithSale: true,
    onePerCustomer: true,
    usedCount: 0,
    active: true,
    showInAssistant: true,
    createdAt: '2026-01-01T00:00:00.000Z'
  };
  const freeRes = evaluatePromo({ promo: freePromo, subtotal: 1200, deliveryFee: 100, customerNumber: 'NP-0009' });
  assert.equal(freeRes.ok, true);
  if (freeRes.ok) {
    assert.equal(freeRes.freeDelivery, true);
    assert.equal(freeRes.finalDeliveryFee, 0);
    assert.equal(freeRes.totalPayable, 1200);
  }
  const alreadyFree = evaluatePromo({ promo: freePromo, subtotal: 1200, deliveryFee: 0 });
  assert.equal(alreadyFree.ok, false);

  // Public assistant filter excludes expired/paused/hidden/maxed
  const pub = listPublicAssistantPromos([
    pctPromo,
    { ...freePromo, showInAssistant: false },
    { ...fixedPromo, active: false }
  ]);
  assert.equal(pub.length, 1);
  assert.equal(pub[0].code, 'FESTIVE20');
}

// 3. Sales, Delivery, Batching, Guardian, Repricing with Promos
{
  const order1: CustomerOrder = {
    id: 'ord-1',
    orderNumber: 1,
    customerNumber: 'NP-0001',
    customerName: 'Asha',
    phone: '9800000001',
    district: 'Kathmandu',
    municipality: 'Kathmandu',
    wardNo: '1',
    items: [{ productId: 'prod-1', name: 'Jacket', price: 2000, quantity: 1, selectedSize: 'M', category: 'men' }],
    subtotalPrice: 2000,
    promoCode: 'FESTIVE20',
    promoDiscount: 250,
    promoFreeDelivery: false,
    totalPrice: 1750,
    deliveryCharge: 100,
    status: 'pending',
    createdAt: '2026-06-01T10:00:00.000Z'
  };
  const order2: CustomerOrder = {
    ...order1,
    id: 'ord-2',
    orderNumber: 2,
    items: [{ productId: 'prod-2', name: 'Cap', price: 500, quantity: 1, selectedSize: 'Free', category: 'men' }],
    subtotalPrice: 500,
    promoCode: 'SHIPFREE',
    promoDiscount: 0,
    promoFreeDelivery: true,
    totalPrice: 500,
    deliveryCharge: 0
  };

  assert.equal(orderValue(order1), 1750);
  assert.equal(orderDeliveryCharge(order1), 100);
  assert.equal(orderToPay(order1), 1850);
  assert.equal(orderDeliveryCharge(order2), 0);
  assert.equal(orderToPay(order2), 500);

  // Batch merges both pending orders for same customer, preserves 250 discount & free delivery promo
  assert.equal(batchToPay([order1, order2]), 1750 + 500);
  const batches = groupOrdersIntoBatches([order1, order2]);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].promoDiscount, 250);
  assert.deepEqual(batches[0].promoCodes, ['FESTIVE20', 'SHIPFREE']);
  assert.equal(batches[0].deliveryCharge, 0);
  assert.equal(batches[0].toPay, 2250);

  // Guardian accepts valid discounted order
  assert.deepEqual(validateOrder(order1), []);

  // Repricing lower keeps promoDiscount deduction intact
  const clone = JSON.parse(JSON.stringify(order1));
  const repriced = repriceOrderLower(clone, () => 1800);
  assert.equal(repriced, true);
  assert.equal(clone.subtotalPrice, 1800);
  assert.equal(clone.totalPrice, 1550);
  assert.deepEqual(validateOrder(clone), []);
}

// 4. Go-Live readiness checks
{
  const prodBlocked = goLiveChecks({
    isProduction: true,
    env: { PAYMENTS_MODE: 'mock', APP_URL: 'http://example.com', SESSION_SECRET: 'short' },
    durableConfigured: false,
    credentialSource: 'unset',
    emailConfigured: false,
    sessionSecretEnvSet: false
  });
  assert.equal(prodBlocked[0].level, 'fail');

  const prodOk = goLiveChecks({
    isProduction: true,
    env: {
      PAYMENTS_MODE: 'off',
      APP_URL: 'https://shop.example.com',
      SESSION_SECRET: '0123456789abcdef0123456789abcdef',
      CREDENTIAL_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    },
    durableConfigured: true,
    credentialSource: 'env',
    emailConfigured: true,
    sessionSecretEnvSet: true
  });
  assert.equal(prodOk[0].level, 'ok');
}

// 5. Backend route integration: usage check, single redemption per unique account, release & rollback
{
  process.env.ORDER_GAP_SECONDS = '0';
  process.env.ORDER_CLOUD_WAIT_SECONDS = '0';
  const routes = new Map<string, any[]>();
  const mockApp = {
    get: (p: string, ...fns: any[]) => routes.set(`GET ${p}`, fns),
    post: (p: string, ...fns: any[]) => routes.set(`POST ${p}`, fns),
    put: (p: string, ...fns: any[]) => routes.set(`PUT ${p}`, fns),
    delete: (p: string, ...fns: any[]) => routes.set(`DELETE ${p}`, fns),
    use: () => {}
  };

  let flushOk = true;
  const shared: any = {
    gv: 1,
    sv: 1,
    ov: 1,
    pv: 0,
    groups: [
      {
        id: 'g1',
        name: 'Winter Jacket',
        category: 'men',
        items: [{ id: 'prod-jkt', name: 'Winter Jacket', price: 2000, category: 'men' }]
      }
    ],
    settings: { shopName: 'Test Shop', deliveryFee: 100 },
    customers: [
      { customerNumber: 'NP-1001', phone: '9800001001', email: 'u1@example.com', name: 'User One', loginPinHash: 'pin-ok' },
      { customerNumber: 'NP-1002', phone: '9800001002', email: 'u2@example.com', name: 'User Two', loginPinHash: 'pin-ok' },
      // Second customer record sharing the exact same phone/email as NP-1001
      { customerNumber: 'NP-1003', phone: '+9779800001001', email: 'U1@EXAMPLE.COM', name: 'Alias User', loginPinHash: 'pin-ok' }
    ],
    orders: [],
    promos: [],
    salesLedger: [],
    messages: [],
    directChats: []
  };

  const deps: any = {
    requireRole: (role: string) => (req: any, res: any, next: any) => {
      if (req.__session?.role !== role) return res.status(403).json({ ok: false, error: 'Forbidden' });
      next();
    },
    requireSignedIn: (req: any, res: any, next: any) => {
      if (!req.__session) return res.status(401).json({ ok: false, error: 'Sign in required' });
      next();
    },
    getSessionFromRequest: (req: any) => req.__session || null,
    shared,
    flushShared: () => flushOk,
    persistShared: () => {},
    broadcastRealtimeSync: () => {},
    purgeExpiredOrders: () => {},
    wasBlacklistedReason: () => ({ blacklisted: false, reason: '' }),
    clearSessionCookie: () => {},
    wasReplaced: () => false,
    customerStatsNow: () => ({}),
    publicSettings: (s: any) => s,
    externalizePhotos: (x: any) => x,
    trash: { add: () => {} },
    SECRET_SETTING_KEYS: new Set(),
    emailQueue: { send: () => {} },
    rejectIfBlacklistedSession: () => false,
    DEMO_ORDER_ID: /^demo-/,
    findProduct: (id: string) => (id === 'prod-jkt' ? shared.groups[0].items[0] : null),
    storeCustomerMessage: () => {},
    productExists: (id: string) => id === 'prod-jkt',
    productNameOf: () => 'Winter Jacket',
    categoryOfProduct: () => 'men',
    pushToCloudAndWait: async () => true
  };

  registerPromoRoutes(mockApp, deps);
  registerOrdersAndSyncRoutes(mockApp, deps);

  const invoke = async (methodKey: string, session: any, body: any = {}, params: any = {}) => {
    const chain = routes.get(methodKey);
    assert.ok(chain, `Missing route ${methodKey}`);
    let statusCode = 200;
    let jsonBody: any = null;
    const req: any = { __session: session, body, params, query: {} };
    const res: any = {
      status(code: number) {
        statusCode = code;
        return res;
      },
      set() {
        return res;
      },
      json(payload: any) {
        jsonBody = payload;
        return res;
      }
    };
    let idx = 0;
    const next = async (): Promise<void> => {
      const fn = chain[idx++];
      if (fn) await fn(req, res, next);
    };
    await next();
    return { statusCode, body: jsonBody };
  };

  const ownerSess = { role: 'owner' };
  const cust1Sess = { role: 'customer', customerNumber: 'NP-1001' };
  const cust2Sess = { role: 'customer', customerNumber: 'NP-1002' };
  const custAliasSess = { role: 'customer', customerNumber: 'NP-1003' };

  // Owner creates promo code
  const created = await invoke('POST /api/promos', ownerSess, {
    code: 'ONCE20',
    type: 'percent',
    value: 20,
    maxDiscountAmount: 300,
    durationValue: 7,
    durationUnit: 'days'
  });
  assert.equal(created.statusCode, 201);
  assert.equal(created.body.promo.onePerCustomer, true);

  // Cust1 usage status before use -> canUse = true, used = false
  const usageBefore = await invoke('GET /api/promos/usage/:code', cust1Sess, {}, { code: 'ONCE20' });
  assert.equal(usageBefore.statusCode, 200);
  assert.equal(usageBefore.body.used, false);
  assert.equal(usageBefore.body.canUse, true);

  // Cust1 check endpoint calculates discount before order
  const check1 = await invoke('POST /api/promos/check', cust1Sess, {
    code: 'ONCE20',
    productId: 'prod-jkt',
    quantity: 1
  });
  assert.equal(check1.body.ok, true);
  assert.equal(check1.body.promoDiscount, 300);

  // Cust1 places order with ONCE20 -> succeeds & records redemption
  const ordRes1 = await invoke('POST /api/orders', cust1Sess, {
    orders: [
      {
        id: 'ord-u1-1',
        customerNumber: 'NP-1001',
        customerName: 'User One',
        phone: '9800001001',
        district: 'Kathmandu',
        municipality: 'Kathmandu',
        wardNo: '1',
        promoCode: 'ONCE20',
        items: [{ productId: 'prod-jkt', name: 'Winter Jacket', price: 2000, quantity: 1, selectedSize: 'M' }]
      }
    ]
  });
  assert.equal(ordRes1.statusCode, 200);
  assert.equal(ordRes1.body.refused?.length || 0, 0);
  assert.equal(shared.orders[0].totalPrice, 1700);
  assert.equal(shared.promos[0].usedCount, 1);
  assert.equal(shared.promos[0].redemptions.length, 1);

  // Cust1 usage check after redemption -> used = true, canUse = false
  const usageAfter = await invoke('GET /api/promos/usage/:code', cust1Sess, {}, { code: 'ONCE20' });
  assert.equal(usageAfter.body.used, true);
  assert.equal(usageAfter.body.canUse, false);
  assert.ok(usageAfter.body.usedAt);
  assert.match(usageAfter.body.reason, /already used/i);

  // Cust1 check again -> alreadyUsed = true, no discount returned
  const checkAgain = await invoke('POST /api/promos/check', cust1Sess, {
    code: 'ONCE20',
    productId: 'prod-jkt',
    quantity: 1
  });
  assert.equal(checkAgain.body.ok, false);
  assert.equal(checkAgain.body.alreadyUsed, true);
  assert.match(checkAgain.body.reason, /already used/i);

  // Cust1 second order attempt -> refused on server, usedCount stays 1
  const ordRes1Dup = await invoke('POST /api/orders', cust1Sess, {
    orders: [
      {
        id: 'ord-u1-2',
        customerNumber: 'NP-1001',
        customerName: 'User One',
        phone: '9800001001',
        district: 'Kathmandu',
        municipality: 'Kathmandu',
        wardNo: '1',
        promoCode: 'ONCE20',
        items: [{ productId: 'prod-jkt', name: 'Winter Jacket', price: 2000, quantity: 1, selectedSize: 'M' }]
      }
    ]
  });
  assert.equal(ordRes1Dup.body.refused.length, 1);
  assert.match(ordRes1Dup.body.refused[0].message, /already used/i);
  assert.equal(shared.promos[0].usedCount, 1);

  // Alias account sharing phone/email is also blocked
  const aliasCheck = await invoke('POST /api/promos/check', custAliasSess, {
    code: 'ONCE20',
    productId: 'prod-jkt',
    quantity: 1
  });
  assert.equal(aliasCheck.body.ok, false);
  assert.equal(aliasCheck.body.alreadyUsed, true);

  // Unique second customer CAN still redeem the same coupon once
  const ordRes2 = await invoke('POST /api/orders', cust2Sess, {
    orders: [
      {
        id: 'ord-u2-1',
        customerNumber: 'NP-1002',
        customerName: 'User Two',
        phone: '9800001002',
        district: 'Kathmandu',
        municipality: 'Kathmandu',
        wardNo: '2',
        promoCode: 'ONCE20',
        items: [{ productId: 'prod-jkt', name: 'Winter Jacket', price: 2000, quantity: 1, selectedSize: 'L' }]
      }
    ]
  });
  assert.equal(ordRes2.body.refused?.length || 0, 0);
  assert.equal(shared.promos[0].usedCount, 2);

  // If flushShared fails during order placement, promo redemption & order are rolled back atomically
  flushOk = false;
  const cust4Sess = { role: 'customer', customerNumber: 'NP-1004' };
  const failRes = await invoke('POST /api/orders', cust4Sess, {
    orders: [
      {
        id: 'ord-u4-1',
        customerNumber: 'NP-1004',
        customerName: 'User Four',
        phone: '9800001004',
        district: 'Kathmandu',
        municipality: 'Kathmandu',
        wardNo: '4',
        promoCode: 'ONCE20',
        items: [{ productId: 'prod-jkt', name: 'Winter Jacket', price: 2000, quantity: 1, selectedSize: 'M' }]
      }
    ]
  });
  assert.equal(failRes.statusCode, 500);
  assert.equal(shared.promos[0].usedCount, 2);
  assert.equal(shared.orders.some((o: any) => o.id === 'ord-u4-1'), false);
  flushOk = true;

  // Cancelling pending order releases Cust1's usage so Cust1 can use it again
  const cancelRes = await invoke('POST /api/orders', cust1Sess, {
    orders: [{ id: 'ord-u1-1', customerNumber: 'NP-1001', status: 'cancelled' }]
  });
  assert.equal(cancelRes.statusCode, 200);
  assert.equal(shared.promos[0].usedCount, 1);
  const usageReleased = await invoke('GET /api/promos/usage/:code', cust1Sess, {}, { code: 'ONCE20' });
  assert.equal(usageReleased.body.used, false);
  assert.equal(usageReleased.body.canUse, true);
}

console.log('ALL PROMO & PRE-LAUNCH CHECKS PASSED');
