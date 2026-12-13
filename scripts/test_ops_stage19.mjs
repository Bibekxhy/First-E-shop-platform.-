import { groupReports, keyWords } from '../src/server/reportGroups.ts';
let pass = 0, fail = 0; const ok = (c, n) => { if (c) { pass++; console.log('  ok   ' + n); } else { fail++; console.log('  FAIL ' + n); } };
const mk = (id, text, min = 0) => ({ id, text, createdAt: new Date(Date.now() - min * 60000).toISOString() });
const g = groupReports([
  mk('1', 'My payment page is not loading'), mk('2', 'payment page not loading on my phone'), mk('3', 'Cannot load the payment page'),
  mk('4', 'Size chart is wrong for jeans'), mk('5', 'size chart wrong'), mk('6', 'Delivery rider never called me'), mk('7', 'Order was delivered late')
]);
const by = Object.fromEntries(g.map((r) => [r.id, r]));
ok(by['1'].groupId === by['2'].groupId && by['2'].groupId === by['3'].groupId && by['1'].groupSize === 3, 'three "payment page" reports are one group of 3');
ok(by['4'].groupId === by['5'].groupId && by['4'].groupSize === 2, 'size chart reports are one group of 2');
ok(by['6'].groupSize === 1 && by['7'].groupSize === 1 && by['6'].groupId !== by['7'].groupId, 'different problems stay apart');
ok(by['1'].groupId !== by['4'].groupId, 'payment and size chart are different groups');
ok(keyWords('The orders were ordered, ordering!').join() === 'order', 'plural / ed / ing words count as one word');
ok(groupReports([]).length === 0, 'empty list is fine');
ok(groupReports([mk('a', '!!!')])[0].groupSize === 1, 'a report with no useful words is alone');
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
