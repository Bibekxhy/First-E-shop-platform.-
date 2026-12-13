// Run: npx tsx scripts/test_stock_hold.ts
import assert from 'node:assert/strict';
import { declineForStock, waitingFor, waitingProductIds, keepWaitingFlags } from '../src/server/stockHold.ts';

let n = 0; const ok = (name: string, f: () => void) => { f(); n++; console.log('✔', name); };
const NOW = '2026-11-16T10:00:00.000Z';
const desc = (id: string, line: any) => ({ name: line.name || id, code: 'C-' + id });
const ord = (id: string, status: string, ...pids: string[]) => ({
  id,
  status,
  customerNumber: 'NP-' + id,
  totalPrice: pids.length * 500,
  items: pids.map((p) => ({ productId: p, name: 'Name ' + p, price: 500, quantity: 1 }))
});
const shop = () => [ord('acc', 'accepted', 'X'), ord('done', 'completed', 'X'), ord('p21', 'pending', 'X'), ord('p22', 'pending', 'X'), ord('p23', 'pending', 'X'), ord('onlyY', 'pending', 'Y'), ord('mixed', 'pending', 'X', 'Y'), ord('out', 'out_for_delivery', 'X')];

ok('21st order marked out of stock: single-item pending orders decline and multi-item keeps remaining items active', () => {
  const o = shop();
  const r = declineForStock(o, 'p21', ['X'], desc, 'manager', NOW);
  assert.deepEqual(r.map((c) => c.order.id).sort(), ['mixed', 'p21', 'p22', 'p23']);
  assert.equal(r[0].order.id, 'p21'); assert.equal(r[0].cascaded, false); assert.ok(r.slice(1).every((c) => c.cascaded));
  for (const id of ['p21', 'p22', 'p23']) {
    const x = o.find((q) => q.id === id)!;
    assert.equal(x.status, 'rejected');
    assert.equal((x as any).rejectReason, 'out_of_stock');
    assert.equal(x.totalPrice, 0);
  }
  const mixed = o.find((q) => q.id === 'mixed')!;
  assert.equal(mixed.status, 'pending');
  assert.equal(mixed.totalPrice, 500);
  assert.equal((mixed.items[0] as any).outOfStock, true);
  assert.equal((mixed.items[1] as any).outOfStock, undefined);
});
ok('accepted, delivered, on-the-way and other-product orders are left alone on cascade', () => {
  const o = shop(); declineForStock(o, 'p21', ['X'], desc, 'manager', NOW);
  for (const id of ['acc', 'done', 'out']) assert.notEqual(o.find((q) => q.id === id)!.status, 'rejected', id);
  assert.equal(o.find((q) => q.id === 'onlyY')!.status, 'pending');
});
ok('an order with two products keeps Y active when X runs out, and moves to Stock pending if Y also runs out', () => {
  const o = shop();
  declineForStock(o, 'p21', ['X'], desc, 'manager', NOW);
  const mixed = o.find((q) => q.id === 'mixed') as any;
  assert.equal(mixed.status, 'pending');
  assert.equal(mixed.stockHold, undefined);
  assert.equal((o.find((q) => q.id === 'p22') as any).stockHold.withOrder, 'p21');
  assert.equal((o.find((q) => q.id === 'p21') as any).stockHold.withOrder, undefined);

  // Now Y runs out directly on mixed -> all items OOS -> Stock pending tracking both X and Y
  const r2 = declineForStock(o, 'mixed', ['Y'], desc, 'manager', NOW);
  assert.equal(r2[0].partial, false);
  assert.equal(mixed.status, 'rejected');
  assert.equal(mixed.rejectReason, 'out_of_stock');
  assert.equal(mixed.totalPrice, 0);
  assert.deepEqual(mixed.stockHold.products.map((p: any) => p.id).sort(), ['X', 'Y']);
});
ok('who did it and why is written on every updated order', () => {
  const o = shop(); declineForStock(o, 'p21', ['X'], desc, 'owner', NOW);
  assert.match((o.find((q) => q.id === 'p22') as any).serviceNotes[0], /Out of stock \(C-X\) by owner.*together with/);
  assert.doesNotMatch((o.find((q) => q.id === 'p21') as any).serviceNotes[0], /together/);
  assert.match((o.find((q) => q.id === 'mixed') as any).serviceNotes[0], /Out of stock item \(C-X\) by owner.*1 item\(s\) remain active/);
});
ok('unknown order id changes nothing', () => { const o = shop(); assert.equal(declineForStock(o, 'nope', ['X'], desc, 'm', NOW).length, 0); assert.ok(!o.some((x) => x.status === 'rejected')); });
ok('one Restock finds every waiting order (both Stock pending and partial active orders)', () => {
  const o = shop(); declineForStock(o, 'p21', ['X'], desc, 'manager', NOW);
  assert.deepEqual(waitingFor(o, 'X').map((x) => x.id).sort(), ['mixed', 'p21', 'p22', 'p23']);
  assert.deepEqual(waitingFor(o, 'Y'), []);
  (o.find((q) => q.id === 'p22') as any).stockHold.restockedAt = NOW; // already restocked ones are not found again
  (o.find((q) => q.id === 'mixed') as any).items[0].restockedAt = NOW; // partial item restocked is not found again
  assert.deepEqual(waitingFor(o, 'X').map((x) => x.id).sort(), ['p21', 'p23']);
  assert.deepEqual([...waitingProductIds(o)], ['X']);
});
ok('catalog save cannot clear out-of-stock while customers wait; products nobody waits for are free to change', () => {
  const o = shop(); declineForStock(o, 'p21', ['X'], desc, 'manager', NOW);
  const cur = [{ items: [{ id: 'X', isOutOfStock: true }, { id: 'Z', isOutOfStock: true }, { id: 'Y' }] }];
  const incoming = [{ items: [{ id: 'X', isOutOfStock: false }, { id: 'Z', isOutOfStock: false }, { id: 'Y', isOutOfStock: false }] }];
  assert.deepEqual(keepWaitingFlags(cur, incoming, o), ['X']);
  assert.equal(incoming[0].items[0].isOutOfStock, true); assert.equal(incoming[0].items[1].isOutOfStock, false);
  // nobody waiting -> nothing is forced
  const free = [{ items: [{ id: 'X', isOutOfStock: false }] }]; assert.deepEqual(keepWaitingFlags(cur, free, shop()), []); assert.equal(free[0].items[0].isOutOfStock, false);
  // after Restock (everyone marked restocked) the flag may be cleared
  for (const x of o as any[]) {
    if (x.stockHold) x.stockHold.restockedAt = NOW;
    for (const it of x.items || []) if (it.outOfStock) it.restockedAt = NOW;
  }
  const after = [{ items: [{ id: 'X', isOutOfStock: false }] }]; assert.deepEqual(keepWaitingFlags(cur, after, o), []);
});
console.log(`\n${n} checks passed`);
