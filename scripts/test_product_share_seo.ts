import assert from 'node:assert/strict';
import path from 'node:path';
import sharp from 'sharp';
import {
  slugifyProductName,
  assignProductSlugs,
  resolveProductSlug,
  productPathFor,
  findProductBySlugOrId,
  extractProductSlugFromPathname
} from '../src/utils/productSlug.ts';
import {
  collectProductImageCandidates,
  pickPrimaryProductImage,
  isGenericOrLogoImageUrl
} from '../src/utils/productImage.ts';
import {
  buildProductShareMeta,
  injectProductMetaIntoHtml,
  buildPublicProductPayload,
  resolveProductOgImageSource
} from '../src/server/productMeta.ts';
import { buildProductSharePayload } from '../src/utils/shareProduct.ts';

let passed = 0;
const check = (cond: boolean, label: string) => {
  if (!cond) {
    console.error(`FAIL ${label}`);
    process.exitCode = 1;
    throw new Error(`Assertion failed: ${label}`);
  }
  passed++;
  console.log(`ok   ${label}`);
};

// 1. Slug generation rules
check(slugifyProductName('Red Full Combo') === 'red-full-combo', 'Red Full Combo -> red-full-combo');
check(slugifyProductName("Premium Men's Jacket") === 'premium-mens-jacket', "Premium Men's Jacket -> premium-mens-jacket");
check(slugifyProductName('Black Oversized T-Shirt') === 'black-oversized-t-shirt', 'Black Oversized T-Shirt -> black-oversized-t-shirt');
check(slugifyProductName('  Red   Full -- Combo!!  ') === 'red-full-combo', 'strips extra spaces & punctuation without duplicate hyphens');
check(slugifyProductName('***---!!!') === 'product', 'falls back to "product" when only symbols remain');
check(slugifyProductName('रातो कुर्ता Set').includes('set'), 'handles non-English Unicode characters cleanly');
check(slugifyProductName('A'.repeat(150)).length <= 80, 'truncates overly long product names safely');
check(extractProductSlugFromPathname('/product/red-full-combo') === 'red-full-combo', 'extracts slug from /product/:slug');
check(extractProductSlugFromPathname('/owner/dashboard') === '', 'ignores non-product paths');

// 2. Collision handling, idempotency, rename history preservation & lookup
const g1 = [
  {
    id: 'grp-1',
    items: [
      { id: 'p1', name: 'Red Full Combo', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'p2', name: 'Red Full Combo', createdAt: '2026-01-02T00:00:00Z' },
      { id: 'p3', name: 'Red Full Combo', createdAt: '2026-01-03T00:00:00Z' },
      { id: 'p4', name: "Premium Men's Jacket", createdAt: '2026-01-04T00:00:00Z' }
    ]
  }
];
const assigned1 = assignProductSlugs(g1);
const items1 = assigned1.groups[0].items;
check(items1[0].slug === 'red-full-combo', 'first duplicate keeps base slug');
check(items1[1].slug === 'red-full-combo-2', 'second duplicate gets -2 suffix');
check(items1[2].slug === 'red-full-combo-3', 'third duplicate gets -3 suffix');
check(items1[3].slug === 'premium-mens-jacket', 'unique product keeps exact clean slug');

const assignedStable = assignProductSlugs(assigned1.groups);
check(assignedStable.changed === 0, 'assignProductSlugs is idempotent when names have not changed');

// Rename p1 and verify slugHistory preserves redirect compatibility
const renamedGroups = [
  {
    id: 'grp-1',
    items: [
      { ...items1[0], name: 'Crimson Full Combo' },
      items1[1],
      items1[2],
      items1[3]
    ]
  }
];
const reassigned = assignProductSlugs(renamedGroups);
const renamedItem = reassigned.groups[0].items[0];
check(renamedItem.slug === 'crimson-full-combo', 'renamed product gets new canonical slug');
check(Array.isArray(renamedItem.slugHistory) && renamedItem.slugHistory.includes('red-full-combo'), 'previous slug preserved in slugHistory');

const byHistory = findProductBySlugOrId(reassigned.groups, 'red-full-combo');
check(byHistory?.product.id === 'p1' && byHistory.matchedVia === 'history' && byHistory.canonicalSlug === 'crimson-full-combo', 'old renamed slug redirects cleanly via history');

