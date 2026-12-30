import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {
  publicProductShareUrl,
  productWhatsAppText,
  productWhatsAppLink,
  canShareProductImageFile,
  shareProductImageWithWhatsApp,
  openProductWhatsApp
} from '../src/utils/whatsapp';
import { buildBagWhatsAppLink } from '../src/utils/shoppingBag';

console.log('--- Testing WhatsApp Image Sharing & OG Link Upgrade ---');

// 1. publicProductShareUrl allows public HTTPS origins and blocks localhost / AI Studio private previews
const sampleProduct = {
  id: 'prod-123',
  slug: 'classic-black-hoodie',
  name: 'Classic Black Hoodie',
  code: '104A',
  category: 'hoodie',
  availableSizes: ['M', 'L'],
  imageUrl: '/api/img/hoodie.jpg'
};

const pubUrl = publicProductShareUrl(sampleProduct, 'https://trendwarenepal.com');
assert.equal(pubUrl, 'https://trendwarenepal.com/product/classic-black-hoodie', 'must emit canonical public HTTPS /product/<slug> URL');

assert.equal(publicProductShareUrl(sampleProduct, 'http://localhost:3000'), '', 'must block localhost');
assert.equal(publicProductShareUrl(sampleProduct, 'http://127.0.0.1:3000'), '', 'must block 127.0.0.1');
assert.equal(publicProductShareUrl(sampleProduct, 'https://ais-dev-abc123.run.app'), '', 'must block ais-dev preview');
assert.equal(publicProductShareUrl(sampleProduct, 'https://ais-pre-xyz789.run.app'), '', 'must block ais-pre preview');

// 2. productWhatsAppText preserves code, price, size, and uses canonical Link on public HTTPS origin
const origWindow = (globalThis as any).window;
try {
  (globalThis as any).window = { location: { origin: 'https://trendwarenepal.com' }, open: () => ({}) };
  const txt = productWhatsAppText({
    settings: { whatsapp: '+977-9800000000', shopName: 'Trend Ware Nepal' },
    product: sampleProduct,
    price: 2200,
    size: 'L',
    selectedImageUrl: '/api/img/hoodie.jpg'
  });
  assert.ok(txt.startsWith('Hello Trend Ware Nepal, I am Guest.'), 'guest message must start with I am Guest at top');
  assert.ok(txt.includes('Classic Black Hoodie'), 'must include product name');
  assert.ok(txt.includes('Price: Rs 2200 | Size: L'), 'must include price and size');
  assert.ok(txt.includes('```104A```'), 'must preserve monospace product code');
  assert.ok(txt.includes('Link: https://trendwarenepal.com/product/classic-black-hoodie'), 'must include canonical OG preview link');
  assert.ok(!txt.includes('Photo: '), 'must prefer canonical Link over raw Photo URL when available');

  const signedInTxt = productWhatsAppText({
    settings: { whatsapp: '+977-9800000000', shopName: 'Trend Ware Nepal' },
    product: sampleProduct,
    price: 2200,
    size: 'L',
    customerName: 'Bibek',
    selectedImageUrl: '/api/img/hoodie.jpg'
  });
  assert.ok(signedInTxt.startsWith('Hello Trend Ware Nepal, I am Bibek.'), 'signed-in message must start with I am <name> at top');

  const oosTxt = productWhatsAppText({
    settings: { whatsapp: '+977-9800000000', shopName: 'Trend Ware Nepal' },
    product: { ...sampleProduct, isOutOfStock: true },
    price: 2200,
    size: 'L',
    isOutOfStock: true
  });
  assert.ok(oosTxt.startsWith('Hi Trend Ware Nepal, I am Guest.'), 'out-of-stock guest message must start with I am Guest at top');
  assert.ok(oosTxt.includes('• *Link:* https://trendwarenepal.com/product/classic-black-hoodie'), 'out-of-stock message must include canonical OG preview link');
  assert.ok(oosTxt.includes('• *Product Code:* 104A'), 'out-of-stock message must include product code');

  const link = productWhatsAppLink({
    settings: { whatsapp: '+977-9800000000', shopName: 'Trend Ware Nepal' },
    product: sampleProduct,
    price: 2200,
    size: 'L'
  });
  assert.ok(link.startsWith('https://wa.me/9779800000000?text='), 'must target owner WhatsApp number directly');

  // Preview host must never leak into WhatsApp text
  (globalThis as any).window = { location: { origin: 'https://ais-dev-secret.run.app' }, open: () => ({}) };
  const previewTxt = productWhatsAppText({
    settings: { whatsapp: '+977-9800000000', shopName: 'Trend Ware Nepal' },
    product: sampleProduct,
    price: 2200,
    size: 'L',
    selectedImageUrl: '/api/img/hoodie.jpg'
  });
  assert.ok(!previewTxt.includes('ais-dev-secret'), 'must never leak private preview URL');
} finally {
  (globalThis as any).window = origWindow;
}

