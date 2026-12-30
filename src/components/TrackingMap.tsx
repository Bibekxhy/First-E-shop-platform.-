import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, LocateFixed, Layers, Plus, Minus, Navigation } from 'lucide-react';

// Live delivery map built on MapLibre GL + OpenFreeMap vector tiles + Esri World Imagery satellite toggle.
// Features: smooth rider gliding animation with heading arrow, GPS accuracy rings, live road route line,
// street/satellite toggle (vital for Nepal landmarks & rooftops), auto-fit bounds, and fullscreen mode.
const ML_VERSION = '4.7.1';
const ML_JS = `https://cdn.jsdelivr.net/npm/maplibre-gl@${ML_VERSION}/dist/maplibre-gl.js`;
const ML_CSS = `https://cdn.jsdelivr.net/npm/maplibre-gl@${ML_VERSION}/dist/maplibre-gl.css`;
export const STREET_STYLE_URL = 'https://tiles.openfreemap.org/styles/bright';
export const SATELLITE_TILE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
export const SATELLITE_ROADS_TILE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}';
export const SATELLITE_LABELS_TILE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';

const HYBRID_SATELLITE_LAYER_IDS = ['satellite-layer', 'satellite-roads-layer', 'satellite-labels-layer'] as const;

/** Attaches Esri World Imagery + crisp transparent road & place labels (Hybrid Satellite) without fetching tiles until enabled. */
export function attachHybridSatelliteLayers(m: any): void {
  m.addSource('satellite-imagery', {
    type: 'raster',
    tiles: [SATELLITE_TILE_URL],
    tileSize: 256,
    maxzoom: 19,
    attribution: 'Imagery © Esri'
  });
  m.addSource('satellite-roads', {
    type: 'raster',
    tiles: [SATELLITE_ROADS_TILE_URL],
    tileSize: 256,
    maxzoom: 19
  });
  m.addSource('satellite-labels', {
    type: 'raster',
    tiles: [SATELLITE_LABELS_TILE_URL],
    tileSize: 256,
    maxzoom: 19
  });
  m.addLayer({
    id: 'satellite-layer',
    type: 'raster',
    source: 'satellite-imagery',
    layout: { visibility: 'none' },
    paint: {
      'raster-opacity': 1,
      'raster-contrast': 0.06,
      'raster-saturation': 0.08
    }
  });
  m.addLayer({
    id: 'satellite-roads-layer',
    type: 'raster',
    source: 'satellite-roads',
    layout: { visibility: 'none' },
    paint: { 'raster-opacity': 0.92 }
  });
  m.addLayer({
    id: 'satellite-labels-layer',
    type: 'raster',
    source: 'satellite-labels',
    layout: { visibility: 'none' },
    paint: { 'raster-opacity': 0.98 }
  });
}

export function setHybridSatelliteVisible(m: any, visible: boolean): void {
  const vis = visible ? 'visible' : 'none';
  for (const id of HYBRID_SATELLITE_LAYER_IDS) {
    if (m.getLayer(id)) {
      try {
        m.setLayoutProperty(id, 'visibility', vis);
      } catch {
        /* ignore */
      }
    }
  }
}

