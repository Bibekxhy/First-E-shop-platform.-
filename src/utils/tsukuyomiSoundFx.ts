/**
 * Dedicated Web Audio synthesizer for Itachi Uchiha's Tsukuyomi Genjutsu SFX:
 * 1. Mangekyō Sharingan eye-lock resonance ("kiiiing" crystalline tension swell) during buildup.
 * 2. Tsukuyomi reality-inversion sub-drop + glass-fracture snap at exact detonation impact.
 * 3. Multi-layered Japanese Jungle Crow (Hashibuto-garasu) stereo caw chorus using glottal
 *    pulse trains, harsh throat-rasp amplitude modulation, and 3-formant vocal-tract resonators.
 * 4. Stereo flapping crow wing-rush whooshes sweeping left-to-right & right-to-left past camera.
 *
 * Zero external files required, <1ms hardware-scheduled latency, zero 404s,
 * and automatic clean stop whenever stopGridAudio() is called.
 */

let sharedNoiseBuffer: AudioBuffer | null = null;
const activeNodes = new Set<{ stop: () => void }>();

function getOrCreateNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (sharedNoiseBuffer && sharedNoiseBuffer.sampleRate === ctx.sampleRate) {
    return sharedNoiseBuffer;
  }
  const len = Math.floor(ctx.sampleRate * 1.5);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  sharedNoiseBuffer = buf;
  return buf;
}

function makeSoftDriveCurve(amount = 18): Float32Array<ArrayBuffer> {
  const n = 256;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

let cachedDriveCurve: Float32Array<ArrayBuffer> | null = null;
function getDriveCurve(): Float32Array<ArrayBuffer> {
  if (!cachedDriveCurve) {
    cachedDriveCurve = makeSoftDriveCurve(24);
  }
  return cachedDriveCurve;
}

function createStereoDestination(
  ctx: AudioContext,
  pan: number,
  target: AudioNode
): AudioNode {
  if (typeof ctx.createStereoPanner === 'function') {
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-0.95, Math.min(0.95, pan));
    panner.connect(target);
    return panner;
  }
  return target;
}

function registerStoppable(stopFn: () => void): { stop: () => void } {
  const handle = { stop: stopFn };
  activeNodes.add(handle);
  return handle;
}

/**
 * Stops all active Tsukuyomi crow / Genjutsu synthesized SFX cleanly.
 */
export function stopTsukuyomiSoundFx(): void {
  activeNodes.forEach((h) => {
    try {
      h.stop();
    } catch {
      // Ignore already-stopped nodes
    }
  });
  activeNodes.clear();
}

/**
 * Subtle eerie Mangekyō Sharingan crystalline eye-lock ring right before detonation.
 */
export function playMangekyoEyeLockSfx(ctx: AudioContext, durationSec = 0.42): void {
  if (ctx.state !== 'running') return;
  try {
    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.11, now + durationSec * 0.72);
    master.gain.exponentialRampToValueAtTime(0.0001, now + durationSec + 0.04);
    master.connect(ctx.destination);

    // Dual detuned high crystalline harmonics ("shing / kiiing" Sharingan spin)
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const sub = ctx.createOscillator();
    const hp = ctx.createBiquadFilter();

    osc1.type = 'sine';
    osc2.type = 'triangle';
    sub.type = 'sine';

    osc1.frequency.setValueAtTime(1480, now);
    osc1.frequency.exponentialRampToValueAtTime(2480, now + durationSec);

    osc2.frequency.setValueAtTime(1494, now);
    osc2.frequency.exponentialRampToValueAtTime(2515, now + durationSec);

    sub.frequency.setValueAtTime(92, now);
    sub.frequency.exponentialRampToValueAtTime(48, now + durationSec);

    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(1950, now);
    hp.Q.setValueAtTime(4.5, now);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.55, now);

    osc1.connect(hp);
    osc2.connect(hp);
    hp.connect(master);
    sub.connect(subGain);
    subGain.connect(master);

    const handle = registerStoppable(() => {
      try {
        master.gain.cancelScheduledValues(ctx.currentTime);
        master.gain.setValueAtTime(0.0001, ctx.currentTime);
        osc1.stop();
        osc2.stop();
        sub.stop();
      } catch {
        // ignore
      }
    });

    osc1.onended = () => activeNodes.delete(handle);

    osc1.start(now);
    osc2.start(now);
    sub.start(now);
    const endAt = now + durationSec + 0.06;
    osc1.stop(endAt);
    osc2.stop(endAt);
    sub.stop(endAt);
  } catch {
    // Non-critical SFX
  }
}

