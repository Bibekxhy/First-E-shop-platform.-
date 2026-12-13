// Fixed answers for the plain shop questions (COD, delivery charge, online payment, delivery, returns, location, contact, how to order,
// discounts). They are built straight from the shop's own settings, so no AI call is made at all, and they are always up to date:
// the text is made fresh from the settings every time.
//
// Careful rule: a question is answered here ONLY when every word of it belongs to that topic ("is cod available?", "delivery charge kati?").
// "cod for the red shirt" or "return the blue shirt size xl" has words about something else, so it goes to the AI as before.

import { questionKey } from './replyCache.ts';
import { getStoreInfo, deliveryChargeOf, onlinePaymentSummary } from './tools.ts';
import type { ShopData } from './tools.ts';

type Intent = 'greeting' | 'cod' | 'onlinepay' | 'deliverycharge' | 'delivery' | 'returns' | 'location' | 'contact' | 'howto' | 'discount';

// words that belong to a topic (besides the meaningless filler words questionKey already removes)
const VOCAB: Record<Intent, { key: string[]; also: string[] }> = {
  greeting: { key: ['hi', 'hello', 'hey', 'namaste', 'namaskar', 'good', 'morning', 'afternoon', 'evening'], also: ['there', 'shop', 'assistant', 'bot', 'bro', 'dai', 'didi', 'hajur', 'sanchai', 'kasto', 'cha', 'chha'] },
  cod: { key: ['cod'], also: ['delivery', 'nepal', 'payment', 'pay', 'cash', 'available', 'service', 'all', 'over', 'country', 'whole', 'inside', 'outside', 'valley', 'kathmandu', 'pokhara', 'dharan', 'biratnagar', 'possible', 'option', 'method', 'methods'] },
  onlinepay: { key: ['onlinepay'], also: ['payment', 'pay', 'cod', 'cash', 'method', 'methods', 'option', 'options', 'bank', 'banking', 'card', 'qr', 'available', 'other', 'which', 'what', 'how', 'yet', 'now', 'only', 'ways'] },
  deliverycharge: { key: ['deliverycharge', 'charge', 'charges', 'fee', 'fees'], also: ['delivery', 'shipping', 'cost', 'price', 'rate', 'much', 'what', 'how', 'kati', 'free', 'extra', 'nepal', 'kathmandu', 'valley', 'outside', 'inside', 'cod', 'rs', 'rupees', 'is', 'the', 'any'] },
  delivery: { key: ['delivery', 'deliver', 'shipping', 'ship', 'days', 'time'], also: ['cod', 'how', 'long', 'much', 'take', 'takes', 'when', 'where', 'do', 'area', 'areas', 'nepal', 'kathmandu', 'valley', 'outside', 'inside', 'pokhara', 'dharan', 'biratnagar', 'cities', 'city', 'country', 'whole', 'all', 'over', 'home', 'my', 'will', 'reach', 'arrive', 'kahile', 'kati', 'din', 'info', 'information', 'details', 'policy', 'service'] },
  returns: { key: ['return', 'returns', 'exchange', 'exchanges', 'refund', 'refunds', 'replace', 'replacement'], also: ['policy', 'policies', 'rules', 'rule', 'how', 'what', 'about', 'is', 'there', 'details', 'info', 'information', 'days', 'time', 'item', 'items', 'product', 'products', 'wrong', 'size', 'possible', 'phera', 'farkaune'] },
  location: { key: ['location', 'address', 'located', 'shop', 'store', 'pasal', 'dokan'], also: ['where', 'is', 'your', 'the', 'visit', 'find', 'come', 'physical', 'offline', 'branch', 'branches', 'map', 'exact', 'kaha', 'which', 'city'] },
  contact: { key: ['phone', 'whatsapp', 'contact', 'call', 'number', 'email'], also: ['your', 'the', 'shop', 'store', 'owner', 'details', 'info', 'how', 'can', 'reach', 'talk', 'speak', 'support', 'help', 'customer', 'care', 'viber', 'mobile', 'no', 'give', 'send', 'share', 'what', 'is', 'need'] },
  howto: { key: ['order', 'ordering', 'buy', 'purchase', 'checkout'], also: ['garne', 'garnu', 'garera', 'gari', 'how', 'to', 'do', 'i', 'can', 'place', 'make', 'process', 'steps', 'step', 'online', 'from', 'here', 'kasari', 'kinne', 'kinnu', 'guide', 'help', 'procedure', 'work', 'works', 'way', 'website', 'app', 'shop', 'item', 'product'] },
  discount: { key: ['discount', 'discounts', 'offer', 'offers', 'sale', 'sales', 'deal', 'deals', 'chhut', 'coupon'], also: ['any', 'is', 'there', 'current', 'currently', 'running', 'now', 'today', 'on', 'what', 'about', 'the', 'are', 'ongoing', 'special', 'festival', 'dashain', 'tihar', 'eid', 'cheap', 'cheaper', 'sasto'] }
};
// when several topics fit, the first listed wins
const ORDER: Intent[] = ['greeting', 'cod', 'onlinepay', 'deliverycharge', 'returns', 'discount', 'location', 'contact', 'howto', 'delivery'];

