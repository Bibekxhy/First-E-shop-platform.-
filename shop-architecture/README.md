# Shop Architecture & System Blueprint (Living Master README)

> **Operational Standard — Mandatory Living Document**
> Every contributor — **human developer or AI coding agent** — MUST read this document before making architectural changes and MUST update the relevant sections and the **Change Log** at the bottom of this file after **every single new feature, refactor, route change, schema change, or bug fix** merged into the shop.

**Last Verified Against Codebase:** `2026-12-09`  
**Codebase Scale Snapshot:** 310 TypeScript/TSX source files (~108,200 LOC in `src/` + `server.ts`), 100 React components, 8 custom hooks, 15 server route modules, 36 server logic modules, 27 ops/resilience modules, 153 test/rehearsal/tooling scripts.

---

## 1. Executive Summary — What This Application Is

This is a **single-tenant, full-stack e-commerce clothing storefront and operations suite** built for one shopkeeper (configured via `src/shopConfig.ts`; live owner edits stored in runtime settings always override starting defaults).

It unifies **five roles/surfaces** inside one React SPA + one Node/Express server:

| Portal / Surface | Primary Users | Core Capabilities |
|---|---|---|
| **Customer Storefront** | Shoppers (Web & PWA) | Browse 1–4 column pinch/toggle grid, category & subcategory swipe, filters, category/storewide sales, full-screen product detail view, 1-tap favourites, size & fit guide, Cash-on-Delivery checkout, WhatsApp inquiry/sharing, ratings & reviews, Customer Bag (`CustomerOrdersModal`), live delivery tracking, and direct shop chat |
| **Public SEO Routes** | Search engines & shared links | Clean `/product/:slug` (`SharedProductView`) and `/category/:slug` (`SharedCategoryView`) pages with server-rendered OpenGraph/Twitter meta cards (`src/server/seoEngine.ts`) |
| **Owner Hub** | Store owner | Catalog & variant group uploads (with automatic 1000×1000 square crop), combo set builder, category/storewide sales engine, promo codes, store customizer & themes, order management, customer accounts & blacklisting, direct chat replies, email/SMTP setup, sales insights, backup/restore, and Operations Center |
| **Manager / Service Portal** | Staff / customer service | Order queue management across statuses, read-only product code lookup (`ManagerProductLookup`), direct customer messaging, stock handling, and delivery dispatch |
| **Mobile & Driver Integration** | Android companion app / drivers | Token/key-authenticated REST APIs under `/api/v1/integration/*` and `/api/v1/driver/*`, OpenAPI machine registry (`src/integration/`), and live GPS delivery tracking (`src/server/tracking.ts`) |

---

## 2. Technology Stack & Runtime Model

- **Frontend:** React 19 + TypeScript + Vite 8 + Tailwind CSS v4 (`@tailwindcss/vite`) + `lucide-react` + `motion`
- **Backend:** Single-process Express 4 server (`server.ts`, run via `tsx server.ts` on port `3000`)
  - In development, Express mounts `vite.middlewares` directly (HMR disabled in AI Studio iframe).
  - In production (`npm start`), Express serves the pre-built `dist/` bundle alongside all `/api/*` endpoints.
- **State & Sync Model:**
  - Server holds authoritative live state in the in-memory `shared` object inside `server.ts`.
  - **CRITICAL CONSTRAINT:** Because live state lives in process memory, the service MUST run as a **single Node instance** (do not horizontally scale across multiple stateless replicas without re-architecting persistence/state).
  - Clients bootstrap from `GET /api/sync` and receive live updates via Server-Sent Events (`/api/sync/stream`) with polling fallback.
- **Persistence Layers (3-Tier Architecture):**
  1. **Local Durable Disk (`DATA_DIR`, default `./data/`, never committed to git):** Atomic writes with `.bak` and daily snapshots via `src/storage/durableStore.ts` (`store.json`, `customers_orders.json`, `credentials.json`, `sessions.json`, `img/`, `backups/`, `trash.json`).
  2. **Firestore Cloud Mirror (`src/ops/durable/`):** Mirrors catalog, settings, customers, orders, credentials, and photos so container disk wipes recover automatically. Includes boot protection that pauses mirror sync if local disk boots empty while cloud has data.
  3. **Supabase Persistence Layer (`src/db/`):** Additional repository/storage/write-queue modules (`supabaseRepo.ts`, `supabaseStorage.ts`, `supabaseWriteQueue.ts`, `supabaseBackfill.ts`) for optional Postgres/Storage mirroring and backup drills.
- **AI & Messaging Integrations:**
  - Storefront AI chatbot (`src/chatbot/`): Gemini → Grok → OpenRouter provider chain with topic filtering, deterministic FAQ shortcuts, and reply caching.
  - Web Push (`web-push`), SMTP / Gmail transactional mail (`nodemailer`, `src/server/codeMail.ts`, `src/ops/emailQueue.ts`), WhatsApp deep links (`src/utils/whatsapp.ts`).
- **Payments:** Currently **Cash on Delivery (COD) only**. Online payment modules in `src/payments/` exist but are intentionally switched off (see `PAYMENTS.md`).

---

## 3. Complete Folder & Module Map