// 3. Gracefully falls back when Web Share Level 2 / Clipboard API are unavailable
(async () => {
  assert.equal(canShareProductImageFile(), false, 'Node environment should report unsupported');
  const shareRes = await shareProductImageWithWhatsApp({
    settings: { whatsapp: '+977-9800000000' },
    product: sampleProduct,
    price: 2200,
    size: 'L'
  });
  assert.equal(shareRes, 'unsupported', 'shareProductImageWithWhatsApp returns unsupported cleanly');

  const openRes = await openProductWhatsApp({
    settings: { whatsapp: '+977-9800000000' },
    product: sampleProduct,
    price: 2200,
    size: 'L'
  });
  assert.equal(openRes, 'opened_text', 'openProductWhatsApp falls back to opened_text without crashing');

  // 4. Verify Send Photo + WhatsAppPhotoToast consistency across all 5 product surfaces
  const read = (rel: string) => fs.readFileSync(path.resolve(rel), 'utf8');
  const catalogSrc = read('src/components/ProductCatalog.tsx');
  assert.ok(catalogSrc.includes('WhatsAppPhotoToast') && catalogSrc.includes('card-menu-send-photo-btn') && catalogSrc.includes('prewarmProductImage'), 'ProductCatalog must wire WhatsAppPhotoToast, card menu Send Photo, and prewarmProductImage');
  const pfvSrc = read('src/components/ProductFullViewModal.tsx');
  assert.ok(pfvSrc.includes('pfv-send-photo-btn') && pfvSrc.includes('sendOrSaveProductPhoto') && pfvSrc.includes('prewarmProductImage'), 'ProductFullViewModal must wire Send Photo and prewarmProductImage');
  const comboSrc = read('src/components/ComboDetailModal.tsx');
  assert.ok(comboSrc.includes('WhatsAppPhotoToast') && comboSrc.includes('combo-send-photo-btn') && comboSrc.includes('prewarmProductImage'), 'ComboDetailModal must wire WhatsAppPhotoToast, Send Photo, and prewarmProductImage');
  const favSrc = read('src/components/FavouriteProductOverlay.tsx');
  assert.ok(favSrc.includes('WhatsAppPhotoToast') && favSrc.includes('fav-send-photo-btn') && favSrc.includes('prewarmProductImage'), 'FavouriteProductOverlay must wire WhatsAppPhotoToast, Send Photo, and prewarmProductImage');
  const sharedSrc = read('src/components/SharedProductView.tsx');
  assert.ok(sharedSrc.includes('WhatsAppPhotoToast') && sharedSrc.includes('shared-product-send-photo-btn') && sharedSrc.includes('prewarmProductImage'), 'SharedProductView must wire WhatsAppPhotoToast, Send Photo, and prewarmProductImage');

  // 5. Verify Shopping Bag WhatsApp message lists product codes for all selected products
  const bagWaUrl = buildBagWhatsAppLink({
    settings: { whatsapp: '+977-9800000000', shopName: 'Trend Ware Nepal' },
    entries: [
      {
        key: 'k1',
        productId: 'prod-123',
        name: 'Classic Black Hoodie',
        imageUrl: '/api/img/hoodie.jpg',
        unitPrice: 2200,
        quantity: 1,
        selectedSize: 'L',
        addedAt: 1,
        liveProduct: { id: 'prod-123', name: 'Classic Black Hoodie', price: 2200, imageUrl: '/api/img/hoodie.jpg', code: '104A' },
        liveUnitPrice: 2200,
        liveOriginalPrice: 2200,
        onSale: false,
        percentOff: 0,
        isOutOfStock: false,
        isMissing: false,
        availableStock: 5,
        lineTotal: 2200
      },
      {
        key: 'k2',
        productId: 'prod-456',
        name: 'Red sport 10',
        imageUrl: '/api/img/red.jpg',
        unitPrice: 2000,
        quantity: 2,
        selectedSize: 'M',
        addedAt: 2,
        liveProduct: { id: 'prod-456', name: 'Red sport 10', price: 2000, imageUrl: '/api/img/red.jpg', code: '202B' },
        liveUnitPrice: 2000,
        liveOriginalPrice: 2000,
        onSale: false,
        percentOff: 0,
        isOutOfStock: false,
        isMissing: false,
        availableStock: 5,
        lineTotal: 4000
      }
    ],
    subtotal: 6200,
    deliveryFee: 100
  });
  const bagWaText = decodeURIComponent(bagWaUrl.split('?text=')[1] || '');
  assert.ok(bagWaText.startsWith('Hello Trend Ware Nepal, I am Guest.'), 'bag WhatsApp message without name must greet as Guest at top');
  assert.ok(bagWaText.includes('Classic Black Hoodie · Size: L · Code: 104A'), 'bag WhatsApp message must include first selected product code');
  assert.ok(bagWaText.includes('Red sport 10 · Size: M · Code: 202B'), 'bag WhatsApp message must include second selected product code');
  assert.ok(bagWaText.includes('Product Codes (2):\n```104A, 202B```'), 'bag WhatsApp message must include copyable summary list of selected product codes');

  const bagNamedUrl = buildBagWhatsAppLink({
    settings: { whatsapp: '+977-9800000000', shopName: 'Trend Ware Nepal' },
    entries: [],
    subtotal: 0,
    deliveryFee: 0,
    customerName: 'Aarav'
  });
  const bagNamedText = decodeURIComponent(bagNamedUrl.split('?text=')[1] || '');
  assert.ok(bagNamedText.startsWith('Hello Trend Ware Nepal, I am Aarav.'), 'bag WhatsApp message with customerName must greet with I am <name> at top');

  console.log('✅ All WhatsApp image sharing & cross-surface Send Photo assertions passed!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