/**
 * Physically modeled Japanese Jungle Crow ("KAA-KAA!") vocalization:
 * - Glottal sawtooth + triangle vocal chords with characteristic descending pitch bend
 * - 42-56 Hz harsh amplitude-modulation throat rasp
 * - 3 parallel formant bandpass filters tuned to Corvus macrorhynchos (1.1k / 2.0k / 3.3k Hz)
 * - Breath grit noise + soft waveshaper saturation + stereo positioning
 */
function scheduleSingleCrowCaw(
  ctx: AudioContext,
  masterBus: AudioNode,
  startSec: number,
  opts: {
    duration: number;
    basePitchHz: number;
    raspHz: number;
    pan: number;
    gain: number;
    brightness: number;
  }
): void {
  const { duration, basePitchHz, raspHz, pan, gain, brightness } = opts;
  const endSec = startSec + duration;

  const panNode = createStereoDestination(ctx, pan, masterBus);

  // Main voice envelope: crisp beak attack, strong nasal sustain, sharp drop-off
  const voiceEnv = ctx.createGain();
  voiceEnv.gain.setValueAtTime(0.0001, startSec);
  voiceEnv.gain.linearRampToValueAtTime(gain, startSec + Math.min(0.032, duration * 0.14));
  voiceEnv.gain.setValueAtTime(gain * 0.92, startSec + duration * 0.45);
  voiceEnv.gain.exponentialRampToValueAtTime(gain * 0.55, startSec + duration * 0.78);
  voiceEnv.gain.exponentialRampToValueAtTime(0.0001, endSec);
  voiceEnv.connect(panNode);

  // Throat rasp AM modulator (creates the unmistakable harsh "KRAAW" crow texture)
  const raspGain = ctx.createGain();
  raspGain.gain.setValueAtTime(0.68, startSec);
  raspGain.connect(voiceEnv);

  const raspLfo = ctx.createOscillator();
  const raspDepth = ctx.createGain();
  raspLfo.type = 'sawtooth';
  raspLfo.frequency.setValueAtTime(raspHz, startSec);
  raspLfo.frequency.linearRampToValueAtTime(raspHz * 0.82, endSec);
  raspDepth.gain.setValueAtTime(0.36, startSec);
  raspLfo.connect(raspDepth);
  raspDepth.connect(raspGain.gain);

  // Soft grit shaper
  const shaper = ctx.createWaveShaper();
  shaper.curve = getDriveCurve();
  shaper.oversample = 'none';
  shaper.connect(raspGain);

  // 3 parallel vocal-tract formant resonators for realistic crow timbre
  const f1 = ctx.createBiquadFilter();
  f1.type = 'bandpass';
  f1.frequency.setValueAtTime(1080 * brightness, startSec);
  f1.frequency.exponentialRampToValueAtTime(860 * brightness, endSec);
  f1.Q.setValueAtTime(3.8, startSec);

  const f2 = ctx.createBiquadFilter();
  f2.type = 'bandpass';
  f2.frequency.setValueAtTime(2020 * brightness, startSec);
  f2.frequency.exponentialRampToValueAtTime(1620 * brightness, endSec);
  f2.Q.setValueAtTime(4.6, startSec);

  const f3 = ctx.createBiquadFilter();
  f3.type = 'bandpass';
  f3.frequency.setValueAtTime(3250 * brightness, startSec);
  f3.frequency.exponentialRampToValueAtTime(2650 * brightness, endSec);
  f3.Q.setValueAtTime(5.2, startSec);

  const f1Gain = ctx.createGain();
  f1Gain.gain.value = 1.05;
  const f2Gain = ctx.createGain();
  f2Gain.gain.value = 0.82;
  const f3Gain = ctx.createGain();
  f3Gain.gain.value = 0.42;

  f1.connect(f1Gain);
  f2.connect(f2Gain);
  f3.connect(f3Gain);
  f1Gain.connect(shaper);
  f2Gain.connect(shaper);
  f3Gain.connect(shaper);

  // Glottal source: primary sawtooth + slight detuned square + harsh breath noise
  const glottalA = ctx.createOscillator();
  glottalA.type = 'sawtooth';
  glottalA.frequency.setValueAtTime(basePitchHz * 0.92, startSec);
  glottalA.frequency.exponentialRampToValueAtTime(basePitchHz * 1.16, startSec + duration * 0.18);
  glottalA.frequency.exponentialRampToValueAtTime(basePitchHz * 0.72, endSec);

  const glottalB = ctx.createOscillator();
  glottalB.type = 'square';
  glottalB.frequency.setValueAtTime(basePitchHz * 1.48, startSec);
  glottalB.frequency.exponentialRampToValueAtTime(basePitchHz * 1.02, endSec);

  const glottalBGain = ctx.createGain();
  glottalBGain.gain.value = 0.28;

  const breathSrc = ctx.createBufferSource();
  breathSrc.buffer = getOrCreateNoiseBuffer(ctx);
  breathSrc.loop = true;
  const breathGain = ctx.createGain();
  breathGain.gain.value = 0.42;

  glottalA.connect(f1);
  glottalA.connect(f2);
  glottalA.connect(f3);

  glottalB.connect(glottalBGain);
  glottalBGain.connect(f1);
  glottalBGain.connect(f2);

  breathSrc.connect(breathGain);
  breathGain.connect(f2);
  breathGain.connect(f3);

  const handle = registerStoppable(() => {
    try {
      voiceEnv.gain.cancelScheduledValues(ctx.currentTime);
      voiceEnv.gain.setValueAtTime(0.0001, ctx.currentTime);
      glottalA.stop();
      glottalB.stop();
      raspLfo.stop();
      breathSrc.stop();
    } catch {
      // ignore
    }
  });

  glottalA.onended = () => activeNodes.delete(handle);

  glottalA.start(startSec);
  glottalB.start(startSec);
  raspLfo.start(startSec);
  breathSrc.start(startSec);

  const stopAt = endSec + 0.03;
  glottalA.stop(stopAt);
  glottalB.stop(stopAt);
  raspLfo.stop(stopAt);
  breathSrc.stop(stopAt);
}

