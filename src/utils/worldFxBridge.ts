import type { CustomGridPack } from '../data/customGridPacks';
import type { WorldSensoryStyle } from './worldMotionPrefs';

/**
 * Tiny zero-dependency runtime bridge between core boot modules (StoreContext,
 * App, StoreHeader, MobileStickyBagBar) and the heavy lazy-loaded audio/blast
 * engines (`customGridAudio.ts` and `worldBlastOrchestrator.ts`).
 *
 * Default customers never download Web Audio synth or WebGL blast orchestration
 * on initial page load; once a customer opts into Grid animations or music,
 * those engines register their live handlers here on module load.
 */

type StopAudioFn = () => void;
type BlastRunningListener = (running: boolean) => void;

interface WorldBlastControl {
  cancel: (onlyWorld?: WorldSensoryStyle) => void;
  isRunning: () => boolean;
  subscribeRunning: (listener: BlastRunningListener) => () => void;
}

let stopAudioImpl: StopAudioFn | null = null;
let blastControlImpl: WorldBlastControl | null = null;
let blastControlUnsub: (() => void) | null = null;
const blastRunningListeners = new Set<BlastRunningListener>();

export function getWorldStyleFromPack(
  pack: CustomGridPack | null | undefined
): WorldSensoryStyle | null {
  const id = pack?.worldAnimation?.id;
  if (id === 'tsukuyomi') return 'tsukuyomi';
  if (id === 'baryon') return 'baryon';
  if (id === 'jiraiya-heaven') return 'jiraiya';
  if (id === 'hinata-love') return 'hinata';
  if (id === 'shadow-monarch') return 'shadow-monarch';
  if (id === 'saitama-quake') return 'saitama';
  return null;
}

export function registerGridAudioStop(fn: StopAudioFn): void {
  stopAudioImpl = fn;
}

export function stopGridAudioIfLoaded(): void {
  if (stopAudioImpl) {
    stopAudioImpl();
  }
}

export function registerWorldBlastControl(ctrl: WorldBlastControl): void {
  if (blastControlUnsub) {
    blastControlUnsub();
    blastControlUnsub = null;
  }
  blastControlImpl = ctrl;
  blastControlUnsub = ctrl.subscribeRunning((running) => {
    blastRunningListeners.forEach((fn) => {
      try {
        fn(running);
      } catch {
        // Isolate subscriber errors
      }
    });
  });
}

export function cancelWorldBlastIfLoaded(onlyWorld?: WorldSensoryStyle): void {
  if (blastControlImpl) {
    blastControlImpl.cancel(onlyWorld);
  }
}

export function isWorldBlastRunningFast(): boolean {
  return blastControlImpl ? blastControlImpl.isRunning() : false;
}

export function subscribeWorldBlastRunning(listener: BlastRunningListener): () => void {
  blastRunningListeners.add(listener);
  return () => {
    blastRunningListeners.delete(listener);
  };
}
