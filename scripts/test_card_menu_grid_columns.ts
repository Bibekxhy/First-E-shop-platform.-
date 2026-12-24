import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.cwd());
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

const productCatalog = read('src/components/ProductCatalog.tsx');
const ownerHub = read('src/components/OwnerHubPortal.tsx');
const storeHeader = read('src/components/StoreHeader.tsx');

// 1. Neither Customer Hub nor Owner Hub product card 3-dot menus may render a full-screen
//    fixed inset-0 backdrop overlay that intercepts header/grid/tab clicks.
assert.equal(
  /<div[^>]*className="[^"]*fixed inset-0[^"]*"[^>]*onClick=\{\(\)\s*=>\s*setCardMenu\(null\)\}/.test(productCatalog),
  false,
  'ProductCatalog must NOT render a full-screen fixed inset-0 blocker overlay for cardMenu'
);
assert.equal(
  /<div[^>]*className="[^"]*fixed inset-0[^"]*"[^>]*onClick=\{\(\)\s*=>\s*setCardMenuFor\(null\)\}/.test(ownerHub),
  false,
  'OwnerHubPortal must NOT render a full-screen fixed inset-0 blocker overlay for cardMenuFor'
);

// 2. Both menus must portal to document.body and use non-blocking outside pointerdown / Escape / scroll / resize handlers
for (const [name, src] of [
  ['ProductCatalog.tsx', productCatalog],
  ['OwnerHubPortal.tsx', ownerHub],
] as const) {
  assert.ok(src.includes("import { createPortal } from 'react-dom';"), `${name} must import createPortal`);
  assert.ok(src.includes('createPortal(menuNode, document.body)'), `${name} must portal the 3-dot menu to document.body`);
  assert.ok(src.includes("document.addEventListener('pointerdown', onPointerDown, true)"), `${name} must dismiss menu on outside pointerdown`);
  assert.ok(src.includes("document.addEventListener('click', onClickCapture, true)"), `${name} must dismiss menu on outside click capture without blocking clicks`);
  assert.ok(src.includes("e.key === 'Escape'"), `${name} must close menu on Escape`);
  assert.ok(src.includes("window.addEventListener('scroll'"), `${name} must close menu on scroll`);
  assert.ok(src.includes("window.addEventListener('resize'"), `${name} must close menu on resize`);
  assert.ok(src.includes('data-card-menu-trigger="true"'), `${name} must tag 3-dot trigger buttons for toggle consistency`);
}

// 3. Customer Hub must close cardMenu when productGridColumns changes and keep gallery pinch enabled even while cardMenu is open
assert.ok(
  /useEffect\(\(\)\s*=>\s*\{\s*setCardMenu\(null\);\s*cardMenuTriggerRef\.current\s*=\s*null;\s*\},\s*\[productGridColumns\]\)/.test(productCatalog),
  'ProductCatalog must clear cardMenu when productGridColumns changes'
);
assert.ok(
  /enabled:\s*!chartFor\s*&&\s*!feedbackProduct\s*&&\s*!isAddTileOpen/.test(productCatalog),
  'ProductCatalog must keep useGalleryPinchGrid enabled while cardMenu is open so 2-finger/trackpad pinch works seamlessly'
);
assert.ok(
  /const\s+handlePinchStart[\s\S]*?setCardMenu\(null\)/.test(productCatalog),
  'ProductCatalog handlePinchStart must dismiss cardMenu immediately when a pinch starts'
);

// 4. Customer Hub zoom grid column buttons [1, 2, 3, 4] must remain above header flow and wired cleanly
assert.ok(storeHeader.includes('data-testid="cust-zoom-controls"'), 'StoreHeader must expose cust-zoom-controls');
for (const n of [1, 2, 3, 4]) {
  assert.ok(storeHeader.includes('data-testid={`cust-cols-btn-${n}`}'), `StoreHeader must expose cust-cols-btn-${n}`);
}
assert.ok(
  /onClick=\{\([^)]*\)\s*=>\s*(?:setProductGridColumns\(n\)|\{[\s\S]*?setProductGridColumns\(n\)[\s\S]*?\})\}/.test(storeHeader),
  'StoreHeader 1-4 buttons must invoke setProductGridColumns(n)'
);

console.log('✔ Card 3-dot menu + zoom grid columns (1, 2, 3, 4) non-blocking interaction tests passed.');
