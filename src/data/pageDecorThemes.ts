// Festive & Promotional Page Decoration themes (22 curated presets + Default Off).
// Color-corrected for WCAG AA/AAA contrast across Light Mode, Dark Mode, headers, hanging bars, sliders, and login.
// Shared between frontend components and the server settings sanitizer (no DOM/browser imports).

import { categorySaleLive, type CategorySale } from '../utils/pricing';

export type PageDecorActivationMode = 'with_sale' | 'always';
export type PageDecorEffectLevel = 'off' | 'subtle' | 'festive';
export type PageDecorCategory = 'default' | 'festival' | 'offer';
export type PageDecorParticleStyle =
  | 'none'
  | 'sparkles'
  | 'petals'
  | 'snow'
  | 'confetti'
  | 'embers'
  | 'lanterns'
  | 'flags';

export interface PageDecorSettings {
  themeId: string;
  activationMode: PageDecorActivationMode;
  effectLevel: PageDecorEffectLevel;
  /** Custom year shown ONLY when a New Year preset (nepali-new-year / english-new-year) is selected */
  customYear?: string;
  /** Optional custom event title shown on the festive hanging bar (max 40 chars) */
  customTitle?: string;
}

export interface PageDecorTheme {
  id: string;
  name: string;
  shortName: string;
  tagline: string;
  category: PageDecorCategory;
  supportsCustomYear?: boolean;
  defaultYearHint?: string;
  /** High-impact night/luxury themes enforce deep dark surfaces with luminous contrast even in light mode */
  forceDarkSurface?: boolean;
  /** Three preview swatch colors [primary, secondary, accent] */
  swatches: [string, string, string];
  /** Header background image / gradient (CSS background shorthand) */
  headerBg: string;
  /** True when the custom header background image is bright/light and requires dark high-contrast text & icons */
  headerIsLight?: boolean;
  /** Primary crisp high-contrast text on header */
  headerText: string;
  /** Calibrated high-contrast accent color for 2nd word of Shop Name on this specific header */
  headerAccentText: string;
  /** Muted subtitle/caption text on header */
  headerMuted: string;
  headerBorder: string;
  headerTrimGradient: string;
  /** Subtle ambient luminous wash moving inside the header background */
  headerGlow: string;
  /** Color-corrected clean editorial page background wash in light mode */
  pageBgLight: string;
  /** Color-corrected deep obsidian/ink tinted page background in dark mode */
  pageBgDark: string;
  /** Surface card/section border accent */
  surfaceBorderLight: string;
  surfaceBorderDark: string;
  /** Accent buttons / active tabs / highlights (strictly contrast-paired with accentText) */
  accentBg: string;
  accentHoverBg: string;
  accentText: string;
  accentRing: string;
  /** Extendable hanging bar theme palette (applied to ALL hanging bars during active discount) */
  barBg: string;
  barBorder: string;
  barText: string;
  barSubText: string;
  barAccent: string;
  barGlow: string;
  /** Ambient radial glow & gentle floating particles */
  auraPrimary: string;
  auraSecondary: string;
  particleStyle: PageDecorParticleStyle;
  particleColors: string[];
  /** Extracted transparent custom particle artwork sprites (no title text) */
  particleSprites: readonly string[];
  /** Optional scale multiplier for delicate/wide artwork sprites (default 1) */
  particleScale?: number;
}

const buildSpriteSet = (folder: string, count = 8): readonly string[] =>
  Array.from({ length: count }, (_, idx) => `/assets/decor-particles/${folder}/p${idx + 1}.png`);

const buildHeaderBg = (id: string, scrim?: string): string =>
  scrim
    ? `${scrim}, url('/assets/decor-headers/${id}.jpg') center / cover no-repeat`
    : `url('/assets/decor-headers/${id}.jpg') center / cover no-repeat`;

export const DEFAULT_SALE_PARTICLE_SPRITES: readonly string[] = buildSpriteSet('default', 8);

export const DEFAULT_PAGE_DECOR: PageDecorSettings = {
  themeId: 'default',
  activationMode: 'with_sale',
  effectLevel: 'subtle',
  customYear: '',
  customTitle: '',
};