const byLegacyId = findProductBySlugOrId(reassigned.groups, 'p4');
check(byLegacyId?.product.id === 'p4' && byLegacyId.matchedVia === 'id' && byLegacyId.canonicalSlug === 'premium-mens-jacket', 'legacy product ID lookup resolves canonical slug');

// 3. Image selection: prioritize primary/front image, fall back to secondary product images, NEVER use shop logo
check(isGenericOrLogoImageUrl('/assets/logo-192.png') === true, 'flags /assets/logo-192.png as generic logo');
check(isGenericOrLogoImageUrl('/assets/my-shop-logo.png', '/assets/my-shop-logo.png') === true, 'flags configured shop logo as generic');
check(isGenericOrLogoImageUrl('javascript:alert(1)') === true, 'rejects javascript: URL');

const validShaImg = '/api/img/' + 'a'.repeat(40) + '.jpg';
const imgProd = {
  id: 'img1',
  name: 'Silk Kurti',
  imageUrl: '/assets/shop-logo.png',
  images: ['/assets/shop-logo.png', validShaImg, '/api/img/' + 'b'.repeat(40) + '.jpg'],
  backImages: ['/api/img/' + 'c'.repeat(40) + '.jpg']
};
const picked = pickPrimaryProductImage(imgProd, { shopLogoUrl: '/assets/shop-logo.png' });
check(picked === validShaImg, 'skips shop logo and selects actual product image');

const onlyLogoProd = {
  id: 'img2',
  name: 'Logo Only',
  imageUrl: '/assets/logo-192.png',
  images: ['/assets/product-fallback.svg']
};
check(collectProductImageCandidates(onlyLogoProd, { shopLogoUrl: '/assets/logo-192.png' }).length === 0, 'never falls back to shop logo or fallback svg');

// 4. Server OG metadata, JSON-LD, XSS escaping, and no internal code exposure
const baseHtml = `<!doctype html>
<html>
  <head>
    <title>Shop Home</title>
    <meta name="description" content="Generic store description" />
    <meta property="og:title" content="Shop Home" />
    <meta property="og:description" content="Generic OG description" />
    <meta property="og:image" content="https://shop.example/assets/logo-192.png" />
  </head>
  <body><div id="root"></div></body>
</html>`;

const testGroup = { id: 'grp-1', category: 'men', gender: 'men' };
const meta = buildProductShareMeta({
  product: {
    id: 'p-xss',
    code: 'SECRET-OWNER-CODE-99',
    name: 'Red "Full" Combo <script>alert(1)</script>',
    description: 'Two piece winter set with soft lining.',
    price: 5600,
    salePercent: 10,
    imageUrl: validShaImg,
    slug: 'red-full-combo'
  },
  group: testGroup,
  canonicalSlug: 'red-full-combo',
  settings: {
    shopName: 'Trend Wear',
    logoUrl: '/assets/shop-logo.png',
    salePercent: 0
  },
  origin: 'https://shop.example',
  imgDir: '/app/applet/data/images',
  publicDir: '/app/applet/public'
});

check(meta.canonicalUrl === 'https://shop.example/product/red-full-combo', 'canonicalUrl uses clean /product/<slug>');
check(meta.imageUrl === 'https://shop.example/api/og/product-image/red-full-combo.jpg', 'ogImageUrl uses public optimized product image route');

const injected = injectProductMetaIntoHtml(baseHtml, meta);
check(injected.includes('property="og:image" content="https://shop.example/api/og/product-image/red-full-combo.jpg"'), 'injects product-specific og:image');
check(injected.includes('name="twitter:image" content="https://shop.example/api/og/product-image/red-full-combo.jpg"'), 'injects twitter:image');
check(injected.includes('<link rel="canonical" href="https://shop.example/product/red-full-combo" />'), 'injects canonical URL');
check(!injected.includes('/assets/logo-192.png') && !injected.includes('/assets/shop-logo.png'), 'replaces generic shop logo with product image in OG HTML');
check(!injected.includes('<script>alert(1)</script>'), 'neutralizes raw script tag injection in meta and JSON-LD');
check(!injected.includes('SECRET-OWNER-CODE-99'), 'never exposes owner product code in metadata HTML');

