// Fails (exit 1) if a protected shop feature has been removed or unwired.
// Runs automatically before every `npm run build` (see "prebuild" in package.json) and via `npm run check:protected`.
// If you (human or AI) really want to change one of these features, update this file AND PROTECTED_FEATURES.md in the same change.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => { try { return fs.readFileSync(path.join(root, p), 'utf8'); } catch { return null; } };
const problems = [];
const need = (file, label, ...patterns) => {
  const text = read(file);
  if (text === null) { problems.push(`${file} is MISSING (${label})`); return; }
  for (const p of patterns) {
    const ok = p instanceof RegExp ? p.test(text) : text.includes(p);
    if (!ok) problems.push(`${file}: ${label} - expected ${p instanceof RegExp ? p : JSON.stringify(p)}`);
  }
};

// --- Order status labels: nothing but a brand new order may be written as "Pending" ---
// (a badge chain that ended with "everything else = Pending" showed ACCEPTED orders as PENDING). Use orderStatusInfo() from src/utils/orderStatus.ts.
need('src/utils/orderStatus.ts', 'order status labels', 'ORDER_STATUS_INFO', 'orderStatusInfo');
{
  const dir = path.join(root, 'src/components');
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.tsx'))) {
    const text = read('src/components/' + f) || '';
    if (/\b(?:order|o|st)\.?status\b/i.test(text) && /(['"`>])PENDING(['"`<])|'Pending'/.test(text)) {
      problems.push(`src/components/${f}: writes "Pending" as a fallback label. Use orderStatusInfo(status) from src/utils/orderStatus.ts so accepted/other orders are never shown as Pending.`);
    }
  }
}

// --- Sub-category / status swipe (left = next, right = previous) ---
need('src/hooks/useSwipeNav.ts', 'swipe hook', 'export function useSwipeNav', "addEventListener('pointerdown'", "addEventListener('pointermove'", "addEventListener('pointerup'", 'pan-y', 'data-prevent-subcat-swipe');
need('src/components/SwipeHint.tsx', 'swipe dots/tip', 'export');
for (const [file, who] of [
  ['src/components/ProductCatalog.tsx', 'customer shop'],
  ['src/components/OwnerHubPortal.tsx', 'owner hub'],
  ['src/components/CustomerServicePortal.tsx', 'manager orders'],
]) {
  need(file, `${who} swipe`,
    /import\s*\{\s*useSwipeNav\s*\}\s*from\s*['"][^'"]*useSwipeNav['"]/,
    /const\s+swipeRef\s*=\s*useSwipeNav</,
    /ref=\{swipeRef\}/,
    '<SwipeHint');
}
// the swiped wrapper must stay touch-pan-y (vertical scroll native, horizontal handled by the hook)
for (const f of ['src/components/ProductCatalog.tsx', 'src/components/OwnerHubPortal.tsx']) {
  need(f, 'swiped wrapper keeps touch-pan-y', /ref=\{swipeRef\}[^>]*touch-pan-y/);
}
need('src/components/ProductCatalog.tsx', 'pill strip must not start a swipe', 'data-prevent-subcat-swipe="true"');

// --- Product codes (owner-only Details, exact search, WhatsApp message) ---
need('src/utils/productCode.ts', 'product code rules', 'export function assignProductCodes', 'export const matchesProductCode');
need('src/context/StoreContext.tsx', 'every product gets a code', 'assignProductCodes(incoming)');
need('src/server/routes/orderssync.ts', 'server keeps every product coded', 'assignProductCodes(externalizePhotos(groups))');
need('src/components/OwnerHubPortal.tsx', 'owner 3-dot menu Details with code', 'ProductCodeDetailsModal', 'setDetailsProduct(product)');
need('src/components/ProductCodeDetailsModal.tsx', 'code + name copy buttons', 'Copy', 'copyText');
need('src/components/ProductCatalog.tsx', 'customer search by code', 'matchesProductCode(searchQuery, item.code)');
need('src/utils/whatsapp.ts', 'WhatsApp message has the product code', 'product.code');
need('src/components/ManagerProductLookup.tsx', 'manager code lookup (view only)', 'findProductByCode', 'aria-readonly="true"', 'pointer-events-none', 'Close and clear code', 'aspectRatio: \'4 / 5\'');
need('src/components/StoreHeader.tsx', 'red Search product button in the manager header', '<ManagerProductLookup />');
// the code must never be shown to customers or managers
for (const f of ['src/components/ProductCatalog.tsx', 'src/components/CustomerServicePortal.tsx', 'src/components/ImageZoomModal.tsx']) {
  const t = read(f) || '';
  if (/\{[^}]*\b(item|product|order)\.code\b[^}]*\}/.test(t.replace(/matchesProductCode\(searchQuery, item\.code\)/g, ''))) problems.push(`${f}: product code must not be displayed here (owner hub only)`);
}

