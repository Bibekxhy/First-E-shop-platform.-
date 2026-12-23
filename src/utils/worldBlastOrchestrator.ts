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
export const SHOCKWAVE_RECOIL_SEC = 0.064;   // immediate blast-time seismic slam as flash parts
export const BLAST_TOTAL_DURATION_SEC = 1.24;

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
  if (params.world !== 'jiraiya') {
    setBlastShellLock(true);
  }

  // If music is ON and Slot 4 buffer wasn't cached yet on a cold connection, bridge with a soft
  // synthesized charge hum so the tap has instant game-like audio response with zero dead silence.
  if (params.musicEnabled && !isGridAudioBufferCached(params.pack, 4)) {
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
  const durMs = world === 'baryon' ? 1680 : world === 'jiraiya' ? 1600 : world === 'hinata' ? 1450 : 1650;
  triggerWholeShowSeismic(world, durMs, schedule);
}

export { subscribeGridAudioStart, type GridAudioStartEvent };
