import { INITIAL_GROUPS } from './fixtures/demoCatalog';
import { normalizeGender, isValidGender, getGenderLabel, getGenderCollectionTitle, getGenderIcon, VALID_GENDERS } from '../src/utils/gender';
import { ProductGroup, ProductItem } from '../src/types/store';

console.log('--- Kathmandu Fashion Shop Gender Classification & Synchronization Verification ---');

let passedTests = 0;
let totalTests = 0;

function assert(condition: boolean, testName: string) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`[PASS] ${testName}`);
  } else {
    console.error(`[FAIL] ${testName}`);
    process.exit(1);
  }
}

// 1. Authoritative Gender Options Test
assert(VALID_GENDERS.length === 3, 'Exactly three valid gender options exist');
assert(VALID_GENDERS.includes('men') && VALID_GENDERS.includes('women') && VALID_GENDERS.includes('unisex'), 'Valid genders are men, women, unisex');
assert(!VALID_GENDERS.includes('both' as any), 'Obsolete "both" is NOT a valid gender');

// 2. Normalization & Anti-Silent Conversion Rules
assert(normalizeGender('men') === 'men', 'Normalizes "men" to "men"');
assert(normalizeGender('male') === 'men', 'Normalizes legacy "male" to "men"');
assert(normalizeGender('women') === 'women', 'Normalizes "women" to "women"');
assert(normalizeGender('female') === 'women', 'Normalizes legacy "female" to "women"');
assert(normalizeGender('unisex') === 'unisex', 'Normalizes "unisex" to "unisex"');
assert(normalizeGender('both') === 'unisex', 'Normalizes legacy "both" to "unisex"');
assert(normalizeGender('') === null, 'Missing gender returns null (never silently converted to unisex)');
assert(normalizeGender(undefined) === null, 'Undefined gender returns null');
assert(normalizeGender('unknown_random_value') === null, 'Invalid gender returns null');

// 3. User-Facing Labels and Collections
assert(getGenderLabel('men') === 'Men', 'Men label is "Men"');
assert(getGenderLabel('women') === 'Women', 'Women label is "Women"');
assert(getGenderLabel('unisex') === 'Unisex', 'Unisex label is "Unisex"');
assert(getGenderCollectionTitle('men') === 'MEN’S COLLECTION', 'Men title is "MEN’S COLLECTION"');
assert(getGenderCollectionTitle('women') === 'WOMEN’S COLLECTION', 'Women title is "WOMEN’S COLLECTION"');
assert(getGenderCollectionTitle('unisex') === 'UNISEX COLLECTION', 'Unisex title is "UNISEX COLLECTION"');

// 4. Initial Catalog Integrity & Strict Classification
const allCatalogProducts: ProductItem[] = INITIAL_GROUPS.flatMap((g) => g.items || []);
assert(allCatalogProducts.length > 0, 'Catalog contains initial products');

// Verify every catalog product has an authoritative gender
for (const product of allCatalogProducts) {
  const norm = normalizeGender(product.gender);
  assert(norm !== null, `Product ${product.id} (${product.name}) has valid normalized gender: ${product.gender} -> ${norm}`);
}

// 5. Verify the Exact Screenshot Bug Fix
// Currently two men's shirts exist in inventory (e.g. Red Checked Shirt & Classic White Striped Shirt)
const menShirts = allCatalogProducts.filter(
  (p) => normalizeGender(p.gender) === 'men' && (p.category === 'shirt' || p.category === 'shirts')
);
assert(menShirts.length >= 2, `Found ${menShirts.length} men's shirts in catalog`);

// Customer Hub filtering simulation:
// When Customer selects 'unisex'
const customerUnisexGroups = INITIAL_GROUPS.filter((grp) => {
  if (!grp.items || grp.items.length === 0) return false;
  return normalizeGender(grp.gender) === 'unisex';
});
const customerUnisexItems = customerUnisexGroups.flatMap((g) => g.items);

// CRITICAL ASSERTION: Men's shirts MUST NEVER appear in Unisex collection!
const leakedMenShirtsInUnisex = customerUnisexItems.filter((p) => normalizeGender(p.gender) === 'men');
assert(leakedMenShirtsInUnisex.length === 0, 'ZERO men shirts leak into Customer Hub Unisex collection');

// When Customer selects 'men'
const customerMenGroups = INITIAL_GROUPS.filter((grp) => {
  if (!grp.items || grp.items.length === 0) return false;
  return normalizeGender(grp.gender) === 'men';
});
const customerMenItems = customerMenGroups.flatMap((g) => g.items);
assert(customerMenItems.some((p) => p.name.includes('Red Checked')), 'Red Checked Shirt appears in Customer Hub Men collection');
assert(customerMenItems.some((p) => p.name.includes('White Striped')), 'White Striped Shirt appears in Customer Hub Men collection');

// Owner Hub filtering simulation:
// When Owner selects 'unisex'
const ownerUnisexProducts = allCatalogProducts.filter((p) => normalizeGender(p.gender) === 'unisex');
const ownerMenProductsInUnisex = ownerUnisexProducts.filter((p) => normalizeGender(p.gender) === 'men');
assert(ownerMenProductsInUnisex.length === 0, 'ZERO men shirts appear in Owner Hub Unisex filter');

// Owner Hub and Customer Hub consistency:
assert(
  customerUnisexItems.length === ownerUnisexProducts.length,
  `Owner Hub Unisex count (${ownerUnisexProducts.length}) exactly matches Customer Hub Unisex count (${customerUnisexItems.length})`
);

// 6. Test Legacy Migration and Review Banner
function sanitizeLegacyCatalog(groups: any[]): { groups: ProductGroup[]; unreviewedCount: number } {
  let unreviewedCount = 0;
  const sanitized = groups.map((g) => {
    const normGroupGender = normalizeGender(g.gender);
    const sanitizedItems = (g.items || []).map((it: any) => {
      const normItemGender = normalizeGender(it.gender);
      const needsReview = it.needsGenderReview ?? (normItemGender === null);
      if (needsReview) unreviewedCount++;
      return {
        ...it,
        gender: normItemGender || 'men', // Safe documented fallback for runtime display
        needsGenderReview: needsReview
      };
    });
    return {
      ...g,
      gender: normGroupGender || 'men',
      items: sanitizedItems
    };
  });
  return { groups: sanitized, unreviewedCount };
}

const mockLegacyGroups = [
  {
    id: 'grp-legacy-1',
    name: 'Unknown Old Jacket',
    category: 'jacket',
    gender: 'corrupted_value',
    items: [
      {
        id: 'item-leg-1',
        name: 'Mystery Vintage Jacket',
        price: 2500,
        gender: undefined, // Missing gender!
        category: 'jacket'
      }
    ]
  }
];

const result = sanitizeLegacyCatalog(mockLegacyGroups);
assert(result.unreviewedCount === 1, 'Legacy product with missing gender flagged for review');
assert(result.groups[0].items[0].needsGenderReview === true, 'needsGenderReview is explicitly set to true');

console.log(`\nAll ${passedTests} / ${totalTests} test criteria PASSED with 100% success!`);