export const PAGE_DECOR_THEMES: readonly PageDecorTheme[] = [
  // =========================================================================
  // DEFAULT (OFF)
  // =========================================================================
  {
    id: 'default',
    name: 'Default (No Decoration)',
    shortName: 'Default',
    tagline: 'Clean everyday storefront',
    category: 'default',
    swatches: ['#f8fafc', '#10b981', '#0f172a'],
    headerBg: buildHeaderBg('default'),
    headerIsLight: true,
    headerText: '#0f172a',
    headerAccentText: '#b45309',
    headerMuted: '#334155',
    headerBorder: 'rgba(180, 140, 70, 0.38)',
    headerTrimGradient: 'linear-gradient(90deg, #1e293b, #d4af37, #f59e0b, #d4af37, #1e293b)',
    headerGlow: 'rgba(245, 158, 11, 0.16)',
    pageBgLight: '',
    pageBgDark: '',
    surfaceBorderLight: '',
    surfaceBorderDark: '',
    accentBg: '#10b981',
    accentHoverBg: '#059669',
    accentText: '#ffffff',
    accentRing: 'rgba(16,185,129,0.35)',
    barBg: 'linear-gradient(135deg, #991b1b 0%, #dc2626 55%, #b91c1c 100%)',
    barBorder: 'rgba(253, 224, 71, 0.78)',
    barText: '#ffffff',
    barSubText: '#fef08a',
    barAccent: '#facc15',
    barGlow: 'rgba(220, 38, 38, 0.36)',
    auraPrimary: 'transparent',
    auraSecondary: 'transparent',
    particleStyle: 'none',
    particleColors: ['#f59e0b', '#ef4444', '#fde047'],
    particleSprites: DEFAULT_SALE_PARTICLE_SPRITES,
    particleScale: 1.18,
  },

  // =========================================================================
  // 12 NEPALI FESTIVALS (Calibrated cultural palettes & high-contrast tokens)
  // =========================================================================
  {
    id: 'dashain',
    name: 'Dashain',
    shortName: 'Dashain',
    tagline: 'Royal sindoor crimson, jamara & marigold gold',
    category: 'festival',
    swatches: ['#8c1120', '#d97706', '#fde047'],
    headerBg: buildHeaderBg('dashain', 'linear-gradient(90deg, rgba(64,12,8,0.22) 0%, rgba(92,24,10,0.34) 50%, rgba(64,12,8,0.22) 100%)'),
    headerIsLight: false,
    headerText: '#fffdf5',
    headerAccentText: '#fef08a',
    headerMuted: '#fde68a',
    headerBorder: 'rgba(251, 191, 36, 0.48)',
    headerTrimGradient: 'linear-gradient(90deg, #b91c1c, #f59e0b, #fde047, #dc2626, #f59e0b, #b91c1c)',
    headerGlow: 'rgba(251, 191, 36, 0.24)',
    pageBgLight: 'linear-gradient(180deg, #fffaf2 0%, #fffbf7 52%, #fef6f5 100%)',
    pageBgDark: 'linear-gradient(180deg, #160a0c 0%, #120b0d 55%, #160e0a 100%)',
    surfaceBorderLight: 'rgba(185, 28, 28, 0.16)',
    surfaceBorderDark: 'rgba(251, 191, 36, 0.22)',
    accentBg: '#c81e2b',
    accentHoverBg: '#a61420',
    accentText: '#ffffff',
    accentRing: 'rgba(245, 158, 11, 0.45)',
    barBg: 'linear-gradient(135deg, #6e0f19 0%, #a61420 52%, #9a3412 100%)',
    barBorder: 'rgba(253, 224, 71, 0.82)',
    barText: '#fffdf5',
    barSubText: '#fde047',
    barAccent: '#fbbf24',
    barGlow: 'rgba(185, 28, 28, 0.42)',
    auraPrimary: 'rgba(220, 38, 38, 0.10)',
    auraSecondary: 'rgba(245, 158, 11, 0.12)',
    particleStyle: 'petals',
    particleColors: ['#fbbf24', '#f59e0b', '#fde047', '#fb7185'],
    particleSprites: buildSpriteSet('dashain'),
    particleScale: 1.08,
  },
  {
    id: 'tihar',
    name: 'Tihar / Deepawali',
    shortName: 'Tihar / Deepawali',
    tagline: 'Velvet night indigo & warm flickering diyo gold',
    category: 'festival',
    forceDarkSurface: true,
    swatches: ['#1a0d33', '#f59e0b', '#fde047'],
    headerBg: buildHeaderBg('tihar'),
    headerIsLight: false,
    headerText: '#fffbeb',
    headerAccentText: '#fde047',
    headerMuted: '#fcd34d',
    headerBorder: 'rgba(251, 191, 36, 0.50)',
    headerTrimGradient: 'linear-gradient(90deg, #f59e0b, #fef08a, #fb923c, #fef08a, #f59e0b)',
    headerGlow: 'rgba(251, 191, 36, 0.28)',
    pageBgLight: 'linear-gradient(180deg, #0f091d 0%, #160e28 50%, #120b1f 100%)',
    pageBgDark: 'linear-gradient(180deg, #0c0718 0%, #140c24 50%, #0f091b 100%)',
    surfaceBorderLight: 'rgba(251, 191, 36, 0.28)',
    surfaceBorderDark: 'rgba(251, 191, 36, 0.28)',
    accentBg: '#f59e0b',
    accentHoverBg: '#d97706',
    accentText: '#140b03',
    accentRing: 'rgba(251, 191, 36, 0.5)',
    barBg: 'linear-gradient(135deg, #220d42 0%, #4c1d95 45%, #9a3412 100%)',
    barBorder: 'rgba(253, 224, 71, 0.88)',
    barText: '#fffbeb',
    barSubText: '#fde047',
    barAccent: '#fbbf24',
    barGlow: 'rgba(245, 158, 11, 0.45)',
    auraPrimary: 'rgba(245, 158, 11, 0.18)',
    auraSecondary: 'rgba(139, 92, 246, 0.16)',
    particleStyle: 'lanterns',
    particleColors: ['#fef08a', '#fbbf24', '#fb923c', '#f59e0b'],
    particleSprites: buildSpriteSet('tihar'),
    particleScale: 1.12,
  },
  {
    id: 'teej',
    name: 'Teej',
    shortName: 'Teej',
    tagline: 'Bridal ruby red, emerald pote & gold shimmer',
    category: 'festival',
    swatches: ['#b81139', '#047857', '#fbbf24'],
    headerBg: buildHeaderBg('teej', 'linear-gradient(90deg, rgba(72,10,20,0.20) 0%, rgba(88,16,24,0.34) 50%, rgba(72,10,20,0.20) 100%)'),
    headerIsLight: false,
    headerText: '#fff5f7',
    headerAccentText: '#fef08a',
    headerMuted: '#fecdd3',
    headerBorder: 'rgba(251, 191, 36, 0.46)',
    headerTrimGradient: 'linear-gradient(90deg, #e11d48, #fbbf24, #10b981, #fbbf24, #e11d48)',
    headerGlow: 'rgba(253, 224, 71, 0.22)',
    pageBgLight: 'linear-gradient(180deg, #fff6f7 0%, #fffbf9 55%, #f3fbf7 100%)',
    pageBgDark: 'linear-gradient(180deg, #170a10 0%, #120d13 55%, #091512 100%)',
    surfaceBorderLight: 'rgba(190, 18, 60, 0.16)',
    surfaceBorderDark: 'rgba(251, 113, 133, 0.22)',
    accentBg: '#be123c',
    accentHoverBg: '#9f1239',
    accentText: '#ffffff',
    accentRing: 'rgba(225, 29, 72, 0.4)',
    barBg: 'linear-gradient(135deg, #881337 0%, #be123c 55%, #065f46 100%)',
    barBorder: 'rgba(253, 224, 71, 0.80)',
    barText: '#fff5f7',
    barSubText: '#fef08a',
    barAccent: '#fbbf24',
    barGlow: 'rgba(225, 29, 72, 0.38)',
    auraPrimary: 'rgba(225, 29, 72, 0.10)',
    auraSecondary: 'rgba(16, 185, 129, 0.10)',
    particleStyle: 'petals',
    particleColors: ['#fde047', '#fda4af', '#6ee7b7', '#ffffff'],
    particleSprites: buildSpriteSet('teej'),
    particleScale: 1.05,
  },
  {
    id: 'holi',
    name: 'Holi / Fagu Purnima',
    shortName: 'Holi / Fagu Purnima',
    tagline: 'Playful gulal magenta, turquoise & sunshine',
    category: 'festival',
    swatches: ['#c026d3', '#0891b2', '#facc15'],
    headerBg: buildHeaderBg('holi'),
    headerIsLight: true,
    headerText: '#1e1033',
    headerAccentText: '#be185d',
    headerMuted: '#4c1d95',
    headerBorder: 'rgba(192, 38, 211, 0.36)',
    headerTrimGradient: 'linear-gradient(90deg, #ec4899, #f59e0b, #22c55e, #06b6d4, #a855f7, #ec4899)',
    headerGlow: 'rgba(56, 189, 248, 0.24)',
    pageBgLight: 'linear-gradient(180deg, #fdf6fb 0%, #f7fbff 52%, #fffdf2 100%)',
    pageBgDark: 'linear-gradient(180deg, #160c1b 0%, #0d151d 55%, #150e1c 100%)',
    surfaceBorderLight: 'rgba(192, 38, 211, 0.16)',
    surfaceBorderDark: 'rgba(232, 121, 249, 0.22)',
    accentBg: '#c026d3',
    accentHoverBg: '#a21caf',
    accentText: '#ffffff',
    accentRing: 'rgba(219, 39, 119, 0.4)',
    barBg: 'linear-gradient(135deg, #9d174d 0%, #9333ea 50%, #0e7490 100%)',
    barBorder: 'rgba(253, 224, 71, 0.84)',
    barText: '#ffffff',
    barSubText: '#fef08a',
    barAccent: '#fde047',
    barGlow: 'rgba(192, 38, 211, 0.36)',
    auraPrimary: 'rgba(236, 72, 153, 0.10)',
    auraSecondary: 'rgba(6, 182, 212, 0.10)',
    particleStyle: 'confetti',
    particleColors: ['#f472b6', '#fde047', '#38bdf8', '#c084fc', '#4ade80'],
    particleSprites: buildSpriteSet('holi'),
    particleScale: 1.38,
  },
  {
    id: 'nepali-new-year',
    name: 'Nepali New Year (Baisakh 1)',
    shortName: 'Nepali New Year (Baisakh 1)',
    tagline: 'Nepal crimson, royal sapphire & custom BS year',
    category: 'festival',
    supportsCustomYear: true,
    defaultYearHint: '2083',
    swatches: ['#b91c1c', '#1d4ed8', '#facc15'],
    headerBg: buildHeaderBg('nepali-new-year'),
    headerIsLight: true,
    headerText: '#14331b',
    headerAccentText: '#b91c1c',
    headerMuted: '#365314',
    headerBorder: 'rgba(101, 163, 13, 0.38)',
    headerTrimGradient: 'linear-gradient(90deg, #dc2626, #fbbf24, #2563eb, #fbbf24, #dc2626)',
    headerGlow: 'rgba(253, 224, 71, 0.24)',
    pageBgLight: 'linear-gradient(180deg, #fff8f7 0%, #fffdf8 52%, #f5f8ff 100%)',
    pageBgDark: 'linear-gradient(180deg, #160c10 0%, #101322 55%, #12101a 100%)',
    surfaceBorderLight: 'rgba(185, 28, 28, 0.16)',
    surfaceBorderDark: 'rgba(251, 191, 36, 0.24)',
    accentBg: '#c81e2b',
    accentHoverBg: '#9f121e',
    accentText: '#ffffff',
    accentRing: 'rgba(234, 179, 8, 0.45)',
    barBg: 'linear-gradient(135deg, #881322 0%, #b91c1c 48%, #1d4ed8 100%)',
    barBorder: 'rgba(253, 224, 71, 0.86)',
    barText: '#ffffff',
    barSubText: '#fef08a',
    barAccent: '#facc15',
    barGlow: 'rgba(185, 28, 28, 0.40)',
    auraPrimary: 'rgba(220, 38, 38, 0.10)',
    auraSecondary: 'rgba(37, 99, 235, 0.10)',
    particleStyle: 'petals',
    particleColors: ['#fde047', '#ffffff', '#93c5fd', '#fca5a5'],
    particleSprites: buildSpriteSet('nepali-new-year'),
    particleScale: 1.02,
  },
  {
    id: 'lhosar',
    name: 'Lhosar',
    shortName: 'Lhosar',
    tagline: 'Himalayan prayer flags & crisp alpine cobalt',
    category: 'festival',
    swatches: ['#1d4ed8', '#eab308', '#dc2626'],
    headerBg: buildHeaderBg('lhosar'),
    headerIsLight: true,
    headerText: '#0f2447',
    headerAccentText: '#b91c1c',
    headerMuted: '#1e3a8a',
    headerBorder: 'rgba(29, 78, 216, 0.34)',
    headerTrimGradient: 'linear-gradient(90deg, #2563eb 0%, #2563eb 20%, #f8fafc 20%, #f8fafc 40%, #dc2626 40%, #dc2626 60%, #16a34a 60%, #16a34a 80%, #eab308 80%, #eab308 100%)',
    headerGlow: 'rgba(125, 211, 252, 0.24)',
    pageBgLight: 'linear-gradient(180deg, #f4f8ff 0%, #f9fbff 55%, #fefdf5 100%)',
    pageBgDark: 'linear-gradient(180deg, #0b1224 0%, #0e1628 55%, #0a181a 100%)',
    surfaceBorderLight: 'rgba(29, 78, 216, 0.16)',
    surfaceBorderDark: 'rgba(96, 165, 250, 0.24)',
    accentBg: '#1d4ed8',
    accentHoverBg: '#1e40af',
    accentText: '#ffffff',
    accentRing: 'rgba(59, 130, 246, 0.45)',
    barBg: 'linear-gradient(135deg, #172554 0%, #1d4ed8 52%, #0f766e 100%)',
    barBorder: 'rgba(253, 224, 71, 0.84)',
    barText: '#ffffff',
    barSubText: '#fef08a',
    barAccent: '#facc15',
    barGlow: 'rgba(37, 99, 235, 0.38)',
    auraPrimary: 'rgba(37, 99, 235, 0.10)',
    auraSecondary: 'rgba(234, 179, 8, 0.10)',
    particleStyle: 'flags',
    particleColors: ['#60a5fa', '#ffffff', '#f87171', '#4ade80', '#fde047'],
    particleSprites: buildSpriteSet('lhosar'),
    particleScale: 1.1,
  },
  {
    id: 'chhath',
    name: 'Chhath Parva',
    shortName: 'Chhath Parva',
    tagline: 'Sacred sunrise saffron, river dusk & brass gold',
    category: 'festival',
    swatches: ['#9a3412', '#ea580c', '#fde047'],
    headerBg: buildHeaderBg('chhath'),
    headerIsLight: true,
    headerText: '#431407',
    headerAccentText: '#b45309',
    headerMuted: '#7c2d12',
    headerBorder: 'rgba(217, 119, 6, 0.42)',
    headerTrimGradient: 'linear-gradient(90deg, #c2410c, #fde047, #f97316, #7dd3fc, #fde047, #c2410c)',
    headerGlow: 'rgba(253, 224, 71, 0.26)',
    pageBgLight: 'linear-gradient(180deg, #fff9f2 0%, #fffcf7 55%, #f5fbff 100%)',
    pageBgDark: 'linear-gradient(180deg, #170e09 0%, #140f0c 55%, #0c141c 100%)',
    surfaceBorderLight: 'rgba(194, 65, 12, 0.18)',
    surfaceBorderDark: 'rgba(251, 146, 60, 0.24)',
    accentBg: '#c2410c',
    accentHoverBg: '#9a3412',
    accentText: '#ffffff',
    accentRing: 'rgba(249, 115, 22, 0.45)',
    barBg: 'linear-gradient(135deg, #7c2d12 0%, #c2410c 52%, #b45309 100%)',
    barBorder: 'rgba(254, 240, 138, 0.85)',
    barText: '#fffbeb',
    barSubText: '#fef08a',
    barAccent: '#fde047',
    barGlow: 'rgba(234, 88, 12, 0.40)',
    auraPrimary: 'rgba(249, 115, 22, 0.11)',
    auraSecondary: 'rgba(250, 204, 21, 0.11)',
    particleStyle: 'petals',
    particleColors: ['#fef08a', '#fbbf24', '#fdba74', '#ffffff'],
    particleSprites: buildSpriteSet('chhath'),
    particleScale: 1.05,
  },
  {
    id: 'maghe-sankranti',
    name: 'Maghe Sankranti',
    shortName: 'Maghe Sankranti',
    tagline: 'Roasted chaku espresso, warm amber & winter sky',
    category: 'festival',
    swatches: ['#78350f', '#d97706', '#38bdf8'],
    headerBg: buildHeaderBg('maghe-sankranti'),
    headerIsLight: true,
    headerText: '#3b1705',
    headerAccentText: '#b45309',
    headerMuted: '#78350f',
    headerBorder: 'rgba(180, 83, 9, 0.36)',
    headerTrimGradient: 'linear-gradient(90deg, #78350f, #f59e0b, #fde68a, #38bdf8, #f59e0b, #78350f)',
    headerGlow: 'rgba(251, 191, 36, 0.22)',
    pageBgLight: 'linear-gradient(180deg, #fffaf2 0%, #fcfaf6 55%, #f4faff 100%)',
    pageBgDark: 'linear-gradient(180deg, #16100b 0%, #131110 55%, #0d141c 100%)',
    surfaceBorderLight: 'rgba(146, 64, 14, 0.16)',
    surfaceBorderDark: 'rgba(245, 158, 11, 0.22)',
    accentBg: '#b45309',
    accentHoverBg: '#92400e',
    accentText: '#ffffff',
    accentRing: 'rgba(217, 119, 6, 0.42)',
    barBg: 'linear-gradient(135deg, #5c280a 0%, #92400e 55%, #b45309 100%)',
    barBorder: 'rgba(253, 230, 138, 0.80)',
    barText: '#fffbeb',
    barSubText: '#fde68a',
    barAccent: '#fbbf24',
    barGlow: 'rgba(180, 83, 9, 0.36)',
    auraPrimary: 'rgba(217, 119, 6, 0.10)',
    auraSecondary: 'rgba(56, 189, 248, 0.09)',
    particleStyle: 'sparkles',
    particleColors: ['#fde68a', '#fbbf24', '#7dd3fc', '#ffffff'],
    particleSprites: buildSpriteSet('maghe-sankranti'),
    particleScale: 1.12,
  },
  {
    id: 'maha-shivaratri',
    name: 'Maha Shivaratri',
    shortName: 'Maha Shivaratri',
    tagline: 'Sacred midnight indigo, silver moon & ember glow',
    category: 'festival',
    forceDarkSurface: true,
    swatches: ['#0f172a', '#4338ca', '#fb923c'],
    headerBg: buildHeaderBg('maha-shivaratri'),
    headerIsLight: false,
    headerText: '#f8fafc',
    headerAccentText: '#c7d2fe',
    headerMuted: '#e0e7ff',
    headerBorder: 'rgba(165, 180, 252, 0.40)',
    headerTrimGradient: 'linear-gradient(90deg, #4338ca, #93c5fd, #fb923c, #93c5fd, #4338ca)',
    headerGlow: 'rgba(129, 140, 248, 0.26)',
    pageBgLight: 'linear-gradient(180deg, #090e20 0%, #101631 50%, #0b1024 100%)',
    pageBgDark: 'linear-gradient(180deg, #070b18 0%, #0e142c 50%, #090e20 100%)',
    surfaceBorderLight: 'rgba(129, 140, 248, 0.28)',
    surfaceBorderDark: 'rgba(129, 140, 248, 0.28)',
    accentBg: '#6366f1',
    accentHoverBg: '#4f46e5',
    accentText: '#ffffff',
    accentRing: 'rgba(129, 140, 248, 0.48)',
    barBg: 'linear-gradient(135deg, #17153b 0%, #3730a3 55%, #7c2d12 100%)',
    barBorder: 'rgba(199, 210, 254, 0.76)',
    barText: '#f8fafc',
    barSubText: '#fed7aa',
    barAccent: '#fb923c',
    barGlow: 'rgba(99, 102, 241, 0.42)',
    auraPrimary: 'rgba(99, 102, 241, 0.18)',
    auraSecondary: 'rgba(249, 115, 22, 0.12)',
    particleStyle: 'embers',
    particleColors: ['#e0e7ff', '#a5b4fc', '#fdba74', '#ffffff'],
    particleSprites: buildSpriteSet('maha-shivaratri'),
    particleScale: 1.16,
  },
  {
    id: 'buddha-jayanti',
    name: 'Buddha Jayanti',
    shortName: 'Buddha Jayanti',
    tagline: 'Serene monastery ochre, lotus pink & peace gold',
    category: 'festival',
    swatches: ['#92400e', '#ca8a04', '#f472b6'],
    headerBg: buildHeaderBg('buddha-jayanti'),
    headerIsLight: true,
    headerText: '#3f2208',
    headerAccentText: '#a16207',
    headerMuted: '#78350f',
    headerBorder: 'rgba(202, 138, 4, 0.36)',
    headerTrimGradient: 'linear-gradient(90deg, #d97706, #fde047, #f9a8d4, #fde047, #d97706)',
    headerGlow: 'rgba(254, 240, 138, 0.24)',
    pageBgLight: 'linear-gradient(180deg, #fffdf4 0%, #fffbf7 55%, #fdf6fa 100%)',
    pageBgDark: 'linear-gradient(180deg, #16110a 0%, #14110f 55%, #180e14 100%)',
    surfaceBorderLight: 'rgba(180, 83, 9, 0.16)',
    surfaceBorderDark: 'rgba(250, 204, 21, 0.22)',
    accentBg: '#b45309',
    accentHoverBg: '#92400e',
    accentText: '#ffffff',
    accentRing: 'rgba(234, 179, 8, 0.45)',
    barBg: 'linear-gradient(135deg, #6b360d 0%, #a16207 55%, #92400e 100%)',
    barBorder: 'rgba(254, 240, 138, 0.85)',
    barText: '#fffbeb',
    barSubText: '#fef08a',
    barAccent: '#fbcfe8',
    barGlow: 'rgba(202, 138, 4, 0.36)',
    auraPrimary: 'rgba(234, 179, 8, 0.10)',
    auraSecondary: 'rgba(244, 114, 182, 0.09)',
    particleStyle: 'petals',
    particleColors: ['#fef08a', '#fbcfe8', '#fde68a', '#ffffff'],
    particleSprites: buildSpriteSet('buddha-jayanti'),
    particleScale: 1.08,
  },
  {
    id: 'eid',
    name: 'Eid',
    shortName: 'Eid',
    tagline: 'Royal emerald sanctuary, crescent gold & starlight',
    category: 'festival',
    swatches: ['#065f46', '#0f766e', '#eab308'],
    headerBg: buildHeaderBg('eid'),
    headerIsLight: false,
    headerText: '#f0fdf9',
    headerAccentText: '#fde047',
    headerMuted: '#a7f3d0',
    headerBorder: 'rgba(251, 191, 36, 0.46)',
    headerTrimGradient: 'linear-gradient(90deg, #059669, #fde047, #14b8a6, #fde047, #059669)',
    headerGlow: 'rgba(253, 224, 71, 0.22)',
    pageBgLight: 'linear-gradient(180deg, #f3fcf8 0%, #f8fdfc 55%, #fffdf4 100%)',
    pageBgDark: 'linear-gradient(180deg, #071612 0%, #0b1619 55%, #12140d 100%)',
    surfaceBorderLight: 'rgba(5, 150, 105, 0.16)',
    surfaceBorderDark: 'rgba(52, 211, 153, 0.24)',
    accentBg: '#047857',
    accentHoverBg: '#065f46',
    accentText: '#ffffff',
    accentRing: 'rgba(16, 185, 129, 0.45)',
    barBg: 'linear-gradient(135deg, #043b2e 0%, #047857 52%, #0f766e 100%)',
    barBorder: 'rgba(253, 224, 71, 0.84)',
    barText: '#f0fdf9',
    barSubText: '#fde047',
    barAccent: '#fbbf24',
    barGlow: 'rgba(5, 150, 105, 0.38)',
    auraPrimary: 'rgba(16, 185, 129, 0.10)',
    auraSecondary: 'rgba(234, 179, 8, 0.10)',
    particleStyle: 'lanterns',
    particleColors: ['#fef08a', '#6ee7b7', '#fde047', '#ffffff'],
    particleSprites: buildSpriteSet('eid'),
    particleScale: 1.14,
  },
  {
    id: 'christmas',
    name: 'Christmas',
    shortName: 'Christmas',
    tagline: 'Evergreen pine, holly crimson & gentle snowfall',
    category: 'festival',
    swatches: ['#14532d', '#b91c1c', '#f8fafc'],
    headerBg: buildHeaderBg('christmas'),
    headerIsLight: true,
    headerText: '#143822',
    headerAccentText: '#b91c1c',
    headerMuted: '#166534',
    headerBorder: 'rgba(22, 101, 52, 0.34)',
    headerTrimGradient: 'linear-gradient(90deg, #dc2626, #ffffff, #16a34a, #fde047, #dc2626)',
    headerGlow: 'rgba(255, 255, 255, 0.22)',
    pageBgLight: 'linear-gradient(180deg, #f4fbf6 0%, #f9fbfb 55%, #fff6f6 100%)',
    pageBgDark: 'linear-gradient(180deg, #09170f 0%, #0e1418 55%, #170b0d 100%)',
    surfaceBorderLight: 'rgba(22, 101, 52, 0.16)',
    surfaceBorderDark: 'rgba(74, 222, 128, 0.22)',
    accentBg: '#dc2626',
    accentHoverBg: '#b91c1c',
    accentText: '#ffffff',
    accentRing: 'rgba(220, 38, 38, 0.42)',
    barBg: 'linear-gradient(135deg, #124727 0%, #166534 45%, #b91c1c 100%)',
    barBorder: 'rgba(253, 224, 71, 0.82)',
    barText: '#ffffff',
    barSubText: '#fef08a',
    barAccent: '#ffffff',
    barGlow: 'rgba(220, 38, 38, 0.36)',
    auraPrimary: 'rgba(22, 163, 74, 0.09)',
    auraSecondary: 'rgba(220, 38, 38, 0.09)',
    particleStyle: 'snow',
    particleColors: ['#ffffff', '#e2e8f0', '#fef08a', '#fecaca'],
    particleSprites: buildSpriteSet('christmas'),
    particleScale: 1.12,
  },

  // =========================================================================
  // 10 SHOPPING & OFFER EVENTS
  // =========================================================================
  {
    id: 'black-friday',
    name: 'Black Friday',
    shortName: 'Black Friday',
    tagline: 'Obsidian matte, electric crimson & brushed gold',
    category: 'offer',
    forceDarkSurface: true,
    swatches: ['#09090b', '#e11d48', '#facc15'],
    headerBg: buildHeaderBg('black-friday'),
    headerIsLight: false,
    headerText: '#fafafa',
    headerAccentText: '#facc15',
    headerMuted: '#fde68a',
    headerBorder: 'rgba(250, 204, 21, 0.46)',
    headerTrimGradient: 'linear-gradient(90deg, #e11d48, #facc15, #ffffff, #facc15, #e11d48)',
    headerGlow: 'rgba(225, 29, 72, 0.28)',
    pageBgLight: 'linear-gradient(180deg, #08080b 0%, #111116 50%, #0a080d 100%)',
    pageBgDark: 'linear-gradient(180deg, #050507 0%, #0e0e13 50%, #08070a 100%)',
    surfaceBorderLight: 'rgba(250, 204, 21, 0.28)',
    surfaceBorderDark: 'rgba(250, 204, 21, 0.28)',
    accentBg: '#e11d48',
    accentHoverBg: '#be123c',
    accentText: '#ffffff',
    accentRing: 'rgba(250, 204, 21, 0.48)',
    barBg: 'linear-gradient(135deg, #09090b 0%, #27272a 48%, #9f1239 100%)',
    barBorder: 'rgba(250, 204, 21, 0.86)',
    barText: '#ffffff',
    barSubText: '#fde047',
    barAccent: '#facc15',
    barGlow: 'rgba(225, 29, 72, 0.46)',
    auraPrimary: 'rgba(225, 29, 72, 0.16)',
    auraSecondary: 'rgba(250, 204, 21, 0.12)',
    particleStyle: 'embers',
    particleColors: ['#facc15', '#fb7185', '#ffffff', '#fef08a'],
    particleSprites: buildSpriteSet('black-friday'),
    particleScale: 1.24,
  },
  {
    id: 'english-new-year',
    name: 'English New Year',
    shortName: 'English New Year',
    tagline: 'Midnight sapphire, champagne gold & custom year',
    category: 'offer',
    supportsCustomYear: true,
    defaultYearHint: '2027',
    forceDarkSurface: true,
    swatches: ['#0f172a', '#eab308', '#38bdf8'],
    headerBg: buildHeaderBg('english-new-year'),
    headerIsLight: false,
    headerText: '#f8fafc',
    headerAccentText: '#fde047',
    headerMuted: '#bae6fd',
    headerBorder: 'rgba(250, 204, 21, 0.50)',
    headerTrimGradient: 'linear-gradient(90deg, #38bdf8, #fde047, #ffffff, #f59e0b, #38bdf8)',
    headerGlow: 'rgba(250, 204, 21, 0.24)',
    pageBgLight: 'linear-gradient(180deg, #080e1f 0%, #101833 52%, #090f22 100%)',
    pageBgDark: 'linear-gradient(180deg, #060a17 0%, #0d142c 52%, #080d1d 100%)',
    surfaceBorderLight: 'rgba(250, 204, 21, 0.30)',
    surfaceBorderDark: 'rgba(250, 204, 21, 0.30)',
    accentBg: '#eab308',
    accentHoverBg: '#ca8a04',
    accentText: '#09090b',
    accentRing: 'rgba(250, 204, 21, 0.52)',
    barBg: 'linear-gradient(135deg, #0f172a 0%, #1e3a8a 50%, #854d0e 100%)',
    barBorder: 'rgba(253, 224, 71, 0.88)',
    barText: '#ffffff',
    barSubText: '#fde047',
    barAccent: '#facc15',
    barGlow: 'rgba(234, 179, 8, 0.42)',
    auraPrimary: 'rgba(234, 179, 8, 0.16)',
    auraSecondary: 'rgba(56, 189, 248, 0.14)',
    particleStyle: 'sparkles',
    particleColors: ['#fde047', '#ffffff', '#7dd3fc', '#fbbf24'],
    particleSprites: buildSpriteSet('english-new-year'),
    particleScale: 1.32,
  },
  {
    id: 'wedding-season',
    name: 'Wedding Season / Bihe',
    shortName: 'Wedding Season / Bihe',
    tagline: 'Royal velvet maroon, champagne silk & zari gold',
    category: 'offer',
    swatches: ['#7f1d1d', '#d4af37', '#fef3c7'],
    headerBg: buildHeaderBg('teej', 'linear-gradient(90deg, rgba(68,8,20,0.24) 0%, rgba(84,12,24,0.36) 50%, rgba(68,8,20,0.24) 100%)'),
    headerIsLight: false,
    headerText: '#fffbeb',
    headerAccentText: '#fde68a',
    headerMuted: '#fecdd3',
    headerBorder: 'rgba(251, 191, 36, 0.48)',
    headerTrimGradient: 'linear-gradient(90deg, #881337, #f59e0b, #fef08a, #f59e0b, #881337)',
    headerGlow: 'rgba(253, 224, 71, 0.24)',
    pageBgLight: 'linear-gradient(180deg, #fff8f8 0%, #fffcf6 55%, #fef9ee 100%)',
    pageBgDark: 'linear-gradient(180deg, #17090e 0%, #150e10 55%, #16100a 100%)',
    surfaceBorderLight: 'rgba(159, 18, 57, 0.16)',
    surfaceBorderDark: 'rgba(251, 191, 36, 0.24)',
    accentBg: '#9f1239',
    accentHoverBg: '#881337',
    accentText: '#fffbeb',
    accentRing: 'rgba(217, 119, 6, 0.44)',
    barBg: 'linear-gradient(135deg, #610d23 0%, #9f1239 52%, #854d0e 100%)',
    barBorder: 'rgba(253, 224, 71, 0.84)',
    barText: '#fffbeb',
    barSubText: '#fef08a',
    barAccent: '#fbbf24',
    barGlow: 'rgba(159, 18, 57, 0.38)',
    auraPrimary: 'rgba(190, 18, 60, 0.10)',
    auraSecondary: 'rgba(217, 119, 6, 0.11)',
    particleStyle: 'petals',
    particleColors: ['#fef08a', '#fbbf24', '#fda4af', '#ffffff'],
    particleSprites: buildSpriteSet('wedding-season'),
    particleScale: 1.06,
  },
  {
    id: 'valentines',
    name: "Valentine's Day",
    shortName: "Valentine's Day",
    tagline: 'Romantic ruby velvet, blush petals & rose gold',
    category: 'offer',
    swatches: ['#be123c', '#fb7185', '#fff1f2'],
    headerBg: 'linear-gradient(115deg, #750d2c 0%, #be123c 52%, #be185d 100%)',
    headerText: '#ffffff',
    headerAccentText: '#fecdd3',
    headerMuted: '#ffe4e6',
    headerBorder: 'rgba(253, 164, 175, 0.48)',
    headerTrimGradient: 'linear-gradient(90deg, #be123c, #fb7185, #ffe4e6, #f472b6, #be123c)',
    headerGlow: 'rgba(253, 164, 175, 0.26)',
    pageBgLight: 'linear-gradient(180deg, #fff5f7 0%, #fdf7fa 55%, #fff8f9 100%)',
    pageBgDark: 'linear-gradient(180deg, #190a10 0%, #160c14 55%, #170b12 100%)',
    surfaceBorderLight: 'rgba(225, 29, 72, 0.16)',
    surfaceBorderDark: 'rgba(251, 113, 133, 0.24)',
    accentBg: '#e11d48',
    accentHoverBg: '#be123c',
    accentText: '#ffffff',
    accentRing: 'rgba(244, 63, 94, 0.45)',
    barBg: 'linear-gradient(135deg, #881337 0%, #e11d48 52%, #be185d 100%)',
    barBorder: 'rgba(254, 205, 211, 0.86)',
    barText: '#ffffff',
    barSubText: '#ffe4e6',
    barAccent: '#fda4af',
    barGlow: 'rgba(225, 29, 72, 0.38)',
    auraPrimary: 'rgba(244, 63, 94, 0.10)',
    auraSecondary: 'rgba(236, 72, 153, 0.09)',
    particleStyle: 'petals',
    particleColors: ['#fda4af', '#fbcfe8', '#ffffff', '#fb7185'],
    particleSprites: buildSpriteSet('wedding-season'),
    particleScale: 1.06,
  },
  {
    id: 'mothers-day',
    name: "Mother's Day",
    shortName: "Mother's Day",
    tagline: 'Royal orchid plum, soft peony & warm pearl',
    category: 'offer',
    swatches: ['#7e22ce', '#db2777', '#f5d0fe'],
    headerBg: 'linear-gradient(115deg, #4a1474 0%, #7e22ce 52%, #ad1457 100%)',
    headerText: '#ffffff',
    headerAccentText: '#f5d0fe',
    headerMuted: '#fae8ff',
    headerBorder: 'rgba(240, 171, 252, 0.46)',
    headerTrimGradient: 'linear-gradient(90deg, #9333ea, #f472b6, #fde68a, #f472b6, #9333ea)',
    headerGlow: 'rgba(240, 171, 252, 0.26)',
    pageBgLight: 'linear-gradient(180deg, #fcf6ff 0%, #fdf7fb 55%, #fffcf7 100%)',
    pageBgDark: 'linear-gradient(180deg, #150c1d 0%, #160d19 55%, #170d15 100%)',
    surfaceBorderLight: 'rgba(147, 51, 234, 0.16)',
    surfaceBorderDark: 'rgba(216, 180, 254, 0.24)',
    accentBg: '#9333ea',
    accentHoverBg: '#7e22ce',
    accentText: '#ffffff',
    accentRing: 'rgba(168, 85, 247, 0.44)',
    barBg: 'linear-gradient(135deg, #581c87 0%, #9333ea 52%, #be185d 100%)',
    barBorder: 'rgba(245, 208, 254, 0.84)',
    barText: '#ffffff',
    barSubText: '#fae8ff',
    barAccent: '#f0abfc',
    barGlow: 'rgba(147, 51, 234, 0.36)',
    auraPrimary: 'rgba(168, 85, 247, 0.10)',
    auraSecondary: 'rgba(236, 72, 153, 0.09)',
    particleStyle: 'petals',
    particleColors: ['#f0abfc', '#f9a8d4', '#fef08a', '#ffffff'],
    particleSprites: buildSpriteSet('buddha-jayanti'),
    particleScale: 1.08,
  },
  {
    id: 'fathers-day',
    name: "Father's Day",
    shortName: "Father's Day",
    tagline: 'Tailored midnight navy, slate & brushed brass',
    category: 'offer',
    swatches: ['#1e3a8a', '#334155', '#d97706'],
    headerBg: 'linear-gradient(115deg, #0b1326 0%, #1e3a8a 52%, #2b3a4f 100%)',
    headerText: '#f8fafc',
    headerAccentText: '#fde68a',
    headerMuted: '#cbd5e1',
    headerBorder: 'rgba(251, 191, 36, 0.40)',
    headerTrimGradient: 'linear-gradient(90deg, #1e40af, #d97706, #cbd5e1, #d97706, #1e40af)',
    headerGlow: 'rgba(147, 197, 253, 0.22)',
    pageBgLight: 'linear-gradient(180deg, #f4f7fb 0%, #f8fafc 55%, #fcfaf4 100%)',
    pageBgDark: 'linear-gradient(180deg, #0b111e 0%, #0f1522 55%, #131317 100%)',
    surfaceBorderLight: 'rgba(30, 58, 138, 0.16)',
    surfaceBorderDark: 'rgba(148, 163, 184, 0.24)',
    accentBg: '#1d4ed8',
    accentHoverBg: '#1e3a8a',
    accentText: '#ffffff',
    accentRing: 'rgba(59, 130, 246, 0.44)',
    barBg: 'linear-gradient(135deg, #0f172a 0%, #1e3a8a 55%, #854d0e 100%)',
    barBorder: 'rgba(251, 191, 36, 0.80)',
    barText: '#f8fafc',
    barSubText: '#fde68a',
    barAccent: '#fbbf24',
    barGlow: 'rgba(30, 64, 175, 0.36)',
    auraPrimary: 'rgba(37, 99, 235, 0.09)',
    auraSecondary: 'rgba(217, 119, 6, 0.09)',
    particleStyle: 'sparkles',
    particleColors: ['#bfdbfe', '#fde68a', '#ffffff', '#93c5fd'],
    particleSprites: DEFAULT_SALE_PARTICLE_SPRITES,
    particleScale: 1.18,
  },
  {
    id: 'winter-sale',
    name: 'Winter Sale',
    shortName: 'Winter Sale',
    tagline: 'Glacier sapphire, frosted ice & crisp snowfall',
    category: 'offer',
    swatches: ['#0369a1', '#38bdf8', '#e0f2fe'],
    headerBg: buildHeaderBg('winter-sale'),
    headerIsLight: true,
    headerText: '#082f49',
    headerAccentText: '#0369a1',
    headerMuted: '#0c4a6e',
    headerBorder: 'rgba(2, 132, 199, 0.35)',
    headerTrimGradient: 'linear-gradient(90deg, #0284c7, #bae6fd, #ffffff, #7dd3fc, #0284c7)',
    headerGlow: 'rgba(186, 230, 253, 0.26)',
    pageBgLight: 'linear-gradient(180deg, #f2f9ff 0%, #f7fbff 55%, #f4f7ff 100%)',
    pageBgDark: 'linear-gradient(180deg, #081522 0%, #0c1726 55%, #0d1426 100%)',
    surfaceBorderLight: 'rgba(2, 132, 199, 0.16)',
    surfaceBorderDark: 'rgba(125, 211, 252, 0.24)',
    accentBg: '#0284c7',
    accentHoverBg: '#0369a1',
    accentText: '#ffffff',
    accentRing: 'rgba(56, 189, 248, 0.45)',
    barBg: 'linear-gradient(135deg, #0c4a6e 0%, #0284c7 52%, #2563eb 100%)',
    barBorder: 'rgba(186, 230, 253, 0.86)',
    barText: '#ffffff',
    barSubText: '#e0f2fe',
    barAccent: '#7dd3fc',
    barGlow: 'rgba(2, 132, 199, 0.38)',
    auraPrimary: 'rgba(56, 189, 248, 0.11)',
    auraSecondary: 'rgba(147, 197, 253, 0.10)',
    particleStyle: 'snow',
    particleColors: ['#ffffff', '#e0f2fe', '#bae6fd', '#7dd3fc'],
    particleSprites: buildSpriteSet('winter-sale'),
    particleScale: 1.15,
  },
  {
    id: 'summer-monsoon',
    name: 'Summer / Monsoon Sale',
    shortName: 'Summer / Monsoon Sale',
    tagline: 'Fresh tropical teal, ocean aqua & sunlit citrus',
    category: 'offer',
    swatches: ['#0f766e', '#0284c7', '#facc15'],
    headerBg: buildHeaderBg('summer-monsoon'),
    headerIsLight: true,
    headerText: '#06332c',
    headerAccentText: '#0f766e',
    headerMuted: '#115e59',
    headerBorder: 'rgba(13, 148, 136, 0.38)',
    headerTrimGradient: 'linear-gradient(90deg, #14b8a6, #fde047, #38bdf8, #fde047, #14b8a6)',
    headerGlow: 'rgba(94, 234, 212, 0.24)',
    pageBgLight: 'linear-gradient(180deg, #f2fcfb 0%, #f7fdfe 55%, #fffdf4 100%)',
    pageBgDark: 'linear-gradient(180deg, #081818 0%, #0b161f 55%, #0c171b 100%)',
    surfaceBorderLight: 'rgba(13, 148, 136, 0.16)',
    surfaceBorderDark: 'rgba(45, 212, 191, 0.24)',
    accentBg: '#0d9488',
    accentHoverBg: '#0f766e',
    accentText: '#ffffff',
    accentRing: 'rgba(20, 184, 166, 0.45)',
    barBg: 'linear-gradient(135deg, #115e59 0%, #0d9488 52%, #0284c7 100%)',
    barBorder: 'rgba(253, 224, 71, 0.84)',
    barText: '#ffffff',
    barSubText: '#fef08a',
    barAccent: '#5eead4',
    barGlow: 'rgba(13, 148, 136, 0.36)',
    auraPrimary: 'rgba(20, 184, 166, 0.10)',
    auraSecondary: 'rgba(250, 204, 21, 0.09)',
    particleStyle: 'snow',
    particleColors: ['#99f6e4', '#fef08a', '#bae6fd', '#ffffff'],
    particleSprites: buildSpriteSet('summer-monsoon'),
    particleScale: 1.08,
  },
  {
    id: 'mega-clearance',
    name: 'Mega Clearance',
    shortName: 'Mega Clearance',
    tagline: 'Blaze crimson, ember orange & flash gold',
    category: 'offer',
    swatches: ['#dc2626', '#ea580c', '#facc15'],
    headerBg: buildHeaderBg('mega-clearance', 'linear-gradient(90deg, rgba(110,12,12,0.22) 0%, rgba(124,20,14,0.34) 50%, rgba(110,12,12,0.22) 100%)'),
    headerIsLight: false,
    headerText: '#ffffff',
    headerAccentText: '#fef08a',
    headerMuted: '#fed7aa',
    headerBorder: 'rgba(253, 224, 71, 0.52)',
    headerTrimGradient: 'linear-gradient(90deg, #dc2626, #facc15, #f97316, #fde047, #dc2626)',
    headerGlow: 'rgba(250, 204, 21, 0.26)',
    pageBgLight: 'linear-gradient(180deg, #fff6f5 0%, #fff9f4 55%, #fffcf3 100%)',
    pageBgDark: 'linear-gradient(180deg, #190b0b 0%, #170e0c 55%, #19100a 100%)',
    surfaceBorderLight: 'rgba(220, 38, 38, 0.18)',
    surfaceBorderDark: 'rgba(249, 115, 22, 0.26)',
    accentBg: '#dc2626',
    accentHoverBg: '#b91c1c',
    accentText: '#ffffff',
    accentRing: 'rgba(239, 68, 68, 0.48)',
    barBg: 'linear-gradient(135deg, #8a1515 0%, #dc2626 50%, #ea580c 100%)',
    barBorder: 'rgba(254, 240, 138, 0.88)',
    barText: '#ffffff',
    barSubText: '#fef08a',
    barAccent: '#facc15',
    barGlow: 'rgba(220, 38, 38, 0.42)',
    auraPrimary: 'rgba(239, 68, 68, 0.11)',
    auraSecondary: 'rgba(249, 115, 22, 0.10)',
    particleStyle: 'sparkles',
    particleColors: ['#fef08a', '#fdba74', '#ffffff', '#facc15'],
    particleSprites: buildSpriteSet('mega-clearance'),
    particleScale: 1.24,
  },
  {
    id: 'anniversary',
    name: 'Anniversary / Grand Offer',
    shortName: 'Anniversary / Grand Offer',
    tagline: 'Royal violet, rose confetti & celebration gold',
    category: 'offer',
    swatches: ['#6d28d9', '#d97706', '#f472b6'],
    headerBg: buildHeaderBg('anniversary'),
    headerIsLight: true,
    headerText: '#2c1e0c',
    headerAccentText: '#9a6510',
    headerMuted: '#6b4c1e',
    headerBorder: 'rgba(202, 138, 4, 0.38)',
    headerTrimGradient: 'linear-gradient(90deg, #7c3aed, #fde047, #f472b6, #fde047, #7c3aed)',
    headerGlow: 'rgba(253, 224, 71, 0.24)',
    pageBgLight: 'linear-gradient(180deg, #f9f6ff 0%, #fffcf7 55%, #fdf6fa 100%)',
    pageBgDark: 'linear-gradient(180deg, #130b20 0%, #150e1c 55%, #180c16 100%)',
    surfaceBorderLight: 'rgba(109, 40, 217, 0.16)',
    surfaceBorderDark: 'rgba(196, 181, 253, 0.24)',
    accentBg: '#7c3aed',
    accentHoverBg: '#6d28d9',
    accentText: '#ffffff',
    accentRing: 'rgba(139, 92, 246, 0.46)',
    barBg: 'linear-gradient(135deg, #4c1d95 0%, #7c3aed 52%, #be185d 100%)',
    barBorder: 'rgba(253, 224, 71, 0.86)',
    barText: '#ffffff',
    barSubText: '#fef08a',
    barAccent: '#fbbf24',
    barGlow: 'rgba(124, 58, 237, 0.40)',
    auraPrimary: 'rgba(124, 58, 237, 0.10)',
    auraSecondary: 'rgba(245, 158, 11, 0.10)',
    particleStyle: 'confetti',
    particleColors: ['#fef08a', '#d8b4fe', '#f9a8d4', '#ffffff'],
    particleSprites: buildSpriteSet('anniversary'),
    particleScale: 1.16,
  },
];

