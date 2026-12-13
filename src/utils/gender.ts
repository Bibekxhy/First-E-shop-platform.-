import { GenderMode } from '../types/store';

export const VALID_GENDERS: readonly GenderMode[] = ['men', 'women', 'unisex'];

/**
 * Normalizes any raw string or legacy gender value to the authoritative GenderMode ('men' | 'women' | 'unisex').
 * Returns null if the value is missing, empty, or unparseable.
 * Crucial rule: Never silently defaults unclassified or missing items to 'unisex'.
 */
export function normalizeGender(val: unknown): GenderMode | null {
  if (typeof val !== 'string') return null;
  const clean = val.trim().toLowerCase();
  if (!clean) return null;

  if (clean === 'men' || clean === 'male' || clean === 'man' || clean === 'mens' || clean === "men's") {
    return 'men';
  }
  if (clean === 'women' || clean === 'female' || clean === 'woman' || clean === 'womens' || clean === "women's") {
    return 'women';
  }
  if (clean === 'unisex' || clean === 'both') {
    return 'unisex';
  }

  return null;
}

/**
 * Validates whether a value is one of the three authoritative gender options.
 */
export function isValidGender(val: unknown): val is GenderMode {
  return typeof val === 'string' && VALID_GENDERS.includes(val as GenderMode);
}

/**
 * User-facing display labels for gender options.
 */
export function getGenderLabel(gender: GenderMode | 'all'): string {
  switch (gender) {
    case 'men':
      return 'Men';
    case 'women':
      return 'Women';
    case 'unisex':
      return 'Unisex';
    case 'all':
      return 'All';
    default:
      return 'Men';
  }
}

/**
 * Dynamic Customer Collection headings.
 */
export function getGenderCollectionTitle(gender: GenderMode | 'all'): string {
  switch (gender) {
    case 'men':
      return 'MEN’S COLLECTION';
    case 'women':
      return 'WOMEN’S COLLECTION';
    case 'unisex':
      return 'UNISEX COLLECTION';
    case 'all':
      return 'ALL COLLECTIONS';
    default:
      return 'COLLECTION';
  }
}

/**
 * Visual iconography for each gender collection.
 */
export function getGenderIcon(gender: GenderMode | 'all'): string {
  switch (gender) {
    case 'men':
      return '👕';
    case 'women':
      return '👗';
    case 'unisex':
      return '✨';
    case 'all':
      return '🛍️';
    default:
      return '👕';
  }
}
