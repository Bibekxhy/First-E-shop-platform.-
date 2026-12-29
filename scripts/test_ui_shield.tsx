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
    'src/components/CustomerAuthModal.tsx',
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
  for (const rel of [
    'public/favicon.ico',
    'favicon.ico',
    'public/assets/brand-icon-192.png',
    'public/assets/brand-icon-512.png',
    'public/assets/brand-icon-maskable-512.png',
    'public/assets/brand-apple-touch-icon.png',
    'public/assets/notification-badge.png'
  ]) {
    assert.ok(fs.existsSync(path.join(root, rel)), `${rel} must exist`);
  }
  const icoHead = fs.readFileSync(path.join(root, 'public/favicon.ico')).subarray(0, 4);
  assert.deepEqual(Array.from(icoHead), [0, 0, 1, 0], 'public/favicon.ico must be a valid ICO container');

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
  assert.ok(storeCtx.includes("from './storeAuthActions'"), 'StoreContext must delegate auth actions to storeAuthActions.ts');
  assert.ok(storeCtx.includes("from './storeOrderActions'"), 'StoreContext must delegate order actions to storeOrderActions.ts');
  assert.ok(storeCtx.includes("from './storeDirectChatActions'"), 'StoreContext must delegate direct chat actions to storeDirectChatActions.ts');
  assert.ok(fs.existsSync(path.join(root, 'src/context/storeAuthActions.ts')), 'storeAuthActions.ts module must exist');
  assert.ok(fs.existsSync(path.join(root, 'src/context/storeOrderActions.ts')), 'storeOrderActions.ts module must exist');
  assert.ok(fs.existsSync(path.join(root, 'src/context/storeDirectChatActions.ts')), 'storeDirectChatActions.ts module must exist');

  const srvSrc = read('server.ts');
  assert.ok(srvSrc.includes("from './src/server/routes/publicSeo.ts'"), 'server.ts must delegate public catalog/SEO routes to routes/publicSeo.ts');
  assert.ok(srvSrc.includes("from './src/server/routes/media.ts'"), 'server.ts must delegate image/thumbnail media routes to routes/media.ts');
  assert.ok(fs.existsSync(path.join(root, 'src/server/routes/publicSeo.ts')), 'routes/publicSeo.ts module must exist');
  assert.ok(fs.existsSync(path.join(root, 'src/server/routes/media.ts')), 'routes/media.ts module must exist');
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

  const authModal = read('src/components/CustomerAuthModal.tsx');
  assert.ok(authModal.includes('Mobile Number or Email *'), 'Sign In label must prompt for Mobile Number or Email');
  assert.ok(authModal.includes('placeholder="Enter mobile number or email"'), 'Sign In placeholder must say Enter mobile number or email');
  assert.ok(!authModal.includes('Mobile Number or Username'), 'Sign In must not show Username label');

  const guideModal = read('src/components/GuideVideoModal.tsx');
  assert.ok(guideModal.includes('data-testid="guide-video-time-current-mobile"'), 'GuideVideoModal must render mobile current time flanking progress bar');
  assert.ok(guideModal.includes('data-testid="guide-video-time-duration-mobile"'), 'GuideVideoModal must render mobile total duration flanking progress bar');
  assert.ok(guideModal.includes('data-testid="guide-video-time-desktop"'), 'GuideVideoModal must keep sm+ inline timer');
  assert.ok(
    guideModal.includes('data-testid="guide-video-speed"') && guideModal.includes('whitespace-nowrap shrink-0'),
    'GuideVideoModal speed control and timers must enforce whitespace-nowrap shrink-0 so 1x never overlaps duration'
  );
});

