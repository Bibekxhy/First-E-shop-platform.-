import {
  getCustomGridAudioUrl,
  getCustomGridPowerTier,
  hasCustomGridAudio,
  type CustomGridPack,
  type GridColumnSlot
} from '../data/customGridPacks';
import {
  isPreviewProxyHost,
  isRateLimited,
  noteRateLimit
} from './rateLimitBackoff';
import { registerGridAudioStop } from './worldFxBridge';

const LEGACY_SHARED_KEYS = [
  'np_customer_grid_music_v1',
  'np_customer_grid_animations_v1'
] as const;

const SFX_GAIN = 0.82;
const CLIMAX_GAIN = 0.88;
const INTERRUPT_FADE_SEC = 0.04;
const MAX_CACHED_AUDIO_BUFFERS = 24;
const TSUKUYOMI_CROW_SFX_URL = '/assets/category-audio/itachi-uchiha/crow-flock.mp3?v=20261223a';
const TSUKUYOMI_CROW_GAIN = 1.35;
const BARYON_SURGE_SFX_URL = '/assets/category-audio/naruto-uzumaki-2/baryon-surge.mp3?v=20261223a';
const BARYON_SURGE_GAIN = 0.86;
const SAITAMA_CRACK_SFX_URL = '/assets/category-audio/saitama/cracks.mp3?v=20261226a';
const SAITAMA_CRACK_GAIN = 0.96;

let audioCtx: AudioContext | null = null;
let masterAnalyser: AnalyserNode | null = null;
let masterAnalyserCtx: AudioContext | null = null;
let analyserBins: Uint8Array<ArrayBuffer> | null = null;
let smoothedBassAvg = 0;
let smoothedEnergy = 0;
let smoothedBass = 0;
let smoothedMid = 0;
let smoothedBeat = 0;
const bufferCache = new Map<string, AudioBuffer>();
const inflightFetches = new Map<string, Promise<AudioBuffer | null>>();

export interface GridAudioEnergySample {
  /** Normalized sub-bass / kick energy [0..1] */
  bass: number;
  /** Normalized mid / vocal presence energy [0..1] */
  mid: number;
  /** Combined spectral energy [0..1] */
  energy: number;
  /** Transient beat/drop punch spike [0..1] */
  beat: number;
}

export interface GridAudioStartEvent {
  packId: string;
  slot: GridColumnSlot;
  token: number;
  startedAtMs: number;
  /** High-precision AudioContext start time (seconds); null if HTMLAudio fallback was used */
  audioCtxStartSec: number | null;
  /** Hardware output/base latency compensation (seconds) */
  latencySec: number;
}

type GridAudioStartListener = (event: GridAudioStartEvent) => void;

export interface AudioGainCurvePoint {
  /** Offset in milliseconds from exact audio track start (t = 0ms) */
  atMs: number;
  /** Target linear gain multiplier (values > 1.0 are gently protected by a soft limiter) */
  gain: number;
  /** Ramp shape from previous point to this point */
  ramp?: 'set' | 'linear' | 'exponential';
}

let activeSource: AudioBufferSourceNode | null = null;
let activeGain: GainNode | null = null;
let activeHtmlAudio: HTMLAudioElement | null = null;
let activeHtmlCurveRaf: number | null = null;
let activeCrowHtmlAudio: HTMLAudioElement | null = null;
let primedCrowHtmlAudio: HTMLAudioElement | null = null;
let activeBaryonHtmlAudio: HTMLAudioElement | null = null;
let primedBaryonHtmlAudio: HTMLAudioElement | null = null;
let activeSaitamaCrackHtmlAudio: HTMLAudioElement | null = null;
let primedSaitamaCrackHtmlAudio: HTMLAudioElement | null = null;
let activeHumOsc: OscillatorNode | null = null;
let activeHumGain: GainNode | null = null;
const activeOverlaySfx = new Set<{ src: AudioBufferSourceNode; gain: GainNode }>();
let activePlayToken = 0;
let activeCtxStartSec: number | null = null;
let activeLatencySec = 0;
let lastAudioStart: GridAudioStartEvent | null = null;
let lastPlayRequest: { packId: string; slot: GridColumnSlot; requestedAtMs: number; token: number } | null = null;
const audioStartListeners = new Set<GridAudioStartListener>();
let autoUnlockAttached = false;
let visibilityStopAttached = false;

function cancelActiveHtmlGainCurve(): void {
  if (activeHtmlCurveRaf !== null && typeof window !== 'undefined') {
    window.cancelAnimationFrame(activeHtmlCurveRaf);
    activeHtmlCurveRaf = null;
  }
}

/**
 * Schedules a sample-accurate multi-point volume envelope curve anchored strictly to the
 * active track's hardware AudioContext start time (with smooth rAF interpolation on HTMLAudio fallback).
 * Used by SaitamaWorldOverlay to lift the punch impact transient, carve the pre-drop tension dip,
 * and taper the dark bass drop seamlessly as the dust clears.
 */
