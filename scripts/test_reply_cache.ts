// Run: npx tsx scripts/test_reply_cache.ts   (offline: no AI key, no network)
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { ReplyCache, questionKey, settingsFingerprint, catalogFingerprint, CACHE_VERSION } from '../src/chatbot/server/replyCache.ts';
import { registerChatbotRoutes } from '../src/chatbot/server/routes.ts';
import { ChatLimiter } from '../src/chatbot/server/rateLimit.ts';
import type { ShopData } from '../src/chatbot/server/tools.ts';

let n = 0; const ok = (name: string, f: () => void | Promise<void>) => Promise.resolve(f()).then(() => { n++; console.log('✔', name); });
const mkShop = (): ShopData => ({
  settings: { shopName: 'Test Wear', location: 'Dharan', phone: '9800000000', deliveryInfo: 'Delivery in 2 days' },
  groups: [{ id: 'g1', name: 'Pants', category: 'pants', gender: 'men', defaultPrice: 2000, items: [
    { id: 'p1', groupId: 'g1', name: 'Baggy Pant', price: 2000, category: 'pants', gender: 'men', availableSizes: ['30', '32'], createdAt: '2026-10-01T00:00:00Z' }] }]
});
const U = (text: string) => [{ role: 'user', text }];
const out = (reply: string, extra: any = {}) => ({ reply, cards: [], orderDraft: null, toolCalls: [], model: 'gemini-x', ...extra });

