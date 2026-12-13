import type { ComboPart } from '../types/store';

export const MAX_COMBO_PARTS = 40;

/** Total of the parts' own prices (what the combo costs when no sale is on). */
export const comboTotal = (parts: Array<Pick<ComboPart, 'price'>> | undefined | null): number =>
  (parts || []).reduce((s, p) => s + (Math.max(0, Math.floor(Number(p?.price) || 0))), 0);

export const isCombo = (p: { comboParts?: unknown[] } | null | undefined): boolean =>
  Array.isArray(p?.comboParts) && (p!.comboParts as unknown[]).length > 0;

/** Server-side / save-time clean-up: keep only valid parts and make `price` equal to their total, so the two can never disagree. */
export const normalizeComboItem = <T extends { comboParts?: any[]; price?: number }>(item: T): T => {
  if (!Array.isArray(item?.comboParts)) return item;
  const parts = item.comboParts
    .filter((p) => p && typeof p.imageUrl === 'string' && p.imageUrl)
    .slice(0, MAX_COMBO_PARTS)
    .map((p, i) => ({
      id: String(p.id || `part-${i + 1}`),
      imageUrl: p.imageUrl,
      price: Math.max(0, Math.floor(Number(p.price) || 0)),
      ...(typeof p.name === 'string' && p.name.trim() ? { name: p.name.trim().slice(0, 60) } : {})
    }));
  if (parts.length === 0) { const { comboParts: _drop, ...rest } = item as any; return rest as T; }
  return { ...item, comboParts: parts, price: comboTotal(parts) };
};