export const PAGE_DECOR_MAP: ReadonlyMap<string, PageDecorTheme> = new Map(
  PAGE_DECOR_THEMES.map((t) => [t.id, t])
);

export const FESTIVAL_DECOR_THEMES: readonly PageDecorTheme[] = PAGE_DECOR_THEMES.filter(
  (t) => t.category === 'festival'
);

export const OFFER_DECOR_THEMES: readonly PageDecorTheme[] = PAGE_DECOR_THEMES.filter(
  (t) => t.category === 'offer'
);

export function pageDecorById(id?: string | null): PageDecorTheme {
  if (!id || typeof id !== 'string') return PAGE_DECOR_THEMES[0];
  return PAGE_DECOR_MAP.get(id) || PAGE_DECOR_THEMES[0];
}

export function isNewYearDecorId(id?: string | null): boolean {
  return id === 'nepali-new-year' || id === 'english-new-year';
}

/**
 * Explicit, culturally and grammatically appropriate default hanging-board titles
 * and fallback sublabels for every decoration theme.
 * "Happy" is used only where natural; traditional greetings like "Merry Christmas"
 * and "Eid Mubarak" are respected, and promotional/seasonal events never force "Happy".
 */
const THEME_DEFAULT_COPY: Readonly<Record<string, { greeting: string; sublabel: string }>> = {
  default: { greeting: 'General Shopping / Sale', sublabel: 'Standard Look' },
  // 12 Festivals
  dashain: { greeting: 'Happy Dashain', sublabel: 'Festive Edition' },
  tihar: { greeting: 'Happy Tihar', sublabel: 'Festive Edition' },
  teej: { greeting: 'Happy Teej', sublabel: 'Festive Edition' },
  holi: { greeting: 'Happy Holi', sublabel: 'Festive Edition' },
  'nepali-new-year': { greeting: 'Happy Nepali New Year', sublabel: 'Festive Edition' },
  lhosar: { greeting: 'Happy Lhosar', sublabel: 'Festive Edition' },
  chhath: { greeting: 'Happy Chhath Parva', sublabel: 'Festive Edition' },
  'maghe-sankranti': { greeting: 'Happy Maghe Sankranti', sublabel: 'Festive Edition' },
  'maha-shivaratri': { greeting: 'Happy Maha Shivaratri', sublabel: 'Festive Edition' },
  'buddha-jayanti': { greeting: 'Happy Buddha Jayanti', sublabel: 'Festive Edition' },
  eid: { greeting: 'Eid Mubarak', sublabel: 'Festive Edition' },
  christmas: { greeting: 'Merry Christmas', sublabel: 'Festive Edition' },
  // 10 Shopping, Occasion & Offer Events
  'english-new-year': { greeting: 'Happy New Year', sublabel: 'Celebration Edition' },
  valentines: { greeting: "Happy Valentine's Day", sublabel: 'Special Edition' },
  'mothers-day': { greeting: "Happy Mother's Day", sublabel: 'Special Edition' },
  'fathers-day': { greeting: "Happy Father's Day", sublabel: 'Special Edition' },
  'black-friday': { greeting: 'Black Friday', sublabel: 'Special Edition' },
  'wedding-season': { greeting: 'Wedding Season', sublabel: 'Bridal & Festive Collection' },
  'winter-sale': { greeting: 'Winter Sale', sublabel: 'Seasonal Edition' },
  'summer-monsoon': { greeting: 'Summer / Monsoon Sale', sublabel: 'Seasonal Edition' },
  'mega-clearance': { greeting: 'Mega Clearance', sublabel: 'Limited Offer' },
  anniversary: { greeting: 'Anniversary Grand Offer', sublabel: 'Celebration Offer' },
};

