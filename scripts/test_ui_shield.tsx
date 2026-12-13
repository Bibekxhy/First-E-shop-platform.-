/**
 * Automated Frontend UI, Accessibility, Media & SEO Regression Shield.
 *
 * Combines:
 *  1. Real React SSR rendering (`renderToStaticMarkup`) of core storefront UI components
 *     (LazyProductImage, CatalogSkeleton, SwipeHint, ShopName) to catch broken JSX,
 *     missing ARIA roles, or LCP lazy-loading regressions.
 *  2. Dialog Accessibility (`useDialogA11y` + `aria-modal="true"`) verification across
 *     all Customer, Owner, Manager, AI Assistant, and Direct Messaging modals.
 *  3. Workflow & Quality Guardrails for Checkout, Order Management, Inventory Filters,
 *     AI Model Compliance, Direct Messaging, Media LCP, and SEO/Manifest parity.
 *
 * Run: npx tsx scripts/test_ui_shield.tsx   (or: npm run test:ui)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LazyProductImage } from '../src/components/LazyProductImage';
import { CatalogSkeleton } from '../src/components/CatalogSkeleton';
import { SwipeHint } from '../src/components/SwipeHint';
import { ShopName } from '../src/components/ShopName';

const root = path.resolve(process.cwd());
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

let passed = 0;
const check = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  [PASS] ${name}`);
};

console.log('Running Frontend UI, Accessibility, Media & SEO Shield...');

// ── 1. Real React Component SSR Rendering Checks ─────────────────────────────
check('LazyProductImage renders eager loading when eager={true} or fetchPriority="high"', () => {
  const htmlHigh = renderToStaticMarkup(
    React.createElement(LazyProductImage, {
      src: '/api/img/sample.jpg',
      alt: 'Featured Jacket',
      fetchPriority: 'high'
    })
  );
  assert.ok(htmlHigh.includes('loading="eager"'), 'High-priority image must use loading="eager" for LCP');
  assert.ok(htmlHigh.includes('fetchpriority="high"') || htmlHigh.includes('fetchPriority="high"'), 'Must forward fetchPriority="high"');
  assert.ok(htmlHigh.includes('referrerpolicy="no-referrer"') || htmlHigh.includes('referrerPolicy="no-referrer"'), 'Must keep referrerPolicy="no-referrer"');
  assert.ok(htmlHigh.includes('alt="Featured Jacket"'), 'Must preserve accessible alt text');

  const htmlEager = renderToStaticMarkup(
    React.createElement(LazyProductImage, {
      src: '/api/img/sample2.jpg',
      alt: 'Top Strip Item',
      eager: true
    })
  );
  assert.ok(htmlEager.includes('loading="eager"'), 'Eager image must render loading="eager"');

  const htmlDeferred = renderToStaticMarkup(
    React.createElement(LazyProductImage, {
      src: '/api/img/below-fold.jpg',
      alt: 'Below Fold Item',
      isInViewOverride: true
    })
  );
  assert.ok(htmlDeferred.includes('loading="lazy"'), 'Standard below-fold image must keep loading="lazy"');
});

check('CatalogSkeleton renders accessible status landmark and dual-button card parity', () => {
  const html = renderToStaticMarkup(
    React.createElement(CatalogSkeleton, { columns: 2 })
  );
  assert.ok(html.includes('role="status"'), 'CatalogSkeleton must expose role="status"');
  assert.ok(html.includes('aria-busy="true"'), 'CatalogSkeleton must expose aria-busy="true"');
  assert.ok(html.includes('aspect-square'), 'CatalogSkeleton cards must keep square image placeholder');
  assert.ok(html.includes('grid-template-columns:repeat(2'), 'CatalogSkeleton must honor requested column count');
});

check('SwipeHint renders pagination indicator for multi-tab sections', () => {
  const html = renderToStaticMarkup(
    React.createElement(SwipeHint, { count: 4, active: 1 })
  );
  assert.ok(html.length > 0, 'SwipeHint must render indicator markup when count > 1');
});

check('ShopName renders branded title cleanly', () => {
  const html = renderToStaticMarkup(
    React.createElement(ShopName, { name: 'Trend Ware Nepal' })
  );
  assert.ok(html.includes('Trend'), 'ShopName must render store name text');
  assert.ok(html.includes('Nepal'), 'ShopName must render final brand word');
});

// ── 2. Dialog Accessibility (Focus Trap + Escape + ARIA Modal) ───────────────
check('useDialogA11y hook implements Tab trap, Escape close, and focus restoration', () => {
  const hookSrc = read('src/hooks/useDialogA11y.ts');
  assert.ok(hookSrc.includes('export function useDialogA11y'), 'useDialogA11y must be exported');
  assert.ok(hookSrc.includes("e.key === 'Escape'"), 'useDialogA11y must handle Escape key');
  assert.ok(/e\.key\s*[!=]==\s*'Tab'/.test(hookSrc), 'useDialogA11y must trap Tab navigation');
  assert.ok(hookSrc.includes('previousFocusRef'), 'useDialogA11y must restore focus on close');
});

check('All core Customer, Owner, Manager, AI & Chat dialogs wire useDialogA11y + aria-modal', () => {
  const dialogs = [
    'src/components/OrderConfirmModal.tsx',
    'src/components/CustomerOrdersModal.tsx',
    'src/components/ProductFullViewModal.tsx',
    'src/components/SizeChartModal.tsx',
    'src/components/OrderManagementModal.tsx',
    'src/components/OwnerToolShell.tsx',
    'src/components/CustomerServicePortal.tsx',
    'src/chatbot/ChatbotWidget.tsx',
    'src/components/DirectMessageModal.tsx'
  ];
  for (const file of dialogs) {
    const src = read(file);
    assert.ok(src.includes('useDialogA11y('), `${file} must wire useDialogA11y`);
    assert.ok(src.includes('aria-modal="true"'), `${file} must set aria-modal="true" on dialog container`);
  }
});

// ── 3. Storefront Checkout & Staff Ergonomics Guardrails ─────────────────────
check('OrderConfirmModal preserves address preview, live COD button total, and Lucide icons', () => {
  const src = read('src/components/OrderConfirmModal.tsx');
  assert.ok(src.includes('Delivery Address'), 'OrderConfirmModal must show pre-confirm Delivery Address preview');
  assert.ok(src.includes('<span>Confirm Order</span>') && src.includes('Rs. {totalPayable}'), 'OrderConfirmModal confirm button must show live COD total');
  assert.ok(src.includes('Total Savings') || src.includes('You save'), 'OrderConfirmModal must display combined promo/sale savings');
});

check('OrderManagementModal preserves 1-tap Call/Map/Copy, SLA badge, and 2-tap batch accept', () => {
  const src = read('src/components/OrderManagementModal.tsx');
  assert.ok(src.includes('openRoute'), 'OrderManagementModal must provide 1-tap Map Route helper');
  assert.ok(src.includes('telHref'), 'OrderManagementModal must provide 1-tap Call helper');
  assert.ok(src.includes('Accept All Placed'), 'OrderManagementModal must expose bulk Accept All Placed workflow');
  assert.ok(src.includes('formatElapsedWait'), 'OrderManagementModal must display elapsed order wait-time SLA');
});

check('OwnerHubPortal preserves Stock Status filters and desktop "/" search shortcut', () => {
  const src = read('src/components/OwnerHubPortal.tsx');
  assert.ok(src.includes('stockFilter'), 'OwnerHubPortal must maintain stockFilter state');
  assert.ok(src.includes('All Stock') && src.includes('Low Stock') && src.includes('Out of Stock'), 'OwnerHubPortal must render stock status filter chips');
  assert.ok(/e\.key\s*[!=]==\s*'\/'/.test(src), 'OwnerHubPortal must support "/" keyboard shortcut to focus search');
});

// ── 4. AI Model Compliance & Direct Messaging Guardrails ─────────────────────
check('AI assistant & server AI routes use active Gemini models (zero deprecated gemini-3.1-flash-lite)', () => {
  const aiFiles = [
    'src/chatbot/server/chat.ts',
    'src/chatbot/server/providers.ts',
    'src/server/routes/ai.ts'
  ];
  for (const file of aiFiles) {
    const src = read(file);
    assert.ok(!src.includes('gemini-3.1-flash-lite'), `${file} must not reference deprecated gemini-3.1-flash-lite`);
    assert.ok(src.includes('gemini-3.5-flash-lite'), `${file} must include active gemini-3.5-flash-lite`);
    assert.ok(src.includes('gemini-4-hydrogen'), `${file} must include active gemini-4-hydrogen`);
  }
  const chatWidget = read('src/chatbot/ChatbotWidget.tsx');
  assert.ok(chatWidget.includes('View My Orders'), 'ChatbotWidget confirmed order card must include View My Orders shortcut');
  assert.ok(chatWidget.includes('copyOrderToken'), 'ChatbotWidget confirmed order card must include 1-tap copyOrderToken');
});

check('DirectMessageModal preserves customer starter prompts, unread filter, call/copy & quick replies', () => {
  const src = read('src/components/DirectMessageModal.tsx');
  assert.ok(src.includes('CUSTOMER_STARTERS_OWNER') && src.includes('CUSTOMER_STARTERS_MANAGER'), 'Customer direct chat must offer Owner/Manager starter prompts');
  assert.ok(src.includes('STAFF_QUICK_REPLIES'), 'Staff message box must offer quick-reply templates');
  assert.ok(src.includes('unreadOnly'), 'Staff message box must offer Unread-only filter toggle');
  assert.ok(src.includes('telHref(activeThread.customerPhone)'), 'Staff message box must render clickable customer phone tel: link');
});

// ── 5. Performance, Media & SEO Guardrails ───────────────────────────────────
check('index.html, manifest.webmanifest, and vite.config.ts preserve SEO & bundle hygiene', () => {
  const html = read('index.html');
  assert.ok(html.includes('property="og:image"'), 'index.html must include static og:image fallback');
  assert.ok(html.includes('name="twitter:image"'), 'index.html must include static twitter:image fallback');
  assert.ok(html.includes('application/ld+json'), 'index.html must include static Schema.org JSON-LD fallback');
  assert.ok(!html.includes('family=Inter:'), 'index.html must not download unused Inter Google Font');

  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(manifest.theme_color, '#0f766e', 'manifest.webmanifest theme_color must match index.html');
  assert.ok(manifest.description.includes('Cash on Delivery'), 'manifest.webmanifest description must match storefront summary');

  const viteCfg = read('vite.config.ts');
  assert.ok(viteCfg.includes('emptyOutDir: true'), 'vite.config.ts must keep emptyOutDir: true to prevent stale chunk bloat');

  const welcome = read('src/components/WelcomeScreen.tsx');
  assert.ok(welcome.includes('eager={idx < 4}'), 'WelcomeScreen Available Now strip must eagerly load top cards for LCP');

  const sharedCat = read('src/components/SharedCategoryView.tsx');
  assert.ok(sharedCat.includes("loading={isTopRow ? 'eager' : 'lazy'}"), 'SharedCategoryView must eagerly load top row for LCP');
});

// ── 6. TypeScript Strictness & StoreContext Modularization Guardrails ────────
check('tsconfig.json enforces hardened strictness flags and StoreContext stays modularized', () => {
  const tsconfig = JSON.parse(read('tsconfig.json'));
  const opts = tsconfig.compilerOptions || {};
  const requiredFlags = [
    'strictFunctionTypes',
    'strictBindCallApply',
    'noImplicitThis',
    'noImplicitOverride',
    'noFallthroughCasesInSwitch',
    'forceConsistentCasingInFileNames'
  ];
  for (const flag of requiredFlags) {
    assert.equal(opts[flag], true, `tsconfig.json must keep compilerOptions.${flag} enabled`);
  }

  const storeCtx = read('src/context/StoreContext.tsx');
  assert.ok(storeCtx.includes("from './storeOrderActions'"), 'StoreContext must delegate order actions to storeOrderActions.ts');
  assert.ok(storeCtx.includes("from './storeDirectChatActions'"), 'StoreContext must delegate direct chat actions to storeDirectChatActions.ts');
  assert.ok(fs.existsSync(path.join(root, 'src/context/storeOrderActions.ts')), 'storeOrderActions.ts module must exist');
  assert.ok(fs.existsSync(path.join(root, 'src/context/storeDirectChatActions.ts')), 'storeDirectChatActions.ts module must exist');
});

// ── 7. Universal Hold-to-Open-Full-Page & Combo Inside-Card Full Zoom ───────
check('Hold-to-open-full-page works across single, double, and combo cards with inside-card combo zoom', () => {
  const longPressHook = read('src/hooks/useLongPress.ts');
  assert.ok(longPressHook.includes('[data-allow-long-press="true"]'), 'useLongPress must permit explicit [data-allow-long-press="true"] media/title targets');

  const comboCard = read('src/components/ComboCardShowcase.tsx');
  assert.ok(comboCard.includes('data-allow-long-press="true"'), 'ComboCardMedia must opt into card long-press');

  const cardGallery = read('src/components/ProductCardImageGallery.tsx');
  assert.ok(
    cardGallery.includes('pointer-events-none sm:group-hover:pointer-events-auto'),
    'ProductCardImageGallery hidden arrow buttons must not swallow touch holds on multi-image double cards'
  );

  const catalog = read('src/components/ProductCatalog.tsx');
  assert.ok(catalog.includes('getCardLongPressHandlers'), 'ProductCatalog must wire card long-press handlers');
  assert.ok(catalog.includes('data-long-press-card="true"'), 'ProductCatalog cards must declare data-long-press-card="true"');
  assert.ok(catalog.includes('data-allow-long-press="true"'), 'ProductCatalog card titles must permit hold-to-open-full-page');
  assert.ok(!catalog.includes('combo-zoom-in-btn'), 'Catalog grid must NOT place external zoom buttons outside combo cards');

  const groupModal = read('src/components/GroupFloatingModal.tsx');
  assert.ok(groupModal.includes('useLongPress') && groupModal.includes('np-open-full-view'), 'GroupFloatingModal must support hold-to-open-full-page');

  const welcome = read('src/components/WelcomeScreen.tsx');
  assert.ok(welcome.includes('useLongPress') && welcome.includes('data-allow-long-press="true"'), 'WelcomeScreen Available Now cards must support hold-to-open-full-page');

  const comboModal = read('src/components/ComboDetailModal.tsx');
  assert.ok(comboModal.includes('data-testid="combo-zoom-in-btn"'), 'ComboDetailModal must provide Zoom In control inside the card modal');
  assert.ok(comboModal.includes('data-testid="combo-zoom-out-btn"'), 'ComboDetailModal must provide Zoom Out control inside the card modal');
  assert.ok(comboModal.includes('data-testid="combo-zoom-reset-btn"'), 'ComboDetailModal must provide Reset Zoom control inside the card modal');
  assert.ok(comboModal.includes('data-testid="combo-full-view-btn"'), 'ComboDetailModal must provide Full-Screen view toggle inside the card modal');
  assert.ok(comboModal.includes('useLongPress') && comboModal.includes('np-open-full-view'), 'ComboDetailModal stage must support hold-to-open-full-page');
});

console.log(`\n✔ Frontend UI Shield passed (${passed}/${passed} checks).`);
