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

if (problems.length) {
  console.error('\n✖ PROTECTED FEATURE CHECK FAILED - something the shop owner relies on was removed or unwired:\n');
  for (const p of problems) console.error('  - ' + p);
  console.error('\nRestore it (git log / git revert the change that removed it) - see PROTECTED_FEATURES.md.\n');
  process.exit(1);
}
console.log('✔ protected features present (sub-category swipe in shop/owner/manager, product codes, square product pictures).');