// ── 8. Owner Hub Custom Transitions (Error Shake, Input Dissolve Clear, Drop-Down Menu Morph) ──
check('Owner Hub implements error state shake, input clear with dissolve, and drop-down menu morph with icon', () => {
  const css = read('src/index.css');
  for (const token of [
    '@keyframes npOwnerErrorShake',
    '.np-owner-error-shake',
    '@keyframes npInputClearDissolve',
    '.np-input-dissolve-ghost',
    '@keyframes npClearBtnDissolve',
    '.np-clear-btn-dissolve',
    '@keyframes npMenuMorphDown',
    '.np-menu-morph-down',
    '@keyframes npMenuMorphUp',
    '.np-menu-morph-up',
    '@keyframes npMenuMorphItemIn',
    '.np-menu-morph-item',
    '.np-morph-icon-stack',
    '.np-morph-icon-layer'
  ]) {
    assert.ok(css.includes(token), `src/index.css must define ${token}`);
  }
  assert.ok(
    css.includes('prefers-reduced-motion: reduce') && css.includes('html.np-no-animations'),
    'src/index.css must honor prefers-reduced-motion and html.np-no-animations overrides for Owner Hub transitions'
  );

  assert.ok(fs.existsSync(path.join(root, 'src/hooks/useInputDissolveClear.ts')), 'useInputDissolveClear.ts hook must exist');
  const dissolveHook = read('src/hooks/useInputDissolveClear.ts');
  assert.ok(dissolveHook.includes('export function useInputDissolveClear'), 'useInputDissolveClear must be exported');

  const ownerHub = read('src/components/OwnerHubPortal.tsx');
  assert.ok(ownerHub.includes('useInputDissolveClear'), 'OwnerHubPortal must use useInputDissolveClear');
  assert.ok(ownerHub.includes('np-owner-error-shake'), 'OwnerHubPortal must wire np-owner-error-shake');
  assert.ok(ownerHub.includes('data-testid="owner-search-dissolve-ghost"'), 'OwnerHubPortal catalog search must render dissolve ghost overlay');
  assert.ok(ownerHub.includes('data-testid="owner-search-clear-btn"'), 'OwnerHubPortal catalog search must render dissolving clear button');
  assert.ok(ownerHub.includes('data-testid="owner-sort-menu-trigger"'), 'OwnerHubPortal must render Catalog Sort morphing drop-down trigger');
  assert.ok(ownerHub.includes('data-testid="owner-sort-menu"'), 'OwnerHubPortal must render Catalog Sort morphing drop-down menu');
  assert.ok(ownerHub.includes('np-menu-morph-down') && ownerHub.includes('np-menu-morph-up'), 'OwnerHubPortal must use origin-anchored morph classes for menus');
  assert.ok(ownerHub.includes('np-morph-icon-layer'), 'OwnerHubPortal menu triggers must morph icons via np-morph-icon-layer');

  const ownerBottomNav = read('src/components/OwnerBottomNav.tsx');
  assert.ok(ownerBottomNav.includes('np-menu-morph-up'), 'OwnerBottomNav upload menus must use np-menu-morph-up');
  assert.ok(ownerBottomNav.includes('np-menu-morph-item'), 'OwnerBottomNav upload menu items must stagger with np-menu-morph-item');
  assert.ok(ownerBottomNav.includes('np-morph-icon-layer'), 'OwnerBottomNav upload triggers must morph icons via np-morph-icon-layer');

  const ownerAuth = read('src/components/OwnerAuthModal.tsx');
  assert.ok(ownerAuth.includes('np-owner-error-shake'), 'OwnerAuthModal must wire np-owner-error-shake');
  assert.ok(ownerAuth.includes('useInputDissolveClear'), 'OwnerAuthModal must wire useInputDissolveClear');

  const ownerApproval = read('src/components/OwnerApprovalPanel.tsx');
  assert.ok(ownerApproval.includes('np-owner-error-shake'), 'OwnerApprovalPanel must wire np-owner-error-shake');

  const animRegistry = read('src/utils/animations.ts');
  for (const cls of [
    'np-owner-error-shake',
    'np-input-dissolve-ghost',
    'np-clear-btn-in',
    'np-clear-btn-dissolve',
    'np-menu-morph-down',
    'np-menu-morph-up',
    'np-menu-morph-item',
    'np-morph-icon-layer'
  ]) {
    assert.ok(animRegistry.includes(`className: '${cls}'`), `src/utils/animations.ts must register ${cls}`);
  }
});

