// Read-only shop tools for the AI assistant.
//
// Gemini never touches the files on disk. It can only call the functions in this file, and each one
// reads the live catalog that server.ts already holds in memory (shared.groups / shared.settings).
// Nothing here writes anything. Orders are never created here: prepare_order only checks and prices
// an order, and the customer then confirms it with a button that uses the shop's normal order path.

import { CHAT_LIMITS } from '../types.ts';
import type { OrderDraft, ProductCard } from '../types.ts';
import { CATEGORY_IDS, defaultSizesFor, getItemSubcategory, itemCategoryId, resolveCategories, setActiveCategories } from '../../data/categories.ts';
import { computePrice, categorySaleLive, categorySaleScheduled, categorySaleLabel, effectiveStockLimit } from '../../utils/pricing.ts';
import { deliveryFeeOf } from '../../utils/delivery.ts';
import { formatPromoLabel, listPublicAssistantPromos, type PromoCode } from '../../utils/promos.ts';
import { enabledMethods, readPaymentsConfig } from '../../payments/core.ts';

export const onlinePaymentSummary = (env: NodeJS.ProcessEnv = process.env): { available: boolean; methods: string[]; label: string } => {
  const methods = enabledMethods(readPaymentsConfig(env)).map((m) => (m === 'esewa' ? 'eSewa' : 'Khalti'));
  return {
    available: methods.length > 0,
    methods,
    label: methods.join(' and ')
  };
};

export interface ShopData {
  groups: any[] | null;
  settings: any | null;
  promos?: PromoCode[] | null;
}

interface Entry {
  item: any;
  groupName: string;
  group: any;
}

export interface ToolOutcome {
  /** What Gemini sees (kept small to save tokens). */
  result: Record<string, unknown>;
  /** Real products to show as cards in the chat. */
  cards?: ProductCard[];
  /** A checked order the customer can confirm. */
  draft?: OrderDraft;
}

// ── helpers ──────────────────────────────────────────────────────────────────

const clean = (v: unknown, max = 120): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const norm = (s: string): string =>
  s
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, '');

// Read fresh on every call from the catalog server.ts holds in memory (what the owner last published).
// Nothing is cached or copied here, so adds, edits and deletes show up on the very next chat message.
export const entries = (shop: ShopData): Entry[] => {
  const out: Entry[] = [];
  // categories the owner hid are not shown to customers, so they are never recommended or orderable here
  // (same list the shop shows: the owner's saved categories, so a hidden or removed one is not offered here either)
  const resolved = resolveCategories(shop.settings);
  setActiveCategories(resolved);
  const hidden = new Set<string>([
    ...(Array.isArray(shop.settings?.removedCategoryIds) ? shop.settings.removedCategoryIds.map(String) : []),
    ...resolved.filter((c) => c.hidden || c.deleted).map((c) => String(c.id))
  ]);
  const groupsToUse = Array.isArray(shop.groups) ? shop.groups : [];
  for (const g of groupsToUse) {
    if (!g || g.hidden) continue;
    for (const it of Array.isArray(g?.items) ? g.items : []) {
      if (!it || it.hidden || typeof it.id !== 'string' || typeof it.name !== 'string') continue;
      if (hidden.has(String(it.category))) continue;
      const price = Number(it.price);
      if (!Number.isFinite(price) || price < 0) continue;
      out.push({ item: it, groupName: clean(g?.name, 80), group: g });
    }
  }
  return out;
};

const discount = (shop: ShopData): number => {
  const on = Boolean(shop.settings?.isDiscountActive);
  const pct = Number(shop.settings?.discountPercent ?? 0);
  return on && pct > 0 && pct <= 100 ? pct : 0;
};

// Same rounding rule server.ts uses when it prices a customer order
const effectivePrice = (base: number, pct: number): number =>
  pct > 0 ? Math.max(0, Math.round(base * (1 - pct / 100))) : base;

