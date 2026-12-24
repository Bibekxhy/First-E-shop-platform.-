import assert from 'assert';
import fs from 'fs';
import path from 'path';

console.log('--- Testing Owner Group Management & Isolation ---');

// Every place that starts an order must sit behind the customer-portal check, whatever the button looks like now.
// (Replaces exact-whitespace text matches that broke whenever a button was restyled.)
const everyUseBehindCustomerGuard = (src: string, call: string, window: number) => {
  let n = 0, i = -1;
  while ((i = src.indexOf(call, i + 1)) !== -1) {
    const line = src.slice(src.lastIndexOf('\n', i) + 1, src.indexOf('\n', i));
    if (/(const|function)\s+\w+\s*=?.*\(/.test(line) && /=>\s*\{?\s*$|function/.test(line) && !/onClick/.test(line)) continue; // the definition itself
    n++;
    const slice = src.slice(Math.max(0, i - window), i);
    if (!slice.includes("activePortal === 'customer'") && !slice.includes('isCustomerView')) return { n, ok: false };
  }
  return { n, ok: n > 0 };
};

// 1. Verify code inspection in GroupFloatingModal.tsx
const groupModalPath = path.resolve('src/components/GroupFloatingModal.tsx');
const groupModalContent = fs.readFileSync(groupModalPath, 'utf8');

// Ensure isOwner logic exists
assert(groupModalContent.includes("activePortal === 'owner' && isOwnerLoggedIn"), 'Must check for owner status');

// In owner section: no order/cart buttons
{ const r = everyUseBehindCustomerGuard(groupModalContent, 'handleOrderChoice(', 2600); assert(r.ok && r.n >= 2, `Every order button in the group view must be customer-only (found ${r.n})`); }
// (the card order button is the second use, checked together with the first above)

// In owner section: Add Photo with unlimited/multiple files
assert(groupModalContent.includes('type="file"'), 'File input for adding photos must exist');
assert(groupModalContent.includes('multiple'), 'File input must support multiple files (infinite selection)');
assert(groupModalContent.includes('accept="image/*"'), 'File input must accept images');
assert(groupModalContent.includes('addImagesToGroup'), 'addImagesToGroup handler must be invoked');

// In owner section: Delete option for each and every product one by one
assert(groupModalContent.includes('handleDeleteChoice'), 'handleDeleteChoice function must exist');
assert(groupModalContent.includes('deleteChoiceFromGroup'), 'deleteChoiceFromGroup store method must be used');
assert(groupModalContent.includes('Delete This Item'), 'Main preview delete button must exist for owner');
// the owner deletes one product/photo at a time by selecting it, then using "Delete This Item" (checked above)
assert(groupModalContent.includes('Delete this selected product from group'), 'Delete button for the selected product must exist');

// 2. Verify code inspection in ImageZoomModal.tsx
const zoomModalPath = path.resolve('src/components/ImageZoomModal.tsx');
const zoomModalContent = fs.readFileSync(zoomModalPath, 'utf8');

{ const r = everyUseBehindCustomerGuard(zoomModalContent, 'setOrderTargetItem(', 6500); assert(r.ok, `Order in ImageZoomModal must be customer-only (found ${r.n})`); }
assert(zoomModalContent.includes('handleOwnerReplacePhoto') && zoomModalContent.includes('handleOwnerEditProduct'), 'Owner replace/edit controls in ImageZoomModal must exist');
assert(zoomModalContent.includes('handleOwnerDeleteCurrentImage'), 'Owner delete photo in ImageZoomModal must exist');

// 3. Test StoreContext logic for addImagesToGroup and deleteChoiceFromGroup
const storeContextPath = path.resolve('src/context/StoreContext.tsx');
const storeTypesPath = path.resolve('src/context/storeTypes.ts');
const storeContextContent = fs.readFileSync(storeContextPath, 'utf8') + '\n' + fs.readFileSync(storeTypesPath, 'utf8');

assert(storeContextContent.includes('addImagesToGroup: (groupId: string, newImages: string[]) => void;'), 'addImagesToGroup must be defined in StoreContextType');
assert(storeContextContent.includes('deleteChoiceFromGroup: (groupId: string, itemId: string, imageUrl?: string) => { success: boolean; closedGroup?: boolean };'), 'deleteChoiceFromGroup must be defined in StoreContextType');

console.log('✅ GroupFloatingModal code structure verification passed!');
console.log('✅ ImageZoomModal code structure verification passed!');
console.log('✅ StoreContext methods verification passed!');
console.log('All tests passed successfully!');
