// Builds a ready-to-restore sample catalogue: for each of the 7 shop categories,
// 150 products = 100 single products + 10 groups of 5 products.
//
//   npx tsx scripts/generate-sample-catalog.ts [existing-backup.json] [output.json]
//
// If an existing backup is given, ALL its groups/products are kept untouched and the new
// products are added after them. The output is a normal "Download JSON" backup file, so it is
// loaded with Owner → Restore Products from Backup File. Photos are generated illustrations
// (coloured SVG pictures) that the owner can replace with real photos later.
import fs from 'fs';
import { catalogChecksum, countProducts, BACKUP_FORMAT_VERSION } from '../src/utils/shopBackup';
import type { ProductGroup, ProductItem } from '../src/types/store';

const SINGLES_PER_CATEGORY = 100;
const GROUPS_PER_CATEGORY = 10;
const ITEMS_PER_GROUP = 5;

// ── deterministic random so the same file can be rebuilt ────────────────────
let seed = 20261103;
const rnd = () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = <T,>(a: T[]): T => a[Math.floor(rnd() * a.length)];
const between = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const shuffle = <T,>(a: T[]): T[] => { const r = [...a]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };

const usedTokens = new Set<string>();
const token = () => {
  for (;;) {
    const t = `${between(100000, 999999)}${String.fromCharCode(65 + between(0, 25))}`;
    if (!usedTokens.has(t)) { usedTokens.add(t); return t; }
  }
};

