// Run: npx tsx scripts/test_faq_answers.ts   (offline)
import assert from 'node:assert/strict';
import { intentOf, fixedAnswer } from '../src/chatbot/server/faqAnswers.ts';
import { registerChatbotRoutes } from '../src/chatbot/server/routes.ts';
import { ChatLimiter } from '../src/chatbot/server/rateLimit.ts';
import type { ShopData } from '../src/chatbot/server/tools.ts';

let n = 0; const ok = (name: string, f: () => void | Promise<void>) => Promise.resolve(f()).then(() => { n++; console.log('✔', name); });
const shop = (s: any = {}): ShopData => ({ settings: { shopName: 'Test Wear', location: 'Dharan, Koshi Road', phone: '9800000000', whatsapp: '+977-9800000099', ...s }, groups: [{ id: 'g', name: 'Tees', category: 'shirt', gender: 'men', defaultPrice: 900, items: [{ id: 'p1', groupId: 'g', name: 'Tee', price: 900, category: 'shirt', gender: 'men', availableSizes: ['M'], createdAt: '2026-10-01T00:00:00Z' }] }] });
const U = (t: string) => [{ role: 'user', text: t }];
const ans = (t: string, s: ShopData = shop()) => fixedAnswer(U(t), s);

(async () => {
await ok('COD questions in many wordings get the COD answer with Rs. 100 and "online payment not available"', () => {
  for (const q of ['is cod available?', 'COD available', 'Do you have cash on delivery?', 'cod cha?', 'Hello sir, COD hunchha please', 'is cash on delivery possible']) {
    const a = ans(q); assert.equal(a?.intent, 'cod', q);
    assert.match(a!.reply, /^Yes, Cash on Delivery/); assert.match(a!.reply, /Rs\. 100/); assert.match(a!.reply, /Online payment is not available yet/);
  }
  const deva = ans('क्यास अन डेलिभरी छ?');
  assert.equal(deva?.intent, 'cod');
  assert.match(deva!.reply, /^हो, नेपालभर क्यास अन डेलिभरी/);
  assert.match(deva!.reply, /रु\. 100/);
  assert.match(deva!.reply, /अनलाइन भुक्तानी अहिले उपलब्ध छैन/);
});
await ok('online payment, delivery charge, how to order', () => {
  assert.equal(ans('online payment available?')?.intent, 'onlinepay'); assert.match(ans('do you accept esewa')!.reply, /not available yet/);
  assert.equal(ans('delivery charge kati?')?.intent, 'deliverycharge'); assert.match(ans('what is the shipping fee')!.reply, /Rs\. 100 flat/);
  assert.equal(ans('how to order')?.intent, 'howto'); assert.match(ans('kasari order garne')!.reply, /tap Order/);
});
await ok('texts the owner wrote are used (delivery, returns); no policy written = no invented answer', () => {
  assert.match(ans('delivery time', shop({ deliveryInfo: 'Valley: 1 day. Outside valley: 3 days.' }))!.reply, /Valley: 1 day\. Outside valley: 3 days\.[\s\S]*Rs\. 100/);
  assert.match(ans('delivery time')!.reply, /deliver across all districts of Nepal/);
  assert.equal(ans('return policy'), null, 'no return policy written -> the AI answers');
  assert.equal(ans('can I exchange?')?.reply, undefined);
  assert.equal(ans('return policy', shop({ returnPolicy: 'Exchange within 3 days if unused.' }))!.reply, 'Exchange within 3 days if unused.');
});
await ok('location and contact come from the settings, and are missing = no answer', () => {
  assert.match(ans('where is your shop')!.reply, /located at Dharan, Koshi Road/);
  assert.match(ans('phone number')!.reply, /9800000000[\s\S]*WhatsApp at \+977-9800000099/);
  assert.equal(ans('where is your shop', shop({ location: '' })), null); assert.equal(ans('contact', shop({ phone: '', whatsapp: '' })), null);
});
await ok('discounts follow the settings: none running, and a store discount', () => {
  assert.match(ans('any discount?')!.reply, /no discount or sale/i);
  assert.match(ans('any offer today', shop({ isDiscountActive: true, discountPercent: 15 }))!.reply, /15% store-wide discount/);
});
await ok('a question that also mentions a product, size, number or someone\'s own order goes to the AI', () => {
  for (const q of ['cod for red shirt', 'is cod available for blue tee xl', 'delivery charge for 2 shirts', 'return the baggy pant', 'where is my order', 'track order', 'discount on hoodie', 'show me shirts', 'hello', 'thanks', 'what time do you open', 'order status', 'cancel order', 'cod available for p1'])
    assert.equal(ans(q), null, q);
});
await ok('Nepali asker also gets the Nepali line; English asker does not', () => {
  assert.match(ans('cod cha?')!.reply, /हो, नेपालभर क्यास अन डेलिभरी/); assert.doesNotMatch(ans('is cod available')!.reply, /[ऀ-ॿ]/);
});
await ok('only the last message counts, and an assistant message never triggers an answer', () => {
  assert.equal(fixedAnswer([{ role: 'user', text: 'show me shirts' }, { role: 'assistant', text: 'ok' }, { role: 'user', text: 'cod available?' }], shop())?.intent, 'cod');
  assert.equal(fixedAnswer([{ role: 'assistant', text: 'cod available?' }], shop()), null);
});
await ok('owner text is capped and cleaned', () => {
  const r = ans('delivery info', shop({ deliveryInfo: 'x'.repeat(2000) + '\u0000' }))!.reply; assert.ok(r.length < 800 && !r.includes('\u0000'));
});
await ok('route: plain shop questions never call the AI; product questions still do', async () => {
  let handler: any; const app: any = { post: (p: string, h: any) => { if (p === '/api/chat') handler = h; }, get: () => {} };
  let aiCalls = 0; const sh = shop();
  registerChatbotRoutes(app, { getShop: () => sh, generateOverride: (async () => { aiCalls++; return { text: 'AI says hi' }; }) as any, limiter: new ChatLimiter(), replyCache: false });
  const ask = async (text: string) => { const res: any = { code: 200 }; res.status = (c: number) => { res.code = c; return res; }; res.set = () => res; res.json = (b: any) => { res.body = b; return res; }; await handler({ ip: '1.1.1.1', socket: {}, body: { messages: [{ role: 'user', text }] } }, res); return res.body; };
  const log = console.log; console.log = () => {};
  try {
    const a = await ask('Is COD available?'); assert.equal(a.fixed, true); assert.match(a.reply, /Cash on Delivery/); assert.equal(aiCalls, 0);
    const b = await ask('delivery charge?'); assert.equal(b.fixed, true); assert.equal(aiCalls, 0);
    const c = await ask('do you have red shirts'); assert.ok(!c.fixed); assert.equal(aiCalls, 1);
    sh.settings.deliveryInfo = 'Now 4 days'; const d = await ask('delivery time'); assert.match(d.reply, /Now 4 days/); assert.equal(aiCalls, 1, 'owner edit shows at once, no AI');
  } finally { console.log = log; }
});
console.log(`\n${n} checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
