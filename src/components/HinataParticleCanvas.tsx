import React, { useEffect, useRef } from 'react';
import { getMobileGpuProfile, loadSpriteImageWithRetry } from '../utils/worldMotionPrefs';
import {
  renderCinematicBlastCore,
  spawnBlastDebris,
  type BlastDebrisSpark,
} from '../utils/cinematicBlastCanvas';

export type HinataPhase =
  | 'idle'
  | 'waiting'
  | 'approach'
  | 'embrace'
  | 'celebrate'
  | 'active'
  | 'closing';

interface HinataParticleCanvasProps {
  phase: HinataPhase;
  originX: number;
  originY: number;
  maxRadius: number;
  strikeKey: number;
  approachKey: number;
  approachDurationMs: number;
  hinataWalkUrl: string;
  narutoWalkUrl: string;
  kibaAkamaruUrl: string;
  particlesUrl: string;
  disabled?: boolean;
  paused?: boolean;
}

interface SpriteRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Normalized sprite sheet dimensions (built in /public/assets/category-png/hinata-hyuga/world/)
const WALK_CELL_W = 320;
const WALK_CELL_H = 480;
const WALK_FRAME_COUNT = 4;

const KIBA_CELL_W = 440;
const KIBA_CELL_H = 380;
const KIBA_FRAME_COUNT = 3;

// 2x2 normalized 640x640 particles.webp:
// 0: Sakura petal (TL), 1: Rose-gold glossy heart (TR), 2: Blushing heart steam puff (BL), 3: Golden 4-pt sparkle (BR)
const PARTICLE_RECTS: readonly SpriteRect[] = [
  { x: 0, y: 0, w: 320, h: 320 },
  { x: 320, y: 0, w: 320, h: 320 },
  { x: 0, y: 320, w: 320, h: 320 },
  { x: 320, y: 320, w: 320, h: 320 },
];

interface LoveParticle {
  kind: 'ambient' | 'burst' | 'steam' | 'implode';
  spriteIdx: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vRot: number;
  swayPhase: number;
  swaySpeed: number;
  swayAmp: number;
  pulsePhase: number;
  pulseSpeed: number;
  alpha: number;
  life: number;
  maxLife: number;
}

interface LoveSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  life: number;
  maxLife: number;
  tone: 'pink' | 'gold' | 'rosegold';
  flickerPhase: number;
}

interface ClashRay {
  angle: number;
  startR: number;
  length: number;
  width: number;
  speed: number;
  alpha: number;
  pink: boolean;
}

