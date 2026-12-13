/**
 * Design Tokens and Visual Specification for Native Android Replication.
 * Maps exact colors, typography, spacing, elevations, icons, and theme assets.
 */

import { DesignTokens } from './types';

export const SYSTEM_DESIGN_TOKENS: DesignTokens = {
  colors: {
    brand: {
      primary: '#009b86',           // Boutique Teal (Chatbot, CTA buttons, accents)
      primaryHover: '#007f6e',
      primaryLight: '#e6f7f5',
      primaryDark: '#005f52',
      accentBlue: '#1d6eed',         // Store Blue (Active view selector, deep links, badges)
      accentBlueLight: '#eff6ff',
      accentOrange: '#e56800',       // Order confirmation buttons
      accentOrangeHover: '#c95b00',
      successEmerald: '#059669',     // Order placed & safe health indicators
      warningAmber: '#d97706',       // Warnings, staged store changes
      dangerRose: '#e11d48'          // Delete, error states, cancellations
    },
    neutralsLight: {
      canvas: '#f8fafc',
      surface: '#ffffff',
      surfaceSubtle: '#f1f5f9',
      border: '#e2e8f0',
      borderSubtle: '#f1f5f9',
      textPrimary: '#0f172a',
      textSecondary: '#475569',
      textMuted: '#94a3b8'
    },
    neutralsDark: {
      canvas: '#0f172a',
      surface: '#1e293b',
      surfaceSubtle: '#334155',
      border: '#334155',
      borderSubtle: '#1e293b',
      textPrimary: '#f8fafc',
      textSecondary: '#cbd5e1',
      textMuted: '#64748b'
    },
    semantic: {
      pendingOrder: '#fef3c7',       // Amber-100 badge
      confirmedOrder: '#dbeafe',     // Blue-100 badge
      shippedOrder: '#d1fae5',       // Emerald-100 badge
      cancelledOrder: '#ffe4e6',     // Rose-100 badge
      safeModePill: '#fee2e2'
    }
  },
  typography: {
    fontFamilies: {
      sans: 'Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      mono: 'JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
    },
    fontSizes: {
      '2xs': { size: '10px', lineHeight: '14px' },
      xs: { size: '12px', lineHeight: '16px' },
      sm: { size: '14px', lineHeight: '20px' },
      base: { size: '16px', lineHeight: '24px' },
      lg: { size: '18px', lineHeight: '28px' },
      xl: { size: '20px', lineHeight: '28px' },
      '2xl': { size: '24px', lineHeight: '32px' },
      '3xl': { size: '30px', lineHeight: '36px' }
    },
    fontWeights: {
      normal: 400,
      medium: 500,
      semibold: 600,
      bold: 700,
      extrabold: 800,
      black: 900
    }
  },
  spacing: {
    '0': '0px',
    '1': '4px',
    '1.5': '6px',
    '2': '8px',
    '2.5': '10px',
    '3': '12px',
    '3.5': '14px',
    '4': '16px',
    '5': '20px',
    '6': '24px',
    '8': '32px',
    '10': '40px',
    '12': '48px',
    '16': '64px'
  },
  radii: {
    none: '0px',
    sm: '4px',
    DEFAULT: '8px',
    md: '10px',
    lg: '12px',
    xl: '16px',
    '2xl': '20px',
    '3xl': '24px',
    full: '9999px'
  },
  shadows: {
    xs: '0 1px 2px 0 rgba(0, 0, 0, 0.05)',
    sm: '0 1px 3px 0 rgba(0, 0, 0, 0.1), 0 1px 2px -1px rgba(0, 0, 0, 0.1)',
    md: '0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -2px rgba(0, 0, 0, 0.1)',
    lg: '0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -4px rgba(0, 0, 0, 0.1)',
    xl: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
    '2xl': '0 25px 50px -12px rgba(0, 0, 0, 0.25)'
  },
  themePresets: [
    { id: 'tokyo_night', name: 'Tokyo Night', description: 'Deep obsidian and neon indigo hues' },
    { id: 'sakura_bloom', name: 'Sakura Bloom', description: 'Gentle pastel rose with warm cream accents' },
    { id: 'kathmandu_morning', name: 'Kathmandu Morning', description: 'Earthy terracotta and sunlit Himalayan slate' },
    { id: 'himalayan_sunset', name: 'Himalayan Sunset', description: 'Dusk gold, crimson, and twilight violet' },
    { id: 'minimal_mono', name: 'Minimal Mono', description: 'Timeless stark high-contrast black and white' },
    { id: 'emerald_boutique', name: 'Emerald Boutique', description: 'Signature Kathmandu fashion dark forest green' },
    { id: 'velvet_gold', name: 'Velvet Gold', description: 'Royal amber and deep espresso luxury' },
    { id: 'ocean_breeze', name: 'Ocean Breeze', description: 'Refreshing Mediterranean azure and foam whites' }
  ],
  iconCatalog: [
    'Bot', 'Mic', 'MicOff', 'Search', 'Send', 'ShoppingBag', 'ShoppingCart',
    'Heart', 'User', 'Users', 'Truck', 'Shield', 'RotateCcw', 'Trash2',
    'Check', 'CheckCircle', 'CheckCircle2', 'X', 'XCircle', 'AlertTriangle',
    'ChevronRight', 'ChevronDown', 'Menu', 'MapPin', 'Phone', 'Mail',
    'Star', 'Percent', 'Sun', 'Moon', 'Tag', 'Edit3', 'SlidersHorizontal',
    'Clock', 'Copy', 'Images', 'Lock', 'KeyRound', 'Activity', 'HardDrive',
    'Database', 'Gauge', 'Bug', 'Wrench', 'Cloud', 'Minus', 'Plus', 'WifiOff'
  ]
};
