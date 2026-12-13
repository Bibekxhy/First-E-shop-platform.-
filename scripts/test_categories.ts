// Checks the 7-category taxonomy: lists, old-product mapping, subcategory matching, sizes, sticker files.
// Run: node scripts/test_categories.ts
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import {
  FASHION_CATEGORIES, getSubcategoriesForCategory, itemCategoryId, getItemSubcategory,
  itemMatchesSubcategory, defaultSizesFor, normalizeLegacyCategory, canonicalSubcategory, autoGroupName
} from '../src/data/categories.ts';
import { searchProducts } from '../src/chatbot/server/tools.ts';

let n = 0;
const ok = (m: string) => { n++; console.log('[PASS]', m); };

const EXPECTED: Record<string, string[]> = {
  men: ['T-Shirts','Shirts','Pants','Jeans','Shorts','Hoodies & Sweatshirts','Jackets & Coats','Suits & Blazers','Traditional Wear','Innerwear'],
  women: ['Tops & T-Shirts','Shirts','Kurtis','Salwar Suits','Sarees & Blouses','Dresses & Gowns','Pants','Jeans','Leggings','Skirts & Shorts','Hoodies & Sweaters','Jackets'],
  kids: ['T-Shirts','Shirts','Pants','Shorts','Dresses & Skirts','Baby Clothes','School Uniforms','Winter Wear',"Kids' Sets"],
  footwear: ['Sneakers & Sports Shoes','Formal Shoes','Casual Shoes','Sandals & Slippers','Heels & Flats','Boots'],
  accessories: ['Watches','Sunglasses','Bags & Backpacks','Wallets & Belts','Caps & Hats','Jewellery','Socks','Winter Accessories','Ties & Others'],
  bundles: ["Men's Sets","Women's Sets","Kids' Sets",'Couple & Family Sets','Tracksuit Sets','Festive & Traditional Sets'],
  combo: ["Men's Combo","Women's Combo"],
  new_arrivals: ["Men's New Arrivals","Women's New Arrivals","Kids' New Arrivals",'New Footwear','New Accessories']
};
const NAMES = ['Men','Women','Kids','Footwear','Accessories','Bundles','Combo','New Arrivals'];

// 1. exactly the 7 categories, in order, with the exact subcategory lists
// order on screen may be changed by the owner/dev (New Arrivals currently shows first); the set must be exactly the 7
assert.deepStrictEqual(FASHION_CATEGORIES.map((c) => c.name).sort(), [...NAMES].sort());
for (const c of FASHION_CATEGORIES) assert.deepStrictEqual(getSubcategoriesForCategory(c.id), EXPECTED[c.id], c.id);
ok('7 categories and every exact subcategory list');

// 2. sticker files exist, are PNG, small
for (const c of FASHION_CATEGORIES) {
  const f = 'public' + c.stickerUrl;
  assert.ok(existsSync(f), f);
  assert.ok(statSync(f).size < 40_000, `${f} too large`);
}
ok('7 sticker PNGs exist and are small');

// 3. old products land in a category
const legacy: Array<[any, string]> = [
  [{ category: 'shirt', gender: 'men' }, 'men'], [{ category: 'shirt', gender: 'women' }, 'women'],
  [{ category: 'pants', gender: 'men' }, 'men'], [{ category: 'shoes', gender: 'men' }, 'footwear'],
  [{ category: 'cap', gender: 'women' }, 'accessories'], [{ category: 'gloves' }, 'accessories'],
  [{ category: 'socks' }, 'accessories'], [{ category: 'kids' }, 'kids'], [{ category: 'new_arrivals' }, 'new_arrivals']
];
for (const [it, want] of legacy) assert.strictEqual(itemCategoryId(it), want, JSON.stringify(it));
assert.strictEqual(normalizeLegacyCategory('unknown-thing', 'women'), 'women');
ok('old categories map to the 7 (nothing is lost)');

// 4. subcategory: owner's choice wins, else guessed from the name; old list names are mapped to the new ones
const g = { category: 'pants', gender: 'men', name: 'Pants' };
assert.strictEqual(getItemSubcategory({ name: 'Cargo Pant', category: 'pants', gender: 'men' }, g), 'Pants');
assert.strictEqual(getItemSubcategory({ name: 'Baggy Joggers', category: 'men', gender: 'men' }), 'Pants');
assert.strictEqual(getItemSubcategory({ name: 'Raw Denim', category: 'pants', gender: 'men' }, g), 'Jeans');
assert.strictEqual(getItemSubcategory({ name: 'Anything', category: 'men', gender: 'men', subcategory: 'Blazers' }), 'Suits & Blazers'); // old name -> new
assert.strictEqual(getItemSubcategory({ name: 'Anything', category: 'men', gender: 'men', subcategory: 'Cargo Pants' }), 'Pants');
assert.strictEqual(getItemSubcategory({ name: 'Anything', category: 'kids', gender: 'unisex', subcategory: 'Jeans' }), 'Pants');
assert.strictEqual(getItemSubcategory({ name: 'Daura Suruwal Set', category: 'men', gender: 'men' }), 'Traditional Wear');
assert.strictEqual(getItemSubcategory({ name: 'Kids Winter Jacket', category: 'kids', gender: 'unisex' }), 'Winter Wear');
assert.strictEqual(getItemSubcategory({ name: 'White Street Sneaker', category: 'shoes', gender: 'men' }), 'Sneakers & Sports Shoes');
assert.strictEqual(getItemSubcategory({ name: 'Leather Sandal', category: 'footwear', gender: 'men' }), 'Sandals & Slippers');
assert.strictEqual(getItemSubcategory({ name: 'Pink Cap', category: 'cap', gender: 'women' }), 'Caps & Hats');
assert.strictEqual(getItemSubcategory({ name: 'Woolen Gloves', category: 'gloves', gender: 'unisex' }), 'Winter Accessories');
assert.strictEqual(getItemSubcategory({ name: 'Couple Matching Set', category: 'bundles', gender: 'unisex' }), 'Couple & Family Sets');
assert.strictEqual(getItemSubcategory({ name: 'Dashain Festive Pack', category: 'bundles', gender: 'unisex' }), 'Festive & Traditional Sets');
assert.strictEqual(getItemSubcategory({ name: 'Boys Thing', category: 'kids', gender: 'unisex', subcategory: "Boys' Clothing" }), undefined); // no equivalent: not forced into a wrong chip
assert.strictEqual(canonicalSubcategory('men', 'jeans'), 'Jeans');
assert.ok(itemMatchesSubcategory({ name: 'Raw Denim', category: 'pants', gender: 'men' }, g, 'Jeans'));
assert.ok(itemMatchesSubcategory({ name: 'Cargo Pant', category: 'pants', gender: 'men' }, g, 'Pants'));
assert.ok(!itemMatchesSubcategory({ name: 'Raw Denim', category: 'pants', gender: 'men' }, g, 'Pants'));
ok('subcategory: owner choice wins, otherwise guessed; old names mapped to the simplified list');