// Same size fallback the order screen shows when the owner has not listed sizes
const sizesOf = (item: any): { sizes: string[]; isDefault: boolean } => {
  const listed = Array.isArray(item.availableSizes)
    ? item.availableSizes.map((s: unknown) => clean(s, 20)).filter(Boolean)
    : [];
  if (listed.length) return { sizes: listed, isDefault: false };
  return { sizes: defaultSizesFor(itemCategoryId(item)), isDefault: true };
};

const sizeKey = (s: string): string => {
  const k = s.toLowerCase().replace(/[\s_-]+/g, '');
  return k === 'free' || k === 'onesize' || k === 'freesize' ? 'freesize' : k;
};

const imageOf = (item: any): string | null => {
  const u = typeof item.imageUrl === 'string' ? item.imageUrl.trim() : '';
  // very long values are inline picture data; keep chat replies small
  return u && u.length <= 2000 ? u : null;
};

// Same rule server.ts uses to price an order: store-wide discount, or the category sale that covers this product
const priceFor = (shop: ShopData, e: Entry, base: number): number =>
  computePrice(base, itemCategoryId(e.item, e.group), shop.settings as any, Date.now(), {
    productId: String(e.item.id),
    subcategory: getItemSubcategory(e.item, e.group) || ''
  }).price;

export const toCard = (e: Entry, shop: ShopData): ProductCard => {
  const base = Number(e.item.price);
  const price = priceFor(shop, e, base);
  return {
    id: e.item.id,
    name: clean(e.item.name, 100),
    groupName: e.groupName,
    category: itemCategoryId(e.item, e.group),
    ...(getItemSubcategory(e.item, e.group) ? { subcategory: getItemSubcategory(e.item, e.group) } : {}),
    gender: clean(e.item.gender, 10) || 'unisex',
    price,
    ...(price !== base ? { originalPrice: base } : {}),
    sizes: sizesOf(e.item).sizes,
    imageUrl: imageOf(e.item),
    description: clean(e.item.description, 200),
    ...(e.item.isOutOfStock ? { outOfStock: true } : {}),
    ...(() => {
      const left = effectiveStockLimit(e.item, shop.settings?.categorySale);
      return left !== null && left > 0 ? { stockLeft: left } : {};
    })()
  };
};

const forModel = (c: ProductCard & { stockLeft?: number }) => ({
  id: c.id,
  name: c.name,
  group: c.groupName,
  category: c.category,
  ...(c.subcategory ? { subcategory: c.subcategory } : {}),
  gender: c.gender,
  price_rs: c.price,
  ...(c.originalPrice !== undefined ? { original_price_rs: c.originalPrice } : {}),
  sizes: c.sizes,
  description: c.description,
  ...(c.outOfStock
    ? { in_stock: false, note: 'OUT OF STOCK right now: it cannot be ordered. Tell the customer, apologise, and suggest a similar product that is in stock.' }
    : c.stockLeft !== undefined
      ? { stock_left: c.stockLeft }
      : {})
});

// ── words people use in English, Nepali and Roman Nepali ─────────────────────

// Shop categories (the 7 stickers). Words people use for them in English, Nepali and Roman Nepali.
const CATEGORY_WORDS: Record<string, string[]> = {
  kids: ['kid', 'kids', 'child', 'children', 'baby', 'babies', 'infant', 'bachha', 'bacha', 'बच्चा', 'बच्चाहरु', 'बालबालिका'],
  footwear: ['shoe', 'shoes', 'sneaker', 'sneakers', 'footwear', 'sandal', 'sandals', 'slipper', 'slippers', 'boot', 'boots', 'heels', 'flats', 'juta', 'jutta', 'chappal', 'जुत्ता', 'जुत्ते', 'चप्पल'],
  accessories: ['accessory', 'accessories', 'cap', 'caps', 'hat', 'hats', 'watch', 'watches', 'sunglasses', 'belt', 'belts', 'wallet', 'wallets', 'bag', 'bags', 'backpack', 'backpacks', 'handbag', 'handbags', 'jewellery', 'jewelry', 'scarf', 'scarves', 'tie', 'ties', 'gloves', 'glove', 'socks', 'sock', 'topi', 'moja', 'panja', 'dastana', 'टोपी', 'मोजा', 'पञ्जा', 'पन्जा', 'दस्ताना'],
  bundles: ['bundle', 'bundles', 'combo', 'combos', 'set', 'sets', 'outfit', 'outfits', 'tracksuit', 'tracksuits'],
  new_arrivals: ['newarrival', 'newarrivals', 'arrivals']
};

