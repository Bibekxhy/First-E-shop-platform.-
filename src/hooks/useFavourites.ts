import { useCallback, useEffect, useState } from 'react';
import { useStore } from '../context/StoreContext';

/**
 * Customer favourites ("My Favourites"). Saved on this device, separately for each signed-in
 * customer (guests share one list). We store only product ids + the price they had when saved;
 * the name, picture and CURRENT price are always read live from the shop, so a price drop shows up
 * in the list immediately.
 */
const EVENT = 'np-favourites-changed';
export type FavMap = Record<string, number>; // productId -> price when saved

const keyFor = (customerNumber?: string) => `np_favs_v1:${customerNumber || 'guest'}`;

const read = (key: string): FavMap => {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

export function useFavourites() {
  const { currentCustomer } = useStore();
  const key = keyFor(currentCustomer?.customerNumber);
  const [favs, setFavs] = useState<FavMap>(() => read(key));

  useEffect(() => {
    setFavs(read(key));
    const refresh = () => setFavs(read(key));
    window.addEventListener(EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [key]);

  const write = useCallback((next: FavMap) => {
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* storage blocked: list lasts until reload */ }
    setFavs(next);
    window.dispatchEvent(new Event(EVENT));
  }, [key]);

  const isFavourite = useCallback((id: string) => Object.prototype.hasOwnProperty.call(favs, id), [favs]);

  const toggleFavourite = useCallback((id: string, currentPrice: number) => {
    const next = { ...read(key) };
    if (Object.prototype.hasOwnProperty.call(next, id)) delete next[id];
    else next[id] = currentPrice;
    write(next);
  }, [key, write]);

  const removeFavourite = useCallback((id: string) => {
    const next = { ...read(key) };
    delete next[id];
    write(next);
  }, [key, write]);

  return { favs, count: Object.keys(favs).length, isFavourite, toggleFavourite, removeFavourite };
}
