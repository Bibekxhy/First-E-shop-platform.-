// Every order status has an on-screen label, and nothing except a genuinely new order is ever called "Pending".
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ORDER_STATUS_INFO, orderStatusInfo, isKnownOrderStatus } from '../src/utils/orderStatus';

const ALL = ['pending', 'accepted', 'out_for_delivery', 'completed', 'cancelled', 'rejected', 'returned'];
for (const s of ALL) { assert.ok(isKnownOrderStatus(s), s); assert.ok(orderStatusInfo(s).label); }
assert.deepEqual(Object.keys(ORDER_STATUS_INFO).sort(), [...ALL].sort(), 'label table must list exactly the order statuses');
for (const s of ALL.filter((x) => x !== 'pending')) assert.notEqual(orderStatusInfo(s).label, 'Pending', `${s} must not look like Pending`);
assert.equal(orderStatusInfo('accepted').label, 'Accepted');
assert.equal(orderStatusInfo(undefined).label, 'Pending'); // no status = a brand new order
assert.notEqual(orderStatusInfo('on_hold').label, 'Pending'); // an unknown status shows its own name
assert.equal(orderStatusInfo('on_hold').label, 'on hold');
console.log('[PASS] every status has a label; only "pending" (or no status) is called Pending');

// The type and the guardian's list must match the label table
const types = fs.readFileSync(new URL('../src/types/store.ts', import.meta.url), 'utf8');
const m = types.match(/export type OrderStatus = ([^;]+);/);
const fromType = m![1].split('|').map((x) => x.trim().replace(/'/g, '')).sort();
assert.deepEqual(fromType, [...ALL].sort(), 'OrderStatus type changed: add its label in src/utils/orderStatus.ts');
console.log('[PASS] OrderStatus type and label table agree');
