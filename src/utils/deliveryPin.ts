import type { DeliveryPin } from '../types/store';

/** Accept only a real pin: finite numbers inside the world's range, rounded to ~10 cm. Anything else -> undefined. */
export const cleanPin = (raw: unknown): DeliveryPin | undefined => {
  if (!raw || typeof raw !== 'object') return undefined;
  const rec = raw as Record<string, unknown>;
  const lat = Number(rec.lat), lng = Number(rec.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  if (lat === 0 && lng === 0) return undefined; // "null island": a failed reading, not a place
  const acc = Number(rec.accuracy);
  const at = typeof rec.at === 'string' && !isNaN(Date.parse(rec.at)) ? new Date(rec.at).toISOString() : new Date().toISOString();
  return { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, ...(Number.isFinite(acc) && acc >= 0 ? { accuracy: Math.round(acc) } : {}), at };
};