/**
 * Stereo flapping crow wing-rush burst (simulates a murder of crows exploding past your ears).
 */
function scheduleCrowWingRush(
  ctx: AudioContext,
  masterBus: AudioNode,
  startSec: number,
  durationSec: number,
  startPan: number,
  endPan: number,
  flapHz: number,
  gainAmount: number
): void {
  const endSec = startSec + durationSec;
  const noise = ctx.createBufferSource();
  noise.buffer = getOrCreateNoiseBuffer(ctx);
  noise.loop = true;

  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(420, startSec);
  bp.frequency.exponentialRampToValueAtTime(780, startSec + durationSec * 0.3);
  bp.frequency.exponentialRampToValueAtTime(280, endSec);
  bp.Q.setValueAtTime(1.4, startSec);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, startSec);
  env.gain.linearRampToValueAtTime(gainAmount, startSec + 0.06);
  env.gain.exponentialRampToValueAtTime(0.0001, endSec);

  // Rhythmic wingbeat flutter amplitude modulation
  const flutterGain = ctx.createGain();
  flutterGain.gain.setValueAtTime(0.55, startSec);

  const lfo = ctx.createOscillator();
  const lfoDepth = ctx.createGain();
  lfo.type = 'sine';
  lfo.frequency.setValueAtTime(flapHz, startSec);
  lfoDepth.gain.setValueAtTime(0.45, startSec);
  lfo.connect(lfoDepth);
  lfoDepth.connect(flutterGain.gain);

  noise.connect(bp);
  bp.connect(flutterGain);
  flutterGain.connect(env);

  if (typeof ctx.createStereoPanner === 'function') {
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(startPan, startSec);
    panner.pan.linearRampToValueAtTime(endPan, endSec);
    env.connect(panner);
    panner.connect(masterBus);
  } else {
    env.connect(masterBus);
  }

  const handle = registerStoppable(() => {
    try {
      env.gain.cancelScheduledValues(ctx.currentTime);
      env.gain.setValueAtTime(0.0001, ctx.currentTime);
      noise.stop();
      lfo.stop();
    } catch {
      // ignore
    }
  });

  noise.onended = () => activeNodes.delete(handle);

  noise.start(startSec);
  lfo.start(startSec);
  noise.stop(endSec + 0.03);
  lfo.stop(endSec + 0.03);
}

/**
 * Tsukuyomi Reality-Invert Sub-Drop + Mangekyō Glass Shatter + Stereo Crow Flock Chorus.
 * When the real studio `genjutsu-shatter.mp3` is already firing (`skipSynthImpact: true`),
 * skips the synthetic sub-drop/crack so the real studio shatter shines cleanly underneath
 * the stereo Japanese Crow Flock caws and rushing wing flaps.
 */