// Devanagari words that mean the same as the English keywords
const DEVA: [RegExp, string][] = [
  [/नमस्ते|नमस्कार/g, ' namaste '],
  [/क्यास\s*अन\s*डेलिभरी/g, ' cod '], [/डेलिभरी/g, ' delivery '], [/चार्ज/g, ' charge '], [/फिर्ता/g, ' return '], [/साट्न/g, ' exchange '],
  [/ठेगाना/g, ' address '], [/फोन/g, ' phone '], [/छुट/g, ' discount '], [/अनलाइन/g, ' online '], [/पैसा|भुक्तानी/g, ' payment '], [/पसल/g, ' shop '], [/कहाँ/g, ' where '],
  [/(?<![\u0900-\u097f])(छ|छन्|छैन|हो|हुन्छ|के|कि|ले|को|मा|लाई|कति)(?![\u0900-\u097f])/g, ' '] // filler words
];

const DEVA_SCRIPT = /[\u0900-\u097f]/;
const ROMAN_NEPALI = /\b(?:cha|chha|kati|huncha|hunchha|kaha|garne|kasari|namaste|namaskar|sanchai|kasto|chhut|farkaune|phera)\b/i;
const cap = (s: unknown, n: number) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, n);

export interface FixedAnswer { intent: Intent; reply: string }

/** The intent a question is purely about, or null (then the AI answers). */
export function intentOf(text: string): Intent | null {
  let t = String(text || '');
  for (const [re, to] of DEVA) t = t.replace(re, to);
  const q = questionKey(t);
  if (!q) return null;
  const hits = ORDER.filter((i) => {
    const v = VOCAB[i];
    return q.tokens.some((w) => v.key.includes(w)) && q.tokens.every((w) => v.key.includes(w) || v.also.includes(w));
  });
  return hits[0] ?? null;
}

