import { askForLocationButton } from '../utils/locationNeeded';
import React, { useEffect, useState } from 'react';
import { MapPin } from 'lucide-react';
import { getClientSessionToken } from '../utils/authSessionToken';
import { acquireWakeLock, releaseWakeLock } from '../utils/wakeLock';

// The customer shares their live position for ONE of their own orders so the delivery person finds the exact door.
// One tap and one confirm: it keeps sharing until the order is marked delivered (or cancelled), or the customer taps Stop.
// The sharing lives outside this box, so closing and opening the bag does not stop it or ask again.
// A website cannot track in the background: the browser page has to stay open.
const ONE_DAY_MINUTES = 1440;
const STORE_KEY = 'np_share_loc_v1';

type Entry = { watch: number; lastSent: number };
const active = new Map<string, Entry>();
const notes = new Map<string, string>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
const readWanted = (): Set<string> => { try { return new Set<string>(JSON.parse(localStorage.getItem(STORE_KEY) || '[]')); } catch { return new Set<string>(); } };
const wanted = readWanted(); // orders the customer chose to share, remembered across a page refresh
const persist = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify([...wanted])); } catch { /* storage blocked: sharing still works for this visit */ } };
const authHeaders = (json: boolean): Record<string, string> => {
  const tok = getClientSessionToken();
  return { ...(json ? { 'Content-Type': 'application/json' } : {}), ...(tok ? { Authorization: `Bearer ${tok}` } : {}) };
};

function stopShare(orderId: string, tell: boolean, note = '', extraIds: string[] = []) {
  const allIds = Array.from(new Set([orderId, ...extraIds].filter(Boolean)));
  for (const id of allIds) {
    const e = active.get(id);
    if (e) { try { navigator.geolocation.clearWatch(e.watch); } catch { /* ignore */ } active.delete(id); }
    wanted.delete(id);
    notes.set(id, note);
    if (tell) void fetch(`/api/orders/${encodeURIComponent(id)}/share-location`, { method: 'DELETE', credentials: 'include', headers: authHeaders(false) }).catch(() => undefined);
  }
  if (active.size === 0) releaseWakeLock('customer-live-location');
  persist();
  emit();
}

async function sendPosition(orderId: string, targetIds: string[], p: GeolocationPosition) {
  const e = active.get(orderId);
  if (!e) return;
  const now = Date.now();
  if (now - e.lastSent < 8000) return;
  e.lastSent = now;
  const ids = Array.from(new Set([orderId, ...targetIds].filter(Boolean)));
  const payload = JSON.stringify({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, minutes: ONE_DAY_MINUTES });
  let anyAlive = false;
  let lastStatus = 0;
  await Promise.all(
    ids.map(async (id) => {
      try {
        const r = await fetch(`/api/orders/${encodeURIComponent(id)}/share-location`, {
          method: 'POST', credentials: 'include', headers: authHeaders(true),
          body: payload,
        });
        lastStatus = r.status;
        if (r.status !== 409 && r.status !== 401 && r.status !== 404) anyAlive = true;
      } catch {
        anyAlive = true; // offline: keep sharing so the next position retries
      }
    })
  );
  // Only stop automatically if NO order in the batch accepted the update (all finished or signed out)
  if (!anyAlive) {
    if (lastStatus === 409) stopShare(orderId, false, 'Your order is finished, so sharing ended.', ids);
    else if (lastStatus === 401 || lastStatus === 404) stopShare(orderId, false, 'Sharing stopped.', ids);
  }
}

