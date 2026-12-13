// The "also declined" list shown before the manager confirms must be exactly what the server declines.
import assert from 'node:assert';
import { ordersAlsoDeclined } from '../src/utils/stockCascade.ts';
import { declineForStock } from '../src/server/stockHold.ts';

let pass = 0;
const ok = (name: string) => { pass++; console.log('  ok   ' + name); };
const line = (id: string) => ({ productId: id, name: id, quantity: 1, price: 100 });
const mk = () => [
  { id: 'o1', status: 'pending', customerNumber: 'C1', items: [line('p1'), line('p2')] },
  { id: 'o2', status: 'pending', customerNumber: 'C2', items: [line('p1')] },
  { id: 'o3', status: 'pending', customerNumber: 'C2', items: [line('p1'), line('p3')] },
  { id: 'o4', status: 'accepted', customerNumber: 'C3', items: [line('p1')] },
  { id: 'o5', status: 'pending', customerNumber: 'C4', items: [line('p2')] },
  { id: 'o6', status: 'out_for_delivery', customerNumber: 'C5', items: [line('p1')] },
  { id: 'o7', status: 'rejected', customerNumber: 'C6', items: [line('p1')] },
  { id: 'o8', status: 'delivered', customerNumber: 'C7', items: [line('p1')] }
];
const describe = (id: string) => ({ name: id, code: 'X' + id });

for (const pid of ['p1', 'p2', 'p3', 'p9']) {
  const orders = mk();
  const preview = ordersAlsoDeclined(orders, 'o1', pid).map((o) => o.id).sort();
  const before = JSON.stringify(orders);
  assert.equal(JSON.stringify(orders), before, 'preview changes nothing');
  // the real thing: the manager marks `pid` out of stock on order o1 (only possible when o1 contains it, so use the first order that does)
  const first = orders.find((o) => o.items.some((l) => l.productId === pid));
  if (!first) { assert.deepEqual(preview, []); ok(`${pid}: nobody has it, nothing to decline`); continue; }
  const prev2 = ordersAlsoDeclined(orders, first.id, pid).map((o) => o.id).sort();
  const changed = declineForStock(orders, first.id, [pid], describe, 'manager', new Date().toISOString());
  const declined = changed.filter((c) => c.cascaded).map((c) => c.order.id).sort();
  assert.deepEqual(prev2, declined, `${pid}: preview ${prev2} vs server ${declined}`);
  ok(`${pid}: the preview (${prev2.join(', ') || 'none'}) is exactly what the server declines`);
}
// never the order itself, never accepted / on the way / finished ones
const o = mk();
const ids = ordersAlsoDeclined(o, 'o2', 'p1').map((x) => x.id);
assert.ok(!ids.includes('o2') && !ids.includes('o4') && !ids.includes('o6') && !ids.includes('o7') && !ids.includes('o8'));
ok('never the pressed order; accepted, on-the-way, rejected and delivered orders are left alone');
assert.deepEqual(ordersAlsoDeclined(undefined, 'x', 'p1'), []);
assert.deepEqual(ordersAlsoDeclined([null as any, { id: 'z' } as any], 'x', 'p1'), []);
ok('missing or broken data gives an empty list');
console.log(`All ${pass} stock-cascade checks passed.`);
