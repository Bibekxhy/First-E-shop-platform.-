// Which sizes a product can have, decided from its category and subcategory.
// Works for the built-in list AND for categories / subcategories the owner adds later: names are matched by
// keywords, so a new "Bow Ties" or "Hair Clips" subcategory is recognised as size-less without any code change.

export type SizeKind = 'none' | 'clothing' | 'plus' | 'waist' | 'chest' | 'bust' | 'shoe' | 'kids' | 'baby' | 'belt' | 'headwear' | 'socks';

export interface SizeProfile {
  kind: SizeKind;
  /** false = this kind of item has no sizes (scarf, wallet, watch…); the form hides the size section */
  needed: boolean;
  label: string;
  options: string[];
  /** pre-selected when the owner picks this subcategory */
  defaults: string[];
}

export const FREE_SIZE = 'Free Size';

const CLOTHING = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];
const WAIST_MEN = ['28', '30', '32', '34', '36', '38', '40', '42'];
const WAIST_WOMEN = ['26', '28', '30', '32', '34', '36', '38'];
const CHEST_SUIT = ['36', '38', '40', '42', '44', '46'];
const BUST = ['32', '34', '36', '38', '40', '42'];
const SHOE = ['36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46'];
const SHOE_WOMEN = ['35', '36', '37', '38', '39', '40', '41'];
const KIDS = ['2-3Y', '3-4Y', '4-5Y', '5-6Y', '6-7Y', '7-8Y', '8-9Y', '9-10Y', '10-11Y', '11-12Y', '12-13Y', '13-14Y'];
const BABY = ['0-3M', '3-6M', '6-9M', '9-12M', '12-18M', '18-24M'];
const BELT = ['28', '30', '32', '34', '36', '38', '40', '42'];
const HEAD = ['S', 'M', 'L', 'XL', FREE_SIZE];
const SOCKS = ['S', 'M', 'L', FREE_SIZE];

const NONE: SizeProfile = { kind: 'none', needed: false, label: 'No sizes', options: [], defaults: [] };

const PROFILES: Record<Exclude<SizeKind, 'none'>, SizeProfile> = {
  clothing: { kind: 'clothing', needed: true, label: 'Clothing size', options: CLOTHING, defaults: ['S', 'M', 'L', 'XL'] },
  plus: { kind: 'plus', needed: true, label: 'Clothing size', options: CLOTHING, defaults: ['S', 'M', 'L', 'XL'] },
  waist: { kind: 'waist', needed: true, label: 'Waist size (inch)', options: WAIST_MEN, defaults: ['30', '32', '34', '36'] },
  chest: { kind: 'chest', needed: true, label: 'Chest size (inch)', options: CHEST_SUIT, defaults: ['38', '40', '42', '44'] },
  bust: { kind: 'bust', needed: true, label: 'Size', options: BUST, defaults: ['34', '36', '38', '40'] },
  shoe: { kind: 'shoe', needed: true, label: 'Shoe size (EU)', options: SHOE, defaults: ['39', '40', '41', '42', '43'] },
  kids: { kind: 'kids', needed: true, label: 'Age', options: KIDS, defaults: ['4-5Y', '5-6Y', '6-7Y', '7-8Y'] },
  baby: { kind: 'baby', needed: true, label: 'Baby age', options: BABY, defaults: ['0-3M', '3-6M', '6-9M', '9-12M'] },
  belt: { kind: 'belt', needed: true, label: 'Belt size (inch)', options: BELT, defaults: ['30', '32', '34', '36'] },
  headwear: { kind: 'headwear', needed: true, label: 'Size', options: HEAD, defaults: [FREE_SIZE] },
  socks: { kind: 'socks', needed: true, label: 'Size', options: SOCKS, defaults: [FREE_SIZE] }
};

const has = (text: string, re: RegExp) => re.test(text);

// Things that never have a size. Checked per word-part of a subcategory name ("Wallets & Belts" → "wallets", "belts").
const NO_SIZE_RE = new RegExp(
  '\\b(' + [
    'scarf', 'scarves', 'shawl', 'shawls', 'stole', 'stoles', 'dupatta', 'dupattas', 'saree', 'sarees', 'sari', 'saris',
    'tie', 'ties', 'bow ?ties?', 'pocket squares?', 'handkerchiefs?', 'hankies', 'hankey',
    'wallets?', 'purses?', 'clutch(es)?', 'card holders?', 'keychains?', 'key chains?', 'key rings?',
    'cufflinks?', 'tie clips?', 'lapel pins?', 'brooch(es)?', 'badges?', 'fashion badges?', 'decorative pins?', 'pins?',
    'suspenders?', 'necklaces?', 'earrings?', 'pendants?', 'jewel+e?ry( sets?)?', 'jewel+ery', 'bangles?', 'bracelets?', 'anklets?', 'chains?', 'nose pins?',
    'hair (clips?|pins?|bands?|ties?|accessories|accessory)', 'hairbands?', 'hair clips?', 'scrunchies?', 'headbands?',
    'sunglasses', 'glasses', 'watch(es)?', 'handbags?', 'bags?', 'backpacks?', 'luggage', 'suitcases?', 'trolley', 'duffel',
    'baby blankets?', 'blankets?', 'bibs?', 'adjustable caps?', 'small bags?',
    'shoe (care kits?|cleaning brush(es)?|polish|deodori[sz]ers?|charms?|laces?)', 'shoe accessories', 'decorative shoe accessories',
    'shoe care', 'shoe polish', 'brush(es)?', 'polish', 'deodori[sz]ers?', 'charms?', 'umbrellas?', 'perfumes?', 'fragrances?', 'others?'
  ].join('|') + ')\\b',
  'i'
);