// ── 9. High-Craft 21-Transition Suite (Owner Hub, Order Queue, Sheets & Storefront) ──
check('All 21 high-craft transitions are defined, wired, and registered with reduced-motion support', () => {
  assert.ok(fs.existsSync(path.join(root, 'src/utils/craftMotion.ts')), 'src/utils/craftMotion.ts must exist');
  assert.ok(fs.existsSync(path.join(root, 'src/components/CraftMotionPrimitives.tsx')), 'src/components/CraftMotionPrimitives.tsx must exist');
  assert.ok(fs.existsSync(path.join(root, 'src/hooks/usePullToRefresh.ts')), 'src/hooks/usePullToRefresh.ts must exist');

  const css = read('src/index.css');
  for (const cssToken of [
    '.np-seg-pill',
    '.np-odometer-roll-up',
    '.np-odometer-roll-down',
    '.np-action-morph-in',
    '.np-hold-confirm-bar',
    '.np-card-collapse-out',
    '.np-dropzone-lift',
    '.np-thumb-settle',
    '.np-bulk-bar-rise',
    '.np-card-bulk-selected',
    '.np-copy-ripple',
    '.np-copy-tag-float',
    '.np-status-pill-morph',
    '.np-order-slide-in',
    '.np-order-beacon',
    '.np-accordion-grid',
    '.np-toast-stack-item',
    '.np-modal-origin-in',
    'data-np-sheet-depth="true"',
    '.np-tab-drift-right',
    '.np-tab-drift-left',
    '.np-img-cross-dissolve',
    '.np-size-chip-pop',
    '.np-size-ink-ring',
    '.np-bag-stepper-morph',
    '.np-promo-shimmer-sweep',
    '.np-promo-confetti-dot',
    '.np-header-glass-elevated',
    '.np-ptr-arc'
  ]) {
    assert.ok(css.includes(cssToken), `src/index.css must define ${cssToken}`);
  }

  const ownerHub = read('src/components/OwnerHubPortal.tsx');
  assert.ok(ownerHub.includes('MagneticSegmentedControl') && ownerHub.includes('RollingNumber'), 'OwnerHubPortal must wire MagneticSegmentedControl and RollingNumber');
  assert.ok(ownerHub.includes('owner-bulk-action-bar') && ownerHub.includes('HoldConfirmButton'), 'OwnerHubPortal must wire Bulk Select Floating Action Bar with HoldConfirmButton');
  assert.ok(ownerHub.includes('np-card-collapse-out') && ownerHub.includes('recordModalOrigin'), 'OwnerHubPortal must wire card collapse reflow and modal origin recording');

  const orderMgmt = read('src/components/OrderManagementModal.tsx');
  assert.ok(orderMgmt.includes('acquireSheetDepth') && orderMgmt.includes('np-order-beacon') && orderMgmt.includes('np-order-slide-in'), 'OrderManagementModal must wire sheet depth, live beacon, and slide-in sweep');
  assert.ok(orderMgmt.includes('SmoothAccordion') && orderMgmt.includes('CopyTickButton') && orderMgmt.includes('np-status-pill-morph'), 'OrderManagementModal must wire accordion preview, copy tick morph, and status pill morph');

  const custOrders = read('src/components/CustomerOrdersModal.tsx');
  assert.ok(custOrders.includes('acquireSheetDepth') && custOrders.includes('MagneticSegmentedControl') && custOrders.includes('SmoothAccordion'), 'CustomerOrdersModal must wire sheet depth, magnetic tabs, and smooth accordion');

  const checkout = read('src/components/OrderConfirmModal.tsx');
  assert.ok(checkout.includes('np-size-ink-ring') && checkout.includes('np-bag-stepper-morph') && checkout.includes('np-promo-shimmer-sweep') && checkout.includes('np-promo-confetti-dot') && checkout.includes('np-owner-error-shake'), 'OrderConfirmModal must wire size chip ink ring, quantity stepper morph, and promo shimmer/confetti + error shake pair');

  const header = read('src/components/StoreHeader.tsx');
  assert.ok(header.includes('np-header-glass-elevated') && header.includes('RollingNumber'), 'StoreHeader must wire sticky header glass elevation morph and rolling cart counter');

  const lazyImg = read('src/components/LazyProductImage.tsx');
  assert.ok(lazyImg.includes('np-img-cross-dissolve'), 'LazyProductImage must wire skeleton shimmer-to-image cross-dissolve');

  const catalog = read('src/components/ProductCatalog.tsx');
  assert.ok(catalog.includes('np-size-chip-pop') && catalog.includes('recordModalOrigin'), 'ProductCatalog must wire size chip pop and origin-anchored order modal');

  const appTsx = read('src/App.tsx');
  assert.ok(appTsx.includes('CraftToastHost') && appTsx.includes('PullToRefreshIndicator') && appTsx.includes('id="np-app-shell"'), 'App.tsx must mount CraftToastHost, PullToRefreshIndicator, and #np-app-shell');

  const animRegistry = read('src/utils/animations.ts');
  for (const cls of [
    'np-seg-pill',
    'np-odometer-roll-up',
    'np-action-morph-in',
    'np-card-collapse-out',
    'np-bulk-bar-rise',
    'np-copy-ripple',
    'np-status-pill-morph',
    'np-order-slide-in',
    'np-order-beacon',
    'np-accordion-grid',
    'np-toast-stack-item',
    'np-modal-origin-in',
    'np-tab-drift-right',
    'np-img-cross-dissolve',
    'np-size-chip-pop',
    'np-bag-stepper-morph',
    'np-promo-shimmer-sweep',
    'np-header-glass-elevated'
  ]) {
    assert.ok(animRegistry.includes(`className: '${cls}'`), `src/utils/animations.ts must register ${cls}`);
  }
});

