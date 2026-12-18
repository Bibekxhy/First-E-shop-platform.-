import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Upload, Trash2, Loader2, ZoomIn, ZoomOut, RotateCcw, Check, X } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { getClientSessionToken } from '../utils/authSessionToken';
import { isRateLimited, noteRateLimit } from '../utils/rateLimitBackoff';

// The customer's own profile photo (optional). Cropped to 1:1 inside the circular frame, staged locally until saved.
const MAX_BYTES = 10 * 1024 * 1024;
const CROP_EXPORT_SIZE = 512;

type Listener = () => void;
const listeners = new Set<Listener>();
let state: { customer: string; v: number; enabled: boolean | null } = { customer: '', v: 0, enabled: null }; // enabled: null = not known yet
const blobs = new Map<string, string>(); // "<customer>:<version>" -> blob address
const emit = () => listeners.forEach((l) => l());

const staffListeners = new Set<Listener>();
const staffPhotos = new Map<string, Promise<string | null>>();
const staffPhotoVer = new Map<string, number>();
const emitStaff = () => staffListeners.forEach((l) => l());

const revokeLater = (url: string | null | undefined) => {
  if (!url || !url.startsWith('blob:')) return;
  setTimeout(() => {
    try { URL.revokeObjectURL(url); } catch { /* ignore */ }
  }, 5000);
};

export function invalidateStaffPhoto(customerNumber?: string, v?: number) {
  if (!customerNumber) return;
  const prev = staffPhotos.get(customerNumber);
  if (prev) {
    staffPhotos.delete(customerNumber);
    void prev.then(revokeLater).catch(() => {});
  }
  staffPhotoVer.set(customerNumber, typeof v === 'number' && v >= 0 ? v : Date.now());
  emitStaff();
}

if (typeof window !== 'undefined') {
  window.addEventListener('np-profile-photo-updated', (ev: Event) => {
    const detail = (ev as CustomEvent<{ customerNumber?: string; v?: number }>).detail;
    if (detail?.customerNumber) {
      invalidateStaffPhoto(detail.customerNumber, detail.v);
    }
  });
}

const authHeaders = (): Record<string, string> => {
  const h: Record<string, string> = {};
  const t = getClientSessionToken();
  if (t) h.Authorization = `Bearer ${t}`;
  return h;
};

async function refresh(customer: string) {
  if (!customer) {
    state = { customer: '', v: 0, enabled: null };
    emit();
    return;
  }
  if (isRateLimited()) return;
  try {
    const r = await fetch('/api/customers/me/photo-info', {
      headers: authHeaders(),
      credentials: 'include',
      cache: 'no-store'
    });
    if (r.status === 429) {
      noteRateLimit(r);
      return;
    }
    if (!r.ok) return;
    const d = await r.json();
    state = { customer, v: Number(d.v) || 0, enabled: d.enabled !== false };
    emit();
  } catch {
    /* offline: keep what is shown */
  }
}

async function loadBlob(customer: string, v: number): Promise<string> {
  const key = `${customer}:${v}`;
  const have = blobs.get(key);
  if (have) return have;
  if (isRateLimited()) throw new Error('rate limited');
  const r = await fetch(`/api/customers/me/photo?v=${v}`, {
    headers: authHeaders(),
    credentials: 'include'
  });
  if (r.status === 429) {
    noteRateLimit(r);
    throw new Error('rate limited');
  }
  if (!r.ok) throw new Error('no photo');
  const url = URL.createObjectURL(await r.blob());
  for (const [k, oldUrl] of blobs.entries()) {
    if (k.startsWith(`${customer}:`) && k !== key) {
      blobs.delete(k);
      revokeLater(oldUrl);
    }
  }
  blobs.set(key, url);
  return url;
}

/** the signed-in customer's photo address (null when there is none), kept up to date */
export function useMyPhoto(): string | null {
  const { currentCustomer } = useStore();
  const num = currentCustomer?.customerNumber || '';
  const [, tick] = useState(0);
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  useEffect(() => {
    if (num && state.customer !== num) void refresh(num);
    if (!num && state.customer) void refresh('');
  }, [num]);
  const v = state.customer === num ? state.v : 0;
  useEffect(() => {
    let live = true;
    if (!num || !v) {
      setSrc(null);
      return;
    }
    loadBlob(num, v)
      .then((u) => {
        if (live) setSrc(u);
      })
      .catch(() => {
        if (live) setSrc(null);
      });
    return () => {
      live = false;
    };
  }, [num, v]);
  return src;
}

