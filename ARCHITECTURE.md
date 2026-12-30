# How this project is organised

> **Authoritative Master Blueprint:** For the complete, up-to-date architecture map, complexity hotspots, protected invariants, and mandatory post-change update protocol, read and maintain **`shop-architecture/README.md`** first. Every human developer and AI agent must update `shop-architecture/README.md` after every change.

Read this first if you are a developer new to the code. It is a map, not a tutorial: it tells you where things are and how they connect. Everything here was checked against the code when it was written; if you change the structure, update `shop-architecture/README.md`.

## What it is
A clothing-shop website for one shopkeeper: customers browse and order (cash on delivery), the owner and managers run the shop from the same site, and a phone app can talk to the same server through an integration API. It is a React single-page app plus one Node/Express server. There is no separate database server: the shop's live data is held in memory by the server, saved to JSON files, and mirrored to Firestore as a cloud copy. **One shop = one copy of this code** (see `NEW_SHOP.md`).

## Run it
| Command | What it does |
|---|---|
| `npm install` | install packages exactly as pinned in `package-lock.json` (CI uses `npm ci`) |
| `npm run dev` | start the server (`tsx server.ts`); in development it serves the site through Vite |
| `npm run build` | build the site into `dist/` (first runs `scripts/check_protected_features.mjs`) |
| `npm start` | production mode: serves `dist/` |
| `npm run lint` | type check (`tsc --noEmit`); there is no separate linter |
| `npx tsx scripts/test_<name>.ts` | run one unit test (every `scripts/test_*` file is run by CI) |
| `node scripts/ci/e2e.mjs` | start the real server on a throw-away data folder and test it end to end |

## Folder map
| Folder | What is in it |
|---|---|
| `server.ts` | the server entry (~3,520 lines): creates the shared in-memory store, saving, sessions, then **wires** everything together by calling the `register…Routes(app, {...})` functions. It should stay mostly wiring. |
| `src/server/routes/` | the 17 HTTP endpoint modules, one file per area: `orderssync.ts` (sync, orders, settings, groups), `auth.ts`, `catalog.ts`, `stock.ts`, `ai.ts`, `chatmessages.ts`, `customeraccounts.ts`, `media.ts`, `ownerapproval.ts`, `ownercustomers.ts`, `ownermail.ts`, `ownerreset.ts`, `profilephotos.ts`, `promos.ts`, `publicSeo.ts`, `push.ts`, `integration.ts` (the phone-app API under `/api/v1/…`) |
| `src/server/` (other files) | server logic those routes use: order pricing and expiry, login guard, security headers, sessions, stock holds, the order "wait for the cloud copy" middleware (`orderCloudHold.ts`), profile photos, SEO engine, realtime hub |
| `src/ops/` | operations: health checks, error log, backups, e-mail queue, crash-loop guard, self-repair agents, the Ops-center API. `src/ops/durable/` is the **cloud copy** (Firestore mirror, restore, reset protection) |
| `src/db/` | optional Supabase persistence & storage mirror layer (`supabaseRepo.ts`, `supabaseStorage.ts`, `supabaseWriteQueue.ts`) |
| `src/chatbot/` | the shop assistant: the widget (`ChatbotWidget.tsx`) and `server/` (providers Gemini, then Grok, then OpenRouter; fixed FAQ answers; reply cache; topic filter) |
| `src/auth/` | owner and manager login storage (`credentialStore.ts`) |
| `src/integration/` | the machine-readable description of the app for the phone app and tools (OpenAPI spec, page and feature registry) |
| `src/payments/` | online payments code. **Switched off**: the shop is cash on delivery only (`PAYMENTS.md`) |
| `src/components/` | the 131 React screens, dialogs, portals, lazy `StaffModals`, and 6 lazy anime Grid-4 world overlays (including Saitama Serious Punch). The biggest are listed under "Rough edges" |
| `src/styles/` | 9 lazy-loaded CSS sheets (`worlds/*.css`, `customGridHud.css`, `ownerEditModal.css`) kept off the initial storefront boot bundle |
| `src/context/` | `StoreContext.tsx` (~3,013 lines) plus extracted typed action modules (`storeAuthActions.ts`, `storeOrderActions.ts`, `storeCatalogActions.ts`, `storeCategoryActions.ts`, `storeDirectChatActions.ts`, `storeBackupActions.ts`, `storeSanitizers.ts`, `storeTypes.ts`) |
| `src/utils/`, `src/hooks/`, `src/data/`, `src/types/` | helpers (including `worldFxBridge.ts`, `worldBlastOrchestrator.ts`, `customGridAudio.ts`), hooks (`useGalleryPinchGrid`, `useSwipeNav`, `useSheetSwipeGesture`), static data (locations, themes, sizes, custom grid packs), shared TypeScript types |
| `src/shopConfig.ts` | **everything specific to one shop** (name, starting contact details). See `NEW_SHOP.md` |
| `public/` | files served as they are: icons, sounds, world WebP/MP3 assets, the service worker (`sw.js`), the web manifest |
| `scripts/` | 179 tests (`test_*`), 15-suite regression shield (`npm test`), 1,054-actor simulation, rehearsals (`rehearsal_*`), CI helpers (`ci/`), manual tools, and `export_clean_copy.mjs` (a copy of the code with no history, for a new shop or a buyer) |
| `.github/workflows/` | CI: `shop-checks.yml`, `rehearsals.yml`, `uptime.yml`, `audit.yml` |
| `docs/OPERATIONS.md` | what protects the data and what to do when something goes wrong |