export function applyActiveGridAudioGainCurve(
  points: readonly AudioGainCurvePoint[],
  expectedPackId?: string,
  expectedSlot?: GridColumnSlot
): boolean {
  if (points.length === 0) return false;
  if (
    expectedPackId &&
    lastAudioStart &&
    (lastAudioStart.packId !== expectedPackId ||
      (expectedSlot !== undefined && lastAudioStart.slot !== expectedSlot))
  ) {
    return false;
  }

  const ctx = getAudioContext();
  if (ctx && activeGain && activeCtxStartSec !== null && ctx.state === 'running') {
    try {
      const now = ctx.currentTime;
      const anchorSec = activeCtxStartSec;
      const g = activeGain.gain;
      g.cancelScheduledValues(now);

      // Compute interpolated gain right at `now` so scheduling mid-playback never clicks
      const elapsedMs = Math.max(0, (now - anchorSec) * 1000);
      let currentTarget = Math.max(0.0001, g.value || points[0].gain);
      for (let i = 0; i < points.length; i++) {
        const pt = points[i];
        if (pt.atMs <= elapsedMs) {
          currentTarget = Math.max(0.0001, pt.gain);
        } else {
          if (i > 0) {
            const prev = points[i - 1];
            const span = Math.max(1, pt.atMs - prev.atMs);
            const t = Math.max(0, Math.min(1, (elapsedMs - prev.atMs) / span));
            currentTarget = Math.max(0.0001, prev.gain + (pt.gain - prev.gain) * t);
          }
          break;
        }
      }
      g.setValueAtTime(currentTarget, now);

      for (let i = 0; i < points.length; i++) {
        const pt = points[i];
        const targetSec = anchorSec + pt.atMs * 0.001;
        if (targetSec <= now + 0.002) continue;
        const safeGain = Math.max(0.0001, Math.min(1.6, pt.gain));
        const ramp = pt.ramp ?? 'linear';
        if (ramp === 'set') {
          g.setValueAtTime(safeGain, targetSec);
        } else if (ramp === 'exponential') {
          g.exponentialRampToValueAtTime(safeGain, targetSec);
        } else {
          g.linearRampToValueAtTime(safeGain, targetSec);
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  // HTMLAudioElement fallback: interpolate curve cleanly in rAF (clamped to [0..1])
  if (activeHtmlAudio && typeof window !== 'undefined') {
    const el = activeHtmlAudio;
    const token = activePlayToken;
    cancelActiveHtmlGainCurve();
    const maxMs = points[points.length - 1].atMs;

    const sampleCurve = (ms: number): number => {
      if (ms <= points[0].atMs) return points[0].gain;
      for (let i = 1; i < points.length; i++) {
        const p0 = points[i - 1];
        const p1 = points[i];
        if (ms <= p1.atMs) {
          const span = Math.max(1, p1.atMs - p0.atMs);
          const t = Math.max(0, Math.min(1, (ms - p0.atMs) / span));
          if (p1.ramp === 'set') return p0.gain;
          if (p1.ramp === 'exponential') {
            const a = Math.max(0.001, p0.gain);
            const b = Math.max(0.001, p1.gain);
            return a * Math.pow(b / a, t);
          }
          return p0.gain + (p1.gain - p0.gain) * t;
        }
      }
      return points[points.length - 1].gain;
    };

    const tickVol = () => {
      if (token !== activePlayToken || activeHtmlAudio !== el || el.paused || el.ended) {
        activeHtmlCurveRaf = null;
        return;
      }
      const ms = (Number.isFinite(el.currentTime) ? el.currentTime : 0) * 1000;
      const gainVal = sampleCurve(ms);
      try {
        el.volume = Math.max(0, Math.min(1, gainVal * 0.86));
      } catch {
        // Ignore restricted audio element volume changes
      }
      if (ms < maxMs + 80) {
        activeHtmlCurveRaf = window.requestAnimationFrame(tickVol);
      } else {
        activeHtmlCurveRaf = null;
      }
    };
    activeHtmlCurveRaf = window.requestAnimationFrame(tickVol);
    return true;
  }

  return false;
}

function nowPerfMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function getHardwareLatencySec(ctx: AudioContext): number {
  const ext = ctx as AudioContext & { outputLatency?: number; baseLatency?: number };
  const raw =
    typeof ext.outputLatency === 'number' && ext.outputLatency > 0
      ? ext.outputLatency
      : typeof ext.baseLatency === 'number' && ext.baseLatency > 0
      ? ext.baseLatency
      : 0;
  return Math.min(0.25, Math.max(0, raw));
}

function getAudioOutputNode(ctx: AudioContext): AudioNode {
  if (masterAnalyser && masterAnalyserCtx === ctx) {
    return masterAnalyser;
  }
  try {
    if (typeof ctx.createAnalyser === 'function') {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      analyser.minDecibels = -85;
      analyser.maxDecibels = -12;
      analyser.connect(ctx.destination);
      masterAnalyser = analyser;
      masterAnalyserCtx = ctx;
      analyserBins = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      return analyser;
    }
  } catch {
    // Fallback directly to destination if analyser creation fails
  }
  return ctx.destination;
}

/**
 * Returns true if any Web Audio grid track, overlay SFX, or synth is currently sounding.
 */
export function isGridAudioActivelyPlaying(): boolean {
  return Boolean(
    activeSource !== null ||
    activeHtmlAudio !== null ||
    activeHumOsc !== null ||
    activeOverlaySfx.size > 0
  );
}

/**
 * Zero-allocation real-time FFT audio energy & beat transient sampler for WebGL2 shaders.
 * Smoothly decays to 0 when music is muted or idle so shaders never jitter.
 */
export function sampleGridAudioEnergy(out: GridAudioEnergySample): GridAudioEnergySample {
  if (
    !masterAnalyser ||
    !analyserBins ||
    !audioCtx ||
    audioCtx.state !== 'running' ||
    !isGridAudioActivelyPlaying()
  ) {
    smoothedBass *= 0.84;
    smoothedMid *= 0.84;
    smoothedEnergy *= 0.84;
    smoothedBeat *= 0.76;
    smoothedBassAvg *= 0.9;
    if (smoothedEnergy < 0.004) {
      smoothedBass = 0;
      smoothedMid = 0;
      smoothedEnergy = 0;
      smoothedBeat = 0;
    }
    out.bass = smoothedBass;
    out.mid = smoothedMid;
    out.energy = smoothedEnergy;
    out.beat = smoothedBeat;
    return out;
  }

  masterAnalyser.getByteFrequencyData(analyserBins);
  const len = analyserBins.length; // 128 bins (~187Hz/bin at 48kHz)
  let bassSum = 0;
  const bassEnd = Math.min(len, 7);
  for (let i = 1; i < bassEnd; i++) {
    bassSum += analyserBins[i];
  }
  const rawBass = Math.min(1, (bassSum / Math.max(1, (bassEnd - 1) * 255)) * 1.45);

  let midSum = 0;
  const midEnd = Math.min(len, 28);
  for (let i = bassEnd; i < midEnd; i++) {
    midSum += analyserBins[i];
  }
  const rawMid = Math.min(1, (midSum / Math.max(1, (midEnd - bassEnd) * 255)) * 1.55);

  const rawEnergy = Math.min(1, rawBass * 0.58 + rawMid * 0.42);
  // Transient beat kick detector against rolling average
  const delta = Math.max(0, rawBass - smoothedBassAvg - 0.045);
  const rawBeat = Math.min(1, delta * 4.4);
  smoothedBassAvg = smoothedBassAvg * 0.88 + rawBass * 0.12;

  smoothedBass = smoothedBass * 0.48 + rawBass * 0.52;
  smoothedMid = smoothedMid * 0.52 + rawMid * 0.48;
  smoothedEnergy = smoothedEnergy * 0.5 + rawEnergy * 0.5;
  smoothedBeat = Math.max(rawBeat, smoothedBeat * 0.8);

  out.bass = smoothedBass;
  out.mid = smoothedMid;
  out.energy = smoothedEnergy;
  out.beat = smoothedBeat;
  return out;
}

/**
 * Returns the most recent confirmed audio playback start event (cleared on stopGridAudio).
 */
export function getActiveGridAudioStart(): GridAudioStartEvent | null {
  return lastAudioStart;
}

/**
 * Returns the active playback token (monotonically increasing per play/stop).
 */
export function getActiveGridAudioToken(): number {
  return activePlayToken;
}

/**
 * Returns true if the given pack+slot audio was already requested very recently
 * (e.g. synchronously inside StoreHeader tap handler before CustomerGridPopupHud effect runs).
 */
export function wasGridAudioRecentlyRequested(
  packId: string,
  slot: GridColumnSlot,
  windowMs = 650
): boolean {
  if (!lastPlayRequest) return false;
  if (lastPlayRequest.packId !== packId || lastPlayRequest.slot !== slot) return false;
  if (lastPlayRequest.token !== activePlayToken) return false;
  const elapsed = nowPerfMs() - lastPlayRequest.requestedAtMs;
  if (elapsed < windowMs) return true;
  // Never interrupt an active Slot 4 climax blast + overlay SFX when deferred 4-col swap commits (up to ~6s for ARISE)!
  if (slot === 4 && elapsed < 7800 && (activeSource !== null || activeHtmlAudio !== null)) {
    return true;
  }
  return false;
}

/**
 * Returns true if the decoded AudioBuffer for a pack slot is already warm in memory (zero-latency fire).
 */
export function isGridAudioBufferCached(
  pack: CustomGridPack | null | undefined,
  slot: GridColumnSlot
): boolean {
  if (!pack) return false;
  const url = getCustomGridAudioUrl(pack, slot);
  return Boolean(url && bufferCache.has(url));
}

/**
 * Sample-accurate elapsed audio playback time in milliseconds driven directly by
 * `AudioContext.currentTime - hardwareLatency` (or HTMLAudio.currentTime fallback).
 * Returns null if playback has not started or the token is no longer active.
 */
export function getGridAudioPlaybackElapsedMs(expectedToken?: number): number | null {
  if (expectedToken !== undefined && expectedToken !== activePlayToken) return null;
  if (!lastAudioStart) return null;
  if (expectedToken !== undefined && lastAudioStart.token !== expectedToken) return null;

  if (audioCtx && activeSource && activeCtxStartSec !== null) {
    const elapsedSec = audioCtx.currentTime - activeCtxStartSec - activeLatencySec;
    return Math.max(0, elapsedSec * 1000);
  }
  if (activeHtmlAudio) {
    const t = activeHtmlAudio.currentTime;
    if (Number.isFinite(t) && t >= 0) {
      return t * 1000;
    }
  }
  return Math.max(0, nowPerfMs() - lastAudioStart.startedAtMs);
}

/**
 * Subscribes to exact audio playback start events (fired when Web Audio starts or HTMLAudio emits 'playing').
 */
export function subscribeGridAudioStart(listener: GridAudioStartListener): () => void {
  audioStartListeners.add(listener);
  return () => {
    audioStartListeners.delete(listener);
  };
}

function stopAnticipationHum(): void {
  if (activeHumOsc && activeHumGain) {
    const osc = activeHumOsc;
    const gain = activeHumGain;
    activeHumOsc = null;
    activeHumGain = null;
    try {
      const ctx = getAudioContext();
      if (ctx) {
        const now = ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0, now + 0.04);
        osc.stop(now + 0.05);
      } else {
        osc.stop();
      }
    } catch {
      // Ignore already-stopped oscillator
    }
  }
}

/**
 * Subtle synthesized Web Audio energy swell used ONLY as a zero-dead-air bridge if a cold
 * connection is still downloading Slot 4 audio for >100ms. Stops the instant real audio begins.
 */
export function playAnticipationChargeHum(
  worldStyle: 'tsukuyomi' | 'baryon' | 'jiraiya' | 'hinata' = 'tsukuyomi',
  durationMs = 450
): void {
  const ctx = getAudioContext();
  if (!ctx || ctx.state !== 'running') return;
  stopAnticipationHum();
  try {
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    const baseHz =
      worldStyle === 'baryon' ? 88 : worldStyle === 'jiraiya' ? 146 : worldStyle === 'hinata' ? 196 : 74;
    const peakHz = baseHz * 2.15;
    const durSec = Math.max(0.18, Math.min(1.2, durationMs / 1000));
    const now = ctx.currentTime;

    osc.type = worldStyle === 'hinata' || worldStyle === 'jiraiya' ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(baseHz, now);
    osc.frequency.exponentialRampToValueAtTime(peakHz, now + durSec);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(340, now);
    filter.frequency.exponentialRampToValueAtTime(1400, now + durSec);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.085, now + durSec * 0.72);
    gain.gain.linearRampToValueAtTime(0.001, now + durSec);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(getAudioOutputNode(ctx));

    osc.onended = () => {
      if (activeHumOsc === osc) {
        activeHumOsc = null;
        activeHumGain = null;
      }
    };

    activeHumOsc = osc;
    activeHumGain = gain;
    osc.start(now);
    osc.stop(now + durSec + 0.02);
  } catch {
    // Non-critical bridge hum
  }
}

/**
 * Intentionally silent during buildup so Itachi's original "Mangekyō Sharingan" voice in 4.mp3 stays crisp.
 */
export function triggerTsukuyomiEyeLockAudio(_durationMs = 420): void {
  // Original 4.mp3 carries the vocal buildup cleanly.
}

/**
 * Eagerly fetches & decodes Itachi's realistic stereo Japanese Crow Flock MP3 into Web Audio RAM
 * and primes a standby HTMLAudioElement so detonation crow caws NEVER miss or stall.
 */
export function preloadTsukuyomiShatterSfx(): void {
  if (typeof window === 'undefined') return;
  if (!bufferCache.has(TSUKUYOMI_CROW_SFX_URL)) {
    void loadAudioBuffer(TSUKUYOMI_CROW_SFX_URL);
  }
  if (!primedCrowHtmlAudio) {
    try {
      const el = new window.Audio(TSUKUYOMI_CROW_SFX_URL);
      el.preload = 'auto';
      el.volume = 1;
      primedCrowHtmlAudio = el;
    } catch {
      // Ignore if Audio constructor unavailable
    }
  }
}

/**
 * Eagerly fetches & decodes Naruto's Baryon Mode nuclear sub-drop & blazing flame rush MP3
 * into Web Audio RAM and primes a standby HTMLAudioElement for zero-miss detonation.
 */
export function preloadBaryonBlastSfx(): void {
  if (typeof window === 'undefined') return;
  if (!bufferCache.has(BARYON_SURGE_SFX_URL)) {
    void loadAudioBuffer(BARYON_SURGE_SFX_URL);
  }
  if (!primedBaryonHtmlAudio) {
    try {
      const el = new window.Audio(BARYON_SURGE_SFX_URL);
      el.preload = 'auto';
      el.volume = BARYON_SURGE_GAIN;
      primedBaryonHtmlAudio = el;
    } catch {
      // Ignore if Audio constructor unavailable
    }
  }
}

/**
 * Eagerly fetches & decodes Saitama's earthquake crack & concrete-shatter MP3 (`cracks.mp3`, ~24KB)
 * into Web Audio RAM and primes a standby HTMLAudioElement so cracks sound with 0ms latency at 100ms impact.
 */
export function preloadSaitamaCrackSfx(): void {
  if (typeof window === 'undefined') return;
  if (!bufferCache.has(SAITAMA_CRACK_SFX_URL)) {
    void loadAudioBuffer(SAITAMA_CRACK_SFX_URL);
  }
  if (!primedSaitamaCrackHtmlAudio) {
    try {
      const el = new window.Audio(SAITAMA_CRACK_SFX_URL);
      el.preload = 'auto';
      el.volume = SAITAMA_CRACK_GAIN;
      primedSaitamaCrackHtmlAudio = el;
    } catch {
      // Ignore if Audio constructor unavailable
    }
  }
}

function stopOverlaySfx(): void {
  const ctx = getAudioContext();
  activeOverlaySfx.forEach((item) => {
    try {
      if (ctx) {
        const now = ctx.currentTime;
        item.gain.gain.cancelScheduledValues(now);
        item.gain.gain.setValueAtTime(item.gain.gain.value, now);
        item.gain.gain.linearRampToValueAtTime(0, now + INTERRUPT_FADE_SEC);
        item.src.stop(now + INTERRUPT_FADE_SEC + 0.01);
      } else {
        item.src.stop();
      }
    } catch {
      // Ignore already-stopped overlay source
    }
  });
  activeOverlaySfx.clear();

  if (activeCrowHtmlAudio) {
    try {
      activeCrowHtmlAudio.pause();
      activeCrowHtmlAudio.currentTime = 0;
    } catch {
      // Ignore
    }
    activeCrowHtmlAudio = null;
  }

  if (activeBaryonHtmlAudio) {
    try {
      activeBaryonHtmlAudio.pause();
      activeBaryonHtmlAudio.currentTime = 0;
    } catch {
      // Ignore
    }
    activeBaryonHtmlAudio = null;
  }

  if (activeSaitamaCrackHtmlAudio) {
    try {
      activeSaitamaCrackHtmlAudio.pause();
      activeSaitamaCrackHtmlAudio.currentTime = 0;
    } catch {
      // Ignore
    }
    activeSaitamaCrackHtmlAudio = null;
  }
}

/**
 * Gently ducks `4.mp3` right at blast detonation so the stereo Japanese Crow Flock
 * cuts cleanly through the mix, then smoothly swells `4.mp3` back to full volume.
 */
function duckActiveTrackForCrows(ctx: AudioContext | null): void {
  if (ctx && activeGain && ctx.state === 'running') {
    try {
      const now = ctx.currentTime;
      const g = activeGain.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(Math.max(0.1, g.value), now);
      g.linearRampToValueAtTime(0.46, now + 0.03);
      g.setValueAtTime(0.46, now + 1.25);
      g.linearRampToValueAtTime(CLIMAX_GAIN, now + 1.85);
    } catch {
      // Ignore gain scheduling errors
    }
  }
  if (activeHtmlAudio) {
    const el = activeHtmlAudio;
    const prevVol = el.volume || CLIMAX_GAIN;
    try {
      el.volume = Math.min(prevVol, 0.46);
      window.setTimeout(() => {
        if (activeHtmlAudio === el) {
          el.volume = prevVol;
        }
      }, 1450);
    } catch {
      // Ignore
    }
  }
}

function playCrowHtmlFallback(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const el = primedCrowHtmlAudio || new window.Audio(TSUKUYOMI_CROW_SFX_URL);
    primedCrowHtmlAudio = null;
    el.pause();
    el.volume = 1;
    try {
      el.currentTime = 0;
    } catch {
      // Ignore seek before metadata ready
    }
    activeCrowHtmlAudio = el;
    el.addEventListener(
      'ended',
      () => {
        if (activeCrowHtmlAudio === el) activeCrowHtmlAudio = null;
      },
      { once: true }
    );
    const p = el.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        if (activeCrowHtmlAudio === el) activeCrowHtmlAudio = null;
      });
    }
    return true;
  } catch {
    return false;
  }
}

