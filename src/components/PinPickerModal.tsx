import React, { useEffect, useRef, useState } from 'react';
import { X, MapPin, Crosshair, Layers, Check, Plus, Minus, Search, Loader2 } from 'lucide-react';
import {
  loadMapLibre,
  STREET_STYLE_URL,
  attachHybridSatelliteLayers,
  setHybridSatelliteVisible
} from './TrackingMap';
import { askForLocationButton } from '../utils/locationNeeded';

interface PlaceHit {
  id: string;
  title: string;
  subtitle: string;
  lat: number;
  lng: number;
}

const NEPAL_BBOX = '80.0,26.3,88.2,30.5';

const QUICK_LANDMARK_CUES = ['Main gate', '2nd floor', 'Near chowk', 'Call at gate'];

function formatPhotonFeature(f: any, idx: number): PlaceHit | null {
  const coords = f?.geometry?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const p = f?.properties || {};
  const primary = String(p.name || p.street || p.locality || p.district || p.city || '').trim();
  const secondaryParts = [p.street !== primary ? p.street : '', p.district, p.city, p.county, p.state]
    .map((x) => String(x || '').trim())
    .filter((x, i, arr) => Boolean(x) && x !== primary && arr.indexOf(x) === i);
  if (!primary && secondaryParts.length === 0) return null;
  return {
    id: `${lat.toFixed(5)}-${lng.toFixed(5)}-${idx}`,
    title: primary || secondaryParts[0],
    subtitle: secondaryParts.slice(0, 3).join(', '),
    lat,
    lng
  };
}

interface PinPickerModalProps {
  open: boolean;
  initialPin?: { lat: number; lng: number } | null;
  initialPlace?: string;
  district?: string;
  onSave: (
    pin: { lat: number; lng: number; accuracy: number; at: string },
    landmarkNote?: string
  ) => Promise<{ ok: boolean; error?: string } | void>;
  onClose: () => void;
}

// Helpful default starting centers across Nepal so customers don't start halfway across the globe
const NEPAL_CITY_CENTERS: Record<string, [number, number]> = {
  kathmandu: [85.324, 27.7172],
  lalitpur: [85.3247, 27.6644],
  bhaktapur: [85.4298, 27.671],
  kaski: [83.9856, 28.2096],
  sunsari: [87.2747, 26.6646],
  morang: [87.2718, 26.4525],
  jhapa: [87.9896, 26.6442],
  chitwan: [84.4333, 27.6833],
  rupandehi: [83.4484, 27.7006],
  parsa: [84.8808, 27.0104],
  dhanusha: [85.9263, 26.7288],
  banke: [81.6167, 28.05],
  kailali: [80.5908, 28.6941],
  makwanpur: [85.0322, 27.4287],
  kavrepalanchok: [85.5419, 27.6253]
};

function defaultCenterFor(district?: string): [number, number] {
  const key = String(district || '').trim().toLowerCase();
  if (key && NEPAL_CITY_CENTERS[key]) return NEPAL_CITY_CENTERS[key];
  return [85.324, 27.7172]; // Kathmandu default
}