const FORCE_SIZED_RE = /\b(belts?|blouses?|shoes?|socks?|gloves?|caps?|hats?)\b/i;

const splitParts = (name: string): string[] =>
  name.toLowerCase().replace(/\bsets?\b/g, ' set').split(/\s*(?:&|,|\/|\band\b|\+)\s*/).map((p) => p.trim()).filter(Boolean);

/** true when the subcategory is a kind of item that has no sizes. */
export const isSizelessName = (subcategory?: string): boolean => {
  const parts = splitParts((subcategory || '').trim());
  if (!parts.length) return false;
  // every part must be a no-size item; one sized part ("belts", "blouses") makes the whole subcategory sized
  return parts.every((p) => {
    if (!has(p, NO_SIZE_RE)) return false;
    if (/\b(shoe care|shoe cleaning|shoe polish|shoe deodori|shoe charm|shoe lace|shoe accessor|decorative shoe|adjustable cap)/i.test(p)) return true;
    return !has(p, FORCE_SIZED_RE);
  });
};

const profileForSized = (cat: string, sub: string, catName: string): SizeProfile => {
  const s = sub.toLowerCase();
  const c = `${cat} ${catName}`.toLowerCase();
  if (/\bsocks?\b|\bgloves?\b|\bmuffler/.test(s)) return PROFILES.socks;
  if (/\bbelts?\b/.test(s)) return PROFILES.belt;
  if (/\b(caps?|hats?|beanies?)\b/.test(s)) return PROFILES.headwear;
  if (/winter accessories/.test(s)) return PROFILES.headwear;
  if (/\bshoes?\b|sneaker|sandal|slipper|\bboots?\b|heels?|flats?|loafers?|footwear|crocs|sliders?/.test(s) || cat === 'footwear') {
    return { ...PROFILES.shoe, options: /heels|flats/.test(s) || /women/.test(s) ? SHOE_WOMEN : SHOE, defaults: /heels|flats/.test(s) ? ['36', '37', '38', '39', '40'] : PROFILES.shoe.defaults };
  }
  if (/\bbaby\b|newborn|infant/.test(s)) return PROFILES.baby;
  if (cat === 'kids' || /\bkids?\b|\bboys?\b|\bgirls?\b|school/.test(s) || /\bkids?\b/.test(c)) return PROFILES.kids;
  if (/\b(suits?|blazers?)\b/.test(s)) return PROFILES.chest;
  if (/\b(pants?|trousers?|jeans?|shorts?|joggers?|chinos?|cargo)\b/.test(s)) {
    return cat === 'women' ? { ...PROFILES.waist, options: WAIST_WOMEN, defaults: ['28', '30', '32', '34'] } : PROFILES.waist;
  }
  if (/\bblouses?\b/.test(s) && !/\bsarees?\b/.test(s.replace(/blouses?/, ''))) return PROFILES.bust;
  if (/sarees? & blouses?|blouses?/.test(s)) return PROFILES.bust;
  return PROFILES.clothing;
};

/**
 * The size rules for a product filed under this category + subcategory.
 * - size-less things (scarves, wallets, watches, jewellery, hair accessories…) → { needed:false }
 * - everything else → the right size system (letters, waist inches, shoe EU sizes, kids' ages, baby months…)
 * Unknown / owner-added names fall back by keywords, then by the category.
 */
export const sizeProfileFor = (categoryId?: string, subcategory?: string, categoryName?: string): SizeProfile => {
  const cat = (categoryId || '').toLowerCase();
  const catName = categoryName || '';
  const sub = (subcategory || '').trim();

  if (sub && isSizelessName(sub)) return NONE;

  if (sub) return profileForSized(cat, sub, catName);

  // no subcategory chosen yet: sensible starting point by category
  if (cat === 'footwear') return PROFILES.shoe;
  if (cat === 'kids') return PROFILES.kids;
  if (cat === 'accessories') return { ...PROFILES.headwear, defaults: [FREE_SIZE] };
  return PROFILES.clothing;
};

/** What to save in availableSizes. Size-less products keep ['Free Size'] so ordering and old screens keep working. */
export const sizesToSave = (profile: SizeProfile, selected: string[]): string[] =>
  profile.needed ? selected : [FREE_SIZE];

/** Add an owner-typed size (trimmed, no empty, no duplicate, max 12 chars). Returns null when it is not usable. */
export const cleanCustomSize = (raw: string, existing: string[]): string | null => {
  const t = (raw || '').replace(/\s+/g, ' ').trim().slice(0, 12);
  if (!t) return null;
  if (existing.some((e) => e.toLowerCase() === t.toLowerCase())) return null;
  return t.length <= 5 ? t.toUpperCase() : t.replace(/^./, (m) => m.toUpperCase()); // 4xl → 4XL, free → Free
};

/** Editing: a product that already has real sizes keeps them even if its subcategory looks size-less. */
export const profileKeepingSizes = (profile: SizeProfile, selected: string[]): SizeProfile =>
  !profile.needed && selected.some((x) => x && x !== FREE_SIZE)
    ? { kind: 'clothing', needed: true, label: 'Size', options: [], defaults: [] }
    : profile;