const normalizeTitleForCompare = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/\s+\b(?:19|20)\d{2}\b$/i, '')
    .replace(/\s+/g, ' ');

const THEME_ALIAS_SETS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  PAGE_DECOR_THEMES.map((t) => {
    const copy = THEME_DEFAULT_COPY[t.id];
    const aliases = new Set<string>();
    const add = (s?: string) => {
      if (!s) return;
      const n = normalizeTitleForCompare(s);
      if (n) aliases.add(n);
    };
    add(t.name);
    add(t.shortName);
    add(copy?.greeting);
    if (t.id !== 'default') {
      add(`Happy ${t.shortName}`);
      add(`Happy ${t.name}`);
    }
    if (t.id === 'christmas') {
      add('Merry Christmas');
      add('Happy Christmas');
    } else if (t.id === 'eid') {
      add('Eid Mubarak');
      add('Happy Eid');
    } else if (t.id === 'tihar') {
      add('Happy Deepawali');
      add('Happy Diwali');
      add('Happy Tihar / Deepawali');
    } else if (t.id === 'holi') {
      add('Happy Fagu Purnima');
      add('Happy Holi / Fagu Purnima');
    }
    return [t.id, aliases];
  })
);

/**
 * Returns true if a saved customTitle matches another theme's standard name or greeting
 * (preventing leftover titles like "Merry Christmas" from leaking when Dashain is selected).
 */