// 5. sizes
assert.deepStrictEqual(defaultSizesFor('footwear'), ['39','40','41','42','43']);
assert.deepStrictEqual(defaultSizesFor('accessories'), ['Free Size']);
assert.deepStrictEqual(defaultSizesFor('kids'), ['S','M','L','XL']);
assert.deepStrictEqual(defaultSizesFor('shoes'), ['39','40','41','42','43']);
ok('default sizes follow the category (old names too)');

// 6. group names are readable
assert.strictEqual(autoGroupName('men', 'men'), "Men's Collection");
assert.ok(!/NEW_ARRIVALS|MEN$/.test(autoGroupName('new_arrivals', 'unisex')));
ok('automatic group names are readable');

// 7. every category + subcategory opens and finds the right product (shop filter logic, one product each)
const groups = FASHION_CATEGORIES.map((c) => ({
  id: 'g-' + c.id, name: c.name + ' group', category: c.id, gender: c.id === 'women' ? 'women' : 'men', defaultPrice: 100,
  items: EXPECTED[c.id].map((sub, i) => ({
    id: `${c.id}-${i}`, name: `Item ${sub}`, price: 100 + i, category: c.id, gender: c.id === 'women' ? 'women' : 'men',
    subcategory: sub, availableSizes: ['M'], imageUrl: '/x.png'
  }))
}));
let combos = 0;
for (const c of FASHION_CATEGORIES) {
  const inCat = groups.flatMap((gr) => gr.items.map((it) => ({ it, gr }))).filter(({ it, gr }) => itemCategoryId(it, gr) === c.id);
  assert.strictEqual(inCat.length, EXPECTED[c.id].length, c.id);
  for (const sub of EXPECTED[c.id]) {
    const hit = inCat.filter(({ it, gr }) => itemMatchesSubcategory(it, gr, sub));
    assert.strictEqual(hit.length, 1, `${c.id}/${sub}`);
    combos++;
  }
}
ok(`all ${combos} category/subcategory combinations select exactly their products`);

// 8. chatbot understands the new categories and old words
const shop: any = { settings: {}, groups: [
  { id: 'a', name: "Men's Collection", category: 'men', gender: 'men', items: [
    { id: 'm1', name: 'Slim Jeans', price: 2000, category: 'men', gender: 'men', subcategory: 'Jeans' },
    { id: 'm2', name: 'Plain Tee', price: 900, category: 'shirt', gender: 'men' } ] },
  { id: 'b', name: 'Footwear', category: 'footwear', gender: 'men', items: [{ id: 'f1', name: 'Runner', price: 3000, category: 'footwear', gender: 'men', subcategory: 'Sports Shoes' }] },
  { id: 'c', name: 'Old shoes', category: 'shoes', gender: 'men', items: [{ id: 'f2', name: 'Old Kicks', price: 2500, category: 'shoes', gender: 'men' }] },
  { id: 'd', name: 'Acc', category: 'accessories', gender: 'unisex', items: [{ id: 'x1', name: 'Steel Watch', price: 5000, category: 'accessories', gender: 'unisex', subcategory: 'Watches' }] }
] };
const ids = (r: any) => (r.cards || []).map((c: any) => c.id).sort();
assert.deepStrictEqual(ids(searchProducts(shop, { category: 'footwear' })), ['f1', 'f2']);
assert.deepStrictEqual(ids(searchProducts(shop, { category: 'shoes' })), ['f1', 'f2']);
assert.deepStrictEqual(ids(searchProducts(shop, { query: 'juta' })), ['f1', 'f2']);
assert.deepStrictEqual(ids(searchProducts(shop, { category: 'accessories' })), ['x1']);
assert.deepStrictEqual(ids(searchProducts(shop, { category: 'Watches' })), ['x1']);
assert.deepStrictEqual(ids(searchProducts(shop, { category: 'shirt' })), ['m2']);
assert.deepStrictEqual(ids(searchProducts(shop, { category: 'pants' })), ['m1']);
assert.strictEqual(searchProducts(shop, { category: 'footwear' }).cards![0].category, 'footwear');
ok('chatbot search understands the 7 categories, subcategories and old words');

console.log(`\nAll ${n} category checks passed.`);