export default function PinPickerModal({
  open,
  initialPin,
  initialPlace,
  district,
  onSave,
  onClose
}: PinPickerModalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState('');
  const [satellite, setSatellite] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [zoomState, setZoomState] = useState<{ canIn: boolean; canOut: boolean }>({ canIn: true, canOut: true });
  const [center, setCenter] = useState<{ lat: number; lng: number }>(() => {
    if (initialPin && Number.isFinite(initialPin.lat) && Number.isFinite(initialPin.lng)) {
      return { lat: initialPin.lat, lng: initialPin.lng };
    }
    const [lng, lat] = defaultCenterFor(district);
    return { lat, lng };
  });
  const [gpsBusy, setGpsBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchHits, setSearchHits] = useState<PlaceHit[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [resolvedPlace, setResolvedPlace] = useState('');
  const [resolvingPlace, setResolvingPlace] = useState(false);
  const [landmarkNote, setLandmarkNote] = useState(String(initialPlace || '').trim());
  const reverseAbortRef = useRef<AbortController | null>(null);
  const reverseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (open) {
      setLandmarkNote(String(initialPlace || '').trim());
      setSearchQuery('');
      setSearchHits([]);
      setSearchOpen(false);
    }
  }, [open, initialPlace]);

  const scheduleReverseGeocode = (lat: number, lng: number) => {
    if (reverseTimerRef.current !== null) window.clearTimeout(reverseTimerRef.current);
    setResolvingPlace(true);
    reverseTimerRef.current = window.setTimeout(async () => {
      reverseAbortRef.current?.abort();
      const ctrl = new AbortController();
      reverseAbortRef.current = ctrl;
      try {
        const res = await fetch(
          `https://photon.komoot.io/reverse?lon=${encodeURIComponent(lng.toFixed(6))}&lat=${encodeURIComponent(lat.toFixed(6))}&limit=1`,
          { signal: ctrl.signal }
        );
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        const hit = formatPhotonFeature(json?.features?.[0], 0);
        if (hit) {
          setResolvedPlace(hit.subtitle ? `${hit.title}, ${hit.subtitle}` : hit.title);
        }
      } catch {
        /* offline or aborted: keep coordinates visible */
      } finally {
        if (!ctrl.signal.aborted) setResolvingPlace(false);
      }
    }, 450);
  };

  useEffect(() => {
    if (!open) return;
    let dead = false;
    setMapError('');
    setErrorMsg('');
    setReady(false);
    setDragging(false);

    const startLngLat: [number, number] =
      initialPin && Number.isFinite(initialPin.lat) && Number.isFinite(initialPin.lng)
        ? [initialPin.lng, initialPin.lat]
        : defaultCenterFor(district);
    const startZoom = initialPin ? 16 : 13;
    setCenter({ lat: startLngLat[1], lng: startLngLat[0] });

    loadMapLibre()
      .then((ml) => {
        if (dead || !containerRef.current) return;
        const m = new ml.Map({
          container: containerRef.current,
          style: STREET_STYLE_URL,
          center: startLngLat,
          zoom: startZoom,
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
        m.on('movestart', () => {
          setDragging(true);
          setSearchOpen(false);
        });
        m.on('load', () => {
          syncZoomBounds();
          attachHybridSatelliteLayers(m);
          mapRef.current = m;
          setReady(true);
          scheduleReverseGeocode(startLngLat[1], startLngLat[0]);
        });
        m.on('move', () => {
          const c = m.getCenter();
          if (c) setCenter({ lat: Math.round(c.lat * 1e6) / 1e6, lng: Math.round(c.lng * 1e6) / 1e6 });
        });
        m.on('moveend', () => {
          setDragging(false);
          const c = m.getCenter();
          if (c) scheduleReverseGeocode(c.lat, c.lng);
        });
        m.on('click', (ev: any) => {
          setSearchOpen(false);
          if (ev?.lngLat) {
            m.easeTo({ center: [ev.lngLat.lng, ev.lngLat.lat], duration: 300 });
          }
        });
        m.on('error', (e: any) => {
          if (!mapRef.current && e?.error && !dead) {
            setMapError('Could not load the map right now. You can still use GPS location sharing.');
          }
        });
      })
      .catch(() => {
        if (!dead) setMapError('Could not load the map right now. You can still use GPS location sharing.');
      });

    return () => {
      dead = true;
      if (reverseTimerRef.current !== null) window.clearTimeout(reverseTimerRef.current);
      reverseAbortRef.current?.abort();
      try {
        mapRef.current?.remove();
      } catch {
        /* ignore */
      }
      mapRef.current = null;
    };
  }, [open, initialPin?.lat, initialPin?.lng, district]);

  // Debounced Nepal landmark & chowk search via Photon OpenStreetMap API
  useEffect(() => {
    if (!open) return;
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSearchHits([]);
      setSearchBusy(false);
      return;
    }
    const ctrl = new AbortController();
    setSearchBusy(true);
    const timer = window.setTimeout(async () => {
      try {
        const url =
          `https://photon.komoot.io/api?q=${encodeURIComponent(q)}` +
          `&limit=5&bbox=${NEPAL_BBOX}&lat=${encodeURIComponent(center.lat.toFixed(4))}&lon=${encodeURIComponent(center.lng.toFixed(4))}`;
        const r = await fetch(url, { signal: ctrl.signal });
        const j = r.ok ? await r.json().catch(() => null) : null;
        const hits: PlaceHit[] = Array.isArray(j?.features)
          ? j.features
              .map((f: any, idx: number) => formatPhotonFeature(f, idx))
              .filter((x: PlaceHit | null): x is PlaceHit => Boolean(x))
          : [];
        setSearchHits(hits);
        setSearchOpen(true);
      } catch {
        if (!ctrl.signal.aborted) setSearchHits([]);
      } finally {
        if (!ctrl.signal.aborted) setSearchBusy(false);
      }
    }, 320);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, searchQuery]);

  useEffect(() => {
    const m = mapRef.current;
    if (!ready || !m) return;
    setHybridSatelliteVisible(m, satellite);
  }, [ready, satellite]);

  // Escape key closes the pin picker without dismissing parent modals
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  const zoomMap = (dir: 1 | -1) => {
    const m = mapRef.current;
    if (!m) return;
    const reduced =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const opts = { duration: reduced ? 0 : 240 };
    if (dir > 0) m.zoomIn(opts);
    else m.zoomOut(opts);
  };

  const locateMe = () => {
    setErrorMsg('');
    if (!navigator.geolocation) {
      setErrorMsg('This browser cannot read GPS location.');
      return;
    }
    setGpsBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsBusy(false);
        const lat = Math.round(pos.coords.latitude * 1e6) / 1e6;
        const lng = Math.round(pos.coords.longitude * 1e6) / 1e6;
        setCenter({ lat, lng });
        mapRef.current?.easeTo({ center: [lng, lat], zoom: 17, duration: 550 });
      },
      (err) => {
        setGpsBusy(false);
        if (err.code === 1) askForLocationButton();
        setErrorMsg(
          err.code === 1
            ? 'Location permission is blocked. Drag the map manually to your delivery spot.'
            : 'Could not detect GPS. Drag the map manually to your house or chowk.'
        );
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  };

  const toggleQuickCue = (cue: string) => {
    setLandmarkNote((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return cue;
      if (trimmed.toLowerCase().includes(cue.toLowerCase())) return trimmed;
      const next = `${trimmed}, ${cue}`;
      return next.length <= 160 ? next : trimmed;
    });
  };

  const handleSave = async () => {
    setErrorMsg('');
    setSaving(true);
    try {
      const cleanNote = landmarkNote.trim().slice(0, 160);
      const res = await onSave(
        {
          lat: center.lat,
          lng: center.lng,
          accuracy: 8,
          at: new Date().toISOString()
        },
        cleanNote
      );
      if (res && res.ok === false) {
        setErrorMsg(res.error || 'Could not save this pin. Please try again.');
        setSaving(false);
        return;
      }
      setSaving(false);
      onClose();
    } catch {
      setErrorMsg('Could not save this pin. Please try again.');
      setSaving(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[130] bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Pin your delivery location on map"
      data-testid="pin-picker-modal"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        {/* Full-Bleed Edge-to-Edge Map Viewport */}
        <div className="relative w-full h-[54vh] min-h-[320px] max-h-[480px] bg-slate-100 dark:bg-slate-800 shrink-0">
          {mapError ? (
            <div className="w-full h-full flex items-center justify-center p-6 text-center text-xs text-slate-600 dark:text-slate-300">
              {mapError}
            </div>
          ) : (
            <>
              <div ref={containerRef} className="w-full h-full" />

              {/* Animated Lift & Drop Center Pin */}
              <div
                className="pointer-events-none absolute inset-0 flex items-center justify-center z-10"
                aria-hidden="true"
              >
                <div className="relative flex flex-col items-center">
                  {/* Live micro-hint while dragging */}
                  <div
                    className={`mb-1.5 px-2.5 py-1 rounded-lg bg-slate-900/90 dark:bg-white/95 text-white dark:text-slate-900 text-[11px] font-bold shadow-md whitespace-nowrap transition-all duration-150 ${
                      dragging ? 'opacity-100 -translate-y-2' : 'opacity-0 translate-y-0'
                    }`}
                  >
                    Release to drop pin
                  </div>
                  {/* Pin body + stem with smooth lift physics */}
                  <div
                    className={`flex flex-col items-center transition-transform duration-200 ease-out motion-reduce:transition-none ${
                      dragging ? '-translate-y-7 scale-110' : '-translate-y-4 scale-100'
                    }`}
                  >
                    <div className="w-9 h-9 rounded-full bg-rose-600 text-white border-[3px] border-white shadow-lg flex items-center justify-center">
                      <MapPin size={17} />
                    </div>
                    <div
                      className={`w-0.5 bg-rose-700 rounded-full transition-all duration-200 ${
                        dragging ? 'h-3' : 'h-2'
                      }`}
                    />
                  </div>
                  {/* Ground shadow dot */}
                  <div
                    className={`rounded-full bg-slate-950/45 -mt-3 transition-all duration-200 ${
                      dragging ? 'w-4 h-1.5 opacity-30 blur-[2px]' : 'w-2.5 h-1 opacity-60 blur-[0.5px]'
                    }`}
                  />
                </div>
              </div>

              {/* Floating Top Search Bar + Close Button */}
              <div className="absolute left-3 right-3 top-3 z-30">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1 flex items-center">
                    <Search
                      size={15}
                      className="absolute left-3 text-slate-400 pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setSearchOpen(true);
                      }}
                      onFocus={() => {
                        if (searchHits.length > 0) setSearchOpen(true);
                      }}
                      placeholder="Search chowk, landmark, or tole…"
                      aria-label="Search Nepal landmark or chowk"
                      data-testid="pin-picker-search"
                      className="w-full min-h-[42px] pl-9 pr-9 py-2 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-300/90 dark:border-slate-700 shadow-lg text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                    {searchBusy ? (
                      <Loader2 size={14} className="absolute right-3 text-sky-600 animate-spin" aria-hidden="true" />
                    ) : searchQuery ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setSearchHits([]);
                          setSearchOpen(false);
                        }}
                        aria-label="Clear search"
                        className="absolute right-1.5 w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                      >
                        <X size={14} />
                      </button>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close map pin picker"
                    className="min-w-[42px] min-h-[42px] rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-300/90 dark:border-slate-700 shadow-lg flex items-center justify-center text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                  >
                    <X size={18} />
                  </button>
                </div>

                {searchOpen && searchHits.length > 0 && (
                  <ul
                    role="listbox"
                    aria-label="Search results"
                    className="mt-1.5 rounded-xl bg-white/98 dark:bg-slate-900/98 backdrop-blur-md border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden divide-y divide-slate-100 dark:divide-slate-800 max-h-52 overflow-y-auto"
                  >
                    {searchHits.map((hit) => (
                      <li key={hit.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setSearchOpen(false);
                            setSearchQuery(hit.title);
                            setResolvedPlace(hit.subtitle ? `${hit.title}, ${hit.subtitle}` : hit.title);
                            setCenter({
                              lat: Math.round(hit.lat * 1e6) / 1e6,
                              lng: Math.round(hit.lng * 1e6) / 1e6
                            });
                            mapRef.current?.easeTo({ center: [hit.lng, hit.lat], zoom: 17, duration: 550 });
                          }}
                          className="w-full px-3 py-2.5 text-left hover:bg-sky-50 dark:hover:bg-slate-800 flex items-start gap-2 cursor-pointer transition-colors"
                        >
                          <MapPin size={14} className="text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                          <div className="min-w-0">
                            <span className="block text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {hit.title}
                            </span>
                            {hit.subtitle && (
                              <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {hit.subtitle}
                              </span>
                            )}
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Right-Edge Thumb-Zone Control Stack: Zoom + Satellite + GPS */}
              <div className="absolute right-3 bottom-4 flex flex-col items-end gap-2 z-20">
                <div
                  className="flex flex-col rounded-xl overflow-hidden shadow-lg border border-slate-300/90 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md divide-y divide-slate-200 dark:divide-slate-700"
                  role="group"
                  aria-label="Map zoom controls"
                >
                  <button
                    type="button"
                    onClick={() => zoomMap(1)}
                    disabled={!ready || !zoomState.canIn}
                    aria-label="Zoom in"
                    title="Zoom in"
                    data-testid="pin-picker-zoom-in"
                    className="min-h-[40px] min-w-[40px] text-slate-800 dark:text-slate-100 flex items-center justify-center cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 active:bg-slate-100 dark:active:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500"
                  >
                    <Plus size={18} strokeWidth={2.25} />
                  </button>
                  <button
                    type="button"
                    onClick={() => zoomMap(-1)}
                    disabled={!ready || !zoomState.canOut}
                    aria-label="Zoom out"
                    title="Zoom out"
                    data-testid="pin-picker-zoom-out"
                    className="min-h-[40px] min-w-[40px] text-slate-800 dark:text-slate-100 flex items-center justify-center cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 active:bg-slate-100 dark:active:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500"
                  >
                    <Minus size={18} strokeWidth={2.25} />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setSatellite((v) => !v)}
                  aria-pressed={satellite}
                  aria-label={satellite ? 'Switch to street map' : 'Switch to satellite imagery'}
                  title={satellite ? 'Street map' : 'Satellite view'}
                  className={`min-h-[40px] px-3 rounded-xl border shadow-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                    satellite
                      ? 'bg-slate-900 text-white border-slate-800 dark:bg-white dark:text-slate-900 dark:border-slate-200'
                      : 'bg-white/95 dark:bg-slate-900/95 backdrop-blur-md text-slate-800 dark:text-slate-100 border-slate-300/90 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Layers size={15} />
                  <span>{satellite ? 'Street' : 'Satellite'}</span>
                </button>

                <button
                  type="button"
                  onClick={locateMe}
                  disabled={gpsBusy}
                  aria-label="Snap pin to my current GPS location"
                  className="min-h-[40px] px-3 rounded-xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md text-slate-800 dark:text-slate-100 border border-slate-300/90 dark:border-slate-700 shadow-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
                >
                  <Crosshair size={15} className="text-sky-600 dark:text-sky-400" />
                  <span>{gpsBusy ? 'Locating…' : 'Use GPS'}</span>
                </button>
              </div>
            </>
          )}
        </div>

        {/* Bottom Address & Landmark Confirmation Sheet */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3 bg-white dark:bg-slate-900 overflow-y-auto">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p
                className="text-sm font-bold text-slate-900 dark:text-white truncate"
                data-testid="pin-picker-place"
              >
                {dragging
                  ? 'Move map to adjust pin…'
                  : resolvedPlace || (resolvingPlace ? 'Finding area name…' : 'Selected Delivery Spot')}
              </p>
              <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                {center.lat.toFixed(5)}, {center.lng.toFixed(5)}
              </p>
            </div>
          </div>

          {/* Optional Nepal Gate / Landmark Cue */}
          <div className="space-y-1.5">
            <input
              type="text"
              value={landmarkNote}
              onChange={(e) => setLandmarkNote(e.target.value.slice(0, 160))}
              placeholder="Gate color, floor, or nearby landmark (optional)"
              aria-label="Optional gate or landmark note for delivery rider"
              data-testid="pin-picker-landmark"
              className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK_LANDMARK_CUES.map((cue) => (
                <button
                  key={cue}
                  type="button"
                  onClick={() => toggleQuickCue(cue)}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap transition-colors"
                >
                  + {cue}
                </button>
              ))}
            </div>
          </div>

          {errorMsg && (
            <p className="text-xs font-semibold text-rose-600 dark:text-rose-400" role="alert">
              {errorMsg}
            </p>
          )}

          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || Boolean(mapError)}
              onClick={() => void handleSave()}
              data-testid="pin-picker-save"
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap shadow-xs transition-colors"
            >
              <Check size={15} />
              <span>{saving ? 'Saving pin…' : 'Confirm Delivery Pin'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