// If a product has ONLY logo/fallback images, og:image must NOT inject shop logo
const metaNoImg = buildProductShareMeta({
  product: { ...onlyLogoProd, price: 1200, slug: 'logo-only' },
  group: testGroup,
  canonicalSlug: 'logo-only',
  settings: { shopName: 'Trend Wear', logoUrl: '/assets/logo-192.png' },
  origin: 'https://shop.example',
  imgDir: '/app/applet/data/images',
  publicDir: '/app/applet/public'
});
check(metaNoImg.imageUrl === '', 'never substitutes shop logo when product has no valid image');

const pubPayload = buildPublicProductPayload({
  product: {
    id: 'p1',
    code: 'INTERNAL-CODE-123',
    name: 'Red Full Combo',
    price: 5000,
    category: 'men',
    imageUrl: validShaImg,
    slug: 'red-full-combo'
  },
  group: testGroup,
  canonicalSlug: 'red-full-combo',
  settings: {
    logoUrl: '/assets/shop-logo.png',
    categorySale: { active: true, categoryIds: ['men'], discountPercent: 20 }
  }
});
check(!('code' in pubPayload), 'public product payload omits owner code');
check(pubPayload.effectivePrice === 4000 && pubPayload.onSale === true, 'computes effective sale price accurately');

// 5. SSRF and path-traversal guards in OG image resolver + sharp JPEG optimization
const validPngBuf = await sharp({
  create: { width: 120, height: 120, channels: 4, background: { r: 210, g: 30, b: 30, alpha: 1 } }
}).png().toBuffer();
const pngDataUri = `data:image/png;base64,${validPngBuf.toString('base64')}`;

const ogSrcLocal = await resolveProductOgImageSource([pngDataUri], {
  imgDir: '/app/applet/data/images',
  publicDir: '/app/applet/public'
});
check(ogSrcLocal?.kind === 'buffer' && Buffer.isBuffer(ogSrcLocal.buffer), 'decodes product data:image URI cleanly');
if (ogSrcLocal?.kind === 'buffer') {
  const outJpg = await sharp(ogSrcLocal.buffer)
    .rotate()
    .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 84, mozjpeg: true })
    .toBuffer();
  const jpgMeta = await sharp(outJpg).metadata();
  check(jpgMeta.format === 'jpeg' && jpgMeta.width === 120 && jpgMeta.height === 120, 'sharp optimizes OG preview image cleanly as JPEG');
}

check(
  (await resolveProductOgImageSource(['http://127.0.0.1:8080/secret'], {
    imgDir: '/app/applet/data/images',
    publicDir: '/app/applet/public'
  })) === null,
  'blocks loopback SSRF OG image URL'
);
check(
  (await resolveProductOgImageSource(['https://169.254.169.254/latest/meta-data'], {
    imgDir: '/app/applet/data/images',
    publicDir: '/app/applet/public'
  })) === null,
  'blocks link-local metadata SSRF OG image URL'
);
check(
  (await resolveProductOgImageSource(['/assets/../../server.ts'], {
    imgDir: path.resolve('/app/applet/data/images'),
    publicDir: path.resolve('/app/applet/public')
  })) === null,
  'blocks directory traversal out of assets folder'
);

// 6. Client share payload formatting
(globalThis as any).window = { location: { origin: 'https://shop.example' } };
const payload = buildProductSharePayload(
  { id: 'p1', name: 'Red Full Combo', description: 'Warm two-piece outfit', slug: 'red-full-combo' },
  5600,
  'Trend Wear',
  items1
);
check(payload.url === 'https://shop.example/product/red-full-combo', 'client payload builds canonical slug URL');
check(payload.text.includes('Red Full Combo — Rs. 5,600'), 'client payload formats headline concisely');
check(resolveProductSlug({ id: 'p2', name: 'Red Full Combo' }, items1) === 'red-full-combo-2', 'resolveProductSlug respects duplicate slug order');
check(productPathFor({ id: 'p1', name: 'Red Full Combo', slug: 'red-full-combo' }) === '/product/red-full-combo', 'productPathFor returns /product/<slug>');

assert.ok(passed >= 30);
console.log(`\n${passed} passed, 0 failed`);