// Clothing types. These are matched against the product's name / subcategory (a "shirt" can be a men's or a kids' product).
const TYPE_WORDS: Record<string, string[]> = {
  shirt: ['shirt', 'shirts', 'tshirt', 'tshirts', 'tee', 'tees', 'dress', 'dresses', 'kurta', 'kurti', 'kurtis', 'kamij', 'kamiz', 'tisart', 'कमिज', 'शर्ट', 'टिसर्ट', 'ड्रेस'],
  pants: ['pant', 'pants', 'trouser', 'trousers', 'jeans', 'baggy', 'paint', 'pent', 'suruwal', 'surwal', 'पाइन्ट', 'प्यान्ट', 'पेन्ट', 'सुरुवाल', 'जिन्स'],
  jacket: ['jacket', 'jackets', 'coat', 'hoodie', 'hoodies', 'jyaket', 'ज्याकेट']
};
const TYPE_PATTERN: Record<string, RegExp> = {
  shirt: /shirt|tee\b|tees\b|dress|kurt|kamij|top\b|tops\b|blouse/,
  pants: /pant|trouser|jeans|denim|baggy|cargo|jogger|suruwal|legging/,
  jacket: /jacket|coat|hoodie|blazer|sweater|sweatshirt/
};

const GENDER_WORDS: Record<string, string[]> = {
  men: ['men', 'man', 'mens', 'male', 'boy', 'boys', 'gents', 'keta', 'केटा', 'पुरुष', 'purush'],
  women: ['women', 'woman', 'womens', 'female', 'ladies', 'lady', 'girl', 'girls', 'keti', 'केटी', 'महिला', 'mahila'],
  unisex: ['unisex']
};

// category words that also describe a style, so they stay in the keyword search
const STYLE_WORDS = new Set(['baggy', 'jeans', 'hoodie', 'hoodies', 'sneaker', 'sneakers', 'dress', 'dresses', 'sandal', 'sandals', 'slipper', 'slippers', 'boot', 'boots', 'watch', 'watches', 'belt', 'belts', 'wallet', 'wallets', 'bag', 'bags', 'backpack', 'backpacks', 'handbag', 'handbags', 'sunglasses', 'cap', 'caps', 'hat', 'hats', 'socks', 'sock', 'gloves', 'glove', 'tie', 'ties', 'scarf', 'scarves', 'heels', 'flats', 'set', 'sets', 'bundle', 'bundles']);

const wordToCategory = new Map<string, string>();
for (const [cat, words] of Object.entries(CATEGORY_WORDS)) for (const w of words) wordToCategory.set(norm(w), cat);
for (const [cat, words] of Object.entries(TYPE_WORDS)) for (const w of words) wordToCategory.set(norm(w), cat);
for (const id of CATEGORY_IDS.filter((x) => x !== 'men' && x !== 'women')) wordToCategory.set(norm(id.replace('_', ' ')), id);
const wordToGender = new Map<string, string>();
for (const [g, words] of Object.entries(GENDER_WORDS)) for (const w of words) wordToGender.set(norm(w), g);

const normCategory = (raw: string): string => {
  const n = norm(raw).trim();
  return wordToCategory.get(n) || n;
};

const normGender = (raw: string): string => {
  const n = norm(raw).trim();
  return wordToGender.get(n) || '';
};

