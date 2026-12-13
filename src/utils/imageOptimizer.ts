/**
 * Automated image compression & resizing utility for product image replacements.
 *
 * Ensures every replaced product photo (front, back, extra angle, combo piece)
 * is resized to at most 1000x1000 px using multi-step high-quality downsampling
 * and encoded in the smallest crisp web format (WebP with JPEG fallback, or PNG
 * only when actual transparency is present) so the storefront loads fast without
 * visible quality loss.
 */

export const IMAGE_OPTIMIZER_DEFAULTS = {
  maxProductDim: 1000,
  targetMaxBytes: 220 * 1024, // ~220 KB data URL ceiling (~165 KB binary)
  skipIfUnderBytes: 160 * 1024, // skip re-encoding already light WebP/JPEG images
  initialQuality: 0.88,
  minQuality: 0.76,
  qualitySteps: [0.88, 0.84, 0.80, 0.76]
} as const;

export interface ResizeDimensions {
  width: number;
  height: number;
  resized: boolean;
}

export interface OptimizeImageResult {
  dataUrl: string;
  changed: boolean;
  wasSkipped: boolean;
  originalBytes: number;
  optimizedBytes: number;
  width: number;
  height: number;
  format: 'webp' | 'jpeg' | 'png' | 'original';
}

/** Compute proportional target dimensions capped at maxDim without upscaling. */
export const computeResizeDimensions = (
  srcWidth: number,
  srcHeight: number,
  maxDim: number = IMAGE_OPTIMIZER_DEFAULTS.maxProductDim
): ResizeDimensions => {
  const w = Math.max(1, Math.round(srcWidth || 0));
  const h = Math.max(1, Math.round(srcHeight || 0));
  const longest = Math.max(w, h);
  if (longest <= maxDim) {
    return { width: w, height: h, resized: false };
  }
  const scale = maxDim / longest;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    resized: true
  };
};

/** Approximate byte size of a data URL payload. */
export const estimateDataUrlBytes = (dataUrl: string): number => {
  if (!dataUrl || typeof dataUrl !== 'string') return 0;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  if (/;base64/i.test(header)) {
    const padding = body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((body.length * 3) / 4) - padding);
  }
  return body.length;
};

/** Inspect whether a data URL already meets storefront size & format targets. */
export const shouldOptimizeDataUrl = (
  dataUrl: string,
  opts: {
    width?: number;
    height?: number;
    maxDim?: number;
    skipIfUnderBytes?: number;
    requireSquare?: boolean;
  } = {}
): boolean => {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return false;
  if (/^data:image\/svg\+xml/i.test(dataUrl)) return false;

  const maxDim = opts.maxDim ?? IMAGE_OPTIMIZER_DEFAULTS.maxProductDim;
  const skipBytes = opts.skipIfUnderBytes ?? IMAGE_OPTIMIZER_DEFAULTS.skipIfUnderBytes;
  const bytes = estimateDataUrlBytes(dataUrl);
  const isOptimalFormat = /^data:image\/(webp|jpeg|jpg);/i.test(dataUrl);

  if (opts.width && opts.height) {
    if (Math.max(opts.width, opts.height) > maxDim) return true;
    if (opts.requireSquare) {
      const diff = Math.abs(opts.width - opts.height);
      const tol = Math.max(1, Math.round(Math.max(opts.width, opts.height) * 0.005));
      if (diff > tol) return true;
    }
  }

  if (!isOptimalFormat) return bytes > 24 * 1024;
  return bytes > skipBytes;
};

let webpSupportCached: boolean | null = null;
const supportsCanvasWebp = (): boolean => {
  if (webpSupportCached !== null) return webpSupportCached;
  if (typeof document === 'undefined') return false;
  try {
    const probe = document.createElement('canvas');
    probe.width = 2;
    probe.height = 2;
    webpSupportCached = probe.toDataURL('image/webp', 0.8).startsWith('data:image/webp');
  } catch {
    webpSupportCached = false;
  }
  return webpSupportCached;
};

