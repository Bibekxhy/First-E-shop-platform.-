import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  PINCH_STEP_COOLDOWN_MS,
  TRACKPAD_PINCH_DELTA_THRESHOLD,
  clampGridColumns,
  computeFocalAnchor,
  computePinchScrollTarget,
  computePinchTransformOrigin,
  evaluateTouchPinchStep,
  evaluateTrackpadPinchStep,
  findBestFocalCandidate,
  stepGridColumns
} from '../src/utils/galleryPinchMath';

// 1. Clamping & step helpers
{
  assert.equal(clampGridColumns(0), 1);
  assert.equal(clampGridColumns(1), 1);
  assert.equal(clampGridColumns(2), 2);
  assert.equal(clampGridColumns(3), 3);
  assert.equal(clampGridColumns(4), 4);
  assert.equal(clampGridColumns(9), 4);

  assert.deepEqual(stepGridColumns(1, 1), { next: 2, changed: true });
  assert.deepEqual(stepGridColumns(4, 1), { next: 4, changed: false });
  assert.deepEqual(stepGridColumns(4, -1), { next: 3, changed: true });
  assert.deepEqual(stepGridColumns(1, -1), { next: 1, changed: false });
}

// 2. Continuous two-finger pinch INWARD: 1 -> 2 -> 3 -> 4 in one unbroken gesture
{
  let cols = 1;
  let anchor = 300;
  let lastStepAt = 0;

  // Slight movement (< 22% shrink) should preview scale < 1 without snapping yet
  const gentle = evaluateTouchPinchStep({
    currentCols: cols,
    anchorDistance: anchor,
    currentDistance: 270, // 0.90x
    now: 200,
    lastStepAt
  });
  assert.equal(gentle.changed, false);
  assert.equal(gentle.nextCols, 1);
  assert.ok(gentle.previewScale < 1);

  // Pinch inward step 1 -> 2 (<= 0.78x)
  const step1 = evaluateTouchPinchStep({
    currentCols: cols,
    anchorDistance: anchor,
    currentDistance: 225, // 0.75x of 300
    now: 250,
    lastStepAt
  });
  assert.equal(step1.changed, true);
  assert.equal(step1.nextCols, 2);
  assert.equal(step1.nextAnchorDistance, 225);
  cols = step1.nextCols;
  anchor = step1.nextAnchorDistance;
  lastStepAt = step1.nextLastStepAt;

  // Within cooldown window (<110ms), even big drop stays debounced
  const debounced = evaluateTouchPinchStep({
    currentCols: cols,
    anchorDistance: anchor,
    currentDistance: 150,
    now: lastStepAt + 40,
    lastStepAt
  });
  assert.equal(debounced.changed, false);
  assert.equal(debounced.nextCols, 2);

  // Continue pinching inward after cooldown: 2 -> 3
  const step2 = evaluateTouchPinchStep({
    currentCols: cols,
    anchorDistance: anchor,
    currentDistance: 170, // ~0.755x of 225
    now: lastStepAt + PINCH_STEP_COOLDOWN_MS + 10,
    lastStepAt
  });
  assert.equal(step2.changed, true);
  assert.equal(step2.nextCols, 3);
  cols = step2.nextCols;
  anchor = step2.nextAnchorDistance;
  lastStepAt = step2.nextLastStepAt;

  // Continue pinching inward: 3 -> 4
  const step3 = evaluateTouchPinchStep({
    currentCols: cols,
    anchorDistance: anchor,
    currentDistance: 125, // ~0.735x of 170
    now: lastStepAt + PINCH_STEP_COOLDOWN_MS + 10,
    lastStepAt
  });
  assert.equal(step3.changed, true);
  assert.equal(step3.nextCols, 4);
  cols = step3.nextCols;
  anchor = step3.nextAnchorDistance;
  lastStepAt = step3.nextLastStepAt;

  // Pinching further past 4 clamps at 4 and keeps anchor fresh so reversing works immediately
  const atBoundary = evaluateTouchPinchStep({
    currentCols: cols,
    anchorDistance: anchor,
    currentDistance: 80,
    now: lastStepAt + PINCH_STEP_COOLDOWN_MS + 10,
    lastStepAt
  });
  assert.equal(atBoundary.changed, false);
  assert.equal(atBoundary.nextCols, 4);
  assert.equal(atBoundary.nextAnchorDistance, 80);

  // Immediately spread outward from 80 -> 110 (>= 1.28x): snaps 4 -> 3 right away
  const reverse = evaluateTouchPinchStep({
    currentCols: atBoundary.nextCols,
    anchorDistance: atBoundary.nextAnchorDistance,
    currentDistance: 110,
    now: lastStepAt + PINCH_STEP_COOLDOWN_MS * 2 + 30,
    lastStepAt
  });
  assert.equal(reverse.changed, true);
  assert.equal(reverse.nextCols, 3);
}

