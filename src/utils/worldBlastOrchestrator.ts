import type { CustomGridPack } from '../data/customGridPacks';
import {
  getActiveGridAudioStart,
  getGridAudioPlaybackElapsedMs,
  isGridAudioBufferCached,
  playAnticipationChargeHum,
  subscribeGridAudioStart,
  type GridAudioStartEvent,
} from './customGridAudio';
import {
  applyImmediateWorldSurface,
  clearWholeShowSeismic,
  triggerWholeShowSeismic,
  type WorldSensoryStyle,
} from './worldMotionPrefs';

export type WorldBlastPhase = 'idle' | 'buildup' | 'opaque-peak' | 'reveal' | 'settled';

export interface ActiveWorldBlastRequest {
  id: number;
  world: WorldSensoryStyle;
  packId: string;
  /** Viewport px origin (Grid 4 button center) */
  originX: number;
  originY: number;
  /** Target detonation time in ms from audio start (or from tap if music off) */
  impactMs: number;
  /** Whether we should lock timing to the live hardware Web Audio clock */
  syncToAudio: boolean;
  /** Audio token returned by playGridStageAudio (if pre-started synchronously on tap) */
  audioToken: number;
  /** True when replaying an already-settled dark world (keeps dark realm active during buildup) */
  isReplay: boolean;
  /** Optional callback executed strictly ONCE inside the 100% opaque Sakuga peak frame */
  onAtomicSwap?: () => void;
  /** Optional callback executed when detonation finishes & blast layer idles */
  onComplete?: () => void;
}

export interface WorldBlastSnapshot {
  id: number;
  world: WorldSensoryStyle | null;
  phase: WorldBlastPhase;
  originX: number;
  originY: number;
  buildupProgress: number;
  blastSec: number;
  buildupDurationMs?: number;
}

export const OPAQUE_SWAP_COMMIT_SEC = 0.044; // ~44ms into the 100% opaque 115ms peak flash
export const SAITAMA_SWAP_COMMIT_SEC = 0.24; // ~240ms after bass drop when rolling dust cloud reaches 100% screen coverage
export const SHOCKWAVE_RECOIL_SEC = 0.064;   // immediate blast-time seismic slam as flash parts
export const BLAST_TOTAL_DURATION_SEC = 1.24;
export const SAITAMA_BLAST_TOTAL_DURATION_SEC = 1.95;

type SnapshotListener = (snap: WorldBlastSnapshot) => void;
type RequestListener = (req: ActiveWorldBlastRequest | null) => void;
type AtomicSwapEventListener = (detail: { world: WorldSensoryStyle; blastId: number; isReplay: boolean }) => void;

let blastSeq = 0;
let currentRequest: ActiveWorldBlastRequest | null = null;
let currentSnapshot: WorldBlastSnapshot = {
  id: 0,
  world: null,
  phase: 'idle',
  originX: 200,
  originY: 88,
  buildupProgress: 0,
  blastSec: 0,
};

const snapshotListeners = new Set<SnapshotListener>();
const requestListeners = new Set<RequestListener>();
const atomicSwapListeners = new Set<AtomicSwapEventListener>();

export function getWorldStyleFromPack(pack: CustomGridPack | null | undefined): WorldSensoryStyle | null {
  const id = pack?.worldAnimation?.id;
  if (id === 'tsukuyomi') return 'tsukuyomi';
  if (id === 'baryon') return 'baryon';
  if (id === 'jiraiya-heaven') return 'jiraiya';
  if (id === 'hinata-love') return 'hinata';
  if (id === 'shadow-monarch') return 'shadow-monarch';
  if (id === 'saitama-quake') return 'saitama';
  return null;
}

export function setBlastShellLock(locked: boolean): void {
  if (typeof document === 'undefined') return;
  const shell = document.getElementById('np-app-shell');
  if (!shell) return;
  if (locked) {
    shell.classList.add('np-world-blast-active');
  } else {
    shell.classList.remove('np-world-blast-active');
  }
}

let interactionLocked = false;
let interactionLockWatchdog: number | null = null;

const BLOCKED_POINTER_EVENTS: ReadonlyArray<keyof WindowEventMap> = [
  'pointerdown',
  'pointerup',
  'click',
  'dblclick',
  'mousedown',
  'mouseup',
  'touchstart',
  'touchmove',
  'touchend',
  'contextmenu',
  'wheel',
];

const BLOCKED_KEY_EVENTS: ReadonlyArray<keyof WindowEventMap> = [
  'keydown',
  'keyup',
  'keypress',
];

function blockBlastPointerOrScroll(ev: Event): void {
  if (!interactionLocked) return;
  if (ev.cancelable) ev.preventDefault();
  ev.stopPropagation();
  if (typeof ev.stopImmediatePropagation === 'function') {
    ev.stopImmediatePropagation();
  }
}

