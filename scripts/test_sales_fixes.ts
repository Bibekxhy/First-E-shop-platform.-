// Sales: shop-calendar days, no double counting, the total staying right when orders disappear, returned sales, Category Sale chips.
import { totalSales, vanishedSales, inSalesRange, type SaleLine } from '../src/utils/sales.ts';
import { salesInsights } from '../src/utils/insights.ts';
import { addSale, dropReturnedSales } from '../src/server/salesLedger.ts';
import { pickCategory, pickAll } from '../src/utils/categorySaleForm.ts';
import { computePrice, prioritizePromotionalItems } from '../src/utils/pricing.ts';

let f = 0;
const ok = (c: boolean, m: string) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) f++; };
const ord = (id: string, status: string, price: number, at: string, extra: any = {}): any => ({ id, status, items: [{ productId: 'p1', name: 'Tee', price, quantity: 1 }], totalPrice: price, createdAt: at, deliveredAt: at, ...extra });

// ── the shop day is the Nepal day (UTC+5:45), whatever clock the computer runs on ──
const now = new Date('2026-11-14T10:00:00Z'); // 15:45 in Nepal, 14 Nov
ok(totalSales([ord('a', 'completed', 100, '2026-11-13T20:00:00Z')], 'today', now).amount === 100, '01:45 Nepal time on the 14th counts as TODAY (it is still the 13th in UTC)');
ok(totalSales([ord('b', 'completed', 100, '2026-11-14T19:00:00Z')], 'today', now).amount === 0, '00:45 Nepal time on the 15th is NOT today (it is still the 14th in UTC)');
ok(totalSales([ord('c', 'completed', 100, '2026-11-13T17:00:00Z')], 'today', now).amount === 0, '22:45 Nepal time on the 13th is yesterday');
const endOfMonth = new Date('2026-11-30T19:00:00Z'); // 00:45 on 1 Dec in Nepal
ok(totalSales([ord('d', 'completed', 100, '2026-11-30T17:00:00Z')], 'month', endOfMonth).amount === 0, 'the month rolls over at Nepal midnight (a sale at 22:45 on 30 Nov is not "this month" on 1 Dec)');
ok(totalSales([ord('e', 'completed', 100, '2026-11-30T19:30:00Z')], 'month', endOfMonth).amount === 100, 'a sale at 01:15 on 1 Dec counts in December');
ok(!inSalesRange(new Date('nonsense'), 'today', now) && inSalesRange(new Date('nonsense'), 'all', now), 'a broken date never counts for today/month, always for all time');

// ── never twice ──
const line = (id: string, amount: number, at = '2026-11-14T08:00:00Z'): SaleLine => ({ id, amount, at });
ok(totalSales([], 'all', now, [line('x', 300), line('x', 300)]).amount === 300, 'the same order twice in the ledger is counted once');
ok(totalSales([ord('x', 'completed', 300, '2026-11-14T08:00:00Z')], 'all', now, [line('x', 300)]).amount === 300, 'an order in the list AND in the ledger is counted once');
ok(totalSales([ord('x', 'returned', 300, '2026-11-14T08:00:00Z')], 'all', now, [line('x', 300)]).amount === 0, 'a returned order whose ledger line is still there counts for nothing');
const ins = salesInsights([], [{ ...line('y', 500), items: [{ pid: 'p1', name: 'Tee', cat: 't', qty: 1, amount: 500 }] }, { ...line('y', 500), items: [{ pid: 'p1', name: 'Tee', cat: 't', qty: 1, amount: 500 }] }], [], 'all', now);
ok(ins.totalAmount === 500 && ins.bestSellers[0].qty === 1, 'Sales insights also counts a duplicated ledger line once');
ok(salesInsights([ord('z', 'completed', 100, '2026-11-13T20:00:00Z')], [], [], 'today', now).totalAmount === 100, 'Sales insights uses the same Nepal day as the total');

