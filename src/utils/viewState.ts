import { useEffect, useState } from 'react';

// "Where you were" inside a screen (tab, filter, search text, scroll). Kept in this browser tab, so a refresh brings the person back
// to the same spot. Cleared when they log out or the login is gone (see clearViewState).
const PREFIX = 'np_view_';

export const readView = <T,>(key: string, fallback: T, valid?: (v: unknown) => boolean): T => {
  try {
    const raw = sessionStorage.getItem(PREFIX + key);
    if (raw === null) return fallback;
    const v = JSON.parse(raw);
    return !valid || valid(v) ? (v as T) : fallback;
  } catch { return fallback; }
};

export const writeView = (key: string, value: unknown): void => {
  try { sessionStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* storage full or blocked: just do not remember */ }
};

export const clearViewState = (): void => {
  try {
    for (const k of Object.keys(sessionStorage)) if (k.startsWith(PREFIX)) sessionStorage.removeItem(k);
    sessionStorage.removeItem(PENDING_GUEST_ORDER_KEY);
  } catch { /* ignore */ }
};

/** Like useState, but remembers the value across a refresh. `valid` rejects a stored value that no longer makes sense. */
export function usePersistedState<T>(key: string, initial: T, valid?: (v: unknown) => boolean): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => readView<T>(key, initial, valid));
  useEffect(() => { writeView(key, value); }, [key, value]);
  return [value, setValue];
}

const PENDING_GUEST_ORDER_KEY = 'np_pending_guest_order_v1';
const PENDING_GUEST_ORDER_TTL_MS = 15 * 60 * 1000;

export interface PendingGuestOrderIntent {
  productId: string;
  productName?: string;
  selectedSize?: string;
  selectedImageUrl?: string;
  comboPartId?: string;
  comboPartName?: string;
  comboPartPrice?: number;
  comboSelectedParts?: Array<{
    id: string;
    name?: string;
    price: number;
    imageUrl: string;
  }>;
  savedAt: number;
}

export const savePendingGuestOrder = (intent: Omit<PendingGuestOrderIntent, 'savedAt'>): void => {
  if (!intent.productId) return;
  try {
    const payload: PendingGuestOrderIntent = {
      ...intent,
      savedAt: Date.now()
    };
    sessionStorage.setItem(PENDING_GUEST_ORDER_KEY, JSON.stringify(payload));
  } catch {
    /* storage full or blocked */
  }
};

export const consumePendingGuestOrder = (): PendingGuestOrderIntent | null => {
  try {
    const raw = sessionStorage.getItem(PENDING_GUEST_ORDER_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_GUEST_ORDER_KEY);
    const parsed = JSON.parse(raw) as Partial<PendingGuestOrderIntent>;
    if (!parsed || typeof parsed.productId !== 'string' || !parsed.productId) return null;
    if (typeof parsed.savedAt !== 'number' || Date.now() - parsed.savedAt > PENDING_GUEST_ORDER_TTL_MS) {
      return null;
    }
    return parsed as PendingGuestOrderIntent;
  } catch {
    return null;
  }
};

export const clearPendingGuestOrder = (): void => {
  try {
    sessionStorage.removeItem(PENDING_GUEST_ORDER_KEY);
  } catch {
    /* ignore */
  }
};