/** Check if a canvas actually uses semi-transparent pixels before committing to PNG. */
const canvasHasTransparency = (canvas: HTMLCanvasElement): boolean => {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    const { width, height } = canvas;
    const stepX = Math.max(1, Math.floor(width / 64));
    const stepY = Math.max(1, Math.floor(height / 64));
    const data = ctx.getImageData(0, 0, width, height).data;
    for (let y = 0; y < height; y += stepY) {
      for (let x = 0; x < width; x += stepX) {
        const alpha = data[(y * width + x) * 4 + 3];
        if (alpha < 250) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
};

/**
 * Multi-step downsampling onto targetCanvas:
 * When shrinking by more than 2x, halves step-by-step on offscreen canvases
 * so fine clothing textures stay sharp without moire or blur.
 */
export const drawSteppedToCanvas = (
  img: HTMLImageElement,
  targetCanvas: HTMLCanvasElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void => {
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) throw new Error('canvas not available');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  // Step down in 0.5 increments while source is > 2x larger than destination draw box
  if (srcW > dw * 2 && srcH > dh * 2 && dw > 0 && dh > 0) {
    let curW = Math.max(dw, Math.round(srcW * 0.5));
    let curH = Math.max(dh, Math.round(srcH * 0.5));
    let off = document.createElement('canvas');
    off.width = curW;
    off.height = curH;
    let octx = off.getContext('2d');
    if (!octx) {
      ctx.drawImage(img, dx, dy, dw, dh);
      return;
    }
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(img, 0, 0, curW, curH);

    while (curW * 0.5 > dw * 1.4 && curH * 0.5 > dh * 1.4) {
      const nextW = Math.max(dw, Math.round(curW * 0.5));
      const nextH = Math.max(dh, Math.round(curH * 0.5));
      const stepCanvas = document.createElement('canvas');
      stepCanvas.width = nextW;
      stepCanvas.height = nextH;
      const sctx = stepCanvas.getContext('2d');
      if (!sctx) break;
      sctx.imageSmoothingEnabled = true;
      sctx.imageSmoothingQuality = 'high';
      sctx.drawImage(off, 0, 0, nextW, nextH);
      off = stepCanvas;
      curW = nextW;
      curH = nextH;
    }

    ctx.drawImage(off, dx, dy, dw, dh);
    return;
  }

  ctx.drawImage(img, dx, dy, dw, dh);
};

/**
 * Encode a canvas with optimal web format (WebP preferred over JPEG when smaller)
 * and adaptive quality stepping so payload stays fast for storefront loading
 * without dropping below a crisp perceptual quality floor.
 */
export const encodeCanvasAdaptive = (
  canvas: HTMLCanvasElement,
  opts: {
    keepPng?: boolean;
    maxBytes?: number;
    quality?: number;
  } = {}
): { dataUrl: string; format: 'webp' | 'jpeg' | 'png' } => {
  if (opts.keepPng && canvasHasTransparency(canvas)) {
    return { dataUrl: canvas.toDataURL('image/png'), format: 'png' };
  }

  const maxBytes = opts.maxBytes ?? IMAGE_OPTIMIZER_DEFAULTS.targetMaxBytes;
  const webpOk = supportsCanvasWebp();
  const baseQuality = opts.quality ?? IMAGE_OPTIMIZER_DEFAULTS.initialQuality;
  const steps = Array.from(
    new Set([baseQuality, ...IMAGE_OPTIMIZER_DEFAULTS.qualitySteps.filter((q) => q <= baseQuality)])
  );

  // If canvas has transparent corners and keepPng wasn't requested, composite onto white background for clean JPEG/WebP
  let encodeSource = canvas;
  if (canvasHasTransparency(canvas)) {
    const flat = document.createElement('canvas');
    flat.width = canvas.width;
    flat.height = canvas.height;
    const fctx = flat.getContext('2d');
    if (fctx) {
      fctx.fillStyle = '#ffffff';
      fctx.fillRect(0, 0, flat.width, flat.height);
      fctx.drawImage(canvas, 0, 0);
      encodeSource = flat;
    }
  }

  let bestUrl = '';
  let bestFormat: 'webp' | 'jpeg' = 'jpeg';

  for (const q of steps) {
    const jpegUrl = encodeSource.toDataURL('image/jpeg', q);
    let candidateUrl = jpegUrl;
    let candidateFmt: 'webp' | 'jpeg' = 'jpeg';

    if (webpOk) {
      const webpUrl = encodeSource.toDataURL('image/webp', q);
      if (webpUrl.startsWith('data:image/webp') && webpUrl.length < jpegUrl.length) {
        candidateUrl = webpUrl;
        candidateFmt = 'webp';
      }
    }

    bestUrl = candidateUrl;
    bestFormat = candidateFmt;

    if (estimateDataUrlBytes(candidateUrl) <= maxBytes) {
      break;
    }
  }

  return { dataUrl: bestUrl, format: bestFormat };
};

const loadImageElement = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image decode failed'));
    img.src = src;
  });

