// Run: tsx scripts/test_feedback_cloud.ts   (reviews must survive in the cloud copy and come back after a wipe)
import { buildDocs, assembleDocs } from '../src/ops/durable/mirror.ts';
import { mergeFeedback } from '../src/server/feedback.ts';
let failed = 0; const ok = (n: string, c: unknown) => { console.log(c ? '[PASS]' : '[FAIL]', n); if (!c) failed++; };
const fb = [
  { id: 'fb_1', productId: 'p1', customerNumber: 'NP-1', name: 'Ram K.', rating: 5, comment: 'Great fit', verified: true, createdAt: '2026-11-10T10:00:00.000Z' },
  { id: 'fb_2', productId: 'p2', customerNumber: 'NP-2', name: 'Sita', rating: 4, comment: '', verified: true, hidden: true, createdAt: '2026-11-11T10:00:00.000Z' }
];
const st: any = { gv: 1, sv: 1, ov: 1, groups: [], settings: {}, orders: [], customers: [], feedback: fb };
const docs = buildDocs(st);
ok('reviews are written to the cloud copy', docs.some((d) => d.collection === 'meta' && d.id === 'feedback'));
const back = assembleDocs(docs);
ok('reviews come back from the cloud copy exactly', JSON.stringify(back.feedback) === JSON.stringify(fb));
ok('a shop with NO reviews writes no review document (cannot wipe the cloud copy)', !buildDocs({ ...st, feedback: [] }).some((d) => d.id === 'feedback'));
const wiped: any[] = [];
const added = mergeFeedback(wiped, back.feedback);
ok('after a wipe the reviews are restored (hidden state kept)', added === 2 && wiped.length === 2 && wiped[1].hidden === true);
ok('restoring twice never duplicates a review', mergeFeedback(wiped, back.feedback) === 0 && wiped.length === 2);
if (failed) { console.log(failed, 'FAILED'); process.exit(1); } console.log('All review cloud-copy checks passed.');
