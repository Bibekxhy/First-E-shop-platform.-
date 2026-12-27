import React, { useEffect, useRef } from 'react';
import { getMobileGpuProfile, loadSpriteImageWithRetry } from '../utils/worldMotionPrefs';

export type TsukuyomiPhase = 'idle' | 'building' | 'inhale' | 'spreading' | 'active' | 'closing';

interface TsukuyomiParticleCanvasProps {
  phase: TsukuyomiPhase;
  originX: number;
  originY: number;
  maxRadius: number;
  strikeKey: number;
  crowsSpritesUrl: string;
  feathersUrl: string;
  disabled?: boolean;
  paused?: boolean;
}

interface SpriteRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// Normalized 6-frame eye-aligned crow wing-flap cycle in crow-flight-cycle.webp (1920x320, 320x320 each)
// Frame 0: High upstroke -> 1: Horizontal glide -> 2: Power downstroke -> 3: Swept recovery -> 4: Mid-upstroke -> 5: High crest
const CROW_CELL_W = 320;
const CROW_CELL_H = 320;
const CROW_FRAME_COUNT = 6;
const CROW_GLIDE_FRAME = 1;

// Exact 6 non-overlapping feather rects inside feathers.png (595x640)
const FEATHER_RECTS: readonly SpriteRect[] = [
  { x: 370, y: 0, w: 137, h: 133 },
  { x: 0, y: 86, w: 178, h: 163 },
  { x: 201, y: 196, w: 66, h: 126 },
  { x: 285, y: 311, w: 109, h: 118 },
  { x: 424, y: 404, w: 171, h: 143 },
  { x: 39, y: 492, w: 171, h: 148 },
];

interface ChakraStreak {
  angle: number;
  dist: number;
  speed: number;
  length: number;
  width: number;
  alpha: number;
}

interface CrowParticle {
  kind: 'burst' | 'ambient' | 'implode';
  flapFloat: number;
  flapSpeed: number;
  isGliding: boolean;
  glideTimer: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  scale: number;
  targetScale: number;
  rotation: number;
  flipX: boolean;
  alpha: number;
  life: number;
  maxLife: number;
  bobPhase: number;
  bobSpeed: number;
  curve: number;
}

interface FeatherParticle {
  kind: 'ambient' | 'scatter' | 'implode';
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
  flipPhase: number;
  flipSpeed: number;
  alpha: number;
  life: number;
  maxLife: number;
}

interface EmberParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  life: number;
  maxLife: number;
  isAsh: boolean;
  flickerPhase: number;
}