// ── pictures ────────────────────────────────────────────────────────────────
type Shape = 'shirt' | 'dress' | 'pants' | 'shoe' | 'cap' | 'bag' | 'watch' | 'glasses' | 'set' | 'sock';
const COLORS: [string, string, string][] = [ // name, body, background
  ['Black', '#1f2937', '#e5e7eb'], ['White', '#f9fafb', '#9ca3af'], ['Navy', '#1e3a8a', '#dbeafe'],
  ['Maroon', '#7f1d1d', '#fee2e2'], ['Olive', '#4d5d2a', '#ecfccb'], ['Grey', '#6b7280', '#f3f4f6'],
  ['Sky Blue', '#38bdf8', '#e0f2fe'], ['Mustard', '#ca8a04', '#fef9c3'], ['Teal', '#0f766e', '#ccfbf1'],
  ['Red', '#dc2626', '#fee2e2'], ['Pink', '#ec4899', '#fce7f3'], ['Purple', '#7c3aed', '#ede9fe'],
  ['Beige', '#d6c3a1', '#faf5eb'], ['Brown', '#78350f', '#fde8d0'], ['Green', '#16a34a', '#dcfce7'],
  ['Orange', '#ea580c', '#ffedd5']
];
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const SHAPES: Record<Shape, (f: string, b: string) => string> = {
  shirt: (f) => `<path d="M22 12L12 20H4L9 40H15V74H65V40H71L76 20H68L58 12C54 17 26 17 22 12Z" fill="${f}" stroke="#0003" stroke-width="1.5" stroke-linejoin="round"/>`,
  dress: (f) => `<path d="M28 10L22 24L12 36H26L20 76H62L56 36H70L60 24L54 10C48 16 34 16 28 10Z" fill="${f}" stroke="#0003" stroke-width="1.5" stroke-linejoin="round"/>`,
  pants: (f) => `<path d="M20 10H62L66 42L60 76H47L41 44L35 76H22L16 42Z" fill="${f}" stroke="#0003" stroke-width="1.5" stroke-linejoin="round"/>`,
  shoe: (f, b) => `<path d="M8 56L16 32H30L38 42H58C68 42 74 50 74 56V62H8Z" fill="${f}" stroke="#0003" stroke-width="1.5" stroke-linejoin="round"/><path d="M8 60H74" stroke="${b}" stroke-width="3"/>`,
  cap: (f, b) => `<path d="M16 48C16 24 66 24 66 48H76C76 54 66 56 56 56H26C16 56 6 54 6 48Z" fill="${f}" stroke="#0003" stroke-width="1.5"/><circle cx="41" cy="27" r="3.5" fill="${b}"/>`,
  bag: (f, b) => `<path d="M28 30V24C28 14 54 14 54 24V30" fill="none" stroke="${f}" stroke-width="5"/><rect x="14" y="30" width="54" height="44" rx="6" fill="${f}" stroke="#0003" stroke-width="1.5"/><rect x="34" y="46" width="14" height="8" rx="2" fill="${b}"/>`,
  watch: (f, b) => `<rect x="32" y="6" width="18" height="70" rx="6" fill="${f}" opacity=".75"/><circle cx="41" cy="41" r="22" fill="${f}" stroke="#0003" stroke-width="1.5"/><circle cx="41" cy="41" r="17" fill="${b}"/><path d="M41 41V29M41 41L50 46" stroke="${f}" stroke-width="2.5" stroke-linecap="round"/>`,
  glasses: (f, b) => `<circle cx="24" cy="44" r="14" fill="${f}" stroke="#0003" stroke-width="1.5"/><circle cx="58" cy="44" r="14" fill="${f}" stroke="#0003" stroke-width="1.5"/><path d="M38 42Q41 38 44 42M10 40L4 34M72 40L78 34" stroke="${f}" stroke-width="3" fill="none"/><circle cx="20" cy="40" r="4" fill="${b}" opacity=".6"/>`,
  set: (f, b) => `<path d="M14 10L8 16H3L7 32H11V48H35V32H39L43 16H38L32 10C29 14 17 14 14 10Z" fill="${f}" stroke="#0003" stroke-width="1.2"/><path d="M46 38H72L74 56L70 78H61L59 60L57 78H48L44 56Z" fill="${b === '#fff' ? f : '#0008'}" stroke="#0003" stroke-width="1.2"/>`,
  sock: (f) => `<path d="M28 8H50V46C50 54 62 58 68 64C68 74 60 78 50 78C38 78 26 68 26 54V8Z" fill="${f}" stroke="#0003" stroke-width="1.5"/>`
};
const photo = (shape: Shape, colorIdx: number, label: string): string => {
  const [, body, bg] = COLORS[colorIdx % COLORS.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 82 100"><rect width="82" height="100" fill="${bg}"/><g transform="translate(0 4)">${SHAPES[shape](body, bg)}</g><text x="41" y="94" font-family="Arial,sans-serif" font-size="6.5" text-anchor="middle" fill="#374151">${esc(label.slice(0, 30))}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
};

// ── catalogue design ────────────────────────────────────────────────────────
type Gender = 'men' | 'women' | 'unisex';
interface Kind { sub: string; shape: Shape; gender: Gender; nouns: string[]; price: [number, number]; sizes: 'cloth' | 'shoe' | 'free' | 'kids'; desc: string }
const CLOTH = ['S', 'M', 'L', 'XL', 'XXL'];
const SHOE = ['38', '39', '40', '41', '42', '43', '44'];
const KIDS = ['2-3Y', '4-5Y', '6-7Y', '8-9Y', '10-11Y'];
const STYLE = ['Classic', 'Urban', 'Everest', 'Himalayan', 'Kathmandu', 'Pokhara', 'Royal', 'Daily', 'Premium', 'Smart', 'Trendy', 'Comfort', 'Elite', 'Fresh', 'Street', 'Heritage', 'Modern', 'Cozy', 'Lite', 'Pro'];

const KINDS: Record<string, Kind[]> = {
  men: [
    { sub: 'T-Shirts', shape: 'shirt', gender: 'men', nouns: ['Cotton T-Shirt', 'Round Neck Tee', 'Graphic Tee'], price: [499, 1199], sizes: 'cloth', desc: 'Soft breathable cotton, regular fit.' },
    { sub: 'Shirts', shape: 'shirt', gender: 'men', nouns: ['Casual Shirt', 'Formal Shirt', 'Checked Shirt'], price: [899, 2199], sizes: 'cloth', desc: 'Smart full-sleeve shirt for office and outings.' },
    { sub: 'Jeans', shape: 'pants', gender: 'men', nouns: ['Slim Fit Jeans', 'Straight Jeans', 'Stretch Denim'], price: [1499, 3299], sizes: 'cloth', desc: 'Durable stretch denim with a clean fit.' },
    { sub: 'Hoodies', shape: 'shirt', gender: 'men', nouns: ['Fleece Hoodie', 'Zip Hoodie', 'Pullover Hoodie'], price: [1599, 3499], sizes: 'cloth', desc: 'Warm fleece lining for cold Nepal mornings.' },
    { sub: 'Jackets', shape: 'shirt', gender: 'men', nouns: ['Puffer Jacket', 'Windcheater', 'Bomber Jacket'], price: [2499, 5999], sizes: 'cloth', desc: 'Light but warm jacket for hills and city.' },
    { sub: 'Joggers', shape: 'pants', gender: 'men', nouns: ['Jogger Pants', 'Track Pants', 'Sweatpants'], price: [799, 1799], sizes: 'cloth', desc: 'Elastic waist joggers, easy all-day wear.' },
    { sub: 'Cargo Pants', shape: 'pants', gender: 'men', nouns: ['Cargo Pants', 'Utility Pants'], price: [1299, 2799], sizes: 'cloth', desc: 'Multi-pocket cargo with relaxed fit.' }
  ],
  women: [
    { sub: 'Kurtis', shape: 'dress', gender: 'women', nouns: ['Printed Kurti', 'Cotton Kurti', 'Straight Kurti'], price: [799, 2199], sizes: 'cloth', desc: 'Light cotton kurti with elegant print.' },
    { sub: 'Sarees', shape: 'dress', gender: 'women', nouns: ['Silk Saree', 'Cotton Saree', 'Festive Saree'], price: [1999, 7999], sizes: 'free', desc: 'Beautiful saree for festivals and weddings.' },
    { sub: 'Dresses', shape: 'dress', gender: 'women', nouns: ['Summer Dress', 'Floral Dress', 'Midi Dress'], price: [1299, 3499], sizes: 'cloth', desc: 'Flowing dress that looks great anywhere.' },
    { sub: 'Tops', shape: 'shirt', gender: 'women', nouns: ['Casual Top', 'Crop Top', 'Ruffle Top'], price: [599, 1499], sizes: 'cloth', desc: 'Stylish everyday top.' },
    { sub: 'Jeans', shape: 'pants', gender: 'women', nouns: ['High Waist Jeans', 'Skinny Jeans', 'Wide Leg Jeans'], price: [1499, 3199], sizes: 'cloth', desc: 'Comfortable stretch denim.' },
    { sub: 'Leggings', shape: 'pants', gender: 'women', nouns: ['Stretch Leggings', 'Cotton Leggings'], price: [399, 999], sizes: 'cloth', desc: 'Soft, stretchy and long lasting.' },
    { sub: 'Salwar Suits', shape: 'dress', gender: 'women', nouns: ['Salwar Suit Set', 'Embroidered Suit'], price: [1999, 5499], sizes: 'cloth', desc: 'Complete 3-piece suit set.' },
    { sub: 'Sweaters', shape: 'shirt', gender: 'women', nouns: ['Woollen Sweater', 'Knit Cardigan'], price: [1299, 3299], sizes: 'cloth', desc: 'Warm knit for winter.' }
  ],
  kids: [
    { sub: "Boys' Clothing", shape: 'shirt', gender: 'men', nouns: ['Boys Cotton Tee', 'Boys Hoodie', 'Boys Shirt'], price: [399, 1299], sizes: 'kids', desc: 'Soft and tough for active boys.' },
    { sub: "Girls' Clothing", shape: 'dress', gender: 'women', nouns: ['Girls Frock', 'Girls Top', 'Party Dress'], price: [499, 1599], sizes: 'kids', desc: 'Pretty and comfortable for girls.' },
    { sub: 'School Uniforms', shape: 'shirt', gender: 'unisex', nouns: ['School Shirt', 'School Tie Set'], price: [499, 1199], sizes: 'kids', desc: 'Neat school uniform that lasts the year.' },
    { sub: 'Baby Clothes', shape: 'set', gender: 'unisex', nouns: ['Baby Romper', 'Baby Set'], price: [349, 999], sizes: 'kids', desc: 'Gentle on baby skin.' },
    { sub: 'Pants', shape: 'pants', gender: 'unisex', nouns: ['Kids Pants', 'Kids Joggers', 'Kids Jeans'], price: [499, 1399], sizes: 'kids', desc: 'Flexible waist, easy to play in.' },
    { sub: "Kids' Sets", shape: 'set', gender: 'unisex', nouns: ['Kids Tee & Shorts Set', 'Kids Tracksuit'], price: [699, 1799], sizes: 'kids', desc: 'Matching set for kids.' }
  ],
  footwear: [
    { sub: 'Sneakers', shape: 'shoe', gender: 'unisex', nouns: ['Sneakers', 'Canvas Sneakers', 'Running Sneakers'], price: [1499, 4499], sizes: 'shoe', desc: 'Cushioned sole, all-day comfort.' },
    { sub: 'Sports Shoes', shape: 'shoe', gender: 'men', nouns: ['Running Shoes', 'Training Shoes'], price: [1999, 4999], sizes: 'shoe', desc: 'Lightweight shoes with strong grip.' },
    { sub: 'Formal Shoes', shape: 'shoe', gender: 'men', nouns: ['Leather Formal Shoes', 'Oxford Shoes'], price: [2299, 5499], sizes: 'shoe', desc: 'Polished look for office and events.' },
    { sub: 'Sandals', shape: 'shoe', gender: 'unisex', nouns: ['Strap Sandals', 'Comfort Sandals'], price: [599, 1799], sizes: 'shoe', desc: 'Breathable sandals for daily use.' },
    { sub: 'Slippers', shape: 'shoe', gender: 'unisex', nouns: ['Soft Slippers', 'Flip Flops'], price: [249, 799], sizes: 'shoe', desc: 'Light and easy to wear.' },
    { sub: 'Heels', shape: 'shoe', gender: 'women', nouns: ['Block Heels', 'Party Heels'], price: [1299, 3299], sizes: 'shoe', desc: 'Stable heel with cushioned insole.' },
    { sub: 'Boots', shape: 'shoe', gender: 'unisex', nouns: ['Trekking Boots', 'Ankle Boots'], price: [2499, 6499], sizes: 'shoe', desc: 'Sturdy boots for Nepal trails.' }
  ],
  accessories: [
    { sub: 'Watches', shape: 'watch', gender: 'men', nouns: ['Analog Watch', 'Sports Watch', 'Digital Watch'], price: [899, 4499], sizes: 'free', desc: 'Reliable watch with a clean dial.' },
    { sub: 'Sunglasses', shape: 'glasses', gender: 'unisex', nouns: ['Aviator Sunglasses', 'Round Sunglasses'], price: [499, 1999], sizes: 'free', desc: 'UV-protected lenses.' },
    { sub: 'Caps', shape: 'cap', gender: 'unisex', nouns: ['Baseball Cap', 'Snapback Cap'], price: [299, 899], sizes: 'free', desc: 'Adjustable fit, all-day comfort.' },
    { sub: 'Bags', shape: 'bag', gender: 'unisex', nouns: ['Shoulder Bag', 'Tote Bag', 'Sling Bag'], price: [799, 2499], sizes: 'free', desc: 'Roomy bag with strong zips.' },
    { sub: 'Backpacks', shape: 'bag', gender: 'unisex', nouns: ['College Backpack', 'Travel Backpack'], price: [1199, 3499], sizes: 'free', desc: 'Padded straps and many pockets.' },
    { sub: 'Socks', shape: 'sock', gender: 'unisex', nouns: ['Cotton Socks 3-Pack', 'Sports Socks'], price: [199, 599], sizes: 'free', desc: 'Soft cotton blend.' },
    { sub: 'Wallets', shape: 'bag', gender: 'men', nouns: ['Leather Wallet', 'Card Holder'], price: [499, 1799], sizes: 'free', desc: 'Slim wallet with card slots.' }
  ],
  bundles: [
    { sub: "Men's Outfit Sets", shape: 'set', gender: 'men', nouns: ['Shirt & Pant Combo', 'Casual Outfit Set'], price: [1999, 4499], sizes: 'cloth', desc: 'Matching top and bottom, ready to wear.' },
    { sub: "Women's Outfit Sets", shape: 'set', gender: 'women', nouns: ['Kurti & Pant Set', 'Co-ord Set'], price: [1999, 4999], sizes: 'cloth', desc: 'Coordinated outfit in one set.' },
    { sub: 'Tracksuit Sets', shape: 'set', gender: 'unisex', nouns: ['Tracksuit Set', 'Hoodie & Jogger Set'], price: [2299, 4999], sizes: 'cloth', desc: 'Matching hoodie and joggers.' },
    { sub: 'Couple Sets', shape: 'set', gender: 'unisex', nouns: ['Couple Tee Set', 'Couple Outfit Pair'], price: [1599, 3999], sizes: 'cloth', desc: 'Matching pair for two.' },
    { sub: 'Traditional Wear Sets', shape: 'set', gender: 'unisex', nouns: ['Daura Suruwal Set', 'Festive Traditional Set'], price: [2999, 8999], sizes: 'cloth', desc: 'Traditional set for Dashain, Tihar and weddings.' },
    { sub: "Kids' Outfit Sets", shape: 'set', gender: 'unisex', nouns: ['Kids Party Set', 'Kids Daily Set'], price: [999, 2499], sizes: 'kids', desc: 'Cute matching set for kids.' }
  ],
  new_arrivals: [] // filled below from the others
};
KINDS.new_arrivals = [
  ...KINDS.men.slice(0, 3), ...KINDS.women.slice(0, 3), ...KINDS.footwear.slice(0, 2), ...KINDS.accessories.slice(0, 3), ...KINDS.kids.slice(0, 1), ...KINDS.bundles.slice(0, 1)
].map((k) => ({ ...k }));

const CATEGORY_LABEL: Record<string, string> = { men: 'Men', women: 'Women', kids: 'Kids', footwear: 'Footwear', accessories: 'Accessories', bundles: 'Bundles', new_arrivals: 'New Arrivals' };
const GENDER_LABEL: Record<Gender, string> = { men: "Men's", women: "Women's", unisex: 'Unisex' };

const sizesFor = (k: Kind) => (k.sizes === 'shoe' ? SHOE : k.sizes === 'kids' ? KIDS : k.sizes === 'free' ? ['Free Size'] : CLOTH);
const roundPrice = (n: number) => Math.max(199, Math.round(n / 50) * 50 - 1);
const priceFor = (k: Kind) => roundPrice(k.price[0] + rnd() * (k.price[1] - k.price[0]));
const subsetSizes = (all: string[]) => {
  if (all.length === 1) return all;
  const keep = all.filter(() => rnd() > 0.2);
  return keep.length >= 2 ? keep : all;
};

const NOW = Date.now();
const createdAt = (cat: string) => new Date(NOW - Math.floor(rnd() * (cat === 'new_arrivals' ? 10 : 90) * 86400000)).toISOString();

let counter = 0;
const stamp = NOW;

const buildCategory = (cat: string, existingIds: Set<string>): ProductGroup[] => {
  const kinds = KINDS[cat];
  const out = new Map<string, ProductGroup>();
  const used = new Set<string>(); // names already used in this category

  // 100 singles → one bucket group per gender, exactly as the Add Product screen does it
  for (let n = 0; n < SINGLES_PER_CATEGORY; n++) {
    const k = kinds[n % kinds.length];
    let name = '';
    for (let tries = 0; tries < 50; tries++) {
      const color = pick(COLORS)[0];
      name = `${pick(STYLE)} ${pick(k.nouns)} – ${color}`;
      if (!used.has(name)) break;
    }
    used.add(name);
    const colorIdx = Math.max(0, COLORS.findIndex((c) => name.endsWith(c[0])));
    const gid = `single-${stamp}-${cat}-${n}`;
    const bucketId = `grp-${cat}-${k.gender}`;
    let bucket = out.get(bucketId);
    if (!bucket) {
      bucket = { id: bucketId, name: `${GENDER_LABEL[k.gender]} ${CATEGORY_LABEL[cat]}`, category: cat, gender: k.gender, defaultPrice: 999, items: [] };
      out.set(bucketId, bucket);
    }
    const img = photo(k.shape, colorIdx, name.split(' – ')[0]);
    bucket.items.push({
      id: `item-${stamp}-${cat}-s${n}`, groupId: gid, name, price: priceFor(k), imageUrl: img, images: [img],
      category: cat, subcategory: k.sub, gender: k.gender, availableSizes: subsetSizes(sizesFor(k)),
      description: k.desc, token: token(), createdAt: createdAt(cat), needsGenderReview: false
    } as ProductItem);
  }

  // 10 real groups × 5 items (same design in 5 colours / variants)
  for (let g = 0; g < GROUPS_PER_CATEGORY; g++) {
    const k = kinds[g % kinds.length];
    let base = '';
    for (let tries = 0; tries < 50; tries++) { base = `${pick(STYLE)} ${pick(k.nouns)}`; if (!used.has(base)) break; }
    used.add(base);
    const id = `grp-${stamp}-${cat}-g${g}`;
    const basePrice = priceFor(k);
    const colors = shuffle(COLORS.map((_, i) => i)).slice(0, ITEMS_PER_GROUP);
    const group: ProductGroup = {
      id, name: `${base} Collection`, category: cat, subcategory: k.sub, gender: k.gender, defaultPrice: basePrice, items: []
    };
    colors.forEach((ci, i) => {
      const img = photo(k.shape, ci, base);
      group.items.push({
        id: `item-${stamp}-${cat}-g${g}-${i}`, groupId: id, name: `${base} – ${COLORS[ci][0]}`,
        price: Math.max(199, basePrice + (i % 3 === 0 ? 0 : (i - 2) * 50)), imageUrl: img, images: [img],
        category: cat, subcategory: k.sub, gender: k.gender, availableSizes: sizesFor(k), description: k.desc,
        token: token(), createdAt: createdAt(cat), needsGenderReview: false
      } as ProductItem);
    });
    out.set(id, group);
  }
  counter += 1;
  // make sure ids never clash with products the shop already has
  for (const gr of out.values()) { if (existingIds.has(gr.id)) throw new Error(`id clash ${gr.id}`); }
  return [...out.values()];
};

// ── main ────────────────────────────────────────────────────────────────────
const [, , inFile, outFile = 'sample-catalog-1050.json'] = process.argv;
let existing: ProductGroup[] = [];
let shopName = 'Nepal Fashion Shop';
if (inFile && fs.existsSync(inFile)) {
  const d = JSON.parse(fs.readFileSync(inFile, 'utf8'));
  existing = d.records?.publishedGroups ?? d.records?.groups ?? [];
  shopName = d.shopName || shopName;
}
const existingIds = new Set<string>();
existing.forEach((g) => { existingIds.add(g.id); g.items.forEach((i) => { existingIds.add(i.id); if (i.token) usedTokens.add(i.token); }); });

const added: ProductGroup[] = [];
for (const cat of ['new_arrivals', 'men', 'women', 'kids', 'footwear', 'accessories', 'bundles']) added.push(...buildCategory(cat, existingIds));

const groups = [...existing, ...added];
const photosEmbedded = groups.reduce((n, g) => n + g.items.filter((i) => i.imageUrl).length, 0);
const file = {
  app: 'nepal-fashion-shop',
  formatVersion: BACKUP_FORMAT_VERSION,
  exportedAt: new Date().toISOString(),
  shopName,
  metadata: { note: 'Sample catalogue: 150 products per category (100 single + 10 groups of 5). Photos are generated illustrations.' },
  records: { groups, orders: [], currentCustomer: null, savedCustomers: [], settings: {} },
  integrity: { groups: groups.length, products: countProducts(groups), checksum: catalogChecksum(groups), photosEmbedded, photosMissing: 0 }
};
fs.writeFileSync(outFile, JSON.stringify(file));
const perCat: Record<string, { singles: number; grouped: number }> = {};
for (const g of added) {
  const c = (perCat[g.category] ||= { singles: 0, grouped: 0 });
  for (const it of g.items) (it.groupId.startsWith('single-') ? (c.singles++) : (c.grouped++));
}
console.log(perCat);
console.log(`kept ${existing.length} existing groups / ${countProducts(existing)} products; added ${countProducts(added)}; total ${countProducts(groups)} → ${outFile} (${(fs.statSync(outFile).size / 1e6).toFixed(1)} MB)`);