export function isForeignThemeGreeting(title: string, activeThemeId: string): boolean {
  const norm = normalizeTitleForCompare(title);
  if (!norm) return false;
  const activeAliases = THEME_ALIAS_SETS.get(activeThemeId);
  if (activeAliases?.has(norm)) return false;
  for (const [id, aliases] of THEME_ALIAS_SETS.entries()) {
    if (id === 'default' || id === activeThemeId) continue;
    if (aliases.has(norm)) return true;
  }
  return false;
}

export function getDefaultHangingBarTitle(theme: PageDecorTheme): string {
  return THEME_DEFAULT_COPY[theme.id]?.greeting || theme.shortName;
}

export function getDefaultHangingBarSublabel(theme: PageDecorTheme): string {
  return THEME_DEFAULT_COPY[theme.id]?.sublabel || (theme.category === 'festival' ? 'Festive Edition' : 'Special Edition');
}

export function formatHangingBarTitle(
  theme: PageDecorTheme,
  customTitle?: string,
  customYear?: string
): string {
  const rawCustom = (customTitle || '').trim();
  const safeCustom = rawCustom && !isForeignThemeGreeting(rawCustom, theme.id) ? rawCustom : '';
  const baseName = safeCustom || getDefaultHangingBarTitle(theme);
  const cleanYear = theme.supportsCustomYear ? (customYear || '').trim() : '';
  if (cleanYear && !baseName.includes(cleanYear)) {
    return `${baseName} ${cleanYear}`;
  }
  return baseName;
}

