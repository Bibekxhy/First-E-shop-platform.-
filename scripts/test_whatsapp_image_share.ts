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
  assert.ok(txt.includes('Classic Black Hoodie'), 'must include product name');
  assert.ok(txt.includes('Price: Rs 2200 | Size: L'), 'must include price and size');
  assert.ok(txt.includes('```104A```'), 'must preserve monospace product code');
  assert.ok(txt.includes('Link: https://trendwarenepal.com/product/classic-black-hoodie'), 'must include canonical OG preview link');
  assert.ok(!txt.includes('Photo: '), 'must prefer canonical Link over raw Photo URL when available');

  const oosTxt = productWhatsAppText({
    settings: { whatsapp: '+977-9800000000', shopName: 'Trend Ware Nepal' },
    product: { ...sampleProduct, isOutOfStock: true },
    price: 2200,
    size: 'L',
    isOutOfStock: true
  });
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

  console.log('✅ All WhatsApp image sharing & cross-surface Send Photo assertions passed!');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