function playBufferThroughLimiter(
  ctx: AudioContext,
  buffer: AudioBuffer,
  gainAmount: number,
  startAtSec: number
): void {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(gainAmount, startAtSec);

  if (typeof ctx.createDynamicsCompressor === 'function') {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.setValueAtTime(-2.5, startAtSec);
    comp.knee.setValueAtTime(8, startAtSec);
    comp.ratio.setValueAtTime(3.5, startAtSec);
    comp.attack.setValueAtTime(0.002, startAtSec);
    comp.release.setValueAtTime(0.14, startAtSec);
    src.connect(gain);
    gain.connect(comp);
    comp.connect(getAudioOutputNode(ctx));
  } else {
    src.connect(gain);
    gain.connect(getAudioOutputNode(ctx));
  }

  const entry = { src, gain };
  activeOverlaySfx.add(entry);
  src.onended = () => {
    activeOverlaySfx.delete(entry);
  };
  src.start(startAtSec, 0);
}

/**
 * Fires Itachi's realistic stereo Japanese Crow Flock + Wing Flaps (`crow-flock.mp3`)
 * loudly and cleanly right at Tsukuyomi detonation with zero extra blast SFX.
 */
export function triggerTsukuyomiCrowBlastAudio(): void {
  const ctx = getAudioContext();
  const token = activePlayToken;

  const fire = () => {
    if (token !== activePlayToken) return;
    duckActiveTrackForCrows(ctx);

    const crowBuf = bufferCache.get(TSUKUYOMI_CROW_SFX_URL);
    let crowPlayed = false;
    if (ctx && crowBuf && ctx.state === 'running') {
      try {
        playBufferThroughLimiter(ctx, crowBuf, TSUKUYOMI_CROW_GAIN, ctx.currentTime);
        crowPlayed = true;
      } catch {
        crowPlayed = false;
      }
    }
    if (!crowPlayed) {
      playCrowHtmlFallback();
      void loadAudioBuffer(TSUKUYOMI_CROW_SFX_URL);
    }
  };

  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().then(fire).catch(fire);
  } else {
    fire();
  }
}

