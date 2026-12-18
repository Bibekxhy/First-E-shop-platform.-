// Manager shortcuts: tap a phone number to call, tap a location to get directions.

/** tel: link with only digits and a leading + (spaces and dashes break some dialers). */
export const telHref = (phone: string): string => 'tel:' + String(phone || '').replace(/[^\d+]/g, '');

interface Addr { district?: string; municipality?: string; wardNo?: string; place?: string; pin?: { lat: number; lng: number } }

/** The delivery address as one search line for the map (landmark first, country last). */
export const addressLine = (a: Addr): string =>
  [a.place, a.municipality, a.district, 'Nepal'].map((x) => String(x || '').trim()).filter(Boolean).join(', ');

/** Google Maps directions with the customer's address as the DESTINATION. The map starts from the phone's live location,
 *  so it shows the route, how far it is and how long it takes. */
export const mapsDirectionsUrl = (a: Addr): string =>
  'https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=' +
  (a.pin && Number.isFinite(a.pin.lat) && Number.isFinite(a.pin.lng) ? `${a.pin.lat},${a.pin.lng}` : encodeURIComponent(addressLine(a))); // the exact shared pin wins over the written address

/**
 * Open the route. First asks the phone to turn location on (a no-op when it is already on, the browser only shows the
 * question when the answer is still unknown). The map opens straight away either way, so a tap is never lost.
 */
export const openRoute = (a: Addr): void => {
  try {
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(() => { /* already allowed or just allowed */ }, () => { /* refused: the map app asks by itself */ }, { timeout: 8000, maximumAge: 60_000 });
    }
  } catch { /* location not available here */ }
  window.open(mapsDirectionsUrl(a), '_blank', 'noopener,noreferrer');
};
