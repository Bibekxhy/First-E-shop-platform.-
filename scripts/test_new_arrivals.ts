import { computeNewArrivalRanks } from '../src/utils/newArrivals.ts';
let fail = 0;
const check = (n: string, ok: boolean) => { console.log(`[${ok ? 'PASS' : 'FAIL'}] ${n}`); if (!ok) fail++; };
const mk = (cats: string[], per: number, startDay = 1) => cats.flatMap((c, ci) => Array.from({ length: per }, (_, i) => ({ id: `${c}-${i}`, category: c, createdAt: new Date(2026, 0, startDay + i + ci * 0.01).toISOString() })));
const cats6 = ['men', 'women', 'kids', 'footwear', 'accessories', 'bundles'];
check('6 categories, 25 products each -> 60 (10 per category)', computeNewArrivalRanks(mk(cats6, 25)).size === 60);
check('adding a category -> +10', computeNewArrivalRanks(mk([...cats6, 'new'], 25)).size === 70);
check('deleting a category -> -10', computeNewArrivalRanks(mk(cats6.slice(0, 5), 25)).size === 50);
// the old bug: a category whose products are all older still gets its own 10
const items = [...mk(['men'], 40, 100), ...mk(['bundles'], 12, 1)];
const r = computeNewArrivalRanks(items);
check('old-but-only bundles still appear (10 of 12)', [...r.keys()].filter((k) => k.startsWith('bundles')).length === 10);
check('men capped at 10 and are the newest 10', [...r.keys()].filter((k) => k.startsWith('men')).length === 10 && r.has('men-39') && !r.has('men-29'));
check('category with 3 products gives 3', computeNewArrivalRanks(mk(['kids'], 3)).size === 3);
check('newest overall has rank 0, ranks follow time', (() => { const m = computeNewArrivalRanks(items); return m.get('men-39') === 0; })());
check('missing / bad dates do not crash', computeNewArrivalRanks([{ id: 'a', category: 'x' }, { id: 'b', category: 'x', createdAt: 'nope' }]).size === 2);
console.log(fail ? `${fail} FAILED` : 'All new-arrival checks passed.');
process.exit(fail ? 1 : 0);
