# Protected features - do NOT remove or "simplify" these

The shop owner relies on these. They have been removed by accident before (by an AI editor rewriting a file).
`npm run build` and `npm run check:protected` fail if they disappear (`scripts/check_protected_features.mjs`).

## 1. Swipe between sub-categories (left = next, right = previous)
- Hook: `src/hooks/useSwipeNav.ts`. Dots + one-time tip: `src/components/SwipeHint.tsx`.
- Wired in three places, each = import + `const swipeRef = useSwipeNav(...)` + `ref={swipeRef}` on the products wrapper + `<SwipeHint />`:
  - customer shop: `src/components/ProductCatalog.tsx`
  - owner hub: `src/components/OwnerHubPortal.tsx`
  - manager orders (status filters): `src/components/CustomerServicePortal.tsx`
- Keep `data-prevent-subcat-swipe="true"` on the pill strip and on multi-photo galleries (so scrolling the pills / flipping photos does not switch sub-category).
- Keep `touch-pan-y` on the swiped wrapper. Phones default to 4 columns.
- If you rewrite one of these files, keep the swipe wiring. Do not replace it with buttons/arrows only.

## 2. Customer data storage
- `src/storage/durableStore.ts` (atomic write, .bak, daily snapshots) and the flush-before-reply calls in `server.ts`. Do not go back to plain `fs.writeFileSync` of the whole shop file.

## 3. Product codes (104A, 202A, 8188B ...)
- Every product gets a unique code automatically (`src/utils/productCode.ts`, applied in `StoreContext.updateAuthoritativeGroups` and in `server.ts`). Existing codes never change.
- Shown ONLY in the owner hub: product card 3-dot menu -> Details (`ProductCodeDetailsModal`, code + name, each with Copy). Never show it to customers or managers.
- Used for exact search (customer catalog, owner hub) and in the WhatsApp share message and share-link title.
- Manager hub: `ManagerProductLookup`, a red "Search product" button in the manager header (next to "Manager Portal", `StoreHeader.tsx`). It opens a 4:5 card: type a code, tap the search icon -> exactly that product appears, READ-ONLY (picture, name, price, discount when on, sizes). The cross closes the card and clears the code. Nothing in the result may be clickable/editable.


## 4. Square product pictures (1000 x 1000)
- EVERY product picture is saved as an exact 1000 x 1000 square, in every category (also future ones). Logic: `src/utils/squareImage.ts` (maths + render), `src/utils/squareQueue.ts` (one-by-one queue), `src/components/SquareCropHost.tsx` (crop screen, mounted once in `App.tsx`).
- It happens inside `CompressingReader` / `compressImageFile` (`src/utils/image.ts`), so every upload screen gets it. Square pictures are only resized; other shapes open the crop screen with the automatic centre crop already applied (drag, zoom, "Fit whole picture", "Auto-crop all remaining" for many files). Nothing is ever stretched.
- Only logos, category tiles and stickers opt out with `{ square: false }`. Do not add that to a product upload screen.

## 5. Permanent Custom Grid Packs, Audio & World Animation Assets
- All 12 Custom Grid packs live permanently under `public/assets/category-png/<pack-id>/` (`thumb.png`, `1.png`–`4.png`, `fx.png`, `sfx.png`).
- Itachi Uchiha, Naruto Uzumaki 2, Jiraiya, Hinata Hyuga, Sung Jinwoo, and Saitama stage audio tracks live permanently under `public/assets/category-audio/<pack-id>/` (`1.mp3`–`4.mp3`, plus `saitama/cracks.mp3`), and the order chime lives at `public/assets/audio/order-placed.mp3`.
- Itachi Uchiha's Tsukuyomi whole-shop transformation assets live permanently under `public/assets/category-png/itachi-uchiha/world/`.
- Naruto Uzumaki 2's Baryon Mode whole-shop transformation assets live permanently under `public/assets/category-png/naruto-uzumaki-2/world/`.
- Jiraiya's Heavenly Poot Ascension whole-shop transformation assets live permanently under `public/assets/category-png/jiraiya/world/` (including `heaven-light-rays.jpg`).
- Hinata Hyuga's Sakura & Gold Embrace whole-shop transformation assets live permanently under `public/assets/category-png/hinata-hyuga/world/` (including `light-rays.jpg` and `hinata-embrace-cut.mp4`).
- Sung Jinwoo's Shadow Monarch ARISE whole-shop transformation assets live permanently under `public/assets/category-png/sung-jinwoo/world/`.
- Saitama's Serious Punch Live Quake whole-shop transformation assets live permanently under `public/assets/category-png/saitama/world/`.
- Wired via `src/data/customGridPacks.ts`, `TsukuyomiWorldOverlay`, `BaryonWorldOverlay`, `JiraiyaWorldOverlay`, `HinataWorldOverlay`, `ShadowMonarchWorldOverlay`, `SaitamaWorldOverlay` (plus their matching particle canvases), `src/components/CustomerSettingsPanel.tsx`, and `src/App.tsx`. Never move these back to temporary upload folders or delete them.