// A product fits a requested category if it is in that shop category, is that kind of clothing,
// is in that subcategory, or (for categories the owner made earlier) has that category name.
const matchesCategory = (e: Entry, req: string): boolean => {
  const catId = itemCategoryId(e.item, e.group);
  if ((CATEGORY_IDS as string[]).includes(req)) {
    if (catId === req) return true;
    const isMenOrWomenCategory = catId === 'men' || catId === 'women';
    const targetIsMenOrWomen = req === 'men' || req === 'women';
    const isUnisex = (e.item.gender || e.group?.gender) === 'unisex';
    if (isMenOrWomenCategory && targetIsMenOrWomen && isUnisex) return true;
    return norm(String(e.item.category || '')) === req;
  }
  const sub = norm(getItemSubcategory(e.item, e.group) || '');
  if (TYPE_PATTERN[req]) {
    return TYPE_PATTERN[req].test(norm(`${e.item.category || ''} ${sub} ${e.item.name || ''} ${e.groupName}`));
  }
  const raw = norm(String(e.item.category || ''));
  return raw === req || raw.includes(req) || sub === req || sub.replace(/s$/, '') === req.replace(/s$/, '');
};

// ── tools ────────────────────────────────────────────────────────────────────

export function searchProducts(shop: ShopData, args: any): ToolOutcome {
  const pct = discount(shop);
  const all = entries(shop);

  let category = args?.category ? normCategory(clean(args.category, 40)) : '';
  let gender = args?.gender ? normGender(clean(args.gender, 20)) : '';
  const size = clean(args?.size, 20);
  const minPrice = num(args?.min_price);
  const maxPrice = num(args?.max_price);
  const limit = Math.min(CHAT_LIMITS.maxCards, Math.max(1, Math.floor(num(args?.limit) ?? 5)));
  const sort = clean(args?.sort, 20);

  // Pull category / gender words out of the free-text query, keep the rest as search words
  const textTokens: string[] = [];
  for (const tok of norm(clean(args?.query, 200)).split(/\s+/).filter(Boolean)) {
    const cat = wordToCategory.get(tok);
    const gen = wordToGender.get(tok);
    if (cat) {
      if (!category) category = cat;
      // style words also narrow the search ("baggy" should find baggy pants, not every pair of pants)
      if (STYLE_WORDS.has(tok)) textTokens.push(tok);
    } else if (gen) {
      if (!gender) gender = gen;
    } else if (tok.length >= 2) {
      textTokens.push(tok);
    }
  }

  let pool = all.filter((e) => {
    if (category && !matchesCategory(e, category)) return false;
    const g = String(e.item.gender || 'unisex');
    if (gender && gender !== 'unisex' && g !== gender && g !== 'unisex') return false;
    const price = priceFor(shop, e, Number(e.item.price));
    if (minPrice !== null && price < minPrice) return false;
    if (maxPrice !== null && price > maxPrice) return false;
    if (size) {
      const key = sizeKey(size);
      if (!sizesOf(e.item).sizes.some((s) => sizeKey(s) === key)) return false;
    }
    return true;
  });

  let exactMatch = true;
  if (textTokens.length) {
    const scored = pool
      .map((e) => {
        const name = norm(String(e.item.name || ''));
        const group = norm(`${e.groupName} ${getItemSubcategory(e.item, e.group) || ''}`);
        const desc = norm(String(e.item.description || ''));
        let score = 0;
        for (const t of textTokens) {
          if (name.includes(t)) score += 3;
          if (group.includes(t)) score += 2;
          if (desc.includes(t)) score += 1;
        }
        return { e, score };
      })
      .sort((a, b) => b.score - a.score);
    const matched = scored.filter((s) => s.score > 0);
    const hasOtherFilters = Boolean(category || (gender && gender !== 'unisex') || size || minPrice !== null || maxPrice !== null);
    if (matched.length) pool = matched.map((s) => s.e);
    else {
      exactMatch = false;
      // nothing but the words was asked for: show nothing rather than unrelated products
      if (!hasOtherFilters) pool = [];
    }
  }

  if (sort === 'price_asc') pool = [...pool].sort((a, b) => priceFor(shop, a, Number(a.item.price)) - priceFor(shop, b, Number(b.item.price)));
  else if (sort === 'price_desc') pool = [...pool].sort((a, b) => priceFor(shop, b, Number(b.item.price)) - priceFor(shop, a, Number(a.item.price)));
  else if (sort === 'newest') {
    pool = [...pool].sort((a, b) => String(b.item.createdAt || '').localeCompare(String(a.item.createdAt || '')));
  }

  const total = pool.length;
  const cards = pool.slice(0, limit).map((e) => toCard(e, shop));
  return {
    result: {
      total_matches: total,
      shown: cards.length,
      ...(textTokens.length && !exactMatch
        ? { note: 'No product matched the search words; these are only the products that fit the other filters.' }
        : {}),
      ...(total === 0 ? { note: 'No products found. Do not invent any; offer to search differently.' } : {}),
      products: cards.map(forModel)
    },
    cards
  };
}