export function playTsukuyomiDetonationCrowFx(
  ctx: AudioContext,
  options?: { skipSynthImpact?: boolean }
): void {
  if (ctx.state !== 'running') return;
  const skipSynthImpact = Boolean(options?.skipSynthImpact);
  try {
    const now = ctx.currentTime;

    // Master bus with dark cavernous echo feedback so crows sound vast and haunting
    // When the real studio genjutsu-shatter.mp3 is firing, sit the crow chorus cleanly behind the shatter crest!
    const master = ctx.createGain();
    master.gain.setValueAtTime(skipSynthImpact ? 0.56 : 0.86, now);
    master.connect(ctx.destination);

    // Subtle dark slapback echo (115ms) for the Genjutsu dimension atmosphere
    const echoDelay = ctx.createDelay(0.35);
    echoDelay.delayTime.setValueAtTime(0.115, now);
    const echoFilter = ctx.createBiquadFilter();
    echoFilter.type = 'lowpass';
    echoFilter.frequency.setValueAtTime(2100, now);
    const echoGain = ctx.createGain();
    echoGain.gain.setValueAtTime(0.28, now);

    master.connect(echoDelay);
    echoDelay.connect(echoFilter);
    echoFilter.connect(echoGain);
    echoGain.connect(ctx.destination);

    // 1. GENJUTSU REALITY-INVERT SUB-DROP + METALLIC SHARINGAN RING (fallback when studio MP3 isn't loaded yet)
    if (!skipSynthImpact) {
      const subOsc = ctx.createOscillator();
      const subGain = ctx.createGain();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(118, now);
      subOsc.frequency.exponentialRampToValueAtTime(34, now + 0.38);
      subGain.gain.setValueAtTime(0.001, now);
      subGain.gain.linearRampToValueAtTime(0.46, now + 0.015);
      subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.56);
      subOsc.connect(subGain);
      subGain.connect(master);

      // High inverted-reality glass crack transient (0..0.14s)
      const crackNoise = ctx.createBufferSource();
      crackNoise.buffer = getOrCreateNoiseBuffer(ctx);
      const crackHp = ctx.createBiquadFilter();
      crackHp.type = 'highpass';
      crackHp.frequency.setValueAtTime(2400, now);
      const crackGain = ctx.createGain();
      crackGain.gain.setValueAtTime(0.34, now);
      crackGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      crackNoise.connect(crackHp);
      crackHp.connect(crackGain);
      crackGain.connect(master);

      // Eerie Mangekyō Genjutsu bell-ring resonance overtone
      const ringOsc = ctx.createOscillator();
      const ringGain = ctx.createGain();
      ringOsc.type = 'sine';
      ringOsc.frequency.setValueAtTime(1760, now);
      ringOsc.frequency.exponentialRampToValueAtTime(1240, now + 0.65);
      ringGain.gain.setValueAtTime(0.0001, now);
      ringGain.gain.linearRampToValueAtTime(0.11, now + 0.02);
      ringGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.68);
      ringOsc.connect(ringGain);
      ringGain.connect(master);

      const impactHandle = registerStoppable(() => {
        try {
          subOsc.stop();
          crackNoise.stop();
          ringOsc.stop();
        } catch {
          // ignore
        }
      });
      ringOsc.onended = () => activeNodes.delete(impactHandle);

      subOsc.start(now);
      crackNoise.start(now);
      ringOsc.start(now);
      subOsc.stop(now + 0.6);
      crackNoise.stop(now + 0.16);
      ringOsc.stop(now + 0.72);
    }

    // 2. STEREO FLOCK OF JAPANESE CROWS CAWING ("KAA! KRAAW! KAA!")
    const crowDelayOffset = skipSynthImpact ? 0.18 : 0.025;
    // Hero close-up crow right as reality shatters
    scheduleSingleCrowCaw(ctx, master, now + crowDelayOffset, {
      duration: 0.34,
      basePitchHz: 215,
      raspHz: 48,
      pan: -0.64,
      gain: 0.58,
      brightness: 1.05,
    });
    // Immediate answering crow from right side
    scheduleSingleCrowCaw(ctx, master, now + crowDelayOffset + 0.14, {
      duration: 0.29,
      basePitchHz: 242,
      raspHz: 54,
      pan: 0.68,
      gain: 0.50,
      brightness: 1.12,
    });
    // Deeper double-caw trailing across center-left
    scheduleSingleCrowCaw(ctx, master, now + crowDelayOffset + 0.32, {
      duration: 0.36,
      basePitchHz: 188,
      raspHz: 42,
      pan: -0.25,
      gain: 0.45,
      brightness: 0.94,
    });
    // Distant echoing crow far right as blood-moon settles
    scheduleSingleCrowCaw(ctx, master, now + crowDelayOffset + 0.56, {
      duration: 0.30,
      basePitchHz: 228,
      raspHz: 50,
      pan: 0.82,
      gain: 0.32,
      brightness: 0.88,
    });

    // 3. DUAL STEREO FLAPPING WING-RUSH SWEEPS (crows exploding past left & right ears)
    scheduleCrowWingRush(ctx, master, now + 0.05, 0.88, -0.85, 0.75, 6.2, 0.32);
    scheduleCrowWingRush(ctx, master, now + 0.15, 0.80, 0.82, -0.78, 5.4, 0.28);
  } catch {
    // Non-critical SFX
  }
}