function blockBlastKeyboard(ev: Event): void {
  if (!interactionLocked) return;
  const ke = ev as KeyboardEvent;
  // Preserve browser-level reload/devtools/navigation shortcuts so users are never trapped
  if (
    ke.key === 'F5' ||
    ke.key === 'F12' ||
    ((ke.ctrlKey || ke.metaKey) && ['r', 'l', 'w', 't'].includes(String(ke.key || '').toLowerCase()))
  ) {
    return;
  }
  if (ke.cancelable) ke.preventDefault();
  ke.stopPropagation();
  if (typeof ke.stopImmediatePropagation === 'function') {
    ke.stopImmediatePropagation();
  }
}

function clearInteractionWatchdog(): void {
  if (interactionLockWatchdog !== null && typeof window !== 'undefined') {
    window.clearTimeout(interactionLockWatchdog);
    interactionLockWatchdog = null;
  }
}

export function isBlastInteractionLocked(): boolean {
  return interactionLocked;
}

export function setBlastInteractionLock(locked: boolean, maxDurationMs = 9500): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    interactionLocked = locked;
    return;
  }
  clearInteractionWatchdog();
  const root = document.documentElement;
  if (locked) {
    if (!interactionLocked) {
      interactionLocked = true;
      root.classList.add('np-world-blast-locked');
      root.setAttribute('data-world-blast-locked', 'true');
      const activeEl = document.activeElement;
      if (activeEl instanceof HTMLElement && activeEl !== document.body) {
        try {
          activeEl.blur();
        } catch {
          /* ignore */
        }
      }
      for (const type of BLOCKED_POINTER_EVENTS) {
        window.addEventListener(type, blockBlastPointerOrScroll, { capture: true, passive: false });
      }
      for (const type of BLOCKED_KEY_EVENTS) {
        window.addEventListener(type, blockBlastKeyboard, { capture: true, passive: false });
      }
    }
    const safeMs = Math.max(1800, Math.min(15000, Math.round(maxDurationMs)));
    interactionLockWatchdog = window.setTimeout(() => {
      interactionLockWatchdog = null;
      setBlastInteractionLock(false);
    }, safeMs);
  } else {
    if (interactionLocked) {
      interactionLocked = false;
      for (const type of BLOCKED_POINTER_EVENTS) {
        window.removeEventListener(type, blockBlastPointerOrScroll, true);
      }
      for (const type of BLOCKED_KEY_EVENTS) {
        window.removeEventListener(type, blockBlastKeyboard, true);
      }
    }
    root.classList.remove('np-world-blast-locked');
    root.removeAttribute('data-world-blast-locked');
  }
}

export function getCurrentWorldBlastSnapshot(): WorldBlastSnapshot {
  return currentSnapshot;
}

export function getActiveWorldBlastRequest(): ActiveWorldBlastRequest | null {
  return currentRequest;
}

export function isWorldBlastRunning(): boolean {
  return (
    currentSnapshot.phase === 'buildup' ||
    currentSnapshot.phase === 'opaque-peak' ||
    currentSnapshot.phase === 'reveal'
  );
}

export function subscribeWorldBlastSnapshot(listener: SnapshotListener): () => void {
  snapshotListeners.add(listener);
  return () => {
    snapshotListeners.delete(listener);
  };
}

export function subscribeWorldBlastRequest(listener: RequestListener): () => void {
  requestListeners.add(listener);
  return () => {
    requestListeners.delete(listener);
  };
}

export function subscribeAtomicWorldSwap(listener: AtomicSwapEventListener): () => void {
  atomicSwapListeners.add(listener);
  return () => {
    atomicSwapListeners.delete(listener);
  };
}

export function publishBlastSnapshot(next: WorldBlastSnapshot): void {
  currentSnapshot = next;
  if (next.phase === 'settled' || next.phase === 'idle') {
    if (next.phase === 'settled' && currentRequest && currentRequest.id === next.id) {
      currentRequest = null;
    }
    setBlastInteractionLock(false);
  }
  snapshotListeners.forEach((fn) => {
    try {
      fn(next);
    } catch {
      // Isolate listener errors
    }
  });
}

export function notifyAtomicSwapCommitted(
  world: WorldSensoryStyle,
  blastId: number,
  isReplay: boolean
): void {
  // Apply immediate dark world surface class while viewport is 100% covered by opaque Sakuga flash
  applyImmediateWorldSurface(world, true);
  atomicSwapListeners.forEach((fn) => {
    try {
      fn({ world, blastId, isReplay });
    } catch {
      // Isolate listener errors
    }
  });
}