export function getProductDetails(shop: ShopData, args: any): ToolOutcome {
  const id = clean(args?.product_id, 80);
  const pct = discount(shop);
  const e = entries(shop).find((x) => x.item.id === id);
  if (!e) return { result: { found: false, error: 'No product with that id exists in the shop.' } };
  const card = toCard(e, shop);
  const { isDefault } = sizesOf(e.item);
  return {
    result: {
      found: true,
      product: { ...forModel(card), sizes_are_standard_defaults: isDefault },
      not_recorded_in_shop_data: ['color', 'stock quantity', 'material', 'brand'],
      store_discount_percent: pct || undefined
    },
    cards: [card]
  };
}

export function checkAvailability(shop: ShopData, args: any): ToolOutcome {
  const id = clean(args?.product_id, 80);
  const size = clean(args?.size, 20);
  const e = entries(shop).find((x) => x.item.id === id);
  if (!e) return { result: { found: false, error: 'No product with that id exists in the shop.' } };
  const { sizes, isDefault } = sizesOf(e.item);
  const sizeOffered = size ? sizes.some((s) => sizeKey(s) === sizeKey(size)) : undefined;
  return {
    result: {
      found: true,
      product: clean(e.item.name, 100),
      listed_in_shop: true,
      sizes_offered: sizes,
      sizes_are_standard_defaults: isDefault,
      ...(size ? { requested_size: size, requested_size_offered: sizeOffered } : {}),
      stock_quantity_tracked: false,
      note:
        'The shop does not record stock counts or colors. The product is currently listed for sale; ' +
        'exact stock cannot be confirmed by this assistant. The shop confirms every order.'
    }
  };
}

// The owner's Category Sale (which categories, what price / % off, when it ends) in words the assistant can repeat
export const categorySaleInfo = (shop: ShopData): Record<string, unknown> | undefined => {
  const sale: any = shop.settings?.categorySale;
  const live = categorySaleLive(sale);
  const upcoming = !live && categorySaleScheduled(sale);
  if (!live && !upcoming) return undefined;
  const cats = resolveCategories(shop.settings || {});
  const names = sale.allCategories
    ? 'all categories'
    : (Array.isArray(sale.categoryIds) ? sale.categoryIds : []).map((id: string) => cats.find((c) => String(c.id) === String(id))?.name || id).join(', ');
  const { big, small } = categorySaleLabel(sale);
  const fixed = small === 'ONLY';
  const msLeft = sale.endsAt ? Math.max(0, Number(sale.endsAt) - Date.now()) : 0;
  const msUntilStart = upcoming && sale.startsAt ? Math.max(0, Number(sale.startsAt) - Date.now()) : 0;
  return {
    on: live,
    ...(upcoming ? { scheduled: true, starts_in_minutes: Math.max(1, Math.round(msUntilStart / 60000)) } : {}),
    categories: names,
    deal: fixed ? `Rs. ${big} only (price)` : `${big} off`,
    rule: fixed
      ? `Products in these categories that cost MORE than Rs. ${big} are sold at Rs. ${big}. Cheaper products keep their normal price.`
      : `${big} is taken off every eligible product in these categories.`,
    ends: sale.endsAt ? `in about ${msLeft >= 86400000 ? `${Math.round(msLeft / 86400000)} day(s)` : msLeft >= 3600000 ? `${Math.round(msLeft / 3600000)} hour(s)` : `${Math.max(1, Math.round(msLeft / 60000))} minute(s)`}` : 'no end time set',
    note: 'This replaces the store-wide discount for those categories. Prices shown by the product tools already include it.'
  };
};

