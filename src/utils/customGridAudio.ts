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

let audioCtx: AudioContext | null = null;
const bufferCache = new Map<string, AudioBuffer>();
const inflightFetches = new Map<string, Promise<AudioBuffer | null>>();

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

let activeSource: AudioBufferSourceNode | null = null;
let activeGain: GainNode | null = null;
let activeHtmlAudio: HTMLAudioElement | null = null;
let activeCrowHtmlAudio: HTMLAudioElement | null = null;
let primedCrowHtmlAudio: HTMLAudioElement | null = null;
let activeBaryonHtmlAudio: HTMLAudioElement | null = null;
let primedBaryonHtmlAudio: HTMLAudioElement | null = null;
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
  // Never interrupt an active Slot 4 climax blast + overlay SFX when deferred 4-col swap commits ~1.8s after tap!
  if (slot === 4 && elapsed < 3800 && (activeSource !== null || activeHtmlAudio !== null)) {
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
    gain.connect(ctx.destination);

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
    comp.connect(ctx.destination);
  } else {
    src.connect(gain);
    gain.connect(ctx.destination);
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
  stopAnticipationHum();
  stopOverlaySfx();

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
  if (!url) return 0;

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
      gain.connect(ctx.destination);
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