/**
 * Triggers a synchronized WebGL2 GPU blast + opaque Sakuga peak atomic UI swap.
 */
export function triggerWorldBlast(params: {
  world: WorldSensoryStyle;
  pack: CustomGridPack;
  originX: number;
  originY: number;
  musicEnabled: boolean;
  audioToken?: number;
  isReplay?: boolean;
  onAtomicSwap?: () => void;
  onComplete?: () => void;
}): number {
  const id = ++blastSeq;
  const worldAnim = params.pack.worldAnimation;
  const impactMs = params.musicEnabled
    ? (worldAnim?.musicSyncDelayMs ?? 1700)
    : (worldAnim?.silentDelayMs ?? 280);

  const req: ActiveWorldBlastRequest = {
    id,
    world: params.world,
    packId: params.pack.id,
    originX: params.originX,
    originY: params.originY,
    impactMs: Math.max(180, impactMs),
    syncToAudio: params.musicEnabled,
    audioToken: params.audioToken ?? 0,
    isReplay: Boolean(params.isReplay),
    onAtomicSwap: params.onAtomicSwap,
    onComplete: params.onComplete,
  };

  currentRequest = req;
  if (params.world !== 'jiraiya' && params.world !== 'saitama') {
    setBlastShellLock(true);
  }
  const blastDurMs =
    params.world === 'saitama'
      ? Math.ceil(SAITAMA_BLAST_TOTAL_DURATION_SEC * 1000)
      : Math.ceil(BLAST_TOTAL_DURATION_SEC * 1000);
  setBlastInteractionLock(true, req.impactMs + 780 + blastDurMs + 1800);

  // If music is ON and Slot 4 buffer wasn't cached yet on a cold connection, bridge with a soft
  // synthesized charge hum so the tap has instant game-like audio response with zero dead silence.
  if (
    params.musicEnabled &&
    params.world !== 'shadow-monarch' &&
    params.world !== 'saitama' &&
    !isGridAudioBufferCached(params.pack, 4)
  ) {
    playAnticipationChargeHum(params.world, Math.min(520, req.impactMs));
  }

  publishBlastSnapshot({
    id,
    world: params.world,
    phase: 'buildup',
    originX: params.originX,
    originY: params.originY,
    buildupProgress: 0,
    blastSec: 0,
    buildupDurationMs: req.impactMs,
  });

  requestListeners.forEach((fn) => {
    try {
      fn(req);
    } catch {
      // Isolate
    }
  });

  return id;
}

/**
 * Immediately aborts any running blast (e.g. customer tapped Grid 1/2/3 or closed pop-ups).
 * When `onlyWorld` is provided, only cancels if the currently running blast belongs to that world
 * so inactive mounted overlays can never sabotage another world's active transition.
 */
export function cancelWorldBlast(onlyWorld?: WorldSensoryStyle): void {
  if (onlyWorld) {
    const activeWorld = currentRequest?.world ?? currentSnapshot.world;
    if (activeWorld !== onlyWorld) return;
  }
  blastSeq += 1;
  currentRequest = null;
  setBlastShellLock(false);
  setBlastInteractionLock(false);
  clearWholeShowSeismic();
  publishBlastSnapshot({
    id: blastSeq,
    world: null,
    phase: 'idle',
    originX: 200,
    originY: 88,
    buildupProgress: 0,
    blastSec: 0,
  });
  requestListeners.forEach((fn) => {
    try {
      fn(null);
    } catch {
      // Isolate
    }
  });
}

/**
 * Helper used by WorldBlastStage to resolve real audio playback elapsed time vs local clock.
 */
export function sampleBlastAudioElapsedMs(req: ActiveWorldBlastRequest): number | null {
  if (!req.syncToAudio) return null;
  const activeStart = getActiveGridAudioStart();
  if (!activeStart) return null;
  if (activeStart.packId !== req.packId || activeStart.slot !== 4) return null;
  if (req.audioToken > 0 && activeStart.token !== req.audioToken) return null;
  return getGridAudioPlaybackElapsedMs(activeStart.token);
}

/**
 * Fires synchronized whole-viewport seismic recoil right as the blast breaks open
 * (matching the slow-draining camera shake tail; haptics fire at exact Frame 0 detonation).
 */
export function fireWorldBlastRecoil(
  world: WorldSensoryStyle,
  schedule: (fn: () => void, ms: number) => void
): void {
  const durMs =
    world === 'baryon'
      ? 1680
      : world === 'jiraiya'
      ? 1600
      : world === 'shadow-monarch'
      ? 1580
      : world === 'saitama'
      ? 1520
      : world === 'hinata'
      ? 1450
      : 1650;
  triggerWholeShowSeismic(world, durMs, schedule);
}

export { subscribeGridAudioStart, type GridAudioStartEvent };
