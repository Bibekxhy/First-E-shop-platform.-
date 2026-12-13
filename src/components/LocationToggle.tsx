import React, { useEffect, useRef, useState } from 'react';
import { LocateFixed } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { LOCATION_NEEDED_EVENT } from '../utils/locationNeeded';

// The header location button asks the browser for permission and saves the customer's pin (the same pin the checkout button and the delivery apps use).
// Once location is allowed it HIDES: turning location off is done in the browser's site settings. It comes back when the browser blocks location
// again, or when something that needs location (checkout pin, live share) finds it blocked or missing.
const REFRESH_AFTER_MS = 10 * 60 * 1000;

export default function LocationToggle() {
  const { currentCustomer, updateCustomerProfile, setIsEditProfileOpen } = useStore();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [blocked, setBlocked] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const on = Boolean(currentCustomer?.pin);
  const [perm, setPerm] = useState<'granted' | 'denied' | 'prompt' | 'unknown'>('unknown');
  const [needed, setNeeded] = useState(false);

  // follow the browser's own location setting (also when the customer changes it in the site settings)
  useEffect(() => {
    if (!navigator.permissions?.query) return;
    let st: PermissionStatus | null = null; let gone = false;
    const sync = () => { if (st && !gone) setPerm(st.state as any); };
    navigator.permissions.query({ name: 'geolocation' as PermissionName }).then((r) => { st = r; sync(); r.addEventListener?.('change', sync); }).catch(() => undefined);
    return () => { gone = true; st?.removeEventListener?.('change', sync); };
  }, []);
  // a feature that needs location asks for this button to come back
  useEffect(() => {
    const f = () => setNeeded(true);
    window.addEventListener(LOCATION_NEEDED_EVENT, f);
    return () => window.removeEventListener(LOCATION_NEEDED_EVENT, f);
  }, []);
  useEffect(() => { if (on && perm !== 'denied') setNeeded(false); }, [on, perm]);

  const say = (text: string) => {
    setNote(text);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNote(''), 4000);
  };

  const read = (): Promise<GeolocationPosition> =>
    new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }));

  const turnOn = async () => {
    if (!navigator.geolocation) { say('This phone or browser cannot share its location.'); return; }
    setBusy(true);
    try {
      const pos = await read();
      const r = await updateCustomerProfile({ pin: { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, at: new Date().toISOString() } });
      if (r.ok) { setBlocked(false); say('Location is ON. The delivery person can find you.'); }
      else say(r.error || 'The location could not be saved.');
    } catch (err: any) {
      if (err && err.code === 1) { setBlocked(true); say('Location is blocked for this site. Allow it in your browser settings, then tap again.'); }
      else say('Could not read your location. Try near a window or outside.');
    } finally { setBusy(false); }
  };

  const onClick = () => {
    if (busy) return;
    if (!currentCustomer) { say('Sign in first to share your location.'); setIsEditProfileOpen(true); return; }
    void turnOn();
  };

  // If the browser already allows location and the saved pin is old, quietly refresh it once when the page opens.
  useEffect(() => {
    const pin = currentCustomer?.pin;
    if (!pin || !navigator.geolocation || !navigator.permissions?.query) return;
    const age = Date.now() - new Date(String((pin as any).at || 0)).getTime();
    if (!(age > REFRESH_AFTER_MS)) return;
    let cancelled = false;
    navigator.permissions.query({ name: 'geolocation' as PermissionName }).then(async (st) => {
      if (st.state === 'denied') { if (!cancelled) setBlocked(true); return; }
      if (st.state !== 'granted' || cancelled) return;
      try {
        const pos = await read();
        if (!cancelled) await updateCustomerProfile({ pin: { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, at: new Date().toISOString() } });
      } catch { /* keep the old pin */ }
    }).catch(() => undefined);
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentCustomer?.customerNumber]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  // allowed and saved: nothing to show (the browser's site settings turn it off)
  const hidden = on && perm !== 'denied' && !needed && !note;
  if (hidden) return null;
  const label = perm === 'denied' ? 'Location is blocked. Tap for help turning it on' : 'Location is off. Tap to turn on';
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={onClick}
        disabled={busy}
        data-testid="header-location-toggle"
        aria-label={label}
        title={label}
        className={`relative w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center border cursor-pointer shadow-2xs transition-all active:scale-95 ${
          blocked || perm === 'denied'
            ? 'bg-white dark:bg-slate-800 border-rose-400 text-rose-500'
            : on
              ? 'bg-emerald-500 border-emerald-500 text-white'
              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
        } ${busy ? 'opacity-60' : ''}`}
      >
        <LocateFixed size={15} strokeWidth={2.1} className={busy ? 'animate-pulse' : ''} />
        {(!on || perm === 'denied') && <span aria-hidden="true" className="absolute w-4 sm:w-[18px] h-[1.5px] bg-current rotate-45 rounded" />}
      </button>
      {note && (
        <div role="status" data-testid="location-note" className="absolute left-0 md:left-auto md:right-0 top-full mt-2 w-56 z-50 rounded-lg bg-slate-900 text-white text-xs px-3 py-2 shadow-lg">
          {note}
        </div>
      )}
    </div>
  );
}
