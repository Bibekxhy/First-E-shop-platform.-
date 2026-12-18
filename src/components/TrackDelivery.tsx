import React, { useEffect, useRef, useState } from 'react';
import { MapPin, Truck, Maximize2, Minimize2, Phone, ExternalLink } from 'lucide-react';
import TrackingMap from './TrackingMap';
import { getClientSessionToken } from '../utils/authSessionToken';
import { telHref } from '../utils/dispatchLinks';

// Follow-your-delivery for ONE order. The shop's tracking engine gives one answer (phase, distance, time, one road line);
// this box only shows it: a headline in plain words, a real map with ONE line from the delivery person to you, and how fresh it is.
type Tracking = {
  ok: boolean;
  phase?: 'preparing' | 'rider_not_sharing' | 'on_the_way' | 'near' | 'arrived' | 'delivered' | 'stopped';
  rider?: { lat: number; lng: number; accuracy: number; ageSeconds: number; fresh: boolean } | null;
  customer?: { lat: number; lng: number; accuracy?: number; source: 'live' | 'last_seen' | 'pinned'; ageSeconds: number | null } | null;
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

export default function TrackDelivery({
  orderId,
  orderIds,
  driverPhone
}: {
  orderId: string;
  orderIds?: string[];
  driverPhone?: string;
}) {
  const [t, setT] = useState<Tracking | null>(null);
  const [mapFailed, setMapFailed] = useState(false);
  const [mapFull, setMapFull] = useState(false);
  const targetIdsKey = (orderIds && orderIds.length ? orderIds : [orderId]).filter(Boolean).join(',');
  useEffect(() => {
    const ids = Array.from(new Set(targetIdsKey.split(',').filter(Boolean)));
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    let stop = false;
    let timer: number | undefined;
    let inFlight = false;
    let queued = false;
    let finished = false;
    const load = async () => {
      if (stop || finished) return;
      if (inFlight) {
        queued = true;
        return;
      }
      inFlight = true;
      window.clearTimeout(timer);
      let again = true;
      try {
        if (document.visibilityState === 'hidden') throw new Error('hidden'); // not looking: do not ask
        const tok = getClientSessionToken();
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
          if (valid.every((j) => j.phase === 'delivered' || j.phase === 'stopped')) {
            again = false;
            finished = true;
          }
        }
      } catch { /* offline or hidden: try again */ }
      finally {
        inFlight = false;
      }
      if (!stop && again) {
        if (queued) {
          queued = false;
          timer = window.setTimeout(load, 250);
        } else {
          timer = window.setTimeout(load, POLL_MS);
        }
      }
    };
    const onSseTracking = (ev: Event) => {
      const detail = (ev as CustomEvent<{ orderId?: string }>).detail;
      if (!detail?.orderId || idSet.has(String(detail.orderId))) {
        void load();
      }
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') void load();
    };
    window.addEventListener('np-tracking-updated', onSseTracking);
    document.addEventListener('visibilitychange', onVis);
    void load();
    return () => {
      stop = true;
      window.clearTimeout(timer);
      window.removeEventListener('np-tracking-updated', onSseTracking);
      document.removeEventListener('visibilitychange', onVis);
    };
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
  const riderAccuracyM = t.rider?.accuracy && Number.isFinite(t.rider.accuracy) && t.rider.accuracy > 0
    ? Math.round(t.rider.accuracy)
    : null;
  const detailParts = [
    t.detail,
    riderAccuracyM && riderAccuracyM <= 250 ? `GPS ±${riderAccuracyM}m` : null
  ].filter(Boolean);

  const cleanDriverPhone = String(driverPhone || '').trim();
  const hasDialableDriver = cleanDriverPhone.replace(/[^\d]/g, '').length >= 6;
  const mapsUrl = t.rider
    ? `https://www.google.com/maps/dir/?api=1&origin=${t.rider.lat},${t.rider.lng}${t.customer ? `&destination=${t.customer.lat},${t.customer.lng}` : ''}`
    : '';

  const renderFooterControls = (isFullscreenBar: boolean) => (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 ${
        isFullscreenBar ? '' : 'pt-1.5 border-t border-sky-200/80 dark:border-sky-800/60'
      }`}
      data-testid={isFullscreenBar ? undefined : 'track-map-footer'}
    >
      {hasDialableDriver ? (
        <a
          href={telHref(cleanDriverPhone)}
          data-testid={isFullscreenBar ? 'track-fullscreen-call-driver' : 'track-call-driver'}
          aria-label={`Call delivery driver at ${cleanDriverPhone}`}
          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-xs font-bold shadow-sm inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
        >
          <Phone size={14} className="shrink-0" aria-hidden="true" />
          <span>Call Driver</span>
          <span aria-hidden="true" className="opacity-65">·</span>
          <span className="font-mono tabular-nums font-semibold">{cleanDriverPhone}</span>
        </a>
      ) : (
        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
          Live delivery route
        </span>
      )}
      {mapsUrl && (
        <a
          href={mapsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="min-h-[40px] px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800/80 text-sky-800 dark:text-sky-200 hover:bg-sky-100/70 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
        >
          <span>Open in Google Maps</span>
          <ExternalLink size={12} className="opacity-70 shrink-0" aria-hidden="true" />
        </a>
      )}
    </div>
  );

  return (
    <div className="p-2.5 bg-sky-50 dark:bg-sky-950/40 rounded-lg border border-sky-200 dark:border-sky-800/60 space-y-2" data-testid="track-delivery">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-sky-800 dark:text-sky-200">
          <MapPin size={13} className="shrink-0" />
          <span>Follow your delivery</span>
        </div>
        {showMap && (
          <button
            type="button"
            onClick={() => setMapFull((v) => !v)}
            aria-pressed={mapFull}
            aria-label={mapFull ? 'Exit full screen map' : 'View delivery route in full screen'}
            data-testid="track-header-full"
            className="min-h-[30px] px-2.5 rounded-lg bg-white/95 dark:bg-slate-900 border border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-200 hover:bg-sky-100/70 dark:hover:bg-slate-800 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            {mapFull ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            <span>{mapFull ? 'Exit Full Screen' : 'Full Screen'}</span>
          </button>
        )}
      </div>
      <div className={`px-3 py-2 rounded-lg ${closeTone ? 'bg-emerald-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-sky-200 dark:border-sky-800/60'}`} role="status" data-testid={closeTone ? 'track-near' : 'track-headline'}>
        <div className="flex items-center gap-2 text-sm font-extrabold leading-snug"><Truck size={16} className="shrink-0" /> <span data-testid="track-eta">{t.headline}</span></div>
        {detailParts.length > 0 && (
          <div className={`text-xs mt-0.5 tabular-nums ${closeTone ? 'text-emerald-50' : 'text-slate-600 dark:text-slate-300'}`} data-testid="track-age">
            {detailParts.join(' · ')}
          </div>
        )}
      </div>
      {showMap && (
        <TrackingMap
          data={{
            rider: t.rider || null,
            customer: t.customer || null,
            route: t.route || null,
            customerLabel: 'You',
            riderLabel: 'Delivery'
          }}
          isFullScreen={mapFull}
          onFullScreenChange={setMapFull}
          fullScreenTitle={t.headline || 'Follow your delivery'}
          fullScreenFooter={(hasDialableDriver || mapsUrl) ? renderFooterControls(true) : undefined}
          etaMinutes={t.etaMinutes}
          distanceM={t.distanceM}
          statusDetail={detailParts.join(' · ')}
          fresh={Boolean(t.rider?.fresh)}
          onFail={() => setMapFailed(true)}
        />
      )}
      {t.phase === 'rider_not_sharing' && <p className="text-xs text-slate-600 dark:text-slate-300" data-testid="track-waiting">The map appears here as soon as the delivery person shares their live location.</p>}
      {(hasDialableDriver || mapsUrl) && renderFooterControls(false)}
    </div>
  );
}
