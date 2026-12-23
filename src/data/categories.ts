import type { ApparelCategory } from '../types/store';

export interface FashionSubcategory {
  id: string;
  name: string;
}

export interface FashionCategoryConfig {
  id: ApparelCategory;
  name: string;
  stickerUrl: string; // transparent PNG, the original sticker artwork (optimized, about 12 KB)
  description: string;
  subcategories: string[];
}

// ── Owner-editable category records ─────────────────────────────────────────
// Saved in settings.categoryTree (server side). Subcategories live INSIDE their parent category, so the
// parent-child link is the category's real id, never a matching name.
export interface SubcategoryNode {
  id: string;
  name: string;
  imageUrl?: string;
  hidden?: boolean;
  aliases?: string[]; // earlier names, so products saved under the old name still belong here
}

export interface CategoryNode {
  id: string;
  name: string;
  stickerUrl?: string;
  emoji?: string;
  description?: string;
  hidden?: boolean;
  deleted?: boolean; // removed from the shop but kept (products are never touched); can be restored
  subs: SubcategoryNode[];
}

export interface ResolvedCategory extends FashionCategoryConfig {
  emoji?: string;
  hidden: boolean;
  deleted: boolean;
  custom: boolean;
  subs: SubcategoryNode[]; // all subcategories, in order
  // `subcategories` (inherited) = names of the subcategories customers can see
}

export const FASHION_CATEGORIES: FashionCategoryConfig[] = [
  {
    id: 'new_arrivals',
    name: 'New Arrivals',
    stickerUrl: '/assets/categories/new-arrivals.png',
    description: 'Latest season trends, fresh drops & upcoming styles',
    subcategories: [
      "Men's New Arrivals",
      "Women's New Arrivals",
      "Kids' New Arrivals",
      'New Footwear',
      'New Accessories'
    ]
  },
  {
    id: 'men',
    name: 'Men',
    stickerUrl: '/assets/categories/men.png',
    description: 'Men’s clothing, street wear & formal collections',
    subcategories: [
      'T-Shirts',
      'Shirts',
      'Pants',
      'Jeans',
      'Shorts',
      'Hoodies & Sweatshirts',
      'Jackets & Coats',
      'Suits & Blazers',
      'Traditional Wear',
      'Innerwear'
    ]
  },
  {
    id: 'women',
    name: 'Women',
    stickerUrl: '/assets/categories/women.png',
    description: 'Women’s fashion, dresses, kurtis & modern silhouettes',
    subcategories: [
      'Tops & T-Shirts',
      'Shirts',
      'Kurtis',
      'Salwar Suits',
      'Sarees & Blouses',
      'Dresses & Gowns',
      'Pants',
      'Jeans',
      'Leggings',
      'Skirts & Shorts',
      'Hoodies & Sweaters',
      'Jackets'
    ]
  },
  {
    id: 'kids',
    name: 'Kids',
    stickerUrl: '/assets/categories/kids.png',
    description: 'Kids’ outfits, boys & girls daily fashion & uniforms',
    subcategories: [
      'T-Shirts',
      'Shirts',
      'Pants',
      'Shorts',
      'Dresses & Skirts',
      'Baby Clothes',
      'School Uniforms',
      'Winter Wear',
      "Kids' Sets"
    ]
  },
  {
    id: 'footwear',
    name: 'Footwear',
    stickerUrl: '/assets/categories/footwear.png',
    description: 'Sneakers, formal kicks, boots, heels & comfort sandals',
    subcategories: [
      'Sneakers & Sports Shoes',
      'Formal Shoes',
      'Casual Shoes',
      'Sandals & Slippers',
      'Heels & Flats',
      'Boots'
    ]
  },
  {
    id: 'accessories',
    name: 'Accessories',
    stickerUrl: '/assets/categories/accessories.png',
    description: 'Watches, sunglasses, caps, bags, wallets & belts',
    subcategories: [
      'Watches',
      'Sunglasses',
      'Bags & Backpacks',
      'Wallets & Belts',
      'Caps & Hats',
      'Jewellery',
      'Socks',
      'Winter Accessories',
      'Ties & Others'
    ]
  },
  {
    id: 'bundles',
    name: 'Bundles',
    stickerUrl: '/assets/categories/bundles.png',
    description: 'Matching sets, outfit combos & couple traditional sets',
    subcategories: [
      "Men's Sets",
      "Women's Sets",
      "Kids' Sets",
      'Couple & Family Sets',
      'Tracksuit Sets',
      'Festive & Traditional Sets'
    ]
  },
  {
    id: 'combo',
    name: 'Combo',
    stickerUrl: '/assets/categories/combo.png',
    description: 'Complete outfit combos: one main picture, every part priced inside',
    subcategories: ["Men's Combo", "Women's Combo"]
  }
];

