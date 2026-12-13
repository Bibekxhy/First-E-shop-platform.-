// Sale board themes: the picture shown at the top of the shop while a sale runs.
// The number on every board is LIVE text drawn over the picture ("50% OFF" or "999 ONLY"), so the owner can change it any time.
// Pictures were prepared so the original baked-in number is removed; `kind` says how the live number is shown:
//   'tag'     – the live number sits on the picture's own price tag (box = where the tag text goes)
//   'sticker' – the picture has no number, so a small red price tag is drawn in a corner
//   'plate'   – a ribbon is drawn over the lower part of the picture and the number is written on it

export type SaleThemeKind = 'tag' | 'sticker' | 'plate';

export interface SaleThemeAmbience {
  tintFrom: string;
  tintMid: string;
  tintTo: string;
  chipLight: string;
  chipDark: string;
  chipGlow: string;
  accentHex: string;
  posterFrom: string;
  posterMid: string;
  posterTo: string;
  posterAccent: string;
}

export interface SaleTheme {
  id: string;
  name: string;
  src: string;
  thumb: string;
  aspect: string;      // CSS aspect-ratio of the picture
  transparent?: boolean; // picture has see-through edges (no frame / shadow box)
  kind: SaleThemeKind;
  /** where the live text goes, in % of the picture; rotate in degrees */
  box: { left: number; top: number; width: number; height: number; rotate: number };
  showLine1: boolean;  // the small "UP TO" / "SALE" line above the number
  bigColor: string;
  smallColor: string;
  line1Color: string;
  stroke: string;
  ambience: SaleThemeAmbience;
}

const YEL = '#ffd400';