// ── 17. Owner Edit Controls Never Leak Publicly ─────────────────────────────
check('Owner edit controls in product modals and App.tsx require verified authenticated Owner Hub session', () => {
  for (const rel of [
    'src/components/ComboDetailModal.tsx',
    'src/components/GroupFloatingModal.tsx',
    'src/components/ImageZoomModal.tsx'
  ]) {
    const src = read(rel);
    assert.ok(
      !src.includes("activePortal === 'owner' || isOwnerLoggedIn"),
      `${rel} must NEVER use OR (||) between activePortal and isOwnerLoggedIn`
    );
    assert.ok(
      src.includes("currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn"),
      `${rel} must require currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn for owner edit controls`
    );
  }
  const appTsx = read('src/App.tsx');
  assert.ok(
    appTsx.includes("editingItem && isOwnerLoggedIn && activePortal === 'owner' && currentScreen === 'store'"),
    'App.tsx must gate EditProductModal on authenticated Owner Hub session'
  );
  const storeCtx = read('src/context/StoreContext.tsx');
  assert.ok(
    storeCtx.includes("localStorage.removeItem('np_active_portal_v1')"),
    'StoreContext must clear stale np_active_portal_v1 when session is unauthenticated'
  );
});

// ── 18. Deep Role/Portal Isolation & Backend Security Hardening ─────────────
check('All staff/customer modals, review moderation, order shortcuts, SSE guests, and PIN resets enforce strict isolation', () => {
  for (const rel of [
    'src/components/StaffModals.tsx',
    'src/components/ProductFeedback.tsx',
    'src/components/ProductFullViewModal.tsx',
    'src/components/OrderConfirmModal.tsx',
    'src/components/EditProfileModal.tsx',
    'src/components/DirectMessageModal.tsx'
  ]) {
    const src = read(rel);
    assert.ok(
      src.includes("currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn"),
      `${rel} must gate owner UI strictly on currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn`
    );
  }
  const appTsx = read('src/App.tsx');
  assert.ok(
    appTsx.includes("currentScreen === 'store' && activePortal === 'owner' && isOwnerLoggedIn") &&
      !appTsx.includes('{(isOwnerLoggedIn || isServiceLoggedIn) && (\n        <ChunkErrorBoundary'),
    'App.tsx must mount StaffModals strictly for authenticated Owner in store screen, never for Manager or WelcomeScreen'
  );
  assert.ok(
    appTsx.includes("isCustomerChatOpen && currentScreen === 'store' && activePortal === 'customer' && isCustomerAuthenticated") &&
      appTsx.includes("isManagerChatOpen && currentScreen === 'store' && ((activePortal === 'owner' && isOwnerLoggedIn) || (activePortal === 'service' && isServiceLoggedIn))"),
    'App.tsx must strictly gate CustomerDirectChatModal and ManagerMessageBoxModal by screen, portal, and auth'
  );
  const toolShell = read('src/components/OwnerToolShell.tsx');
  assert.ok(
    toolShell.includes('if (disableClose || nextId === toolId || !isOwnerLoggedIn) return;'),
    'OwnerToolShell must verify isOwnerLoggedIn before switching tools or portal'
  );
  const serverSrc = read('server.ts');
  assert.ok(
    serverSrc.includes("gv: role === 'guest' ? -1 : shared.gv") && serverSrc.includes("ov: role === 'guest' ? -1 : shared.ov"),
    'server.ts must redact gv and ov counters for unauthenticated guest SSE clients'
  );
  const custAccSrc = read('src/server/routes/customeraccounts.ts');
  assert.ok(
    custAccSrc.includes('revokeCustomerSessions(acct.customerNumber)') &&
      custAccSrc.includes('revokeCustomerSessions(acct.customerNumber, currentSession?.token)'),
    'customeraccounts.ts must revoke prior/other customer sessions on PIN reset and PIN change'
  );
  const pushSrc = read('src/push/serverPush.ts');
  assert.ok(
    pushSrc.includes('export function isSafePushEndpoint') && pushSrc.includes('export async function verifyPushEndpointDns'),
    'serverPush.ts must export SSRF endpoint and DNS validators'
  );
});