export function sanitizePageDecor(raw: unknown): PageDecorSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_PAGE_DECOR };
  }
  const obj = raw as Record<string, unknown>;
  const rawId = typeof obj.themeId === 'string' ? obj.themeId.trim() : 'default';
  const theme = PAGE_DECOR_MAP.get(rawId) || PAGE_DECOR_THEMES[0];

  const activationMode: PageDecorActivationMode =
    obj.activationMode === 'always' ? 'always' : 'with_sale';

  const effectLevel: PageDecorEffectLevel =
    obj.effectLevel === 'off' || obj.effectLevel === 'festive' ? obj.effectLevel : 'subtle';

  // Custom year only kept for New Year presets, trimmed & clean (max 12 chars)
  const rawYear = typeof obj.customYear === 'string' ? obj.customYear.replace(/[^\dA-Za-z\s/-]/g, '').trim().slice(0, 12) : '';
  const customYear = theme.supportsCustomYear ? rawYear : '';

  // Optional custom display title (max 40 chars); cleared on Default or if it belongs to a different preset
  const rawCustomTitle =
    typeof obj.customTitle === 'string'
      ? obj.customTitle.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 40)
      : '';
  const customTitle =
    theme.id === 'default' || isForeignThemeGreeting(rawCustomTitle, theme.id)
      ? ''
      : rawCustomTitle;

  return {
    themeId: theme.id,
    activationMode,
    effectLevel,
    customYear,
    customTitle,
  };
}