let loading: Promise<any> | null = null;
export function loadMapLibre(): Promise<any> {
  const w = window as any;
  if (w.maplibregl) return Promise.resolve(w.maplibregl);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    if (!document.querySelector('link[data-maplibre]')) {
      const l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = ML_CSS;
      l.setAttribute('data-maplibre', '1');
      document.head.appendChild(l);
    }
    const s = document.createElement('script');
    s.src = ML_JS;
    s.async = true;
    s.onload = () => (w.maplibregl ? resolve(w.maplibregl) : reject(new Error('map engine missing')));
    s.onerror = () => {
      loading = null;
      reject(new Error('map engine blocked'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export type TrackPoint = { lat: number; lng: number };
export type MapTracking = {
  rider: (TrackPoint & { accuracy?: number; ageSeconds?: number; fresh?: boolean }) | null;
  customer: (TrackPoint & { accuracy?: number; source?: string; ageSeconds?: number | null }) | null;
  route: { points: [number, number][] } | null;
  customerLabel?: string;
  riderLabel?: string;
};

/** Builds a GeoJSON polygon approximating a circle of `radiusM` meters around (lat, lng). */
function circlePolygon(lat: number, lng: number, radiusM: number, steps = 36): [number, number][] {
  const r = Math.min(400, Math.max(8, radiusM));
  const latRad = (lat * Math.PI) / 180;
  const dLat = r / 111320;
  const dLng = r / (111320 * Math.max(0.2, Math.cos(latRad)));
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    ring.push([lng + Math.cos(a) * dLng, lat + Math.sin(a) * dLat]);
  }
  return ring;
}

/** Compass bearing in degrees (0 = North, 90 = East) from point A to point B. */
function bearingDeg(a: TrackPoint, b: TrackPoint): number {
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function approxMeters(a: TrackPoint, b: TrackPoint): number {
  const dLat = (b.lat - a.lat) * 110540;
  const dLng = (b.lng - a.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

const markerEl = (kind: 'rider' | 'customer', label: string) => {
  const el = document.createElement('div');
  el.style.cssText = 'display:flex;flex-direction:column;align-items:center;pointer-events:none;';

  const wrap = document.createElement('div');
  wrap.style.cssText = 'position:relative;display:flex;align-items:center;justify-content:center;';

  if (kind === 'rider') {
    const arrow = document.createElement('div');
    arrow.dataset.heading = '1';
    arrow.style.cssText =
      'position:absolute;width:44px;height:44px;display:flex;align-items:flex-start;justify-content:center;opacity:0;transition:transform 280ms ease-out, opacity 200ms ease;';
    const tip = document.createElement('div');
    tip.style.cssText =
      'width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:8px solid #1d4ed8;filter:drop-shadow(0 1px 1px rgba(255,255,255,.95));margin-top:-4px;';
    arrow.appendChild(tip);
    wrap.appendChild(arrow);
  }

  const dot = document.createElement('div');
  dot.style.cssText =
    kind === 'rider'
      ? 'width:34px;height:34px;border-radius:50%;background:#1d4ed8;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;color:#fff;'
      : 'width:28px;height:28px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#dc2626;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.4);';
  if (kind === 'rider') {
    dot.textContent = '🚚';
    dot.style.fontSize = '16px';
  }
  wrap.appendChild(dot);

  const tag = document.createElement('div');
  tag.dataset.tag = '1';
  tag.textContent = label;
  tag.style.cssText =
    'margin-top:4px;padding:1px 7px;border-radius:8px;background:#fff;color:#0f172a;font:700 11px system-ui,sans-serif;box-shadow:0 1px 4px rgba(0,0,0,.35);white-space:nowrap;';
  el.append(wrap, tag);
  return el;
};

function formatDistanceRemaining(distanceM?: number | null): string | null {
  if (distanceM == null || !Number.isFinite(distanceM) || distanceM < 0) return null;
  if (distanceM < 1000) return `${Math.max(10, Math.round(distanceM / 10) * 10)} m`;
  return `${(distanceM / 1000).toFixed(distanceM < 10000 ? 1 : 0)} km`;
}

export default function TrackingMap({
  data,
  onFail,
  tall,
  isFullScreen,
  onFullScreenChange,
  fullScreenTitle,
  fullScreenFooter,
  etaMinutes,
  distanceM,
  statusDetail,
  fresh
}: {
  data: MapTracking;
  onFail?: () => void;
  tall?: boolean;
  isFullScreen?: boolean;
  onFullScreenChange?: (full: boolean) => void;
  fullScreenTitle?: string;
  fullScreenFooter?: React.ReactNode;
  etaMinutes?: number | null;
  distanceM?: number | null;
  statusDetail?: string;
  fresh?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<any>(null);
  const riderM = useRef<any>(null);
  const riderElRef = useRef<HTMLDivElement | null>(null);
  const riderPosRef = useRef<TrackPoint | null>(null);
  const riderAnimRef = useRef<number | null>(null);
  const custM = useRef<any>(null);
  const custElRef = useRef<HTMLDivElement | null>(null);
  const fitted = useRef(false);
  const followingRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [internalFull, setInternalFull] = useState(false);
  const [satellite, setSatellite] = useState(false);
  const [following, setFollowing] = useState(false);
  const [zoomState, setZoomState] = useState<{ canIn: boolean; canOut: boolean }>({ canIn: true, canOut: true });
  const full = isFullScreen ?? internalFull;
  const setFull = (next: boolean | ((v: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(full) : next;
    if (onFullScreenChange) onFullScreenChange(resolved);
    else setInternalFull(resolved);
  };
  useEffect(() => {
    followingRef.current = following;
  }, [following]);

  useEffect(() => {
    let dead = false;
    loadMapLibre()
      .then((ml) => {
        if (dead || !box.current) return;
        try {
          const m = new ml.Map({
            container: box.current,
            style: STREET_STYLE_URL,
            center: [85.324, 27.7172],
            zoom: 12,
            minZoom: 2,
            maxZoom: 19,
            maxPitch: 0,
            pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
            attributionControl: { compact: true },
            cooperativeGestures: false
          });
          const syncZoomBounds = () => {
            const z = m.getZoom();
            const minZ = typeof m.getMinZoom === 'function' ? m.getMinZoom() : 2;
            const maxZ = typeof m.getMaxZoom === 'function' ? m.getMaxZoom() : 19;
            setZoomState({ canIn: z < maxZ - 0.05, canOut: z > minZ + 0.05 });
          };
          m.on('zoomend', syncZoomBounds);
          m.on('dragstart', () => {
            if (followingRef.current) setFollowing(false);
          });
          m.on('load', () => {
            syncZoomBounds();
            // Optional Hybrid Satellite imagery + road/place labels overlay (zero extra requests until tapped)
            attachHybridSatelliteLayers(m);

            // GPS accuracy halos (drawn below the route line)
            m.addSource('accuracy-rings', {
              type: 'geojson',
              data: { type: 'FeatureCollection', features: [] }
            });
            m.addLayer({
              id: 'accuracy-fill',
              type: 'fill',
              source: 'accuracy-rings',
              paint: {
                'fill-color': ['match', ['get', 'kind'], 'rider', '#2563eb', '#dc2626'],
                'fill-opacity': 0.14
              }
            });
            m.addLayer({
              id: 'accuracy-stroke',
              type: 'line',
              source: 'accuracy-rings',
              paint: {
                'line-color': ['match', ['get', 'kind'], 'rider', '#2563eb', '#dc2626'],
                'line-width': 1.5,
                'line-opacity': 0.45
              }
            });

            // Live delivery road route with soft pulsing aura + flowing directional dashes
            m.addSource('route', {
              type: 'geojson',
              data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } }
            });
            m.addLayer({
              id: 'route-glow',
              type: 'line',
              source: 'route',
              layout: { 'line-cap': 'round', 'line-join': 'round' },
              paint: { 'line-color': '#38bdf8', 'line-width': 13, 'line-opacity': 0.24, 'line-blur': 4 }
            });
            m.addLayer({
              id: 'route-casing',
              type: 'line',
              source: 'route',
              layout: { 'line-cap': 'round', 'line-join': 'round' },
              paint: { 'line-color': '#ffffff', 'line-width': 9 }
            });
            m.addLayer({
              id: 'route-line',
              type: 'line',
              source: 'route',
              layout: { 'line-cap': 'round', 'line-join': 'round' },
              paint: { 'line-color': '#1d4ed8', 'line-width': 5 }
            });
            m.addLayer({
              id: 'route-pulse-dash',
              type: 'line',
              source: 'route',
              layout: { 'line-cap': 'butt', 'line-join': 'round' },
              paint: {
                'line-color': '#bae6fd',
                'line-width': 2.5,
                'line-opacity': 0.85,
                'line-dasharray': [0, 4, 3]
              }
            });
            map.current = m;
            setReady(true);
          });
          m.on('error', (e: any) => {
            if (!map.current && e?.error && !dead) onFail?.();
          });
        } catch {
          onFail?.();
        }
      })
      .catch(() => {
        if (!dead) onFail?.();
      });
    return () => {
      dead = true;
      if (riderAnimRef.current !== null) cancelAnimationFrame(riderAnimRef.current);
      try {
        map.current?.remove();
      } catch {
        /* already gone */
      }
      map.current = null;
      riderM.current = custM.current = null;
      riderElRef.current = custElRef.current = null;
      riderPosRef.current = null;
      fitted.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Toggle Hybrid Satellite (imagery + crisp road/place labels) cleanly without reloading the map
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    setHybridSatelliteVisible(m, satellite);
  }, [ready, satellite]);

  const handleZoom = (delta: 1 | -1) => {
    const m = map.current;
    if (!m) return;
    const reducedMotion =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const opts = { duration: reducedMotion ? 0 : 240 };
    if (delta > 0) m.zoomIn(opts);
    else m.zoomOut(opts);
  };

  const fit = (force: boolean) => {
    const m = map.current;
    const ml = (window as any).maplibregl;
    if (!m || !ml) return;
    if (fitted.current && !force) return;
    const pts: [number, number][] = [];
    if (data.rider) pts.push([data.rider.lng, data.rider.lat]);
    if (data.customer) pts.push([data.customer.lng, data.customer.lat]);
    if (!pts.length) return;
    fitted.current = true;
    if (pts.length === 1) {
      m.easeTo({ center: pts[0], zoom: 16, duration: 600 });
      return;
    }
    const b = new ml.LngLatBounds(pts[0], pts[0]);
    pts.forEach((p) => b.extend(p));
    m.fitBounds(b, { padding: { top: 64, bottom: 52, left: 52, right: 52 }, maxZoom: 17, duration: 700 });
  };

  useEffect(() => {
    const m = map.current;
    const ml = (window as any).maplibregl;
    if (!ready || !m || !ml) return;

    // 1. Update road route polyline
    const src = m.getSource('route');
    src?.setData({
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'LineString',
        coordinates: data.route ? data.route.points.map((p) => [p[1], p[0]]) : []
      }
    });

    // 2. Update GPS accuracy halos when uncertainty > 15m
    const ringFeatures: any[] = [];
    if (data.customer && (data.customer.accuracy ?? 0) > 15) {
      ringFeatures.push({
        type: 'Feature',
        properties: { kind: 'customer' },
        geometry: {
          type: 'Polygon',
          coordinates: [circlePolygon(data.customer.lat, data.customer.lng, data.customer.accuracy!)]
        }
      });
    }
    if (data.rider && (data.rider.accuracy ?? 0) > 15) {
      ringFeatures.push({
        type: 'Feature',
        properties: { kind: 'rider' },
        geometry: {
          type: 'Polygon',
          coordinates: [circlePolygon(data.rider.lat, data.rider.lng, data.rider.accuracy!)]
        }
      });
    }
    m.getSource('accuracy-rings')?.setData({ type: 'FeatureCollection', features: ringFeatures });

    // 3. Update customer marker
    const custLabel = data.customerLabel || 'Customer';
    if (data.customer) {
      if (!custM.current) {
        const el = markerEl('customer', custLabel);
        custElRef.current = el;
        custM.current = new ml.Marker({ element: el, anchor: 'bottom' })
          .setLngLat([data.customer.lng, data.customer.lat])
          .addTo(m);
      } else {
        custM.current.setLngLat([data.customer.lng, data.customer.lat]);
        const tag = custElRef.current?.querySelector('[data-tag]');
        if (tag && tag.textContent !== custLabel) tag.textContent = custLabel;
      }
    } else if (custM.current) {
      custM.current.remove();
      custM.current = null;
      custElRef.current = null;
    }

    // 4. Update rider marker with smooth gliding interpolation & heading arrow
    const riderLabel = data.riderLabel || 'Delivery';
    if (data.rider) {
      const target: TrackPoint = { lat: data.rider.lat, lng: data.rider.lng };
      if (!riderM.current) {
        const el = markerEl('rider', riderLabel);
        riderElRef.current = el;
        riderPosRef.current = target;
        riderM.current = new ml.Marker({ element: el, anchor: 'center' })
          .setLngLat([target.lng, target.lat])
          .addTo(m);
      } else {
        const tag = riderElRef.current?.querySelector('[data-tag]');
        if (tag && tag.textContent !== riderLabel) tag.textContent = riderLabel;

        const prev = riderPosRef.current;
        const moved = prev ? approxMeters(prev, target) : 0;
        const reducedMotion =
          typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

        if (prev && moved >= 4) {
          const arrow = riderElRef.current?.querySelector('[data-heading]') as HTMLElement | null;
          if (arrow) {
            arrow.style.transform = `rotate(${Math.round(bearingDeg(prev, target))}deg)`;
            arrow.style.opacity = '1';
          }
        }

        if (riderAnimRef.current !== null) {
          cancelAnimationFrame(riderAnimRef.current);
          riderAnimRef.current = null;
        }

        if (prev && moved >= 2 && moved <= 1500 && !reducedMotion) {
          const start = performance.now();
          const dur = 850;
          const from = { ...prev };
          const step = (now: number) => {
            const t = Math.min(1, (now - start) / dur);
            const ease = 1 - Math.pow(1 - t, 3);
            const curLat = from.lat + (target.lat - from.lat) * ease;
            const curLng = from.lng + (target.lng - from.lng) * ease;
            riderPosRef.current = { lat: curLat, lng: curLng };
            riderM.current?.setLngLat([curLng, curLat]);
            if (t < 1) {
              riderAnimRef.current = requestAnimationFrame(step);
            } else {
              riderAnimRef.current = null;
            }
          };
          riderAnimRef.current = requestAnimationFrame(step);
        } else {
          riderPosRef.current = target;
          riderM.current.setLngLat([target.lng, target.lat]);
        }
      }
      if (followingRef.current) {
        const reducedMotion =
          typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        m.easeTo({
          center: [target.lng, target.lat],
          zoom: Math.max(m.getZoom(), 16),
          duration: reducedMotion ? 0 : 700
        });
      }
    } else if (riderM.current) {
      if (riderAnimRef.current !== null) {
        cancelAnimationFrame(riderAnimRef.current);
        riderAnimRef.current = null;
      }
      riderM.current.remove();
      riderM.current = null;
      riderElRef.current = null;
      riderPosRef.current = null;
      if (followingRef.current) setFollowing(false);
    }

    if (!followingRef.current) fit(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, data]);

  // Smooth pulsing glow + flowing directional dashes along the live delivery route
  const hasRoute = Boolean(data.route && data.route.points.length >= 2);
  useEffect(() => {
    const m = map.current;
    if (!ready || !m || !hasRoute) return;
    if (!m.getLayer('route-glow') || !m.getLayer('route-pulse-dash')) return;

    const reducedMotion =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      try {
        m.setPaintProperty('route-glow', 'line-opacity', 0.22);
        m.setPaintProperty('route-glow', 'line-width', 13);
        m.setPaintProperty('route-pulse-dash', 'line-opacity', 0);
      } catch {
        /* ignore */
      }
      return;
    }

    const dashFrames: number[][] = [
      [0, 4, 3],
      [0.5, 4, 2.5],
      [1, 4, 2],
      [1.5, 4, 1.5],
      [2, 4, 1],
      [2.5, 4, 0.5],
      [3, 4, 0],
      [0, 0.5, 3, 3.5],
      [0, 1, 3, 3],
      [0, 1.5, 3, 2.5],
      [0, 2, 3, 2],
      [0, 2.5, 3, 1.5],
      [0, 3, 3, 1],
      [0, 3.5, 3, 0.5]
    ];

    let rafId: number | null = null;
    let lastPaint = 0;
    let stepIdx = 0;

    const tick = (ts: number) => {
      rafId = requestAnimationFrame(tick);
      if (document.visibilityState === 'hidden') return;
      if (ts - lastPaint < 55) return;
      lastPaint = ts;

      const curMap = map.current;
      if (!curMap || !curMap.getLayer('route-glow') || !curMap.getLayer('route-pulse-dash')) return;

      // Gentle ~1.8s breathing pulse on the outer route aura
      const wave = (Math.sin(ts / 300) + 1) / 2;
      stepIdx = (stepIdx + 1) % dashFrames.length;

      try {
        curMap.setPaintProperty('route-glow', 'line-width', 11 + wave * 7);
        curMap.setPaintProperty('route-glow', 'line-opacity', 0.14 + wave * 0.28);
        curMap.setPaintProperty('route-pulse-dash', 'line-opacity', 0.65 + wave * 0.25);
        curMap.setPaintProperty('route-pulse-dash', 'line-dasharray', dashFrames[stepIdx]);
      } catch {
        /* map style transitioning */
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [ready, hasRoute]);

  useEffect(() => {
    const id = window.setTimeout(() => map.current?.resize(), 80);
    return () => window.clearTimeout(id);
  }, [full]);

  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (onFullScreenChange) onFullScreenChange(false);
        else setInternalFull(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [full, onFullScreenChange]);

  const toggleFollow = () => {
    if (!data.rider) return;
    const next = !following;
    setFollowing(next);
    if (next && map.current) {
      const reducedMotion =
        typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      map.current.easeTo({
        center: [data.rider.lng, data.rider.lat],
        zoom: Math.max(map.current.getZoom(), 16.5),
        duration: reducedMotion ? 0 : 550
      });
    }
  };

  const distanceText = formatDistanceRemaining(distanceM);
  const etaText =
    etaMinutes != null && Number.isFinite(etaMinutes)
      ? etaMinutes <= 1
        ? '~1 min'
        : `~${Math.round(etaMinutes)} min`
      : null;
  const hudMetaParts = [distanceText, etaText, statusDetail].filter(Boolean);

  return (
    <div
      role={full ? 'dialog' : undefined}
      aria-modal={full ? true : undefined}
      aria-label={full ? 'Live delivery map' : undefined}
      className={full ? 'fixed inset-0 z-[400] bg-white dark:bg-slate-900 flex flex-col' : 'relative'}
      data-testid="track-map"
    >
      {full && (
        <div
          className="shrink-0 px-3 py-2.5 bg-white/95 dark:bg-slate-900/95 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 z-20"
          data-testid="track-map-fullscreen-hud"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              {fresh && (
                <span
                  className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0"
                  aria-hidden="true"
                />
              )}
              <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                {fullScreenTitle || 'Live Delivery Route'}
              </span>
            </div>
            {hudMetaParts.length > 0 && (
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums truncate mt-0.5">
                {hudMetaParts.join(' · ')}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setFull(false)}
            className="min-h-[36px] px-3 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            aria-label="Exit full screen map"
            data-testid="track-map-exit-full"
          >
            <Minimize2 size={14} />
            <span>Exit Full Screen</span>
          </button>
        </div>
      )}
      <div className={full ? 'relative flex-1 min-h-0' : 'relative'}>
        <div
          ref={box}
          className={
            full
              ? 'w-full h-full'
              : `w-full ${tall ? 'h-72' : 'h-64'} rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800`
          }
          role="img"
          aria-label="Live delivery map"
        />
        <div className="absolute left-2 top-2 flex flex-wrap items-center gap-1.5 z-10 max-w-[calc(100%-60px)]">
          <button
            type="button"
            onClick={() => setFull((v) => !v)}
            className="min-h-[40px] min-w-[40px] rounded-lg bg-white/95 dark:bg-slate-900/95 text-slate-800 dark:text-slate-100 shadow border border-slate-300 dark:border-slate-700 flex items-center justify-center cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            aria-label={full ? 'Close big map' : 'Open big map'}
            title={full ? 'Exit full screen' : 'Full screen map'}
            data-testid="track-map-full"
          >
            {full ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
          </button>
          <button
            type="button"
            onClick={() => {
              setFollowing(false);
              fit(true);
            }}
            className="min-h-[40px] min-w-[40px] rounded-lg bg-white/95 dark:bg-slate-900/95 text-slate-800 dark:text-slate-100 shadow border border-slate-300 dark:border-slate-700 flex items-center justify-center cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            aria-label="Show both places"
            title="Center map on rider and customer"
            data-testid="track-map-fit"
          >
            <LocateFixed size={17} />
          </button>
          {data.rider && (
            <button
              type="button"
              onClick={toggleFollow}
              aria-pressed={following}
              className={`min-h-[40px] px-2.5 rounded-lg shadow border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                following
                  ? 'bg-sky-600 text-white border-sky-700 hover:bg-sky-700'
                  : 'bg-white/95 dark:bg-slate-900/95 text-slate-800 dark:text-slate-100 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
              aria-label={following ? 'Stop following rider camera' : 'Auto-follow rider on map'}
              title={following ? 'Following rider live' : 'Auto-follow rider'}
              data-testid="track-map-follow"
            >
              <Navigation size={14} className={following ? 'fill-current' : ''} />
              <span>{following ? 'Following' : 'Follow'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setSatellite((v) => !v)}
            aria-pressed={satellite}
            className={`min-h-[40px] px-2.5 rounded-lg shadow border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
              satellite
                ? 'bg-slate-900 text-white border-slate-800 dark:bg-white dark:text-slate-900 dark:border-slate-200'
                : 'bg-white/95 dark:bg-slate-900/95 text-slate-800 dark:text-slate-100 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
            aria-label={satellite ? 'Switch to street map' : 'Switch to satellite imagery'}
            title={satellite ? 'Switch to Street map' : 'Switch to Satellite view'}
            data-testid="track-map-layer"
          >
            <Layers size={15} />
            <span>{satellite ? 'Street' : 'Satellite'}</span>
          </button>
        </div>
        <div
          className="absolute right-2 top-2 flex flex-col rounded-lg overflow-hidden shadow border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 divide-y divide-slate-200 dark:divide-slate-700 z-10"
          role="group"
          aria-label="Map zoom controls"
        >
          <button
            type="button"
            onClick={() => handleZoom(1)}
            disabled={!ready || !zoomState.canIn}
            className="min-h-[40px] min-w-[40px] text-slate-800 dark:text-slate-100 flex items-center justify-center cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 active:bg-slate-100 dark:active:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500"
            aria-label="Zoom in"
            title="Zoom in"
            data-testid="track-map-zoom-in"
          >
            <Plus size={18} strokeWidth={2.25} />
          </button>
          <button
            type="button"
            onClick={() => handleZoom(-1)}
            disabled={!ready || !zoomState.canOut}
            className="min-h-[40px] min-w-[40px] text-slate-800 dark:text-slate-100 flex items-center justify-center cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 active:bg-slate-100 dark:active:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500"
            aria-label="Zoom out"
            title="Zoom out"
            data-testid="track-map-zoom-out"
          >
            <Minus size={18} strokeWidth={2.25} />
          </button>
        </div>
      </div>
      {full && fullScreenFooter && (
        <div
          className="shrink-0 px-3 py-2.5 bg-white/95 dark:bg-slate-900/95 border-t border-slate-200 dark:border-slate-800 z-20"
          data-testid="track-map-fullscreen-footer"
        >
          {fullScreenFooter}
        </div>
      )}
    </div>
  );
}