## How the pieces talk
- **The site** is one page. `StoreContext` loads the shop with `GET /api/sync` and keeps it fresh through a live event stream (`/api/sync/stream`, with a plain 4-second refresh as a fallback).
- **An order** goes `POST /api/orders` → the cloud-hold middleware → `postOrdersHandler` (prices it on the server, checks stock, stores it in memory) → saved to disk → copied to Firestore. The customer is told "placed" only after the cloud copy has it (up to `ORDER_CLOUD_WAIT_SECONDS`, default 4, and never blocked when there is no cloud copy). Order status changes wait for the cloud copy the same way.
- **Live data** is the object `shared` in `server.ts` (customers, orders, product groups, settings, messages, reports and so on). `persistShared()` saves it to disk after a short delay and `flushShared()` saves it at once; each save also tells the cloud mirror there is something new.
- **Staff and phone apps** sign in with the owner or manager login (or a driver key) and use the same endpoints; the `/api/v1/integration/*` and `/api/v1/driver/*` routes are the ones made for the phone apps.

## Where the data lives
- On disk, in `DATA_DIR` (default `./data`, never in git): `store.json` (the whole shop), `customers_orders.json` (customers and orders, written first), `credentials.json`, `sessions.json`, `img/` (product photos, named by content hash), `backups/`, `trash.json` and a few small state files.
- In the **cloud copy** (Firestore): per-customer and per-order documents plus the catalog, settings, login hashes and photos. The hosting disk can be wiped at any deploy; after a wipe the server restores from the cloud copy. If it starts empty while the cloud has data, syncing is **paused** so an empty shop can never overwrite the cloud (`docs/OPERATIONS.md`).
- The live data is held in one process, so the service must run as **one instance**.

## Safety nets (do not remove)
- `scripts/check_protected_features.mjs` and `PROTECTED_FEATURES.md`: the build fails if a feature the owner relies on is removed.
- `scripts/route_table.mjs` with `route_table.snapshot.txt`: records every route and its middleware; a test fails if a route disappears or changes by accident (update the snapshot on purpose when you add or change one).
- The rehearsals (`scripts/rehearsal_*`): start the real server and prove recovery behaviour, such as wiping the disk and restoring from the cloud copy.
- `scripts/test_shop_config.ts`: checks the shop name files match `shopConfig.ts` and no shop value is typed twice.

## Tests and CI
- **Shop checks** (every push): all unit tests (`scripts/test_*`), the type check, a build, the end-to-end test, and a load test. It is read-only: it cannot change the repository and uses no secrets.
- **Rehearsals** (when server, ops or rehearsal files change): the recovery rehearsals.
- **Shop uptime**: pings the live site. **Audit** (weekly): package security report.
- Some tests need the packages installed (`npm ci`). A few ops tests run only in CI because of that.

## Configuration
Server settings are environment variables; `.env.example` lists the main ones. Worth knowing: `DATA_DIR`, `SESSION_SECRET`, `OWNER_PASSWORD` and `SERVICE_PASSKEY` (there is no built-in default password), `OPS_DURABLE_DISABLE` (no cloud copy), `ORDER_CLOUD_WAIT_SECONDS`, `PROFILE_PHOTOS_ENABLED` (customer profile photos are off by default). Shop-specific values are in `src/shopConfig.ts`, not in environment variables.

## Rough edges (honest list)
- A few front-end files are still large: `ProductCatalog.tsx` (~3,166 lines), `CustomerServicePortal.tsx` (~3,055 lines), `StoreContext.tsx` (~3,013 lines, with 8 extracted action/helper modules), and `OwnerHubPortal.tsx` (~2,222 lines, with heavy tools lazy-split per tool in `StaffModals.tsx`). Splitting them further should be done one cohesive area at a time and verified with `npm test`.
- TypeScript enforces 6 strictness flags (`strictFunctionTypes`, `strictBindCallApply`, `noImplicitThis`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `forceConsistentCasingInFileNames`) on both client and server, while `strictNullChecks` remains gradual for legacy files. New files should be written cleanly typed with zero `any`.
- `server.ts` (~3,520 lines) still holds the shared state and route wiring (`publicSeo.ts` and `media.ts` have been extracted). New endpoints belong in `src/server/routes/`.
- `scripts/` also holds some one-off tools nothing runs automatically (`diagnose.js`, `verify-security.js`, `verify-reset-email-smtp.mjs`, `generate-sample-catalog.ts`, `ops_premigration_backup.mjs`, `remove_payments.mjs`). They are kept for reference.
- The AI Studio session that also edits this repo may change files directly. CI will tell you if a rule above was broken.