function playBaryonHtmlFallback(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const el = primedBaryonHtmlAudio || new window.Audio(BARYON_SURGE_SFX_URL);
    primedBaryonHtmlAudio = null;
    el.pause();
    el.volume = BARYON_SURGE_GAIN;
    try {
      el.currentTime = 0;
    } catch {
      // Ignore seek before metadata ready
    }
    activeBaryonHtmlAudio = el;
    el.addEventListener(
      'ended',
      () => {
        if (activeBaryonHtmlAudio === el) activeBaryonHtmlAudio = null;
      },
      { once: true }
    );
    const p = el.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        if (activeBaryonHtmlAudio === el) activeBaryonHtmlAudio = null;
      });
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Layers Naruto Baryon Mode's warm nuclear sub-drop, blazing Nine-Tails flame rush,
 * and solar ember crackle cleanly right on the 1730ms detonation beat drop.
 */
export function triggerBaryonBlastAudio(): void {
  const ctx = getAudioContext();
  const token = activePlayToken;

  const fire = () => {
    if (token !== activePlayToken) return;
    const surgeBuf = bufferCache.get(BARYON_SURGE_SFX_URL);
    let played = false;
    if (ctx && surgeBuf && ctx.state === 'running') {
      try {
        playBufferThroughLimiter(ctx, surgeBuf, BARYON_SURGE_GAIN, ctx.currentTime);
        played = true;
      } catch {
        played = false;
      }
    }
    if (!played) {
      playBaryonHtmlFallback();
      void loadAudioBuffer(BARYON_SURGE_SFX_URL);
    }
  };

  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().then(fire).catch(fire);
  } else {
    fire();
  }
}