export const CATEGORY_IDS = FASHION_CATEGORIES.map((c) => c.id);

const LEGACY_STICKER_REDIRECTS: Record<string, string> = {
  '/assets/aistudio/AIRetouch_20261210_171137368_797241a6.png': '/assets/categories/combo.png'
};

const normalizeCategoryStickerUrl = (url?: string): string => {
  if (!url) return '';
  return LEGACY_STICKER_REDIRECTS[url] ?? url;
};

// ── Resolving the live list ──────────────────────────────────────────────────
const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'x';
export const defaultSubId = (catId: string, name: string) => `${catId}:${slug(name)}`;
export const newCategoryId = () => `cat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
export const newSubcategoryId = () => `sub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

const isImageLike = (v?: string) => Boolean(v && (/^(data:image\/|https?:\/\/|\/)/.test(v)));

const toResolved = (n: CategoryNode, custom: boolean, fallbackDesc = ''): ResolvedCategory => {
  const subs = (n.subs || []).map((x) => ({ ...x }));
  return {
    id: n.id as ApparelCategory,
    name: n.name,
    stickerUrl: normalizeCategoryStickerUrl(n.stickerUrl),
    emoji: n.emoji,
    description: n.description ?? fallbackDesc,
    hidden: Boolean(n.hidden),
    deleted: Boolean(n.deleted),
    custom,
    subs,
    subcategories: subs.filter((x) => !x.hidden).map((x) => x.name)
  };
};

const defaultNodes = (): CategoryNode[] =>
  FASHION_CATEGORIES.map((c) => ({
    id: c.id,
    name: c.name,
    stickerUrl: c.stickerUrl,
    description: c.description,
    subs: c.subcategories.map((name) => ({ id: defaultSubId(c.id, name), name }))
  }));

/**
 * Built-in categories + legacy "custom title" tiles + the owner's saved changes, in the owner's order.
 * Includes hidden and removed ones (flagged); use visibleCategories() for what customers see.
 */
export const resolveCategories = (settings?: { categoryTree?: any; customCategories?: any[]; removedCategoryIds?: string[] } | null): ResolvedCategory[] => {
  const tree: CategoryNode[] | null = Array.isArray(settings?.categoryTree) ? settings!.categoryTree : null;
  const legacyRemoved = new Set<string>((settings?.removedCategoryIds || []).map(String));
  const defaults = new Map(defaultNodes().map((n) => [n.id, n]));
  const out: ResolvedCategory[] = [];
  const seen = new Set<string>();

  for (const n of tree || []) {
    if (!n || typeof n.id !== 'string' || seen.has(n.id)) continue;
    const normName = String(n.name || n.id).toLowerCase().trim();
    if (n.id === 'cat_1793541305142' || n.id === 'cat_1793541417025' || ((normName === 'jackets' || normName === 'jacket' || normName === 'shoes' || normName === 'shoe') && !defaults.has(n.id))) {
      continue;
    }
    seen.add(n.id);
    const d = defaults.get(n.id);
    const resolvedSticker =
      n.id === 'combo' && n.stickerUrl === '/assets/categories/combo.png'
        ? d?.stickerUrl
        : n.stickerUrl || d?.stickerUrl;
    out.push(toResolved({ ...n, name: n.name || d?.name || n.id, stickerUrl: resolvedSticker, description: n.description ?? d?.description, subs: Array.isArray(n.subs) ? n.subs : d?.subs || [] }, !d, d?.description));
  }
  // built-ins the saved list has not seen yet
  for (const d of defaults.values()) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    out.push(toResolved({ ...d, deleted: legacyRemoved.has(d.id) }, false));
  }
  // categories made with the older "Add title" tiles (kept, nothing lost)
  for (const t of Array.isArray(settings?.customCategories) ? settings!.customCategories! : []) {
    const id = String(t?.id || '');
    if (!id || seen.has(id)) continue;
    const normName = String(t.maleLabel || t.femaleLabel || id).toLowerCase().trim();
    if (id === 'cat_1793541305142' || id === 'cat_1793541417025' || normName === 'jackets' || normName === 'jacket' || normName === 'shoes' || normName === 'shoe') {
      continue;
    }
    seen.add(id);
    const icon = String(t.maleIcon || t.femaleIcon || '');
    out.push(toResolved({
      id, name: String(t.maleLabel || t.femaleLabel || id),
      stickerUrl: isImageLike(icon) ? icon : undefined, emoji: isImageLike(icon) ? undefined : icon || undefined,
      deleted: legacyRemoved.has(id), subs: []
    }, true));
  }
  return out;
};

