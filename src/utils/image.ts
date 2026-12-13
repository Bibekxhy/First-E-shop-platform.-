/**
 * Image shrinking for uploads.
 *
 * Phone photos are 2-5 MB each. They are stored inside the browser's local storage
 * (about 5 MB in total) and sent to every device through the shared server, so a few
 * raw photos would fill everything up. These helpers shrink every uploaded picture
 * (default: max 900 px wide/high, JPEG quality 0.8) to roughly 60-150 KB.
 *
 * PRODUCT pictures are also made square (1000 x 1000) here, for every upload screen, including the ones added later:
 * a square picture is just resized, any other shape waits for the owner's crop (see squareQueue.ts).
 * Logos, banners and category stickers opt out with { square: false }.
 */
import { requestSquare } from './squareQueue';
import {
  computeResizeDimensions,
  drawSteppedToCanvas,
  encodeCanvasAdaptive,
  optimizeReplacedImageDataUrl
} from './imageOptimizer';

export { optimizeReplacedImageDataUrl };

export interface CompressOptions {
  maxDim?: number;     // longest side in pixels
  quality?: number;    // initial quality 0..1
  keepPng?: boolean;   // keep transparency (logos)
  square?: boolean;    // default TRUE: product picture -> exact 1000 x 1000 square. false for logos / banners / stickers
}

const readRaw = (file: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image could not be decoded'));
    img.src = src;
  });

export const compressImageFile = async (file: Blob, opts: CompressOptions = {}): Promise<string> => {
  const maxDim = opts.maxDim ?? 1000;
  const quality = opts.quality ?? 0.88;

  const raw = await readRaw(file);
  // Not a normal raster picture (svg, gif animation ...) or not an image: keep as is
  if (!/^data:image\/(jpeg|jpg|png|webp|gif)/i.test(raw)) return raw;

  try {
    const img = await loadImage(raw);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return raw;

    // Product pictures: always an exact square (resized if already square, cropped by the owner otherwise)
    if (opts.square !== false) {
      const done = await requestSquare(img, Boolean(opts.keepPng) && /^data:image\/png/i.test(raw));
      return done ?? ''; // '' = the owner cancelled this picture
    }

    const { width: tw, height: th, resized } = computeResizeDimensions(w, h, maxDim);
    // Already small enough in size and pixels: nothing to gain
    if (!resized && raw.length < 150 * 1024 && /^data:image\/(webp|jpeg|jpg);/i.test(raw)) return raw;

    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    if (!ctx) return raw;

    const asPng = Boolean(opts.keepPng) && /^data:image\/png/i.test(raw);
    if (!asPng) {
      ctx.fillStyle = '#ffffff'; // transparent PNG -> white instead of black
      ctx.fillRect(0, 0, tw, th);
    }
    drawSteppedToCanvas(img, canvas, 0, 0, tw, th);

    const out = encodeCanvasAdaptive(canvas, { keepPng: asPng, quality }).dataUrl;
    // Never return something bigger than the original unless dimensions were reduced
    return resized || out.length < raw.length ? out : raw;
  } catch {
    return raw;
  }
};

/**
 * Drop-in replacement for `new FileReader()` in the upload/replace screens: same
 * `onload` / `onloadend` / `result` / `readAsDataURL` usage, but the result
 * is automatically resized and compressed for fast storefront loading.
 */
export class CompressingReader {
  result: string | null = null;
  onload: ((ev: any) => void) | null = null;
  onloadend: ((ev: any) => void) | null = null;
  onerror: ((ev: any) => void) | null = null;
  private opts: CompressOptions;

  constructor(opts: CompressOptions = {}) {
    this.opts = opts;
  }

  readAsDataURL(file: Blob) {
    compressImageFile(file, this.opts)
      .then((url) => {
        this.result = url || null; // empty = cancelled
        const ev = { target: this };
        this.onload?.(ev);
        this.onloadend?.(ev);
      })
      .catch((err) => {
        this.onerror?.({ target: this, error: err });
        this.onloadend?.({ target: this });
      });
  }
}

/** Shrink a photo that is already saved as a data URL (used by "Shrink Existing Photos" and automated replacement optimization). */
export const shrinkDataUrl = async (dataUrl: string, opts: CompressOptions = {}): Promise<string> => {
  if (!dataUrl.startsWith('data:image/')) return dataUrl;
  try {
    const res = await optimizeReplacedImageDataUrl(dataUrl, {
      maxDim: opts.maxDim ?? 1000,
      square: false,
      keepPng: opts.keepPng
    });
    if (res.changed) return res.dataUrl;
    const blob = await (await fetch(dataUrl)).blob();
    return await compressImageFile(blob, { ...opts, square: false });
  } catch {
    return dataUrl;
  }
};
