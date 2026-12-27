// Run: npx tsx scripts/test_feedback.ts
import assert from 'node:assert/strict';
import { checkInput, shortName, saveReview, summarize, summaryByProduct, publicReviews, removeReview, isVerifiedBuyer, tooMany, setHidden, ownerList, mergeFeedback, COMMENT_MAX, type Feedback } from '../src/server/feedback.ts';

import { rateText, addMessage, type CustomerMessage } from '../src/server/customerMessages.ts';
let n = 0; const ok = (name: string, f: () => void) => { f(); n++; console.log('✔', name); };
const A = { customerNumber: 'C1', customerName: 'Ram Sharma', verified: false };

ok('input: rating must be whole 1..5', () => {
  for (const r of [0, 6, 2.5, '', null, undefined, 'x', NaN]) assert.equal(checkInput({ productId: 'p', rating: r }).ok, false, String(r));
  assert.equal(checkInput({ productId: 'p', rating: 5 }).ok, true);
  assert.equal(checkInput({ productId: 'p', rating: '4' }).ok, true); // JSON from a form may send a number as text
});
ok('input: product required, comment optional/limited/text', () => {
  assert.equal(checkInput({ rating: 3 }).ok, false);
  assert.equal(checkInput({ productId: 'p', rating: 3, comment: 'x'.repeat(COMMENT_MAX + 1) }).ok, false);
  assert.equal(checkInput({ productId: 'p', rating: 3, comment: { a: 1 } }).ok, false);
  const c: any = checkInput({ productId: 'p', rating: 3, comment: '  nice\u0000 shirt  ' });
  assert.equal(c.comment, 'nice shirt');
});
ok('short name hides the surname', () => {
  assert.equal(shortName('Ram Sharma'), 'Ram S.'); assert.equal(shortName('Sita'), 'Sita'); assert.equal(shortName(''), 'Customer'); assert.equal(shortName(undefined), 'Customer');
});
ok('one review per customer per product; sending again edits it', () => {
  const l: Feedback[] = [];
  assert.equal(saveReview(l, { ...A, productId: 'p1', rating: 5, comment: 'great' }).created, true);
  const r = saveReview(l, { ...A, productId: 'p1', rating: 2, comment: 'changed my mind' });
  assert.equal(r.created, false); assert.equal(l.length, 1); assert.equal(l[0].rating, 2); assert.ok(l[0].updatedAt);
  saveReview(l, { ...A, productId: 'p2', rating: 4, comment: '' });
  saveReview(l, { customerNumber: 'C2', customerName: 'Sita', verified: true, productId: 'p1', rating: 4, comment: 'ok' });
  assert.equal(l.length, 3);
});
ok('summary / average / star counts', () => {
  const l: Feedback[] = [];
  for (const [c, r] of [['C1', 5], ['C2', 4], ['C3', 4]] as const) saveReview(l, { customerNumber: c, customerName: c, verified: false, productId: 'p', rating: r, comment: '' });
  const s = summarize(l, 'p'); assert.equal(s.count, 3); assert.equal(s.avg, 4.3); assert.deepEqual(s.stars, [0, 0, 0, 2, 1]);
  assert.deepEqual(summarize(l, 'none'), { avg: 0, count: 0, stars: [0, 0, 0, 0, 0] });
  assert.deepEqual(summaryByProduct(l), { p: { avg: 4.3, count: 3 } });
});
ok('public view never shows the customer number; marks own review', () => {
  const l: Feedback[] = []; saveReview(l, { ...A, productId: 'p', rating: 5, comment: 'x' });
  const v = publicReviews(l, 'p', 'C1'); assert.equal(v[0].mine, true); assert.ok(!('customerNumber' in v[0]));
  assert.equal(publicReviews(l, 'p', 'C9')[0].mine, false); assert.equal(publicReviews(l, 'p')[0].mine, false);
  assert.ok(!JSON.stringify(v).includes('C1'));
});
ok('delete: owner any, customer only own', () => {
  const l: Feedback[] = []; const id = saveReview(l, { ...A, productId: 'p', rating: 5, comment: '' }).review.id;
  assert.equal(removeReview(l, id, { owner: false, customerNumber: 'C2' }), false);
  assert.equal(removeReview(l, id, { owner: false }), false);
  assert.equal(removeReview(l, id, { owner: false, customerNumber: 'C1' }), true);
  const id2 = saveReview(l, { ...A, productId: 'p', rating: 5, comment: '' }).review.id;
  assert.equal(removeReview(l, id2, { owner: true }), true); assert.equal(l.length, 0);
});
ok('verified buyer = completed order containing the product', () => {
  const orders: any[] = [{ customerNumber: 'C1', status: 'pending', items: [{ productId: 'p' }] }, { customerNumber: 'C1', status: 'completed', items: [{ productId: 'q' }] }];
  assert.equal(isVerifiedBuyer(orders, 'C1', 'p'), false);
  orders.push({ customerNumber: 'C1', status: 'completed', items: [{ productId: 'p' }] });
  assert.equal(isVerifiedBuyer(orders, 'C1', 'p'), true); assert.equal(isVerifiedBuyer(orders, 'C2', 'p'), false);
  assert.equal(isVerifiedBuyer([{ customerNumber: ' C1 ', status: 'Completed', items: [{ productId: ' p ' }] }], 'C1', 'p'), true);
  assert.equal(isVerifiedBuyer([{ customerNumber: 'C1', status: 'completed', items: [{ productId: 'p', outOfStock: true }] }], 'C1', 'p'), false);
});
ok('rate limit counts only the last hour', () => {
  const l: Feedback[] = []; for (let i = 0; i < 20; i++) saveReview(l, { ...A, productId: 'p' + i, rating: 3, comment: '' });
  assert.equal(tooMany(l, 'C1'), true); assert.equal(tooMany(l, 'C2'), false); assert.equal(tooMany(l, 'C1', Date.now() + 2 * 3600000), false);
});
ok('hidden review: not counted, not shown to others, still shown to its writer (marked), stays hidden when edited', () => {
  const l: Feedback[] = [];
  const id = saveReview(l, { ...A, productId: 'p', rating: 1, comment: 'rude' }).review.id;
  saveReview(l, { customerNumber: 'C2', customerName: 'Sita', verified: false, productId: 'p', rating: 5, comment: '' });
  assert.equal(setHidden(l, id, true), true); assert.equal(setHidden(l, 'nope', true), false);
  assert.deepEqual(summarize(l, 'p').count, 1); assert.equal(summarize(l, 'p').avg, 5); assert.equal(summaryByProduct(l).p.count, 1);
  assert.equal(publicReviews(l, 'p', 'C2').length, 1); assert.equal(publicReviews(l, 'p').length, 1);
  const mine: any = publicReviews(l, 'p', 'C1'); assert.equal(mine.length, 2); assert.equal(mine.find((r: any) => r.mine).hidden, true);
  saveReview(l, { ...A, productId: 'p', rating: 1, comment: 'still rude' }); assert.equal(l[0].hidden, true);
  assert.equal(setHidden(l, id, false), true); assert.equal(summarize(l, 'p').count, 2);
});
ok('owner list: newest first, has product name and hidden flag, no customer number', () => {
  const l: Feedback[] = []; saveReview(l, { ...A, productId: 'p', rating: 3, comment: 'x' }, new Date('2026-01-01')); saveReview(l, { ...A, productId: 'q', rating: 4, comment: 'y' }, new Date('2026-02-01'));
  const o = ownerList(l, (id) => 'Name ' + id); assert.equal(o[0].product, 'Name q'); assert.equal(o[0].hidden, false); assert.ok(!JSON.stringify(o).includes('C1'));
});
ok('restore merge: adds missing, skips same id / same customer+product, rejects bad rows, never edits existing', () => {
  const l: Feedback[] = []; saveReview(l, { ...A, productId: 'p', rating: 5, comment: 'mine' });
  const existing = l[0];
  const incoming = [
    { ...existing, rating: 1, comment: 'OVERWRITE' },                                              // same id: skipped
    { id: 'fb_x', productId: 'p', customerNumber: 'C1', rating: 2, comment: '', name: 'A B' },    // same customer+product: skipped
    { id: 'fb_ok', productId: 'p', customerNumber: 'C9', rating: 4, comment: 'hi\u0000', name: 'Gita Rai', verified: true, hidden: true, createdAt: '2026-05-01T00:00:00Z' },
    { id: 'fb_bad', productId: 'p', customerNumber: 'C8', rating: 9 }, null, 'str', { id: '', productId: 'p', customerNumber: 'C7', rating: 3 }
  ];
  assert.equal(mergeFeedback(l, incoming), 1); assert.equal(l.length, 2); assert.equal(l[0].comment, 'mine');
  assert.equal(l[1].name, 'Gita R.'); assert.equal(l[1].comment, 'hi'); assert.equal(l[1].hidden, true);
  assert.equal(mergeFeedback(l, 'nope'), 0); assert.equal(mergeFeedback(l, incoming), 0);
});
ok('rate request message: wording and product ids saved (max 5), sent once per key', () => {
  const t = rateText('Nepal Shop', ['Blue Shirt', 'Red Dress']); assert.match(t.text, /Blue Shirt, Red Dress/); assert.match(t.text, /Nepal Shop/);
  assert.match(rateText('', []).text, /your order/); assert.match(rateText('S', ['a', 'b', 'c', 'd']).text, /and more/);
  const list: CustomerMessage[] = [];
  const m = { customerNumber: 'C1', key: 'rate:o1', kind: 'rate' as const, title: t.title, text: t.text, productIds: ['a', 'b', 'c', 'd', 'e', 'f'] };
  assert.equal(addMessage(list, m)!.productIds!.length, 5); assert.equal(addMessage(list, m), null);
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createSessionPersistence, SESSION_COOKIE_NAME } from '../src/server/sessionPersistence.ts';
import { registerStockAndReviewRoutes } from '../src/server/routes/stock.ts';

async function runAsyncChecks() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'np-fb-test-'));
  try {
    const customers = [
      { customerNumber: 'NP-637118', name: 'Bibek Chaudhary', phone: '9804275586', loginPinHash: 'hashed' },
      { customerNumber: 'NP-999000', name: 'Blocked User', phone: '9800000000', blacklisted: true }
    ];
    const sp = createSessionPersistence({
      dataDir: tmpDir,
      sessionsFile: path.join(tmpDir, 'sessions.json'),
      findCustomerByNumber: (num) => customers.find((c) => c.customerNumber === num) || null,
      isCustomerBlacklisted: (acct) => Boolean(acct?.blacklisted),
      getBlacklistInfo: ({ acct }) => ({ blocked: Boolean(acct?.blacklisted), reason: acct?.blacklisted ? 'blocked' : '' })
    });

    const freshTok = 'tok_fresh_valid';
    sp.sessions.set(freshTok, {
      token: freshTok,
      role: 'customer',
      userId: 'NP-637118',
      customerNumber: 'NP-637118',
      createdAt: Date.now(),
      expiresAt: Date.now() + 60_000
    });
    sp.blacklistedTokenInfo.set('tok_old_blacklisted', { at: Date.now(), reason: 'old block' });

    // Stale cookie must not shadow a valid Bearer session
    const reqWithStaleCookie: any = {
      cookies: { [SESSION_COOKIE_NAME]: 'tok_stale_cookie' },
      headers: { authorization: `Bearer ${freshTok}` },
      header: (h: string) => (h.toLowerCase() === 'authorization' ? `Bearer ${freshTok}` : undefined)
    };
    assert.equal(sp.tokenOfRequest(reqWithStaleCookie), freshTok);
    assert.equal(sp.wasReplaced(reqWithStaleCookie), false);
    assert.equal(sp.wasBlacklistedReason(reqWithStaleCookie).blacklisted, false);

    // HTTP vs HTTPS cookie attributes
    let capturedCookieOpts: any = null;
    const mockHttpRes: any = {
      req: { secure: false, headers: { host: '192.168.1.10:3000' } },
      cookie: (_name: string, _val: string, opts: any) => { capturedCookieOpts = opts; }
    };
    sp.setSessionCookie(mockHttpRes, freshTok);
    assert.equal(capturedCookieOpts.httpOnly, true);
    assert.equal(capturedCookieOpts.secure, false);
    assert.equal(capturedCookieOpts.sameSite, 'lax');

    const mockHttpsRes: any = {
      req: { secure: false, headers: { 'x-forwarded-proto': 'https', host: 'shop.example.com' } },
      cookie: (_name: string, _val: string, opts: any) => { capturedCookieOpts = opts; }
    };
    sp.setSessionCookie(mockHttpsRes, freshTok);
    assert.equal(capturedCookieOpts.httpOnly, true);
    assert.equal(capturedCookieOpts.secure, true);
    assert.equal(capturedCookieOpts.sameSite, 'none');
    n++; console.log('✔ session persistence: stale cookie fallback & HTTP/HTTPS cookie flags');

    // Full Express HTTP round-trip on /api/feedback/:productId and POST /api/feedback
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    const shared: any = {
      orders: [
        { id: 'ord-delivered', customerNumber: 'NP-637118', status: 'completed', items: [{ productId: 'prod-green', name: 'Green finish' }] },
        { id: 'ord-pending', customerNumber: 'NP-637118', status: 'pending', items: [{ productId: 'prod-pending', name: 'Pending coat' }] }
      ],
      feedback: [],
      groups: [{ id: 'g1', items: [{ id: 'prod-green', name: 'Green finish' }, { id: 'prod-pending', name: 'Pending coat' }] }]
    };
    registerStockAndReviewRoutes(app, {
      getSessionFromRequest: (req: any) => {
        const t = sp.tokenOfRequest(req);
        return t ? sp.sessions.get(t) || null : null;
      },
      requireRole: () => (_req: any, _res: any, next: any) => next(),
      shared,
      setProductStock: () => true,
      findProduct: (id: string) => shared.groups[0].items.find((x: any) => x.id === id) || null,
      flushShared: () => true,
      flushSharedAsync: async () => true,
      broadcastRealtimeSync: () => {},
      storeCustomerMessage: () => null,
      persistShared: () => {},
      purgeExpiredOrders: () => false,
      productExists: (id: string) => shared.groups[0].items.some((x: any) => x.id === id),
      pushCustomerNow: () => {},
      productNameOf: (id: string) => shared.groups[0].items.find((x: any) => x.id === id)?.name || '',
      findCustomerByNumber: (num: string) => customers.find((c) => c.customerNumber === num) || null
    });

    const server = await new Promise<any>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const port = (server.address() as any).port;
      const base = `http://127.0.0.1:${port}`;

      // 1. Guest sees canReview: false
      const guestRes = await fetch(`${base}/api/feedback/prod-green`);
      const guestJson: any = await guestRes.json();
      assert.equal(guestJson.canReview, false);

      // 2. Delivered buyer with Bearer token + stale cookie sees canReview: true
      const buyerRes = await fetch(`${base}/api/feedback/prod-green`, {
        headers: {
          Authorization: `Bearer ${freshTok}`,
          Cookie: `${SESSION_COOKIE_NAME}=tok_stale_cookie`
        }
      });
      const buyerJson: any = await buyerRes.json();
      assert.equal(buyerJson.canReview, true);

      // 3. Undelivered product stays canReview: false and POST is rejected 403
      const pendGet: any = await (await fetch(`${base}/api/feedback/prod-pending`, {
        headers: { Authorization: `Bearer ${freshTok}` }
      })).json();
      assert.equal(pendGet.canReview, false);
      const pendPost = await fetch(`${base}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freshTok}` },
        body: JSON.stringify({ productId: 'prod-pending', rating: 5, comment: 'nice' })
      });
      assert.equal(pendPost.status, 403);

      // 4. Delivered product POST succeeds 200 and saves review
      const postRes = await fetch(`${base}/api/feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshTok}`,
          Cookie: `${SESSION_COOKIE_NAME}=tok_stale_cookie`
        },
        body: JSON.stringify({ productId: 'prod-green', rating: 5, comment: 'Great fit' })
      });
      const postJson: any = await postRes.json();
      assert.equal(postRes.status, 200);
      assert.equal(postJson.ok, true);
      assert.equal(postJson.reviews.length, 1);
      assert.equal(postJson.reviews[0].mine, true);
      assert.equal(postJson.reviews[0].verified, true);
      n++; console.log('✔ HTTP feedback route: delivered buyer authenticated with Bearer + stale cookie');
    } finally {
      server.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runAsyncChecks().then(() => {
  console.log(`\n${n} checks passed`);
}).catch((err) => {
  console.error(err);
  process.exit(1);
});
