/**
 * Every product picture is saved as an exact square: 1000 x 1000 px, JPEG (or PNG when it must keep transparency).
 * Same size for every product, in every category, so the shop grid always looks even.
 *
 * "View" = which part of the picture is shown inside the square:
 *   zoom 1  -> the picture FILLS the square (the longer side is cropped = the automatic crop)
 *   zoom < 1 down to minZoom -> the WHOLE picture fits inside the square (white bars show on the short sides)
 *   zoom > 1 -> zoomed in (up to MAX_ZOOM)
 *   cx, cy  -> the point of the picture (in its own pixels) that sits in the middle of the square
 * Nothing here ever stretches or squeezes the picture: clothes keep their real shape.
 */
export const PRODUCT_IMAGE_SIZE = 1000;
export const MAX_ZOOM = 5;
export const LOW_RES_SIDE = 600; // a picture whose short side is smaller than this will look soft at 1000 px

export interface View { cx: number; cy: number; zoom: number }

/** Square enough (within 0.5%) that it needs no cropping, only resizing. */
export const isSquare = (w: number, h: number): boolean => Math.abs(w - h) <= Math.max(1, Math.round(Math.max(w, h) * 0.005));

export const minZoom = (w: number, h: number): number => Math.min(w, h) / Math.max(w, h);
export const defaultView = (w: number, h: number): View => ({ cx: w / 2, cy: h / 2, zoom: 1 });
export const fitView = (w: number, h: number): View => ({ cx: w / 2, cy: h / 2, zoom: minZoom(w, h) });

/** Keep the view legal: zoom in range, and no empty space unless the whole picture is smaller than the square on that side. */
export const clampView = (v: View, w: number, h: number): View => {
  const zoom = Math.min(MAX_ZOOM, Math.max(minZoom(w, h), Number.isFinite(v.zoom) ? v.zoom : 1));
  const vis = Math.min(w, h) / zoom; // how many picture pixels fit across the square
  const fix = (c: number, len: number) => (len <= vis ? len / 2 : Math.min(len - vis / 2, Math.max(vis / 2, Number.isFinite(c) ? c : len / 2)));
  return { zoom, cx: fix(v.cx, w), cy: fix(v.cy, h) };
};

/** The part of the picture (in its own pixels) that the square shows. May reach outside the picture when it is fitted whole. */
export const cropRect = (v: View, w: number, h: number): { x: number; y: number; size: number } => {
  const c = clampView(v, w, h);
  const size = Math.min(w, h) / c.zoom;
  return { x: c.cx - size / 2, y: c.cy - size / 2, size };
};

import { drawSteppedToCanvas, encodeCanvasAdaptive } from './imageOptimizer';

export const renderSquare = (img: HTMLImageElement, v: View, opts: { size?: number; png?: boolean; quality?: number } = {}): string => {
  const size = opts.size ?? PRODUCT_IMAGE_SIZE;
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas not available');
  if (!opts.png) { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, size, size); } // transparent areas -> white, not black
  const r = cropRect(v, w, h);
  const k = size / r.size;
  drawSteppedToCanvas(img, canvas, -r.x * k, -r.y * k, w * k, h * k);
  return encodeCanvasAdaptive(canvas, {
    keepPng: opts.png,
    quality: opts.quality
  }).dataUrl;
};
