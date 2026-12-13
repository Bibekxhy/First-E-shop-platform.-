// Delivery fee rules (src/utils/delivery.ts).
import assert from 'node:assert';
import { prepareOrder, getStoreInfo } from '../src/chatbot/server/tools.ts';
import { fixedAnswer } from '../src/chatbot/server/faqAnswers.ts';
import { settingsFingerprint } from '../src/chatbot/server/replyCache.ts';
import { validateOrder } from '../src/ops/guardian.ts';
import { DEFAULT_DELIVERY_FEE, MAX_DELIVERY_FEE, cleanDeliveryFee, deliveryFeeOf, orderDeliveryCharge, orderToPay, deliveryFeeText } from '../src/utils/delivery.ts';

let pass = 0; const ok = (n: string) => { pass++; console.log('  ok   ' + n); };

// the owner's input
assert.equal(cleanDeliveryFee(0), 0); assert.equal(cleanDeliveryFee('0'), 0); assert.equal(cleanDeliveryFee(' 150 '), 150); assert.equal(cleanDeliveryFee(MAX_DELIVERY_FEE), MAX_DELIVERY_FEE);
ok('whole rupees from 0 to the maximum are accepted (numbers and typed text)');
for (const bad of [-1, 1.5, '1.5', '-5', 'abc', '', ' ', null, undefined, NaN, Infinity, MAX_DELIVERY_FEE + 1, '100000', {}, [], true, '1e3', '0x10'])
  assert.equal(cleanDeliveryFee(bad as any), null, `rejects ${String(bad)}`);
ok('negative, fractional, huge, text, empty and odd values are all refused');

// the shop setting
assert.equal(deliveryFeeOf(undefined), DEFAULT_DELIVERY_FEE); assert.equal(deliveryFeeOf({}), DEFAULT_DELIVERY_FEE); assert.equal(deliveryFeeOf({ deliveryFee: null }), 100);
assert.equal(deliveryFeeOf({ deliveryFee: 0 }), 0, '0 means free, NOT the default');
assert.equal(deliveryFeeOf({ deliveryFee: 250 }), 250); assert.equal(deliveryFeeOf({ deliveryFee: '250' }), 250);
assert.equal(deliveryFeeOf({ deliveryFee: -5 }), 100); assert.equal(deliveryFeeOf({ deliveryFee: 'abc' }), 100);
ok('never set → Rs. 100; 0 → free; a damaged value falls back to Rs. 100');

// one order
assert.equal(orderDeliveryCharge({}), 0); assert.equal(orderDeliveryCharge(null), 0); assert.equal(orderDeliveryCharge({ deliveryCharge: 100 }), 100);
assert.equal(orderDeliveryCharge({ deliveryCharge: -100 }), 0); assert.equal(orderDeliveryCharge({ deliveryCharge: 'x' }), 0); assert.equal(orderDeliveryCharge({ deliveryCharge: 99999999 }), 0);
ok('an order made before the fee existed, or with a damaged fee, has no delivery charge');
assert.equal(orderToPay({ totalPrice: 850, deliveryCharge: 100 }), 950);
assert.equal(orderToPay({ totalPrice: 850 }), 850, 'old orders are unchanged');
assert.equal(orderToPay({ totalPrice: 850, deliveryCharge: 0 }), 850);
assert.equal(orderToPay({}), 0); assert.equal(orderToPay(undefined), 0); assert.equal(orderToPay({ totalPrice: 'x' as any, deliveryCharge: 100 }), 100);
ok('to pay = products + delivery (old orders unchanged, no NaN)');

assert.equal(deliveryFeeText(100), 'Delivery charge: Rs. 100 per order'); assert.equal(deliveryFeeText(0), 'Free delivery');
ok('wording for customers');
// ── the chatbot quotes the owner's fee, never a fixed Rs. 100 ──────────────────────────────────────────────
const shopWith = (settings: any): any => ({ settings: { shopName: 'Test Wear', ...settings }, groups: [{ id: 'g1', name: 'Shirts', category: 'men', items: [{ id: 'p1', name: 'Plain Tee', price: 500, sizes: ['M'], availableSizes: ['M'] }] }] });
const ask = (t: string, settings: any) => fixedAnswer([{ role: 'user', text: t }], shopWith(settings))?.reply || '';
for (const q of ['is cod available?', 'delivery charge kati?', 'online payment available?', 'delivery info']) {
  assert.match(ask(q, { deliveryFee: 150 }), /Rs\. 150/, q);
  assert.doesNotMatch(ask(q, { deliveryFee: 150 }), /Rs\. 100\b/, q);
  const free = ask(q, { deliveryFee: 0 });
  assert.match(free, /free/i, q); assert.doesNotMatch(free, /Rs\. 0\b|Rs\. 100\b/, q);
  assert.match(ask(q, {}), /Rs\. 100/, q + ' (never set = Rs. 100)');
}
assert.doesNotMatch(ask('cod cha?', { deliveryFee: 0 }), /रु\. 0/); assert.match(ask('cod cha?', { deliveryFee: 150 }), /रु\. 150/);
ok('the chatbot answers use the owner\'s fee; 0 says free delivery; never set says Rs. 100 (English and Nepali)');

const info: any = getStoreInfo(shopWith({ deliveryFee: 250 })).result;
assert.match(JSON.stringify(info), /Rs\. 250/); assert.doesNotMatch(JSON.stringify(info), /Rs\. 100\b/);
assert.match(JSON.stringify((getStoreInfo(shopWith({ deliveryFee: 0 })).result as any)), /Free delivery|FREE/);
ok('the store info the AI reads follows the fee');

assert.notEqual(settingsFingerprint(shopWith({ deliveryFee: 100 })), settingsFingerprint(shopWith({ deliveryFee: 150 })));
ok('changing the fee invalidates cached chatbot answers (no stale "Rs. 100")');

for (const [fee, expect] of [[250, 250], [0, 0], [undefined, 100]] as const) {
  const r: any = prepareOrder(shopWith(fee === undefined ? {} : { deliveryFee: fee }), { product_id: 'p1', quantity: 2, size: 'M' });
  assert.ok(r.result.ok, JSON.stringify(r.result));
  const sum = r.result.order_summary;
  assert.equal(sum.delivery_charge_rs, expect); assert.equal(sum.total_to_pay_with_delivery_rs, sum.total_rs + expect);
}
ok('the order summary in the chat shows products + the owner\'s fee (strict: the order must prepare)');
// ── the data check: totalPrice is the PRODUCTS total, so a delivery charge must not hide a wrong total ──
const base = { id: 'o1', customerNumber: 'C1', status: 'pending', items: [{ productId: 'p1', quantity: 2, price: 500 }] };
assert.deepEqual(validateOrder({ ...base, totalPrice: 1000 } as any), [], 'products total matches');
assert.deepEqual(validateOrder({ ...base, totalPrice: 1000, deliveryCharge: 100 } as any), [], 'a delivery charge on a correct order is fine');
assert.ok(validateOrder({ ...base, totalPrice: 1100, deliveryCharge: 100 } as any).some((x: string) => /does not match/.test(x)), 'a total that already includes the delivery is flagged (it would be charged twice)');
assert.ok(validateOrder({ ...base, totalPrice: 5 } as any).some((x: string) => /does not match/.test(x)));
ok('the data check still catches a wrong total on orders that have a delivery charge');
console.log(`All ${pass} delivery-fee checks passed.`);
