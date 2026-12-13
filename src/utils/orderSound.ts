/**
 * Order confirmation & notification sound effects.
 * - Order placed sound: plays the custom uploaded notification chime asset
 *   (`/assets/aistudio/mixkit-positive-notification-951_651080b1.wav`) with
 *   instant reset & Web Audio crystal-bell fallback if playback is blocked.
 * - Notification chime helpers: warm mid-range sine helpers shared with orderNotifications.ts.
 */

export const ORDER_PLACED_SOUND_URL = '/assets/aistudio/mixkit-positive-notification-951_651080b1.wav';

let sharedAudioCtx: AudioContext | null = null;
let orderAudioEl: HTMLAudioElement | null = null;

const getOrderAudioElement = (): HTMLAudioElement | null => {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!orderAudioEl) {
    orderAudioEl = new Audio(ORDER_PLACED_SOUND_URL);
    orderAudioEl.preload = 'auto';
    orderAudioEl.volume = 1.0;
  }
  return orderAudioEl;
};

// Warm up the audio asset in the background in browser environments so first play is instant
if (typeof window !== 'undefined' && typeof Audio !== 'undefined') {
  try {
    getOrderAudioElement();
  } catch {
    // Ignore in restricted environments
  }
}

export const getSharedAudioContext = (): AudioContext | null => {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
};

export const scheduleSoftSineNote = (
  ctx: AudioContext,
  dest: AudioNode,
  freq: number,
  startAt: number,
  peakGain: number,
  attackSec: number,
  decaySec: number
): void => {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, startAt);

  // Soft, rounded attack prevents harsh transient clicks on speakers/earbuds
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.linearRampToValueAtTime(peakGain, startAt + attackSec);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + attackSec + decaySec);

  osc.connect(gain);
  gain.connect(dest);

  osc.start(startAt);
  osc.stop(startAt + attackSec + decaySec + 0.03);
};

const scheduleBellTone = (
  ctx: AudioContext,
  dest: AudioNode,
  freq: number,
  startAt: number,
  peakGain: number,
  decaySec: number,
  type: OscillatorType = 'sine'
): void => {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, startAt);

  const attackSec = 0.005;
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.linearRampToValueAtTime(peakGain, startAt + attackSec);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + attackSec + decaySec);

  osc.connect(gain);
  gain.connect(dest);

  osc.start(startAt);
  osc.stop(startAt + attackSec + decaySec + 0.04);
};

export const createWarmChain = (
  ctx: AudioContext,
  masterGainValue: number,
  cutoffHz = 1500
): AudioNode => {
  const now = ctx.currentTime;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoffHz, now);
  filter.Q.setValueAtTime(0.5, now);

  const master = ctx.createGain();
  master.gain.setValueAtTime(masterGainValue, now);

  filter.connect(master);
  master.connect(ctx.destination);
  return filter;
};

const createCrispBellChain = (
  ctx: AudioContext,
  masterGainValue = 1.0,
  cutoffHz = 5800
): AudioNode => {
  const now = ctx.currentTime;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoffHz, now);
  filter.Q.setValueAtTime(0.7, now);

  const master = ctx.createGain();
  master.gain.setValueAtTime(masterGainValue, now);

  if (typeof ctx.createDynamicsCompressor === 'function') {
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-14, now);
    compressor.knee.setValueAtTime(12, now);
    compressor.ratio.setValueAtTime(4, now);
    compressor.attack.setValueAtTime(0.003, now);
    compressor.release.setValueAtTime(0.18, now);
    filter.connect(compressor);
    compressor.connect(master);
  } else {
    filter.connect(master);
  }

  master.connect(ctx.destination);
  return filter;
};

const playFallbackBell = (): void => {
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;

    const trigger = () => {
      const now = ctx.currentTime;
      const chain = createCrispBellChain(ctx, 1.0, 5800);

      scheduleBellTone(ctx, chain, 783.99, now, 0.36, 0.24, 'sine');
      scheduleBellTone(ctx, chain, 1567.98, now, 0.11, 0.16, 'sine');

      const secondAt = now + 0.085;
      scheduleBellTone(ctx, chain, 987.77, secondAt, 0.38, 0.28, 'sine');
      scheduleBellTone(ctx, chain, 1975.53, secondAt, 0.11, 0.18, 'sine');

      const thirdAt = now + 0.175;
      scheduleBellTone(ctx, chain, 1174.66, thirdAt, 0.38, 0.62, 'sine');
      scheduleBellTone(ctx, chain, 1567.98, thirdAt, 0.48, 0.85, 'sine');
    };

    if (ctx.state === 'suspended') {
      void ctx.resume().then(trigger).catch(() => {});
    } else {
      trigger();
    }
  } catch {
    // Ignore audio errors on restricted or unsupported environments
  }
};

/**
 * Plays the custom uploaded notification chime when a customer places an order,
 * falling back to the synthesized bell ding if the audio element cannot play.
 */
export const playOrderPlacedSound = (): void => {
  try {
    const audio = getOrderAudioElement();
    if (!audio) {
      playFallbackBell();
      return;
    }

    audio.pause();
    try {
      audio.currentTime = 0;
    } catch {
      // Ignore if media hasn't loaded metadata yet
    }
    audio.volume = 1.0;

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        playFallbackBell();
      });
    }
  } catch {
    playFallbackBell();
  }
};