export const visibleCategories = (all: ResolvedCategory[]): ResolvedCategory[] => all.filter((c) => !c.hidden && !c.deleted);

/** Plain records to save (what goes into settings.categoryTree). */
export const categoriesToTree = (all: ResolvedCategory[]): CategoryNode[] =>
  all.map((c) => ({
    id: c.id,
    name: c.name,
    ...(c.stickerUrl ? { stickerUrl: c.stickerUrl } : {}),
    ...(c.emoji ? { emoji: c.emoji } : {}),
    ...(c.description ? { description: c.description } : {}),
    ...(c.hidden ? { hidden: true } : {}),
    ...(c.deleted ? { deleted: true } : {}),
    subs: c.subs.map((s) => ({
      id: s.id, name: s.name,
      ...(s.imageUrl ? { imageUrl: s.imageUrl } : {}),
      ...(s.hidden ? { hidden: true } : {}),
      ...(s.aliases && s.aliases.length ? { aliases: s.aliases } : {})
    }))
  }));

// The list the helpers below (getCategoryById, normalizeLegacyCategory, …) use. The shop keeps it current
// whenever the settings change (StoreContext on the phone, the settings on the server for the chatbot).
let ACTIVE_CATEGORIES: ResolvedCategory[] = resolveCategories(null);
export const setActiveCategories = (list: ResolvedCategory[]) => { ACTIVE_CATEGORIES = list; };
export const getAllCategories = (): ResolvedCategory[] => ACTIVE_CATEGORIES;