// 3. Continuous two-finger spread OUTWARD: 4 -> 3 -> 2 -> 1
{
  let cols = 4;
  let anchor = 100;
  let lastStepAt = 0;

  for (const [dist, expectedCols] of [
    [130, 3],
    [170, 2],
    [225, 1]
  ] as const) {
    const res = evaluateTouchPinchStep({
      currentCols: cols,
      anchorDistance: anchor,
      currentDistance: dist,
      now: lastStepAt + PINCH_STEP_COOLDOWN_MS + 20,
      lastStepAt
    });
    assert.equal(res.changed, true);
    assert.equal(res.nextCols, expectedCols);
    cols = res.nextCols;
    anchor = res.nextAnchorDistance;
    lastStepAt = res.nextLastStepAt;
  }
}

// 4. Trackpad ctrl+wheel pinch accumulation
{
  let cols = 2;
  let acc = 0;
  let lastStepAt = 0;

  // Partial inward delta (+25) builds preview scale < 1 without snapping yet
  const part = evaluateTrackpadPinchStep({
    currentCols: cols,
    accumulatedDeltaY: acc,
    wheelDeltaY: 25,
    now: 200,
    lastStepAt
  });
  assert.equal(part.changed, false);
  assert.ok(part.previewScale < 1);
  acc = part.nextAccumulatedDeltaY;

  // Additional inward delta crosses threshold (25 + 25 >= 42): 2 -> 3
  const commit = evaluateTrackpadPinchStep({
    currentCols: cols,
    accumulatedDeltaY: acc,
    wheelDeltaY: 25,
    now: 240,
    lastStepAt
  });
  assert.equal(commit.changed, true);
  assert.equal(commit.nextCols, 3);
  assert.equal(commit.nextAccumulatedDeltaY, 0);
  cols = commit.nextCols;
  lastStepAt = commit.nextLastStepAt;

  // Spread outward on trackpad (negative deltaY): 3 -> 2
  const out = evaluateTrackpadPinchStep({
    currentCols: cols,
    accumulatedDeltaY: 0,
    wheelDeltaY: -(TRACKPAD_PINCH_DELTA_THRESHOLD + 5),
    now: lastStepAt + PINCH_STEP_COOLDOWN_MS + 15,
    lastStepAt
  });
  assert.equal(out.changed, true);
  assert.equal(out.nextCols, 2);
}

// 5. Integration wiring checks in ProductCatalog.tsx & useSwipeNav.ts
{
  const catalogSrc = fs.readFileSync('src/components/ProductCatalog.tsx', 'utf8');
  assert.ok(catalogSrc.includes('useGalleryPinchGrid'), 'ProductCatalog must use useGalleryPinchGrid');
  assert.ok(catalogSrc.includes('setProductGridColumns'), 'ProductCatalog must sync pinch with setProductGridColumns');
  assert.ok(catalogSrc.includes('data-product-card-id'), 'ProductCatalog must tag product cards for focal scroll anchoring');
  const hudSrc = fs.readFileSync('src/components/CustomerGridPopupHud.tsx', 'utf8');
  assert.ok(catalogSrc.includes('CustomerGridPopupHud'), 'ProductCatalog must render CustomerGridPopupHud');
  assert.ok(hudSrc.includes('gallery-pinch-hud'), 'CustomerGridPopupHud must render gallery-pinch-hud feedback');

  const swipeSrc = fs.readFileSync('src/hooks/useSwipeNav.ts', 'utf8');
  assert.ok(swipeSrc.includes('pinchActive'), 'useSwipeNav must yield cleanly while gallery pinch is active');
  assert.ok(catalogSrc.includes('computePinchScrollTarget'), 'ProductCatalog must use computePinchScrollTarget');
  assert.ok(catalogSrc.includes('previewOrigin'), 'ProductCatalog must bind dynamic previewOrigin transformOrigin');
  assert.ok(catalogSrc.includes("overflowAnchor: isPinching ? 'none' : undefined"), 'ProductCatalog must disable competing overflow-anchor during pinch');
  assert.ok(catalogSrc.includes('guestGridColumns') && catalogSrc.includes('setGuestGridColumns'), 'ProductCatalog must maintain independent guestGridColumns state so homepage pinch zoom works smoothly');
  assert.ok(catalogSrc.includes('const suppressGridPopup = guestMode || accountCloseGridPopup;'), 'ProductCatalog must suppress all grid pop-ups on the homepage (guestMode)');
  assert.ok(catalogSrc.includes('showHudEnabled: !suppressGridPopup'), 'ProductCatalog must disable pinch HUD updates when suppressGridPopup is true');
  const authActionsSrc = fs.readFileSync('src/context/storeAuthActions.ts', 'utf8');
  assert.ok(authActionsSrc.includes('payload.gridColumns = prefs.gridColumns;'), 'storeAuthActions must persist gridColumns preferences cleanly');
}

