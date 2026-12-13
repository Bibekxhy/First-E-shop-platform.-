// Home-page background themes the owner can pick from (Owner 3-dot menu -> Theme).
// Shared by the app and the server (the server only accepts ids from this list).
export interface HomeTheme {
  id: string;
  name: string;
  image: string; // full picture (phone-shaped)
  thumb: string; // small picture for the picker
  tone: 'dark' | 'light'; // decides the text colours on the home page
}

export const HOME_THEMES: HomeTheme[] = [
  { id: 'red-black', name: 'Red & Black Neon', image: '/assets/themes/theme-1.jpg', thumb: '/assets/themes/theme-1-thumb.jpg', tone: 'dark' },
  { id: 'golden-glow', name: 'Golden Glow', image: '/assets/themes/theme-2.jpg', thumb: '/assets/themes/theme-2-thumb.jpg', tone: 'dark' },
  { id: 'lavender', name: 'Lavender', image: '/assets/themes/theme-3.jpg', thumb: '/assets/themes/theme-3-thumb.jpg', tone: 'light' },
  { id: 'emerald', name: 'Emerald Green', image: '/assets/themes/theme-4.jpg', thumb: '/assets/themes/theme-4-thumb.jpg', tone: 'dark' },
  { id: 'royal-blue', name: 'Royal Blue', image: '/assets/themes/theme-5.jpg', thumb: '/assets/themes/theme-5-thumb.jpg', tone: 'dark' },
  { id: 'warm-arch', name: 'Warm Arch', image: '/assets/themes/theme-6.jpg', thumb: '/assets/themes/theme-6-thumb.jpg', tone: 'light' },
  { id: 'cream-silk', name: 'Cream & Red Silk', image: '/assets/themes/theme-7.jpg', thumb: '/assets/themes/theme-7-thumb.jpg', tone: 'light' },
  { id: 'charcoal', name: 'Charcoal & Red', image: '/assets/themes/theme-8.jpg', thumb: '/assets/themes/theme-8-thumb.jpg', tone: 'dark' },
];

export const DEFAULT_HOME_THEME = 'red-black';
export const homeThemeById = (id?: string | null): HomeTheme =>
  HOME_THEMES.find((t) => t.id === id) || HOME_THEMES[0];
