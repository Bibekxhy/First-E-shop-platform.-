import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  centerHorizontalItem,
  computeCenteredHorizontalScrollLeft
} from '../src/utils/horizontalScrollCenter';

/**
 * Helper simulating a scrollable horizontal category bar at any viewport width,
 * scroll offset, item geometry, or browser zoom factor.
 */
function simulateStrip(opts: {
  containerWidth: number;
  containerLeft?: number;
  containerClientLeft?: number;
  itemWidths: number[];
  gap?: number;
  paddingLeft?: number;
  paddingRight?: number;
  initialScrollLeft?: number;
}) {
  const gap = opts.gap ?? 10;
  const paddingLeft = opts.paddingLeft ?? 4;
  const paddingRight = opts.paddingRight ?? 4;
  const containerLeft = opts.containerLeft ?? 16;
  const containerClientLeft = opts.containerClientLeft ?? 0;

  let cursor = paddingLeft;
  const itemLayouts = opts.itemWidths.map((w) => {
    const start = cursor;
    cursor += w + gap;
    return { start, width: w };
  });
  const scrollWidth = Math.max(
    opts.containerWidth,
    (opts.itemWidths.length > 0 ? cursor - gap : paddingLeft) + paddingRight
  );

  let currentScrollLeft = Math.max(0, Math.min(scrollWidth - opts.containerWidth, opts.initialScrollLeft ?? 0));

  const centerIndex = (index: number) => {
    const item = itemLayouts[index];
    assert.ok(item, `Item index ${index} out of bounds`);
    const itemRectLeft = containerLeft + containerClientLeft + item.start - currentScrollLeft;
    const res = computeCenteredHorizontalScrollLeft({
      currentScrollLeft,
      containerClientWidth: opts.containerWidth,
      containerScrollWidth: scrollWidth,
      containerLeft,
      containerClientLeft,
      itemLeft: itemRectLeft,
      itemWidth: item.width
    });
    currentScrollLeft = res.targetScrollLeft;
    const visualCenterOffset =
      (containerLeft + containerClientLeft + item.start - currentScrollLeft + item.width / 2) -
      (containerLeft + containerClientLeft + opts.containerWidth / 2);
    return { res, scrollLeft: currentScrollLeft, visualCenterOffset };
  };

  return { centerIndex, scrollWidth, maxScroll: Math.max(0, scrollWidth - opts.containerWidth), itemLayouts };
}

// 1. First item cannot scroll past left boundary (clamped to 0)
{
  const strip = simulateStrip({
    containerWidth: 360,
    itemWidths: [112, 112, 112, 112, 112, 112, 112],
    initialScrollLeft: 240
  });
  const first = strip.centerIndex(0);
  assert.equal(first.res.canScroll, true);
  assert.equal(first.scrollLeft, 0);
}

// 2. Last item cannot scroll past right boundary (clamped to maxScrollLeft)
{
  const strip = simulateStrip({
    containerWidth: 360,
    itemWidths: [112, 112, 112, 112, 112, 112, 112],
    initialScrollLeft: 0
  });
  const last = strip.centerIndex(6);
  assert.equal(last.res.canScroll, true);
  assert.equal(last.scrollLeft, strip.maxScroll);
}

// 3. Middle category is placed cleanly at the exact visual center regardless of starting position
{
  // From left (scrollLeft = 0)
  const fromLeft = simulateStrip({
    containerWidth: 360,
    itemWidths: [112, 112, 112, 112, 112, 112, 112],
    initialScrollLeft: 0
  });
  const mid1 = fromLeft.centerIndex(3);
  assert.ok(Math.abs(mid1.visualCenterOffset) < 0.01, `Expected middle item centered from left, offset=${mid1.visualCenterOffset}`);
  assert.ok(mid1.scrollLeft > 0 && mid1.scrollLeft < fromLeft.maxScroll);

  // From right (scrollLeft = maxScroll)
  const fromRight = simulateStrip({
    containerWidth: 360,
    itemWidths: [112, 112, 112, 112, 112, 112, 112],
    initialScrollLeft: 9999
  });
  const mid2 = fromRight.centerIndex(3);
  assert.ok(Math.abs(mid2.visualCenterOffset) < 0.01, `Expected middle item centered from right, offset=${mid2.visualCenterOffset}`);
  assert.equal(mid2.scrollLeft, mid1.scrollLeft);
}

// 4. Rapid clicks interrupting an in-flight scroll produce the exact final center without drift
{
  const strip = simulateStrip({
    containerWidth: 390,
    itemWidths: [100, 140, 90, 160, 110, 120, 130, 95],
    initialScrollLeft: 50
  });
  // Simulate jumping mid-scroll between heterogeneous variable-width items
  strip.centerIndex(1);
  const midFlightLeft = strip.centerIndex(5).scrollLeft;
  assert.ok(midFlightLeft > 0);
  const target4 = strip.centerIndex(4);
  assert.ok(Math.abs(target4.visualCenterOffset) < 0.01);
  // Tapping an already centered item again produces zero movement delta
  const repeat = strip.centerIndex(4);
  assert.ok(Math.abs(repeat.res.delta) < 0.01);
}