function playSaitamaCrackHtmlFallback(gain = SAITAMA_CRACK_GAIN): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const el = primedSaitamaCrackHtmlAudio || new window.Audio(SAITAMA_CRACK_SFX_URL);
    primedSaitamaCrackHtmlAudio = null;
    el.pause();
    el.volume = Math.max(0, Math.min(1, gain));
    try {
      el.currentTime = 0;
    } catch {
      // Ignore seek before metadata ready
    }
    activeSaitamaCrackHtmlAudio = el;
    el.addEventListener(
      'ended',
      () => {
        if (activeSaitamaCrackHtmlAudio === el) activeSaitamaCrackHtmlAudio = null;
      },
      { once: true }
    );
    const p = el.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        if (activeSaitamaCrackHtmlAudio === el) activeSaitamaCrackHtmlAudio = null;
      });
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Fires Saitama's crisp earth-splitting & concrete-shatter sound (`cracks.mp3`) right at the
 * 100ms fist collision when spiderweb cracks ignite across the live storefront, surging cleanly
 * through the 280ms secondary fracture and crossfading into the 710ms dark futuristic bass drop.
 */
export function triggerSaitamaCrackAudio(gainAmount = SAITAMA_CRACK_GAIN): void {
  const ctx = getAudioContext();
  const token = activePlayToken;

  const fire = () => {
    if (token !== activePlayToken) return;
    const crackBuf = bufferCache.get(SAITAMA_CRACK_SFX_URL);
    let played = false;
    if (ctx && crackBuf && ctx.state === 'running') {
      try {
        const now = ctx.currentTime;
        const src = ctx.createBufferSource();
        src.buffer = crackBuf;
        const gain = ctx.createGain();
        // Crisp onset on primary cracks -> full concrete-shatter peak across 180..520ms -> gentle handoff into bass drop
        gain.gain.setValueAtTime(Math.max(0.01, gainAmount * 0.88), now);
        gain.gain.linearRampToValueAtTime(gainAmount * 1.12, now + 0.18);
        gain.gain.setValueAtTime(gainAmount * 1.12, now + 0.52);
        gain.gain.linearRampToValueAtTime(gainAmount * 0.72, now + 0.65);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.94);

        if (typeof ctx.createDynamicsCompressor === 'function') {
          const comp = ctx.createDynamicsCompressor();
          comp.threshold.setValueAtTime(-2.4, now);
          comp.knee.setValueAtTime(8, now);
          comp.ratio.setValueAtTime(3.6, now);
          comp.attack.setValueAtTime(0.002, now);
          comp.release.setValueAtTime(0.12, now);
          src.connect(gain);
          gain.connect(comp);
          comp.connect(getAudioOutputNode(ctx));
        } else {
          src.connect(gain);
          gain.connect(getAudioOutputNode(ctx));
        }

        const entry = { src, gain };
        activeOverlaySfx.add(entry);
        src.onended = () => {
          activeOverlaySfx.delete(entry);
        };
        src.start(now, 0);
        played = true;
      } catch {
        played = false;
      }
    }
    if (!played) {
      playSaitamaCrackHtmlFallback(gainAmount);
      void loadAudioBuffer(SAITAMA_CRACK_SFX_URL);
    }
  };

  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().then(fire).catch(fire);
  } else {
    fire();
  }
}

// ── SHADOW MONARCH "ARISE" CINEMATIC WEB AUDIO SYNTHESIS ENGINE ──
// Zero external MP3 required: generates an authentic dark-fantasy mana charge,
// sub-bass ARISE shockwave drop, metallic shadow-dagger shimmer, and drifting dungeon resonance.
const activeSynthNodes = new Set<{ stop: () => void }>();

function stopShadowMonarchSynth(): void {
  activeSynthNodes.forEach((node) => {
    try {
      node.stop();
    } catch {
      // Ignore already stopped synth nodes
    }
  });
  activeSynthNodes.clear();
}

function registerSynthClean(
  ctx: AudioContext,
  masterGain: GainNode,
  stopAtSec: number,
  sources: AudioScheduledSourceNode[]
): void {
  let done = false;
  const cleanup = () => {
    if (done) return;
    done = true;
    activeSynthNodes.delete(handle);
    const now = ctx.currentTime;
    try {
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), now);
      masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    } catch {
      // Ignore ramp errors
    }
    sources.forEach((s) => {
      try {
        s.stop(now + 0.11);
      } catch {
        // Ignore already stopped source
      }
    });
  };
  const handle = { stop: cleanup };
  activeSynthNodes.add(handle);
  const autoMs = Math.max(200, Math.ceil((stopAtSec - ctx.currentTime) * 1000) + 120);
  if (typeof window !== 'undefined') {
    window.setTimeout(() => {
      activeSynthNodes.delete(handle);
    }, autoMs);
  }
}

function createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
  const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buf = ctx.createBuffer(2, sampleCount, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    let last = 0;
    for (let i = 0; i < sampleCount; i++) {
      // Subtle pink-tinted stereo noise for velvety shadow wind instead of harsh white hiss
      const white = Math.random() * 2 - 1;
      last = (last + 0.08 * white) / 1.08;
      data[i] = last * 2.6;
    }
  }
  return buf;
}

/**
 * Escalating dark-mana UI chime for Sung Jinwoo Slots 1, 2, and 3 (crisp cobalt-steel dagger ping + low pulse).
 */