export interface StoreDecorSettingsInput {
  isDiscountActive?: boolean;
  discountPercent?: number;
  categorySale?: CategorySale;
  pageDecor?: PageDecorSettings;
}

/** True when either Category Sale is currently live OR the Store-Wide Discount is active (> 0%). */
export function isAnyStoreDiscountLive(
  settings: StoreDecorSettingsInput | null | undefined,
  now = Date.now()
): boolean {
  if (!settings) return false;
  if (categorySaleLive(settings.categorySale, now)) return true;
  if (settings.isDiscountActive && (Number(settings.discountPercent) || 0) > 0) return true;
  return false;
}

/** Short automatic discount badge label derived from the active store/category sale (e.g., "Rs. 999 Only" or "20% OFF"). */
export function getActiveDiscountSummaryLabel(
  settings: StoreDecorSettingsInput | null | undefined,
  now = Date.now()
): string {
  if (!settings) return '';
  if (categorySaleLive(settings.categorySale, now)) {
    const cs = settings.categorySale!;
    if (cs.salePrice && cs.salePrice > 0) return `Rs. ${cs.salePrice}/- Only`;
    if (cs.discountPercent && cs.discountPercent > 0) return `${cs.discountPercent}% OFF`;
    return 'Special Offer';
  }
  if (settings.isDiscountActive && (Number(settings.discountPercent) || 0) > 0) {
    return `${Math.round(Number(settings.discountPercent))}% OFF`;
  }
  return '';
}