/** A ready answer built from the shop settings, or null when the shop has not given the needed information (the AI then answers). */
export function fixedAnswer(messages: { role: string; text: string }[], shop: ShopData): FixedAnswer | null {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'user') return null;
  const intent = intentOf(last.text);
  if (!intent) return null;
  const s: any = shop.settings || {};
  let info: any = {};
  try { info = getStoreInfo(shop).result; } catch { /* use the settings directly below */ }
  const shopName = cap(s.shopName, 80) || 'our shop';
  const isDeva = DEVA_SCRIPT.test(last.text);
  const isRomanNepali = !isDeva && ROMAN_NEPALI.test(last.text);
  const fee = deliveryChargeOf(shop);
  const free = fee === 0;
  const pay = onlinePaymentSummary();
  let en = '', ne = '';
  switch (intent) {
    case 'greeting':
      en = `Namaste! Welcome to ${shopName} — ask me about clothes, prices, sizes, delivery, or tell me what you'd like to order.`;
      ne = `नमस्ते! ${shopName} मा स्वागत छ — कपडा, साइज, मूल्य वा डेलिभरीको बारेमा सोध्नुहोस्।`;
      break;
    case 'cod':
      en = free
        ? `Yes, Cash on Delivery (COD) is available across Nepal with free delivery. ${pay.available ? `Online payment (${pay.label}) is also available once accepted.` : 'Online payment is not available yet.'}`
        : `Yes, Cash on Delivery (COD) is available across Nepal (delivery charge: Rs. ${fee}). ${pay.available ? `Online payment (${pay.label}) is also available once accepted.` : 'Online payment is not available yet.'}`;
      ne = free
        ? `हो, नेपालभर क्यास अन डेलिभरी (COD) उपलब्ध छ र डेलिभरी निःशुल्क छ। ${pay.available ? `अर्डर स्वीकार भएपछि अनलाइन भुक्तानी (${pay.label}) पनि उपलब्ध छ।` : 'अनलाइन भुक्तानी अहिले उपलब्ध छैन।'}`
        : `हो, नेपालभर क्यास अन डेलिभरी (COD) उपलब्ध छ (डेलिभरी चार्ज रु. ${fee})। ${pay.available ? `अर्डर स्वीकार भएपछि अनलाइन भुक्तानी (${pay.label}) पनि उपलब्ध छ।` : 'अनलाइन भुक्तानी अहिले उपलब्ध छैन।'}`;
      break;
    case 'onlinepay':
      if (pay.available) {
        en = free
          ? `Yes, online payment via ${pay.label} is available after your order is accepted (free delivery), or you can use Cash on Delivery (COD).`
          : `Yes, online payment via ${pay.label} is available after your order is accepted (+ Rs. ${fee} delivery), or you can use Cash on Delivery (COD).`;
        ne = free
          ? `हो, अर्डर स्वीकार भएपछि ${pay.label} मार्फत अनलाइन भुक्तानी वा क्यास अन डेलिभरी (COD) उपलब्ध छ (डेलिभरी निःशुल्क)।`
          : `हो, अर्डर स्वीकार भएपछि ${pay.label} मार्फत अनलाइन भुक्तानी वा क्यास अन डेलिभरी (COD) उपलब्ध छ (डेलिभरी चार्ज रु. ${fee})।`;
      } else {
        en = free
          ? 'Online payment (eSewa, Khalti, mobile banking) is not available yet. We accept Cash on Delivery (COD) across Nepal with free delivery.'
          : `Online payment (eSewa, Khalti, mobile banking) is not available yet. We accept Cash on Delivery (COD) across Nepal (delivery charge: Rs. ${fee}).`;
        ne = free
          ? 'अनलाइन भुक्तानी अहिले उपलब्ध छैन। नेपालभर निःशुल्क डेलिभरीका साथ क्यास अन डेलिभरी (COD) उपलब्ध छ।'
          : `अनलाइन भुक्तानी अहिले उपलब्ध छैन। नेपालभर क्यास अन डेलिभरी (COD) उपलब्ध छ (डेलिभरी चार्ज रु. ${fee})।`;
      }
      break;
    case 'deliverycharge':
      en = free
        ? 'Delivery is free all across Nepal with Cash on Delivery.'
        : `The delivery charge is Rs. ${fee} flat all across Nepal, paid on delivery.`;
      ne = free
        ? 'सम्पूर्ण नेपालमा डेलिभरी निःशुल्क छ।'
        : `सम्पूर्ण नेपालमा डेलिभरी चार्ज रु. ${fee} मात्र हो।`;
      break;
    case 'delivery': {
      const own = cap(s.deliveryInfo, 260);
      const feeLine = free ? 'Free delivery across Nepal.' : `Delivery charge: Rs. ${fee} flat across Nepal.`;
      const payLine = pay.available ? `Pay via COD or ${pay.label}.` : 'Pay via Cash on Delivery (COD).';
      en = own ? `${own} (${feeLine} ${payLine})` : `We deliver across all districts of Nepal. ${feeLine} ${payLine}`;
      break;
    }
    case 'returns': {
      const own = cap(s.returnPolicy, 320);
      if (!own) return null; // the owner has not written a return policy: do not invent one
      en = own;
      break;
    }
    case 'location': {
      const loc = cap(info.location ?? s.location, 160);
      if (!loc) return null;
      en = `${shopName} is located at ${loc}, and we deliver all across Nepal.`;
      break;
    }
    case 'contact': {
      const phone = cap(info.phone ?? s.phone, 40), wa = cap(info.whatsapp ?? s.whatsapp, 40);
      if (!phone && !wa) return null;
      en = `Contact ${shopName}${phone ? ` by phone at ${phone}` : ''}${wa ? `${phone ? ' or' : ''} on WhatsApp at ${wa}` : ''}.`;
      break;
    }
    case 'howto':
      en = `Open a product, tap Order, select your size & quantity, and tap Confirm — or tell me the product, size, and quantity here to prepare your order (${pay.available ? `COD or ${pay.label}` : 'COD'}, ${free ? 'free delivery' : `Rs. ${fee} delivery`}).`;
      break;
    case 'discount': {
      const pct = Number(info.store_discount_percent) || 0;
      const sale: any = info.category_sale && typeof info.category_sale === 'object' ? info.category_sale : null;
      const parts: string[] = [];
      if (pct > 0) parts.push(`${pct}% store-wide discount is active right now (already included in shown prices).`);
      if (sale?.on) parts.push(`Sale active: ${cap(sale.deal, 60)} on ${cap(sale.categories, 120)}.`);
      en = parts.length ? parts.join(' ') : 'No discount or sale is running right now.';
      break;
    }
  }
  const reply = isDeva && ne ? ne : isRomanNepali && ne ? `${en}\n${ne}` : en;
  return reply ? { intent, reply } : null;
}
