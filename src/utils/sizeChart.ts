import { isSizelessName } from '../data/sizes';

// Size chart: one line per size, cells separated by | (or comma/tab). First line = heading.
//   Size | Chest (in) | Length (in)
//   M | 40 | 28
export interface ParsedSizeChart {
  header: string[];
  rows: string[][];
}

export const MAX_CHART_TEXT = 1500;
const MAX_ROWS = 20;
const MAX_COLS = 6;

export const parseSizeChart = (text: unknown): ParsedSizeChart | null => {
  const raw = String(text ?? '').slice(0, MAX_CHART_TEXT);
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, MAX_ROWS + 1);
  if (lines.length < 2) return null; // a heading and at least one size
  const cells = lines.map((l) => l.split(/\s*\|\s*|\t|\s*,\s*/).map((c) => c.trim().slice(0, 40)).slice(0, MAX_COLS));
  const width = Math.max(...cells.map((r) => r.length));
  if (width < 2) return null;
  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => r[i] || '');
  const [header, ...rows] = cells.map(pad);
  return { header, rows };
};

export type SizeAudience = 'men' | 'women' | 'kids' | 'baby' | 'unisex';

export type ChartGarmentType =
  | 'none'
  | 'baby'
  | 'footwear'
  | 'belt'
  | 'headwear'
  | 'socks'
  | 'blouse'
  | 'ethnic_women'
  | 'ethnic_men'
  | 'dress_skirt'
  | 'leggings'
  | 'shorts'
  | 'pants'
  | 'suits'
  | 'outerwear'
  | 'school'
  | 'sets'
  | 'shirts'
  | 'tops'
  | 'innerwear';

export interface SmartSizeChartInput {
  category?: string;
  categoryName?: string;
  subcategory?: string;
  gender?: string;
  name?: string;
  availableSizes?: string[];
}

export interface SmartSizeChartResult {
  chart: string;
  audience: SizeAudience;
  garmentType: ChartGarmentType;
  audienceLabel: string;
  garmentLabel: string;
  summary: string;
}

export interface ResolvedProductSizeChart extends SmartSizeChartResult {
  isAuto: boolean;
}

const AUDIENCE_LABELS: Record<SizeAudience, string> = {
  men: "Men's",
  women: "Women's",
  kids: "Kids'",
  baby: 'Baby',
  unisex: 'Unisex'
};

const EXTRA_SIZELESS_RE =
  /\b(ribbons?|hair\s*clips?|hair\s*bands?|phone\s*cases?|cases?|covers?|pouches?|perfumes?|fragrances?|cosmetics?|makeup|gift\s*sets?|gift\s*box(?:es)?|toys?|belts?\s*buckle)\b/i;

const MONTH_SIZE_RE = /^\d+\s*-\s*\d+\s*m$/i;
const YEAR_SIZE_RE = /^\d+\s*-\s*\d+\s*y$/i;
const LETTER_SIZE_RE = /^(xs|s|m|l|xl|xxl|2xl|3xl|4xl)$/i;

const cleanSizes = (sizes?: string[]): string[] =>
  Array.isArray(sizes) ? sizes.map((s) => String(s || '').trim()).filter(Boolean) : [];

const hasOnlyFreeSize = (sizes: string[]): boolean =>
  sizes.length > 0 && sizes.every((s) => s.toLowerCase() === 'free size' || s.toLowerCase() === 'free');

const hasRealSizes = (sizes: string[]): boolean =>
  sizes.some((s) => s && s.toLowerCase() !== 'free size' && s.toLowerCase() !== 'free');

const usesLetterSizes = (sizes: string[]): boolean =>
  sizes.some((s) => LETTER_SIZE_RE.test(s));

const usesYearSizes = (sizes: string[]): boolean =>
  sizes.some((s) => YEAR_SIZE_RE.test(s));

const usesMonthSizes = (sizes: string[]): boolean =>
  sizes.some((s) => MONTH_SIZE_RE.test(s));

const usesNumericWaist = (sizes: string[]): boolean =>
  sizes.some((s) => /^(24|26|28|30|32|34|36|38|40|42|44)$/.test(s));

/**
 * Determines who the item is sized for: men, women, kids, baby, or unisex.
 * Checks explicit sizes, subcategory, category, department, and item name.
 */