function playShadowMonarchStageSfx(ctx: AudioContext, slot: GridColumnSlot): void {
  const now = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.linearRampToValueAtTime(0.36, now + 0.018);
  master.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
  master.connect(getAudioOutputNode(ctx));

  const rootFreq = slot === 1 ? 293.66 : slot === 2 ? 349.23 : 440.0; // D4 -> F4 -> A4 dark minor triad climb
  const osc1 = ctx.createOscillator();
  osc1.type = 'triangle';
  osc1.frequency.setValueAtTime(rootFreq * 1.5, now);
  osc1.frequency.exponentialRampToValueAtTime(rootFreq, now + 0.22);

  const osc2 = ctx.createOscillator();
  osc2.type = 'sine';
  osc2.frequency.setValueAtTime(rootFreq * 0.25, now);
  osc2.frequency.exponentialRampToValueAtTime(rootFreq * 0.2, now + 0.32);

  const subGain = ctx.createGain();
  subGain.gain.setValueAtTime(0.55, now);

  osc1.connect(master);
  osc2.connect(subGain);
  subGain.connect(master);

  osc1.start(now);
  osc2.start(now);
  osc1.stop(now + 0.45);
  osc2.stop(now + 0.45);
  registerSynthClean(ctx, master, now + 0.46, [osc1, osc2]);
}

/**
 * Plays Sung Jinwoo's 1.55s Abyssal Shadow Summon buildup (deep sub-bass tremor + rising shadow wind
 * + dark Monarch fifth harmonic), synced directly to the hardware Web Audio clock for exact 1.55s detonation.
 */
function playShadowMonarchBuildupAudio(
  ctx: AudioContext,
  packId: string,
  token: number
): void {
  if (token !== activePlayToken) return;
  const now = ctx.currentTime;
  const buildupSec = 1.56;

  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.linearRampToValueAtTime(0.46, now + 0.14);
  master.gain.linearRampToValueAtTime(0.62, now + buildupSec - 0.12);
  master.gain.exponentialRampToValueAtTime(0.0001, now + buildupSec + 0.08);
  master.connect(getAudioOutputNode(ctx));

  // 1. Deep obsidian sub-bass drone rising in tension (36.7Hz D1 -> 55Hz A1)
  const subOsc = ctx.createOscillator();
  subOsc.type = 'sawtooth';
  subOsc.frequency.setValueAtTime(36.71, now);
  subOsc.frequency.exponentialRampToValueAtTime(55.0, now + buildupSec);

  const subFilter = ctx.createBiquadFilter();
  subFilter.type = 'lowpass';
  subFilter.frequency.setValueAtTime(95, now);
  subFilter.frequency.exponentialRampToValueAtTime(340, now + buildupSec);
  subFilter.Q.setValueAtTime(3.2, now);

  const subGain = ctx.createGain();
  subGain.gain.setValueAtTime(0.48, now);
  subOsc.connect(subFilter);
  subFilter.connect(subGain);
  subGain.connect(master);

  // 2. Eerie Shadow Monarch harmonic shimmer (detuned D3 + A3 + F4)
  const harmonicOsc1 = ctx.createOscillator();
  harmonicOsc1.type = 'sine';
  harmonicOsc1.frequency.setValueAtTime(146.83, now);
  harmonicOsc1.frequency.linearRampToValueAtTime(148.2, now + buildupSec);

  const harmonicOsc2 = ctx.createOscillator();
  harmonicOsc2.type = 'triangle';
  harmonicOsc2.frequency.setValueAtTime(220.0, now);
  harmonicOsc2.frequency.linearRampToValueAtTime(218.5, now + buildupSec);

  const harmonicGain = ctx.createGain();
  harmonicGain.gain.setValueAtTime(0.0001, now);
  harmonicGain.gain.linearRampToValueAtTime(0.22, now + buildupSec * 0.72);
  harmonicGain.gain.linearRampToValueAtTime(0.32, now + buildupSec - 0.06);

  harmonicOsc1.connect(harmonicGain);
  harmonicOsc2.connect(harmonicGain);
  harmonicGain.connect(master);

  // 3. Reversed-cymbal abyssal shadow-wind suction sweep
  const noiseSrc = ctx.createBufferSource();
  noiseSrc.buffer = createNoiseBuffer(ctx, buildupSec + 0.1);
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.setValueAtTime(190, now);
  band.frequency.exponentialRampToValueAtTime(2400, now + buildupSec - 0.05);
  band.Q.setValueAtTime(1.8, now);

  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.001, now);
  noiseGain.gain.exponentialRampToValueAtTime(0.38, now + buildupSec - 0.06);
  noiseGain.gain.linearRampToValueAtTime(0.0001, now + buildupSec + 0.04);

  noiseSrc.connect(band);
  band.connect(noiseGain);
  noiseGain.connect(master);

  const sources: AudioScheduledSourceNode[] = [subOsc, harmonicOsc1, harmonicOsc2, noiseSrc];
  sources.forEach((s) => {
    s.start(now);
    s.stop(now + buildupSec + 0.09);
  });

  registerSynthClean(ctx, master, now + buildupSec + 0.1, sources);
  emitGridAudioStart(packId, 4, token, now, getHardwareLatencySec(ctx));
}

/**
 * Fires Sung Jinwoo's "ARISE" detonation shockwave drop right at Frame 0 (1.55s):
 * massive sub-bass drop + luminous cobalt-steel arcane chime chord + abyssal shadow-flame wash.
 */