// ── the owner screen: a delivered order leaves the list after 24 h; the total must not dip while the ledger is fetched again ──
const seen = new Map<string, SaleLine>();
const o1 = ord('o1', 'completed', 700, '2026-11-14T08:00:00Z'), o2 = ord('o2', 'completed', 300, '2026-11-14T09:00:00Z');
ok(vanishedSales(seen, [o1, o2]).length === 0, 'nothing vanished while both orders are in the list');
const gone = vanishedSales(seen, [o2]);
ok(gone.length === 1 && gone[0].id === 'o1' && gone[0].amount === 700, 'an order that left the list is remembered as a sale line');
ok(totalSales([o2], 'all', now, gone).amount === 1000, 'the total stays 1000 after the order leaves the list');
ok(totalSales([o2], 'all', now, [...gone, ...[line('o1', 700)]]).amount === 1000, 'when the server ledger arrives the same order is not counted twice');
const back = vanishedSales(seen, [o2, { ...o1, status: 'returned' }]);
ok(back.length === 0, 'an order that was returned is not remembered as a sale');

// ── server ledger: a return takes the sale out ──
const ledger: SaleLine[] = [];
addSale(ledger, ord('r1', 'completed', 400, '2026-11-14T08:00:00Z'));
addSale(ledger, ord('r2', 'completed', 600, '2026-11-14T08:00:00Z'));
ok(!dropReturnedSales(ledger, [ord('r1', 'completed', 400, '2026-11-14T08:00:00Z')]), 'a completed order keeps its sale line');
ok(dropReturnedSales(ledger, [ord('r1', 'returned', 400, '2026-11-14T08:00:00Z')]) && ledger.length === 1 && ledger[0].id === 'r2', 'a returned order loses its sale line, others stay');
ok(!dropReturnedSales(ledger, []), 'orders already deleted keep their lines');

// ── Category Sale chips ──
const cats = ['tshirt', 'jeans', 'shoes'];
ok(JSON.stringify(pickAll({ all: false, ids: ['jeans'] })) === JSON.stringify({ all: true, ids: [] }), 'All chip: turns everything on');
ok(JSON.stringify(pickAll({ all: true, ids: [] })) === JSON.stringify({ all: false, ids: [] }), 'All chip again: turns it off');
ok(JSON.stringify(pickCategory({ all: true, ids: [] }, 'jeans', cats)) === JSON.stringify({ all: false, ids: ['tshirt', 'shoes'] }), 'with All on, tapping a category takes just that one out');
let st = { all: false, ids: [] as string[] };
for (const c of cats) st = pickCategory(st, c, cats);
ok(st.all === true && st.ids.length === 0, 'picking every category by hand turns All on (new categories are covered too)');
st = pickCategory(st, 'shoes', cats); ok(!st.all && st.ids.join() === 'tshirt,jeans', 'then un-picking one leaves the others');
ok(pickCategory({ all: false, ids: ['gone'] }, 'jeans', cats).ids.join() === 'jeans', 'a removed category is forgotten from the list');
ok(pickCategory({ all: false, ids: [] }, 'jeans', []).ids.join() === 'jeans', 'works when the category list is empty');

// ── Promotional items appear first in category product lists ──
const sampleItems = [
  { id: 'reg1', price: 900, onSale: false, isOutOfStock: false },
  { id: 'promoOos', price: 1200, onSale: true, isOutOfStock: true },
  { id: 'promo1', price: 1500, onSale: true, isOutOfStock: false },
  { id: 'reg2', price: 700, onSale: false, isOutOfStock: false },
  { id: 'promo2', price: 1100, onSale: true, isOutOfStock: false },
];
const sortedIds = prioritizePromotionalItems(
  sampleItems,
  (x) => x.onSale,
  (x) => x.isOutOfStock
).map((x) => x.id);
ok(
  sortedIds.join(',') === 'promo1,promo2,promoOos,reg1,reg2',
  'available promotional items lead, followed by out-of-stock promo items, then non-sale items in original order'
);

const saleSettings = {
  categorySale: { active: true, allCategories: false, categoryIds: ['men'], discountPercent: 20, excludedProductIds: ['m1'] }
};
const catItems = [
  { id: 'm1', price: 1000, category: 'men' },
  { id: 'm2', price: 1000, category: 'men' },
  { id: 'm3', price: 1200, category: 'men' }
];
const catSorted = prioritizePromotionalItems(
  catItems,
  (it) => computePrice(it.price, it.category, saleSettings, Date.now(), { productId: it.id }).onSale
).map((x) => x.id);
ok(catSorted.join(',') === 'm2,m3,m1', 'excluded regular item drops below active category sale items');

console.log(f ? 'FAILED' : 'all passed'); process.exit(f ? 1 : 0);