export function getStoreInfo(shop: ShopData): ToolOutcome {
  const s = shop.settings || {};
  const fee = deliveryFeeOf(s as any);
  const pct = discount(shop);
  const counts = new Map<string, number>();
  for (const e of entries(shop)) {
    const c = itemCategoryId(e.item, e.group);
    counts.set(c, (counts.get(c) || 0) + 1);
  }
  const removed: string[] = [...(Array.isArray(s.removedCategoryIds) ? s.removedCategoryIds : []), ...resolveCategories(s).filter((c) => c.hidden || c.deleted).map((c) => String(c.id))];
  const publicPromos = listPublicAssistantPromos(shop.promos).map((p) => ({
    code: p.code,
    benefit: formatPromoLabel(p),
    ...(p.minOrderAmount ? { min_order_rs: p.minOrderAmount } : {}),
    allow_on_sale_items: Boolean(p.allowWithSale),
    ...(p.description ? { note: p.description } : {})
  }));
  const pay = onlinePaymentSummary();
  return {
    result: {
      shop_name: clean(s.shopName, 80) || 'the shop',
      location: clean(s.location, 120) || undefined,
      phone: clean(s.phone, 40) || undefined,
      whatsapp: clean(s.whatsapp, 40) || undefined,
      currency: 'Rs. (Nepali rupees)',
      store_discount_percent: pct || undefined,
      category_sale: categorySaleInfo(shop) || 'No category sale is running right now.',
      active_promo_codes: publicPromos.length ? publicPromos : 'No public promo codes active right now.',
      categories_in_catalog: [...counts.entries()]
        .filter(([c]) => !removed.includes(c))
        .map(([category, products]) => ({ category, products })),
      ordering:
        'Customers must be signed in (or create an account). To order: open a product, press Order, choose the size and quantity, ' +
        'then press Confirm. Or ask this assistant to prepare the order and press Confirm order in the chat. ' +
        'Orders are delivered to the address saved in the customer account (district, municipality, ward).',
      delivery_charge: fee > 0 ? `Rs. ${fee} flat all across Nepal, added on top of the product price` : 'Free delivery all across Nepal (no delivery charge)',
      delivery_fee_and_time: fee > 0 ? `Rs. ${fee} flat delivery charge all across Nepal. Delivered to customer address.` : 'Delivery is free all across Nepal. Delivered to customer address.',
      payment_methods: pay.available
        ? `Cash on Delivery (COD) and online payment (${pay.label}) once your order is accepted.`
        : 'Cash on Delivery (COD) only. Online payment (eSewa, Khalti, mobile banking) is NOT available yet.',
      online_payment: pay.available
        ? `Available via ${pay.label} after the shop accepts your order.`
        : 'NOT available yet. Do not say eSewa, Khalti or mobile banking can be used.',
      cash_on_delivery: 'YES, Cash on Delivery (COD) is available across Nepal.',
      instruction:
        (fee > 0
          ? `Cash on Delivery (COD) is available (answer YES). Delivery charge is Rs. ${fee} flat across Nepal, added to the product price: the customer pays product price + Rs. ${fee} on delivery. `
          : 'Cash on Delivery (COD) is available (answer YES). Delivery is FREE across Nepal: the customer pays only the product price on delivery. ') +
        (pay.available
          ? `Online payment is available via ${pay.label} once the shop accepts the order.`
          : 'Online payment (eSewa, Khalti, mobile banking) is not available yet: say so plainly if asked, and offer COD.')
    }
  };
}

/** The owner's flat delivery fee (Owner Hub; never set = Rs. 100, 0 = free), paid with the product price on delivery (COD). */
export const deliveryChargeOf = (shop: ShopData): number => deliveryFeeOf(shop.settings as any);