export function triggerShadowMonarchAriseDropAudio(): void {
  // When the real Slot 4 MP3 (arise_0ea1adc6.mp3) is playing, let its native bass drop shine cleanly with zero synth clash.
  if (activeSource !== null || activeHtmlAudio !== null) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  const token = activePlayToken;

  const fire = () => {
    if (token !== activePlayToken) return;
    const now = ctx.currentTime;
    const tailSec = 3.4;

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.setValueAtTime(-5, now);
    limiter.knee.setValueAtTime(8, now);
    limiter.ratio.setValueAtTime(10, now);
    limiter.attack.setValueAtTime(0.003, now);
    limiter.release.setValueAtTime(0.18, now);
    limiter.connect(getAudioOutputNode(ctx));

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.88, now);
    master.gain.setValueAtTime(0.88, now + 0.6);
    master.gain.exponentialRampToValueAtTime(0.0001, now + tailSec);
    master.connect(limiter);

    const sources: AudioScheduledSourceNode[] = [];

    // 1. Massive ARISE sub-bass impact slam (124Hz -> 30.8Hz exponential drop)
    const impactOsc = ctx.createOscillator();
    impactOsc.type = 'sine';
    impactOsc.frequency.setValueAtTime(124, now);
    impactOsc.frequency.exponentialRampToValueAtTime(30.87, now + 0.85);
    const impactGain = ctx.createGain();
    impactGain.gain.setValueAtTime(0.001, now);
    impactGain.gain.linearRampToValueAtTime(0.85, now + 0.012);
    impactGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.45);
    impactOsc.connect(impactGain);
    impactGain.connect(master);
    sources.push(impactOsc);

    // 2. Shadow-dagger steel resonance + haunting D-minor-9 Monarch chime chord (D4, A4, E5, F5)
    const chordFreqs = [293.66, 440.0, 659.25, 698.46];
    chordFreqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq * 1.006, now);
      osc.frequency.exponentialRampToValueAtTime(freq, now + 0.35);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.16 - idx * 0.022, now + 0.02 + idx * 0.018);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 2.8 - idx * 0.18);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(3600, now);
      lp.frequency.exponentialRampToValueAtTime(720, now + 2.6);

      osc.connect(lp);
      lp.connect(g);
      g.connect(master);
      sources.push(osc);
    });

    // 3. Swirling abyssal shadow-flame & rising army whisper wash
    const roarSrc = ctx.createBufferSource();
    roarSrc.buffer = createNoiseBuffer(ctx, tailSec);
    const roarFilter = ctx.createBiquadFilter();
    roarFilter.type = 'bandpass';
    roarFilter.frequency.setValueAtTime(920, now);
    roarFilter.frequency.exponentialRampToValueAtTime(240, now + 2.7);
    roarFilter.Q.setValueAtTime(1.1, now);

    const roarGain = ctx.createGain();
    roarGain.gain.setValueAtTime(0.001, now);
    roarGain.gain.linearRampToValueAtTime(0.42, now + 0.035);
    roarGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.9);

    roarSrc.connect(roarFilter);
    roarFilter.connect(roarGain);
    roarGain.connect(master);
    sources.push(roarSrc);

    sources.forEach((s) => {
      s.start(now);
      s.stop(now + tailSec + 0.05);
    });
    registerSynthClean(ctx, master, now + tailSec + 0.06, sources);
  };

  if (ctx.state === 'suspended') {
    void ctx.resume().then(fire).catch(() => undefined);
  } else {
    fire();
  }
}

function emitGridAudioStart(
  packId: string,
  slot: GridColumnSlot,
  token: number,
  audioCtxStartSec: number | null,
  latencySec: number
): void {
  if (token !== activePlayToken) return;
  stopAnticipationHum();
  activeCtxStartSec = audioCtxStartSec;
  activeLatencySec = latencySec;
  const event: GridAudioStartEvent = {
    packId,
    slot,
    token,
    startedAtMs: nowPerfMs(),
    audioCtxStartSec,
    latencySec,
  };
  lastAudioStart = event;
  audioStartListeners.forEach((listener) => {
    try {
      listener(event);
    } catch {
      // Isolate listener errors so audio never breaks
    }
  });
}

function cacheAudioBuffer(url: string, buffer: AudioBuffer): void {
  if (bufferCache.has(url)) {
    bufferCache.delete(url);
  } else if (bufferCache.size >= MAX_CACHED_AUDIO_BUFFERS) {
    const oldestKey = bufferCache.keys().next().value;
    if (oldestKey !== undefined) bufferCache.delete(oldestKey);
  }
  bufferCache.set(url, buffer);
}

function ensureVisibilityStopListener(): void {
  if (typeof document === 'undefined' || visibilityStopAttached) return;
  visibilityStopAttached = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      stopGridAudio();
    }
  });
}

// Purge any legacy device-wide preference keys so preferences stay strictly per-account on the server
if (typeof window !== 'undefined') {
  try {
    LEGACY_SHARED_KEYS.forEach((k) => window.localStorage.removeItem(k));
  } catch {
    // Ignore restricted storage contexts
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (audioCtx) return audioCtx;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    audioCtx = new Ctor({ latencyHint: 'interactive' });
    return audioCtx;
  } catch {
    try {
      audioCtx = new Ctor();
      return audioCtx;
    } catch {
      return null;
    }
  }
}

/**
 * Unlocks Web Audio on a user gesture (required by iOS Safari / mobile Chrome).
 */
export function unlockGridAudio(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => undefined);
  }
}

/**
 * Attaches a one-time passive listener so signed-in shoppers who enabled Music
 * on their account unlock audio automatically on their very first tap.
 */
export function ensureAutoUnlockListener(): void {
  if (typeof window === 'undefined' || autoUnlockAttached) return;
  autoUnlockAttached = true;
  const unlock = () => {
    unlockGridAudio();
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
    autoUnlockAttached = false;
  };
  window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  window.addEventListener('keydown', unlock, { capture: true, passive: true });
}

async function loadAudioBuffer(url: string): Promise<AudioBuffer | null> {
  const cached = bufferCache.get(url);
  if (cached) return cached;
  if (isRateLimited()) return null;
  const existing = inflightFetches.get(url);
  if (existing) return existing;

  const ctx = getAudioContext();
  if (!ctx) return null;

  const promise = fetch(url)
    .then((res) => {
      if (res.status === 429) {
        noteRateLimit(res);
        return null;
      }
      if (!res.ok) return null;
      return res.arrayBuffer();
    })
    .then((ab) => {
      if (!ab) return null;
      return ctx.decodeAudioData(ab);
    })
    .then((buf) => {
      if (buf) cacheAudioBuffer(url, buf);
      return buf;
    })
    .catch(() => null)
    .finally(() => {
      inflightFetches.delete(url);
    });

  inflightFetches.set(url, promise);
  return promise;
}

let preloadRunToken = 0;

/**
 * Priority audio preloader: fetches & decodes Slot 4 (the climax/world blast track) FIRST,
 * then gently preloads Slots 3 -> 2 -> 1 so tapping Grid 4 fires with <4ms zero-stall sync.
 */
export function preloadGridPackAudio(pack: CustomGridPack | null | undefined): void {
  if (!pack || !hasCustomGridAudio(pack) || typeof window === 'undefined') return;
  if (isRateLimited()) return;
  ensureAutoUnlockListener();
  const slots: GridColumnSlot[] = [4, 3, 2, 1];
  const runToken = ++preloadRunToken;
  const spacingMs = isPreviewProxyHost() ? 420 : 90;
  // Preload world detonation overlay SFX immediately in parallel with Slot 4 (zero 420ms wait!)
  if (pack.id === 'itachi-uchiha') {
    preloadTsukuyomiShatterSfx();
  } else if (pack.id === 'naruto-uzumaki-2') {
    preloadBaryonBlastSfx();
  } else if (pack.id === 'saitama') {
    preloadSaitamaCrackSfx();
  }
  void (async () => {
    for (let i = 0; i < slots.length; i++) {
      if (runToken !== preloadRunToken || isRateLimited()) break;
      const url = getCustomGridAudioUrl(pack, slots[i]);
      if (url && !bufferCache.has(url)) {
        await loadAudioBuffer(url);
        if (i < slots.length - 1 && runToken === preloadRunToken && !isRateLimited()) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, spacingMs));
        }
      }
    }
  })();
}

/**
 * Smoothly fades out & stops any currently playing stage SFX, climax track, or anticipation hum.
 */
