// Keeps the assistant on the shop. A message that has nothing to do with clothes or shopping is answered with a fixed
// reply right here, so no AI call is made and no tokens are spent on it.

import type { ChatMessage } from '../types.ts';
import type { ShopData } from './tools.ts';

// English + Roman Nepali + Devanagari words that show the customer is talking about the shop. Deliberately wide:
// it is better to let a doubtful message through to the assistant than to turn away a real customer.
const SHOP_WORDS = new Set((
  // clothes and things sold
  'shirt shirts tshirt tshirts tee pant pants trouser trousers jeans denim short shorts hoodie hoodies sweatshirt sweater sweaters jacket jackets coat coats ' +
  'suit suits blazer blazers kurta kurtha kurti kurtis salwar saree sari sarees blouse dress dresses gown gowns legging leggings skirt skirts cap caps hat hats ' +
  'shoe shoes sneaker sneakers sandal sandals slipper slippers heel heels flat flats boot boots watch watches sunglass sunglasses bag bags backpack wallet wallets belt belts ' +
  'jewellery jewelry sock socks tie ties scarf muffler glove gloves innerwear underwear vest cloth clothes clothing wear outfit outfits fashion collection collections ' +
  'arrival arrivals trend trending kid kids child children boy boys girl girls men man mens women woman womens ladies lady gents gent baby babies unisex couple family ' +
  'set sets bundle bundles combo tracksuit uniform traditional festive daura suruwal topi dhaka ' +
  // buying
  'size sizes small medium large xl xxl xxxl fit fitting price prices pricing cost costs rs npr rupee rupees discount discounts offer offers sale deal deals cheap cheaper cheapest ' +
  'expensive budget order orders ordering buy buying bought purchase cart checkout delivery deliver delivered shipping ship pay payment paid cash cod esewa khalti return returns exchange refund ' +
  'available availability stock color colour colors colours material fabric cotton wool silk polyester shop store whatsapp contact phone number address location open opening hours time ' +
  'track tracking cancel confirm confirmed product products item items catalogue catalog show recommend suggest suggestion gift wedding party office school winter summer dashain tihar eid ' +
  // greetings and short talk
  ' hi hello hey hii helo namaste namaskar thanks thank thankyou ok okay yes no yeah bye goodbye help please sorry ' +
  // Roman Nepali
  ' kapada kapra lugaa luga jutta juta chappal sasto mahango kati paisa rupaiya kinna kinnu kinne pathau pathaunu chaiyo chahiyo chahincha dekhau dekhaunus dekhaidinus cha chha chhan ' +
  'kasto kasari kahile kaha ramro naya purano rang naap dam mulya pasal dokan bhayo hunchha huncha dhanyabad ma ko ka ki lai ho'
).split(/\s+/).filter(Boolean));

// Devanagari words are matched inside the text (the language does not use spaces the same way)
const DEVANAGARI_SHOP = ['कपडा', 'लुगा', 'शर्ट', 'सर्ट', 'पाइन्ट', 'प्यान्ट', 'जुत्ता', 'चप्पल', 'टोपी', 'साडी', 'कुर्ता', 'कुर्ती', 'ज्याकेट', 'मूल्य', 'दाम', 'कति', 'पैसा', 'रुपैयाँ',
  'अर्डर', 'डेलिभरी', 'साइज', 'किन्न', 'चाहियो', 'देखाउ', 'सस्तो', 'महँगो', 'पसल', 'नमस्ते', 'धन्यवाद', 'रङ', 'नयाँ', 'छुट', 'फिर्ता', 'सामान'];

const words = (t: string): string[] => t.toLowerCase().match(/[a-z]+/g) || [];
// every word in any script (used for "how short is the message")
const tokens = (t: string): string[] => t.toLowerCase().match(/[a-z\u0900-\u097f]+/g) || [];

/** True when the latest customer message may be answered by the shop assistant. */
export function isShopRelated(messages: ChatMessage[], shop: ShopData): boolean {
  const text = String(messages[messages.length - 1]?.text || '').trim();
  if (!text) return true;
  if (/[ऀ-ॿ]/.test(text) && DEVANAGARI_SHOP.some((w) => text.includes(w))) return true;

  const ws = words(text);
  const n = tokens(text).length;
  // a few words only (greetings, "yes", "size M", "2 pieces"): fine
  if (n <= 2 && text.length <= 40) return true;
  // any word that is about clothes, buying or the shop (very common words like "the" are not enough on their own)
  const MEANINGFUL = ws.filter((w) => SHOP_WORDS.has(w) && !COMMON.has(w));
  if (MEANINGFUL.length > 0) return true;
  // a number in a short message is usually a size, a price or a quantity
  if (/\d/.test(text) && n <= 3) return true;
  // a short follow-up inside a running conversation ("the blue one", "send it to Pokhara")
  if (messages.length > 1 && n <= 3) return true;
  // exact words used in this shop's product names / categories (a new product with a brand name like "Nike" counts)
  try {
    const mine = ws.filter((w) => w.length >= 4 && !COMMON.has(w));
    if (mine.length) {
      const vocab = new Set<string>();
      for (const g of shop.groups || []) {
        for (const w of words(String(g?.name || ''))) if (w.length >= 4) vocab.add(w);
        for (const it of g?.items || []) {
          for (const w of words(`${it?.name || ''} ${it?.brand || ''} ${it?.subcategory || ''}`)) if (w.length >= 4) vocab.add(w);
        }
      }
      if (mine.some((w) => vocab.has(w))) return true;
    }
  } catch { /* fall through */ }
  return false;
}

// words that appear in every kind of sentence, so they do not prove anything on their own
const COMMON = new Set('the you your is are do does can have has what which where when how much many ma ko ka ki lai ho cha chha no yes ok okay please sorry help'.split(' '));

export function offTopicReply(shopName: string, text: string): string {
  const name = String(shopName || 'our shop').slice(0, 80);
  if (/[ऀ-ॿ]/.test(text)) {
    return `म ${name} को लुगाफाटा र किनमेलसम्बन्धी प्रश्नमा मात्र मद्दत गर्न सक्छु। कृपया सामान, साइज, मूल्य, अर्डर वा डेलिभरीबारे सोध्नुहोस्।`;
  }
  return `I can only help with ${name}: clothes, sizes, prices, orders and delivery. Please ask me about the shop's products. (Ma yo pasalko kapada ra kinmelko barema matra madhat garna sakchu.)`;
}
