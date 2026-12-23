import type React from 'react';

export type CraftToastTone = 'success' | 'info' | 'warning' | 'error';

export interface CraftToastItem {
  id: string;
  title: string;
  message?: string;
  tone: CraftToastTone;
  createdAt: number;
  durationMs: number;
}

export function prefersReducedMotionNow(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return true;
  const root = document.documentElement;
  if (
    root.classList.contains('np-no-animations') ||
    root.classList.contains('np-no-anim-transitions')
  ) {
    return true;
  }
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

// ── Shared-Element Modal Origin (#13) ─────────────────────────────────────────
interface ModalOriginRecord {
  xPct: number;
  yPct: number;
  ts: number;
}

let lastModalOrigin: ModalOriginRecord | null = null;

export function recordModalOrigin(
  source?:
    | HTMLElement
    | EventTarget
    | React.MouseEvent
    | React.PointerEvent
    | MouseEvent
    | PointerEvent
    | null
): void {
  if (typeof window === 'undefined') return;
  const vw = Math.max(1, window.innerWidth);
  const vh = Math.max(1, window.innerHeight);
  let x = vw / 2;
  let y = vh / 2;

  if (source && typeof source === 'object') {
    if ('clientX' in source && typeof source.clientX === 'number' && typeof source.clientY === 'number' && (source.clientX > 0 || source.clientY > 0)) {
      x = source.clientX;
      y = source.clientY;
    } else if ('getBoundingClientRect' in source && typeof (source as HTMLElement).getBoundingClientRect === 'function') {
      const rect = (source as HTMLElement).getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        x = rect.left + rect.width / 2;
        y = rect.top + rect.height / 2;
      }
    }
  }

  lastModalOrigin = {
    xPct: Math.max(8, Math.min(92, Math.round((x / vw) * 100))),
    yPct: Math.max(8, Math.min(92, Math.round((y / vh) * 100))),
    ts: Date.now()
  };
}

export function consumeModalOriginStyle(): React.CSSProperties | undefined {
  if (!lastModalOrigin) return undefined;
  const age = Date.now() - lastModalOrigin.ts;
  if (age > 750) {
    lastModalOrigin = null;
    return undefined;
  }
  const { xPct, yPct } = lastModalOrigin;
  lastModalOrigin = null;
  return {
    transformOrigin: `${xPct}% ${yPct}%`
  };
}

// ── Background Depth Scale for Bottom Sheets (#14) ────────────────────────────
let activeSheetDepthCount = 0;

export function acquireSheetDepth(): () => void {
  if (typeof document === 'undefined') return () => {};
  activeSheetDepthCount += 1;
  document.documentElement.dataset.npSheetDepth = 'true';
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeSheetDepthCount = Math.max(0, activeSheetDepthCount - 1);
    if (activeSheetDepthCount === 0) {
      delete document.documentElement.dataset.npSheetDepth;
    }
  };
}

// ── Product Card Collapse Event (#5) ──────────────────────────────────────────
export const CARD_COLLAPSE_EVENT = 'np-owner-card-collapse';

export function dispatchCardCollapse(productId: string): void {
  if (typeof window === 'undefined' || !productId) return;
  window.dispatchEvent(new CustomEvent(CARD_COLLAPSE_EVENT, { detail: { productId } }));
}

// ── Global Craft Toast Bus (#12) ──────────────────────────────────────────────
type ToastListener = (toasts: CraftToastItem[]) => void;

let toastList: CraftToastItem[] = [];
const toastListeners = new Set<ToastListener>();
let toastSeq = 0;

function emitToasts(): void {
  const snapshot = [...toastList];
  toastListeners.forEach((fn) => fn(snapshot));
}

export function subscribeCraftToasts(listener: ToastListener): () => void {
  toastListeners.add(listener);
  listener([...toastList]);
  return () => {
    toastListeners.delete(listener);
  };
}

export function pushCraftToast(opts: {
  title: string;
  message?: string;
  tone?: CraftToastTone;
  durationMs?: number;
}): string {
  const tone = opts.tone ?? 'info';
  const existing = toastList.find(
    (t) => t.tone === tone && t.title === opts.title && (t.message || '') === (opts.message || '')
  );
  if (existing) return existing.id;
  const id = `ct-${Date.now()}-${++toastSeq}`;
  const item: CraftToastItem = {
    id,
    title: opts.title,
    message: opts.message,
    tone,
    createdAt: Date.now(),
    durationMs: opts.durationMs ?? 3400
  };
  toastList = [item, ...toastList].slice(0, 4);
  emitToasts();
  return id;
}

export function dismissCraftToast(id: string): void {
  const next = toastList.filter((t) => t.id !== id);
  if (next.length !== toastList.length) {
    toastList = next;
    emitToasts();
  }
}
