// Pure catalog, order sanitization, storage key, and expiry helpers extracted from StoreContext.tsx.

import { isExpired as isOrderExpired, isHiddenFromStaff } from '../server/orderExpiry';
import type { CustomerOrder, CustomerProfile, GenderMode, ProductGroup } from '../types/store';
import { normalizeLegacyCategory, inferSubcategory, canonicalSubcategory } from '../data/categories';
import { normalizeGender } from '../utils/gender';
import { generateUniqueProductToken } from '../utils/token';
import { migrateLegacySides, hasBack, sanitizeExtraAngles } from '../utils/sides';
import { isValidProductCode, normalizeCodeQuery } from '../utils/productCode';

export const STORAGE_KEYS = {
  SETTINGS: 'np_store_settings_v1',
  GROUPS: 'np_store_groups_v1',
  STAGED_GROUPS: 'np_store_staged_groups_v1',
  ORDERS: 'np_store_orders_v1',
  CURRENT_CUSTOMER: 'np_current_customer_v1',
  CUSTOMERS_LIST: 'np_all_customers_v1',
  THEME: 'np_store_theme_v1',
  OWNER_SESSION: 'np_owner_session_v1',
  CLEARED_FLAG: 'np_store_cleared_flag_v1',
} as const;

export const DEFAULT_FALLBACK_IMAGE = '/assets/product-fallback.svg';

export const DEFAULT_TEST_CUSTOMER: CustomerProfile | null = null;

export const SAMPLE_ORDER_IDS = new Set<string>();

export const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export const sanitizeProductGroups = (rawGroups: ProductGroup[]): ProductGroup[] => {
  if (!Array.isArray(rawGroups)) return [];
  return rawGroups.map((g) => {
    if (!Array.isArray(g.items)) return { ...g, items: [] };

    const validGroupGen = normalizeGender(g.gender);
    const resolvedGroupGender: GenderMode = validGroupGen || 'men';
    const normalizedGroupCat = normalizeLegacyCategory(g.category, resolvedGroupGender);

    return {
      ...g,
      category: normalizedGroupCat,
      gender: resolvedGroupGender,
      items: g.items.map((rawIt, idx) => {
        const it = migrateLegacySides(rawIt);
        const cover = (it.imageUrl && it.imageUrl.trim())
          || (Array.isArray(it.images) && it.images.length > 0 && it.images[0] && it.images[0].trim())
          || DEFAULT_FALLBACK_IMAGE;
        const imagesList = Array.isArray(it.images) && it.images.length > 0
          ? it.images.filter(Boolean)
          : [cover];

        const validItemGen = normalizeGender(it.gender);
        // Do not silently convert unclassified legacy items to unisex; mark them for review
        const hasMissingGender = !validItemGen && !validGroupGen;
        const finalItemGender: GenderMode = validItemGen || resolvedGroupGender;
        const legacyItemCat = it.category || g.category || '';
        const normalizedItemCat = normalizeLegacyCategory(it.category || normalizedGroupCat, finalItemGender);
        // Products saved before subcategories existed get the best-fitting one from their name / old category.
        // Anything the owner chose is kept as is.
        const itemSubcategory =
          canonicalSubcategory(normalizedItemCat, it.subcategory || g.subcategory) ||
          inferSubcategory(String(it.name || ''), normalizedItemCat, legacyItemCat, g.name);

        return {
          ...it,
          id: it.id || `item-${g.id || 'grp'}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
          category: normalizedItemCat,
          subcategory: itemSubcategory,
          gender: finalItemGender,
          needsGenderReview: Boolean(it.needsGenderReview || hasMissingGender),
          imageUrl: cover,
          images: imagesList,
          ...(hasBack(it) ? { backImages: it.backImages!.slice(0, imagesList.length) } : { backImages: undefined }),
          ...(sanitizeExtraAngles(it.extraAngles, imagesList.length)
            ? { extraAngles: sanitizeExtraAngles(it.extraAngles, imagesList.length) }
            : { extraAngles: undefined }),
          ...(typeof it.code === 'string' && isValidProductCode(normalizeCodeQuery(it.code))
            ? { code: normalizeCodeQuery(it.code) }
            : {}),
          token: it.token || generateUniqueProductToken(),
          isOutOfStock: Boolean(it.isOutOfStock)
        };
      })
    };
  });
};

export const sanitizeOrders = (rawOrders: CustomerOrder[]): CustomerOrder[] => {
  if (!Array.isArray(rawOrders)) return [];
  return rawOrders.map((o) => ({
    ...o,
    items: Array.isArray(o.items)
      ? o.items.map((it) => ({
          ...it,
          imageUrl: it.imageUrl && it.imageUrl.trim() ? it.imageUrl : DEFAULT_FALLBACK_IMAGE
        }))
      : []
  }));
};

export const isOrderExpired24Hours = (order: CustomerOrder, currentTime: number = Date.now()): boolean =>
  isOrderExpired(order, currentTime);

/** What this person must no longer see: managers/owner lose delivered orders after 24 hours, customers after 7 days; cancelled ones go after 24 hours for everyone. */
export const isOrderGone = (order: CustomerOrder, staff: boolean, currentTime: number = Date.now()): boolean =>
  staff ? isHiddenFromStaff(order, currentTime) : isOrderExpired(order, currentTime);
