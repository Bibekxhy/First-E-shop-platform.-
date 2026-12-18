import React, { useEffect, useMemo, useState } from 'react';
import { MapPin, Crosshair, Pencil, Trash2, Navigation } from 'lucide-react';
import type { DeliveryPin } from '../types/store';

interface DeliveryPinCardProps {
  pin?: DeliveryPin | null;
  place?: string;
  pinBusy?: boolean;
  pinError?: string;
  compact?: boolean;
  onPickOnMap: () => void;
  onUseGps: () => void;
  onRemove?: () => void;
}

// Lightweight in-memory reverse-geocode cache so re-opening modals avoids duplicate Photon requests
const reverseCache = new Map<string, string>();

const TILE_Z = 17;
const TILE_SIZE = 256;

function computeSlippyTiles(lat: number, lng: number) {
  const n = Math.pow(2, TILE_Z);
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const xFloat = ((lng + 180) / 360) * n;
  const latRad = (clampedLat * Math.PI) / 180;
  const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const tileX = Math.floor(xFloat);
  const tileY = Math.floor(yFloat);
  const fracX = xFloat - tileX;
  const fracY = yFloat - tileY;

  const tiles: { key: string; url: string; col: number; row: number }[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const tx = ((tileX + dx) % n + n) % n;
      const ty = Math.max(0, Math.min(n - 1, tileY + dy));
      tiles.push({
        key: `${TILE_Z}-${tx}-${ty}`,
        url: `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${TILE_Z}/${ty}/${tx}`,
        col: dx + 1,
        row: dy + 1
      });
    }
  }
  return { tiles, offsetX: (1 + fracX) * TILE_SIZE, offsetY: (1 + fracY) * TILE_SIZE };
}