export function prepareOrder(shop: ShopData, args: any): ToolOutcome {
  const id = clean(args?.product_id, 80);
  const e = entries(shop).find((x) => x.item.id === id);
  if (!e) return { result: { ok: false, error: 'That product is not in the shop (it may have been removed).' } };
  if (e.item.isOutOfStock) return { result: { ok: false, error: 'This product is out of stock right now, so it cannot be ordered. Apologise and suggest a similar product that is in stock.', in_stock: false } };

  const qty = num(args?.quantity) ?? 1;
  if (!Number.isInteger(qty) || qty < 1 || qty > CHAT_LIMITS.maxOrderQuantity) {
    return { result: { ok: false, error: `Quantity must be a whole number from 1 to ${CHAT_LIMITS.maxOrderQuantity}.` } };
  }

  const stockLeft = effectiveStockLimit(e.item, shop.settings?.categorySale);
  if (stockLeft !== null && stockLeft <= 0) {
    return { result: { ok: false, error: 'This product is out of stock right now, so it cannot be ordered. Apologise and suggest a similar product that is in stock.', in_stock: false } };
  }
  if (stockLeft !== null && qty > stockLeft) {
    return {
      result: {
        ok: false,
        error: `Only ${stockLeft} piece${stockLeft === 1 ? '' : 's'} left in stock for this product. Tell the customer only ${stockLeft} ${stockLeft === 1 ? 'is' : 'are'} available and ask if they want to order ${stockLeft} or fewer.`,
        stock_left: stockLeft
      }
    };
  }

  const { sizes } = sizesOf(e.item);
  const wanted = clean(args?.size, 20);
  let size = '';
  if (wanted) {
    size = sizes.find((s) => sizeKey(s) === sizeKey(wanted)) || '';
    if (!size) {
      return { result: { ok: false, error: `Size "${wanted}" is not offered for this product.`, sizes_offered: sizes } };
    }
  } else if (sizes.length === 1) {
    size = sizes[0];
  } else {
    return { result: { ok: false, error: 'A size is required. Ask the customer which size they want.', sizes_offered: sizes } };
  }

  const pct = discount(shop);
  const base = Number(e.item.price);
  const unit = priceFor(shop, e, base);
  const draft: OrderDraft = {
    productId: e.item.id,
    name: clean(e.item.name, 100),
    imageUrl: imageOf(e.item),
    category: clean(e.item.category, 40),
    size,
    quantity: qty,
    basePrice: base,
    unitPrice: unit,
    total: unit * qty
  };
  return {
    result: {
      ok: true,
      checked: 'product exists, size offered, price taken from the catalog',
      order_summary: {
        product: draft.name,
        size: draft.size,
        quantity: draft.quantity,
        price_each_rs: draft.unitPrice,
        total_rs: draft.total,
        delivery_charge_rs: deliveryChargeOf(shop),
        total_to_pay_with_delivery_rs: draft.total + deliveryChargeOf(shop),
        payment: onlinePaymentSummary().available
          ? `Cash on Delivery (or ${onlinePaymentSummary().label} online payment once accepted)`
          : 'Cash on Delivery (online payment is not available yet)',
        ...(unit !== base ? { discount_percent: base > 0 ? Math.round((1 - unit / base) * 100) : pct } : {})
      },
      next_step:
        'Show this summary to the customer and tell them to press the Confirm order button under the chat. ' +
        'The order is NOT placed yet. Never say it is placed.'
    },
    draft
  };
}

// ── Gemini function declarations (plain JSON schema; types are strings) ──────

