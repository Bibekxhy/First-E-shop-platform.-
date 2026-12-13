import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, LocateFixed } from 'lucide-react';

// The delivery map: a real vector map (MapLibre + free OpenFreeMap data), loaded only when a map is shown.
// ONE line on it: the road from the delivery person to the customer. Two labelled markers: the customer and the delivery person.
// If the map engine cannot load (blocked network, no WebGL), `onFail` is called and the page shows its plain text instead.
const ML_VERSION = '4.7.1';
const ML_JS = `https://cdn.jsdelivr.net/npm/maplibre-gl@${ML_VERSION}/dist/maplibre-gl.js`;
const ML_CSS = `https://cdn.jsdelivr.net/npm/maplibre-gl@${ML_VERSION}/dist/maplibre-gl.css`;
const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

let loading: Promise<any> | null = null;
export function loadMapLibre(): Promise<any> {
  const w = window as any;
  if (w.maplibregl) return Promise.resolve(w.maplibregl);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    if (!document.querySelector('link[data-maplibre]')) {
      const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = ML_CSS; l.setAttribute('data-maplibre', '1'); document.head.appendChild(l);
    }
    const s = document.createElement('script'); s.src = ML_JS; s.async = true;
    s.onload = () => (w.maplibregl ? resolve(w.maplibregl) : reject(new Error('map engine missing')));
    s.onerror = () => { loading = null; reject(new Error('map engine blocked')); };
    document.head.appendChild(s);
  });
  return loading;
}

export type TrackPoint = { lat: number; lng: number };
export type MapTracking = {
  rider: (TrackPoint & { accuracy?: number }) | null;
  customer: (TrackPoint & { source?: string }) | null;
  route: { points: [number, number][] } | null;
  customerLabel?: string;
  riderLabel?: string;
};

const markerEl = (kind: 'rider' | 'customer', label: string) => {
  const el = document.createElement('div');
  el.style.cssText = 'display:flex;flex-direction:column;align-items:center;pointer-events:none;';
  const dot = document.createElement('div');
  dot.style.cssText = kind === 'rider'
    ? 'width:34px;height:34px;border-radius:50%;background:#1d4ed8;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;font-size:17px;'
    : 'width:30px;height:30px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#dc2626;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.4);';
  if (kind === 'rider') dot.textContent = '🚚';
  const tag = document.createElement('div');
  tag.textContent = label;
  tag.style.cssText = 'margin-top:4px;padding:1px 7px;border-radius:9px;background:#fff;color:#111827;font:700 11px system-ui,sans-serif;box-shadow:0 1px 4px rgba(0,0,0,.35);white-space:nowrap;';
  el.append(dot, tag);
  return el;
};

export default function TrackingMap({ data, onFail, tall }: { data: MapTracking; onFail?: () => void; tall?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const riderM = useRef<any>(null);
  const custM = useRef<any>(null);
  const fitted = useRef(false);
  const [ready, setReady] = useState(false);
  const [full, setFull] = useState(false);

  useEffect(() => {
    let dead = false;
    loadMapLibre().then((ml) => {
      if (dead || !box.current) return;
      try {
        const m = new ml.Map({ container: box.current, style: STYLE_URL, center: [87.28, 26.66], zoom: 12, attributionControl: { compact: true }, cooperativeGestures: false });
        m.addControl(new ml.NavigationControl({ showCompass: false }), 'top-right');
        m.on('load', () => {
          m.addSource('route', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } } });
          m.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 9 } });
          m.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#1d4ed8', 'line-width': 5 } });
          map.current = m; setReady(true);
        });
        m.on('error', (e: any) => { if (!map.current && e?.error && !dead) { onFail?.(); } });
      } catch { onFail?.(); }
    }).catch(() => { if (!dead) onFail?.(); });
    return () => { dead = true; try { map.current?.remove(); } catch { /* already gone */ } map.current = null; riderM.current = custM.current = null; fitted.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fit = (force: boolean) => {
    const m = map.current; const ml = (window as any).maplibregl;
    if (!m || !ml) return;
    if (fitted.current && !force) return;
    const pts: [number, number][] = [];
    if (data.rider) pts.push([data.rider.lng, data.rider.lat]);
    if (data.customer) pts.push([data.customer.lng, data.customer.lat]);
    if (!pts.length) return;
    fitted.current = true;
    if (pts.length === 1) { m.easeTo({ center: pts[0], zoom: 16, duration: 600 }); return; }
    const b = new ml.LngLatBounds(pts[0], pts[0]); pts.forEach((p) => b.extend(p));
    m.fitBounds(b, { padding: { top: 60, bottom: 50, left: 50, right: 50 }, maxZoom: 17, duration: 700 });
  };

  useEffect(() => {
    const m = map.current; const ml = (window as any).maplibregl;
    if (!ready || !m || !ml) return;
    const src = m.getSource('route');
    src?.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: data.route ? data.route.points.map((p) => [p[1], p[0]]) : [] } });
    if (data.customer) {
      if (!custM.current) custM.current = new ml.Marker({ element: markerEl('customer', data.customerLabel || 'You'), anchor: 'bottom' }).setLngLat([data.customer.lng, data.customer.lat]).addTo(m);
      else custM.current.setLngLat([data.customer.lng, data.customer.lat]);
    } else if (custM.current) { custM.current.remove(); custM.current = null; }
    if (data.rider) {
      if (!riderM.current) riderM.current = new ml.Marker({ element: markerEl('rider', data.riderLabel || 'Delivery'), anchor: 'center' }).setLngLat([data.rider.lng, data.rider.lat]).addTo(m);
      else riderM.current.setLngLat([data.rider.lng, data.rider.lat]);
    } else if (riderM.current) { riderM.current.remove(); riderM.current = null; }
    fit(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, data]);

  useEffect(() => { const id = window.setTimeout(() => map.current?.resize(), 80); return () => window.clearTimeout(id); }, [full]);

  return (
    <div className={full ? 'fixed inset-0 z-[400] bg-white dark:bg-slate-900' : 'relative'} data-testid="track-map">
      <div ref={box} className={full ? 'w-full h-full' : `w-full ${tall ? 'h-72' : 'h-64'} rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100`} role="img" aria-label="Map of your delivery" />
      <div className="absolute left-2 top-2 flex gap-2">
        <button type="button" onClick={() => setFull((v) => !v)} className="min-h-[40px] min-w-[40px] rounded-lg bg-white/95 text-slate-800 shadow border border-slate-300 flex items-center justify-center" aria-label={full ? 'Close big map' : 'Open big map'} data-testid="track-map-full">{full ? <Minimize2 size={18} /> : <Maximize2 size={18} />}</button>
        <button type="button" onClick={() => fit(true)} className="min-h-[40px] min-w-[40px] rounded-lg bg-white/95 text-slate-800 shadow border border-slate-300 flex items-center justify-center" aria-label="Show both places" data-testid="track-map-fit"><LocateFixed size={18} /></button>
      </div>
    </div>
  );
}