export default function DeliveryPinCard({
  pin,
  place,
  pinBusy = false,
  pinError = '',
  compact = false,
  onPickOnMap,
  onUseGps,
  onRemove
}: DeliveryPinCardProps) {
  const [resolvedArea, setResolvedArea] = useState('');
  const [tileFailed, setTileFailed] = useState(false);

  const hasValidPin = Boolean(pin && Number.isFinite(pin.lat) && Number.isFinite(pin.lng));
  const cacheKey = hasValidPin ? `${pin!.lat.toFixed(4)},${pin!.lng.toFixed(4)}` : '';

  useEffect(() => {
    setTileFailed(false);
    if (!hasValidPin || !cacheKey) {
      setResolvedArea('');
      return;
    }
    const cached = reverseCache.get(cacheKey);
    if (cached) {
      setResolvedArea(cached);
      return;
    }
    const ctrl = new AbortController();
    fetch(
      `https://photon.komoot.io/reverse?lon=${encodeURIComponent(pin!.lng.toFixed(6))}&lat=${encodeURIComponent(pin!.lat.toFixed(6))}&limit=1`,
      { signal: ctrl.signal }
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        const p = json?.features?.[0]?.properties;
        if (!p) return;
        const primary = String(p.name || p.street || p.locality || p.district || p.city || '').trim();
        const secondary = [p.street !== primary ? p.street : '', p.district, p.city]
          .map((x) => String(x || '').trim())
          .filter((x, i, arr) => Boolean(x) && x !== primary && arr.indexOf(x) === i)
          .slice(0, 2)
          .join(', ');
        const label = secondary ? `${primary}, ${secondary}` : primary;
        if (label) {
          reverseCache.set(cacheKey, label);
          setResolvedArea(label);
        }
      })
      .catch(() => {
        /* offline or aborted: fall back cleanly to coordinates / landmark */
      });
    return () => ctrl.abort();
  }, [hasValidPin, cacheKey, pin]);

  const slippy = useMemo(
    () => (hasValidPin ? computeSlippyTiles(pin!.lat, pin!.lng) : null),
    [hasValidPin, pin?.lat, pin?.lng]
  );

  const accuracyM =
    pin?.accuracy && Number.isFinite(pin.accuracy) && pin.accuracy > 0 ? Math.round(pin.accuracy) : null;
  const cleanPlace = String(place || '').trim();

  if (hasValidPin && slippy) {
    return (
      <div
        className="w-full text-left rounded-xl border border-emerald-200/90 dark:border-emerald-800/70 bg-white dark:bg-slate-900 overflow-hidden shadow-xs"
        data-testid="share-pin-block"
      >
        {/* Interactive Mini-Map Preview Strip */}
        <button
          type="button"
          onClick={onPickOnMap}
          aria-label="Adjust delivery pin on map"
          data-testid="pick-pin-map"
          className={`relative w-full ${compact ? 'h-20' : 'h-24'} overflow-hidden bg-slate-100 dark:bg-slate-800 block cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500`}
        >
          {!tileFailed ? (
            <div
              className="absolute left-1/2 top-1/2 pointer-events-none select-none"
              style={{
                width: TILE_SIZE * 3,
                height: TILE_SIZE * 3,
                transform: `translate(${-slippy.offsetX}px, ${-slippy.offsetY}px)`
              }}
              aria-hidden="true"
            >
              {slippy.tiles.map((t) => (
                <img
                  key={t.key}
                  src={t.url}
                  alt=""
                  width={TILE_SIZE}
                  height={TILE_SIZE}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={() => setTileFailed(true)}
                  className="absolute block max-w-none"
                  style={{ left: t.col * TILE_SIZE, top: t.row * TILE_SIZE, width: TILE_SIZE, height: TILE_SIZE }}
                />
              ))}
            </div>
          ) : (
            <div
              className="absolute inset-0 bg-gradient-to-br from-emerald-50 via-sky-50 to-slate-100 dark:from-slate-800 dark:via-slate-800 dark:to-slate-900"
              aria-hidden="true"
            />
          )}

          {/* Soft vignette for legible top/bottom edge contrast */}
          <div
            className="absolute inset-0 bg-gradient-to-t from-slate-950/35 via-transparent to-transparent pointer-events-none"
            aria-hidden="true"
          />

          {/* Centered live drop pin marker */}
          <div
            className="absolute inset-0 flex items-center justify-center pointer-events-none"
            aria-hidden="true"
          >
            <div className="relative flex flex-col items-center -translate-y-2.5 group-hover:-translate-y-3.5 transition-transform duration-200">
              <div className="w-7 h-7 rounded-full bg-rose-600 text-white border-[2.5px] border-white shadow-md flex items-center justify-center">
                <MapPin size={14} />
              </div>
              <div className="w-2 h-1 rounded-full bg-slate-950/45 mt-0.5 blur-[0.5px]" />
            </div>
          </div>

          {/* Corner Adjust affordance */}
          <span className="absolute right-2 bottom-2 px-2.5 py-1 rounded-lg bg-white/95 dark:bg-slate-900/95 text-slate-800 dark:text-slate-100 border border-slate-200/90 dark:border-slate-700 shadow text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap group-hover:bg-sky-50 dark:group-hover:bg-slate-800 transition-colors">
            <Pencil size={11} className="text-sky-600 dark:text-sky-400" aria-hidden="true" />
            <span>Adjust on Map</span>
          </span>
        </button>

        {/* Readable Address + Quick Actions Bar */}
        <div className="px-3 py-2.5 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
                <p className="text-xs font-bold text-slate-900 dark:text-white truncate" data-testid="pin-card-area">
                  {resolvedArea || 'Exact delivery pin saved'}
                </p>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5 truncate">
                {cleanPlace ? `${cleanPlace} · ` : ''}
                {pin!.lat.toFixed(5)}, {pin!.lng.toFixed(5)}
                {accuracyM && accuracyM <= 200 ? ` · ±${accuracyM}m` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onUseGps}
                disabled={pinBusy}
                data-testid="share-pin"
                className="min-h-[34px] px-2.5 rounded-lg bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/50 dark:hover:bg-sky-900/60 border border-sky-200/80 dark:border-sky-800 text-sky-700 dark:text-sky-300 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <Crosshair size={12} className="shrink-0" aria-hidden="true" />
                <span>{pinBusy ? 'Locating…' : 'Refresh GPS'}</span>
              </button>
              <button
                type="button"
                onClick={onPickOnMap}
                className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              >
                <MapPin size={12} className="shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span>Move Pin</span>
              </button>
            </div>
            {onRemove && (
              <button
                type="button"
                onClick={onRemove}
                aria-label="Remove saved delivery pin"
                className="min-h-[34px] px-2 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors"
              >
                <Trash2 size={12} aria-hidden="true" />
                <span>Remove</span>
              </button>
            )}
          </div>
          {pinError && (
            <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400" role="alert">
              {pinError}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className="w-full text-left rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/45 p-3 space-y-2.5"
      data-testid="share-pin-block"
    >
      <div className="flex items-start gap-2.5">
        <div className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0 mt-0.5">
          <Navigation size={15} aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-bold text-slate-900 dark:text-white">
            Pin your exact delivery spot
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
            Optional · helps the delivery rider find your exact gate or chowk without extra phone calls.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onPickOnMap}
          data-testid="pick-pin-map"
          className="w-full min-h-[40px] py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 text-xs font-bold cursor-pointer active:scale-[0.98] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
        >
          <MapPin size={14} className="shrink-0 text-emerald-400 dark:text-emerald-600" aria-hidden="true" />
          <span>Pick on Map</span>
        </button>
        <button
          type="button"
          onClick={onUseGps}
          disabled={pinBusy}
          data-testid="share-pin"
          className="w-full min-h-[40px] py-2 px-3 rounded-xl border border-sky-300 dark:border-sky-800 bg-sky-50 hover:bg-sky-100/80 dark:bg-sky-950/45 dark:hover:bg-sky-900/60 text-sky-700 dark:text-sky-300 text-xs font-bold cursor-pointer active:scale-[0.98] inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
        >
          <Crosshair size={14} className="shrink-0" aria-hidden="true" />
          <span>{pinBusy ? 'Locating…' : 'Use my GPS'}</span>
        </button>
      </div>

      {pinError && (
        <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400" role="alert">
          {pinError}
        </p>
      )}
    </div>
  );
}