// ── 19. Mobile Boot Bundle Guard: Lazy-Split Anime Worlds (JS + CSS) & Owner Cropper ──
check('Anime world overlays, stages, world CSS, and SquareCropHost stay lazy-split out of initial boot bundle', () => {
  const appTsx = read('src/App.tsx');
  for (const name of [
    'SquareCropHost',
    'TsukuyomiWorldOverlay',
    'BaryonWorldOverlay',
    'JiraiyaWorldOverlay',
    'HinataWorldOverlay',
    'ShadowMonarchWorldOverlay',
    'SaitamaWorldOverlay',
    'WorldBlastStage',
    'WorldAmbientStage'
  ]) {
    assert.ok(
      appTsx.includes(`const ${name} = lazyNamed(`),
      `src/App.tsx must lazy-load ${name} via lazyNamed()`
    );
    assert.ok(
      !new RegExp(`import\\s*\\{[^}]*\\b${name}\\b`).test(appTsx),
      `src/App.tsx must not eagerly import ${name}`
    );
  }
  assert.ok(appTsx.includes('worldFxAllowed'), 'src/App.tsx must gate world overlays on worldFxAllowed');
  const coreCss = read('src/index.css');
  for (const [cssFile, compFile, token] of [
    ['src/styles/worlds/tsukuyomi.css', 'src/components/TsukuyomiWorldOverlay.tsx', '@keyframes npTsukuyomiBuildupVignette'],
    ['src/styles/worlds/baryon.css', 'src/components/BaryonWorldOverlay.tsx', '@keyframes npBaryonBuildupVignette'],
    ['src/styles/worlds/jiraiya.css', 'src/components/JiraiyaWorldOverlay.tsx', '@keyframes npJiraiyaGatherRing'],
    ['src/styles/worlds/hinata.css', 'src/components/HinataWorldOverlay.tsx', '@keyframes npHinataCurtainLeft'],
    ['src/styles/worlds/shadowMonarch.css', 'src/components/ShadowMonarchWorldOverlay.tsx', '@keyframes npMonarchSummonVignette'],
    ['src/styles/worlds/saitama.css', 'src/components/SaitamaWorldOverlay.tsx', '@keyframes npSaitamaLiveQuake'],
    ['src/styles/worlds/worldBlast.css', 'src/components/WorldBlastStage.tsx', '@keyframes npWorldHeaderJoltHeavy']
  ] as const) {
    const worldCss = read(cssFile);
    assert.ok(worldCss.includes(token), `${cssFile} must contain ${token}`);
    assert.ok(!coreCss.includes(token), `src/index.css must not inline ${token} (keep it lazy in ${cssFile})`);
    assert.ok(
      read(compFile).includes(path.basename(cssFile)),
      `${compFile} must import ${cssFile}`
    );
  }
});