(async () => {
await ok('different wordings of the same question give the same key', () => {
  const k = (t: string) => questionKey(t)?.key;
  assert.equal(k('Is COD available?'), 'cod'); assert.equal(k('cod available'), 'cod'); assert.equal(k('Do you have Cash on Delivery please?'), 'cod');
  assert.equal(k('C.O.D cha?'), 'cod'); assert.equal(k('Hello sir, COD hunchha?'), 'cod');
  assert.equal(k('online payment available?'), k('Do you accept eSewa'));
  assert.notEqual(k('cod available'), k('delivery charge'));
});
await ok('questions that need a person\'s own data or may hold private text are never saved', () => {
  for (const t of ['where is my order', 'track order', 'cancel my order', 'my number is 9800000000', 'order 1234', 'email me at a@b.com', 'see https://x.com', 'is size 32 available', 'under 1000 price', '', '   ', 'x'.repeat(200), 'mero order kaha cha', 'refund status'])
    assert.equal(questionKey(t), null, JSON.stringify(t));
});
await ok('save then reuse; follow-ups, order drafts, order tools and off-topic answers are never saved', () => {
  const c = new ReplyCache(); const shop = mkShop();
  assert.equal(c.lookup(U('is cod available?'), shop), null);
  assert.equal(c.store(U('is cod available?'), shop, out('Yes, Cash on Delivery is available.')), true);
  assert.equal(c.lookup(U('COD available please'), shop)?.reply, 'Yes, Cash on Delivery is available.');
  // a follow-up (2 messages) is never answered from the cache, and never saved
  const two = [{ role: 'user', text: 'hi' }, { role: 'assistant', text: 'Hello' }, { role: 'user', text: 'is cod available?' }];
  assert.equal(c.lookup(two, shop), null); assert.equal(c.store(two, shop, out('x')), false);
  assert.equal(c.store(U('buy baggy pant'), shop, out('ok', { orderDraft: { productId: 'p1' } })), false);
  assert.equal(c.store(U('buy baggy pant'), shop, out('ok', { toolCalls: ['prepare_order'] })), false);
  assert.equal(c.store(U('pizza recipe'), shop, out('no', { toolCalls: ['off_topic'], model: 'static-offtopic' })), false);
  assert.equal(c.store(U('delivery time'), shop, out('')), false);
  const s = c.stats(); assert.equal(s.hits, 1); assert.equal(s.entries, 1);
});
await ok('shop update: settings answers go stale when settings change, product answers when products change', () => {
  const c = new ReplyCache(); const shop = mkShop();
  c.store(U('delivery time'), shop, out('2 days', { toolCalls: ['get_store_info'] }));               // faq: settings
  c.store(U('show baggy pant'), shop, out('Here it is', { toolCalls: ['search_products'], cards: [{ id: 'p1' } as any] })); // catalog
  assert.ok(c.lookup(U('delivery time'), shop)); assert.ok(c.lookup(U('show baggy pant'), shop));
  // a product price changes: the policy answer stays, the product answer is asked again
  shop.groups![0].items[0].price = 1500;
  assert.ok(c.lookup(U('delivery time'), shop), 'policy answer unaffected by a price change');
  assert.equal(c.lookup(U('show baggy pant'), shop), null, 'product answer stale after a price change');
  // stock flag
  const s2 = mkShop(); c.store(U('show baggy pant'), s2, out('Here', { toolCalls: ['search_products'] })); assert.ok(c.lookup(U('show baggy pant'), s2));
  s2.groups![0].items[0].isOutOfStock = true; assert.equal(c.lookup(U('show baggy pant'), s2), null, 'stale after out of stock');
  // owner changes the delivery text / shop name / discount -> policy answers asked again
  for (const change of [(s: any) => { s.settings.deliveryInfo = 'Delivery in 5 days'; }, (s: any) => { s.settings.shopName = 'New Name'; }, (s: any) => { s.settings.isDiscountActive = true; s.settings.discountPercent = 10; }]) {
    const sh = mkShop(); const cc = new ReplyCache(); cc.store(U('delivery time'), sh, out('2 days', { toolCalls: ['get_store_info'] })); assert.ok(cc.lookup(U('delivery time'), sh));
    change(sh); assert.equal(cc.lookup(U('delivery time'), sh), null);
  }
});
await ok('COD-style question answered without a tool is a settings answer (survives product changes)', () => {
  const c = new ReplyCache(); const shop = mkShop();
  c.store(U('is cod available?'), shop, out('Yes COD, Rs. 100 delivery.'));
  shop.groups![0].items[0].isOutOfStock = true; shop.groups![0].items[0].price = 1;
  assert.equal(c.lookup(U('cod available'), shop)?.reply, 'Yes COD, Rs. 100 delivery.');
});
await ok('a non-policy question answered without a tool depends on the products', () => {
  const c = new ReplyCache(); const shop = mkShop();
  c.store(U('what do you recommend'), shop, out('Try the baggy pant!'));
  assert.ok(c.lookup(U('what do you recommend'), shop)); shop.groups![0].items[0].price = 5; assert.equal(c.lookup(U('what do you recommend'), shop), null);
});
await ok('near-identical policy wording matches; a differing short word / product wording does not', () => {
  const c = new ReplyCache(); const shop = mkShop();
  c.store(U('cod delivery nepal inside valley kathmandu'), shop, out('Yes.', { toolCalls: ['get_store_info'] }));
  assert.ok(c.lookup(U('cod delivery nepal valley kathmandu'), shop), 'one word fewer is the same question');
  assert.equal(c.lookup(U('cod delivery nepal valley kathmandu xl'), shop), null, 'a size-like short word changes the question');
  // product answers are exact-match only
  c.store(U('red cotton shirt for men cheap'), shop, out('Here', { toolCalls: ['search_products'] }));
  assert.equal(c.lookup(U('blue cotton shirt for men cheap'), shop), null);
  assert.equal(c.lookup(U('red cotton shirt men cheap'), shop)?.reply, 'Here', 'only stop words differ');
});
await ok('replies expire after the time limit', () => {
  let t = Date.now(); const c = new ReplyCache({ now: () => t }); const shop = mkShop();
  c.store(U('delivery charge'), shop, out('Rs. 100', { toolCalls: ['get_store_info'] }));
  t += 29 * 86400000; assert.ok(c.lookup(U('delivery charge'), shop)); t += 2 * 86400000; assert.equal(c.lookup(U('delivery charge'), shop), null);
});
await ok('keeps at most N replies, dropping the least used', () => {
  const c = new ReplyCache({ max: 3 }); const shop = mkShop();
  for (const q of ['delivery time', 'cod available', 'return policy', 'shop location']) { c.store(U(q), shop, out('a ' + q, { toolCalls: ['get_store_info'] })); c.lookup(U('delivery time'), shop); }
  assert.equal(c.stats().entries, 3); assert.ok(c.lookup(U('delivery time'), shop), 'the often-used one stays');
});
await ok('saved replies survive a restart; a bumped cache version or damaged file is ignored', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-')); const file = path.join(dir, 'chat_replies.json'); const shop = mkShop();
  const a = new ReplyCache({ file }); a.store(U('cod available'), shop, out('Yes', { toolCalls: ['get_store_info'] })); a.flush();
  assert.equal(new ReplyCache({ file }).lookup(U('is cod available?'), shop)?.reply, 'Yes');
  fs.writeFileSync(file, '{not json'); assert.equal(new ReplyCache({ file }).lookup(U('cod available'), shop), null);
  assert.ok(CACHE_VERSION && settingsFingerprint(shop) !== settingsFingerprint({ ...shop, settings: { ...shop.settings, shopName: 'Z' } }));
  assert.notEqual(catalogFingerprint(shop), catalogFingerprint({ ...shop, groups: [] }));
  fs.rmSync(dir, { recursive: true, force: true });
});
await ok('can be switched off', () => {
  const c = new ReplyCache({ enabled: false }); const shop = mkShop();
  assert.equal(c.store(U('cod available'), shop, out('Yes')), false); assert.equal(c.lookup(U('cod available'), shop), null);
});

// ── through the real /api/chat route: the AI is called once, the second person gets the saved reply ──
await ok('route: second customer asking the same thing gets the saved reply and the AI is NOT called again', async () => {
  let handler: any; const app: any = { post: (p: string, h: any) => { if (p === '/api/chat') handler = h; }, get: () => {} };
  const shop = mkShop(); let aiCalls = 0;
  const generate = async () => { aiCalls++; return { text: 'Yes, we can gift wrap your order.' }; };
  registerChatbotRoutes(app, { getShop: () => shop, generateOverride: generate as any, limiter: new ChatLimiter(), replyCache: new ReplyCache() });
  const ask = async (text: string, ip = '1.1.1.1') => { const res: any = { code: 200 }; res.status = (c: number) => { res.code = c; return res; }; res.set = () => res; res.json = (b: any) => { res.body = b; return res; }; await handler({ ip, socket: {}, body: { messages: [{ role: 'user', text }] } }, res); return res.body; };
  const log = console.log; console.log = () => {};
  try {
    const a = await ask('Is gift wrapping available?'); assert.equal(a.ok, true); assert.ok(!a.fromCache); assert.equal(aiCalls, 1);
    const b = await ask('do you have gift wrapping', '2.2.2.2'); assert.equal(b.fromCache, true); assert.equal(b.reply, a.reply); assert.equal(aiCalls, 1, 'no AI call for the repeat');
    const c = await ask('what is your return policy'); assert.ok(!c.fromCache); assert.equal(aiCalls, 2, 'a new kind of question still uses the AI');
    shop.settings.deliveryInfo = 'Delivery now takes 5 days'; // the shop is updated
    const d = await ask('is gift wrapping available'); assert.ok(!d.fromCache); assert.equal(aiCalls, 3, 'after a shop update the AI is asked again');
    const e = await ask('is gift wrapping available', '3.3.3.3'); assert.equal(e.fromCache, true); assert.equal(aiCalls, 3, 'and the new reply is saved again');
  } finally { console.log = log; }
});
console.log(`\n${n} checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
