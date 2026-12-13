// Stock + promo fixes: totals after a partly out-of-stock order, promo use given back when an order is declined for stock,
// and the last use of a limited promo surviving a customer's edit.
import { declineForStock, waitingFor } from '../src/server/stockHold.ts';
import { releasePromoUsage } from '../src/server/promoRelease.ts';
import { evaluatePromo } from '../src/utils/promos.ts';
import { orderValue } from '../src/utils/sales.ts';

let f = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) f++; };
const now = '2026-12-05T10:00:00.000Z';
const describe = (id: string, line: any) => ({ name: line.name || id, code: id.toUpperCase() });

// ── partly out of stock: payable = remaining items - promo (same number every screen computes) ──
const mk = (): any => ({ id: 'o1', status: 'pending', customerNumber: 'C1', promoCode: 'SAVE', promoDiscount: 200, subtotalPrice: 1000, totalPrice: 800,
  items: [{ productId: 'P', name: 'P', price: 500, quantity: 1 }, { productId: 'Q', name: 'Q', price: 500, quantity: 1 }] });
const orders = [mk()];
const res = declineForStock(orders, 'o1', ['P'], describe, 'manager', now);
ok(res.length === 1 && res[0].partial, 'one item out of stock keeps the order active');
ok(orders[0].totalPrice === 300 && orders[0].totalPrice === orderValue(orders[0]), 'total = 500 - 200 promo = 300 (the same as the screens compute)');
ok(orders[0].subtotalPrice === 500, 'subtotal follows the remaining items');
const small: any[] = [{ ...mk(), promoDiscount: 700, subtotalPrice: 1000 }];
declineForStock(small, 'o1', ['P'], describe, 'manager', now);
ok(small[0].totalPrice === 0 && small[0].promoDiscount === 500, 'a promo bigger than what is left is cut to what is left (never a negative total)');
const noPromo: any[] = [{ id: 'o2', status: 'pending', items: [{ productId: 'P', price: 500, quantity: 1 }, { productId: 'Q', price: 250, quantity: 2 }], totalPrice: 1000 }];
declineForStock(noPromo, 'o2', ['P'], describe, 'manager', now);
ok(noPromo[0].totalPrice === 500 && noPromo[0].subtotalPrice === undefined && noPromo[0].promoDiscount === undefined, 'no promo: total is the remaining items, no promo fields invented');

// ── an active order with one flagged item is "waiting" but has no hold: restocking must be able to mark it ──
const waiting = waitingFor(orders, 'P');
ok(waiting.length === 1 && !waiting[0].stockHold, 'a partly out-of-stock order is waiting for the product and has no stockHold (the restock route must not assume one)');
for (const o of waiting) { if (o.stockHold) o.stockHold.restockedAt = now; for (const it of o.items) if (it.productId === 'P' && it.outOfStock && !it.restockedAt) it.restockedAt = now; }
ok(waitingFor(orders, 'P').length === 0, 'after the restock loop the order is no longer waiting');

// ── a fully declined order gives its promo use back, once ──
const shared: any = { pv: 0, customers: [], promos: [{ code: 'ONE', usedCount: 1, usedByCustomers: ['C1'], redemptions: [{ orderId: 'o9', customerNumber: 'C1' }], usedByAccounts: [] }] };
const dead: any = { id: 'o9', customerNumber: 'C1', promoCode: 'ONE' };
releasePromoUsage(shared, dead); releasePromoUsage(shared, dead);
ok(shared.promos[0].usedCount === 0 && shared.promos[0].usedByCustomers.length === 0 && shared.promos[0].redemptions.length === 0 && dead.promoUsageReleased === true, 'promo use returned (count, customer list, redemptions)');
ok(shared.pv === 1, 'and only once, even when called twice');

// ── the last use of a limited code: the order that holds it can still be edited ──
const promo: any = { code: 'LAST', active: true, type: 'fixed', value: 100, maxUses: 1, usedCount: 1 };
const asIs = evaluatePromo({ promo, subtotal: 800, deliveryFee: 100 });
const forEdit = evaluatePromo({ promo: { ...promo, usedCount: 0 }, subtotal: 800, deliveryFee: 100 });
ok(!asIs.ok, 'the limit check refuses the order\'s own use (what used to drop the promo on edit)');
ok(forEdit.ok, 'with the order\'s own use taken out, the promo still applies after an edit');

console.log(f ? 'FAILED' : 'all passed'); process.exit(f ? 1 : 0);