// 5. Insufficient horizontal overflow (e.g. desktop grid or few categories fitting viewport) does not scroll
{
  const wideStrip = simulateStrip({
    containerWidth: 1024,
    itemWidths: [112, 112, 112, 112, 112, 112, 112],
    initialScrollLeft: 0
  });
  const res = wideStrip.centerIndex(5);
  assert.equal(res.res.canScroll, false);
  assert.equal(res.scrollLeft, 0);
  assert.equal(res.res.delta, 0);
}

// 6. Viewport resize & added/removed categories adapt dynamically without fixed breakpoints
{
  const mobile = simulateStrip({
    containerWidth: 320,
    itemWidths: [100, 120, 110, 130, 140, 115, 125, 135, 105] // 9 dynamic categories
  });
  const tablet = simulateStrip({
    containerWidth: 680,
    itemWidths: [100, 120, 110, 130, 140, 115, 125, 135, 105]
  });
  const m = mobile.centerIndex(5);
  const t = tablet.centerIndex(5);
  assert.ok(Math.abs(m.visualCenterOffset) < 0.01);
  assert.ok(Math.abs(t.visualCenterOffset) < 0.01);
  assert.notEqual(m.scrollLeft, t.scrollLeft, 'Center position must adapt dynamically to container width');
}

// 7. DOM execution test: centerHorizontalItem invokes container.scrollTo smoothly & respects borders/zoom rects
{
  const scrollCalls: Array<{ left?: number; behavior?: ScrollBehavior }> = [];
  const fakeItem = {
    isConnected: true,
    getBoundingClientRect: () => ({ left: 410, width: 120, right: 530, top: 0, bottom: 80, height: 80, x: 410, y: 0, toJSON() {} })
  } as unknown as HTMLElement;

  const fakeContainer = {
    scrollLeft: 40,
    clientWidth: 360,
    scrollWidth: 900,
    clientLeft: 2,
    contains: (node: Node) => node === fakeItem,
    getBoundingClientRect: () => ({ left: 10, width: 364, right: 374, top: 0, bottom: 80, height: 80, x: 10, y: 0, toJSON() {} }),
    scrollTo: (opts: ScrollToOptions) => {
      scrollCalls.push({ left: opts.left, behavior: opts.behavior });
    }
  } as unknown as HTMLElement;

  const result = centerHorizontalItem(fakeContainer, fakeItem, { behavior: 'smooth' });
  assert.ok(result);
  // container center = 10 + 2 + 360/2 = 192; item center = 410 + 120/2 = 470; delta = 278; target = 40 + 278 = 318
  assert.equal(result.targetScrollLeft, 318);
  assert.equal(scrollCalls.length, 1);
  assert.equal(scrollCalls[0].left, 318);
  assert.equal(scrollCalls[0].behavior, 'smooth');
}

// 8. Static check across category navigation components: zero hardcoded category names in centering logic & no scrollIntoView/snap-start conflicts
{
  const utilSrc = fs.readFileSync('src/utils/horizontalScrollCenter.ts', 'utf8');
  const hookSrc = fs.readFileSync('src/hooks/useCenteredCategoryNav.ts', 'utf8');
  assert.ok(!/\b(women|men|shoes|combo|new_arrivals)\b/i.test(utilSrc), 'Utility must not hardcode category names');
  assert.ok(!/\b(women|men|shoes|combo|new_arrivals)\b/i.test(hookSrc), 'Hook must not hardcode category names');

  for (const file of [
    'src/components/ProductCatalog.tsx',
    'src/components/OwnerHubPortal.tsx',
    'src/components/CategoryFields.tsx',
    'src/components/CustomerOrdersModal.tsx',
    'src/components/OperationsCenterModal.tsx',
    'src/components/AndroidIntegrationModal.tsx',
    'src/components/AnimationDebugConsoleModal.tsx'
  ]) {
    const src = fs.readFileSync(file, 'utf8');
    assert.ok(src.includes('useCenteredCategoryNav'), `${file} must wire useCenteredCategoryNav`);
  }

  // Ensure ProductCatalog & OwnerHubPortal category/subcategory strips don't regress to vertical scrollIntoView or snap-start
  const catalogSrc = fs.readFileSync('src/components/ProductCatalog.tsx', 'utf8');
  const ownerSrc = fs.readFileSync('src/components/OwnerHubPortal.tsx', 'utf8');
  const fieldsSrc = fs.readFileSync('src/components/CategoryFields.tsx', 'utf8');
  assert.ok(!catalogSrc.includes('activeEl.scrollIntoView'), 'ProductCatalog must use horizontal centering instead of scrollIntoView');
  assert.ok(!ownerSrc.includes('.scrollIntoView'), 'OwnerHubPortal must use horizontal centering instead of scrollIntoView');
  assert.ok(!catalogSrc.includes('snap-mandatory'), 'ProductCatalog category strip must not force snap-mandatory');
  assert.ok(!catalogSrc.includes('snap-start'), 'ProductCatalog category strip must not snap items back to start');
  assert.ok(!ownerSrc.includes('snap-start'), 'OwnerHubPortal category strip must not snap items back to start');
  assert.ok(!fieldsSrc.includes('snap-start'), 'CategoryFields category strip must not snap items back to start');
}

console.log('✔ universal horizontal category centering tests passed');