function startShare(orderId: string, targetIds: string[] = [orderId]) {
  const ids = Array.from(new Set([orderId, ...targetIds].filter(Boolean)));
  if (ids.some((id) => active.has(id))) return;
  for (const id of ids) notes.set(id, '');
  if (!('geolocation' in navigator)) {
    for (const id of ids) notes.set(id, 'This browser cannot share location.');
    emit();
    return;
  }
  const entry: Entry = { watch: -1, lastSent: 0 };
  entry.watch = navigator.geolocation.watchPosition(
    (p) => void sendPosition(orderId, ids, p),
    (err) => {
      if (err.code === 1) { askForLocationButton(); stopShare(orderId, false, 'Location is blocked. Allow it in your browser settings, then try again.', ids); }
      else { for (const id of ids) notes.set(id, 'Waiting for your location…'); emit(); }
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
  );
  for (const id of ids) {
    active.set(id, entry);
    wanted.add(id);
  }
  acquireWakeLock('customer-live-location');
  persist();
  emit();
}

export default function ShareMyLocation({ orderId, orderIds }: { orderId: string; orderIds?: string[] }) {
  const [, tick] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const targetIdsKey = (orderIds && orderIds.length ? orderIds : [orderId]).filter(Boolean).join(',');
  const targetIds = Array.from(new Set(targetIdsKey.split(',').filter(Boolean)));
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    listeners.add(f);
    // opened again after a refresh: carry on sharing if the customer had chosen to (no question asked again)
    if (targetIds.some((id) => wanted.has(id)) && !targetIds.some((id) => active.has(id))) {
      startShare(orderId, targetIds);
    }
    return () => { listeners.delete(f); };
  }, [orderId, targetIdsKey]);
  const sharing = targetIds.some((id) => active.has(id));
  const msg = notes.get(orderId) || targetIds.map((id) => notes.get(id)).find(Boolean) || '';
  const stop = (tell: boolean) => stopShare(orderId, tell, '', targetIds);
  // the delivery person may be waiting for this customer's location: ask the shop every 10 seconds while this order box is open
  const [asked, setAsked] = useState('');
  const [askedBy, setAskedBy] = useState('');
  useEffect(() => {
    let dead = false;
    const look = async () => {
      try {
        const tok = getClientSessionToken();
        const responses = await Promise.all(
          targetIds.map(async (id) => {
            try {
              const r = await fetch(`/api/orders/${encodeURIComponent(id)}/location-ask`, { credentials: 'include', headers: tok ? { Authorization: `Bearer ${tok}` } : {} });
              return await r.json().catch(() => null);
            } catch {
              return null;
            }
          })
        );
        const hit = responses.find((j) => j?.ok && j.asked);
        if (!dead && responses.some((j) => j?.ok)) {
          setAsked(hit ? '1' : '');
          setAskedBy(hit ? String(hit.by || '') : '');
        }
      } catch { /* offline: try again next time */ }
    };
    void look();
    const t = window.setInterval(look, 10000);
    return () => { dead = true; window.clearInterval(t); };
  }, [targetIdsKey]);
  return (
    <div className={`p-2.5 rounded-lg border space-y-2 ${asked && !sharing ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-400 ring-2 ring-amber-300' : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60'}`} data-testid="share-my-location">
      {asked && !sharing && <p className="text-xs font-bold text-amber-900 dark:text-amber-200" role="alert" data-testid="location-asked">{askedBy ? `${askedBy} is` : 'Your delivery person is'} asking for your live location. Tap Share to help them find your door.</p>}
        <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-200"><MapPin size={13} /> {sharing ? 'Sharing your location · until your order is delivered' : 'Help the delivery person find you'}</div>
        {sharing ? (
          <button type="button" onClick={() => stop(true)} className="min-h-[36px] px-3 rounded-lg bg-white dark:bg-slate-800 border border-emerald-300 text-xs font-bold text-emerald-800 dark:text-emerald-200" data-testid="share-stop">Stop</button>
        ) : (
          <button type="button" onClick={() => setConfirm((v) => !v)} className="min-h-[36px] px-3 rounded-lg bg-emerald-600 text-white text-xs font-bold" data-testid="share-start">Share live location</button>
        )}
      </div>
      {confirm && !sharing && (
        <div className="space-y-2" role="group" aria-label="Confirm sharing your location" data-testid="share-confirm">
          <p className="text-xs font-semibold text-emerald-900 dark:text-emerald-100">Share your live location with the delivery person? It stops by itself when your order is delivered, or when you tap Stop.</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => { setConfirm(false); startShare(orderId, targetIds); }} className="min-h-[40px] px-4 rounded-lg bg-emerald-600 text-white text-xs font-bold" data-testid="share-confirm-yes">Yes, share</button>
            <button type="button" onClick={() => setConfirm(false)} className="min-h-[40px] px-4 rounded-lg bg-white dark:bg-slate-800 border border-emerald-300 text-xs font-semibold text-emerald-900 dark:text-emerald-100" data-testid="share-confirm-no">Not now</button>
          </div>
        </div>
      )}
      <p className="text-[11px] text-slate-600 dark:text-slate-300">Only the shop&apos;s delivery staff see it, only for this order, and only until your order is delivered or you stop. Keep this page open while sharing.</p>
      {msg && <p className="text-[11px] font-semibold text-rose-700" role="status">{msg}</p>}
    </div>
  );
}