interface HeartRingOrb {
  t: number; // parametric angle 0..2PI on heart curve
  speedMul: number;
  jitter: number;
  size: number;
  pink: boolean;
  alpha: number;
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pickInt = (maxExclusive: number) => Math.floor(Math.random() * maxExclusive);

/** Pre-bake soft radial glow stamps once (eliminates per-frame ctx.shadowBlur). */
function createGlowStamp(
  innerColor: string,
  midColor: string,
  outerColor: string,
  size = 64
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;
  const half = size / 2;
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, innerColor);
  grad.addColorStop(0.32, midColor);
  grad.addColorStop(0.68, outerColor);
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/** Smooth parametric heart coordinates normalized around [-1, 1] */
function heartPoint(t: number): { hx: number; hy: number } {
  const s = Math.sin(t);
  const hx = (16 * s * s * s) / 16;
  const hy = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 16;
  return { hx, hy };
}

export const HinataParticleCanvas: React.FC<HinataParticleCanvasProps> = ({
  phase,
  originX,
  originY,
  maxRadius,
  strikeKey,
  approachKey,
  approachDurationMs,
  hinataWalkUrl,
  narutoWalkUrl,
  kibaAkamaruUrl,
  particlesUrl,
  disabled = false,
  paused = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({
    phase,
    originX,
    originY,
    maxRadius,
    strikeKey,
    approachKey,
    approachDurationMs,
  });
  stateRef.current = {
    phase,
    originX,
    originY,
    maxRadius,
    strikeKey,
    approachKey,
    approachDurationMs,
  };

  const hinataWalkImgRef = useRef<HTMLImageElement | null>(null);
  const narutoWalkImgRef = useRef<HTMLImageElement | null>(null);
  const kibaImgRef = useRef<HTMLImageElement | null>(null);
  const particlesImgRef = useRef<HTMLImageElement | null>(null);

  const glowPinkRef = useRef<HTMLCanvasElement | null>(null);
  const glowGoldRef = useRef<HTMLCanvasElement | null>(null);
  const glowRoseRef = useRef<HTMLCanvasElement | null>(null);
  const glowBurstRef = useRef<HTMLCanvasElement | null>(null);

  const particlesRef = useRef<LoveParticle[]>([]);
  const sparksRef = useRef<LoveSpark[]>([]);
  const raysRef = useRef<ClashRay[]>([]);
  const heartOrbsRef = useRef<HeartRingOrb[]>([]);
  const blastDebrisRef = useRef<BlastDebrisSpark[]>([]);

  const approachStartRef = useRef<number>(0);
  const strikeStartRef = useRef<number>(0);
  const celebrateStartRef = useRef<number>(0);
  const lastSteamSpawnRef = useRef<number>(0);
  const lastNarutoTrailRef = useRef<number>(0);
  const lastKibaTossCycleRef = useRef<number>(-1);
  const lastPhaseRef = useRef<HinataPhase>('idle');
  const lastStrikeKeyRef = useRef<number>(0);
  const lastApproachKeyRef = useRef<number>(0);

  // Load sprite sheets & pre-bake soft glow stamps once
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!glowPinkRef.current) {
      glowPinkRef.current = createGlowStamp(
        'rgba(255,245,250,1)',
        'rgba(244,114,182,0.78)',
        'rgba(236,72,153,0.18)',
        64
      );
    }
    if (!glowGoldRef.current) {
      glowGoldRef.current = createGlowStamp(
        'rgba(255,253,235,1)',
        'rgba(251,191,36,0.82)',
        'rgba(245,158,11,0.18)',
        64
      );
    }
    if (!glowRoseRef.current) {
      glowRoseRef.current = createGlowStamp(
        'rgba(255,248,244,1)',
        'rgba(251,146,160,0.8)',
        'rgba(244,114,182,0.2)',
        64
      );
    }
    if (!glowBurstRef.current) {
      glowBurstRef.current = createGlowStamp(
        'rgba(255,252,248,1)',
        'rgba(251,182,206,0.82)',
        'rgba(251,191,36,0.28)',
        128
      );
    }
    const cleanups: Array<() => void> = [];
    const loadImg = (url: string, ref: React.MutableRefObject<HTMLImageElement | null>) => {
      if (!url) return;
      cleanups.push(
        loadSpriteImageWithRetry(url, (img) => {
          ref.current = img;
        })
      );
    };
    loadImg(hinataWalkUrl, hinataWalkImgRef);
    loadImg(narutoWalkUrl, narutoWalkImgRef);
    loadImg(kibaAkamaruUrl, kibaImgRef);
    loadImg(particlesUrl, particlesImgRef);
    return () => {
      cleanups.forEach((fn) => fn());
    };
  }, [hinataWalkUrl, narutoWalkUrl, kibaAkamaruUrl, particlesUrl]);

  // Spawn phase-specific bursts & ambient cherry blossoms / hearts
  useEffect(() => {
    if (disabled || typeof window === 'undefined') return;
    const vw = window.innerWidth || 390;
    const vh = window.innerHeight || 844;
    const compact = vw < 520;
    const gpu = getMobileGpuProfile();
    const scaleCount = (n: number, min = 2) => Math.max(min, Math.round(n * gpu.particleScale));
    const { originX: ox, originY: oy } = stateRef.current;

    // ACT I: Approach start — reset timers & seed gentle pink/gold sparkles on left & right
    if (phase === 'approach' && approachKey !== lastApproachKeyRef.current) {
      lastApproachKeyRef.current = approachKey;
      approachStartRef.current = performance.now();
      lastSteamSpawnRef.current = 0;
      lastNarutoTrailRef.current = 0;
      raysRef.current = [];
      heartOrbsRef.current = [];
      blastDebrisRef.current = [];

      const seedSparks: LoveSpark[] = [];
      const count = scaleCount(compact ? 18 : 26, 12);
      for (let i = 0; i < count; i++) {
        const leftSide = i % 2 === 0;
        seedSparks.push({
          x: leftSide ? rand(0, vw * 0.44) : rand(vw * 0.56, vw),
          y: rand(vh * 0.14, vh * 0.88),
          vx: leftSide ? rand(12, 34) : -rand(12, 34),
          vy: -rand(16, 46),
          size: rand(2.2, 4.2),
          alpha: rand(0.55, 0.92),
          life: rand(0, 1.4),
          maxLife: rand(1.6, 2.8),
          tone: leftSide ? 'pink' : 'gold',
          flickerPhase: rand(0, Math.PI * 2),
        });
      }
      sparksRef.current = seedSparks;
      particlesRef.current = [];
    }

    // ACT II: 1.70s CLASH & EMBRACE — Heart-Shaped Shockwave + Sakura & Rose-Gold Burst!
    if (phase === 'embrace' && strikeKey !== lastStrikeKeyRef.current) {
      lastStrikeKeyRef.current = strikeKey;
      strikeStartRef.current = performance.now();
      const cx = vw * 0.5;
      const cy = vh * 0.46;
      blastDebrisRef.current = spawnBlastDebris(cx, cy, compact, 'hinata', gpu.particleScale);

      // 1. Rose-gold & sakura sunburst rays radiating from the embrace center
      const rayCount = scaleCount(compact ? 22 : 34, 14);
      const nextRays: ClashRay[] = [];
      for (let i = 0; i < rayCount; i++) {
        nextRays.push({
          angle: (i / rayCount) * Math.PI * 2 + rand(-0.07, 0.07),
          startR: rand(16, 56),
          length: rand(90, compact ? 240 : 380),
          width: rand(1.8, 4.4),
          speed: rand(1050, compact ? 1680 : 2250),
          alpha: rand(0.65, 0.96),
          pink: i % 2 === 0,
        });
      }
      raysRef.current = nextRays;

      // 2. Glowing pink & gold orbs forming an expanding heart shockwave ring
      const orbCount = scaleCount(compact ? 30 : 44, 18);
      const nextOrbs: HeartRingOrb[] = [];
      for (let i = 0; i < orbCount; i++) {
        nextOrbs.push({
          t: (i / orbCount) * Math.PI * 2,
          speedMul: rand(0.94, 1.1),
          jitter: rand(-14, 14),
          size: rand(5.5, 11.5),
          pink: i % 2 === 0,
          alpha: rand(0.72, 0.98),
        });
      }
      heartOrbsRef.current = nextOrbs;

      // 3. Burst of petals, glossy hearts, blush heart-steam puffs & gold stars + ambient sakura shower
      const nextParticles: LoveParticle[] = [];
      const burstCount = scaleCount(compact ? 16 : 24, 10);
      for (let i = 0; i < burstCount; i++) {
        const ang = (i / burstCount) * Math.PI * 2 + rand(-0.18, 0.18);
        const spd = rand(180, compact ? 420 : 580);
        nextParticles.push({
          kind: 'burst',
          spriteIdx: i % PARTICLE_RECTS.length,
          x: cx + rand(-24, 24),
          y: cy + rand(-24, 24),
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 50,
          size: rand(28, compact ? 46 : 56),
          rot: rand(-0.5, 0.5),
          vRot: rand(-2.8, 2.8),
          swayPhase: rand(0, Math.PI * 2),
          swaySpeed: rand(1.8, 3.2),
          swayAmp: rand(12, 24),
          pulsePhase: rand(0, Math.PI * 2),
          pulseSpeed: rand(3.0, 5.2),
          alpha: 0.96,
          life: 0,
          maxLife: rand(1.25, 2.15),
        });
      }

      // Ambient romantic drifting petals, rose-gold hearts & stars
      const ambientCount = scaleCount(compact ? 12 : 18, 8);
      for (let i = 0; i < ambientCount; i++) {
        // Favor sakura petals (0), hearts (1), and sparkles (3) in the ambient lobby
        const spriteIdx = i % 5 === 0 ? 1 : i % 4 === 0 ? 3 : 0;
        const isRisingHeart = spriteIdx === 1;
        nextParticles.push({
          kind: 'ambient',
          spriteIdx,
          x: rand(10, vw - 10),
          y: rand(-40, vh + 40),
          vx: isRisingHeart ? rand(-12, 12) : rand(14, 34),
          vy: isRisingHeart ? -rand(24, 48) : rand(26, 56),
          size: spriteIdx === 0 ? rand(24, 38) : rand(22, 34),
          rot: rand(-0.6, 0.6),
          vRot: spriteIdx === 0 ? rand(-1.1, 1.1) : rand(-0.35, 0.35),
          swayPhase: rand(0, Math.PI * 2),
          swaySpeed: rand(1.1, 2.2),
          swayAmp: rand(14, 32),
          pulsePhase: rand(0, Math.PI * 2),
          pulseSpeed: rand(2.0, 3.8),
          alpha: rand(0.68, 0.92),
          life: 0,
          maxLife: 999,
        });
      }
      particlesRef.current = nextParticles;

      // 4. Warm rose-gold & golden floating bokeh sparks
      const sparkCount = scaleCount(compact ? 24 : 36, 14);
      const nextSparks: LoveSpark[] = [];
      for (let i = 0; i < sparkCount; i++) {
        nextSparks.push({
          x: rand(0, vw),
          y: rand(0, vh),
          vx: rand(-16, 16),
          vy: -rand(24, 72),
          size: rand(2.2, 4.5),
          alpha: rand(0.55, 0.95),
          life: rand(0, 2.4),
          maxLife: rand(2.2, 4.0),
          tone: i % 3 === 0 ? 'pink' : i % 3 === 1 ? 'gold' : 'rosegold',
          flickerPhase: rand(0, Math.PI * 2),
        });
      }
      sparksRef.current = nextSparks;
    }

    // ACT III: 2.90s Kiba & Akamaru Celebration Pop-In!
    if (phase === 'celebrate' && lastPhaseRef.current !== 'celebrate') {
      celebrateStartRef.current = performance.now();
      lastKibaTossCycleRef.current = -1;
    }

    // ACT V: Closing — petals & hearts swirl back cleanly into the Grid 4 button
    if (phase === 'closing' && lastPhaseRef.current !== 'closing') {
      const implode: LoveParticle[] = [];
      for (let i = 0; i < 14; i++) {
        const ang = (i / 14) * Math.PI * 2 + rand(-0.2, 0.2);
        const dist = rand(100, Math.max(vw, vh) * 0.62);
        const sx = ox + Math.cos(ang) * dist;
        const sy = oy + Math.sin(ang) * dist;
        implode.push({
          kind: 'implode',
          spriteIdx: i % 2 === 0 ? 0 : 1,
          x: sx,
          y: sy,
          vx: (ox - sx) / 0.34,
          vy: (oy - sy) / 0.34,
          size: rand(24, 38),
          rot: rand(0, Math.PI * 2),
          vRot: rand(-6, 6),
          swayPhase: 0,
          swaySpeed: 0,
          swayAmp: 0,
          pulsePhase: 0,
          pulseSpeed: 0,
          alpha: 0.92,
          life: 0,
          maxLife: 0.36,
        });
      }
      particlesRef.current = implode;
      raysRef.current = [];
      heartOrbsRef.current = [];
      blastDebrisRef.current = [];
    }

    // Ensure ambient sakura petals & bokeh are populated if user tapped to skip directly into 'active'
    if (phase === 'active' && !particlesRef.current.some((p) => p.kind === 'ambient')) {
      const ambientCount = compact ? 12 : 18;
      const seeded: LoveParticle[] = [];
      for (let i = 0; i < ambientCount; i++) {
        const spriteIdx = i % 5 === 0 ? 1 : i % 4 === 0 ? 3 : 0;
        const isRisingHeart = spriteIdx === 1;
        seeded.push({
          kind: 'ambient',
          spriteIdx,
          x: rand(10, vw - 10),
          y: rand(-40, vh + 40),
          vx: isRisingHeart ? rand(-12, 12) : rand(14, 34),
          vy: isRisingHeart ? -rand(24, 48) : rand(26, 56),
          size: spriteIdx === 0 ? rand(24, 38) : rand(22, 34),
          rot: rand(-0.6, 0.6),
          vRot: spriteIdx === 0 ? rand(-1.1, 1.1) : rand(-0.35, 0.35),
          swayPhase: rand(0, Math.PI * 2),
          swaySpeed: rand(1.1, 2.2),
          swayAmp: rand(14, 32),
          pulsePhase: rand(0, Math.PI * 2),
          pulseSpeed: rand(2.0, 3.8),
          alpha: rand(0.68, 0.92),
          life: 0,
          maxLife: 999,
        });
      }
      particlesRef.current = seeded;
      if (sparksRef.current.length === 0) {
        const sparkCount = compact ? 24 : 36;
        const nextSparks: LoveSpark[] = [];
        for (let i = 0; i < sparkCount; i++) {
          nextSparks.push({
            x: rand(0, vw),
            y: rand(0, vh),
            vx: rand(-16, 16),
            vy: -rand(24, 72),
            size: rand(2.2, 4.5),
            alpha: rand(0.55, 0.95),
            life: rand(0, 2.4),
            maxLife: rand(2.2, 4.0),
            tone: i % 3 === 0 ? 'pink' : i % 3 === 1 ? 'gold' : 'rosegold',
            flickerPhase: rand(0, Math.PI * 2),
          });
        }
        sparksRef.current = nextSparks;
      }
      raysRef.current = [];
      heartOrbsRef.current = [];
    }

    if (phase === 'idle' || phase === 'waiting') {
      particlesRef.current = [];
      sparksRef.current = [];
      raysRef.current = [];
      heartOrbsRef.current = [];
      blastDebrisRef.current = [];
    }

    lastPhaseRef.current = phase;
  }, [phase, strikeKey, approachKey, disabled]);

  // Interactive tap & scroll sakura petal / heart burst while the romantic lobby is active
  useEffect(() => {
    if (disabled || paused || phase !== 'active' || typeof window === 'undefined') return;
    let lastScrollSpawn = 0;

    const spawnAt = (x: number, y: number, countParticles: number, countSparks: number) => {
      for (let i = 0; i < countParticles; i++) {
        if (particlesRef.current.length > 34) break;
        particlesRef.current.push({
          kind: 'burst',
          spriteIdx: i % 2 === 0 ? 0 : pickInt(PARTICLE_RECTS.length),
          x: x + rand(-12, 12),
          y: y + rand(-12, 12),
          vx: rand(-64, 64),
          vy: -rand(42, 108),
          size: rand(22, 34),
          rot: rand(-0.5, 0.5),
          vRot: rand(-2.2, 2.2),
          swayPhase: rand(0, Math.PI * 2),
          swaySpeed: rand(1.6, 3.0),
          swayAmp: rand(10, 20),
          pulsePhase: rand(0, Math.PI * 2),
          pulseSpeed: rand(2.5, 4.5),
          alpha: 0.9,
          life: 0,
          maxLife: rand(1.0, 1.65),
        });
      }
      for (let i = 0; i < countSparks; i++) {
        if (sparksRef.current.length > 48) break;
        sparksRef.current.push({
          x: x + rand(-14, 14),
          y: y + rand(-10, 10),
          vx: rand(-48, 48),
          vy: -rand(36, 94),
          size: rand(2.0, 3.8),
          alpha: 0.92,
          life: 0,
          maxLife: rand(0.9, 1.5),
          tone: Math.random() > 0.5 ? 'pink' : 'gold',
          flickerPhase: rand(0, Math.PI * 2),
        });
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      spawnAt(e.clientX, e.clientY, 2, 4);
    };

    const onScroll = () => {
      const now = performance.now();
      if (now - lastScrollSpawn < 260) return;
      lastScrollSpawn = now;
      const vw = window.innerWidth || 390;
      const vh = window.innerHeight || 844;
      spawnAt(rand(24, vw - 24), vh - rand(18, 65), 1, 3);
    };

    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('scroll', onScroll);
    };
  }, [phase, disabled, paused]);

  const canvasMounted = !disabled && phase !== 'idle' && phase !== 'waiting';

  // Smooth 60-120fps requestAnimationFrame loop (ZERO ctx.shadowBlur!)
  useEffect(() => {
    if (!canvasMounted || paused || typeof window === 'undefined') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let rafId = 0;
    const gpu = getMobileGpuProfile();
    let dpr = Math.min(window.devicePixelRatio || 1, gpu.maxDpr);
    let vw = window.innerWidth || 390;
    let vh = window.innerHeight || 844;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, gpu.maxDpr);
      vw = window.innerWidth || 390;
      vh = window.innerHeight || 844;
      canvas.width = Math.round(vw * dpr);
      canvas.height = Math.round(vh * dpr);
      canvas.style.width = `${vw}px`;
      canvas.style.height = `${vh}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });

    let prevTime = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;

      const cur = stateRef.current;
      const glowPink = glowPinkRef.current;
      const glowGold = glowGoldRef.current;
      const glowRose = glowRoseRef.current;
      const glowBurst = glowBurstRef.current;
      const particlesImg = particlesImgRef.current;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, vw, vh);

      const compact = vw < 520;
      const cx = vw * 0.5;
      const cy = vh * 0.46;

      // =========================================================================
      // ACT I: Personality Walk Cycles — Hinata (Left -> Center, shy tiptoe) &
      //        Naruto (Right -> Center, smooth romantic rose stride)
      // =========================================================================
      if (cur.phase === 'approach') {
        const dur = Math.max(400, cur.approachDurationMs);
        const elapsedMs = Math.max(0, now - approachStartRef.current);
        const rawT = Math.min(1, elapsedMs / dur);
        // Gentle anticipation ease so they meet right at the 1.70s beat
        const walkProgress = 1 - Math.pow(1 - rawT, 1.35);
        const elapsedSec = elapsedMs / 1000;

        // Character draw height scaled cleanly for phone & desktop
        const charH = Math.min(vh * 0.50, compact ? 275 : 385);
        const charW = charH * (WALK_CELL_W / WALK_CELL_H);
        const groundY = Math.min(vh * 0.80, cy + charH * 0.52);

        // Meeting positions right next to center so they transition seamlessly into the hug
        const meetGap = charW * 0.34;
        const hinataStartX = -charW * 0.35;
        const hinataEndX = cx - meetGap;
        const narutoStartX = vw + charW * 0.35;
        const narutoEndX = cx + meetGap;

        // Hinata's shy nervous step cadence: quick tiny timid steps + slight shy hesitation micro-pulse
        const shyMicroPulse = Math.sin(elapsedSec * 14.5) * 3.5;
        const hinataX = hinataStartX + (hinataEndX - hinataStartX) * walkProgress + shyMicroPulse * (1 - rawT * 0.6);
        const hinataBob = Math.abs(Math.sin(elapsedSec * 11.5)) * 7.5;
        const hinataTilt = Math.sin(elapsedSec * 6.2) * 0.048 + 0.025; // slight shy forward lean
        const hinataFrame = Math.floor(elapsedSec * 8.6) % WALK_FRAME_COUNT;

        // Naruto's smooth romantic glide: unhurried confident stride + gentle rose sway
        const narutoX = narutoStartX + (narutoEndX - narutoStartX) * walkProgress;
        const narutoBob = Math.abs(Math.sin(elapsedSec * 7.2)) * 4.5;
        const narutoTilt = Math.sin(elapsedSec * 3.6) * 0.018 - 0.012;
        const narutoFrame = Math.floor(elapsedSec * 6.2) % WALK_FRAME_COUNT;

        // Soft rose/gold ground aura glows underneath their feet (zero shadowBlur!)
        if (glowPink && glowGold) {
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 0.58 * Math.min(1, rawT * 3);
          ctx.drawImage(glowPink, hinataX - charW * 0.65, groundY - charW * 0.22, charW * 1.3, charW * 0.44);
          ctx.drawImage(glowGold, narutoX - charW * 0.65, groundY - charW * 0.22, charW * 1.3, charW * 0.44);
          ctx.globalCompositeOperation = 'source-over';
        }

        // Draw Hinata (Left -> Center, facing RIGHT)
        const hinataImg = hinataWalkImgRef.current;
        if (hinataImg && hinataImg.complete && hinataImg.naturalWidth > 0) {
          const cr = Math.cos(hinataTilt);
          const sr = Math.sin(hinataTilt);
          const anchorY = groundY - hinataBob;
          ctx.setTransform(dpr * cr, dpr * sr, -dpr * sr, dpr * cr, dpr * hinataX, dpr * anchorY);
          ctx.globalAlpha = Math.min(1, rawT * 5);
          ctx.drawImage(
            hinataImg,
            hinataFrame * WALK_CELL_W,
            0,
            WALK_CELL_W,
            WALK_CELL_H,
            -charW / 2,
            -charH,
            charW,
            charH
          );
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }

        // Draw Naruto (Right -> Center, facing LEFT)
        const narutoImg = narutoWalkImgRef.current;
        if (narutoImg && narutoImg.complete && narutoImg.naturalWidth > 0) {
          const cr = Math.cos(narutoTilt);
          const sr = Math.sin(narutoTilt);
          const anchorY = groundY - narutoBob;
          ctx.setTransform(dpr * cr, dpr * sr, -dpr * sr, dpr * cr, dpr * narutoX, dpr * anchorY);
          ctx.globalAlpha = Math.min(1, rawT * 5);
          ctx.drawImage(
            narutoImg,
            narutoFrame * WALK_CELL_W,
            0,
            WALK_CELL_W,
            WALK_CELL_H,
            -charW / 2,
            -charH,
            charW,
            charH
          );
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }

        // Spawn adorable blushing heart-steam puffs rising above Hinata's head as she walks shyly!
        if (now - lastSteamSpawnRef.current > 210 && rawT > 0.08 && rawT < 0.96) {
          lastSteamSpawnRef.current = now;
          particlesRef.current.push({
            kind: 'steam',
            spriteIdx: Math.random() > 0.35 ? 2 : 0, // blush heart-steam puff or sakura petal
            x: hinataX + rand(-charW * 0.14, charW * 0.14),
            y: groundY - charH * 0.92 + rand(-10, 6),
            vx: rand(-18, 22),
            vy: -rand(46, 84),
            size: rand(26, compact ? 38 : 46),
            rot: rand(-0.25, 0.25),
            vRot: rand(-0.8, 0.8),
            swayPhase: rand(0, Math.PI * 2),
            swaySpeed: 3.2,
            swayAmp: 12,
            pulsePhase: rand(0, Math.PI * 2),
            pulseSpeed: 4.5,
            alpha: 0.95,
            life: 0,
            maxLife: rand(0.75, 1.15),
          });
        }

        // Spawn romantic golden sparkles & rose petals trailing Naruto!
        if (now - lastNarutoTrailRef.current > 190 && rawT > 0.08 && rawT < 0.96) {
          lastNarutoTrailRef.current = now;
          particlesRef.current.push({
            kind: 'steam',
            spriteIdx: Math.random() > 0.4 ? 3 : 1, // golden sparkle star or rose-gold heart
            x: narutoX + rand(-charW * 0.18, charW * 0.24),
            y: groundY - charH * rand(0.45, 0.85),
            vx: rand(12, 42),
            vy: -rand(28, 62),
            size: rand(22, compact ? 34 : 42),
            rot: rand(-0.3, 0.3),
            vRot: rand(-1.2, 1.2),
            swayPhase: rand(0, Math.PI * 2),
            swaySpeed: 2.6,
            swayAmp: 10,
            pulsePhase: rand(0, Math.PI * 2),
            pulseSpeed: 5.0,
            alpha: 0.94,
            life: 0,
            maxLife: rand(0.7, 1.1),
          });
        }

        // Glowing center heart-spark right before they collide (last 30% of approach)
        if (rawT > 0.65 && glowBurst) {
          const build = (rawT - 0.65) / 0.35;
          const r = (24 + build * 92) * (0.9 + 0.16 * Math.sin(now * 0.035));
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = build * 0.78;
          ctx.drawImage(glowBurst, cx - r, groundY - charH * 0.56 - r, r * 2, r * 2);
          ctx.globalCompositeOperation = 'source-over';
        }
      }

      // =========================================================================
      // ACT II: 1.70s CLASH SHOCKWAVE — Heart-Shaped Ring + Rose-Gold Sunburst
      // =========================================================================
      if (cur.phase === 'embrace' || cur.phase === 'celebrate') {
        const elapsedMs = now - strikeStartRef.current;

        // 1. Blinding rose-gold core radial flash (0..580ms)
        if (glowBurst && elapsedMs >= 0 && elapsedMs < 580) {
          const bt = elapsedMs / 580;
          const radius = (0.3 + (1 - Math.pow(1 - bt, 2.7)) * 2.9) * Math.min(vw, vh) * 0.62;
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = Math.max(0, (1 - bt) * 0.92);
          ctx.drawImage(glowBurst, cx - radius, cy - radius, radius * 2, radius * 2);
          ctx.globalCompositeOperation = 'source-over';
        }

        // Volumetric rose-gold clash shockwave rings + luminous radial stardust burst
        renderCinematicBlastCore({
          ctx,
          style: 'hinata',
          ox: cx,
          oy: cy,
          maxRadius: cur.maxRadius,
          elapsedMs,
          dt,
          vw,
          vh,
          debris: blastDebrisRef.current,
          glowBurst,
        });

        // 2. Sakura-pink & warm-gold clash rays (0..560ms)
        if (raysRef.current.length > 0 && elapsedMs >= 0 && elapsedMs < 560) {
          const lt = elapsedMs / 560;
          ctx.globalCompositeOperation = 'lighter';
          ctx.lineCap = 'round';
          for (const sl of raysRef.current) {
            const headR = sl.startR + sl.speed * (elapsedMs / 1000) * (1 - lt * 0.35);
            const tailR = Math.max(sl.startR, headR - sl.length * (1 - lt * 0.4));
            const ca = Math.cos(sl.angle);
            const sa = Math.sin(sl.angle);
            ctx.globalAlpha = sl.alpha * (1 - lt * lt);
            ctx.strokeStyle = sl.pink ? '#f9a8d4' : '#fde68a';
            ctx.lineWidth = sl.width * (1 - lt * 0.45);
            ctx.beginPath();
            ctx.moveTo(cx + ca * tailR, cy + sa * tailR);
            ctx.lineTo(cx + ca * headR, cy + sa * headR);
            ctx.stroke();
          }
          ctx.globalCompositeOperation = 'source-over';
        }

        // 3. Expanding Heart-Shaped Luminous Orb Wave (0..1050ms)
        if (
          heartOrbsRef.current.length > 0 &&
          elapsedMs >= 0 &&
          elapsedMs < 1050 &&
          glowPink &&
          glowGold
        ) {
          const t = elapsedMs / 1050;
          const eased = 1 - Math.pow(1 - t, 3.0);
          const scale = eased * Math.max(vw, vh) * 0.85;
          const fade = t < 0.58 ? 1 : Math.max(0, 1 - (t - 0.58) / 0.42);

          ctx.globalCompositeOperation = 'lighter';
          for (const orb of heartOrbsRef.current) {
            const { hx, hy } = heartPoint(orb.t);
            const x = cx + hx * scale * orb.speedMul + Math.cos(orb.t) * orb.jitter * t;
            const y = cy + hy * scale * orb.speedMul + Math.sin(orb.t) * orb.jitter * t;
            if (x < -40 || x > vw + 40 || y < -40 || y > vh + 40) continue;
            const rad = orb.size * (1.15 + t * 0.85) * 1.9;
            ctx.globalAlpha = orb.alpha * fade * 0.86;
            ctx.drawImage(orb.pink ? glowPink : glowGold, x - rad, y - rad, rad * 2, rad * 2);
          }
          ctx.globalCompositeOperation = 'source-over';
        }

        // Continuous cute blush heart-steam puffs rising gently above Hinata during the embrace!
        if (now - lastSteamSpawnRef.current > 460 && elapsedMs < 4300) {
          lastSteamSpawnRef.current = now;
          particlesRef.current.push({
            kind: 'steam',
            spriteIdx: Math.random() > 0.35 ? 2 : 1,
            x: cx - (compact ? 42 : 68) + rand(-22, 22),
            y: cy - (compact ? 72 : 108) + rand(-12, 12),
            vx: rand(-18, 18),
            vy: -rand(38, 72),
            size: rand(26, compact ? 40 : 48),
            rot: rand(-0.22, 0.22),
            vRot: rand(-0.7, 0.7),
            swayPhase: rand(0, Math.PI * 2),
            swaySpeed: 2.8,
            swayAmp: 12,
            pulsePhase: rand(0, Math.PI * 2),
            pulseSpeed: 4.0,
            alpha: 0.92,
            life: 0,
            maxLife: rand(0.95, 1.45),
          });
        }
      }

      // =========================================================================
      // SPARKLE BOKEH ORBS (Pink, Gold, Rose-Gold floating upward)
      // =========================================================================
      if (
        (cur.phase === 'approach' ||
          cur.phase === 'embrace' ||
          cur.phase === 'celebrate' ||
          cur.phase === 'active') &&
        glowPink &&
        glowGold &&
        glowRose
      ) {
        const cap = Math.max(14, Math.round((compact ? 24 : 36) * gpu.particleScale));
        ctx.globalCompositeOperation = 'lighter';
        for (let i = sparksRef.current.length - 1; i >= 0; i--) {
          const e = sparksRef.current[i];
          e.life += dt;
          e.x += (e.vx + Math.sin(e.life * 2.4 + e.flickerPhase) * 16) * dt;
          e.y += e.vy * dt;

          if (e.life >= e.maxLife || e.y < -20) {
            if (sparksRef.current.length <= cap) {
              e.x = rand(0, vw);
              e.y = vh - rand(0, 64);
              e.vx = rand(-16, 16);
              e.vy = -rand(26, 76);
              e.life = 0;
              e.maxLife = rand(2.2, 4.0);
            } else {
              sparksRef.current.splice(i, 1);
              continue;
            }
          }

          const progress = e.life / e.maxLife;
          const env = progress < 0.16 ? progress / 0.16 : 1 - (progress - 0.16) / 0.84;
          const flicker = 0.68 + 0.32 * Math.sin(now * 0.012 + e.flickerPhase);
          const alpha = Math.max(0, e.alpha * env * flicker);
          if (alpha <= 0.03) continue;

          const r = e.size * (1 - progress * 0.3) * 3.5;
          const stamp =
            e.tone === 'pink' ? glowPink : e.tone === 'gold' ? glowGold : glowRose;
          ctx.globalAlpha = alpha;
          ctx.drawImage(stamp, e.x - r, e.y - r, r * 2, r * 2);
        }
        ctx.globalCompositeOperation = 'source-over';
      }

      // =========================================================================
      // ALL 4 ROMANTIC PARTICLE SPRITES (Sakura Petal, Rose-Gold Heart,
      //                                  Blush Heart Steam, Golden Sparkle Star)
      // =========================================================================
      if (particlesImg && particlesImg.complete && particlesImg.naturalWidth > 0) {
        for (let i = particlesRef.current.length - 1; i >= 0; i--) {
          const m = particlesRef.current[i];
          m.life += dt;

          if (m.kind === 'ambient') {
            m.x += (m.vx + Math.sin(m.life * m.swaySpeed + m.swayPhase) * m.swayAmp) * dt;
            m.y += m.vy * dt;
            m.rot += m.vRot * dt;
            if (m.vy > 0 && m.y > vh + 56) {
              m.y = -rand(24, 90);
              m.x = rand(10, vw - 10);
            } else if (m.vy < 0 && m.y < -56) {
              m.y = vh + rand(24, 90);
              m.x = rand(10, vw - 10);
            }
            if (m.x < -56) m.x = vw + 44;
            if (m.x > vw + 56) m.x = -44;
          } else if (m.kind === 'burst') {
            m.vx *= Math.pow(0.32, dt);
            m.vy = m.vy * Math.pow(0.38, dt) + (m.spriteIdx === 0 ? 28 : -36) * dt;
            m.x += (m.vx + Math.sin(m.life * m.swaySpeed + m.swayPhase) * m.swayAmp) * dt;
            m.y += m.vy * dt;
            m.rot += m.vRot * dt;
            if (m.life >= m.maxLife) {
              particlesRef.current.splice(i, 1);
              continue;
            }
          } else if (m.kind === 'steam') {
            m.x += (m.vx + Math.sin(m.life * m.swaySpeed + m.swayPhase) * m.swayAmp) * dt;
            m.y += m.vy * dt;
            m.rot += m.vRot * dt;
            if (m.life >= m.maxLife) {
              particlesRef.current.splice(i, 1);
              continue;
            }
          } else {
            m.x += m.vx * dt;
            m.y += m.vy * dt;
            m.rot += m.vRot * dt;
            if (m.life >= m.maxLife) {
              particlesRef.current.splice(i, 1);
              continue;
            }
          }

          const rect = PARTICLE_RECTS[m.spriteIdx % PARTICLE_RECTS.length];
          const progress = m.kind === 'ambient' ? 0 : m.life / m.maxLife;
          const fadeOut =
            m.kind === 'ambient'
              ? 1
              : m.kind === 'steam'
              ? progress < 0.15
                ? progress / 0.15
                : Math.max(0, 1 - (progress - 0.15) / 0.85)
              : Math.max(0, 1 - Math.pow(progress, 1.55));
          const pulseScale =
            m.kind === 'implode'
              ? 1 - progress * 0.82
              : m.kind === 'steam'
              ? 0.65 + progress * 0.6
              : 0.9 + 0.14 * Math.sin(m.life * m.pulseSpeed + m.pulsePhase);

          const cr = Math.cos(m.rot) * pulseScale;
          const sr = Math.sin(m.rot) * pulseScale;
          ctx.setTransform(dpr * cr, dpr * sr, -dpr * sr, dpr * cr, dpr * m.x, dpr * m.y);
          ctx.globalAlpha = Math.max(0, Math.min(1, m.alpha * fadeOut));
          ctx.drawImage(
            particlesImg,
            rect.x,
            rect.y,
            rect.w,
            rect.h,
            -m.size / 2,
            -m.size / 2,
            m.size,
            m.size
          );
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      // =========================================================================
      // ACT III: 2.90s–6.50s KIBA & AKAMARU ANIMATED CAMEO (3-Frame Bounce +
      //          Real Sakura Petals Tossed from Kiba's Hand on Frame 2!)
      // =========================================================================
      if (cur.phase === 'celebrate') {
        const kibaImg = kibaImgRef.current;
        const celMs = Math.max(0, now - celebrateStartRef.current);
        const totalCelMs = 3550; // ~2.90s -> ~6.45s
        if (kibaImg && kibaImg.complete && kibaImg.naturalWidth > 0 && celMs < totalCelMs) {
          // Spring pop-in (0..380ms), lively groove hold, graceful slide-down fade (last 480ms)
          const enterT = Math.min(1, celMs / 380);
          const springY =
            enterT < 1
              ? 1 - Math.pow(1 - enterT, 3) * Math.cos(enterT * Math.PI * 1.4)
              : 1;
          const exitT = celMs > totalCelMs - 480 ? (celMs - (totalCelMs - 480)) / 480 : 0;
          const alpha = Math.min(1, enterT * 3.5) * Math.max(0, 1 - exitT);

          // Cycle dynamically through all 3 expressive Kiba & Akamaru frames (~2.35 fps -> ~425ms each)
          const cyclePos = celMs / 440;
          const cycleInt = Math.floor(cyclePos);
          const kibaFrame = cycleInt % KIBA_FRAME_COUNT;

          const drawW = Math.min(vw * 0.62, compact ? 236 : 336);
          const drawH = drawW * (KIBA_CELL_H / KIBA_CELL_W);
          const baseX = vw - drawW * 0.52 - (compact ? 4 : 24);
          const baseY = vh + (1 - springY) * drawH * 0.95 + exitT * drawH * 0.55;

          // Rhythmic joyful hop on Frame 1 (fist-pump) & gentle sway on Frame 2 (petal toss)
          const hopY =
            kibaFrame === 1
              ? Math.abs(Math.sin(celMs * 0.016)) * 12
              : Math.abs(Math.sin(celMs * 0.009)) * 5;
          const tilt =
            kibaFrame === 0
              ? -0.025
              : kibaFrame === 1
              ? Math.sin(celMs * 0.015) * 0.04
              : 0.025;

          // Spawn real flying sakura petals & hearts right out of Kiba's raised hand every time Frame 2 hits!
          if (kibaFrame === 2 && cycleInt !== lastKibaTossCycleRef.current) {
            lastKibaTossCycleRef.current = cycleInt;
            const handX = baseX + drawW * 0.24;
            const handY = baseY - drawH * 0.72;
            for (let p = 0; p < 7; p++) {
              particlesRef.current.push({
                kind: 'burst',
                spriteIdx: p % 3 === 0 ? 1 : 0, // mostly sakura petals + glossy hearts
                x: handX + rand(-18, 18),
                y: handY + rand(-14, 14),
                vx: rand(-240, -45),
                vy: -rand(160, 310),
                size: rand(24, compact ? 38 : 46),
                rot: rand(-0.6, 0.6),
                vRot: rand(-3.5, 3.5),
                swayPhase: rand(0, Math.PI * 2),
                swaySpeed: 2.8,
                swayAmp: 18,
                pulsePhase: rand(0, Math.PI * 2),
                pulseSpeed: 3.5,
                alpha: 0.96,
                life: 0,
                maxLife: rand(1.3, 2.0),
              });
            }
          }

          // Warm rose-gold halo glow behind Kiba & Akamaru
          if (glowRose) {
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = alpha * 0.42;
            ctx.drawImage(
              glowRose,
              baseX - drawW * 0.62,
              baseY - drawH * 0.95,
              drawW * 1.24,
              drawH * 1.1
            );
            ctx.globalCompositeOperation = 'source-over';
          }

          const cr = Math.cos(tilt);
          const sr = Math.sin(tilt);
          ctx.setTransform(dpr * cr, dpr * sr, -dpr * sr, dpr * cr, dpr * baseX, dpr * (baseY - hopY));
          ctx.globalAlpha = alpha;
          ctx.drawImage(
            kibaImg,
            kibaFrame * KIBA_CELL_W,
            0,
            KIBA_CELL_W,
            KIBA_CELL_H,
            -drawW / 2,
            -drawH,
            drawW,
            drawH
          );
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [canvasMounted, paused]);

  if (disabled || phase === 'idle' || phase === 'waiting') return null;

  const isForegroundAction =
    phase === 'approach' ||
    phase === 'embrace' ||
    phase === 'celebrate' ||
    phase === 'closing';

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="hinata-particle-canvas"
      className={`fixed inset-0 pointer-events-none select-none ${
        isForegroundAction ? 'z-[58]' : 'z-[26]'
      }`}
    />
  );
};
