import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { X, Minus, Plus, Maximize2, Minimize2, RotateCcw } from 'lucide-react';
import { getCropSnapshot, subscribeCrop, registerCropHost, finishCurrent, autoAll } from '../utils/squareQueue';
import { PRODUCT_IMAGE_SIZE, MAX_ZOOM, LOW_RES_SIDE, clampView, defaultView, fitView, minZoom, renderSquare, type View } from '../utils/squareImage';

/**
 * The crop screen for product pictures. Mounted once (App). Pictures that are not square wait in a queue and come here one by one:
 * the automatic crop is already applied, the owner can drag, zoom, or fit the whole picture, then press "Use this picture".
 * With many pictures, "Auto-crop all remaining" takes the automatic crop for every waiting picture.
 */
export const SquareCropHost: React.FC = () => {
  useEffect(() => registerCropHost(), []);
  const snap = useSyncExternalStore(subscribeCrop, getCropSnapshot, getCropSnapshot);
  const job = snap.current;
  if (!job) return null;
  return <CropScreen key={job.id} job={job} remaining={snap.remaining} />;
};

const CropScreen: React.FC<{ job: NonNullable<ReturnType<typeof getCropSnapshot>['current']>; remaining: number }> = ({ job, remaining }) => {
  const { img, w, h } = job;
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState(320);
  const [view, setView] = useState<View>(() => defaultView(w, h));
  const [busy, setBusy] = useState(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; zoom: number } | null>(null);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const read = () => setBox(el.clientWidth || 320);
    read();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(read) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) finishCurrent(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy]);

  const v = clampView(view, w, h);
  const scale = (box / Math.min(w, h)) * v.zoom; // screen px per picture px
  const set = (n: View) => setView(clampView(n, w, h));
  const lowRes = Math.min(w, h) < LOW_RES_SIDE;

  const onDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: v.zoom };
    }
  };
  const onMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, cur);
    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      set({ ...v, zoom: pinch.current.zoom * (d / pinch.current.d) });
    } else {
      set({ ...v, cx: v.cx - (cur.x - prev.x) / scale, cy: v.cy - (cur.y - prev.y) / scale });
    }
  };
  const onUp = (e: React.PointerEvent) => { pointers.current.delete(e.pointerId); if (pointers.current.size < 2) pinch.current = null; };
  const onWheel = (e: React.WheelEvent) => set({ ...v, zoom: v.zoom * Math.exp(-e.deltaY * 0.0015) });

  const use = () => {
    if (busy) return;
    setBusy(true);
    try { finishCurrent(renderSquare(img, v, { png: job.keepPng })); } catch { finishCurrent(null); }
  };
  const useAll = () => {
    if (busy) return;
    setBusy(true);
    let url: string | null = null;
    try { url = renderSquare(img, v, { png: job.keepPng }); } catch { /* cancelled below */ }
    finishCurrent(url); // this one keeps the owner's crop
    autoAll(); // everything waiting gets the automatic centre crop
  };

  const wholeFit = v.zoom <= minZoom(w, h) + 0.001;
  const total = remaining + 1;

  return (
    <div className="fixed inset-0 z-[90] bg-black/80 flex items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="Crop picture" data-testid="crop-screen">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-2xl p-4 space-y-3 max-h-[96vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-black text-slate-900 dark:text-white">Fit the picture in the square</h2>
            <p className="text-[11px] text-slate-500">{total > 1 ? `Picture 1 of ${total} waiting · ` : ''}Drag to move, pinch or use the slider to zoom. Saved as {PRODUCT_IMAGE_SIZE} × {PRODUCT_IMAGE_SIZE} px.</p>
          </div>
          <button type="button" aria-label="Cancel this picture" onClick={() => finishCurrent(null)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"><X size={18} /></button>
        </div>

        <div
          ref={boxRef}
          data-testid="crop-box"
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel}
          className="relative mx-auto w-full aspect-square overflow-hidden rounded-xl bg-white border border-slate-300 dark:border-slate-600 cursor-grab active:cursor-grabbing select-none"
          style={{ touchAction: 'none', maxWidth: 420 }}
        >
          <img loading="lazy" decoding="async"
            src={img.src} alt="" draggable={false}
            style={{ position: 'absolute', maxWidth: 'none', width: w * scale, height: h * scale, left: box / 2 - v.cx * scale, top: box / 2 - v.cy * scale, userSelect: 'none', pointerEvents: 'none' }}
          />
          <div className="pointer-events-none absolute inset-0" style={{ backgroundImage: 'linear-gradient(to right, transparent 33%, rgba(0,0,0,.18) 33%, rgba(0,0,0,.18) calc(33% + 1px), transparent calc(33% + 1px), transparent 66%, rgba(0,0,0,.18) 66%, rgba(0,0,0,.18) calc(66% + 1px), transparent calc(66% + 1px)), linear-gradient(to bottom, transparent 33%, rgba(0,0,0,.18) 33%, rgba(0,0,0,.18) calc(33% + 1px), transparent calc(33% + 1px), transparent 66%, rgba(0,0,0,.18) 66%, rgba(0,0,0,.18) calc(66% + 1px), transparent calc(66% + 1px))' }} />
        </div>

        <div className="flex items-center gap-2">
          <button type="button" aria-label="Zoom out" onClick={() => set({ ...v, zoom: v.zoom / 1.15 })} className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 cursor-pointer"><Minus size={16} /></button>
          <input type="range" aria-label="Zoom" data-testid="crop-zoom" min={minZoom(w, h)} max={MAX_ZOOM} step={0.01} value={v.zoom} onChange={(e) => set({ ...v, zoom: Number(e.target.value) })} className="flex-1" />
          <button type="button" aria-label="Zoom in" onClick={() => set({ ...v, zoom: v.zoom * 1.15 })} className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 cursor-pointer"><Plus size={16} /></button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button type="button" data-testid="crop-fit" onClick={() => set(wholeFit ? defaultView(w, h) : fitView(w, h))} className="min-h-10 rounded-xl border border-slate-300 dark:border-slate-600 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer">
            {wholeFit ? <Maximize2 size={14} /> : <Minimize2 size={14} />}{wholeFit ? 'Fill the square' : 'Fit whole picture'}
          </button>
          <button type="button" onClick={() => setView(defaultView(w, h))} className="min-h-10 rounded-xl border border-slate-300 dark:border-slate-600 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"><RotateCcw size={14} />Auto-crop again</button>
        </div>

        {lowRes && <p className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/80 rounded-lg px-2.5 py-1.5">This picture is small ({w} × {h}). It will look a little soft at {PRODUCT_IMAGE_SIZE} px. A bigger photo is better.</p>}

        <button type="button" data-testid="crop-use" disabled={busy} onClick={use} className="w-full min-h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-black cursor-pointer">Use this picture</button>
        {remaining > 0 && (
          <button type="button" data-testid="crop-auto-all" disabled={busy} onClick={useAll} className="w-full min-h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer">
            Use this one, then auto-crop the other {remaining}
          </button>
        )}
      </div>
    </div>
  );
};