```text
/
├── server.ts                    # Main Express server entry (3,191 LOC): in-memory `shared` store,
│                                # disk persistence (`persistShared`/`flushShared`), sessions, route wiring
├── index.html                   # SPA entry HTML + SEO metadata
├── package.json                 # Scripts & dependencies (prebuild runs check:protected!)
├── vite.config.ts               # Vite + Tailwind v4 build config
├── tsconfig.json                # Client TypeScript config (NOTE: strict mode is currently OFF)
├── tsconfig.server.json         # Server TypeScript config
├── shop-architecture/
│   └── README.md                # THIS FILE — living master blueprint (update after every change)
├── ARCHITECTURE.md              # Legacy high-level overview (superseded by shop-architecture/README.md)
├── PROTECTED_FEATURES.md        # Non-negotiable features enforced by CI & prebuild check
├── NEW_SHOP.md                  # Cloned-shop white-labeling guide
├── PAYMENTS.md                  # Notes on disabled online payments (COD-only mode)
├── SCALING.md                   # Scaling notes & single-instance constraints
├── docs/
│   └── OPERATIONS.md            # Incident runbook, cloud recovery, and disk-wipe protection
├── public/                      # Static assets, icons, audio alerts, PWA manifest & `sw.js`
├── scripts/                     # 153 automated unit tests (`test_*`), recovery rehearsals (`rehearsal_*`),
│                                # CI scripts (`ci/`), route snapshot checker (`route_table.mjs`), and tools
└── src/
    ├── main.tsx                 # React mount point
    ├── App.tsx                  # Top-level portal router & modal host (655 LOC)
    ├── index.css                # Tailwind import + custom storefront/sale/heart animations
    ├── shopConfig.ts            # Shop-specific starting identity defaults (never duplicate elsewhere)
    ├── context/
    │   └── StoreContext.tsx     # Monolithic client state & API layer (3,539 LOC)
    ├── types/
    │   └── store.ts             # Core domain types (ProductItem, ProductGroup, Order, Customer, Settings)
    ├── components/              # 100 React UI components (catalog, modals, portals, sales, tracking, sheet grab handles)
    ├── hooks/                   # 8 custom hooks (favourites, swipe nav, sheet swipe gesture, pinch grid, speech, centered nav)
    ├── utils/                   # 50 client/shared utilities (pricing, sale themes, size chart, square crop,
    │                            # WhatsApp, SEO slugs, product codes, combos, animation guardian, etc.)
    ├── data/                    # Static datasets (categories, sizes, Nepal locations, themes)
    ├── auth/                    # Owner & manager credential store (`credentialStore.ts`)
    ├── storage/                 # Atomic file store (`durableStore.ts`) & backup restore (`restoreBackup.ts`)
    ├── server/                  # 36 server business-logic modules + 15 modular route files:
    │   ├── routes/
    │   │   ├── ai.ts            # AI assistant, bulk upload helpers, smart sizing
    │   │   ├── auth.ts          # Owner/manager/customer authentication & sessions
    │   │   ├── catalog.ts       # Public & owner catalog endpoints, feedback/ratings
    │   │   ├── chatmessages.ts  # Direct customer-to-shop messaging & inbox routes
    │   │   ├── customeraccounts.ts # Customer signup, profile updates, devices, security
    │   │   ├── integration.ts   # `/api/v1/integration/*` & `/api/v1/driver/*` mobile/driver APIs
    │   │   ├── orderssync.ts    # `/api/sync`, `/api/sync/stream`, orders, groups, settings
    │   │   ├── ownerapproval.ts # Owner device/login approval workflow
    │   │   ├── ownercustomers.ts# Owner customer management & blacklisting
    │   │   ├── ownermail.ts     # Owner SMTP/Gmail configuration & email diagnostics
    │   │   ├── ownerreset.ts    # Owner passkey recovery & backup codes
    │   │   ├── profilephotos.ts # Customer profile photo upload/shrinking (flag-gated)
    │   │   ├── promos.ts        # Promo code creation, validation & release
    │   │   ├── push.ts          # Web Push VAPID keys & subscriptions
    │   │   └── stock.ts         # Inventory updates, low-stock & stock-hold operations
    │   └── (logic modules)      # `orderPricing.ts`, `orderCloudHold.ts`, `directChat.ts`, `feedback.ts`,
    │                            # `seoEngine.ts`, `realtimeHub.ts`, `loginGuard.ts`, `tracking.ts`, etc.
    ├── ops/                     # 27 ops modules: health, guardian, headAgent, repairAgents, backups,
    │   └── durable/             # Firestore cloud mirror, restore, and wipe-guard logic
    ├── db/                      # Supabase admin client, repo modules, storage mirror & write queue
    ├── chatbot/                 # Storefront chatbot UI widget + multi-provider server backend
    ├── integration/             # OpenAPI spec & feature/page registry for phone companion app
    ├── payments/                # Dormant online payment adapters (disabled)
    ├── push/                    # Push notification helpers
    └── services/                # Client service helpers
```

---

## 4. Core User & System Flows

### 4.1 Storefront Bootstrap & Real-Time Sync
1. `StoreContext.tsx` fetches `GET /api/sync` (hydrated with catalog groups, active settings, sales config, authenticated customer/owner session, orders, and chat threads).
2. A persistent SSE stream (`GET /api/sync/stream` via `src/server/realtimeHub.ts`) pushes real-time updates (new orders, status changes, price/sale edits, direct chat messages, settings changes) to connected clients, backed by a fallback poll interval.
3. **Rule on Owner Settings:** Store settings edited by the owner (shop name, contact phone, WhatsApp number, sale banners, theme) live in authoritative persisted settings and always take precedence over `src/shopConfig.ts` defaults.

### 4.2 Product Display, Full-Screen View & Favourites
- **Catalog Grid (`src/components/ProductCatalog.tsx`):** Supports 1, 2, 3, and 4-column layouts (pinch-to-zoom grid via `useGalleryPinchGrid` + column toggle buttons).
- **Corner Quick Actions (Every Product Display):**
  - Top-right vertical action stack on every card in `ProductCatalog.tsx` and `SharedCategoryView.tsx`:
    1. **Full-View Icon (`Maximize2`)** — opens `ProductFullViewModal` (or `/product/:slug` from public category view) at the card's currently visible photo slide.
    2. **Heart Icon (`Heart`)** directly beneath it — 1-tap toggle via `useFavourites()` with `HeartBurst` animation.
  - Multi-variant `+N Related` badge sits at `bottom-left` to avoid colliding with the top-left photo counter (`1/N`) or top-right Full-View + Heart buttons.
- **Full-Screen Product Detail View (`src/components/ProductFullViewModal.tsx`):**
  - Portaled full-screen overlay (`z-[58]`, cleanly below `ComboDetailModal` `z-[60]`, `SizeChartModal` `z-[90]`, and `FeedbackModal` `z-[90]`).
  - Left column (desktop sticky) / top stage (mobile): Zoomable/pannable gallery showing all slides + Front/Back/Extra angles (`allAnglesOfProduct`) + filmstrip thumbnails.
  - Right column: Availability & low-stock status, active sale pricing breakdown, selectable sizes + `Size & Fit Guide`, combo parts list (if combo), full description, delivery/COD details, live star breakdown & inline reviews (`GET /api/feedback/:productId`), related variants, and same-category recommendations.
  - Owner-only product codes (`item.code`) are strictly gated behind `isOwnerLoggedIn`.

### 4.3 Category Sales & Dynamic Pricing
- Pricing engine (`src/utils/pricing.ts` + `src/server/orderPricing.ts`) evaluates per-category sales (`settings.categorySale`) and storewide discounts consistently on both client and server.
- Visual sale experience: `StickySaleBar.tsx`, `SaleBanner.tsx`, `SaleBoard.tsx`, `SaleAmbience.tsx`, and `saleThemes.ts` (coordinated with `animationGuardian.ts` so disabled/reduced animations are respected cleanly).
- Low-stock urgency badges (`effectiveLowStockCount`) display on active sale cards and in full-screen product view.

### 4.4 Ordering Lifecycle & Cloud Durability Hold
1. Customer clicks **Order** (from card, full-screen view, favourites overlay, or group modal) → opens `OrderConfirmModal.tsx` (size, quantity, delivery address/GPS pin, promo code, COD total).
2. `POST /api/orders` → passes through `src/server/orderCloudHold.ts` → server recomputes prices authoritatively (`orderPricing.ts`), checks/holds stock (`stockHold.ts`), appends to `shared.orders`, flushes to `data/customers_orders.json`, and waits (up to `ORDER_CLOUD_WAIT_SECONDS`, default 4s) for cloud mirror confirmation before acknowledging placement.
3. Order tracking and history appear inside **Customer Bag (`CustomerOrdersModal.tsx`)**, featuring mobile bottom-sheet UX, live tab counts, active summary strip, compact expandable past orders, mini-receipt view, tap-to-zoom photos, 1-tap Order Again, tap-to-copy order IDs, quick address editing, and direct driver contact.

### 4.5 Direct Customer–Shop Chat
- Implemented in `src/server/directChat.ts`, `src/server/routes/chatmessages.ts`, `StoreContext.tsx`, and `CustomerOrdersModal.tsx` / `CustomerInbox.tsx`.
- Supports newly registered customer accounts cleanly (ensuring the message composer always renders even before the first message exists) and survives live sync refreshes without disappearing.

### 4.6 Unified Sheet Swipe Gestures (Tools & Shop Icon Tabs)
- Implemented via `src/hooks/useSheetSwipeGesture.ts` and `src/components/SheetGrabHandle.tsx` (`SheetGrabHandle` + `SheetFullScreenButton`).
- **Swipe down** on the top grab handle / header (`data-sheet-drag-zone="true"`), or from the top of scrolled content (`scrollTop <= 1`), interactively drags the sheet downward and closes it with a smooth slide-out.
- **Swipe up** on the handle/header expands the tool or icon tab smoothly to full screen (`100dvh × 100vw`); tapping the grab handle or header full-screen icon toggles back to default sheet height.
- Strictly vertically axis-locked (`|Δy| > |Δx| * 1.3`) so horizontal tool swiping in `OwnerToolShell`, sub-category swiping (`useSwipeNav`), tab strips, inputs, and normal vertical list scrolling are never interrupted.
- Wired across all Owner Hub tools (`OwnerToolShell`, `OperationsCenterModal`, `AIBulkUploadModal`, `ActiveCustomersModal`, `HomeThemeModal`) and all shop icon tabs & modals (`CustomerOrdersModal`, `DirectMessageModal` customer & manager boxes, `CustomerInbox`, `EditProfileModal`, `OrderManagementModal`, `OwnerProfileModal`, `ReportProblem`, `ProductFeedback` customer & owner reviews, `OrderConfirmModal`, `VisualSearchModal`, `SizeChartModal`, `GroupFloatingModal`, and `ChatbotWidget` swipe-down-to-close only).
- **Three-Line Navigation Slider (`src/components/SlideMenuDrawer.tsx`):** Across all hubs (Customer Shop, Owner Hub, Manager Hub), the three-line slider always stays at its default drawer width (`w-[72vw] min-w-[236px] max-w-[272px]`) and does **not** expand to full screen or use vertical swipe-up/swipe-down gestures. On mobile devices, swiping **right from the left edge of the screen** (`clientX <= 30px`) opens the slider at its default size, and swiping **left** closes it.
- **Chatbot Window & Swipeable Floating Bar (`src/chatbot/ChatbotWidget.tsx`):** Full-screen mode is disabled on the chatbot dialog (`enableExpand: false`, no full-screen toggle button). When minimized, swiping the floating `"Ask AI"` bar **to the right** hides it off-screen, leaving only a luminous **light blue edge line and glowing animated particles** visible along the right screen edge; swiping that line **back to the left** restores the floating bar.

---

## 5. Non-Negotiable Protected Invariants (DO NOT BREAK)

Before editing core files, verify these hard rules (enforced automatically by `npm run check:protected` during `npm run build` and CI):

1. **Sub-category swipe navigation** (`useSwipeNav` + `ref={swipeRef}` + `<SwipeHint />`) must remain wired in `ProductCatalog.tsx`, `OwnerHubPortal.tsx`, and `CustomerServicePortal.tsx`, preserving `data-prevent-subcat-swipe="true"` and `touch-pan-y`.
2. **Atomic durable storage** (`src/storage/durableStore.ts`) and flush-before-reply semantics must never be replaced with raw `fs.writeFileSync`.
3. **Owner-only Product Codes** (`104A`, `202A`, etc.): auto-assigned, immutable, shown **only** in Owner Hub (and read-only in `ManagerProductLookup`), **never** exposed to customers in catalog cards or full-screen product views.
4. **1000×1000 Square Product Photos:** All product uploads pass through `CompressingReader` / `compressImageFile` (`src/utils/squareImage.ts`, `SquareCropHost.tsx`). Only logos, category tiles, and stickers opt out (`{ square: false }`).
5. **Canonical Order Status Helpers:** Always derive customer-facing status labels/colors from `src/utils/orderStatus.ts` (`orderStatusInfo`), never hardcode stale fallback strings.
6. **Route Snapshot Protection:** If you intentionally add, rename, or remove an Express route, update `scripts/route_table.snapshot.txt` via `scripts/route_table.mjs` so route regression tests remain accurate.
7. **Single-Shop Config Isolation:** Never hardcode shop branding/contacts across components; use `settings` (with `src/shopConfig.ts` fallback).

---

## 6. Honest Complexity Hotspots & Technical Debt (Read Before Refactoring)

Contributors should be aware of these real architectural rough edges so they don't break working behavior:

| Hotspot | Current Size / Metric | Why It Requires Care |
|---|---|---|
| `src/context/StoreContext.tsx` | **3,338 lines** | Holds client state, auth, sync, and SSE; order/stock/inbox actions (`storeOrderActions.ts`), direct chat actions (`storeDirectChatActions.ts`), catalog actions (`storeCatalogActions.ts`), category actions (`storeCategoryActions.ts`), and backup actions (`storeBackupActions.ts`) are extracted into dedicated typed modules. Memoization mistakes or unstable effect dependencies can trigger render/fetch loops across the whole app. |
| `server.ts` | **3,191 lines** | Owns the global `shared` state object, persistence timers, middleware order, and route registration. Add new HTTP handlers in `src/server/routes/`, NOT inline in `server.ts`. |
| `src/components/ProductCatalog.tsx` | **2,502 lines** | Combines search, filters, categories, pinch-grid columns, swipe nav, cards, menus, sales banners, and modals. |
| `src/components/CustomerServicePortal.tsx` | **2,293 lines** | Dense manager order/dispatch workflow with swipe status filters. |
| `src/components/OwnerHubPortal.tsx` | **1,712 lines** | Full owner management dashboard and inline editing tools. |
| TypeScript Strictness | **6 strictness flags ON** (`strictFunctionTypes`, `strictBindCallApply`, `noImplicitThis`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `forceConsistentCasingInFileNames`) | Both client (`tsconfig.json`) and server (`tsconfig.server.json`) enforce these 6 strict flags. Core shared hooks/utilities are strictly typed; legacy `strictNullChecks` remains gradual. Write all new code cleanly typed with zero `any`. |
| Persistence & Multi-Instance Topology | **Unified via `OPS_DURABLE_BACKEND`** (`persistenceTopology.ts`) + **503 Draining** | Single-writer Node instance (`max-instances=1` on Cloud Run) with explicit authoritative cloud mirror (`supabase` / `firestore` / `file`) and zero-data-loss graceful shutdown flushing before exit. See `SCALING.md` before enabling `max-instances > 1`. |
| Frontend UI & Regression Coverage | **Unified 12-suite shield (`npm test`)** | Combines server integration suites + real React SSR / dialog accessibility / SEO / strictness guardrails (`scripts/test_ui_shield.tsx`) + persistence topology & draining checks (`scripts/test_persistence_topology.ts`). |

---

## 7. Standard Verification Commands

Run these checks before considering any change complete:

| Command | Purpose |
|---|---|
| `npm run lint` | TypeScript check for both client (`tsconfig.json`) and server (`tsconfig.server.json`) |
| `npm run check:protected` | Verifies all protected owner invariants (`scripts/check_protected_features.mjs`) |
| `npm run test:ui` | Runs React SSR component, dialog focus-trap accessibility, media LCP, AI model & SEO UI shield (`scripts/test_ui_shield.tsx`) |
| `npm test` | Runs the unified 12-suite Core, Persistence & UI Regression Test Shield (`scripts/test_regression_shield.mjs`) |
| `npm run build` | Runs `prebuild` (`check:protected`) + production Vite bundle (`dist/`) |
| `npx tsx scripts/test_<name>.ts` | Run targeted unit/integration test scripts (e.g. `test_direct_chat.ts`, `test_order_pricing.mjs`) |
| `node scripts/ci/e2e.mjs` | Full end-to-end server test against an isolated temporary data folder |

---

## 8. Mandatory Update Protocol (How to Maintain This README)

Whenever **any change** is made to this codebase — whether by a human developer or an AI agent — follow this checklist before closing the task:

1. **New component, route, util, or data layer?** Add/update its entry in **Section 3 (Folder & Module Map)** and **Section 4 (Core User & System Flows)**.
2. **Changed a protected rule, modal z-index layer, or persistence behavior?** Update **Section 4** and **Section 5**.
3. **Refactored or shrunk/grew a major monolith file?** Update the line counts in **Section 6**.
4. **Always append a dated row to the Change Log below** summarizing *what* changed, *which files* were touched, and *why*.

---

## 9. Living Change Log

| Date (YYYY-MM-DD) | Area | Summary of Change | Key Files Touched |
|---|---|---|---|
| `2026-12-13` | Universal Hold-to-Open & Combo Inside-Card Zoom | Extended press-and-hold on product cards to open `ProductFullViewModal` across all existing and future single, double/group, and combo products: added `[data-allow-long-press="true"]` support and extended pointerup/blur suppression in `src/hooks/useLongPress.ts`, suppressed mobile touch-callout/drag in `src/index.css` and `src/components/LazyProductImage.tsx`, added `data-allow-long-press="true"` to `ComboCardShowcase.tsx` and product titles in `ProductCatalog.tsx`, fixed invisible mobile edge arrow hit-testing (`pointer-events-none sm:group-hover:pointer-events-auto`) on multi-image cards in `ProductCardImageGallery.tsx`, and wired `useLongPress` in `GroupFloatingModal.tsx` and `WelcomeScreen.tsx`. Added full inside-card zoom controls (`ZoomOut`, `RotateCcw`, `ZoomIn`, `%` readout, `Maximize2` full-screen toggle, angle chevrons, pinch/double-tap zoom, and hold-to-open-full-page) directly inside `ComboDetailModal.tsx` aligned with `ImageZoomModal.tsx` (without external card zoom buttons), and added regression coverage in `scripts/test_ui_shield.tsx`. | `src/hooks/useLongPress.ts`, `src/index.css`, `src/components/LazyProductImage.tsx`, `src/components/ComboCardShowcase.tsx`, `src/components/ProductCardImageGallery.tsx`, `src/components/ProductCatalog.tsx`, `src/components/GroupFloatingModal.tsx`, `src/components/WelcomeScreen.tsx`, `src/components/ComboDetailModal.tsx`, `scripts/test_ui_shield.tsx`, `shop-architecture/README.md` |
| `2026-12-13` | Supabase Boot Schema-Pending Circuit Breaker | Fixed startup race/spam errors when Supabase tables are not created yet (`Could not find the table 'public.volatile_security_state' / 'public.promo_redemptions' / 'public.staff_credentials' / 'public.store_settings' in the schema cache` and `saveVolatileParts` 6x retry loop): added `markSupabaseSchemaPending()`, `clearSupabaseSchemaPending()`, `isSupabaseSchemaPending()`, and `isSupabaseSchemaMissingError()` in `src/db/supabaseAdmin.ts`, tripped the circuit breaker in `src/db/supabaseWriteQueue.ts` and `src/db/supabaseBackfill.ts` (`media synced` now reports actual `mediaErrors` instead of counting pending schema as an error), skipped `hydrateAllFromSupabase()` in `server.ts` while schema is pending, and added regression assertions in `scripts/test_supabase_repo.ts`. | `src/db/supabaseAdmin.ts`, `src/db/supabaseWriteQueue.ts`, `src/db/supabaseBackfill.ts`, `server.ts`, `scripts/test_supabase_repo.ts`, `shop-architecture/README.md` |
| `2026-12-13` | iOS Home-Screen Icon (`apple-touch-icon.png`) | Generated missing 180×180 `public/assets/apple-touch-icon.png` from `public/assets/logo-192.png` so `<link rel="apple-touch-icon">` in `index.html` resolves cleanly in both `public/` and `dist/`. | `public/assets/apple-touch-icon.png`, `shop-architecture/README.md` |
| `2026-12-13` | Firebase Auth Production CSP Fix (`auth/internal-error`) | Fixed `Firebase: Error (auth/internal-error)` when clicking `Select Gmail from your phone` on published/production builds: added explicit (non-wildcard) Firebase Auth & Firestore hosts (`https://apis.google.com`, `https://accounts.google.com`, `https://identitytoolkit.googleapis.com`, `https://securetoken.googleapis.com`, `https://firestore.googleapis.com`, `https://www.googleapis.com`, and `authDomain` / `.firebaseapp.com` / `.web.app` resolved dynamically from `firebase-applet-config.json`) to `script-src`, `frame-src`, and `connect-src` in `src/server/securityHeaders.ts`. Improved `formatGooglePickerError()` in `src/firebase.ts` for `auth/internal-error`, `auth/operation-not-allowed`, and `auth/web-storage-unsupported`, updated `scripts/test_security_headers.ts`, and wired it into `scripts/test_regression_shield.mjs`. | `src/server/securityHeaders.ts`, `src/firebase.ts`, `scripts/test_security_headers.ts`, `scripts/test_regression_shield.mjs`, `shop-architecture/README.md` |
| `2026-12-13` | Cloud Run Build Size & Media Optimization | Removed 53 unreferenced orphaned assets (~39.9 MB across `public/assets/aistudio/` and `design/category-sticker-sheet.png`), palette-compressed the 7 active oversized banner/OOS PNGs and `public/assets/categories/combo.png` via `sharp` (`1031 KB` → `11.9 KB`, `aistudio/` `50 MB` → `836 KB`), re-encoded `public/guide/customer-guide.mp4` (`13.1 MB` → `5.5 MB`) and `public/guide/owner-guide.mp4` (`10.6 MB` → `4.6 MB`) via `ffmpeg` (`faststart` + H.264/AAC), and moved lint/type-only packages (`eslint`, `@firebase/eslint-plugin-security-rules`, `@types/web-push`) from `dependencies` to `devDependencies` in `package.json`, cutting `public/` from `81 MB` to `18 MB` and keeping the full production bundle far below the 250 MB Cloud Run publishing limit. | `package.json`, `public/assets/aistudio/*`, `public/assets/categories/combo.png`, `public/guide/customer-guide.mp4`, `public/guide/owner-guide.mp4`, `shop-architecture/README.md` |
| `2026-12-13` | Persistence Unification & Multi-Instance Scalability (Step 8) | Created `src/ops/durable/persistenceTopology.ts` as the single source of truth for authoritative cloud mirror selection (`OPS_DURABLE_BACKEND=auto|supabase|firestore|file|none`), dual-cloud ambiguity detection, `OPS_DURABLE_DIR` path confinement, and multi-instance readiness metadata; wired it into `src/ops/durable/index.ts` and `src/ops/goLiveCheck.ts`. Fixed the graceful shutdown race condition in `server.ts` so `SIGTERM`/`SIGINT` is idempotent, immediately flips `/health`, `/healthz`, and `/api/health` to HTTP `503` (`draining`) with `Cache-Control: no-store`, stops durable timers, and awaits in-flight image uploads, queued Supabase writes, and a final cloud mirror push (bounded by a 4s deadline) before exiting. Updated `.env.example`, `SCALING.md`, and added `scripts/test_persistence_topology.ts` into the unified 12-suite `npm test` shield. | `src/ops/durable/persistenceTopology.ts`, `src/ops/durable/index.ts`, `src/ops/health.ts`, `src/ops/index.ts`, `src/ops/goLiveCheck.ts`, `server.ts`, `.env.example`, `SCALING.md`, `scripts/test_persistence_topology.ts`, `scripts/test_regression_shield.mjs`, `shop-architecture/README.md` |
| `2026-12-13` | Code Modularization & TypeScript Hardening (Step 7) | Enabled 6 compiler strictness flags in `tsconfig.json` (inherited by `tsconfig.server.json`): `strictFunctionTypes`, `strictBindCallApply`, `noImplicitThis`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, and `forceConsistentCasingInFileNames`, and added explicit `override` modifiers to `ChunkErrorBoundary` in `src/App.tsx`. Modularized `src/context/StoreContext.tsx` (trimmed from 3,748 to 3,338 lines) by extracting strictly typed `src/context/storeOrderActions.ts` (promo validation, order placement/cancellation, status batching, inbox read, stock cascade) and `src/context/storeDirectChatActions.ts` (direct chat read/send/open/close). Eliminated unsafe `any` usages across core shared utilities & hooks (`useSpeechRecognition.ts`, `deliveryPin.ts`, `lazyRetry.ts`, `stockCascade.ts`, `insights.ts`, `shareProduct.ts`, `orderNotifications.ts`) and locked the hardened flags + modularization into `scripts/test_ui_shield.tsx`. | `tsconfig.json`, `src/App.tsx`, `src/context/StoreContext.tsx`, `src/context/storeOrderActions.ts`, `src/context/storeDirectChatActions.ts`, `src/hooks/useSpeechRecognition.ts`, `src/utils/deliveryPin.ts`, `src/utils/lazyRetry.ts`, `src/utils/stockCascade.ts`, `src/utils/insights.ts`, `src/utils/shareProduct.ts`, `src/utils/orderNotifications.ts`, `scripts/test_ui_shield.tsx`, `shop-architecture/README.md` |
| `2026-12-13` | Automated UI & Regression Test Shield (Step 6) | Created `scripts/test_ui_shield.tsx` combining real React SSR rendering (`renderToStaticMarkup` for `LazyProductImage`, `CatalogSkeleton`, `SwipeHint`, `ShopName`), dialog `useDialogA11y` + `aria-modal` checks across all 9 core modal modules, and automated guardrails for Checkout, Staff Order/Inventory Ergonomics, AI Model Compliance, Direct Messaging, LCP Media, and SEO/Manifest parity. Created unified 11-suite runner `scripts/test_regression_shield.mjs` and wired `npm test`, `npm run test:core`, and `npm run test:ui` in `package.json`. Fixed 3 real pre-existing regressions caught by the new shield: compressed oversized 1.1 MB category sticker `AIRetouch_20261210_171137368_797241a6.png` to 14.7 KB, unified duplicate `/sw.js` route registration in `server.ts` + refreshed `scripts/route_table.snapshot.txt`, and fixed free-delivery FAQ copy in `src/chatbot/server/faqAnswers.ts`. | `scripts/test_ui_shield.tsx`, `scripts/test_regression_shield.mjs`, `package.json`, `server.ts`, `scripts/route_table.snapshot.txt`, `src/chatbot/server/faqAnswers.ts`, `public/assets/aistudio/AIRetouch_20261210_171137368_797241a6.png`, `shop-architecture/README.md` |
| `2026-12-13` | Performance, Media & SEO Perfection (Step 5) | Fixed the above-the-fold LCP lazy-loading bug in `LazyProductImage.tsx` so `eager` / `fetchPriority="high"` images load eagerly (`loading="eager"`, `decoding="auto"`) and added graceful `/assets/product-fallback.svg` fallback on image load errors. Prioritized top visible product images in `WelcomeScreen.tsx` (Available Now strip) and `SharedCategoryView.tsx` (top 4 category cards with error fallback). Upgraded `index.html` with static OpenGraph/Twitter image tags, a static `ClothingStore` JSON-LD fallback (cleanly replaced by server SSR tags), adaptive light/dark `theme-color`, and trimmed unused `Inter` font weights from Google Fonts. Synced `public/manifest.webmanifest` colors/description, added `og:image`/`twitter:image` syncing to `syncCategoryDocumentHead` (`shareProduct.ts`), and re-enabled `emptyOutDir: true` in `vite.config.ts` to prune accumulated stale chunks from `dist/assets/`. | `src/components/LazyProductImage.tsx`, `src/components/WelcomeScreen.tsx`, `src/components/SharedCategoryView.tsx`, `index.html`, `public/manifest.webmanifest`, `src/utils/shareProduct.ts`, `vite.config.ts`, `shop-architecture/README.md` |
| `2026-12-13` | AI Assistant & Customer Messaging Upgrade (Step 4) | Upgraded `@google/genai` to latest (`>= 2.29.1`) and migrated active Gemini model routing from `gemini-3.1-flash-lite` to `gemini-3.5-flash-lite` + `gemini-4-hydrogen` with proper `ThinkingLevel.MINIMAL` (flash-lite) / `ThinkingLevel.LOW` selection across `src/chatbot/server/chat.ts`, `src/chatbot/server/providers.ts`, and `src/server/routes/ai.ts`. Upgraded `ChatbotWidget.tsx` with `useDialogA11y` keyboard focus trapping, clean emoji-free bilingual quick suggestions, and 1-tap Copy Order Code + `View My Orders` actions on confirmed order cards. Upgraded `DirectMessageModal.tsx` with `useDialogA11y` focus traps on both Customer and Staff dialogs, context-aware customer starter prompts (Owner vs Manager), an `Unread` inbox filter toggle, clickable `tel:` + Copy Phone controls, and 1-tap staff quick-reply templates. | `package.json`, `src/chatbot/server/chat.ts`, `src/chatbot/server/providers.ts`, `src/server/routes/ai.ts`, `src/chatbot/ChatbotWidget.tsx`, `src/components/DirectMessageModal.tsx`, `shop-architecture/README.md` |
| `2026-12-13` | Owner & Staff Workflow Ergonomics (Step 3) | Upgraded `OrderManagementModal.tsx` with 1-tap Call Customer/Driver, Map Route launch, Copy Phone/Address/Token actions, elapsed wait-time SLA highlighting for older Placed orders, 2-tap `Accept All Placed` batch confirmation, and nested `useDialogA11y` focus traps. Added inventory Stock Status filters (`All Stock`, `In Stock`, `Low Stock`, `Out of Stock` with live counts), low-stock badges, Lucide search clear icon, and desktop `/` search shortcut in `OwnerHubPortal.tsx`. Wired `useDialogA11y` across all 8 Owner Hub tools via `OwnerToolShell.tsx` and added `useDialogA11y` + 1-tap Copy Phone/Address/Token/Rider actions in `CustomerServicePortal.tsx`. | `src/components/OrderManagementModal.tsx`, `src/components/OwnerHubPortal.tsx`, `src/components/OwnerToolShell.tsx`, `src/components/CustomerServicePortal.tsx`, `shop-architecture/README.md` |
| `2026-12-13` | Storefront Card Polish, Checkout Preview & Modal Accessibility (Step 2) | Refined product card hierarchy across 1–4 column grids (`ProductCatalog.tsx`) with subtle hover lift, 2-line title clamping, keyboard-accessible titles/size chips, concise 4-col low-stock copy, and dual-button layout parity in `CatalogSkeleton.tsx`. Upgraded `OrderConfirmModal.tsx` with a pre-confirm saved delivery address preview (1-tap Edit + incomplete-address alert), stacked promo/sale total savings clarity, live COD total on the confirm button, 36px+ size/quantity touch targets, and Lucide icons replacing raw emojis. Added reusable `useDialogA11y.ts` (Tab focus trap, Escape handling, focus restoration) and wired it into `OrderConfirmModal`, `CustomerOrdersModal`, `ProductFullViewModal`, and `SizeChartModal`. | `src/hooks/useDialogA11y.ts`, `src/components/ProductCatalog.tsx`, `src/components/CatalogSkeleton.tsx`, `src/components/OrderConfirmModal.tsx`, `src/components/CustomerOrdersModal.tsx`, `src/components/ProductFullViewModal.tsx`, `src/components/SizeChartModal.tsx`, `shop-architecture/README.md` |
| `2026-12-10` | Preview Iframe Crash & Stale Chunk Recovery Fix | Fixed Chrome mobile iframe sad-face (`ERR_FAILED`) crash and dual-React (`Minified React error #321`) chunk mismatch errors: removed HTML navigation (`req.mode === 'navigate'`) and `/assets/*` JS/CSS interception from `public/sw.js` (purging legacy `np-static-v2` cache on activate, keeping bounded `/api/img/*` photo caching + Web Push), served `/sw.js` with `no-cache, no-store, must-revalidate` and `updateViaCache: 'none'`, restricted `resolveStaleAssetFallback` in `server.ts` to `.css` only (returning HTTP `404` for missing `.js` chunks instead of mismatched newer JS bundles), and added `Minified React error #321` detection to `lazyRetry.ts`. | `public/sw.js`, `server.ts`, `src/utils/lazyRetry.ts`, `src/utils/orderNotifications.ts`, `shop-architecture/README.md` |
| `2026-12-09` | Product Cards, Angle Viewer, Red Wishlist Dots & Full-View Pinch Zoom | Kept only the full-screen icon (`Maximize2`) inside the top-right corner of product cards (`ProductCatalog.tsx`, `SharedCategoryView.tsx`); moved the Heart wishlist toggle into the header of `ImageZoomModal` (the interactive angle viewer opened on product card tap) alongside visual angle thumbnails; colored the 3-dot card menu trigger (`<MoreVertical />`) vibrant red whenever a product is wishlisted; upgraded `ProductFullViewModal` with focal 2-finger touch pinch-to-zoom, 2-finger trackpad pinch (`wheel` with `ctrlKey`), double-tap focal zoom, stage-bounded pan clamping, and a cohesive mobile-first structural posture; removed `"Front"`, `"Back"`, and `"Angle"` text labels across `ProductFullViewModal`, `ImageZoomModal`, and `ComboDetailModal`. | `src/components/ProductCatalog.tsx`, `src/components/SharedCategoryView.tsx`, `src/components/ImageZoomModal.tsx`, `src/components/ProductFullViewModal.tsx`, `src/components/ComboDetailModal.tsx`, `shop-architecture/README.md` |
| `2026-12-09` | Chatbot Gemini Tool-Round Timeout & Fallback Resilience | Fixed Gemini `gemini-3.1-flash-lite` tool-round timeout error by omitting `tools` on `round > 0` (preventing redundant 2nd tool calls during post-tool summary), removing fixed `maxOutputTokens: 200` from Gemini config, guaranteeing a `>= 4500ms` post-tool summary budget on `round > 0` with graceful fallback to round-0 tool results (`orderDraft` / `cards`), and increasing primary Gemini attempt timeout (`TIMEOUT_GEMINI_WITH_BACKUP_MS` from `4500ms` to `8500ms`). | `src/chatbot/server/chat.ts`, `src/chatbot/server/providers.ts`, `shop-architecture/README.md` |
| `2026-12-09` | Chatbot Window & Floating Bar Swipe UX | Removed full-screen mode from `ChatbotWidget` (`enableExpand: false`, removed `SheetFullScreenButton`) and added left/right swipe on the chatbot floating bar so swiping right hides it off-screen into a luminous light blue edge line with glowing animated particles, and swiping that line left restores the floating bar. | `src/chatbot/ChatbotWidget.tsx`, `src/components/SheetGrabHandle.tsx`, `shop-architecture/README.md` |
| `2026-12-09` | Three-Line Slider Mobile Swipe UX | Removed full-screen expansion and vertical swipe-up/swipe-down features from `SlideMenuDrawer` across all hubs (keeping all other tools unchanged), so the three-line slider always renders at its default width; replaced with mobile horizontal swipe gesture (swipe right from left screen edge `<= 30px` to open at default size, swipe left to close). | `src/components/SlideMenuDrawer.tsx`, `src/App.tsx`, `src/hooks/useSwipeNav.ts`, `shop-architecture/README.md` |
| `2026-12-09` | 10,000+ User Scale, PWA Caching & Branding | Added fingerprint-verified catalog delta caching (`gv` + `gh`) across `/api/sync` and `StoreContext.tsx` so repeat tabs and page reloads skip re-downloading unchanged product catalogs; memoized server `publicSettings` & `customerStatsNow` and throttled chat pruning on `/api/sync`; added 50k-bucket CGNAT-aware rate-limit headroom (`src/server/compress.ts`); upgraded `public/sw.js` with Cache-First static asset & bounded LRU product image caching plus Network-First navigation fallback; enabled `emptyOutDir: true` in `vite.config.ts`, removed 18.7 MB unused recording & unused `motion` dependency; fixed `"WELCOME"` header copy and unified all brand names in `src/shopConfig.ts` to `Trend Ware Nepal`. | `src/server/routes/orderssync.ts`, `src/context/StoreContext.tsx`, `src/server/compress.ts`, `public/sw.js`, `vite.config.ts`, `package.json`, `src/components/WelcomeScreen.tsx`, `src/shopConfig.ts`, `src/components/CategorySaleModal.tsx`, `src/data/guideVideo.ts`, `scripts/apply_shop_config.ts`, `shop-architecture/README.md` |
| `2026-12-09` | Sheet Swipe UX | Added unified axis-locked vertical swipe gestures (**swipe down to close**, **swipe up to expand to full screen**, plus tactile grab handle & full-screen toggle) across all Owner Hub tools (`OwnerToolShell` + standalone tools) and all shop icon tabs & modals (Customer Bag, Direct Messages, Inbox, Profile, Slide Menu, Order Queue, Owner Profile, Reports, Reviews, Checkout, Size Chart, Visual Search, Group Modal, Chatbot). | `src/hooks/useSheetSwipeGesture.ts`, `src/components/SheetGrabHandle.tsx`, `src/components/OwnerToolShell.tsx`, `src/components/CustomerOrdersModal.tsx`, `src/components/DirectMessageModal.tsx`, `src/components/CustomerInbox.tsx`, `src/components/EditProfileModal.tsx`, `src/components/SlideMenuDrawer.tsx`, `src/components/OrderManagementModal.tsx`, `src/components/OwnerProfileModal.tsx`, `src/components/ReportProblem.tsx`, `src/components/ProductFeedback.tsx`, `src/components/OperationsCenterModal.tsx`, `src/components/AIBulkUploadModal.tsx`, `src/components/ActiveCustomersModal.tsx`, `src/components/HomeThemeModal.tsx`, `src/components/OrderConfirmModal.tsx`, `src/components/VisualSearchModal.tsx`, `src/components/SizeChartModal.tsx`, `src/components/GroupFloatingModal.tsx`, `src/chatbot/ChatbotWidget.tsx`, `shop-architecture/README.md` |
| `2026-12-09` | Architecture Docs | Added top redirect notice in root `ARCHITECTURE.md` pointing all human developers and AI agents directly to `shop-architecture/README.md` as the authoritative living blueprint. | `ARCHITECTURE.md`, `shop-architecture/README.md` |
| `2026-12-09` | Architecture Docs | Created `shop-architecture/README.md` as the mandatory living blueprint for human developers and AI agents, documenting all layers, invariants, hotspots, and update protocol. | `shop-architecture/README.md`, `src/components/ProductFullViewModal.tsx` |
| `2026-12-09` | Storefront PDP & Favourites | Added corner Full-View icon (`Maximize2`) + Heart favourite button directly beneath it on every product card; built dedicated full-screen `ProductFullViewModal` with zoomable gallery, sizes, fit guide, description, inline reviews, combo parts, and related items. Enforced owner-only product code visibility. | `src/components/ProductFullViewModal.tsx`, `src/components/ProductCatalog.tsx`, `src/components/SharedCategoryView.tsx` |
| `2026-12-09` | Customer Bag UX | Upgraded Customer Bag (`CustomerOrdersModal`) with mobile bottom-sheet layout, active order summary strip, live tab counts, expandable compact history, mini-receipt, tap-to-zoom, 1-tap Order Again, tap-to-copy, address edit shortcut, and clean driver call bar. | `src/components/CustomerOrdersModal.tsx` |
| `2026-12-09` | Direct Chat & Stability | Resolved Customer Hub oscillation/crash loop, fixed jumbled sale ambience overlay text, and ensured the Customer Hub message composer persists reliably across live syncs and brand-new customer accounts. | `src/context/StoreContext.tsx`, `src/server/directChat.ts`, `src/server/routes/chatmessages.ts`, `src/components/CustomerOrdersModal.tsx`, `src/components/SaleAmbience.tsx` |
