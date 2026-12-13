// A feature that needs the customer's location (checkout pin, live share) tells the header to show its location button again.
export const LOCATION_NEEDED_EVENT = 'np-location-needed';
export const askForLocationButton = () => { try { window.dispatchEvent(new Event(LOCATION_NEEDED_EVENT)); } catch { /* no window */ } };