export const inferSizeAudience = (input: SmartSizeChartInput): SizeAudience => {
  const cat = (input.category || '').toLowerCase().trim();
  const catName = (input.categoryName || '').toLowerCase().trim();
  const sub = (input.subcategory || '').toLowerCase().trim();
  const name = (input.name || '').toLowerCase().trim();
  const gender = (input.gender || '').toLowerCase().trim();
  const sizes = cleanSizes(input.availableSizes);

  // Explicit size-format signals win for Kids vs Baby (so "Baby coat" sized 4-5Y stays Kids)
  if (usesMonthSizes(sizes)) return 'baby';
  if (usesYearSizes(sizes)) return 'kids';

  // Baby keywords in subcategory (when not Year-sized)
  if (/\b(baby|newborn|infant|toddler|romper|onesie|bodysuit)\b/i.test(sub)) {
    return 'baby';
  }
  if (/\b(newborn|infant|0-3m|3-6m|6-12m|12-24m)\b/i.test(name)) {
    return 'baby';
  }

  // Explicit Kids signals (checked before Women so "Girls' Dresses" stays Kids)
  const hasExplicitWomenMarker = /\b(women'?s?|ladies|female|womens|maternity)\b/i.test(`${sub} ${catName} ${name}`);
  if (
    cat === 'kids' ||
    /\b(kids?|child(?:ren)?|boys?|youth|junior|teen|school\s*uniform)\b/i.test(`${sub} ${catName}`) ||
    (/\bgirls?\b/i.test(`${sub} ${catName}`) && !hasExplicitWomenMarker)
  ) {
    return 'kids';
  }
  if (/\b(kids?|boys?|school\s*uniform)\b/i.test(name) && cat !== 'men' && cat !== 'women') {
    return 'kids';
  }
  // Kids EU shoe sizes (22-34)
  if (sizes.length > 0 && sizes.every((s) => /^(2[2-9]|3[0-4])$/.test(s))) {
    return 'kids';
  }

  // Explicit Women signals
  if (
    /\b(women'?s?|ladies|female|womens|kurti|kurtis|salwar|saree|sari|blouse|choli|lehenga|anarkali|gown|leggings?|jeggings?|palazzo|skirt|heels?|flats?|stiletto|maternity|bra|camisole|tunic)\b/i.test(
      `${sub} ${catName}`
    )
  ) {
    return 'women';
  }
  if (cat === 'women') {
    if (gender === 'unisex' && !hasExplicitWomenMarker) return 'unisex';
    return 'women';
  }
  if (gender === 'women') return 'women';
  if (
    /\b(women'?s?|ladies|kurti|saree|lehenga|salwar|blouse|gown|palazzo|heels?|skirt|leggings?)\b/i.test(name) &&
    gender !== 'men' &&
    cat !== 'men'
  ) {
    return 'women';
  }

  // Explicit Men signals
  if (/\b(men'?s?|mens|gents|male|daura|suruwal|surwal|sherwani)\b/i.test(`${sub} ${catName}`)) {
    return 'men';
  }
  if (cat === 'men') {
    return gender === 'unisex' ? 'unisex' : 'men';
  }
  if (gender === 'men') return 'men';
  if (/\b(men'?s?|gents|daura|sherwani|boxers?)\b/i.test(name) && gender !== 'women') {
    return 'men';
  }

  return 'unisex';
};

/**
 * Determines garment measurement type for any built-in or future owner-added subcategory.
 */
export const inferChartGarmentType = (
  input: SmartSizeChartInput,
  audience?: SizeAudience
): ChartGarmentType => {
  const aud = audience || inferSizeAudience(input);
  const cat = (input.category || '').toLowerCase().trim();
  const catName = (input.categoryName || '').toLowerCase().trim();
  const sub = (input.subcategory || '').toLowerCase().trim();
  const name = (input.name || '').toLowerCase().trim();
  const sizes = cleanSizes(input.availableSizes);

  // Combos are multi-part bundles; individual sizing doesn't apply as a single table
  if (cat === 'combo') return 'none';

  // Size-less check (unless the owner explicitly gave real sizes like S/M/L or numeric)
  if (sub && (isSizelessName(sub) || EXTRA_SIZELESS_RE.test(sub)) && !hasRealSizes(sizes)) {
    return 'none';
  }
  if (!sub && name && EXTRA_SIZELESS_RE.test(name) && !hasRealSizes(sizes)) {
    return 'none';
  }

  const combined = `${sub} ${catName} ${name}`.trim();

  if (aud === 'baby') return 'baby';

  // Footwear
  if (
    cat === 'footwear' ||
    /\b(shoes?|sneakers?|trainers?|boots?|heels?|flats?|pumps?|stilettos?|sandals?|slippers?|flip[- ]?flops?|sliders?|crocs|loafers?|oxfords?|derby|footwear|chappals?|ballerinas?|kicks)\b/i.test(
      sub || combined
    )
  ) {
    return 'footwear';
  }

  // Accessories with sizing
  if (/\bbelts?\b/i.test(sub || combined)) return 'belt';
  if (/\b(caps?|hats?|beanies?|headwear|winter\s*accessories)\b/i.test(sub || combined)) return 'headwear';
  if (/\b(socks?|stockings?|gloves?|mittens?)\b/i.test(sub || combined)) return 'socks';

  // If still in accessories and only Free Size with no sized accessory match, skip size chart
  if (cat === 'accessories' && hasOnlyFreeSize(sizes) && !hasRealSizes(sizes)) {
    return 'none';
  }

  // Garment matching (most specific -> general, prioritizing subcategory then full text)
  const matchText = sub ? `${sub} ${name}` : combined;

  if (/\b(blouses?|choli)\b/i.test(matchText)) return 'blouse';
  if (/\b(kurtis?|salwar|kameez|palazzo|sharara|anarkali|churidar)\b/i.test(matchText)) return 'ethnic_women';
  if (/\b(daura|suruwal|surwal|sherwani)\b/i.test(matchText)) return 'ethnic_men';
  if (/\bkurta\b/i.test(matchText)) return aud === 'women' ? 'ethnic_women' : 'ethnic_men';

  if (/\b(school|uniform)\b/i.test(matchText)) return 'school';
  if (/\b(dress(?:es)?|gowns?|frocks?|skirts?|lehenga|maxi|midi)\b/i.test(matchText)) return 'dress_skirt';
  if (/\b(leggings?|jeggings?|tights?|yoga\s*pants?)\b/i.test(matchText)) return 'leggings';
  if (/\b(shorts?|bermudas?|skorts?)\b/i.test(matchText)) return 'shorts';
  if (/\b(pants?|trousers?|jeans?|denims?|chinos?|cargos?|joggers?|track\s*pants?|slacks?|sweatpants?|culottes?|bottoms?|lowers?|pent)\b/i.test(matchText)) {
    return 'pants';
  }
  if (/\b(suits?|blazers?|tuxedo|waistcoat|nehru)\b/i.test(matchText)) return 'suits';
  if (
    /\b(jackets?|coats?|hoodies?|sweatshirts?|sweaters?|cardigans?|pullovers?|windcheaters?|puffers?|parkas?|fleeces?|bombers?|winter\s*wear|thermals?|overcoats?|trench)\b/i.test(
      matchText
    )
  ) {
    return 'outerwear';
  }
  if (/\b(innerwear|underwear|briefs?|boxers?|lingerie|camisole)\b/i.test(matchText)) return 'innerwear';
  // Check T-shirts / Tops BEFORE Shirts so "Tops & T-Shirts" stays in tops
  if (/\b(t-?shirts?|tshirts?|tees?|tops?|crop\s*tops?|tunics?|tank|jerseys?|henley)\b/i.test(matchText)) {
    return 'tops';
  }
  if (/\b(shirts?|polos?|button[- ]?down|oxford|flannel)\b/i.test(matchText)) return 'shirts';
  if (cat === 'bundles' || /\b(sets?|tracksuits?|co-?ords?|outfit)\b/i.test(matchText)) return 'sets';

  // Future-proof fallback: inspect actual sizes when subcategory name is completely custom (e.g. "Summer Collection")
  if (usesNumericWaist(sizes)) return 'pants';
  if (sizes.length > 0 && sizes.every((s) => /^(3[5-9]|4[0-6])$/.test(s))) return 'footwear';

  return 'tops';
};

// ── Distinct anatomical size tables (Men ≠ Women ≠ Kids ≠ Unisex) ───────────────────────

interface TableSpec {
  garmentLabel: string;
  header: string[];
  rows: string[][];
}

// Lookup helper to build clean lines
const buildChartText = (header: string[], rows: string[][]): string =>
  [header.join(' | '), ...rows.map((r) => r.join(' | '))].join('\n');

const KIDS_AGE_TOPS_ROWS: string[][] = [
  ['2-3Y', '92–98 cm', '21', '15'],
  ['3-4Y', '98–104 cm', '22', '16'],
  ['4-5Y', '104–110 cm', '23', '17'],
  ['5-6Y', '110–116 cm', '24', '18'],
  ['6-7Y', '116–122 cm', '25', '19'],
  ['7-8Y', '122–128 cm', '26', '20'],
  ['8-9Y', '128–134 cm', '27', '21'],
  ['9-10Y', '134–140 cm', '28.5', '22'],
  ['10-11Y', '140–146 cm', '30', '23'],
  ['11-12Y', '146–152 cm', '31.5', '24'],
  ['12-13Y', '152–158 cm', '33', '25'],
  ['13-14Y', '158–164 cm', '34.5', '26']
];

const KIDS_LETTER_TOPS_ROWS: string[][] = [
  ['XS', '3-4Y', '22', '16'],
  ['S', '5-6Y', '24', '18'],
  ['M', '7-8Y', '26', '20'],
  ['L', '9-10Y', '28.5', '22'],
  ['XL', '11-12Y', '31.5', '24'],
  ['XXL', '13-14Y', '34.5', '26']
];

const KIDS_AGE_WINTER_ROWS: string[][] = [
  ['2-3Y', '23', '15.5', '13'],
  ['3-4Y', '24', '16.5', '14'],
  ['4-5Y', '25', '17.5', '15'],
  ['5-6Y', '26', '18.5', '16'],
  ['6-7Y', '27', '19.5', '17'],
  ['7-8Y', '28', '20.5', '18'],
  ['8-9Y', '29.5', '21.5', '19'],
  ['9-10Y', '31', '22.5', '20'],
  ['10-11Y', '32.5', '23.5', '21'],
  ['11-12Y', '34', '24.5', '22'],
  ['12-13Y', '35.5', '25.5', '23'],
  ['13-14Y', '37', '26.5', '24']
];

const KIDS_LETTER_WINTER_ROWS: string[][] = [
  ['XS', '3-4Y', '24', '16.5', '14'],
  ['S', '5-6Y', '26', '18.5', '16'],
  ['M', '7-8Y', '28', '20.5', '18'],
  ['L', '9-10Y', '31', '22.5', '20'],
  ['XL', '11-12Y', '34', '24.5', '22'],
  ['XXL', '13-14Y', '37', '26.5', '24']
];

const KIDS_AGE_PANTS_ROWS: string[][] = [
  ['2-3Y', '19.5', '22.5', '21'],
  ['3-4Y', '20', '23.5', '23'],
  ['4-5Y', '20.5', '24.5', '25'],
  ['5-6Y', '21', '25.5', '27'],
  ['6-7Y', '22', '26.5', '29'],
  ['7-8Y', '23', '28', '31'],
  ['8-9Y', '24', '29.5', '32.5'],
  ['9-10Y', '25', '31', '34'],
  ['10-11Y', '26', '32.5', '35.5'],
  ['11-12Y', '27', '34', '37'],
  ['12-13Y', '28', '35', '38.5'],
  ['13-14Y', '29', '36', '39.5']
];

const KIDS_LETTER_PANTS_ROWS: string[][] = [
  ['XS', '3-4Y', '20', '23.5', '23'],
  ['S', '5-6Y', '21', '25.5', '27'],
  ['M', '7-8Y', '23', '28', '31'],
  ['L', '9-10Y', '25', '31', '34'],
  ['XL', '11-12Y', '27', '34', '37']
];

const KIDS_AGE_SHORTS_ROWS: string[][] = [
  ['2-3Y', '19.5', '22.5', '10'],
  ['4-5Y', '20.5', '24.5', '11.5'],
  ['5-6Y', '21', '25.5', '12.5'],
  ['6-7Y', '22', '26.5', '13.5'],
  ['7-8Y', '23', '28', '14.5'],
  ['8-9Y', '24', '29.5', '15'],
  ['9-10Y', '25', '31', '16'],
  ['10-11Y', '26', '32.5', '17'],
  ['11-12Y', '27', '34', '18'],
  ['12-13Y', '28', '35', '19'],
  ['13-14Y', '29', '36', '19.5']
];

const KIDS_AGE_DRESS_ROWS: string[][] = [
  ['2-3Y', '21', '20', '20'],
  ['3-4Y', '22', '21', '22'],
  ['4-5Y', '23', '21.5', '24'],
  ['5-6Y', '24', '22', '25.5'],
  ['6-7Y', '25', '23', '27'],
  ['7-8Y', '26', '24', '29'],
  ['8-9Y', '27.5', '25', '31'],
  ['9-10Y', '29', '26', '33'],
  ['10-11Y', '30.5', '27', '34.5'],
  ['11-12Y', '32', '28', '36'],
  ['12-13Y', '33', '29', '37.5'],
  ['13-14Y', '34', '30', '39']
];

const BABY_ROWS: string[][] = [
  ['0-3M', '56–62 cm', '3.5–6 kg', '17', '12.5'],
  ['3-6M', '62–68 cm', '6–8 kg', '18', '13.5'],
  ['6-9M', '68–74 cm', '8–9.5 kg', '19', '14.5'],
  ['9-12M', '74–80 cm', '9.5–11 kg', '19.5', '15.5'],
  ['12-18M', '80–86 cm', '11–12.5 kg', '20.5', '16.5'],
  ['18-24M', '86–92 cm', '12.5–14 kg', '21.5', '17.5']
];

const MEN_TOPS_ROWS: string[][] = [
  ['XS', '36', '16.5', '26'],
  ['S', '38', '17', '27'],
  ['M', '40', '18', '28'],
  ['L', '42', '19', '29'],
  ['XL', '44', '20', '30'],
  ['XXL', '46', '21', '31'],
  ['3XL', '48', '22', '31.5']
];

const MEN_SHIRTS_ROWS: string[][] = [
  ['XS', '37', '16.8', '27.5', '23.5'],
  ['S', '39', '17.5', '28.5', '24'],
  ['M', '41', '18.2', '29.5', '24.5'],
  ['L', '43', '19', '30.5', '25'],
  ['XL', '45', '19.8', '31.5', '25.5'],
  ['XXL', '47', '20.5', '32', '26'],
  ['3XL', '49', '21.5', '32.5', '26.5']
];

const MEN_OUTERWEAR_ROWS: string[][] = [
  ['XS', '38', '17', '25.5', '23.5'],
  ['S', '40', '17.8', '26.5', '24'],
  ['M', '42', '18.5', '27.5', '24.5'],
  ['L', '44', '19.5', '28.5', '25.2'],
  ['XL', '46', '20.5', '29.5', '25.8'],
  ['XXL', '48', '21.5', '30.5', '26.5'],
  ['3XL', '50', '22.2', '31', '27']
];

const MEN_SUIT_NUMERIC_ROWS: string[][] = [
  ['36', '36', '30', '17', '28.5'],
  ['38', '38', '32', '17.5', '29'],
  ['40', '40', '34', '18.2', '29.5'],
  ['42', '42', '36', '19', '30'],
  ['44', '44', '38', '19.8', '30.5'],
  ['46', '46', '40', '20.5', '31']
];

const MEN_PANTS_NUMERIC_ROWS: string[][] = [
  ['28', '28', '36', '39'],
  ['30', '30', '38', '40'],
  ['32', '32', '40', '40.5'],
  ['34', '34', '42', '41'],
  ['36', '36', '44', '41.5'],
  ['38', '38', '46', '42'],
  ['40', '40', '48', '42.5'],
  ['42', '42', '50', '42.5']
];

const MEN_PANTS_LETTER_ROWS: string[][] = [
  ['XS', '26–27', '35', '38.5'],
  ['S', '28–29', '37', '39.5'],
  ['M', '30–32', '39.5', '40.5'],
  ['L', '33–34', '41.5', '41'],
  ['XL', '35–36', '43.5', '41.5'],
  ['XXL', '37–39', '46', '42']
];

const MEN_SHORTS_NUMERIC_ROWS: string[][] = [
  ['28', '28', '36', '17.5'],
  ['30', '30', '38', '18'],
  ['32', '32', '40', '18.5'],
  ['34', '34', '42', '19'],
  ['36', '36', '44', '19.5'],
  ['38', '38', '46', '20']
];

const MEN_SHORTS_LETTER_ROWS: string[][] = [
  ['S', '28–30', '37', '17.5'],
  ['M', '31–32', '39.5', '18.5'],
  ['L', '33–34', '41.5', '19'],
  ['XL', '35–36', '43.5', '19.5'],
  ['XXL', '37–39', '46', '20']
];

const WOMEN_TOPS_ROWS: string[][] = [
  ['XS', '32', '26', '23'],
  ['S', '34', '28', '24'],
  ['M', '36', '30', '25'],
  ['L', '38', '32', '26'],
  ['XL', '40', '34', '27'],
  ['XXL', '42', '36', '27.5'],
  ['3XL', '44', '38', '28']
];

const WOMEN_OUTERWEAR_ROWS: string[][] = [
  ['XS', '34', '14.5', '22.5', '22'],
  ['S', '36', '15', '23.5', '22.5'],
  ['M', '38', '15.5', '24.5', '23'],
  ['L', '40', '16', '25.5', '23.5'],
  ['XL', '42', '16.8', '26.5', '24'],
  ['XXL', '44', '17.5', '27', '24.5']
];

const WOMEN_KURTI_ROWS: string[][] = [
  ['XS', '34', '28', '36', '40'],
  ['S', '36', '30', '38', '41'],
  ['M', '38', '32', '40', '42'],
  ['L', '40', '34', '42', '43'],
  ['XL', '42', '36', '44', '44'],
  ['XXL', '44', '38', '46', '44.5'],
  ['3XL', '46', '40', '48', '45']
];

const WOMEN_DRESS_ROWS: string[][] = [
  ['XS', '32', '25', '35', '36'],
  ['S', '34', '27', '37', '37.5'],
  ['M', '36', '29', '39', '39'],
  ['L', '38', '31', '41', '40.5'],
  ['XL', '40', '33.5', '43', '41.5'],
  ['XXL', '42', '36', '45', '42']
];

const WOMEN_BLOUSE_ROWS: string[][] = [
  ['32', '32', '26', '13.5'],
  ['34', '34', '28', '14'],
  ['36', '36', '30', '14.5'],
  ['38', '38', '32', '15'],
  ['40', '40', '34', '15.5'],
  ['42', '42', '36', '16']
];

const WOMEN_PANTS_NUMERIC_ROWS: string[][] = [
  ['26', '26', '35.5', '37.5'],
  ['28', '28', '37.5', '38'],
  ['30', '30', '39.5', '38.5'],
  ['32', '32', '41.5', '39'],
  ['34', '34', '43.5', '39.5'],
  ['36', '36', '45.5', '40'],
  ['38', '38', '47.5', '40']
];

const WOMEN_PANTS_LETTER_ROWS: string[][] = [
  ['XS', '25–26', '35', '37.5'],
  ['S', '27–28', '37', '38'],
  ['M', '29–30', '39', '38.5'],
  ['L', '31–32', '41', '39'],
  ['XL', '33–34', '43', '39.5'],
  ['XXL', '35–36', '45', '40']
];

const WOMEN_LEGGINGS_ROWS: string[][] = [
  ['XS', '24–26', '33–35', '36'],
  ['S', '27–28', '35–37', '37'],
  ['M', '29–30', '37–39', '38'],
  ['L', '31–33', '39–41.5', '39'],
  ['XL', '34–36', '42–44', '39.5'],
  ['XXL', '37–39', '44–47', '40']
];

const WOMEN_SHORTS_LETTER_ROWS: string[][] = [
  ['XS', '25–26', '35', '12.5'],
  ['S', '27–28', '37', '13'],
  ['M', '29–30', '39', '13.5'],
  ['L', '31–32', '41', '14'],
  ['XL', '33–34', '43', '14.5']
];

const UNISEX_TOPS_ROWS: string[][] = [
  ['XS', '35', '16', '25'],
  ['S', '37', '16.8', '26'],
  ['M', '39', '17.5', '27'],
  ['L', '41', '18.5', '28'],
  ['XL', '43', '19.5', '29'],
  ['XXL', '45', '20.5', '30'],
  ['3XL', '47', '21.5', '30.5']
];

const UNISEX_OUTERWEAR_ROWS: string[][] = [
  ['XS', '37', '16.5', '25', '23'],
  ['S', '39', '17.2', '26', '23.5'],
  ['M', '41', '18', '27', '24'],
  ['L', '43', '19', '28', '24.8'],
  ['XL', '45', '20', '29', '25.5'],
  ['XXL', '47', '21', '30', '26']
];

const MEN_SHOE_ROWS: string[][] = [
  ['38', '5', '6', '24.0'],
  ['39', '6', '7', '24.5'],
  ['40', '6.5', '7.5', '25.3'],
  ['41', '7', '8', '26.0'],
  ['42', '8', '9', '26.7'],
  ['43', '9', '10', '27.3'],
  ['44', '9.5', '10.5', '28.0'],
  ['45', '10.5', '11.5', '28.7'],
  ['46', '11', '12', '29.3']
];

const WOMEN_SHOE_ROWS: string[][] = [
  ['35', '2.5', '5', '22.0'],
  ['36', '3.5', '6', '22.7'],
  ['37', '4', '6.5', '23.3'],
  ['38', '5', '7.5', '24.0'],
  ['39', '6', '8.5', '24.7'],
  ['40', '6.5', '9', '25.3'],
  ['41', '7.5', '10', '26.0']
];

const KIDS_SHOE_ROWS: string[][] = [
  ['24', '2–3Y', '14.7'],
  ['25', '3Y', '15.3'],
  ['26', '3–4Y', '16.0'],
  ['27', '4Y', '16.7'],
  ['28', '4–5Y', '17.3'],
  ['29', '5–6Y', '18.0'],
  ['30', '6–7Y', '18.7'],
  ['31', '7–8Y', '19.3'],
  ['32', '8–9Y', '20.0'],
  ['33', '9–10Y', '20.7'],
  ['34', '10–11Y', '21.3'],
  ['35', '11–12Y', '22.0']
];

const BELT_ROWS: string[][] = [
  ['28', '27–29', '34'],
  ['30', '29–31', '36'],
  ['32', '31–33', '38'],
  ['34', '33–35', '40'],
  ['36', '35–37', '42'],
  ['38', '37–39', '44'],
  ['40', '39–41', '46']
];

const HEADWEAR_ROWS: string[][] = [
  ['S', '54–55 cm', '21.3–21.7'],
  ['M', '56–57 cm', '22.0–22.4'],
  ['L', '58–59 cm', '22.8–23.2'],
  ['XL', '60–61 cm', '23.6–24.0'],
  ['Free Size', '55–60 cm', '21.6–23.6']
];

const SOCKS_ROWS: string[][] = [
  ['S', '35–38', '22–24'],
  ['M', '39–42', '24.5–27'],
  ['L', '43–46', '27.5–29.5'],
  ['Free Size', '37–44', '23.5–28']
];

const resolveTableSpec = (
  audience: SizeAudience,
  garment: ChartGarmentType,
  sizes: string[]
): TableSpec | null => {
  if (garment === 'none') return null;

  const isLetter = usesLetterSizes(sizes);
  const isYear = usesYearSizes(sizes);

  if (garment === 'baby' || audience === 'baby') {
    return {
      garmentLabel: 'Baby Apparel (0–24M)',
      header: ['Age', 'Height', 'Weight', 'Chest (in)', 'Length (in)'],
      rows: BABY_ROWS
    };
  }

  if (garment === 'footwear') {
    if (audience === 'kids') {
      return {
        garmentLabel: "Kids' Footwear",
        header: ['Size (EU)', 'Approx Age', 'Foot (cm)'],
        rows: KIDS_SHOE_ROWS
      };
    }
    if (audience === 'women') {
      return {
        garmentLabel: "Women's Footwear",
        header: ['Size (EU)', 'UK', 'US (W)', 'Foot (cm)'],
        rows: WOMEN_SHOE_ROWS
      };
    }
    return {
      garmentLabel: audience === 'men' ? "Men's Footwear" : 'Footwear',
      header: ['Size (EU)', 'UK', 'US', 'Foot (cm)'],
      rows: MEN_SHOE_ROWS
    };
  }

  if (garment === 'belt') {
    return {
      garmentLabel: 'Belts',
      header: ['Belt Size', 'Waist Fit (in)', 'Total Strap (in)'],
      rows: BELT_ROWS
    };
  }

  if (garment === 'headwear') {
    return {
      garmentLabel: 'Caps & Hats',
      header: ['Size', 'Head (cm)', 'Head (in)'],
      rows: HEADWEAR_ROWS
    };
  }

  if (garment === 'socks') {
    return {
      garmentLabel: 'Socks & Gloves',
      header: ['Size', 'Shoe Fit (EU)', 'Foot (cm)'],
      rows: SOCKS_ROWS
    };
  }

  // ── KIDS APPAREL (Age sizes by default, OR Kids S/M/L if letter sizes picked) ────────
  if (audience === 'kids') {
    const preferLetter = isLetter && !isYear;

    if (garment === 'pants' || garment === 'leggings') {
      return preferLetter
        ? {
            garmentLabel: "Kids' Pants (S–XL)",
            header: ['Size', 'Approx Age', 'Waist (in)', 'Hip (in)', 'Length (in)'],
            rows: KIDS_LETTER_PANTS_ROWS
          }
        : {
            garmentLabel: "Kids' Pants & Bottoms",
            header: ['Age', 'Waist (in)', 'Hip (in)', 'Length (in)'],
            rows: KIDS_AGE_PANTS_ROWS
          };
    }

    if (garment === 'shorts') {
      return preferLetter
        ? {
            garmentLabel: "Kids' Shorts (S–XL)",
            header: ['Size', 'Approx Age', 'Waist (in)', 'Hip (in)', 'Length (in)'],
            rows: KIDS_LETTER_PANTS_ROWS.map(([s, age, w, h], i) => [s, age, w, h, String(11 + i * 2)])
          }
        : {
            garmentLabel: "Kids' Shorts",
            header: ['Age', 'Waist (in)', 'Hip (in)', 'Length (in)'],
            rows: KIDS_AGE_SHORTS_ROWS
          };
    }

    if (garment === 'dress_skirt') {
      return preferLetter
        ? {
            garmentLabel: "Kids' Dresses & Skirts",
            header: ['Size', 'Approx Age', 'Chest (in)', 'Waist (in)', 'Length (in)'],
            rows: [
              ['XS', '3-4Y', '22', '21', '22'],
              ['S', '5-6Y', '24', '22', '25.5'],
              ['M', '7-8Y', '26', '24', '29'],
              ['L', '9-10Y', '29', '26', '33'],
              ['XL', '11-12Y', '32', '28', '36']
            ]
          }
        : {
            garmentLabel: "Kids' Dresses & Skirts",
            header: ['Age', 'Chest (in)', 'Waist (in)', 'Length (in)'],
            rows: KIDS_AGE_DRESS_ROWS
          };
    }

    if (garment === 'outerwear' || garment === 'suits') {
      return preferLetter
        ? {
            garmentLabel: "Kids' Jackets & Winter Wear",
            header: ['Size', 'Approx Age', 'Chest (in)', 'Length (in)', 'Sleeve (in)'],
            rows: KIDS_LETTER_WINTER_ROWS
          }
        : {
            garmentLabel: "Kids' Winter & Outerwear",
            header: ['Age', 'Chest (in)', 'Length (in)', 'Sleeve (in)'],
            rows: KIDS_AGE_WINTER_ROWS
          };
    }

    if (garment === 'school') {
      return preferLetter
        ? {
            garmentLabel: 'School Uniforms',
            header: ['Size', 'Approx Age', 'Chest (in)', 'Length (in)'],
            rows: KIDS_LETTER_TOPS_ROWS
          }
        : {
            garmentLabel: 'School Uniforms',
            header: ['Age', 'Height', 'Chest (in)', 'Length (in)'],
            rows: KIDS_AGE_TOPS_ROWS
          };
    }

    // Default Kids Tops / Shirts / Sets
    return preferLetter
      ? {
          garmentLabel: garment === 'sets' ? "Kids' Sets (S–XL)" : "Kids' Clothing (S–XL)",
          header: ['Size', 'Approx Age', 'Chest (in)', 'Length (in)'],
          rows: KIDS_LETTER_TOPS_ROWS
        }
      : {
          garmentLabel: garment === 'sets' ? "Kids' Sets" : "Kids' Clothing",
          header: ['Age', 'Height', 'Chest (in)', 'Length (in)'],
          rows: KIDS_AGE_TOPS_ROWS
        };
  }

  // ── WOMEN'S APPAREL (Distinct bust/waist/hip proportions) ────────────────────────────
  if (audience === 'women') {
    if (garment === 'blouse') {
      return {
        garmentLabel: "Women's Saree Blouses",
        header: ['Size', 'Bust (in)', 'Underbust (in)', 'Length (in)'],
        rows: WOMEN_BLOUSE_ROWS
      };
    }
    if (garment === 'ethnic_women') {
      return {
        garmentLabel: "Women's Kurtis & Ethnic",
        header: ['Size', 'Bust (in)', 'Waist (in)', 'Hip (in)', 'Length (in)'],
        rows: WOMEN_KURTI_ROWS
      };
    }
    if (garment === 'dress_skirt') {
      return {
        garmentLabel: "Women's Dresses & Gowns",
        header: ['Size', 'Bust (in)', 'Waist (in)', 'Hip (in)', 'Length (in)'],
        rows: WOMEN_DRESS_ROWS
      };
    }
    if (garment === 'leggings') {
      return {
        garmentLabel: "Women's Leggings",
        header: ['Size', 'Waist (in)', 'Hip (in)', 'Length (in)'],
        rows: WOMEN_LEGGINGS_ROWS
      };
    }
    if (garment === 'shorts') {
      return usesNumericWaist(sizes) && !isLetter
        ? {
            garmentLabel: "Women's Shorts",
            header: ['Size', 'Waist (in)', 'Hip (in)', 'Length (in)'],
            rows: WOMEN_PANTS_NUMERIC_ROWS.map(([s, w, h]) => [s, w, h, '13.5'])
          }
        : {
            garmentLabel: "Women's Shorts",
            header: ['Size', 'Waist (in)', 'Hip (in)', 'Length (in)'],
            rows: WOMEN_SHORTS_LETTER_ROWS
          };
    }
    if (garment === 'pants') {
      return isLetter && !usesNumericWaist(sizes)
        ? {
            garmentLabel: "Women's Pants & Jeans",
            header: ['Size', 'Waist (in)', 'Hip (in)', 'Length (in)'],
            rows: WOMEN_PANTS_LETTER_ROWS
          }
        : {
            garmentLabel: "Women's Pants & Jeans",
            header: ['Size', 'Waist (in)', 'Hip (in)', 'Length (in)'],
            rows: WOMEN_PANTS_NUMERIC_ROWS
          };
    }
    if (garment === 'outerwear' || garment === 'suits') {
      return {
        garmentLabel: garment === 'suits' ? "Women's Blazers & Suits" : "Women's Jackets & Sweaters",
        header: ['Size', 'Bust (in)', 'Shoulder (in)', 'Length (in)', 'Sleeve (in)'],
        rows: WOMEN_OUTERWEAR_ROWS
      };
    }
    if (garment === 'sets') {
      return {
        garmentLabel: "Women's Sets",
        header: ['Size', 'Bust (in)', 'Waist (in)', 'Hip (in)', 'Top Len (in)'],
        rows: WOMEN_KURTI_ROWS.map(([s, b, w, h]) => [s, b, w, h, '25'])
      };
    }
    return {
      garmentLabel: garment === 'shirts' ? "Women's Shirts" : "Women's Tops & Tees",
      header: ['Size', 'Bust (in)', 'Waist (in)', 'Length (in)'],
      rows: WOMEN_TOPS_ROWS
    };
  }

  // ── MEN'S APPAREL (Distinct broad-shoulder / chest proportions) ───────────────────────
  if (audience === 'men') {
    if (garment === 'suits') {
      return isLetter
        ? {
            garmentLabel: "Men's Suits & Blazers",
            header: ['Size', 'Chest (in)', 'Shoulder (in)', 'Length (in)', 'Sleeve (in)'],
            rows: MEN_OUTERWEAR_ROWS
          }
        : {
            garmentLabel: "Men's Suits & Blazers",
            header: ['Size', 'Chest (in)', 'Waist (in)', 'Shoulder (in)', 'Length (in)'],
            rows: MEN_SUIT_NUMERIC_ROWS
          };
    }
    if (garment === 'outerwear') {
      return {
        garmentLabel: "Men's Jackets & Hoodies",
        header: ['Size', 'Chest (in)', 'Shoulder (in)', 'Length (in)', 'Sleeve (in)'],
        rows: MEN_OUTERWEAR_ROWS
      };
    }
    if (garment === 'shorts') {
      return isLetter && !usesNumericWaist(sizes)
        ? {
            garmentLabel: "Men's Shorts",
            header: ['Size', 'Waist (in)', 'Hip (in)', 'Length (in)'],
            rows: MEN_SHORTS_LETTER_ROWS
          }
        : {
            garmentLabel: "Men's Shorts",
            header: ['Size', 'Waist (in)', 'Hip (in)', 'Length (in)'],
            rows: MEN_SHORTS_NUMERIC_ROWS
          };
    }
    if (garment === 'pants') {
      return isLetter && !usesNumericWaist(sizes)
        ? {
            garmentLabel: "Men's Pants & Jeans",
            header: ['Size', 'Waist (in)', 'Hip (in)', 'Length (in)'],
            rows: MEN_PANTS_LETTER_ROWS
          }
        : {
            garmentLabel: "Men's Pants & Jeans",
            header: ['Size', 'Waist (in)', 'Hip (in)', 'Length (in)'],
            rows: MEN_PANTS_NUMERIC_ROWS
          };
    }
    if (garment === 'ethnic_men') {
      return {
        garmentLabel: "Men's Traditional Wear",
        header: ['Size', 'Chest (in)', 'Shoulder (in)', 'Kurta Len (in)', 'Sleeve (in)'],
        rows: MEN_SHIRTS_ROWS.map(([s, c, sh, len, sl]) => [s, c, sh, String(Number(len) + 9), sl])
      };
    }
    if (garment === 'shirts') {
      return {
        garmentLabel: "Men's Shirts",
        header: ['Size', 'Chest (in)', 'Shoulder (in)', 'Length (in)', 'Sleeve (in)'],
        rows: MEN_SHIRTS_ROWS
      };
    }
    if (garment === 'innerwear') {
      return {
        garmentLabel: "Men's Innerwear",
        header: ['Size', 'Waist (in)', 'Chest (in)'],
        rows: [
          ['S', '28–30', '36–38'],
          ['M', '31–33', '38–40'],
          ['L', '34–36', '40–42'],
          ['XL', '37–39', '42–44'],
          ['XXL', '40–42', '44–46']
        ]
      };
    }
    return {
      garmentLabel: garment === 'sets' ? "Men's Sets" : "Men's T-Shirts & Tops",
      header: ['Size', 'Chest (in)', 'Shoulder (in)', 'Length (in)'],
      rows: MEN_TOPS_ROWS
    };
  }

  // ── UNISEX APPAREL ────────────────────────────────────────────────────────────────────
  if (garment === 'pants' || garment === 'shorts') {
    return isLetter && !usesNumericWaist(sizes)
      ? {
          garmentLabel: garment === 'shorts' ? 'Unisex Shorts' : 'Unisex Pants & Joggers',
          header: ['Size', 'Waist (in)', 'Hip (in)', 'Length (in)'],
          rows: garment === 'shorts' ? MEN_SHORTS_LETTER_ROWS : MEN_PANTS_LETTER_ROWS
        }
      : {
          garmentLabel: garment === 'shorts' ? 'Unisex Shorts' : 'Unisex Pants & Jeans',
          header: ['Size', 'Waist (in)', 'Hip (in)', 'Length (in)'],
          rows: garment === 'shorts' ? MEN_SHORTS_NUMERIC_ROWS : MEN_PANTS_NUMERIC_ROWS
        };
  }
  if (garment === 'outerwear' || garment === 'suits') {
    return {
      garmentLabel: 'Unisex Outerwear & Hoodies',
      header: ['Size', 'Chest (in)', 'Shoulder (in)', 'Length (in)', 'Sleeve (in)'],
      rows: UNISEX_OUTERWEAR_ROWS
    };
  }
  return {
    garmentLabel: garment === 'sets' ? 'Unisex & Family Sets' : 'Unisex Tops & Tees',
    header: ['Size', 'Chest (in)', 'Shoulder (in)', 'Length (in)'],
    rows: UNISEX_TOPS_ROWS
  };
};

/**
 * Builds the exact smart size chart table directly from a classified audience & garment type
 * (used by both deterministic rules and Gemini AI size-chart inference).
 */
export const buildChartForClassification = (input: {
  audience: SizeAudience;
  garmentType: ChartGarmentType;
  availableSizes?: string[];
}): SmartSizeChartResult => {
  const { audience, garmentType } = input;
  const sizes = cleanSizes(input.availableSizes);
  const spec = resolveTableSpec(audience, garmentType, sizes);

  if (!spec) {
    return {
      chart: '',
      audience,
      garmentType: 'none',
      audienceLabel: AUDIENCE_LABELS[audience],
      garmentLabel: 'No size chart',
      summary: 'No size chart needed'
    };
  }

  const chart = buildChartText(spec.header, spec.rows);
  const audienceLabel = AUDIENCE_LABELS[audience];
  return {
    chart,
    audience,
    garmentType,
    audienceLabel,
    garmentLabel: spec.garmentLabel,
    summary: `${spec.garmentLabel}`
  };
};

/**
 * Generates a smart default size chart tailored to category, subcategory, department, product name, and sizes.
 */
export const generateSmartSizeChart = (input: SmartSizeChartInput): SmartSizeChartResult => {
  const audience = inferSizeAudience(input);
  const garmentType = inferChartGarmentType(input, audience);
  return buildChartForClassification({
    audience,
    garmentType,
    availableSizes: input.availableSizes
  });
};

/**
 * Returns the active size chart for a catalog product:
 * - Owner's customized chart if saved and valid
 * - Otherwise the auto-generated smart chart matching its category, subcategory, gender & sizes
 */
export const resolveProductSizeChart = (
  item: SmartSizeChartInput & { sizeChart?: string } | null | undefined,
  categoryName?: string
): ResolvedProductSizeChart | null => {
  if (!item) return null;
  const smart = generateSmartSizeChart({ ...item, categoryName: item.categoryName || categoryName });
  const rawSaved = (item.sizeChart || '').trim();
  if (rawSaved && parseSizeChart(rawSaved)) {
    return {
      ...smart,
      chart: rawSaved,
      isAuto: false
    };
  }
  if (!smart.chart || !parseSizeChart(smart.chart)) {
    return null;
  }
  return {
    ...smart,
    isAuto: true
  };
};

// ── Unit Detection & Conversion (Inches <-> Centimeters) ────────────────────────────────

export type ChartLengthUnit = 'in' | 'cm';

const INCH_COL_RE = /\(\s*in(?:ch(?:es)?)?\s*\)/i;
const CM_COL_RE = /\(\s*cm\s*\)/i;

export const detectChartUnits = (header: string[]): { hasIn: boolean; hasCm: boolean; defaultUnit: ChartLengthUnit | null } => {
  const hasIn = header.some((h) => INCH_COL_RE.test(h));
  const hasCm = header.some((h) => CM_COL_RE.test(h));
  if (!hasIn && !hasCm) return { hasIn: false, hasCm: false, defaultUnit: null };
  return { hasIn, hasCm, defaultUnit: hasIn ? 'in' : 'cm' };
};

const roundHalf = (val: number, decimals: 0 | 1): string => {
  if (decimals === 0) return String(Math.round(val));
  const r = Math.round(val * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
};

const convertCellMeasurement = (cell: string, from: ChartLengthUnit, to: ChartLengthUnit): string => {
  if (from === to) return cell;
  const factor = to === 'cm' ? 2.54 : 1 / 2.54;
  return cell
    .replace(/\b(cm|in|")\b/gi, '')
    .replace(/\d+(?:\.\d+)?/g, (num) => {
      const n = parseFloat(num);
      if (!Number.isFinite(n)) return num;
      return roundHalf(n * factor, to === 'cm' ? 1 : 1);
    })
    .trim();
};

export const convertSizeChartUnits = (parsed: ParsedSizeChart, targetUnit: ChartLengthUnit): ParsedSizeChart => {
  const colFrom: Array<ChartLengthUnit | null> = parsed.header.map((h) => {
    if (INCH_COL_RE.test(h)) return 'in';
    if (CM_COL_RE.test(h)) return 'cm';
    return null;
  });

  const header = parsed.header.map((h, i) => {
    const from = colFrom[i];
    if (!from || from === targetUnit) return h;
    return targetUnit === 'cm'
      ? h.replace(INCH_COL_RE, '(cm)')
      : h.replace(CM_COL_RE, '(in)');
  });

  const rows = parsed.rows.map((r) =>
    r.map((cell, i) => {
      const from = colFrom[i];
      if (!from || from === targetUnit || !cell || cell === '-') return cell;
      return convertCellMeasurement(cell, from, targetUnit);
    })
  );

  return { header, rows };
};

// ── Rich Department-Aware Presets for Owner Customization ───────────────────────────────

export interface SizeChartPreset {
  label: string;
  group: 'Men' | 'Women' | 'Kids & Baby' | 'Footwear & Acc';
  text: string;
}

export const SIZE_CHART_PRESETS: SizeChartPreset[] = [
  // Men
  {
    label: "Men's T-Shirt",
    group: 'Men',
    text: buildChartText(['Size', 'Chest (in)', 'Shoulder (in)', 'Length (in)'], MEN_TOPS_ROWS)
  },
  {
    label: "Men's Shirt",
    group: 'Men',
    text: buildChartText(['Size', 'Chest (in)', 'Shoulder (in)', 'Length (in)', 'Sleeve (in)'], MEN_SHIRTS_ROWS)
  },
  {
    label: "Men's Jacket / Hoodie",
    group: 'Men',
    text: buildChartText(['Size', 'Chest (in)', 'Shoulder (in)', 'Length (in)', 'Sleeve (in)'], MEN_OUTERWEAR_ROWS)
  },
  {
    label: "Men's Pants / Jeans",
    group: 'Men',
    text: buildChartText(['Size', 'Waist (in)', 'Hip (in)', 'Length (in)'], MEN_PANTS_NUMERIC_ROWS)
  },
  // Women
  {
    label: "Women's Top / Tee",
    group: 'Women',
    text: buildChartText(['Size', 'Bust (in)', 'Waist (in)', 'Length (in)'], WOMEN_TOPS_ROWS)
  },
  {
    label: "Women's Kurti",
    group: 'Women',
    text: buildChartText(['Size', 'Bust (in)', 'Waist (in)', 'Hip (in)', 'Length (in)'], WOMEN_KURTI_ROWS)
  },
  {
    label: "Women's Dress / Gown",
    group: 'Women',
    text: buildChartText(['Size', 'Bust (in)', 'Waist (in)', 'Hip (in)', 'Length (in)'], WOMEN_DRESS_ROWS)
  },
  {
    label: "Women's Pants / Jeans",
    group: 'Women',
    text: buildChartText(['Size', 'Waist (in)', 'Hip (in)', 'Length (in)'], WOMEN_PANTS_NUMERIC_ROWS)
  },
  // Kids & Baby
  {
    label: "Kids' Age (2–14Y)",
    group: 'Kids & Baby',
    text: buildChartText(['Age', 'Height', 'Chest (in)', 'Length (in)'], KIDS_AGE_TOPS_ROWS)
  },
  {
    label: "Kids' Clothing (S–XL)",
    group: 'Kids & Baby',
    text: buildChartText(['Size', 'Approx Age', 'Chest (in)', 'Length (in)'], KIDS_LETTER_TOPS_ROWS)
  },
  {
    label: "Kids' Pants",
    group: 'Kids & Baby',
    text: buildChartText(['Age', 'Waist (in)', 'Hip (in)', 'Length (in)'], KIDS_AGE_PANTS_ROWS)
  },
  {
    label: "Kids' Dress / Skirt",
    group: 'Kids & Baby',
    text: buildChartText(['Age', 'Chest (in)', 'Waist (in)', 'Length (in)'], KIDS_AGE_DRESS_ROWS)
  },
  {
    label: 'Baby (0–24M)',
    group: 'Kids & Baby',
    text: buildChartText(['Age', 'Height', 'Weight', 'Chest (in)', 'Length (in)'], BABY_ROWS)
  },
  // Footwear & Accessories
  {
    label: "Men's Shoes (EU)",
    group: 'Footwear & Acc',
    text: buildChartText(['Size (EU)', 'UK', 'US', 'Foot (cm)'], MEN_SHOE_ROWS)
  },
  {
    label: "Women's Shoes (EU)",
    group: 'Footwear & Acc',
    text: buildChartText(['Size (EU)', 'UK', 'US (W)', 'Foot (cm)'], WOMEN_SHOE_ROWS)
  },
  {
    label: "Kids' Shoes (EU)",
    group: 'Footwear & Acc',
    text: buildChartText(['Size (EU)', 'Approx Age', 'Foot (cm)'], KIDS_SHOE_ROWS)
  },
  {
    label: 'Belts',
    group: 'Footwear & Acc',
    text: buildChartText(['Belt Size', 'Waist Fit (in)', 'Total Strap (in)'], BELT_ROWS)
  }
];