// --- Square product pictures (1000 x 1000, owner crops non-square ones) ---
need('src/utils/squareImage.ts', 'square picture maths', 'export const PRODUCT_IMAGE_SIZE = 1000', 'export const renderSquare');
need('src/utils/image.ts', 'every product upload becomes a square', "requestSquare", "opts.square !== false");
need('src/components/SquareCropHost.tsx', 'crop screen', 'export const SquareCropHost', 'data-testid="crop-use"');
need('src/App.tsx', 'crop screen is mounted', '<SquareCropHost');
for (const f of ['AddProductModal', 'AddGroupProductModal', 'EditProductModal', 'GroupFloatingModal', 'ImageZoomModal', 'ComboUploadModal']) {
  const t = read(`src/components/${f}.tsx`) || '';
  if (/new CompressingReader\([^)]*square:\s*false/.test(t)) problems.push(`src/components/${f}.tsx: product pictures must stay square (do not pass square: false here)`);
}

// --- Permanent Custom Grid Packs, Audio & Itachi Tsukuyomi World Assets ---
{
  const needNonEmptyFile = (relPath, label) => {
    const abs = path.join(root, relPath);
    try {
      const stat = fs.statSync(abs);
      if (!stat.isFile() || stat.size === 0) {
        problems.push(`${relPath} is empty or not a file (${label})`);
      }
    } catch {
      problems.push(`${relPath} is MISSING (${label})`);
    }
  };

  const permanentPacks = [
    'orange-hoodie-chibi', 'luffy', 'zoro', 'naruto', 'itachi-uchiha',
    'naruto-uzumaki-2', 'jiraiya', 'hinata-hyuga', 'jujutsu-kaisen',
    'one-piece', 'sung-jinwoo', 'saitama'
  ];
  for (const packId of permanentPacks) {
    for (const f of ['thumb.png', '1.png', '2.png', '3.png', '4.png', 'fx.png', 'sfx.png']) {
      needNonEmptyFile(`public/assets/category-png/${packId}/${f}`, `permanent ${packId} grid asset`);
    }
  }
  for (const audioPackId of ['itachi-uchiha', 'naruto-uzumaki-2', 'jiraiya', 'hinata-hyuga', 'sung-jinwoo', 'saitama']) {
    for (const f of ['1.mp3', '2.mp3', '3.mp3', '4.mp3']) {
      needNonEmptyFile(
        `public/assets/category-audio/${audioPackId}/${f}`,
        `permanent ${audioPackId} audio`
      );
    }
  }
  needNonEmptyFile('public/assets/category-audio/saitama/cracks.mp3', 'permanent Saitama earthquake crack audio');
  needNonEmptyFile('public/assets/audio/order-placed.mp3', 'permanent order placed notification chime');

  for (const f of ['moon-sky.jpg', 'mangekyo.webp', 'amaterasu-vortex-ring.webp', 'crows.webp', 'crow-flight-cycle.webp', 'feathers.webp', 'amaterasu.webp', 'mangekyo.png', 'crows.png', 'crows-sprites.png', 'feathers.png', 'amaterasu.png']) {
    needNonEmptyFile(`public/assets/category-png/itachi-uchiha/world/${f}`, 'permanent Itachi Tsukuyomi world asset');
  }
  for (const f of ['baryon-sky.jpg', 'baryon-core.webp', 'baryon-flame-ring.webp', 'baryon-sprites.webp', 'embers.webp', 'kurama-tails-left.webp', 'kurama-tails-right.webp', 'kurama-avatar.webp']) {
    needNonEmptyFile(`public/assets/category-png/naruto-uzumaki-2/world/${f}`, 'permanent Naruto Baryon Mode world asset');
  }
  for (const f of ['heaven-sky.jpg', 'heaven-light-rays.jpg', 'sage-halo.webp', 'toad-ascension.webp', 'heaven-gate-left.webp', 'heaven-gate-right.webp', 'cloud-plume-left.webp', 'cloud-plume-right.webp', 'puff-sprites.webp', 'sparkles.webp']) {
    needNonEmptyFile(`public/assets/category-png/jiraiya/world/${f}`, 'permanent Jiraiya Heavenly Poot Ascension world asset');
  }
  for (const f of ['merged-sky.jpg', 'light-rays.jpg', 'pink-bg.jpg', 'gold-bg.jpg', 'crest.webp', 'embrace.webp', 'hinata-embrace-cut.mp4', 'sakura-branch-left.webp', 'sakura-branch-right.webp', 'hinata-walk.webp', 'naruto-walk.webp', 'kiba-akamaru.webp', 'particles.webp']) {
    needNonEmptyFile(`public/assets/category-png/hinata-hyuga/world/${f}`, 'permanent Hinata Hyuga Sakura & Gold Embrace world asset');
  }
  for (const f of ['shadow-sky-throne.webp', 'shadow-crest.webp', 'shadow-army.webp', 'jinwoo-eyes.webp', 'monarch-bust.webp', 'igris-cutin.webp', 'beru-cutin.webp']) {
    needNonEmptyFile(`public/assets/category-png/sung-jinwoo/world/${f}`, 'permanent Sung Jinwoo Shadow Monarch world asset');
  }
  for (const f of ['fist.webp', 'cracks.webp', 'dust-cloud.webp', 'debris-sprites.webp']) {
    needNonEmptyFile(`public/assets/category-png/saitama/world/${f}`, 'permanent Saitama Serious Punch Live Quake world asset');
  }

  need('src/components/TsukuyomiWorldOverlay.tsx', 'Tsukuyomi world overlay', 'export const TsukuyomiWorldOverlay', 'TsukuyomiParticleCanvas');
  need('src/components/TsukuyomiParticleCanvas.tsx', 'Tsukuyomi particle canvas', 'export const TsukuyomiParticleCanvas');
  need('src/App.tsx', 'Tsukuyomi overlay mounted in Customer Shop', '<TsukuyomiWorldOverlay');
  need('src/components/BaryonWorldOverlay.tsx', 'Baryon Mode world overlay', 'export const BaryonWorldOverlay', 'BaryonParticleCanvas');
  need('src/components/BaryonParticleCanvas.tsx', 'Baryon Mode particle canvas', 'export const BaryonParticleCanvas');
  need('src/App.tsx', 'Baryon overlay mounted in Customer Shop', '<BaryonWorldOverlay');
  need('src/components/JiraiyaWorldOverlay.tsx', 'Jiraiya Heavenly Poot Ascension world overlay', 'export const JiraiyaWorldOverlay', 'JiraiyaParticleCanvas');
  need('src/components/JiraiyaParticleCanvas.tsx', 'Jiraiya particle canvas', 'export const JiraiyaParticleCanvas');
  need('src/App.tsx', 'Jiraiya overlay mounted in Customer Shop', '<JiraiyaWorldOverlay');
  need('src/components/HinataWorldOverlay.tsx', 'Hinata Hyuga Sakura & Gold Embrace world overlay', 'export const HinataWorldOverlay', 'HinataParticleCanvas');
  need('src/components/HinataParticleCanvas.tsx', 'Hinata particle canvas', 'export const HinataParticleCanvas');
  need('src/App.tsx', 'Hinata overlay mounted in Customer Shop', '<HinataWorldOverlay');
  need('src/components/ShadowMonarchWorldOverlay.tsx', 'Sung Jinwoo Shadow Monarch world overlay', 'export const ShadowMonarchWorldOverlay', 'ShadowMonarchParticleCanvas');
  need('src/components/ShadowMonarchParticleCanvas.tsx', 'Shadow Monarch particle canvas', 'export const ShadowMonarchParticleCanvas');
  need('src/App.tsx', 'Shadow Monarch overlay mounted in Customer Shop', '<ShadowMonarchWorldOverlay');
  need('src/components/SaitamaWorldOverlay.tsx', 'Saitama Serious Punch Live Quake world overlay', 'export const SaitamaWorldOverlay', 'SaitamaParticleCanvas');
  need('src/components/SaitamaParticleCanvas.tsx', 'Saitama particle canvas', 'export const SaitamaParticleCanvas');
  need('src/App.tsx', 'Saitama overlay mounted in Customer Shop', '<SaitamaWorldOverlay');
  need('src/components/CustomerSettingsPanel.tsx', 'Customer Hub live Animations & Music toggles', 'customer-setting-animations-toggle', 'customer-setting-music-toggle');
}

if (problems.length) {
  console.error('\n✖ PROTECTED FEATURE CHECK FAILED - something the shop owner relies on was removed or unwired:\n');
  for (const p of problems) console.error('  - ' + p);
  console.error('\nRestore it (git log / git revert the change that removed it) - see PROTECTED_FEATURES.md.\n');
  process.exit(1);
}
console.log('✔ protected features present (sub-category swipe in shop/owner/manager, product codes, square product pictures, permanent custom grid & Tsukuyomi assets).');