export const TOOL_DECLARATIONS = [
  {
    name: 'search_products',
    description:
      'Search the shop catalog. Use short product keywords only (e.g. "baggy", "black"), in English. ' +
      'Returns real products with price and sizes.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'Product keywords, e.g. "oversized tee". Leave empty to list by filters.' },
        category: { type: 'STRING', description: 'men, women, kids, footwear, accessories, bundles, new_arrivals — or a type such as shirt, pants, jacket, or a subcategory such as sneakers, watches, sarees' },
        gender: { type: 'STRING', description: 'men, women or unisex' },
        min_price: { type: 'NUMBER', description: 'Minimum price in Rs.' },
        max_price: { type: 'NUMBER', description: 'Maximum price in Rs.' },
        size: { type: 'STRING', description: 'Only products offered in this size, e.g. "M" or "42"' },
        sort: { type: 'STRING', description: 'price_asc, price_desc or newest' },
        limit: { type: 'NUMBER', description: 'How many products to return (1-6, default 5)' }
      }
    }
  },
  {
    name: 'get_product_details',
    description: 'Get the full details of one product by its id (from search_products).',
    parameters: {
      type: 'OBJECT',
      properties: { product_id: { type: 'STRING', description: 'Product id' } },
      required: ['product_id']
    }
  },
  {
    name: 'check_availability',
    description: 'Check whether a product is listed and whether a size is offered. The shop does not track stock counts.',
    parameters: {
      type: 'OBJECT',
      properties: {
        product_id: { type: 'STRING', description: 'Product id' },
        size: { type: 'STRING', description: 'Size to check, optional' }
      },
      required: ['product_id']
    }
  },
  {
    name: 'get_store_info',
    description: 'Shop name, location, contact numbers, store-wide discount, the category sale (which categories have a sale, the sale price or % off and when it ends), categories, and what the app says about delivery and payment. Use it for any question about sales, offers or discounts.'
    // no `parameters` on purpose: Gemini rejects an OBJECT schema with empty properties (HTTP 400) and that would fail every chat
  },
  {
    name: 'prepare_order',
    description:
      'Check and price an order for ONE product (product exists, size offered, real price). ' +
      'This does not place the order; the customer confirms with a button.',
    parameters: {
      type: 'OBJECT',
      properties: {
        product_id: { type: 'STRING', description: 'Product id' },
        size: { type: 'STRING', description: 'Size the customer chose' },
        quantity: { type: 'NUMBER', description: `Whole number 1-${CHAT_LIMITS.maxOrderQuantity}, default 1` }
      },
      required: ['product_id']
    }
  }
] as const;

export function executeTool(shop: ShopData, name: string, args: unknown): ToolOutcome {
  const a = args && typeof args === 'object' ? (args as any) : {};
  switch (name) {
    case 'search_products': return searchProducts(shop, a);
    case 'get_product_details': return getProductDetails(shop, a);
    case 'check_availability': return checkAvailability(shop, a);
    case 'get_store_info': return getStoreInfo(shop);
    case 'prepare_order': return prepareOrder(shop, a);
    default: return { result: { error: `Unknown tool "${name}".` } };
  }
}

/**
 * Scans generated AI text for mentions of product codes (e.g. 381D), product IDs, or product names,
 * and attaches full ProductCards so customers always get photos, links, and the Order button.
 */
export function extractProductCards(
  text: string,
  shop: ShopData,
  existingCards?: Iterable<ProductCard>,
  limit = CHAT_LIMITS.maxCards
): ProductCard[] {
  const cardsMap = new Map<string, ProductCard>();
  if (existingCards) {
    for (const c of existingCards) cardsMap.set(c.id, c);
  }
  if (!text || cardsMap.size >= limit) return [...cardsMap.values()].slice(0, limit);

  const all = entries(shop);
  const lower = text.toLowerCase();

  // 1. Check for product codes (e.g. 381D, 403V, etc.)
  for (const e of all) {
    if (cardsMap.size >= limit) break;
    const code = String(e.item?.code || '').trim().toLowerCase();
    if (code && code.length >= 3 && lower.includes(code)) {
      if (!cardsMap.has(e.item.id)) {
        cardsMap.set(e.item.id, toCard(e, shop));
      }
    }
  }

  // 2. Check for product IDs (e.g. item-sck-1)
  for (const e of all) {
    if (cardsMap.size >= limit) break;
    const id = String(e.item?.id || '').trim().toLowerCase();
    if (id && id.length >= 4 && lower.includes(id)) {
      if (!cardsMap.has(e.item.id)) {
        cardsMap.set(e.item.id, toCard(e, shop));
      }
    }
  }

  // 3. Check for specific product names (at least 5 characters)
  for (const e of all) {
    if (cardsMap.size >= limit) break;
    const name = String(e.item?.name || '').trim().toLowerCase();
    if (name.length >= 5 && lower.includes(name)) {
      if (!cardsMap.has(e.item.id)) {
        cardsMap.set(e.item.id, toCard(e, shop));
      }
    }
  }

  return [...cardsMap.values()].slice(0, limit);
}