export const SALE_THEMES: SaleTheme[] = [
  {
    id: 'classic', name: 'Classic', src: '/assets/sale-banner.jpg', thumb: '/assets/sale-banner.jpg', aspect: '3 / 2', kind: 'tag',
    box: { left: 67.5, top: 33, width: 26, height: 50, rotate: -3 }, showLine1: false, bigColor: '#fff', smallColor: YEL, line1Color: '#fff', stroke: '#111',
    ambience: {
      tintFrom: 'rgba(220,38,38,.15)', tintMid: 'rgba(245,158,11,.10)', tintTo: 'rgba(185,28,28,.10)',
      chipLight: 'rgba(220,38,38,.26)', chipDark: 'rgba(253,224,71,.24)', chipGlow: 'rgba(251,191,36,.18)',
      accentHex: '#dc2626', posterFrom: '#7f1d1d', posterMid: '#b91c1c', posterTo: '#18181b', posterAccent: '#ffd400'
    }
  },
  {
    id: 'price-drop', name: 'Price Drop', src: '/assets/sale-themes/t1.webp', thumb: '/assets/sale-themes/t1-thumb.webp', aspect: '3 / 2', kind: 'plate',
    box: { left: 14, top: 63, width: 72, height: 30, rotate: 0 }, showLine1: false, bigColor: YEL, smallColor: '#fff', line1Color: '#fff', stroke: '#7a0a0a',
    ambience: {
      tintFrom: 'rgba(190,18,60,.16)', tintMid: 'rgba(251,113,133,.11)', tintTo: 'rgba(136,19,55,.10)',
      chipLight: 'rgba(190,18,60,.26)', chipDark: 'rgba(253,164,175,.24)', chipGlow: 'rgba(244,63,94,.18)',
      accentHex: '#be123c', posterFrom: '#881337', posterMid: '#be123c', posterTo: '#1f1018', posterAccent: '#fde047'
    }
  },
  {
    id: 'mega-discount', name: 'Mega Discount', src: '/assets/sale-themes/t2.webp', thumb: '/assets/sale-themes/t2-thumb.webp', aspect: '3 / 2', kind: 'tag',
    box: { left: 78, top: 71.5, width: 16.5, height: 22, rotate: -4 }, showLine1: true, bigColor: YEL, smallColor: '#fff', line1Color: '#fff', stroke: '#111',
    ambience: {
      tintFrom: 'rgba(37,99,235,.15)', tintMid: 'rgba(245,158,11,.10)', tintTo: 'rgba(29,78,216,.11)',
      chipLight: 'rgba(29,78,216,.26)', chipDark: 'rgba(147,197,253,.24)', chipGlow: 'rgba(59,130,246,.18)',
      accentHex: '#1d4ed8', posterFrom: '#1e3a8a', posterMid: '#1d4ed8', posterTo: '#0f172a', posterAccent: '#ffd400'
    }
  },
  {
    id: 'limited-offer', name: 'Limited Offer', src: '/assets/sale-themes/t3.webp', thumb: '/assets/sale-themes/t3-thumb.webp', aspect: '3 / 2', kind: 'sticker',
    box: { left: 81.5, top: 61, width: 16.5, height: 31, rotate: -6 }, showLine1: true, bigColor: YEL, smallColor: '#fff', line1Color: '#fff', stroke: '#111',
    ambience: {
      tintFrom: 'rgba(180,83,9,.15)', tintMid: 'rgba(234,179,8,.13)', tintTo: 'rgba(120,53,15,.11)',
      chipLight: 'rgba(180,83,9,.28)', chipDark: 'rgba(252,211,77,.25)', chipGlow: 'rgba(245,158,11,.18)',
      accentHex: '#b45309', posterFrom: '#451a03', posterMid: '#92400e', posterTo: '#18181b', posterAccent: '#fde047'
    }
  },
  {
    id: 'limited-offer-cutout', name: 'Limited Offer (cut-out)', src: '/assets/sale-themes/t4.webp', thumb: '/assets/sale-themes/t4-thumb.webp', aspect: '1536 / 1023', transparent: true, kind: 'sticker',
    box: { left: 1, top: 70, width: 15, height: 28, rotate: -6 }, showLine1: true, bigColor: YEL, smallColor: '#fff', line1Color: '#fff', stroke: '#111',
    ambience: {
      tintFrom: 'rgba(217,119,6,.15)', tintMid: 'rgba(239,68,68,.10)', tintTo: 'rgba(180,83,9,.11)',
      chipLight: 'rgba(217,119,6,.26)', chipDark: 'rgba(253,224,71,.24)', chipGlow: 'rgba(245,158,11,.18)',
      accentHex: '#d97706', posterFrom: '#78350f', posterMid: '#b45309', posterTo: '#111827', posterAccent: '#fef08a'
    }
  },
  {
    id: 'hot-offer', name: 'Hot Offer', src: '/assets/sale-themes/t5.webp', thumb: '/assets/sale-themes/t5-thumb.webp', aspect: '3 / 2', kind: 'tag',
    box: { left: 74.3, top: 70.5, width: 16.8, height: 23.7, rotate: -4 }, showLine1: true, bigColor: YEL, smallColor: '#fff', line1Color: '#fff', stroke: '#111',
    ambience: {
      tintFrom: 'rgba(234,88,12,.17)', tintMid: 'rgba(239,68,68,.13)', tintTo: 'rgba(245,158,11,.10)',
      chipLight: 'rgba(234,88,12,.28)', chipDark: 'rgba(253,186,116,.25)', chipGlow: 'rgba(249,115,22,.18)',
      accentHex: '#ea580c', posterFrom: '#7c2d12', posterMid: '#c2410c', posterTo: '#18181b', posterAccent: '#ffd400'
    }
  },
  {
    id: 'offer-x3', name: 'Offer Offer Offer', src: '/assets/sale-themes/t6.webp', thumb: '/assets/sale-themes/t6-thumb.webp', aspect: '3 / 2', kind: 'tag',
    box: { left: 68.9, top: 57.4, width: 16.3, height: 24.6, rotate: -4 }, showLine1: true, bigColor: YEL, smallColor: '#fff', line1Color: '#fff', stroke: '#111',
    ambience: {
      tintFrom: 'rgba(5,150,105,.15)', tintMid: 'rgba(250,204,21,.11)', tintTo: 'rgba(4,120,87,.11)',
      chipLight: 'rgba(5,150,105,.26)', chipDark: 'rgba(110,231,183,.24)', chipGlow: 'rgba(16,185,129,.18)',
      accentHex: '#059669', posterFrom: '#064e3b', posterMid: '#047857', posterTo: '#0f172a', posterAccent: '#ffd400'
    }
  },
  {
    id: 'announcement-duo', name: 'Sales Announcement', src: '/assets/sale-themes/t7.webp', thumb: '/assets/sale-themes/t7-thumb.webp', aspect: '3 / 2', kind: 'tag',
    box: { left: 66.3, top: 47.7, width: 12.6, height: 22.5, rotate: -5 }, showLine1: true, bigColor: YEL, smallColor: '#fff', line1Color: '#fff', stroke: '#111',
    ambience: {
      tintFrom: 'rgba(15,118,110,.15)', tintMid: 'rgba(245,158,11,.10)', tintTo: 'rgba(17,94,89,.11)',
      chipLight: 'rgba(15,118,110,.26)', chipDark: 'rgba(94,234,212,.24)', chipGlow: 'rgba(20,184,166,.18)',
      accentHex: '#0f766e', posterFrom: '#134e4a', posterMid: '#0f766e', posterTo: '#0f172a', posterAccent: '#fde047'
    }
  },
  {
    id: 'announcement-yellow', name: 'Sales (yellow)', src: '/assets/sale-themes/t8.webp', thumb: '/assets/sale-themes/t8-thumb.webp', aspect: '1672 / 941', transparent: true, kind: 'tag',
    box: { left: 79.2, top: 20.7, width: 17.9, height: 36.7, rotate: 3 }, showLine1: true, bigColor: YEL, smallColor: '#fff', line1Color: '#fff', stroke: '#111',
    ambience: {
      tintFrom: 'rgba(202,138,4,.17)', tintMid: 'rgba(250,204,21,.13)', tintTo: 'rgba(161,98,7,.10)',
      chipLight: 'rgba(161,98,7,.28)', chipDark: 'rgba(254,240,138,.26)', chipGlow: 'rgba(250,204,21,.20)',
      accentHex: '#ca8a04', posterFrom: '#422006', posterMid: '#a16207', posterTo: '#18181b', posterAccent: '#fef08a'
    }
  },
  {
    id: 'big-sales', name: 'Big Sales', src: '/assets/sale-themes/t9.webp', thumb: '/assets/sale-themes/t9-thumb.webp', aspect: '3 / 2', kind: 'tag',
    box: { left: 68, top: 70, width: 20, height: 19, rotate: -8 }, showLine1: true, bigColor: YEL, smallColor: '#fff', line1Color: '#fff', stroke: '#111',
    ambience: {
      tintFrom: 'rgba(192,38,211,.14)', tintMid: 'rgba(225,29,72,.12)', tintTo: 'rgba(162,28,175,.10)',
      chipLight: 'rgba(190,24,93,.26)', chipDark: 'rgba(249,168,212,.24)', chipGlow: 'rgba(236,72,153,.18)',
      accentHex: '#be185d', posterFrom: '#701a75', posterMid: '#be185d', posterTo: '#18181b', posterAccent: '#fde047'
    }
  }
];

export const DEFAULT_SALE_THEME = 'classic';
export const saleThemeById = (id?: string | null): SaleTheme => SALE_THEMES.find((t) => t.id === id) || SALE_THEMES[0];