/**
 * Automatically compress and resize a replaced product image data URL
 * (e.g., when replacing a photo via Edit Product, Combo, or Quick Replace)
 * without opening an interactive crop modal.
 */
export const optimizeReplacedImageDataUrl = async (
  rawDataUrl: string,
  opts: {
    maxDim?: number;
    square?: boolean;
    keepPng?: boolean;
    maxBytes?: number;
  } = {}
): Promise<OptimizeImageResult> => {
  const originalBytes = estimateDataUrlBytes(rawDataUrl);
  if (
    typeof document === 'undefined' ||
    !rawDataUrl ||
    !rawDataUrl.startsWith('data:image/') ||
    /^data:image\/svg\+xml/i.test(rawDataUrl)
  ) {
    return {
      dataUrl: rawDataUrl,
      changed: false,
      wasSkipped: true,
      originalBytes,
      optimizedBytes: originalBytes,
      width: 0,
      height: 0,
      format: 'original'
    };
  }

  try {
    const img = await loadImageElement(rawDataUrl);
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) {
      return {
        dataUrl: rawDataUrl,
        changed: false,
        wasSkipped: true,
        originalBytes,
        optimizedBytes: originalBytes,
        width: 0,
        height: 0,
        format: 'original'
      };
    }

    const maxDim = opts.maxDim ?? IMAGE_OPTIMIZER_DEFAULTS.maxProductDim;
    const requireSquare = opts.square !== false;
    const targetBytes = opts.maxBytes ?? IMAGE_OPTIMIZER_DEFAULTS.targetMaxBytes;

    if (
      !shouldOptimizeDataUrl(rawDataUrl, {
        width: srcW,
        height: srcH,
        maxDim,
        skipIfUnderBytes: targetBytes,
        requireSquare
      })
    ) {
      return {
        dataUrl: rawDataUrl,
        changed: false,
        wasSkipped: true,
        originalBytes,
        optimizedBytes: originalBytes,
        width: srcW,
        height: srcH,
        format: 'original'
      };
    }

    const canvas = document.createElement('canvas');
    let outW: number;
    let outH: number;

    if (requireSquare) {
      const targetSize = maxDim;
      outW = targetSize;
      outH = targetSize;
      canvas.width = targetSize;
      canvas.height = targetSize;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas unavailable');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetSize, targetSize);

      // Center-crop square region cleanly without stretching
      const side = Math.min(srcW, srcH);
      const k = targetSize / side;
      const sx = (srcW - side) / 2;
      const sy = (srcH - side) / 2;
      drawSteppedToCanvas(img, canvas, -sx * k, -sy * k, srcW * k, srcH * k);
    } else {
      const dim = computeResizeDimensions(srcW, srcH, maxDim);
      outW = dim.width;
      outH = dim.height;
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas unavailable');
      if (!opts.keepPng) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, outW, outH);
      }
      drawSteppedToCanvas(img, canvas, 0, 0, outW, outH);
    }

    const encoded = encodeCanvasAdaptive(canvas, {
      keepPng: Boolean(opts.keepPng) && /^data:image\/png/i.test(rawDataUrl),
      maxBytes: opts.maxBytes ?? IMAGE_OPTIMIZER_DEFAULTS.targetMaxBytes
    });

    const optimizedBytes = estimateDataUrlBytes(encoded.dataUrl);
    const keepNew =
      requireSquare ||
      srcW > maxDim ||
      srcH > maxDim ||
      optimizedBytes < originalBytes;

    const finalUrl = keepNew ? encoded.dataUrl : rawDataUrl;
    const finalBytes = keepNew ? optimizedBytes : originalBytes;

    return {
      dataUrl: finalUrl,
      changed: finalUrl !== rawDataUrl,
      wasSkipped: !keepNew,
      originalBytes,
      optimizedBytes: finalBytes,
      width: keepNew ? outW : srcW,
      height: keepNew ? outH : srcH,
      format: keepNew ? encoded.format : 'original'
    };
  } catch {
    return {
      dataUrl: rawDataUrl,
      changed: false,
      wasSkipped: true,
      originalBytes,
      optimizedBytes: originalBytes,
      width: 0,
      height: 0,
      format: 'original'
    };
  }
};