export interface ResolvedPageDecor {
  /** Whether a festive/offer decoration is actively rendering on the storefront right now */
  active: boolean;
  /** True when a custom header artwork background should render (either active theme OR live sale on Default) */
  hasHeaderBg: boolean;
  /** True when the active header artwork is light-toned and needs dark text/icons */
  headerIsLight: boolean;
  /** Whether a non-default decoration preset has been chosen by the owner */
  isThemeSelected: boolean;
  /** Whether any category sale or store-wide discount is currently live */
  isDiscountLive: boolean;
  /** Active theme tokens (always valid; falls back to Default when off) */
  theme: PageDecorTheme;
  /** Raw sanitized settings */
  config: PageDecorSettings;
  /** Whether night/impact surface enforcement is active */
  forceDark: boolean;
  /** Effective particle animation level ('off' when not active) */
  effectLevel: PageDecorEffectLevel;
  /** Main festival/offer title for hanging bars (customTitle > theme default greeting, with customYear appended if New Year) */
  barTitle: string;
  /** Secondary concise label for hanging bar (e.g. "20% OFF" or "Rs. 999/- Only" or theme edition label) */
  barSublabel: string;
  /** Custom year string if active on a New Year preset */
  displayYear: string;
  /** Bar palette to apply to ALL extendable hanging bars (uses the active theme's custom header artwork & calibrated contrast) */
  hangingBarPalette: {
    bg: string;
    isLight: boolean;
    border: string;
    text: string;
    subText: string;
    accent: string;
    glow: string;
  };
}

export function resolvePageDecor(
  settings: StoreDecorSettingsInput | null | undefined,
  now = Date.now()
): ResolvedPageDecor {
  const config = sanitizePageDecor(settings?.pageDecor);
  const theme = pageDecorById(config.themeId);
  const isThemeSelected = theme.id !== 'default';
  const isDiscountLive = isAnyStoreDiscountLive(settings, now);
  const active = isThemeSelected && (config.activationMode === 'always' || isDiscountLive);

  const displayYear = theme.supportsCustomYear && config.customYear ? config.customYear : '';

  // Build clean headline for the extendable festive/discount hanging bar
  let barTitle = '';
  if (active) {
    barTitle = formatHangingBarTitle(theme, config.customTitle, displayYear);
  } else if (isDiscountLive) {
    barTitle = 'General Shopping / Sale';
  }

  const discountSummary = getActiveDiscountSummaryLabel(settings, now);
  const barSublabel = discountSummary || (active ? getDefaultHangingBarSublabel(theme) : '');

  const activeTheme = active ? theme : PAGE_DECOR_THEMES[0];
  const hasHeaderBg = active || isDiscountLive;

  // Hanging bars inherit the exact same custom header background artwork & calibrated contrast as the header
  const hangingBarPalette = {
    bg: activeTheme.headerBg,
    isLight: Boolean(activeTheme.headerIsLight),
    border: activeTheme.headerBorder,
    text: activeTheme.headerText,
    subText: activeTheme.headerAccentText,
    accent: activeTheme.headerAccentText,
    glow: activeTheme.barGlow,
  };

  return {
    active,
    hasHeaderBg,
    headerIsLight: hasHeaderBg && Boolean(activeTheme.headerIsLight),
    isThemeSelected,
    isDiscountLive,
    theme: activeTheme,
    config,
    forceDark: active && Boolean(theme.forceDarkSurface),
    effectLevel: active ? config.effectLevel : 'off',
    barTitle,
    barSublabel,
    displayYear,
    hangingBarPalette,
  };
}
