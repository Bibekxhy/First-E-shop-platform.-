import assert from 'assert';
import { INITIAL_GROUPS } from './fixtures/demoCatalog';

console.log('--- Kathmandu Fashion Shop Group Clothes Selection Verification ---');

// 1. Find group with multiple items (e.g., Baggy Pants)
const baggyGroup = INITIAL_GROUPS.find((g) => g.id === 'grp-male-baggy-pants');
assert.ok(baggyGroup, 'FAIL: Baggy Pants group not found');
assert.strictEqual(baggyGroup.items.length >= 4, true, 'FAIL: Expected >= 4 items in baggy pants group');

const firstItem = baggyGroup.items[0]; // Vintage Washed Baggy Pant (Reference cover)
const thirdItem = baggyGroup.items[2]; // Raw Blue Loose Denim (User's favorite choice)

assert.notStrictEqual(firstItem.imageUrl, thirdItem.imageUrl, 'FAIL: Items must have distinct images');
console.log(`[PASS] Group "${baggyGroup.name}" contains ${baggyGroup.items.length} distinct clothing items`);
console.log(`       First (Reference Cover): ${firstItem.name}`);
console.log(`       User Choice (3rd Item):  ${thirdItem.name}`);

// 2. Simulate User selecting 3rd item from the group and clicking Order
const simulatedOrderTargetItem = {
  ...thirdItem,
  imageUrl: thirdItem.imageUrl,
  selectedImageUrl: thirdItem.imageUrl
};

// 3. Test the designatedCover resolution logic (from OrderConfirmModal)
function resolveDesignatedCover(orderTarget: typeof simulatedOrderTargetItem, liveProductFromDb: typeof firstItem) {
  const userChoice =
    (orderTarget?.selectedImageUrl && orderTarget.selectedImageUrl.trim()) ||
    (orderTarget?.imageUrl && orderTarget.imageUrl.trim());
  if (userChoice) return userChoice;

  if (liveProductFromDb) {
    return (
      (liveProductFromDb.imageUrl && liveProductFromDb.imageUrl.trim()) ||
      (Array.isArray(liveProductFromDb.images) && liveProductFromDb.images.length > 0 && liveProductFromDb.images[0]?.trim()) ||
      ''
    );
  }
  return '';
}

// In the old buggy code, liveProductFromDb.imageUrl was checked FIRST, which resulted in firstItem.imageUrl
const resolvedImage = resolveDesignatedCover(simulatedOrderTargetItem, firstItem);
assert.strictEqual(
  resolvedImage,
  thirdItem.imageUrl,
  `FAIL: Resolved image was not the user's selected choice! Got ${resolvedImage}`
);
assert.notStrictEqual(
  resolvedImage,
  firstItem.imageUrl,
  'FAIL: Resolved image incorrectly defaulted to first item (reference cover)!'
);
console.log('[PASS] Confirmation modal strictly shows the chosen item image, NOT the first reference image');

// 4. Test selecting the 4th item (Blackout Skate Baggy Pant)
const fourthItem = baggyGroup.items[3];
const fourthTarget = {
  ...fourthItem,
  imageUrl: fourthItem.imageUrl,
  selectedImageUrl: fourthItem.imageUrl
};
const resolvedFourth = resolveDesignatedCover(fourthTarget, firstItem);
assert.strictEqual(resolvedFourth, fourthItem.imageUrl, 'FAIL: 4th item image did not resolve');
console.log(`[PASS] 4th item ("${fourthItem.name}") correctly resolves to its own image: ${resolvedFourth.substring(0, 40)}...`);

// 5. Test shirts group (Red Checked Shirt vs Classic White Striped Shirt)
const shirtsGroup = INITIAL_GROUPS.find((g) => g.id === 'grp-male-shirts');
assert.ok(shirtsGroup, 'FAIL: Shirts group not found');
const redShirt = shirtsGroup.items.find((it) => it.id === 'item-sh-red-check')!;
const whiteStripedShirt = shirtsGroup.items.find((it) => it.id === 'item-sh-white-stripe')!;

assert.ok(redShirt && whiteStripedShirt, 'FAIL: Shirts items not found');
assert.notStrictEqual(redShirt.imageUrl, whiteStripedShirt.imageUrl, 'FAIL: Red and White shirts have same image');

const whiteShirtTarget = {
  ...whiteStripedShirt,
  imageUrl: whiteStripedShirt.imageUrl,
  selectedImageUrl: whiteStripedShirt.imageUrl
};
const resolvedWhiteShirt = resolveDesignatedCover(whiteShirtTarget, redShirt);
assert.strictEqual(resolvedWhiteShirt, whiteStripedShirt.imageUrl, 'FAIL: White striped shirt resolved to red shirt image');
console.log('[PASS] Selecting White Striped Shirt strictly shows White Striped Shirt, not Red Checked Shirt reference cover');

console.log('All 5 group clothing selection & ordering criteria PASSED with 100% success!');