const initialsOf = (name: string) =>
  (name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || '?';

/** round picture of the customer: their photo, or their initials when there is none */
export const CustomerAvatar: React.FC<{ size?: number; className?: string }> = ({
  size = 32,
  className = ''
}) => {
  const { currentCustomer } = useStore();
  const src = useMyPhoto();
  const style = {
    width: size,
    height: size,
    fontSize: Math.max(10, Math.round(size * 0.38))
  } as React.CSSProperties;
  return src ? (
    <img loading="lazy" decoding="async"
      src={src}
      alt={currentCustomer?.name ? `${currentCustomer.name} profile picture` : 'Profile picture'}
      referrerPolicy="no-referrer"
      style={style}
      className={`rounded-full object-cover shrink-0 bg-slate-200 dark:bg-slate-800 ${className}`}
      draggable={false}
    />
  ) : (
    <span
      style={style}
      aria-hidden="true"
      className={`rounded-full shrink-0 flex items-center justify-center font-black bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-200 ${className}`}
    >
      {initialsOf(currentCustomer?.name || '')}
    </span>
  );
};

interface CroppedStagedPhoto {
  previewUrl: string;
  base64: string;
}

interface CircularCropModalProps {
  sourceUrl: string;
  onCancel: () => void;
  onConfirm: (result: CroppedStagedPhoto) => void;
}

const CircularCropModal: React.FC<CircularCropModalProps> = ({
  sourceUrl,
  onCancel,
  onConfirm
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0
  });

  const [frameSize, setFrameSize] = useState(260);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [rendering, setRendering] = useState(false);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth > 0) setFrameSize(el.clientWidth);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const baseScale = natural ? Math.max(frameSize / natural.w, frameSize / natural.h) : 1;
  const totalScale = baseScale * zoom;
  const dispW = natural ? natural.w * totalScale : frameSize;
  const dispH = natural ? natural.h * totalScale : frameSize;

  const clampOffset = useCallback(
    (nx: number, ny: number, z: number) => {
      if (!natural) return { x: 0, y: 0 };
      const sc = Math.max(frameSize / natural.w, frameSize / natural.h) * z;
      const maxX = Math.max(0, (natural.w * sc - frameSize) / 2);
      const maxY = Math.max(0, (natural.h * sc - frameSize) / 2);
      return {
        x: Math.min(maxX, Math.max(-maxX, nx)),
        y: Math.min(maxY, Math.max(-maxY, ny))
      };
    },
    [natural, frameSize]
  );

  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const updateZoom = useCallback(
    (nextZoom: number) => {
      const clampedZ = Math.min(3, Math.max(1, Number(nextZoom.toFixed(2))));
      zoomRef.current = clampedZ;
      setZoom(clampedZ);
      setOffset((prev) => clampOffset(prev.x, prev.y, clampedZ));
    },
    [clampOffset]
  );

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      updateZoom(zoomRef.current + (e.deltaY < 0 ? 0.1 : -0.1));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [updateZoom]);

  const handleReset = () => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!natural) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setOffset(clampOffset(dragRef.current.origX + dx, dragRef.current.origY + dy, zoom));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current.active) {
      dragRef.current.active = false;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
  };

  const handleConfirmCrop = () => {
    const imgEl = imgRef.current;
    if (!imgEl || !natural || rendering) return;
    setRendering(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = CROP_EXPORT_SIZE;
      canvas.height = CROP_EXPORT_SIZE;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const scale = Math.max(frameSize / natural.w, frameSize / natural.h) * zoom;
      const cropLeftDisp = (natural.w * scale) / 2 - frameSize / 2 - offset.x;
      const cropTopDisp = (natural.h * scale) / 2 - frameSize / 2 - offset.y;
      const sx = Math.max(0, cropLeftDisp / scale);
      const sy = Math.max(0, cropTopDisp / scale);
      const sSize = Math.min(natural.w - sx, natural.h - sy, frameSize / scale);

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, CROP_EXPORT_SIZE, CROP_EXPORT_SIZE);
      ctx.drawImage(
        imgEl,
        sx,
        sy,
        Math.max(1, sSize),
        Math.max(1, sSize),
        0,
        0,
        CROP_EXPORT_SIZE,
        CROP_EXPORT_SIZE
      );

      let dataUrl = canvas.toDataURL('image/png');
      if (dataUrl.length > 2_500_000) {
        dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      }
      const base64 = dataUrl.split(',')[1] || '';
      onConfirm({ previewUrl: dataUrl, base64 });
    } finally {
      setRendering(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      onClick={(e) => {
        e.stopPropagation();
        onCancel();
      }}
      data-testid="profile-photo-crop-modal"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 backdrop-blur-xs p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Adjust profile picture"
        className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Adjust Profile Picture
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              1:1 circular frame · Drag to move, zoom to size
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close cropper"
            className="min-w-10 min-h-10 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-4 flex flex-col items-center gap-4">
          {/* 1:1 Circular Stage */}
          <div
            ref={stageRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            data-testid="profile-crop-stage"
            className="relative w-64 h-64 sm:w-72 sm:h-72 aspect-square rounded-xl overflow-hidden bg-slate-950 select-none touch-none cursor-grab active:cursor-grabbing flex items-center justify-center"
          >
            <img loading="lazy" decoding="async"
              ref={imgRef}
              src={sourceUrl}
              alt="Crop preview"
              draggable={false}
              onLoad={(e) => {
                const el = e.currentTarget;
                if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                  setNatural({ w: el.naturalWidth, h: el.naturalHeight });
                  setZoom(1);
                  setOffset({ x: 0, y: 0 });
                }
              }}
              style={{
                width: `${dispW}px`,
                height: `${dispH}px`,
                maxWidth: 'none',
                maxHeight: 'none',
                transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`
              }}
              className="pointer-events-none select-none will-change-transform"
            />
            {/* Circular 1:1 Cutout Mask */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-full border-2 border-white/95 shadow-[0_0_0_9999px_rgba(15,23,42,0.72)]"
            />
          </div>

          {/* Zoom In / Zoom Out Controls */}
          <div className="w-full space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
              <span className="font-semibold">Zoom</span>
              <span className="font-mono font-bold tabular-nums" data-testid="profile-crop-zoom-value">
                {zoom.toFixed(1)}×
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => updateZoom(zoom - 0.15)}
                disabled={zoom <= 1}
                data-testid="profile-crop-zoom-out"
                aria-label="Zoom out"
                title="Zoom out"
                className="min-w-11 min-h-11 inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <ZoomOut size={17} />
              </button>
              <input
                type="range"
                min={1}
                max={3}
                step={0.05}
                value={zoom}
                onChange={(e) => updateZoom(Number(e.target.value))}
                aria-label="Zoom level"
                data-testid="profile-crop-zoom-slider"
                className="flex-1 accent-emerald-600 cursor-pointer h-2"
              />
              <button
                type="button"
                onClick={() => updateZoom(zoom + 0.15)}
                disabled={zoom >= 3}
                data-testid="profile-crop-zoom-in"
                aria-label="Zoom in"
                title="Zoom in"
                className="min-w-11 min-h-11 inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
              >
                <ZoomIn size={17} />
              </button>
              <button
                type="button"
                onClick={handleReset}
                aria-label="Reset framing"
                title="Reset zoom & position"
                className="min-w-11 min-h-11 inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
              >
                <RotateCcw size={15} />
              </button>
            </div>
          </div>

          {/* Confirm / Cancel Actions */}
          <div className="w-full flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="flex-1 min-h-11 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmCrop}
              disabled={!natural || rendering}
              data-testid="profile-crop-confirm-btn"
              className="flex-1 min-h-11 px-4 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-40 cursor-pointer"
            >
              <Check size={15} />
              <span>Confirm</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

/** "Profile photo" card: Upload Image -> 1:1 circular zoom cropper -> Confirm -> explicit Save. */
export const ProfilePhotoCard: React.FC = () => {
  const { currentCustomer } = useStore();
  const savedSrc = useMyPhoto();
  const inputRef = useRef<HTMLInputElement>(null);
  const [cropSourceUrl, setCropSourceUrl] = useState<string | null>(null);
  const [staged, setStaged] = useState<CroppedStagedPhoto | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    return () => {
      if (cropSourceUrl) URL.revokeObjectURL(cropSourceUrl);
    };
  }, [cropSourceUrl]);

  if (!currentCustomer) return null;
  if (state.enabled !== true) return null; // photos are turned off on the server (or not known yet): the default avatar is all that is shown
  const num = currentCustomer.customerNumber;

  const handleFileSelect = (file: File | undefined) => {
    if (!file) return;
    setMsg('');
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
      setMsg('Please choose a JPG, PNG, WebP or GIF picture.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setMsg('The photo must be smaller than 10 MB.');
      return;
    }
    if (cropSourceUrl) URL.revokeObjectURL(cropSourceUrl);
    setCropSourceUrl(URL.createObjectURL(file));
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleSave = async () => {
    if (!staged || busy) return;
    setBusy(true);
    setMsg('');
    try {
      const r = await fetch('/api/customers/me/photo', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        credentials: 'include',
        body: JSON.stringify({ data: staged.base64 })
      });
      const d = await r.json().catch(() => ({} as any));
      if (!r.ok) {
        setMsg(d.error || 'The photo was not saved. Please try again.');
      } else {
        const nextV = Number(d.v) || Date.now();
        state = { customer: num, v: nextV, enabled: true };
        emit();
        invalidateStaffPhoto(num, nextV);
        setStaged(null);
        setMsg('Profile picture saved.');
      }
    } catch {
      setMsg('No internet. Please try again.');
    }
    setBusy(false);
  };

  const handleDiscardStaged = () => {
    setStaged(null);
    setMsg('Upload discarded — previous photo kept.');
  };

  const remove = async () => {
    setBusy(true);
    setMsg('');
    try {
      const r = await fetch('/api/customers/me/photo', {
        method: 'DELETE',
        headers: authHeaders(),
        credentials: 'include'
      });
      if (r.ok) {
        state = { customer: num, v: 0, enabled: true };
        for (const [k, oldUrl] of blobs.entries()) {
          if (k.startsWith(`${num}:`)) {
            blobs.delete(k);
            revokeLater(oldUrl);
          }
        }
        emit();
        invalidateStaffPhoto(num, 0);
        setStaged(null);
        setMsg('Photo removed.');
      } else {
        setMsg('Could not remove the photo. Please try again.');
      }
    } catch {
      setMsg('No internet. Please try again.');
    }
    setBusy(false);
  };

  return (
    <div
      data-testid="profile-photo-card"
      className="flex items-center gap-4 p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/60"
    >
      <div className="relative shrink-0">
        {staged ? (
          <img loading="lazy" decoding="async"
            src={staged.previewUrl}
            alt="Staged circular profile picture preview"
            data-testid="profile-photo-staged-preview"
            className="w-16 h-16 rounded-full object-cover shrink-0 bg-zinc-200 dark:bg-zinc-800 ring-2 ring-emerald-500 ring-offset-2 ring-offset-white dark:ring-offset-zinc-950"
            draggable={false}
          />
        ) : (
          <CustomerAvatar size={64} className="ring-1 ring-zinc-200 dark:ring-zinc-800" />
        )}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2 flex-wrap">
          <p className="text-sm font-semibold text-zinc-950 dark:text-zinc-50">
            Profile photo
          </p>
          <span className="text-xs text-zinc-500 dark:text-zinc-400">
            {staged ? 'Preview ready to save' : 'Square crop · optional'}
          </span>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            data-testid="profile-photo-upload-btn"
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1.5 min-h-9 px-3 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-zinc-200 text-white dark:text-zinc-950 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 dark:focus-visible:ring-zinc-100"
          >
            <Upload size={13} />
            <span>{savedSrc || staged ? 'Change photo' : 'Upload photo'}</span>
          </button>

          {staged && (
            <>
              <button
                type="button"
                disabled={busy}
                data-testid="profile-photo-save-btn"
                onClick={() => void handleSave()}
                className="inline-flex items-center gap-1.5 min-h-9 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              >
                {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                <span>Save photo</span>
              </button>
              <button
                type="button"
                disabled={busy}
                data-testid="profile-photo-discard-btn"
                onClick={handleDiscardStaged}
                className="inline-flex items-center gap-1 min-h-9 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50"
              >
                Discard
              </button>
            </>
          )}

          {savedSrc && !staged && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void remove()}
              className="inline-flex items-center gap-1.5 min-h-9 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 hover:border-rose-200 dark:hover:border-rose-900/60 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50"
            >
              <Trash2 size={13} />
              <span>Remove</span>
            </button>
          )}
        </div>

        {staged && !msg && (
          <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
            Click Save photo to keep this picture. Closing discards the preview.
          </p>
        )}
        {msg && (
          <p role="status" className="mt-2 text-xs font-medium text-zinc-600 dark:text-zinc-300">
            {msg}
          </p>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        data-testid="profile-photo-file-input"
        className="hidden"
        onChange={(e) => handleFileSelect(e.target.files?.[0])}
      />

      {cropSourceUrl && (
        <CircularCropModal
          sourceUrl={cropSourceUrl}
          onCancel={() => {
            URL.revokeObjectURL(cropSourceUrl);
            setCropSourceUrl(null);
          }}
          onConfirm={(result) => {
            URL.revokeObjectURL(cropSourceUrl);
            setCropSourceUrl(null);
            setStaged(result);
            setMsg('');
          }}
        />
      )}
    </div>
  );
};

// The manager or owner sees the customer's photo (404 = none: initials are shown). Refreshes live when updated.
const staffPhotoOf = (customerNumber: string): Promise<string | null> => {
  let p = staffPhotos.get(customerNumber);
  if (!p) {
    if (isRateLimited()) return Promise.resolve(null);
    const v = staffPhotoVer.get(customerNumber);
    const qs = v ? `?v=${v}` : '';
    p = fetch(`/api/customers/${encodeURIComponent(customerNumber)}/photo${qs}`, {
      headers: authHeaders(),
      credentials: 'include',
      cache: 'no-store'
    })
      .then(async (r) => {
        if (r.status === 429) {
          noteRateLimit(r);
          staffPhotos.delete(customerNumber);
          return null;
        }
        return r.ok ? URL.createObjectURL(await r.blob()) : null;
      })
      .catch(() => {
        staffPhotos.delete(customerNumber);
        return null;
      });
    staffPhotos.set(customerNumber, p);
  }
  return p;
};

/** a customer's round picture for the owner/manager hub & inbox: their photo (click to enlarge when previewable), or their initials */
export const StaffAvatar: React.FC<{
  customerNumber?: string;
  name: string;
  size?: number;
  previewable?: boolean;
  className?: string;
}> = ({ customerNumber, name, size = 40, previewable = false, className = '' }) => {
  const [src, setSrc] = useState<string | null>(null);
  const [verTick, setVerTick] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useEffect(() => {
    const l = () => setVerTick((n) => n + 1);
    staffListeners.add(l);
    return () => {
      staffListeners.delete(l);
    };
  }, []);

  useEffect(() => {
    let live = true;
    if (!customerNumber) {
      setSrc(null);
      return;
    }
    void staffPhotoOf(customerNumber).then((u) => {
      if (live) setSrc(u);
    });
    return () => {
      live = false;
    };
  }, [customerNumber, verTick]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxOpen]);

  const style = {
    width: size,
    height: size,
    fontSize: Math.max(10, Math.round(size * 0.38))
  } as React.CSSProperties;

  const avatarEl = src ? (
    <img loading="lazy" decoding="async"
      src={src}
      alt={`${name} profile picture`}
      referrerPolicy="no-referrer"
      style={style}
      className={`rounded-full object-cover shrink-0 bg-slate-200 dark:bg-slate-800 ${className}`}
      draggable={false}
    />
  ) : (
    <span
      style={style}
      aria-hidden="true"
      className={`rounded-full shrink-0 flex items-center justify-center font-black text-white bg-gradient-to-br from-amber-400 to-rose-500 ${className}`}
    >
      {initialsOf(name)}
    </span>
  );

  if (previewable && src) {
    return (
      <>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setLightboxOpen(true);
          }}
          title={`View ${name}'s profile picture`}
          aria-label={`View ${name}'s profile picture`}
          data-testid={`staff-avatar-preview-${customerNumber || 'unknown'}`}
          className="relative inline-flex rounded-full shrink-0 cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 hover:ring-2 hover:ring-sky-400/70 transition-shadow"
        >
          {avatarEl}
        </button>

        {lightboxOpen &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              onClick={(e) => {
                e.stopPropagation();
                setLightboxOpen(false);
              }}
              data-testid="staff-avatar-lightbox"
              className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/85 backdrop-blur-xs p-4"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-label={`${name} profile picture`}
                className="relative w-full max-w-xs rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-2xl flex flex-col items-center gap-3.5"
              >
                <button
                  type="button"
                  onClick={() => setLightboxOpen(false)}
                  aria-label="Close profile picture preview"
                  className="absolute top-3 right-3 min-w-9 min-h-9 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X size={18} />
                </button>

                <img loading="lazy" decoding="async"
                  src={src}
                  alt={`${name} profile picture`}
                  referrerPolicy="no-referrer"
                  className="w-56 h-56 rounded-full object-cover border-2 border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 shadow-md"
                  draggable={false}
                />

                <div className="text-center min-w-0 w-full">
                  <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    {name}
                  </p>
                  {customerNumber && (
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                      {customerNumber}
                    </p>
                  )}
                </div>
              </div>
            </div>,
            document.body
          )}
      </>
    );
  }

  return avatarEl;
};