// 6. Focal candidate selection & transform-origin math
{
  const candidates = [
    { id: 'hidden', left: 0, top: 0, right: 0, bottom: 0 },
    { id: 'c1', left: 16, top: 100, right: 196, bottom: 320 },
    { id: 'c2', left: 204, top: 100, right: 384, bottom: 320 },
    { id: 'c3', left: 16, top: 332, right: 196, bottom: 552 }
  ];

  // Exact hit inside card 2
  const hit2 = findBestFocalCandidate(candidates, { clientX: 250, clientY: 210 });
  assert.equal(hit2?.id, 'c2');

  // Gap between c1 and c3, slightly closer to c1 bottom edge
  const gapHit = findBestFocalCandidate(candidates, { clientX: 100, clientY: 324 });
  assert.equal(gapHit?.id, 'c1');

  assert.equal(findBestFocalCandidate([], { clientX: 100, clientY: 100 }), null);

  // Transform origin stays within grid bounds
  assert.equal(
    computePinchTransformOrigin({ clientX: 220, clientY: 1450 }, { left: 20, top: 200, width: 360, height: 2400 }),
    '200px 1250px'
  );
  assert.equal(
    computePinchTransformOrigin({ clientX: -50, clientY: 9999 }, { left: 20, top: 200, width: 360, height: 800 }),
    '0px 800px'
  );
}

// 7. Focal scroll anchoring across 1 -> 2 -> 3 -> 4 and 4 -> 3 -> 2 -> 1
{
  // Pinch center of a 480px tall 1-col card at clientY = 360
  const anchor = computeFocalAnchor(
    { top: 120, height: 480 },
    360,
    { headerClearance: 72, viewportHeight: 800 }
  );
  assert.equal(anchor.anchorRatio, 0.5);
  assert.equal(anchor.targetClientY, 360);

  // When transitioning 1 -> 4 columns, card height shrinks 480 -> 140 and shifts high above viewport (newCardTop = -1800)
  const shrinkRes = computePinchScrollTarget({
    currentScrollY: 3200,
    maxScrollY: 5000,
    newCardTop: -1800,
    newCardHeight: 140,
    anchorRatio: anchor.anchorRatio,
    targetClientY: anchor.targetClientY,
    headerClearance: 72,
    viewportHeight: 800
  });
  // Desired top for 140px card centered at 360 is 360 - 70 = 290; delta = -1800 - 290 = -2090
  assert.equal(shrinkRes.delta, -2090);
  assert.equal(shrinkRes.nextScrollY, 1110);

  // Expanding back 4 -> 1 columns pushes 480px card down below viewport (newCardTop = 1900)
  const expandRes = computePinchScrollTarget({
    currentScrollY: 1110,
    maxScrollY: 12000,
    newCardTop: 1900,
    newCardHeight: 480,
    anchorRatio: anchor.anchorRatio,
    targetClientY: anchor.targetClientY,
    headerClearance: 72,
    viewportHeight: 800
  });
  // Desired top for 480px card centered at 360 is 360 - 240 = 120; delta = 1900 - 120 = 1780
  assert.equal(expandRes.delta, 1780);
  assert.equal(expandRes.nextScrollY, 2890);

  // Sticky header protection: compact 120px card pinched near sticky header doesn't tuck behind header
  const nearHeaderAnchor = computeFocalAnchor(
    { top: -180, height: 480 },
    96,
    { headerClearance: 76, viewportHeight: 800 }
  );
  const headerProtected = computePinchScrollTarget({
    currentScrollY: 1500,
    maxScrollY: 4000,
    newCardTop: -400,
    newCardHeight: 120,
    anchorRatio: nearHeaderAnchor.anchorRatio,
    targetClientY: nearHeaderAnchor.targetClientY,
    headerClearance: 76,
    viewportHeight: 800
  });
  // Card top after scroll must stay >= headerClearance + 8 (84px)
  const resultingTop = -400 - headerProtected.delta;
  assert.ok(resultingTop >= 84, `expected compact card top >= 84, got ${resultingTop}`);

  // Short catalog clamp: never scrolls negative or past maxScrollY
  const clampedBottom = computePinchScrollTarget({
    currentScrollY: 600,
    maxScrollY: 220,
    newCardTop: 120,
    newCardHeight: 140,
    anchorRatio: 0.5,
    targetClientY: 360,
    headerClearance: 72,
    viewportHeight: 800
  });
  assert.equal(clampedBottom.nextScrollY, 220);
}

console.log('test_gallery_pinch: PASS');
