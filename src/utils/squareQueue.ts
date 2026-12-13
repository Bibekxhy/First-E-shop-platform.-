import { defaultView, isSquare, renderSquare } from './squareImage';

/**
 * Pictures that are not square wait here for the owner to choose the crop, one after another.
 * `SquareCropHost` (mounted once in App) shows them. If no host is mounted (tests, other screens) they are auto-cropped at once,
 * so a product picture is NEVER saved with another shape.
 */
export interface CropJob {
  id: number;
  img: HTMLImageElement;
  w: number;
  h: number;
  keepPng: boolean;
  resolve: (url: string | null) => void;
}
export interface CropSnapshot { current: CropJob | null; remaining: number }

let jobs: CropJob[] = [];
let seq = 0;
let hosts = 0;
let snap: CropSnapshot = { current: null, remaining: 0 };
const listeners = new Set<() => void>();
const publish = () => { snap = { current: jobs[0] || null, remaining: Math.max(0, jobs.length - 1) }; listeners.forEach((l) => l()); };

export const subscribeCrop = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const getCropSnapshot = (): CropSnapshot => snap;

const autoRender = (j: Pick<CropJob, 'img' | 'w' | 'h' | 'keepPng'>): string | null => {
  try { return renderSquare(j.img, defaultView(j.w, j.h), { png: j.keepPng }); } catch { return null; }
};

export const registerCropHost = () => {
  hosts++;
  return () => { hosts--; if (hosts <= 0) { hosts = 0; autoAll(); } };
};

/** Square -> done silently (just resized). Not square -> waits for the owner. Resolves with the finished 1000x1000 picture, or null when cancelled. */
export const requestSquare = (img: HTMLImageElement, keepPng = false): Promise<string | null> => {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const job = { img, w, h, keepPng };
  if (isSquare(w, h) || hosts === 0) return Promise.resolve(autoRender(job));
  return new Promise((resolve) => { jobs.push({ ...job, id: ++seq, resolve }); publish(); });
};

export const finishCurrent = (url: string | null) => {
  const j = jobs.shift();
  if (j) j.resolve(url);
  publish();
};

/** "Auto-crop all remaining": the centre of every waiting picture, no more questions. */
export const autoAll = () => {
  const rest = jobs; jobs = [];
  for (const j of rest) j.resolve(autoRender(j));
  publish();
};

/** Test helper */
export const _pending = () => jobs.length;
