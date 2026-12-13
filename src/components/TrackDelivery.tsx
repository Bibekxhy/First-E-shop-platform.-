import React, { useEffect, useRef, useState } from 'react';
import { MapPin, Truck } from 'lucide-react';
import TrackingMap from './TrackingMap';

// Follow-your-delivery for ONE order. The shop's tracking engine gives one answer (phase, distance, time, one road line);
// this box only shows it: a headline in plain words, a real map with ONE line from the delivery person to you, and how fresh it is.
type Tracking = {
  ok: boolean;
  phase?: 'preparing' | 'rider_not_sharing' | 'on_the_way' | 'near' | 'arrived' | 'delivered' | 'stopped';
  rider?: { lat: number; lng: number; accuracy: number; ageSeconds: number; fresh: boolean } | null;
  customer?: { lat: number; lng: number; source: 'live' | 'last_seen' | 'pinned'; ageSeconds: number | null } | null;
  route?: { points: [number, number][]; provider: string; ageSeconds: number } | null;
  distanceM?: number | null;
  etaMinutes?: number | null;
  headline?: string;
  detail?: string;
};

const POLL_MS = 4000;

const PHASE_RANK: Record<string, number> = {
  arrived: 6,
  near: 5,
  on_the_way: 4,
  rider_not_sharing: 3,
  preparing: 2,
  delivered: 1,
  stopped: 0
};

export default function TrackDelivery({ orderId, orderIds }: { orderId: string; orderIds?: string[] }) {
  const [t, setT] = useState<Tracking | null>(null);
  const [mapFailed, setMapFailed] = useState(false);
  const targetIdsKey = (orderIds && orderIds.length ? orderIds : [orderId]).filter(Boolean).join(',');
  useEffect(() => {
    const ids = Array.from(new Set(targetIdsKey.split(',').filter(Boolean)));
    if (ids.length === 0) return;
    let stop = false;
    let timer: number | undefined;
    const load = async () => {
      let again = true;
      try {
        if (document.visibilityState === 'hidden') throw new Error('hidden'); // not looking: do not ask
        const tok = sessionStorage.getItem('np_session_token');
        const results = await Promise.all(
          ids.map(async (id) => {
            try {
              const r = await fetch(`/api/orders/${encodeURIComponent(id)}/tracking`, {
                credentials: 'include',
                cache: 'no-store',
                headers: tok ? { Authorization: `Bearer ${tok}` } : {}
              });
              const j = (await r.json().catch(() => null)) as Tracking | null;
              return r.ok && j?.ok ? j : null;
            } catch {
              return null;
            }
          })
        );
        const valid = results.filter((x): x is Tracking => Boolean(x));
        if (!stop && valid.length > 0) {
          valid.sort((a, b) => (PHASE_RANK[String(b.phase || '')] ?? -1) - (PHASE_RANK[String(a.phase || '')] ?? -1));
          setT(valid[0]);
          if (valid.every((j) => j.phase === 'delivered' || j.phase === 'stopped')) again = false;
        }
      } catch { /* offline or hidden: try again */ }
      if (!stop && again) timer = window.setTimeout(load, POLL_MS);
    };
    void load();
    return () => { stop = true; window.clearTimeout(timer); };
  }, [targetIdsKey]);

  // "almost here": once, when the shop says the delivery person is near
  const nearSent = useRef(false);
  useEffect(() => {
    if ((t?.phase !== 'near' && t?.phase !== 'arrived') || nearSent.current) return;
    nearSent.current = true;
    try { navigator.vibrate?.([200, 100, 200]); } catch { /* not supported */ }
    try { if ('Notification' in window && Notification.permission === 'granted') new Notification('Your delivery is almost here', { body: 'The delivery person is very close.' }); } catch { /* not allowed */ }
  }, [t?.phase]);

  if (!t || t.phase === 'preparing' || t.phase === 'delivered' || t.phase === 'stopped') return null;
  const showMap = !mapFailed && (t.phase === 'on_the_way' || t.phase === 'near' || t.phase === 'arrived') && Boolean(t.rider);
  const closeTone = t.phase === 'near' || t.phase === 'arrived';
  return (
    <div className="p-2.5 bg-sky-50 dark:bg-sky-950/40 rounded-lg border border-sky-200 dark:border-sky-800/60 space-y-2" data-testid="track-delivery">
      <div className="flex items-center gap-1.5 text-xs font-bold text-sky-800 dark:text-sky-200"><MapPin size={13} /> Follow your delivery</div>
      <div className={`px-3 py-2 rounded-lg ${closeTone ? 'bg-emerald-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-sky-200 dark:border-sky-800/60'}`} role="status" data-testid={closeTone ? 'track-near' : 'track-headline'}>
        <div className="flex items-center gap-2 text-sm font-extrabold leading-snug"><Truck size={16} className="shrink-0" /> <span data-testid="track-eta">{t.headline}</span></div>
        {t.detail && <div className={`text-xs mt-0.5 ${closeTone ? 'text-emerald-50' : 'text-slate-600 dark:text-slate-300'}`} data-testid="track-age">{t.detail}</div>}
      </div>
      {showMap && (
        <TrackingMap
          data={{ rider: t.rider || null, customer: t.customer || null, route: t.route || null, customerLabel: 'You', riderLabel: 'Delivery' }}
          onFail={() => setMapFailed(true)}
        />
      )}
      {t.phase === 'rider_not_sharing' && <p className="text-xs text-slate-600 dark:text-slate-300" data-testid="track-waiting">The map appears here as soon as the delivery person shares their live location.</p>}
      {t.rider && (
        <a className="text-xs underline text-sky-800 dark:text-sky-300" href={`https://www.google.com/maps/dir/?api=1&origin=${t.rider.lat},${t.rider.lng}${t.customer ? `&destination=${t.customer.lat},${t.customer.lng}` : ''}`} target="_blank" rel="noopener noreferrer">Open in Google Maps</a>
      )}
    </div>
  );
}