// ── Checking what the owner sends (used by the server before saving, and by the owner screen) ──
const ID_RE = /^[A-Za-z0-9_:\-]{1,80}$/;
const IMG_RE = /^(data:image\/(png|jpe?g|webp|gif|svg\+xml)[;,]|https?:\/\/|\/)/i;
const MAX_IMG = 3_000_000;
const clean = (t: unknown, max: number) => String(t ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

export type TreeCheck = { ok: true; tree: CategoryNode[] } | { ok: false; error: string };

export const sanitizeCategoryTree = (input: unknown): TreeCheck => {
  if (!Array.isArray(input)) return { ok: false, error: 'categoryTree must be a list.' };
  if (input.length > 80) return { ok: false, error: 'Too many categories (limit 80).' };
  const ids = new Set<string>();
  const names = new Set<string>();
  const tree: CategoryNode[] = [];
  for (const raw of input as any[]) {
    if (!raw || typeof raw !== 'object') return { ok: false, error: 'A category is not valid.' };
    const id = String(raw.id ?? '');
    if (!ID_RE.test(id)) return { ok: false, error: 'A category has an invalid id.' };
    if (ids.has(id)) return { ok: false, error: `Category id used twice: ${id}` };
    ids.add(id);
    const name = clean(raw.name, 40);
    if (!name) return { ok: false, error: 'Every category needs a name.' };
    const deleted = Boolean(raw.deleted);
    if (!deleted) {
      if (names.has(name.toLowerCase())) return { ok: false, error: `There is already a category named "${name}".` };
      names.add(name.toLowerCase());
    }
    const sticker = typeof raw.stickerUrl === 'string' ? raw.stickerUrl.trim() : '';
    if (sticker && (!IMG_RE.test(sticker) || sticker.length > MAX_IMG)) return { ok: false, error: `The picture of "${name}" is not valid or too large.` };
    if (!Array.isArray(raw.subs)) return { ok: false, error: `"${name}" has no subcategory list.` };
    if (raw.subs.length > 80) return { ok: false, error: `Too many subcategories in "${name}" (limit 80).` };
    const subIds = new Set<string>();
    const subNames = new Set<string>();
    const subs: SubcategoryNode[] = [];
    for (const rs of raw.subs) {
      const sid = String(rs?.id ?? '');
      if (!ID_RE.test(sid)) return { ok: false, error: `A subcategory of "${name}" has an invalid id.` };
      if (subIds.has(sid)) return { ok: false, error: `Subcategory id used twice in "${name}".` };
      subIds.add(sid);
      const sname = clean(rs.name, 40);
      if (!sname) return { ok: false, error: `Every subcategory of "${name}" needs a name.` };
      const aliases = (Array.isArray(rs.aliases) ? rs.aliases : []).map((a: unknown) => clean(a, 40)).filter(Boolean).slice(0, 20);
      if (subNames.has(sname.toLowerCase())) return { ok: false, error: `"${name}" already has a subcategory named "${sname}".` };
      subNames.add(sname.toLowerCase());
      const simg = typeof rs.imageUrl === 'string' ? rs.imageUrl.trim() : '';
      if (simg && (!IMG_RE.test(simg) || simg.length > MAX_IMG)) return { ok: false, error: `The picture of "${sname}" is not valid or too large.` };
      subs.push({
        id: sid, name: sname,
        ...(simg ? { imageUrl: simg } : {}),
        ...(rs.hidden ? { hidden: true } : {}),
        ...(aliases.length ? { aliases } : {})
      });
    }
    tree.push({
      id, name,
      ...(sticker ? { stickerUrl: sticker } : {}),
      ...(raw.emoji ? { emoji: clean(raw.emoji, 8) } : {}),
      ...(raw.description ? { description: clean(raw.description, 200) } : {}),
      ...(raw.hidden ? { hidden: true } : {}),
      ...(deleted ? { deleted: true } : {}),
      subs
    });
  }
  return { ok: true, tree };
};



/**
 * The category list the whole app uses (shop, owner hub, chatbot). The built-in 7 are the starting point;
 * everything the owner changes (names, pictures, subcategories, order, hidden, removed, new categories)
 * is saved in the shop settings on the server as `categoryTree` and merged over them here, so the owner
 * section and the customer section always read the same records.
 */
export const getCategoryById = (id?: string): ResolvedCategory | undefined => {
  if (!id) return undefined;
  const exact = ACTIVE_CATEGORIES.find((c) => c.id === id);
  if (exact) return exact;
  const normalized = normalizeLegacyCategory(id);
  return ACTIVE_CATEGORIES.find((c) => c.id === normalized);
};

export const getSubcategoriesForCategory = (catId?: string): string[] => {
  const cat = getCategoryById(catId);
  return cat ? cat.subs.map((x) => x.name) : [];
};

/**
 * Maps legacy categories (shirt, pants, cap, shoes, gloves, socks)
 * gracefully to the 7 new primary categories so existing products are never lost.
 */
export const normalizeLegacyCategory = (rawCategory: string, gender?: string): ApparelCategory => {
  const cat = (rawCategory || '').toLowerCase().trim();
  if (['men', 'women', 'kids', 'footwear', 'accessories', 'bundles', 'combo', 'new_arrivals'].includes(cat)) {
    return cat as ApparelCategory;
  }
  // A category the owner created ("cat_…") keeps its own id. Before this, every product in such a category
  // was silently moved to Men/Women when the shop loaded.
  const rawTrim = (rawCategory || '').trim();
  if (rawTrim && (ACTIVE_CATEGORIES.some((c) => c.id === rawTrim) || /^cat_[A-Za-z0-9_]+$/.test(rawTrim))) {
    return rawTrim as ApparelCategory;
  }
  if (cat === 'shoes' || cat === 'shoe' || cat === 'footwear') {
    return 'footwear';
  }
  if (['cap', 'caps', 'hat', 'hats', 'gloves', 'socks', 'watch', 'accessory'].includes(cat)) {
    return 'accessories';
  }
  if (cat === 'bundle' || cat === 'set') {
    return 'bundles';
  }
  if (cat === 'new' || cat === 'new_arrival') {
    return 'new_arrivals';
  }
  if (cat === 'kid' || cat === 'child') {
    return 'kids';
  }
  if (gender === 'women') {
    return 'women';
  }
  if (gender === 'men') {
    return 'men';
  }
  return 'men';
};


// ─────────────────────────────────────────────────────────────────────────────
// Helpers shared by the shop, the owner hub, the server and the AI assistant
// ─────────────────────────────────────────────────────────────────────────────

/** The primary category a product belongs to (old products are mapped, nothing is lost). */
export const itemCategoryId = (
  item: { category?: string; gender?: string },
  group?: { category?: string; gender?: string }
): ApparelCategory =>
  normalizeLegacyCategory(item.category || group?.category || '', item.gender || group?.gender);

// Words that tell which subcategory an older product (saved before subcategories existed) belongs to.
// First matching rule wins. Only used when the owner has not set a subcategory.
const w = (words: string) => new RegExp(`\\b(?:${words})\\b`, 'i');
const SUBCATEGORY_RULES: Record<string, Array<[RegExp, string]>> = {
  men: [
    [w('daura|suruwal|surwal|kurtas?|sherwani|dhaka|traditional'), 'Traditional Wear'],
    [w('polo|t-?shirts?|tee|tees|tshirts?|oversized'), 'T-Shirts'],
    [w('jeans?|denims?'), 'Jeans'],
    [w('shorts?'), 'Shorts'],
    [w('hoodies?|sweatshirts?|sweaters?|pullovers?'), 'Hoodies & Sweatshirts'],
    [w('blazers?|suits?|tuxedo'), 'Suits & Blazers'],
    [w('jackets?|coats?|bombers?|puffers?|windcheaters?|parkas?'), 'Jackets & Coats'],
    [w('innerwear|briefs?|boxers?|vests?'), 'Innerwear'],
    [w('shirts?'), 'Shirts'],
    [w('pants?|trousers?|cargos?|joggers?|track ?pants?|chinos?|baggy|pent|paint'), 'Pants']
  ],
  women: [
    [w('kurtis?|kurtas?'), 'Kurtis'],
    [w('sarees?|saris?|blouses?'), 'Sarees & Blouses'],
    [w('gowns?|dress(?:es)?|frocks?'), 'Dresses & Gowns'],
    [w('salwar|suits?'), 'Salwar Suits'],
    [w('leggings?'), 'Leggings'],
    [w('skirts?|shorts?'), 'Skirts & Shorts'],
    [w('jeans?|denims?'), 'Jeans'],
    [w('hoodies?|sweaters?|sweatshirts?|cardigans?'), 'Hoodies & Sweaters'],
    [w('jackets?|coats?'), 'Jackets'],
    [w('t-?shirts?|tee|tees|tshirts?|tops?'), 'Tops & T-Shirts'],
    [w('shirts?'), 'Shirts'],
    [w('pants?|trousers?|baggy|palazzos?'), 'Pants']
  ],
  kids: [
    [w('baby|infant|newborn'), 'Baby Clothes'],
    [w('school|uniform'), 'School Uniforms'],
    [w('sets?'), "Kids' Sets"],
    [w('jackets?|sweaters?|hoodies?|woolen|winter|thermal|coats?'), 'Winter Wear'],
    [w('dress(?:es)?|frocks?|skirts?'), 'Dresses & Skirts'],
    [w('shorts?'), 'Shorts'],
    [w('t-?shirts?|tee|tees|tshirts?'), 'T-Shirts'],
    [w('shirts?'), 'Shirts'],
    [w('pants?|trousers?|jeans?|denims?'), 'Pants']
  ],
  footwear: [
    [w('sneakers?|trainers?|sports?|running|training|gym'), 'Sneakers & Sports Shoes'],
    [w('formal|oxford|derby|loafers?'), 'Formal Shoes'],
    [w('sandals?|slippers?|flip ?flops?|slides?|chappals?'), 'Sandals & Slippers'],
    [w('heels?|pumps?|stilettos?|flats?|ballerinas?'), 'Heels & Flats'],
    [w('boots?'), 'Boots'],
    [w('casual|shoes?'), 'Casual Shoes']
  ],
  accessories: [
    [w('watch(?:es)?'), 'Watches'],
    [w('sunglass(?:es)?|shades'), 'Sunglasses'],
    [w('gloves?|scarf|scarves|mufflers?|shawls?'), 'Winter Accessories'],
    [w('belts?|wallets?'), 'Wallets & Belts'],
    [w('caps?|hats?|beanies?'), 'Caps & Hats'],
    [w('backpacks?|handbags?|purses?|bags?'), 'Bags & Backpacks'],
    [w('jewell?ery|necklaces?|rings?|bracelets?|earrings?'), 'Jewellery'],
    [w('socks?'), 'Socks'],
    [w('ties?'), 'Ties & Others']
  ],
  bundles: [
    [w('family|couple'), 'Couple & Family Sets'],
    [w('traditional|festive|dashain|tihar|wedding'), 'Festive & Traditional Sets'],
    [w('tracksuits?'), 'Tracksuit Sets'],
    [w("women'?s|ladies"), "Women's Sets"],
    [w("kids'?|children"), "Kids' Sets"],
    [w("men'?s|gents"), "Men's Sets"]
  ],
  new_arrivals: [
    [w('footwear|shoes?|sneakers?'), 'New Footwear'],
    [w('accessor(?:y|ies)|watch(?:es)?|sunglass(?:es)?|bags?|caps?'), 'New Accessories'],
    [w("kids'?"), "Kids' New Arrivals"],
    [w("women'?s"), "Women's New Arrivals"],
    [w("men'?s"), "Men's New Arrivals"]
  ]
};

// What the old store called things, used when the name gives no clue
const LEGACY_SUBCATEGORY: Record<string, Record<string, string>> = {
  men: { pants: 'Pants', jacket: 'Jackets & Coats', jackets: 'Jackets & Coats' },
  women: { shirt: 'Dresses & Gowns', pants: 'Pants', jacket: 'Jackets', jackets: 'Jackets' },
  footwear: { shoes: 'Casual Shoes' },
  accessories: { cap: 'Caps & Hats', caps: 'Caps & Hats', socks: 'Socks', gloves: 'Winter Accessories' }
};

// Subcategory names used in the first version of the list -> the simplified names (so nothing is lost).
// null = no direct equivalent, the product is re-sorted from its name instead.
const SUBCATEGORY_ALIASES: Record<string, Record<string, string | null>> = {
  men: { 'polo t-shirts': 'T-Shirts', 'formal pants': 'Pants', 'cargo pants': 'Pants', trousers: 'Pants', joggers: 'Pants', hoodies: 'Hoodies & Sweatshirts', sweatshirts: 'Hoodies & Sweatshirts', jackets: 'Jackets & Coats', blazers: 'Suits & Blazers', suits: 'Suits & Blazers' },
  women: { tops: 'Tops & T-Shirts', 't-shirts': 'Tops & T-Shirts', sarees: 'Sarees & Blouses', blouses: 'Sarees & Blouses', dresses: 'Dresses & Gowns', gowns: 'Dresses & Gowns', trousers: 'Pants', skirts: 'Skirts & Shorts', shorts: 'Skirts & Shorts', hoodies: 'Hoodies & Sweaters', sweaters: 'Hoodies & Sweaters' },
  kids: { dresses: 'Dresses & Skirts', jeans: 'Pants', "boys' clothing": null, "girls' clothing": null },
  footwear: { sneakers: 'Sneakers & Sports Shoes', 'sports shoes': 'Sneakers & Sports Shoes', sandals: 'Sandals & Slippers', slippers: 'Sandals & Slippers', heels: 'Heels & Flats', flats: 'Heels & Flats' },
  accessories: { belts: 'Wallets & Belts', wallets: 'Wallets & Belts', caps: 'Caps & Hats', hats: 'Caps & Hats', bags: 'Bags & Backpacks', backpacks: 'Bags & Backpacks', handbags: 'Bags & Backpacks', scarves: 'Winter Accessories', ties: 'Ties & Others' },
  bundles: { "men's outfit sets": "Men's Sets", "women's outfit sets": "Women's Sets", "kids' outfit sets": "Kids' Sets", 'couple sets': 'Couple & Family Sets', 'family matching sets': 'Couple & Family Sets', 'traditional wear sets': 'Festive & Traditional Sets', 'shirt & pant sets': null, 't-shirt & shorts sets': null, 'hoodie & jogger sets': null }
};

/** Best subcategory for a product that has none yet (or undefined if nothing fits). */
export const inferSubcategory = (
  name: string,
  categoryId: string,
  legacyCategory?: string,
  groupName?: string
): string | undefined => {
  const rules = SUBCATEGORY_RULES[categoryId] || [];
  const text = `${name || ''} ${groupName || ''}`;
  for (const [re, sub] of rules) if (re.test(text)) return sub;
  const legacy = (legacyCategory || '').toLowerCase().trim();
  return LEGACY_SUBCATEGORY[categoryId]?.[legacy];
};

/** Same spelling as in the list (so "t-shirts" and "T-Shirts" are one thing); unknown names are kept as written. */
export const canonicalSubcategory = (categoryId: string, sub?: string): string | undefined => {
  const t = (sub || '').trim();
  if (!t) return undefined;
  const key = t.toLowerCase();
  const subs = getCategoryById(categoryId)?.subs || [];
  // the current name, or a name the owner renamed it from (so old products follow the rename)
  const exact = subs.find((x) => x.name.toLowerCase() === key || (x.aliases || []).some((a) => a.toLowerCase() === key));
  if (exact) return exact.name;
  const alias = SUBCATEGORY_ALIASES[categoryId]?.[key];
  if (alias === null) return undefined;
  if (alias) {
    const mapped = subs.find((x) => x.name.toLowerCase() === alias.toLowerCase() || (x.aliases || []).some((a) => a.toLowerCase() === alias.toLowerCase()));
    return mapped ? mapped.name : alias;
  }
  return t;
};

/** The subcategory shown for a product: the owner's choice, otherwise a guess from its name / old category. */
export const getItemSubcategory = (
  item: { name?: string; category?: string; gender?: string; subcategory?: string },
  group?: { name?: string; category?: string; gender?: string; subcategory?: string }
): string | undefined => {
  const cat = itemCategoryId(item, group);
  const chosen = canonicalSubcategory(cat, item.subcategory || group?.subcategory);
  return chosen || inferSubcategory(item.name || '', cat, item.category || group?.category, group?.name);
};

export const itemMatchesSubcategory = (
  item: Parameters<typeof getItemSubcategory>[0],
  group: Parameters<typeof getItemSubcategory>[1],
  sub: string
): boolean => {
  const mine = (getItemSubcategory(item, group) || '').toLowerCase();
  const want = sub.toLowerCase().trim();
  if (mine === want) return true;
  const node = getCategoryById(itemCategoryId(item, group))?.subs.find((x) => x.name.toLowerCase() === want);
  return Boolean(node && (node.aliases || []).some((a) => a.toLowerCase() === mine));
};

export const SHOE_SIZES = ['39', '40', '41', '42', '43'];
export const CLOTHING_SIZES = ['S', 'M', 'L', 'XL'];

/** Sizes offered when the owner did not list any. */
export const defaultSizesFor = (categoryId?: string, _subcategory?: string): string[] => {
  const cat = normalizeLegacyCategory(categoryId || '');
  if (cat === 'footwear') return [...SHOE_SIZES];
  if (cat === 'accessories') return ['Free Size'];
  return [...CLOTHING_SIZES];
};

/** Men / Women categories allow gender + unisex; the others keep whatever the owner picked. */
export const genderForCategory = (categoryId: string, current: 'men' | 'women' | 'unisex' = 'unisex'): 'men' | 'women' | 'unisex' => {
  if (categoryId === 'men') {
    return current === 'unisex' ? 'unisex' : 'men';
  }
  if (categoryId === 'women') {
    return current === 'unisex' ? 'unisex' : 'women';
  }
  return current;
};

/**
 * Checks if a product matches a target category.
 * Rules:
 * 1. Direct match: item's category === targetCatId
 * 2. Cross-category Unisex: If an item belongs to 'men' or 'women' AND has gender === 'unisex',
 *    it appears in BOTH 'men' and 'women' categories regardless of which it was uploaded from.
 * 3. Other categories (kids, footwear, accessories, etc.): items stay strictly in their
 *    own selected category and never cross over to men, women, or other categories.
 */
export const itemMatchesCategory = (
  item: { category?: string; gender?: string },
  group: { category?: string; gender?: string } | undefined,
  targetCatId: string
): boolean => {
  const itemCat = itemCategoryId(item, group);
  if (itemCat === targetCatId) return true;

  const isMenOrWomenCategory = itemCat === 'men' || itemCat === 'women';
  const targetIsMenOrWomen = targetCatId === 'men' || targetCatId === 'women';
  const isUnisex = (item.gender || group?.gender) === 'unisex';

  if (isMenOrWomenCategory && targetIsMenOrWomen && isUnisex) {
    return true;
  }

  return false;
};

/** Name for a group the shop creates automatically. */
export const autoGroupName = (categoryId: string, gender: string): string => {
  const cat = getCategoryById(categoryId);
  if (!cat) return `${gender === 'men' ? "Men's" : gender === 'women' ? "Women's" : 'Unisex'} ${String(categoryId).toUpperCase()}`;
  if (cat.id === 'men') return gender === 'unisex' ? "Men & Women Unisex Collection" : "Men's Collection";
  if (cat.id === 'women') return gender === 'unisex' ? "Men & Women Unisex Collection" : "Women's Collection";
  const dept = gender === 'men' ? 'Men' : gender === 'women' ? 'Women' : 'Unisex';
  return `${cat.name} · ${dept}`;
};

// Legacy compatibility shim for any existing component imports
export interface CategoryDefinition {
  id: ApparelCategory;
  maleLabel: string;
  femaleLabel: string;
  maleIcon: string;
  femaleIcon: string;
  stickerUrl?: string;
  subcategories?: string[];
}

export const BASE_CATEGORIES: CategoryDefinition[] = FASHION_CATEGORIES.map((fc) => ({
  id: fc.id,
  maleLabel: fc.name,
  femaleLabel: fc.name,
  maleIcon: fc.stickerUrl,
  femaleIcon: fc.stickerUrl,
  stickerUrl: fc.stickerUrl,
  subcategories: fc.subcategories
}));

/** Categories the customer sees (hidden and removed ones left out), in the owner's order. */
export const getActiveCategories = (
  customCategories: any[] = [],
  removedCategoryIds: string[] = [],
  categoryTree?: any
): CategoryDefinition[] =>
  visibleCategories(resolveCategories({ customCategories, removedCategoryIds, categoryTree })).map((c) => ({
    id: c.id,
    maleLabel: c.name,
    femaleLabel: c.name,
    maleIcon: c.stickerUrl || c.emoji || '',
    femaleIcon: c.stickerUrl || c.emoji || '',
    stickerUrl: c.stickerUrl,
    subcategories: c.subcategories
  }));