// ── 20. Wave 2 Boot Bundle Guard & Combined Bag Checkout Ergonomics ──────────
check('Boot modules stay decoupled from heavy audio/blast/owner utilities and ShoppingBagTab supports promo codes', () => {
  assert.ok(fs.existsSync(path.join(root, 'src/utils/worldFxBridge.ts')), 'src/utils/worldFxBridge.ts must exist');

  for (const rel of [
    'src/App.tsx',
    'src/context/StoreContext.tsx',
    'src/context/storeAuthActions.ts',
    'src/components/StoreHeader.tsx',
    'src/components/MobileStickyBagBar.tsx'
  ]) {
    const src = read(rel);
    assert.ok(
      !/^\s*import\s+[^'"]*['"][^'"]*(?:customGridAudio|worldBlastOrchestrator)['"]/m.test(src),
      `${rel} must not statically import customGridAudio or worldBlastOrchestrator (use worldFxBridge / lazy import)`
    );
  }

  const storeCtx = read('src/context/StoreContext.tsx');
  for (const mod of ['sizeChartAiService', 'imageOptimizer', 'shopBackup', 'storeBackupActions']) {
    assert.ok(
      !new RegExp(`^\\s*import\\s+(?!type\\b)[^'"]*['"][^'"]*${mod}['"]`, 'm').test(storeCtx),
      `src/context/StoreContext.tsx must not statically value-import ${mod}`
    );
  }

  const catalogActions = read('src/context/storeCatalogActions.ts');
  assert.ok(
    !/^\s*import\s+(?!type\b)[^'"]*['"][^'"]*sizeChart['"]/m.test(catalogActions),
    'src/context/storeCatalogActions.ts must not statically value-import sizeChart'
  );

  const viteCfg = read('vite.config.ts');
  assert.ok(!viteCfg.includes('/src/components/OwnerToolShell'), 'vite.config.ts must not force OwnerToolShell into app-core');
  assert.ok(!viteCfg.includes('/src/utils/sizeChart'), 'vite.config.ts must not force sizeChart into app-core');

  const bagTab = read('src/components/ShoppingBagTab.tsx');
  assert.ok(bagTab.includes('data-testid="bag-promo-input"'), 'ShoppingBagTab must render combined-bag promo code input');
  assert.ok(bagTab.includes('checkPromoCode'), 'ShoppingBagTab must validate combined-bag promo codes via checkPromoCode');
  assert.ok(bagTab.includes('Add Delivery Address'), 'ShoppingBagTab must offer 1-tap Add Delivery Address CTA when address is missing');
});

// ── 21. Wave 3 Split Guard: Per-Tool Lazy StaffModals, Lazy Grid HUD & Trimmed CSS ──
check('StaffModals lazy-splits all 10 owner tools, ProductCatalog lazy-loads CustomerGridPopupHud, and non-boot CSS stays extracted', () => {
  const staffModals = read('src/components/StaffModals.tsx');
  for (const name of [
    'CategorySaleModal',
    'StoreCustomizerModal',
    'ManageTitlesModal',
    'DataResetBackupModal',
    'OperationsCenterModal',
    'AndroidIntegrationModal',
    'OwnerProfileModal',
    'OwnerBlacklistModal',
    'PromoCodesModal',
    'OwnerSeoLaunchModal'
  ]) {
    assert.ok(
      staffModals.includes(`const ${name} = lazyNamed(`),
      `src/components/StaffModals.tsx must lazy-load ${name} via lazyNamed()`
    );
    assert.ok(
      !new RegExp(`^\\s*import\\s*\\{[^}]*\\b${name}\\b`, 'm').test(staffModals),
      `src/components/StaffModals.tsx must not statically import ${name}`
    );
  }

  const catalog = read('src/components/ProductCatalog.tsx');
  assert.ok(
    catalog.includes('const CustomerGridPopupHud = lazyNamed('),
    'src/components/ProductCatalog.tsx must lazy-load CustomerGridPopupHud via lazyNamed()'
  );
  assert.ok(
    !/^\s*import\s*\{[^}]*\bCustomerGridPopupHud\b/m.test(catalog),
    'src/components/ProductCatalog.tsx must not statically import CustomerGridPopupHud'
  );

  const coreCss = read('src/index.css');
  const gridHudCss = read('src/styles/customGridHud.css');
  const ownerEditCss = read('src/styles/ownerEditModal.css');
  assert.ok(gridHudCss.includes('@keyframes npGridPopupSpringIn'), 'src/styles/customGridHud.css must contain @keyframes npGridPopupSpringIn');
  assert.ok(!coreCss.includes('@keyframes npGridPopupSpringIn'), 'src/index.css must not inline @keyframes npGridPopupSpringIn');
  assert.ok(ownerEditCss.includes('@keyframes editModalSpringIn'), 'src/styles/ownerEditModal.css must contain @keyframes editModalSpringIn');
  assert.ok(!coreCss.includes('@keyframes editModalSpringIn'), 'src/index.css must not inline @keyframes editModalSpringIn');
  assert.ok(read('src/components/CustomerGridPopupHud.tsx').includes('customGridHud.css'), 'CustomerGridPopupHud.tsx must import customGridHud.css');
  assert.ok(read('src/components/CustomGridModal.tsx').includes('customGridHud.css'), 'CustomGridModal.tsx must import customGridHud.css');
  assert.ok(read('src/components/EditProductModal.tsx').includes('ownerEditModal.css'), 'EditProductModal.tsx must import ownerEditModal.css');
  assert.ok(read('src/components/OwnerHubPortal.tsx').includes('ownerEditModal.css'), 'OwnerHubPortal.tsx must import ownerEditModal.css');
});

console.log(`\n✔ Frontend UI Shield passed (${passed}/${passed} checks).`);




