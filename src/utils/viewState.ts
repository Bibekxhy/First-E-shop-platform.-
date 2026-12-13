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
  } catch { /* ignore */ }
};

/** Like useState, but remembers the value across a refresh. `valid` rejects a stored value that no longer makes sense. */
export function usePersistedState<T>(key: string, initial: T, valid?: (v: unknown) => boolean): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => readView<T>(key, initial, valid));
  useEffect(() => { writeView(key, value); }, [key, value]);
  return [value, setValue];
}