export function stopGridAudio(): void {
  activePlayToken += 1;
  lastAudioStart = null;
  lastPlayRequest = null;
  activeCtxStartSec = null;
  activeLatencySec = 0;
  cancelActiveHtmlGainCurve();
  stopAnticipationHum();
  stopOverlaySfx();
  stopShadowMonarchSynth();

  if (activeSource && activeGain) {
    const src = activeSource;
    const gain = activeGain;
    const ctx = getAudioContext();
    activeSource = null;
    activeGain = null;
    try {
      if (ctx) {
        const now = ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0, now + INTERRUPT_FADE_SEC);
        src.stop(now + INTERRUPT_FADE_SEC + 0.01);
      } else {
        src.stop();
      }
    } catch {
      // Ignore if already stopped
    }
  }

  if (activeHtmlAudio) {
    try {
      activeHtmlAudio.pause();
      activeHtmlAudio.currentTime = 0;
    } catch {
      // Ignore
    }
    activeHtmlAudio = null;
  }
}

function playHtmlAudioFallback(
  url: string,
  volume: number,
  token: number,
  packId: string,
  slot: GridColumnSlot
): void {
  if (typeof window === 'undefined' || token !== activePlayToken) return;
  try {
    const el = new window.Audio(url);
    el.volume = volume;
    el.preload = 'auto';
    activeHtmlAudio = el;
    let notified = false;
    el.addEventListener(
      'playing',
      () => {
        if (notified || token !== activePlayToken) return;
        notified = true;
        emitGridAudioStart(packId, slot, token, null, 0.04);
      },
      { once: true }
    );
    el.addEventListener(
      'ended',
      () => {
        if (activeHtmlAudio === el) activeHtmlAudio = null;
      },
      { once: true }
    );
    void el.play().catch(() => {
      if (activeHtmlAudio === el) activeHtmlAudio = null;
    });
  } catch {
    // Ignore autoplay or media errors
  }
}

/**
 * Plays the pack's stage SFX (1, 2, 3) or climax music (4) strictly when the caller
 * verifies that the signed-in customer account has Music enabled.
 * Returns the active playback token (or 0 if skipped).
 */
export function playGridStageAudio(
  pack: CustomGridPack | null | undefined,
  columns: GridColumnSlot,
  options: { enabled: boolean; skipIfRecentlyRequested?: boolean }
): number {
  if (!pack || typeof window === 'undefined') return 0;
  if (!options.enabled) return 0;

  if (options.skipIfRecentlyRequested && wasGridAudioRecentlyRequested(pack.id, columns)) {
    return activePlayToken;
  }

  const url = getCustomGridAudioUrl(pack, columns);
  if (!url) {
    // Built-in synthesized cinematic Web Audio soundscape for Sung Jinwoo Shadow Monarch!
    if (pack.worldAnimation?.id === 'shadow-monarch') {
      stopGridAudio();
      ensureVisibilityStopListener();
      const token = activePlayToken;
      lastPlayRequest = {
        packId: pack.id,
        slot: columns,
        requestedAtMs: nowPerfMs(),
        token,
      };
      const ctx = getAudioContext();
      if (!ctx) return 0;
      const runSynth = () => {
        if (token !== activePlayToken) return;
        if (columns === 4) {
          playShadowMonarchBuildupAudio(ctx, pack.id, token);
        } else {
          playShadowMonarchStageSfx(ctx, columns);
        }
      };
      if (ctx.state === 'suspended') {
        void ctx.resume().then(runSynth).catch(() => undefined);
      } else {
        runSynth();
      }
      return token;
    }
    return 0;
  }

  stopGridAudio();
  ensureVisibilityStopListener();
  const token = activePlayToken;
  lastPlayRequest = {
    packId: pack.id,
    slot: columns,
    requestedAtMs: nowPerfMs(),
    token,
  };
  const isClimax = getCustomGridPowerTier(pack, columns) === 4;
  const targetGain = isClimax ? CLIMAX_GAIN : SFX_GAIN;

  // On Grid 4 tap (~1.75s before detonation), guarantee the world blast overlay MP3 is hot in RAM + gesture-primed!
  if (pack.id === 'itachi-uchiha' && columns === 4) {
    preloadTsukuyomiShatterSfx();
  } else if (pack.id === 'naruto-uzumaki-2' && columns === 4) {
    preloadBaryonBlastSfx();
  } else if (pack.id === 'saitama' && columns === 4) {
    preloadSaitamaCrackSfx();
  }

  const ctx = getAudioContext();
  if (!ctx) {
    playHtmlAudioFallback(url, targetGain, token, pack.id, columns);
    return token;
  }

  const startBuffer = (buffer: AudioBuffer) => {
    if (token !== activePlayToken) return;
    try {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(targetGain, ctx.currentTime);
      source.connect(gain);
      // Route Saitama Grid 4 through a soft dynamics limiter so punch-impact transient boosts (>1.0) hit hard with zero clipping
      if (pack.id === 'saitama' && columns === 4 && typeof ctx.createDynamicsCompressor === 'function') {
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.setValueAtTime(-2.2, ctx.currentTime);
        limiter.knee.setValueAtTime(9, ctx.currentTime);
        limiter.ratio.setValueAtTime(4.0, ctx.currentTime);
        limiter.attack.setValueAtTime(0.002, ctx.currentTime);
        limiter.release.setValueAtTime(0.12, ctx.currentTime);
        gain.connect(limiter);
        limiter.connect(getAudioOutputNode(ctx));
      } else {
        gain.connect(getAudioOutputNode(ctx));
      }
      source.onended = () => {
        if (activeSource === source) {
          activeSource = null;
          activeGain = null;
        }
      };
      activeSource = source;
      activeGain = gain;
      const fire = () => {
        if (token !== activePlayToken || activeSource !== source) return;
        const startSec = ctx.currentTime;
        const latencySec = getHardwareLatencySec(ctx);
        source.start(startSec);
        emitGridAudioStart(pack.id, columns, token, startSec, latencySec);
      };
      if (ctx.state === 'suspended') {
        void ctx.resume().then(fire).catch(() => {
          playHtmlAudioFallback(url, targetGain, token, pack.id, columns);
        });
      } else {
        fire();
      }
    } catch {
      playHtmlAudioFallback(url, targetGain, token, pack.id, columns);
    }
  };

  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => undefined);
  }

  const cached = bufferCache.get(url);
  if (cached) {
    startBuffer(cached);
    return token;
  }

  void loadAudioBuffer(url).then((buf) => {
    if (token !== activePlayToken) return;
    if (buf) {
      startBuffer(buf);
    } else {
      playHtmlAudioFallback(url, targetGain, token, pack.id, columns);
    }
  });

  return token;
}

registerGridAudioStop(stopGridAudio);

