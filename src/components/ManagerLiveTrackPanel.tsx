import React, { useEffect, useState } from 'react';
import { Navigation, Radio, Square, ExternalLink, MapPin, Maximize2, Minimize2 } from 'lucide-react';
import TrackingMap from './TrackingMap';
import { getClientSessionToken } from '../utils/authSessionToken';
import { mapsDirectionsUrl } from '../utils/dispatchLinks';
import { askForLocationButton } from '../utils/locationNeeded';
import { acquireWakeLock, releaseWakeLock, isWakeLockActive, subscribeWakeLock } from '../utils/wakeLock';

interface StaffOrderRef {
  id: string;
  status: string;
  district?: string;
  municipality?: string;
  wardNo?: string;
  place?: string;
  pin?: { lat: number; lng: number; accuracy?: number };
}

type StaffTracking = {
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

// Module-level rider broadcast state so closing/reopening the order modal keeps live GPS sharing active.
type RiderBroadcastEntry = { watch: number; lastSent: number };
const activeBroadcasts = new Map<string, RiderBroadcastEntry>();
const broadcastNotes = new Map<string, string>();
const broadcastListeners = new Set<() => void>();
const notifyBroadcast = () => broadcastListeners.forEach((fn) => fn());

const authHeaders = (json: boolean): Record<string, string> => {
  const tok = getClientSessionToken();
  return {
    ...(json ? { 'Content-Type': 'application/json' } : {}),
    ...(tok ? { Authorization: `Bearer ${tok}` } : {})
  };
};

async function sendRiderPosition(leadId: string, targetIds: string[], pos: GeolocationPosition, senderName: string) {
  const entry = activeBroadcasts.get(leadId);
  if (!entry) return;
  const now = Date.now();
  if (now - entry.lastSent < 6000) return;
  entry.lastSent = now;
  const ids = Array.from(new Set([leadId, ...targetIds].filter(Boolean)));
  const body = JSON.stringify({
    lat: pos.coords.latitude,
    lng: pos.coords.longitude,
    accuracy: pos.coords.accuracy,
    minutes: 180,
    by: senderName || 'Delivery'
  });
  let anyAlive = false;
  let lastStatus = 0;
  await Promise.all(
    ids.map(async (id) => {
      try {
        const r = await fetch(`/api/v1/integration/orders/${encodeURIComponent(id)}/track`, {
          method: 'POST',
          credentials: 'include',
          headers: authHeaders(true),
          body
        });
        lastStatus = r.status;
        if (r.status !== 409 && r.status !== 401 && r.status !== 404) anyAlive = true;
      } catch {
        anyAlive = true;
      }
    })
  );
  if (!anyAlive) {
    stopRiderBroadcast(leadId, ids, false, lastStatus === 409 ? 'Order is no longer out for delivery.' : 'Location sharing stopped.');
  }
}

function stopRiderBroadcast(leadId: string, targetIds: string[], notifyServer: boolean, note = '') {
  const ids = Array.from(new Set([leadId, ...targetIds].filter(Boolean)));
  for (const id of ids) {
    const entry = activeBroadcasts.get(id);
    if (entry) {
      try {
        navigator.geolocation.clearWatch(entry.watch);
      } catch {
        /* ignore */
      }
      activeBroadcasts.delete(id);
    }
    broadcastNotes.set(id, note);
    if (notifyServer) {
      void fetch(`/api/v1/integration/orders/${encodeURIComponent(id)}/track`, {
        method: 'DELETE',
        credentials: 'include',
        headers: authHeaders(false)
      }).catch(() => undefined);
    }
  }
  if (activeBroadcasts.size === 0) releaseWakeLock('manager-rider-gps');
  notifyBroadcast();
}

function startRiderBroadcast(leadId: string, targetIds: string[], senderName: string) {
  const ids = Array.from(new Set([leadId, ...targetIds].filter(Boolean)));
  if (ids.some((id) => activeBroadcasts.has(id))) return;
  for (const id of ids) broadcastNotes.set(id, '');
  if (!('geolocation' in navigator)) {
    for (const id of ids) broadcastNotes.set(id, 'This browser cannot share GPS location.');
    notifyBroadcast();
    return;
  }
  const entry: RiderBroadcastEntry = { watch: -1, lastSent: 0 };
  entry.watch = navigator.geolocation.watchPosition(
    (pos) => void sendRiderPosition(leadId, ids, pos, senderName),
    (err) => {
      if (err.code === 1) {
        askForLocationButton();
        stopRiderBroadcast(leadId, ids, false, 'Location is blocked in browser settings. Enable it and try again.');
      } else {
        for (const id of ids) broadcastNotes.set(id, 'Waiting for GPS signal…');
        notifyBroadcast();
      }
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
  );
  for (const id of ids) activeBroadcasts.set(id, entry);
  acquireWakeLock('manager-rider-gps');
  notifyBroadcast();
}

const POLL_MS = 4000;

export default function ManagerLiveTrackPanel({
  order,
  orderIds,
  senderName = 'Delivery'
}: {
  order: StaffOrderRef;
  orderIds?: string[];
  senderName?: string;
}) {
  const [tracking, setTracking] = useState<StaffTracking | null>(null);
  const [mapFailed, setMapFailed] = useState(false);
  const [mapFull, setMapFull] = useState(false);
  const [, bump] = useState(0);

  const idsKey = (orderIds && orderIds.length ? orderIds : [order.id]).filter(Boolean).join(',');
  const ids = Array.from(new Set(idsKey.split(',').filter(Boolean)));
  const isOutForDelivery = order.status === 'out_for_delivery';
  const isClosed = ['completed', 'cancelled', 'rejected', 'returned'].includes(order.status);

  useEffect(() => {
    const fn = () => bump((n) => n + 1);
    broadcastListeners.add(fn);
    const unsubWake = subscribeWakeLock(fn);
    return () => {
      broadcastListeners.delete(fn);
      unsubWake();
    };
  }, []);

  useEffect(() => {
    if (isClosed) return;
    const idSet = new Set(idsKey.split(',').filter(Boolean));
    idSet.add(order.id);
    let dead = false;
    let timer: number | undefined;
    let inFlight = false;
    let queued = false;
    const poll = async () => {
      if (dead) return;
      if (inFlight) {
        queued = true;
        return;
      }
      inFlight = true;
      window.clearTimeout(timer);
      try {
        if (document.visibilityState !== 'hidden') {
          const r = await fetch(`/api/v1/integration/orders/${encodeURIComponent(order.id)}/tracking`, {
            credentials: 'include',
            cache: 'no-store',
            headers: authHeaders(false)
          });
          const j = (await r.json().catch(() => null)) as StaffTracking | null;
          if (!dead && r.ok && j?.ok) setTracking(j);
        }
      } catch {
        /* retry next tick */
      } finally {
        inFlight = false;
      }
      if (!dead) {
        if (queued) {
          queued = false;
          timer = window.setTimeout(poll, 250);
        } else {
          timer = window.setTimeout(poll, POLL_MS);
        }
      }
    };
    const onSseTracking = (ev: Event) => {
      const detail = (ev as CustomEvent<{ orderId?: string }>).detail;
      if (!detail?.orderId || idSet.has(String(detail.orderId))) {
        void poll();
      }
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') void poll();
    };
    window.addEventListener('np-tracking-updated', onSseTracking);
    document.addEventListener('visibilitychange', onVis);
    void poll();
    return () => {
      dead = true;
      window.clearTimeout(timer);
      window.removeEventListener('np-tracking-updated', onSseTracking);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [order.id, idsKey, isClosed]);

  if (isClosed) return null;

  const broadcasting = ids.some((id) => activeBroadcasts.has(id));
  const note = broadcastNotes.get(order.id) || ids.map((id) => broadcastNotes.get(id)).find(Boolean) || '';
  const customerSpot = tracking?.customer || (order.pin ? { lat: order.pin.lat, lng: order.pin.lng, accuracy: order.pin.accuracy, source: 'pinned' as const, ageSeconds: null } : null);
  const riderSpot = tracking?.rider?.fresh ? tracking.rider : null;
  const hasAnyPoint = Boolean(customerSpot || riderSpot);

  const navUrl = customerSpot
    ? `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${customerSpot.lat},${customerSpot.lng}`
    : mapsDirectionsUrl(order);

  const customerSourceText = !customerSpot
    ? 'Written address only'
    : customerSpot.source === 'live'
    ? `Customer live GPS${customerSpot.ageSeconds != null ? ` · ${customerSpot.ageSeconds < 10 ? 'just now' : `${customerSpot.ageSeconds}s ago`}` : ''}${customerSpot.accuracy ? ` · ±${Math.round(customerSpot.accuracy)}m` : ''}`
    : customerSpot.source === 'last_seen'
    ? `Customer last shared${customerSpot.ageSeconds != null ? ` · ${Math.max(1, Math.round(customerSpot.ageSeconds / 60))}m ago` : ''}`
    : 'Customer pinned location';

  return (
    <div
      className="p-3.5 rounded-xl border border-sky-200/90 dark:border-sky-800/70 bg-sky-50/55 dark:bg-sky-950/25 space-y-2.5"
      data-testid="manager-live-track"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
            <MapPin size={14} className="text-sky-600 dark:text-sky-400 shrink-0" />
            <span>Live Delivery Map</span>
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
            {tracking?.headline && isOutForDelivery ? `${tracking.headline} · ` : ''}
            {customerSourceText}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isOutForDelivery && (
            broadcasting ? (
              <button
                type="button"
                onClick={() => stopRiderBroadcast(order.id, ids, true)}
                data-testid="manager-share-stop"
                className="min-h-[36px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Square size={12} className="fill-current" />
                <span>Stop Sharing</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => startRiderBroadcast(order.id, ids, senderName)}
                data-testid="manager-share-start"
                className="min-h-[36px] px-3 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Radio size={13} />
                <span>Share Live GPS</span>
              </button>
            )
          )}
          {hasAnyPoint && !mapFailed && (
            <button
              type="button"
              onClick={() => setMapFull((v) => !v)}
              aria-pressed={mapFull}
              aria-label={mapFull ? 'Exit full screen map' : 'View live delivery route in full screen'}
              data-testid="manager-map-full"
              className="min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            >
              {mapFull ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              <span>{mapFull ? 'Exit' : 'Full Screen'}</span>
            </button>
          )}
          <a
            href={navUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[36px] px-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
          >
            <Navigation size={12} className="text-sky-600 dark:text-sky-400" />
            <span>Directions</span>
            <ExternalLink size={11} className="opacity-65" />
          </a>
        </div>
      </div>

      {hasAnyPoint && !mapFailed ? (
        <TrackingMap
          data={{
            rider: riderSpot,
            customer: customerSpot,
            route: tracking?.route || null,
            customerLabel: customerSpot?.source === 'live' ? 'Customer (Live)' : 'Customer',
            riderLabel: broadcasting ? 'You (Live)' : 'Rider'
          }}
          isFullScreen={mapFull}
          onFullScreenChange={setMapFull}
          fullScreenTitle={tracking?.headline && isOutForDelivery ? tracking.headline : 'Live Delivery Map'}
          etaMinutes={tracking?.etaMinutes}
          distanceM={tracking?.distanceM}
          statusDetail={customerSourceText}
          fresh={Boolean(riderSpot?.fresh)}
          onFail={() => setMapFailed(true)}
        />
      ) : (
        <p className="text-xs text-slate-600 dark:text-slate-300">
          {mapFailed
            ? 'Map preview unavailable on this device. Tap Directions to open Google Maps.'
            : 'No GPS pin shared by this customer yet. Tap Directions to route using their written address, or tap Share Live GPS once out for delivery.'}
        </p>
      )}

      {broadcasting && (
        <p className="text-[11px] font-medium text-sky-800 dark:text-sky-300">
          Broadcasting your live location to the customer ·{' '}
          {isWakeLockActive() ? 'Screen awake lock active' : 'Keep this browser tab open while delivering'}
        </p>
      )}
      {note && (
        <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400" role="status">
          {note}
        </p>
      )}
    </div>
  );
}