interface LiquidDroplet {
  angle: number;
  radiusOffset: number;
  speedMul: number;
  size: number;
  stretch: number;
  bright: boolean;
  alpha: number;
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const pickInt = (maxExclusive: number) => Math.floor(Math.random() * maxExclusive);

/** Pre-bake soft radial glow stamps once to eliminate expensive per-frame ctx.shadowBlur! */
function createGlowStamp(innerColor: string, midColor: string, size = 64): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;
  const half = size / 2;
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, innerColor);
  grad.addColorStop(0.28, midColor);
  grad.addColorStop(0.65, 'rgba(185, 28, 28, 0.14)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/** Crisp procedural flapping-crow silhouette fallback while crow-flight-cycle.webp is still decoding */
function drawFallbackFlappingCrow(
  ctx: CanvasRenderingContext2D,
  wingRad: number,
  drawSize: number
): void {
  const s = drawSize * 0.32;
  const wingY = Math.sin(wingRad) * s * 0.95;
  ctx.fillStyle = '#0c0a10';
  ctx.strokeStyle = 'rgba(239, 68, 68, 0.55)';
  ctx.lineWidth = Math.max(1, s * 0.045);

  ctx.beginPath();
  // Body & beak facing left (matches crow-flight-cycle.webp orientation)
  ctx.moveTo(-s * 0.85, -s * 0.04);
  ctx.quadraticCurveTo(-s * 0.35, -s * 0.28, s * 0.28, -s * 0.14);
  ctx.lineTo(s * 0.88, -s * 0.06);
  ctx.lineTo(s * 0.72, s * 0.18);
  ctx.quadraticCurveTo(s * 0.1, s * 0.24, -s * 0.45, s * 0.16);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Far & near flapping wings
  ctx.beginPath();
  ctx.moveTo(-s * 0.12, -s * 0.08);
  ctx.quadraticCurveTo(s * 0.08, -wingY * 1.15 - s * 0.12, s * 0.48, -wingY * 1.05);
  ctx.quadraticCurveTo(s * 0.22, -wingY * 0.35, s * 0.25, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-s * 0.22, -s * 0.02);
  ctx.quadraticCurveTo(-s * 0.45, -wingY * 1.25 - s * 0.16, -s * 0.78, -wingY * 1.1);
  ctx.quadraticCurveTo(-s * 0.38, -wingY * 0.3, s * 0.12, s * 0.04);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Glowing Sharingan red eye
  ctx.fillStyle = '#ef4444';
  ctx.beginPath();
  ctx.arc(-s * 0.56, -s * 0.06, Math.max(1.2, s * 0.055), 0, Math.PI * 2);
  ctx.fill();
}

export const TsukuyomiParticleCanvas: React.FC<TsukuyomiParticleCanvasProps> = ({
  phase,
  originX,
  originY,
  maxRadius,
  strikeKey,
  crowsSpritesUrl,
  feathersUrl,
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
  });
  stateRef.current = { phase, originX, originY, maxRadius, strikeKey };

  const crowImgRef = useRef<HTMLImageElement | null>(null);
  const featherImgRef = useRef<HTMLImageElement | null>(null);
  const glowRedRef = useRef<HTMLCanvasElement | null>(null);
  const glowRoseRef = useRef<HTMLCanvasElement | null>(null);

  const streaksRef = useRef<ChakraStreak[]>([]);
  const crowsRef = useRef<CrowParticle[]>([]);
  const feathersRef = useRef<FeatherParticle[]>([]);
  const embersRef = useRef<EmberParticle[]>([]);
  const dropletsRef = useRef<LiquidDroplet[]>([]);
  const strikeStartRef = useRef<number>(0);
  const lastPhaseRef = useRef<TsukuyomiPhase>('idle');
  const lastStrikeKeyRef = useRef<number>(0);

  // Load sprite images & pre-bake glow stamps once
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!glowRedRef.current) {
      glowRedRef.current = createGlowStamp('rgba(254,202,202,1)', 'rgba(239,68,68,0.75)', 64);
    }
    if (!glowRoseRef.current) {
      glowRoseRef.current = createGlowStamp('rgba(255,241,242,1)', 'rgba(220,38,38,0.7)', 64);
    }
    const cancelCrow = loadSpriteImageWithRetry(crowsSpritesUrl, (img) => {
      crowImgRef.current = img;
    });
    const cancelFeather = loadSpriteImageWithRetry(feathersUrl, (img) => {
      featherImgRef.current = img;
    });
    return () => {
      cancelCrow();
      cancelFeather();
    };
  }, [crowsSpritesUrl, feathersUrl]);

  // Spawn phase-specific bursts whenever phase or strikeKey changes
  useEffect(() => {
    if (disabled || typeof window === 'undefined') return;
    const vw = window.innerWidth || 390;
    const vh = window.innerHeight || 844;
    const compact = vw < 520;
    const gpu = getMobileGpuProfile();
    const scaleCount = (n: number, min = 2) => Math.max(min, Math.round(n * gpu.particleScale));
    const { originX: ox, originY: oy } = stateRef.current;

    if (phase === 'building' && lastPhaseRef.current !== 'building') {
      const count = scaleCount(compact ? 14 : 18, 8);
      const nextStreaks: ChakraStreak[] = [];
      for (let i = 0; i < count; i++) {
        nextStreaks.push({
          angle: (i / count) * Math.PI * 2 + rand(-0.18, 0.18),
          dist: rand(34, Math.min(vw, vh) * 0.24),
          speed: rand(96, 190),
          length: rand(14, 30),
          width: rand(1.4, 2.6),
          alpha: rand(0.42, 0.8),
        });
      }
      streaksRef.current = nextStreaks;
    }

    if (phase === 'spreading' && strikeKey !== lastStrikeKeyRef.current) {
      lastStrikeKeyRef.current = strikeKey;
      strikeStartRef.current = performance.now();
      streaksRef.current = [];

      // 1. Sharingan Radial Crow Explosion — genuinely flapping crows bursting out of shattered Mangekyō!
      const burstCount = scaleCount(compact ? 16 : 22, 10);
      const burstCrows: CrowParticle[] = [];
      for (let i = 0; i < burstCount; i++) {
        const isHeroCloseUp = i < 4;
        const baseAngle = isHeroCloseUp
          ? (i === 0 ? 0.35 : i === 1 ? 2.75 : i === 2 ? 0.85 : 2.25) + rand(-0.14, 0.14)
          : i < burstCount * 0.74
          ? rand(-0.18, Math.PI + 0.18)
          : rand(0, Math.PI * 2);
        const speed = isHeroCloseUp
          ? rand(520, compact ? 760 : 980)
          : rand(440, compact ? 880 : 1220);
        const vx = Math.cos(baseAngle) * speed;
        const vy = Math.sin(baseAngle) * speed;
        // Hero crows burst straight out of the giant center-screen Mangekyō iris toward the customer's face!
        const spawnX = isHeroCloseUp ? vw * 0.5 + rand(-24, 24) : ox + rand(-12, 12);
        const spawnY = isHeroCloseUp ? vh * 0.41 + rand(-18, 18) : oy + rand(-12, 12);
        burstCrows.push({
          kind: 'burst',
          flapFloat: rand(0, CROW_FRAME_COUNT),
          flapSpeed: isHeroCloseUp ? rand(13.5, 16.5) : rand(11.5, 15.5),
          isGliding: false,
          glideTimer: 0,
          x: spawnX,
          y: spawnY,
          vx,
          vy,
          scale: isHeroCloseUp ? rand(0.24, 0.36) : rand(0.16, 0.3),
          targetScale: isHeroCloseUp
            ? rand(0.84, compact ? 1.05 : 1.24)
            : rand(0.44, compact ? 0.68 : 0.86),
          rotation: 0,
          flipX: vx > 0,
          alpha: isHeroCloseUp ? 1 : rand(0.88, 1),
          life: 0,
          maxLife: isHeroCloseUp ? rand(0.95, 1.32) : rand(0.82, 1.30),
          bobPhase: rand(0, Math.PI * 2),
          bobSpeed: rand(4.5, 7.5),
          curve: rand(-180, 180),
        });
      }

      // Seed 5 layered ambient flying crows (2 already cruising on-screen below header so there's zero empty gap!)
      const ambientCrowCount = compact ? 4 : 5;
      const minSkyY = Math.max(122, vh * 0.16);
      for (let i = 0; i < ambientCrowCount; i++) {
        const fromRight = i % 2 === 0;
        const farBird = i >= 3;
        const speed = farBird ? rand(68, 108) : rand(96, 152);
        const startOnScreen = i < 2;
        const startX = startOnScreen
          ? fromRight
            ? vw * rand(0.55, 0.92)
            : vw * rand(0.08, 0.42)
          : fromRight
          ? vw + rand(40, 220)
          : -rand(60, 220);
        burstCrows.push({
          kind: 'ambient',
          flapFloat: rand(0, CROW_FRAME_COUNT),
          flapSpeed: farBird ? rand(7.8, 9.6) : rand(8.8, 11.4),
          isGliding: false,
          glideTimer: rand(0.9, 2.2),
          x: startX,
          y: rand(minSkyY, vh * (farBird ? 0.42 : 0.56)),
          vx: fromRight ? -speed : speed,
          vy: rand(-10, 10),
          scale: farBird
            ? rand(0.26, compact ? 0.34 : 0.42)
            : rand(0.38, compact ? 0.5 : 0.64),
          targetScale: 0.48,
          rotation: 0,
          flipX: !fromRight,
          alpha: farBird ? rand(0.56, 0.72) : rand(0.76, 0.94),
          life: 0,
          maxLife: 999,
          bobPhase: rand(0, Math.PI * 2),
          bobSpeed: rand(1.4, 2.4),
          curve: 0,
        });
      }
      crowsRef.current = burstCrows;

      // 2. Crimson splash droplets riding the expanding shockwave
      const dropletCount = scaleCount(compact ? 26 : 38, 16);
      const drops: LiquidDroplet[] = [];
      for (let i = 0; i < dropletCount; i++) {
        drops.push({
          angle: (i / dropletCount) * Math.PI * 2 + rand(-0.1, 0.1),
          radiusOffset: rand(-30, 22),
          speedMul: rand(0.92, 1.14),
          size: rand(3.2, 8.8),
          stretch: rand(2.0, 4.4),
          bright: Math.random() > 0.42,
          alpha: rand(0.68, 1),
        });
      }
      dropletsRef.current = drops;

      // 3. Falling ambient feathers + scatter burst feathers
      const nextFeathers: FeatherParticle[] = [];
      const ambientFeathers = scaleCount(compact ? 10 : 14, 6);
      for (let i = 0; i < ambientFeathers; i++) {
        nextFeathers.push({
          kind: 'ambient',
          spriteIdx: pickInt(FEATHER_RECTS.length),
          x: rand(0, vw),
          y: rand(-vh * 0.5, vh * 0.65),
          vx: rand(-14, 14),
          vy: rand(28, 62),
          size: rand(22, 40),
          rot: rand(0, Math.PI * 2),
          vRot: rand(-0.85, 0.85),
          swayPhase: rand(0, Math.PI * 2),
          swaySpeed: rand(1.1, 2.2),
          swayAmp: rand(18, 40),
          flipPhase: rand(0, Math.PI * 2),
          flipSpeed: rand(1.2, 2.4),
          alpha: rand(0.6, 0.88),
          life: 0,
          maxLife: 999,
        });
      }
      const scatterCount = scaleCount(compact ? 10 : 13, 6);
      for (let i = 0; i < scatterCount; i++) {
        const ang = rand(-0.1, Math.PI + 0.1);
        const spd = rand(210, 520);
        nextFeathers.push({
          kind: 'scatter',
          spriteIdx: pickInt(FEATHER_RECTS.length),
          x: ox + rand(-14, 14),
          y: oy + rand(-14, 14),
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          size: rand(22, 38),
          rot: rand(0, Math.PI * 2),
          vRot: rand(-4.5, 4.5),
          swayPhase: rand(0, Math.PI * 2),
          swaySpeed: rand(2, 3.5),
          swayAmp: rand(12, 26),
          flipPhase: rand(0, Math.PI * 2),
          flipSpeed: rand(3, 5),
          alpha: 0.95,
          life: 0,
          maxLife: rand(1.0, 1.7),
        });
      }
      feathersRef.current = nextFeathers;

      // 4. Rising Amaterasu embers & dark ash
      const emberCount = scaleCount(compact ? 20 : 30, 12);
      const nextEmbers: EmberParticle[] = [];
      for (let i = 0; i < emberCount; i++) {
        nextEmbers.push({
          x: rand(0, vw),
          y: vh - rand(0, 140),
          vx: rand(-22, 22),
          vy: -rand(42, 128),
          size: rand(2.0, 4.4),
          alpha: rand(0.5, 0.98),
          life: rand(0, 1.8),
          maxLife: rand(1.8, 3.4),
          isAsh: Math.random() < 0.28,
          flickerPhase: rand(0, Math.PI * 2),
        });
      }
      embersRef.current = nextEmbers;
    }

    if (phase === 'closing' && lastPhaseRef.current !== 'closing') {
      const implodeCrows: CrowParticle[] = [];
      for (let i = 0; i < 10; i++) {
        const ang = (i / 10) * Math.PI * 2 + rand(-0.2, 0.2);
        const startDist = rand(140, Math.max(vw, vh) * 0.72);
        const sx = ox + Math.cos(ang) * startDist;
        const sy = oy + Math.sin(ang) * startDist;
        implodeCrows.push({
          kind: 'implode',
          flapFloat: rand(0, CROW_FRAME_COUNT),
          flapSpeed: rand(14, 17),
          isGliding: false,
          glideTimer: 0,
          x: sx,
          y: sy,
          vx: (ox - sx) / 0.32,
          vy: (oy - sy) / 0.32,
          scale: rand(0.38, 0.6),
          targetScale: 0.08,
          rotation: 0,
          flipX: ox > sx,
          alpha: 0.92,
          life: 0,
          maxLife: 0.34,
          bobPhase: 0,
          bobSpeed: 0,
          curve: 0,
        });
      }
      crowsRef.current = implodeCrows;

      const implodeFeathers: FeatherParticle[] = [];
      for (let i = 0; i < 12; i++) {
        const ang = rand(0, Math.PI * 2);
        const startDist = rand(90, Math.max(vw, vh) * 0.65);
        const sx = ox + Math.cos(ang) * startDist;
        const sy = oy + Math.sin(ang) * startDist;
        implodeFeathers.push({
          kind: 'implode',
          spriteIdx: pickInt(FEATHER_RECTS.length),
          x: sx,
          y: sy,
          vx: (ox - sx) / 0.32,
          vy: (oy - sy) / 0.32,
          size: rand(22, 36),
          rot: rand(0, Math.PI * 2),
          vRot: rand(-8, 8),
          swayPhase: 0,
          swaySpeed: 0,
          swayAmp: 0,
          flipPhase: 0,
          flipSpeed: 0,
          alpha: 0.92,
          life: 0,
          maxLife: 0.34,
        });
      }
      feathersRef.current = implodeFeathers;
      dropletsRef.current = [];
    }

    // Ensure ambient flapping crows exist if user tapped to skip straight into 'active'
    if (phase === 'active' && !crowsRef.current.some((c) => c.kind === 'ambient')) {
      const ambientCrowCount = compact ? 4 : 5;
      const minSkyY = Math.max(122, vh * 0.16);
      const seeded: CrowParticle[] = [];
      for (let i = 0; i < ambientCrowCount; i++) {
        const fromRight = i % 2 === 0;
        const farBird = i >= 3;
        const speed = farBird ? rand(68, 108) : rand(96, 152);
        seeded.push({
          kind: 'ambient',
          flapFloat: rand(0, CROW_FRAME_COUNT),
          flapSpeed: farBird ? rand(7.8, 9.6) : rand(8.8, 11.4),
          isGliding: false,
          glideTimer: rand(0.9, 2.2),
          x: rand(vw * 0.08, vw * 0.92),
          y: rand(minSkyY, vh * (farBird ? 0.42 : 0.56)),
          vx: fromRight ? -speed : speed,
          vy: rand(-10, 10),
          scale: farBird
            ? rand(0.26, compact ? 0.34 : 0.42)
            : rand(0.38, compact ? 0.5 : 0.64),
          targetScale: 0.48,
          rotation: 0,
          flipX: !fromRight,
          alpha: farBird ? rand(0.56, 0.72) : rand(0.76, 0.94),
          life: 0,
          maxLife: 999,
          bobPhase: rand(0, Math.PI * 2),
          bobSpeed: rand(1.4, 2.4),
          curve: 0,
        });
      }
      crowsRef.current = seeded;
    }

    if (phase === 'idle') {
      streaksRef.current = [];
      crowsRef.current = [];
      feathersRef.current = [];
      embersRef.current = [];
      dropletsRef.current = [];
    }

    lastPhaseRef.current = phase;
  }, [phase, strikeKey, disabled]);

  // Subtle interactive touch & scroll scatter while Tsukuyomi is active
  useEffect(() => {
    if (disabled || paused || phase !== 'active' || typeof window === 'undefined') return;
    let lastScrollSpawn = 0;

    const spawnAt = (x: number, y: number, countFeathers: number, countEmbers: number) => {
      for (let i = 0; i < countFeathers; i++) {
        if (feathersRef.current.length > 28) break;
        feathersRef.current.push({
          kind: 'scatter',
          spriteIdx: pickInt(FEATHER_RECTS.length),
          x: x + rand(-12, 12),
          y: y + rand(-12, 12),
          vx: rand(-90, 90),
          vy: rand(-85, 25),
          size: rand(18, 30),
          rot: rand(0, Math.PI * 2),
          vRot: rand(-3.5, 3.5),
          swayPhase: rand(0, Math.PI * 2),
          swaySpeed: rand(2, 3.2),
          swayAmp: rand(12, 24),
          flipPhase: rand(0, Math.PI * 2),
          flipSpeed: rand(2.5, 4.5),
          alpha: 0.82,
          life: 0,
          maxLife: rand(1.0, 1.6),
        });
      }
      for (let i = 0; i < countEmbers; i++) {
        if (embersRef.current.length > 42) break;
        embersRef.current.push({
          x: x + rand(-16, 16),
          y: y + rand(-10, 10),
          vx: rand(-55, 55),
          vy: -rand(45, 115),
          size: rand(2, 3.8),
          alpha: 0.92,
          life: 0,
          maxLife: rand(0.9, 1.5),
          isAsh: false,
          flickerPhase: rand(0, Math.PI * 2),
        });
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      spawnAt(e.clientX, e.clientY, 2, 4);
    };

    const onScroll = () => {
      const now = performance.now();
      if (now - lastScrollSpawn < 240) return;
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

  const canvasMounted = !disabled && phase !== 'idle';

  // Ultra-smooth 60-120fps requestAnimationFrame render loop (ZERO ctx.shadowBlur!)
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

    const resize = (force = false) => {
      const nextW = window.innerWidth || 390;
      const nextH = window.innerHeight || 844;
      if (!force && nextW === vw && Math.abs(nextH - vh) < 180) return;
      dpr = Math.min(window.devicePixelRatio || 1, gpu.maxDpr);
      vw = nextW;
      vh = nextH;
      canvas.width = Math.round(vw * dpr);
      canvas.height = Math.round(vh * dpr);
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const onResize = () => resize(false);
    resize(true);
    window.addEventListener('resize', onResize, { passive: true });

    let prevTime = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;

      const cur = stateRef.current;
      const glowRed = glowRedRef.current;
      const glowRose = glowRoseRef.current;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, vw, vh);

      // 1. PHASE 1: Inward-pulling crimson chakra vortex streaks (zero per-frame gradient allocation!)
      if (cur.phase === 'building' || cur.phase === 'inhale') {
        const inhaleBoost = cur.phase === 'inhale' ? 2.9 : 1;
        ctx.globalCompositeOperation = 'lighter';
        ctx.lineCap = 'round';
        for (const s of streaksRef.current) {
          s.dist -= s.speed * inhaleBoost * dt;
          s.angle += 1.05 * inhaleBoost * dt;
          if (s.dist < 10) {
            s.dist = rand(36, Math.min(vw, vh) * 0.24);
            s.angle = rand(0, Math.PI * 2);
          }
          const x1 = cur.originX + Math.cos(s.angle) * s.dist;
          const y1 = cur.originY + Math.sin(s.angle) * s.dist;
          const len = s.length * (cur.phase === 'inhale' ? 1.3 : 0.7);
          const x2 = cur.originX + Math.cos(s.angle - 0.08) * (s.dist + len);
          const y2 = cur.originY + Math.sin(s.angle - 0.08) * (s.dist + len);

          ctx.globalAlpha = s.alpha * 0.36;
          ctx.strokeStyle = '#dc2626';
          ctx.lineWidth = s.width * 1.8;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();

          ctx.globalAlpha = s.alpha * 0.78;
          ctx.strokeStyle = '#fecaca';
          ctx.lineWidth = s.width * 0.68;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo((x1 + x2) * 0.5, (y1 + y2) * 0.5);
          ctx.stroke();
        }
        ctx.globalCompositeOperation = 'source-over';
      }

      // 2. PHASE 2: Let WebGL2 GPU shader own the opaque negative Mangekyō freeze & crimson-obsidian tear!
      // Keep the 100% opaque peak window (first ~68ms after atomic swap) completely clear, then let
      // razor-sharp flapping black crows, crimson splash droplets, and scattering feathers erupt in front!
      const spreadingElapsedMs = cur.phase === 'spreading' ? now - strikeStartRef.current : 9999;
      if (cur.phase === 'spreading' && spreadingElapsedMs < 68) {
        rafId = window.requestAnimationFrame(frame);
        return;
      }

      if (cur.phase === 'spreading') {
        const elapsedMs = spreadingElapsedMs - 68;
        const elapsed = elapsedMs / 980;

        // Crimson splash droplets riding the outer shockwave crest
        if (dropletsRef.current.length > 0 && elapsed >= 0 && elapsed <= 1.05) {
          const t = Math.min(1, elapsed);
          const eased = 1 - Math.pow(1 - t, 3.25);
          const waveR = cur.maxRadius * eased;
          const fade = t < 0.68 ? 1 : Math.max(0, 1 - (t - 0.68) / 0.32);

          ctx.globalCompositeOperation = 'lighter';
          for (const d of dropletsRef.current) {
            const r = waveR * d.speedMul + d.radiusOffset * (0.4 + t * 0.9);
            if (r < 12) continue;
            const x = cur.originX + Math.cos(d.angle) * r;
            const y = cur.originY + Math.sin(d.angle) * r;
            if (x < -40 || x > vw + 40 || y < -40 || y > vh + 40) continue;

            const ca = Math.cos(d.angle);
            const sa = Math.sin(d.angle);
            ctx.setTransform(dpr * ca, dpr * sa, -dpr * sa, dpr * ca, dpr * x, dpr * y);
            ctx.globalAlpha = d.alpha * fade * 0.42;
            ctx.fillStyle = d.bright ? '#ef4444' : '#991b1b';
            ctx.beginPath();
            ctx.ellipse(0, 0, d.size * d.stretch * 1.25, d.size * 0.85, 0, 0, Math.PI * 2);
            ctx.fill();

            ctx.globalAlpha = d.alpha * fade * 0.82;
            ctx.fillStyle = d.bright ? '#fecaca' : '#f87171';
            ctx.beginPath();
            ctx.ellipse(0, 0, d.size * d.stretch * 0.72, d.size * 0.40, 0, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.globalCompositeOperation = 'source-over';
        }
      }

      // 3. Rising Amaterasu Embers & Black Ash (pre-baked glow stamp — silky 120fps!)
      if (cur.phase === 'active' || cur.phase === 'spreading') {
        const emberGlobalFade =
          cur.phase === 'spreading'
            ? Math.min(1, Math.max(0, (now - strikeStartRef.current - 260) / 420))
            : 1;
        if (emberGlobalFade > 0.01 && glowRed && glowRose) {
          const cap = Math.max(12, Math.round((vw < 520 ? 20 : 30) * gpu.particleScale));
          for (let i = embersRef.current.length - 1; i >= 0; i--) {
            const e = embersRef.current[i];
            e.life += dt;
            e.x += (e.vx + Math.sin(e.life * 3.4 + e.flickerPhase) * 18) * dt;
            e.y += e.vy * dt;

            if (e.life >= e.maxLife || e.y < -20) {
              if (embersRef.current.length <= cap) {
                e.x = rand(0, vw);
                e.y = vh - rand(0, 48);
                e.vx = rand(-22, 22);
                e.vy = -rand(42, 122);
                e.life = 0;
                e.maxLife = rand(1.8, 3.4);
              } else {
                embersRef.current.splice(i, 1);
                continue;
              }
            }

            const progress = e.life / e.maxLife;
            const env = progress < 0.15 ? progress / 0.15 : 1 - (progress - 0.15) / 0.85;
            const flicker = 0.72 + 0.28 * Math.sin(now * 0.014 + e.flickerPhase);
            const alpha = Math.max(0, e.alpha * env * flicker * emberGlobalFade);
            if (alpha <= 0.03) continue;

            if (e.isAsh) {
              ctx.globalCompositeOperation = 'source-over';
              ctx.globalAlpha = alpha;
              ctx.fillStyle = '#140408';
              ctx.strokeStyle = 'rgba(220, 38, 38, 0.78)';
              ctx.lineWidth = 0.9;
              ctx.beginPath();
              ctx.ellipse(e.x, e.y, e.size * 1.1, e.size * 0.6, e.life * 2, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            } else {
              const r = e.size * (1 - progress * 0.4) * 3.3;
              ctx.globalCompositeOperation = 'lighter';
              ctx.globalAlpha = alpha;
              ctx.drawImage(progress < 0.35 ? glowRose : glowRed, e.x - r, e.y - r, r * 2, r * 2);
            }
          }
          ctx.globalCompositeOperation = 'source-over';
        }
      }

      // 4. Individual Black Feathers (zero shadowBlur!)
      const featherImg = featherImgRef.current;
      if (featherImg && featherImg.complete && featherImg.naturalWidth > 0) {
        for (let i = feathersRef.current.length - 1; i >= 0; i--) {
          const f = feathersRef.current[i];
          f.life += dt;

          if (f.kind === 'ambient') {
            f.x += (f.vx + Math.sin(f.life * f.swaySpeed + f.swayPhase) * f.swayAmp) * dt;
            f.y += f.vy * dt;
            f.rot += f.vRot * dt;
            if (f.y > vh + 60) {
              f.y = -rand(30, 120);
              f.x = rand(0, vw);
            }
            if (f.x < -70) f.x = vw + 50;
            if (f.x > vw + 70) f.x = -50;
          } else if (f.kind === 'scatter') {
            f.vx *= Math.pow(0.28, dt);
            f.vy = f.vy * Math.pow(0.42, dt) + 52 * dt;
            f.x += (f.vx + Math.sin(f.life * f.swaySpeed + f.swayPhase) * f.swayAmp) * dt;
            f.y += f.vy * dt;
            f.rot += f.vRot * dt;
            if (f.life >= f.maxLife) {
              feathersRef.current.splice(i, 1);
              continue;
            }
          } else {
            f.x += f.vx * dt;
            f.y += f.vy * dt;
            f.rot += f.vRot * dt;
            if (f.life >= f.maxLife) {
              feathersRef.current.splice(i, 1);
              continue;
            }
          }

          const rect = FEATHER_RECTS[f.spriteIdx % FEATHER_RECTS.length];
          const aspect = rect.w / rect.h;
          const drawH = f.size;
          const drawW = f.size * aspect;
          const fadeOut =
            f.kind === 'ambient'
              ? 1
              : Math.max(0, 1 - Math.pow(f.life / f.maxLife, 1.6));
          const flipX =
            f.kind === 'implode'
              ? 1
              : 0.38 + 0.62 * Math.abs(Math.cos(f.life * f.flipSpeed + f.flipPhase));

          const cr = Math.cos(f.rot);
          const sr = Math.sin(f.rot);
          ctx.setTransform(dpr * cr * flipX, dpr * sr * flipX, -dpr * sr, dpr * cr, dpr * f.x, dpr * f.y);
          ctx.globalAlpha = f.alpha * fadeOut;
          ctx.drawImage(
            featherImg,
            rect.x,
            rect.y,
            rect.w,
            rect.h,
            -drawW / 2,
            -drawH / 2,
            drawW,
            drawH
          );
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      // 5. Real Flapping Crows (6-frame wingbeat cycle + glide cadence + downstroke lift + instant fallback!)
      const crowImg = crowImgRef.current;
      const crowImgReady = Boolean(crowImg && crowImg.complete && crowImg.naturalWidth > 0);
      if (crowsRef.current.length > 0) {
        const clampPitch = (rad: number) => Math.max(-0.42, Math.min(0.42, rad));
        const minSkyY = Math.max(122, vh * 0.16);
        for (let i = crowsRef.current.length - 1; i >= 0; i--) {
          const c = crowsRef.current[i];
          c.life += dt;

          if (c.kind === 'burst') {
            const progress = c.life / c.maxLife;
            if (progress >= 1) {
              crowsRef.current.splice(i, 1);
              continue;
            }
            c.flapFloat = (c.flapFloat + c.flapSpeed * dt) % CROW_FRAME_COUNT;
            const frameIdx = Math.floor(c.flapFloat) % CROW_FRAME_COUNT;
            const wingRad = (c.flapFloat / CROW_FRAME_COUNT) * Math.PI * 2;
            const liftVy = -Math.sin(wingRad) * 28;
            const curVy = c.vy + liftVy + Math.sin(c.life * c.bobSpeed + c.bobPhase) * 14;
            c.x += c.vx * dt;
            c.y += curVy * dt;
            c.vx += c.curve * dt * 0.45;
            c.flipX = c.vx > 0;
            c.scale += (c.targetScale - c.scale) * Math.min(1, dt * 4.8);

            const pitch = c.flipX
              ? clampPitch(Math.atan2(curVy, Math.max(60, c.vx)) * 0.65)
              : clampPitch(Math.atan2(-curVy, Math.max(60, -c.vx)) * 0.65);

            const drawW = CROW_CELL_W * c.scale;
            const drawH = CROW_CELL_H * c.scale;
            const alpha =
              progress < 0.08
                ? (progress / 0.08) * c.alpha
                : progress > 0.72
                ? Math.max(0, (1 - (progress - 0.72) / 0.28) * c.alpha)
                : c.alpha;

            const sx = c.flipX ? -1 : 1;
            const cr = Math.cos(pitch);
            const sr = Math.sin(pitch);
            ctx.setTransform(dpr * cr * sx, dpr * sr * sx, -dpr * sr, dpr * cr, dpr * c.x, dpr * c.y);
            ctx.globalAlpha = alpha;
            if (crowImgReady && crowImg) {
              ctx.drawImage(
                crowImg,
                frameIdx * CROW_CELL_W,
                0,
                CROW_CELL_W,
                CROW_CELL_H,
                -drawW / 2,
                -drawH / 2,
                drawW,
                drawH
              );
            } else {
              drawFallbackFlappingCrow(ctx, wingRad, drawW);
            }
          } else if (c.kind === 'ambient') {
            c.glideTimer -= dt;
            let frameIdx = CROW_GLIDE_FRAME;
            let wingLiftVy = 0;
            let wingRad = 0;

            if (c.isGliding) {
              frameIdx = CROW_GLIDE_FRAME;
              wingLiftVy = 14;
              if (c.glideTimer <= 0) {
                c.isGliding = false;
                c.flapFloat = CROW_GLIDE_FRAME + 0.1;
                c.glideTimer = rand(1.1, 2.5);
              }
            } else {
              const prevFrame = Math.floor(c.flapFloat);
              c.flapFloat = (c.flapFloat + c.flapSpeed * dt) % CROW_FRAME_COUNT;
              frameIdx = Math.floor(c.flapFloat) % CROW_FRAME_COUNT;
              wingRad = (c.flapFloat / CROW_FRAME_COUNT) * Math.PI * 2;
              wingLiftVy = -Math.sin(wingRad) * 18 - 4;
              if (c.glideTimer <= 0 && prevFrame !== CROW_GLIDE_FRAME && frameIdx === CROW_GLIDE_FRAME) {
                c.isGliding = true;
                c.glideTimer = rand(0.55, 1.35);
              }
            }

            const waveVy = Math.sin(c.life * c.bobSpeed + c.bobPhase) * 18;
            const curVy = c.vy + waveVy + wingLiftVy;
            c.x += c.vx * dt;
            c.y += curVy * dt;

            // Keep cruising crows cleanly below the sticky header and inside the mid sky band
            if (c.y < minSkyY) c.vy = Math.abs(c.vy) + 4;
            if (c.y > vh * 0.62) c.vy = -Math.abs(c.vy) - 4;

            const margin = 220;
            if (c.vx < 0 && c.x < -margin) {
              c.x = vw + rand(70, 240);
              c.y = rand(minSkyY, vh * 0.56);
              c.vy = rand(-10, 10);
              c.isGliding = false;
              c.glideTimer = rand(0.9, 2.2);
            } else if (c.vx > 0 && c.x > vw + margin) {
              c.x = -rand(70, 240);
              c.y = rand(minSkyY, vh * 0.56);
              c.vy = rand(-10, 10);
              c.isGliding = false;
              c.glideTimer = rand(0.9, 2.2);
            }

            const pitch = c.flipX
              ? clampPitch(Math.atan2(curVy, Math.max(80, c.vx)) * 0.55)
              : clampPitch(Math.atan2(-curVy, Math.max(80, -c.vx)) * 0.55);

            const drawW = CROW_CELL_W * c.scale;
            const drawH = CROW_CELL_H * c.scale;
            const fadeIn = Math.min(1, c.life / 0.55);
            const sx = c.flipX ? -1 : 1;
            const cr = Math.cos(pitch);
            const sr = Math.sin(pitch);
            ctx.setTransform(dpr * cr * sx, dpr * sr * sx, -dpr * sr, dpr * cr, dpr * c.x, dpr * c.y);

            // Subtle crimson aura behind cruising crow so black silhouette pops over dark sky
            if (glowRed) {
              ctx.globalCompositeOperation = 'lighter';
              ctx.globalAlpha = c.alpha * fadeIn * 0.22;
              const haloR = drawW * 0.34;
              ctx.drawImage(glowRed, -haloR, -haloR, haloR * 2, haloR * 2);
              ctx.globalCompositeOperation = 'source-over';
            }

            ctx.globalAlpha = c.alpha * fadeIn;
            if (crowImgReady && crowImg) {
              ctx.drawImage(
                crowImg,
                frameIdx * CROW_CELL_W,
                0,
                CROW_CELL_W,
                CROW_CELL_H,
                -drawW / 2,
                -drawH / 2,
                drawW,
                drawH
              );
            } else {
              drawFallbackFlappingCrow(ctx, wingRad, drawW);
            }
          } else {
            const progress = c.life / c.maxLife;
            if (progress >= 1) {
              crowsRef.current.splice(i, 1);
              continue;
            }
            c.flapFloat = (c.flapFloat + c.flapSpeed * dt) % CROW_FRAME_COUNT;
            const frameIdx = Math.floor(c.flapFloat) % CROW_FRAME_COUNT;
            const wingRad = (c.flapFloat / CROW_FRAME_COUNT) * Math.PI * 2;
            c.x += c.vx * dt;
            c.y += c.vy * dt;
            const s = c.scale * (1 - progress * 0.85);
            const drawW = CROW_CELL_W * s;
            const drawH = CROW_CELL_H * s;
            const pitch = c.flipX
              ? clampPitch(Math.atan2(c.vy, Math.max(60, c.vx)) * 0.6)
              : clampPitch(Math.atan2(-c.vy, Math.max(60, -c.vx)) * 0.6);
            const sx = c.flipX ? -1 : 1;
            const cr = Math.cos(pitch);
            const sr = Math.sin(pitch);
            ctx.setTransform(dpr * cr * sx, dpr * sr * sx, -dpr * sr, dpr * cr, dpr * c.x, dpr * c.y);
            ctx.globalAlpha = c.alpha * (1 - progress);
            if (crowImgReady && crowImg) {
              ctx.drawImage(
                crowImg,
                frameIdx * CROW_CELL_W,
                0,
                CROW_CELL_W,
                CROW_CELL_H,
                -drawW / 2,
                -drawH / 2,
                drawW,
                drawH
              );
            } else {
              drawFallbackFlappingCrow(ctx, wingRad, drawW);
            }
          }
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
    };
  }, [canvasMounted, paused]);

  if (disabled || phase === 'idle') return null;

  const isForegroundBurst =
    phase === 'building' || phase === 'inhale' || phase === 'spreading' || phase === 'closing';

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="tsukuyomi-particle-canvas"
      className={`fixed inset-0 pointer-events-none select-none ${
        phase === 'spreading' ? 'z-[63]' : isForegroundBurst ? 'z-[57]' : 'z-[26]'
      }`}
    />
  );
};
