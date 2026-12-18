import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  IMAGE_OPTIMIZER_DEFAULTS,
  computeResizeDimensions,
  estimateDataUrlBytes,
  shouldOptimizeDataUrl,
} from '../src/utils/imageOptimizer';

// 1. Resize math
{
  const portrait = computeResizeDimensions(3000, 4000, IMAGE_OPTIMIZER_DEFAULTS.maxProductDim);
  assert.equal(portrait.resized, true);
  assert.equal(portrait.height, 1000);
  assert.equal(portrait.width, 750);

  const landscape = computeResizeDimensions(4000, 2000, IMAGE_OPTIMIZER_DEFAULTS.maxProductDim);
  assert.equal(landscape.resized, true);
  assert.equal(landscape.width, 1000);
  assert.equal(landscape.height, 500);

  const exact = computeResizeDimensions(1000, 1000, IMAGE_OPTIMIZER_DEFAULTS.maxProductDim);
  assert.equal(exact.resized, false);
  assert.equal(exact.width, 1000);
  assert.equal(exact.height, 1000);

  const small = computeResizeDimensions(640, 640, IMAGE_OPTIMIZER_DEFAULTS.maxProductDim);
  assert.equal(small.resized, false);
  assert.equal(small.width, 640);
  assert.equal(small.height, 640);
}

// 2. Byte size estimation
{
  const makeFakeBase64 = (prefix: string, targetBytes: number) => {
    const b64Len = Math.ceil((targetBytes * 4) / 3);
    return `${prefix}${'A'.repeat(b64Len)}`;
  };

  const lightWebp = makeFakeBase64('data:image/webp;base64,', 80 * 1024);
  assert.ok(Math.abs(estimateDataUrlBytes(lightWebp) - 80 * 1024) <= 4);
  assert.equal(
    shouldOptimizeDataUrl(lightWebp, { width: 1000, height: 1000, requireSquare: true }),
    false,
    'Light 1000x1000 WebP should not require re-encoding'
  );

  const heavyJpeg = makeFakeBase64('data:image/jpeg;base64,', 350 * 1024);
  assert.equal(
    shouldOptimizeDataUrl(heavyJpeg),
    true,
    'Heavy JPEG (>160KB) should trigger optimization'
  );

  const heavyPng = makeFakeBase64('data:image/png;base64,', 60 * 1024);
  assert.equal(
    shouldOptimizeDataUrl(heavyPng, { width: 800, height: 800, requireSquare: true }),
    true,
    'Raw PNG >24KB should convert/compress for storefront speed'
  );

  const oversizedDims = makeFakeBase64('data:image/webp;base64,', 50 * 1024);
  assert.equal(
    shouldOptimizeDataUrl(oversizedDims, { width: 2400, height: 2400, requireSquare: true }),
    true,
    'Images wider/taller than 1000px must still resize'
  );

  const nonSquare = makeFakeBase64('data:image/jpeg;base64,', 50 * 1024);
  assert.equal(
    shouldOptimizeDataUrl(nonSquare, { width: 800, height: 600, requireSquare: true }),
    true,
    'Non-square product image must be squared when requireSquare is true'
  );

  assert.equal(
    shouldOptimizeDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='),
    false,
    'SVG vectors must never be rasterized'
  );
  assert.equal(
    shouldOptimizeDataUrl('https://cdn.example.com/shirt.webp'),
    false,
    'External URLs should be left untouched'
  );
}

// 3. Structural wiring checks across squareImage.ts, image.ts, and StoreContext.tsx
{
  const sqSrc = fs.readFileSync('src/utils/squareImage.ts', 'utf8');
  assert.ok(sqSrc.includes('drawSteppedToCanvas'), 'squareImage must use stepped downsampling');
  assert.ok(sqSrc.includes('encodeCanvasAdaptive'), 'squareImage must use adaptive format encoding');

  const imgSrc = fs.readFileSync('src/utils/image.ts', 'utf8');
  assert.ok(imgSrc.includes('optimizeReplacedImageDataUrl'), 'image.ts must export/use optimizeReplacedImageDataUrl');
  assert.ok(imgSrc.includes('encodeCanvasAdaptive'), 'image.ts must use adaptive canvas encoding');

  const ctxSrc = fs.readFileSync('src/context/StoreContext.tsx', 'utf8') + '\n' + fs.readFileSync('src/context/storeCatalogActions.ts', 'utf8');
  assert.ok(
    ctxSrc.includes('optimizeReplacedProductImagesInBackground'),
    'StoreContext must define automated background optimizer for replaced images'
  );
  assert.ok(
    ctxSrc.includes('optimizeReplacedProductImagesInBackground(productId, [newImageUrl])'),
    'replaceProductImage must invoke automated image optimization'
  );
  assert.ok(
    ctxSrc.includes('optimizeReplacedProductImagesInBackground(productId, [newBackUrl])'),
    'replaceProductBack must invoke automated image optimization'
  );
  assert.ok(
    ctxSrc.includes('optimizeReplacedProductImagesInBackground(itemId, candidateUrls)'),
    'updateItem must invoke automated image optimization for replaced item photos'
  );
}

console.log('test_image_optimizer: PASS');
