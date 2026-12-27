import React, { useEffect, useRef } from 'react';
import { getMobileGpuProfile, loadSpriteImageWithRetry } from '../utils/worldMotionPrefs';
import {
  renderCinematicBlastCore,
  spawnBlastDebris,
  type BlastDebrisSpark,
} from '../utils/cinematicBlastCanvas';

export type BaryonPhase = 'idle' | 'building' | 'inhale' | 'spreading' | 'active' | 'closing';

interface BaryonParticleCanvasProps {
  phase: BaryonPhase;
  originX: number;
  originY: number;
  maxRadius: number;
  strikeKey: number;
  spritesUrl: string;
  embersUrl: string;
  disabled?: boolean;
  paused?: boolean;
}

interface SpriteRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// 5 normalized 320x320 animated fox-fire comet cells in baryon-sprites.webp (1600x320)
const FOX_CELL_W = 320;
const FOX_CELL_H = 320;
const FOX_FRAME_COUNT = 5;

// Exact 7 non-overlapping fireball/ember rects measured in embers.webp (640x640)
const EMBER_RECTS: readonly SpriteRect[] = [
  { x: 97, y: 34, w: 157, h: 179 },
  { x: 389, y: 41, w: 139, h: 171 },
  { x: 245, y: 210, w: 150, h: 204 },
  { x: 458, y: 221, w: 145, h: 198 },
  { x: 38, y: 227, w: 142, h: 188 },
  { x: 111, y: 421, w: 152, h: 182 },
  { x: 384, y: 429, w: 116, h: 176 },
];

interface ChakraVortexStreak {
  angle: number;
  dist: number;
  speed: number;
  length: number;
  width: number;
  alpha: number;
  hot: boolean;
}

interface SpeedLine {
  angle: number;
  startR: number;
  length: number;
  width: number;
  speed: number;
  alpha: number;
  hot: boolean;
}

interface FoxCometParticle {
  kind: 'burst' | 'ambient' | 'implode';
  frameFloat: number;
  frameSpeed: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  scale: number;
  targetScale: number;
  alpha: number;
  life: number;
  maxLife: number;
  wavePhase: number;
  waveSpeed: number;
  waveAmp: number;
  curve: number;
}

interface FireballEmberParticle {
  kind: 'ambient' | 'burst' | 'implode';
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
  shimmerPhase: number;
  shimmerSpeed: number;
  alpha: number;
  life: number;
  maxLife: number;
}

interface PlasmaSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  life: number;
  maxLife: number;
  hot: boolean;
  flickerPhase: number;
}

interface ShockDroplet {
  angle: number;
  radiusOffset: number;
  speedMul: number;
  size: number;
  stretch: number;
  hot: boolean;
  alpha: number;
}

interface LightningBolt {
  points: Array<{ x: number; y: number }>;
  branches: Array<Array<{ x: number; y: number }>>;
  life: number;
  maxLife: number;
  width: number;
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
  grad.addColorStop(0.65, 'rgba(234, 88, 12, 0.14)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

function buildJaggedPolyline(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  segments: number,
  jitter: number
): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [{ x: x1, y: y1 }];
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.max(1, Math.hypot(dx, dy));
  const nx = -dy / len;
  const ny = dx / len;
  for (let i = 1; i < segments; i++) {
    const t = i / segments;
    const env = Math.sin(t * Math.PI);
    const offset = rand(-jitter, jitter) * env;
    pts.push({
      x: x1 + dx * t + nx * offset,
      y: y1 + dy * t + ny * offset,
    });
  }
  pts.push({ x: x2, y: y2 });
  return pts;
}

function createLightningBolt(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  maxLife: number,
  width: number,
  alpha: number
): LightningBolt {
  const pts = buildJaggedPolyline(x1, y1, x2, y2, 8, 28);
  const branches: Array<Array<{ x: number; y: number }>> = [];
  const branchCount = Math.random() > 0.35 ? 2 : 1;
  for (let b = 0; b < branchCount; b++) {
    const startIdx = Math.min(pts.length - 2, Math.max(2, pickInt(pts.length - 2) + 1));
    const anchor = pts[startIdx];
    const ang = Math.atan2(y2 - y1, x2 - x1) + (Math.random() > 0.5 ? 1 : -1) * rand(0.35, 0.85);
    const bLen = rand(55, 130);
    branches.push(
      buildJaggedPolyline(
        anchor.x,
        anchor.y,
        anchor.x + Math.cos(ang) * bLen,
        anchor.y + Math.sin(ang) * bLen,
        4,
        14
      )
    );
  }
  return { points: pts, branches, life: 0, maxLife, width, alpha };
}

export const BaryonParticleCanvas: React.FC<BaryonParticleCanvasProps> = ({
  phase,
  originX,
  originY,
  maxRadius,
  strikeKey,
  spritesUrl,
  embersUrl,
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

  const spritesImgRef = useRef<HTMLImageElement | null>(null);
  const embersImgRef = useRef<HTMLImageElement | null>(null);
  const glowGoldRef = useRef<HTMLCanvasElement | null>(null);
  const glowOrangeRef = useRef<HTMLCanvasElement | null>(null);
  const glowBurstRef = useRef<HTMLCanvasElement | null>(null);

  const streaksRef = useRef<ChakraVortexStreak[]>([]);
  const speedLinesRef = useRef<SpeedLine[]>([]);
  const cometsRef = useRef<FoxCometParticle[]>([]);
  const fireballsRef = useRef<FireballEmberParticle[]>([]);
  const sparksRef = useRef<PlasmaSpark[]>([]);
  const dropletsRef = useRef<ShockDroplet[]>([]);
  const boltsRef = useRef<LightningBolt[]>([]);
  const blastDebrisRef = useRef<BlastDebrisSpark[]>([]);
  const strikeStartRef = useRef<number>(0);
  const nextAmbientBoltAtRef = useRef<number>(0);
  const lastPhaseRef = useRef<BaryonPhase>('idle');
  const lastStrikeKeyRef = useRef<number>(0);

  // Load sprite sheets & pre-bake GPU glow stamps once
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!glowGoldRef.current) {
      glowGoldRef.current = createGlowStamp('rgba(255,252,220,1)', 'rgba(253,224,71,0.72)', 64);
    }
    if (!glowOrangeRef.current) {
      glowOrangeRef.current = createGlowStamp('rgba(254,215,170,0.95)', 'rgba(249,115,22,0.7)', 64);
    }
    if (!glowBurstRef.current) {
      glowBurstRef.current = createGlowStamp('rgba(255,255,240,1)', 'rgba(251,146,60,0.82)', 128);
    }
    const cleanups: Array<() => void> = [];
    if (spritesUrl) {
      cleanups.push(
        loadSpriteImageWithRetry(spritesUrl, (img) => {
          spritesImgRef.current = img;
        })
      );
    }
    if (embersUrl) {
      cleanups.push(
        loadSpriteImageWithRetry(embersUrl, (img) => {
          embersImgRef.current = img;
        })
      );
    }
    return () => {
      cleanups.forEach((fn) => fn());
    };
  }, [spritesUrl, embersUrl]);

  // Spawn phase-specific particle bursts & living cinema elements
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
      const nextStreaks: ChakraVortexStreak[] = [];
      for (let i = 0; i < count; i++) {
        nextStreaks.push({
          angle: (i / count) * Math.PI * 2 + rand(-0.16, 0.16),
          dist: rand(34, Math.min(vw, vh) * 0.24),
          speed: rand(104, 210),
          length: rand(14, 32),
          width: rand(1.4, 2.7),
          alpha: rand(0.42, 0.82),
          hot: Math.random() > 0.4,
        });
      }
      streaksRef.current = nextStreaks;
      speedLinesRef.current = [];
      boltsRef.current = [];
      blastDebrisRef.current = [];
    }

    if (phase === 'spreading' && strikeKey !== lastStrikeKeyRef.current) {
      lastStrikeKeyRef.current = strikeKey;
      strikeStartRef.current = performance.now();
      nextAmbientBoltAtRef.current = performance.now() + 2400;
      streaksRef.current = [];
      blastDebrisRef.current = spawnBlastDebris(ox, oy, compact, 'baryon', gpu.particleScale);

      // 0. Explosive anime radial sakuga speed-lines radiating straight from the 4 button!
      const lineCount = scaleCount(compact ? 24 : 34, 14);
      const nextLines: SpeedLine[] = [];
      for (let i = 0; i < lineCount; i++) {
        nextLines.push({
          angle: (i / lineCount) * Math.PI * 2 + rand(-0.08, 0.08),
          startR: rand(18, 64),
          length: rand(90, compact ? 240 : 380),
          width: rand(1.6, 4.4),
          speed: rand(1200, compact ? 1900 : 2600),
          alpha: rand(0.65, 1),
          hot: Math.random() > 0.35,
        });
      }
      speedLinesRef.current = nextLines;

      // 1. Baryon Radial Fox-Fire Comet Explosion (animated 5-frame spirits!)
      const burstCount = scaleCount(compact ? 12 : 18, 8);
      const nextComets: FoxCometParticle[] = [];
      for (let i = 0; i < burstCount; i++) {
        const baseAngle =
          i < burstCount * 0.74
            ? rand(-0.15, Math.PI + 0.15)
            : rand(0, Math.PI * 2);
        const speed = rand(460, compact ? 880 : 1240);
        nextComets.push({
          kind: 'burst',
          frameFloat: rand(0, FOX_FRAME_COUNT),
          frameSpeed: rand(12, 17),
          x: ox + rand(-12, 12),
          y: oy + rand(-12, 12),
          vx: Math.cos(baseAngle) * speed,
          vy: Math.sin(baseAngle) * speed,
          scale: rand(0.15, 0.28),
          targetScale: rand(0.36, compact ? 0.56 : 0.74),
          alpha: rand(0.88, 1),
          life: 0,
          maxLife: rand(0.76, 1.24),
          wavePhase: rand(0, Math.PI * 2),
          waveSpeed: rand(8, 13),
          waveAmp: rand(14, 30),
          curve: rand(-200, 200),
        });
      }

      // Living ambient fox-fire spirits streaking across the volcanic realm
      const ambientCometCount = compact ? 2 : 3;
      for (let i = 0; i < ambientCometCount; i++) {
        const fromRight = i % 2 === 1;
        nextComets.push({
          kind: 'ambient',
          frameFloat: rand(0, FOX_FRAME_COUNT),
          frameSpeed: rand(8, 12),
          x: fromRight ? vw + rand(90, 320) : -rand(120, 340),
          y: rand(vh * 0.1, vh * 0.68),
          vx: fromRight ? -rand(95, 165) : rand(95, 165),
          vy: rand(-16, 16),
          scale: rand(0.24, compact ? 0.35 : 0.44),
          targetScale: 0.35,
          alpha: rand(0.62, 0.84),
          life: 0,
          maxLife: 999,
          wavePhase: rand(0, Math.PI * 2),
          waveSpeed: rand(2.6, 4.2),
          waveAmp: rand(18, 32),
          curve: 0,
        });
      }
      cometsRef.current = nextComets;

      // 2. Molten Baryon Plasma Droplets riding the expanding shockwave
      const dropletCount = scaleCount(compact ? 26 : 38, 16);
      const drops: ShockDroplet[] = [];
      for (let i = 0; i < dropletCount; i++) {
        drops.push({
          angle: (i / dropletCount) * Math.PI * 2 + rand(-0.1, 0.1),
          radiusOffset: rand(-30, 22),
          speedMul: rand(0.92, 1.15),
          size: rand(3.4, 8.8),
          stretch: rand(2.2, 4.6),
          hot: Math.random() > 0.38,
          alpha: rand(0.7, 1),
        });
      }
      dropletsRef.current = drops;

      // 3. Climax Baryon Golden Lightning Strikes bursting from the 4 button!
      const strikeBolts: LightningBolt[] = [];
      const burstBoltCount = scaleCount(compact ? 5 : 7, 3);
      for (let i = 0; i < burstBoltCount; i++) {
        const ang = rand(0.08, Math.PI - 0.08);
        const dist = rand(Math.min(vw, vh) * 0.52, Math.max(vw, vh) * 0.92);
        strikeBolts.push(
          createLightningBolt(
            ox,
            oy,
            ox + Math.cos(ang) * dist,
            oy + Math.sin(ang) * dist,
            rand(0.24, 0.42),
            rand(2.2, 3.8),
            rand(0.88, 1)
          )
        );
      }
      boltsRef.current = strikeBolts;

      // 4. All 7 Embers / Fireball sprites rising upward + explosive burst scatter!
      const nextFireballs: FireballEmberParticle[] = [];
      const ambientEmbers = scaleCount(compact ? 9 : 13, 6);
      for (let i = 0; i < ambientEmbers; i++) {
        nextFireballs.push({
          kind: 'ambient',
          spriteIdx: pickInt(EMBER_RECTS.length),
          x: rand(0, vw),
          y: rand(vh * 0.15, vh + 80),
          vx: rand(-16, 16),
          vy: -rand(38, 82),
          size: rand(22, 40),
          rot: rand(-0.45, 0.45),
          vRot: rand(-0.65, 0.65),
          swayPhase: rand(0, Math.PI * 2),
          swaySpeed: rand(1.3, 2.6),
          swayAmp: rand(16, 36),
          shimmerPhase: rand(0, Math.PI * 2),
          shimmerSpeed: rand(2.4, 4.8),
          alpha: rand(0.6, 0.9),
          life: 0,
          maxLife: 999,
        });
      }
      const burstEmbers = scaleCount(compact ? 10 : 14, 6);
      for (let i = 0; i < burstEmbers; i++) {
        const ang = rand(-0.1, Math.PI + 0.1);
        const spd = rand(240, 580);
        nextFireballs.push({
          kind: 'burst',
          spriteIdx: pickInt(EMBER_RECTS.length),
          x: ox + rand(-14, 14),
          y: oy + rand(-14, 14),
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          size: rand(24, 42),
          rot: rand(0, Math.PI * 2),
          vRot: rand(-5, 5),
          swayPhase: rand(0, Math.PI * 2),
          swaySpeed: rand(2.5, 4),
          swayAmp: rand(10, 22),
          shimmerPhase: rand(0, Math.PI * 2),
          shimmerSpeed: rand(4, 7),
          alpha: 0.96,
          life: 0,
          maxLife: rand(0.95, 1.55),
        });
      }
      fireballsRef.current = nextFireballs;

      // 5. Fine glowing solar plasma sparks rising continuously
      const sparkCount = scaleCount(compact ? 22 : 34, 14);
      const nextSparks: PlasmaSpark[] = [];
      for (let i = 0; i < sparkCount; i++) {
        nextSparks.push({
          x: rand(0, vw),
          y: vh - rand(0, 180),
          vx: rand(-26, 26),
          vy: -rand(52, 148),
          size: rand(2.0, 4.4),
          alpha: rand(0.55, 0.98),
          life: rand(0, 1.8),
          maxLife: rand(1.6, 3.0),
          hot: Math.random() > 0.36,
          flickerPhase: rand(0, Math.PI * 2),
        });
      }
      sparksRef.current = nextSparks;
    }

    if (phase === 'closing' && lastPhaseRef.current !== 'closing') {
      const implodeComets: FoxCometParticle[] = [];
      for (let i = 0; i < 10; i++) {
        const ang = (i / 10) * Math.PI * 2 + rand(-0.2, 0.2);
        const dist = rand(140, Math.max(vw, vh) * 0.7);
        const sx = ox + Math.cos(ang) * dist;
        const sy = oy + Math.sin(ang) * dist;
        implodeComets.push({
          kind: 'implode',
          frameFloat: rand(0, FOX_FRAME_COUNT),
          frameSpeed: 14,
          x: sx,
          y: sy,
          vx: (ox - sx) / 0.32,
          vy: (oy - sy) / 0.32,
          scale: rand(0.32, 0.5),
          targetScale: 0.08,
          alpha: 0.92,
          life: 0,
          maxLife: 0.34,
          wavePhase: 0,
          waveSpeed: 0,
          waveAmp: 0,
          curve: 0,
        });
      }
      cometsRef.current = implodeComets;

      const implodeFireballs: FireballEmberParticle[] = [];
      for (let i = 0; i < 12; i++) {
        const ang = rand(0, Math.PI * 2);
        const dist = rand(90, Math.max(vw, vh) * 0.65);
        const sx = ox + Math.cos(ang) * dist;
        const sy = oy + Math.sin(ang) * dist;
        implodeFireballs.push({
          kind: 'implode',
          spriteIdx: pickInt(EMBER_RECTS.length),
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
          shimmerPhase: 0,
          shimmerSpeed: 0,
          alpha: 0.92,
          life: 0,
          maxLife: 0.34,
        });
      }
      fireballsRef.current = implodeFireballs;
      speedLinesRef.current = [];
      dropletsRef.current = [];
      boltsRef.current = [];
      blastDebrisRef.current = [];
    }

    if (phase === 'idle') {
      streaksRef.current = [];
      speedLinesRef.current = [];
      cometsRef.current = [];
      fireballsRef.current = [];
      sparksRef.current = [];
      dropletsRef.current = [];
      boltsRef.current = [];
      blastDebrisRef.current = [];
    }

    lastPhaseRef.current = phase;
  }, [phase, strikeKey, disabled]);

  // Subtle interactive tap & scroll Baryon ember scatter (non-blocking)
  useEffect(() => {
    if (disabled || paused || phase !== 'active' || typeof window === 'undefined') return;
    let lastScrollSpawn = 0;

    const spawnAt = (x: number, y: number, countFireballs: number, countSparks: number) => {
      for (let i = 0; i < countFireballs; i++) {
        if (fireballsRef.current.length > 26) break;
        fireballsRef.current.push({
          kind: 'burst',
          spriteIdx: pickInt(EMBER_RECTS.length),
          x: x + rand(-12, 12),
          y: y + rand(-12, 12),
          vx: rand(-95, 95),
          vy: -rand(55, 145),
          size: rand(18, 30),
          rot: rand(0, Math.PI * 2),
          vRot: rand(-3.5, 3.5),
          swayPhase: rand(0, Math.PI * 2),
          swaySpeed: rand(2, 3.6),
          swayAmp: rand(10, 22),
          shimmerPhase: rand(0, Math.PI * 2),
          shimmerSpeed: rand(3, 5.5),
          alpha: 0.85,
          life: 0,
          maxLife: rand(0.95, 1.45),
        });
      }
      for (let i = 0; i < countSparks; i++) {
        if (sparksRef.current.length > 44) break;
        sparksRef.current.push({
          x: x + rand(-16, 16),
          y: y + rand(-10, 10),
          vx: rand(-65, 65),
          vy: -rand(55, 130),
          size: rand(2, 3.8),
          alpha: 0.94,
          life: 0,
          maxLife: rand(0.8, 1.4),
          hot: true,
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

  // Ultra-smooth 60-120fps requestAnimationFrame loop (ZERO ctx.shadowBlur!)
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

    const drawBoltPolyline = (pts: Array<{ x: number; y: number }>) => {
      if (pts.length < 2) return;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let k = 1; k < pts.length; k++) {
        ctx.lineTo(pts[k].x, pts[k].y);
      }
      ctx.stroke();
    };

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;

      const cur = stateRef.current;
      const glowGold = glowGoldRef.current;
      const glowOrange = glowOrangeRef.current;
      const glowBurst = glowBurstRef.current;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, vw, vh);

      // 1. PHASE 1: Spiraling Baryon Solar-Gold Chakra Vortex (zero per-frame gradient allocation!)
      if (cur.phase === 'building' || cur.phase === 'inhale') {
        const inhaleBoost = cur.phase === 'inhale' ? 3.1 : 1;
        ctx.globalCompositeOperation = 'lighter';
        ctx.lineCap = 'round';
        for (const s of streaksRef.current) {
          s.dist -= s.speed * inhaleBoost * dt;
          s.angle += 1.25 * inhaleBoost * dt;
          if (s.dist < 10) {
            s.dist = rand(36, Math.min(vw, vh) * 0.24);
            s.angle = rand(0, Math.PI * 2);
          }
          const x1 = cur.originX + Math.cos(s.angle) * s.dist;
          const y1 = cur.originY + Math.sin(s.angle) * s.dist;
          const len = s.length * (cur.phase === 'inhale' ? 1.35 : 0.72);
          const x2 = cur.originX + Math.cos(s.angle - 0.1) * (s.dist + len);
          const y2 = cur.originY + Math.sin(s.angle - 0.1) * (s.dist + len);

          ctx.globalAlpha = s.alpha * 0.36;
          ctx.strokeStyle = s.hot ? '#fb923c' : '#ea580c';
          ctx.lineWidth = s.width * 1.8;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();

          ctx.globalAlpha = s.alpha * 0.78;
          ctx.strokeStyle = s.hot ? '#fef08a' : '#fdba74';
          ctx.lineWidth = s.width * 0.68;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo((x1 + x2) * 0.5, (y1 + y2) * 0.5);
          ctx.stroke();
        }
        ctx.globalCompositeOperation = 'source-over';
      }

      // 2. PHASE 2: Explosive Blast Core Halo + Anime Speed-Lines + Molten Shockwave Droplets
      if (cur.phase === 'spreading') {
        const elapsedMs = now - strikeStartRef.current;
        const elapsed = elapsedMs / 1020;

        // Blinding core radial blast stamp (0..420ms)
        if (glowBurst && elapsedMs >= 0 && elapsedMs < 460) {
          const bt = elapsedMs / 460;
          const radius = (0.35 + (1 - Math.pow(1 - bt, 2.8)) * 2.9) * Math.min(vw, vh) * 0.58;
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = Math.max(0, (1 - bt) * 0.92);
          ctx.drawImage(glowBurst, cur.originX - radius, cur.originY - radius, radius * 2, radius * 2);
          ctx.globalCompositeOperation = 'source-over';
        }

        // Volumetric dual-ring plasma shockwave + high-velocity solar sparks/debris
        renderCinematicBlastCore({
          ctx,
          style: 'baryon',
          ox: cur.originX,
          oy: cur.originY,
          maxRadius: cur.maxRadius,
          elapsedMs,
          dt,
          vw,
          vh,
          debris: blastDebrisRef.current,
          glowBurst,
        });

        // Sakuga radial speed-lines bursting straight outward (0..480ms)
        if (speedLinesRef.current.length > 0 && elapsedMs < 520) {
          const lt = elapsedMs / 520;
          ctx.globalCompositeOperation = 'lighter';
          ctx.lineCap = 'round';
          for (const sl of speedLinesRef.current) {
            const headR = sl.startR + sl.speed * (elapsedMs / 1000) * (1 - lt * 0.35);
            const tailR = Math.max(sl.startR, headR - sl.length * (1 - lt * 0.4));
            const ca = Math.cos(sl.angle);
            const sa = Math.sin(sl.angle);
            ctx.globalAlpha = sl.alpha * (1 - lt * lt);
            ctx.strokeStyle = sl.hot ? '#fef9c3' : '#fb923c';
            ctx.lineWidth = sl.width * (1 - lt * 0.45);
            ctx.beginPath();
            ctx.moveTo(cur.originX + ca * tailR, cur.originY + sa * tailR);
            ctx.lineTo(cur.originX + ca * headR, cur.originY + sa * headR);
            ctx.stroke();
          }
          ctx.globalCompositeOperation = 'source-over';
        }

        // Molten droplets riding the shockwave (pure additive fast fill, ZERO shadowBlur!)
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
            ctx.globalAlpha = d.alpha * fade * 0.55;
            ctx.fillStyle = d.hot ? '#fb923c' : '#ea580c';
            ctx.beginPath();
            ctx.ellipse(0, 0, d.size * d.stretch * 1.4, d.size * 0.95, 0, 0, Math.PI * 2);
            ctx.fill();

            ctx.globalAlpha = d.alpha * fade;
            ctx.fillStyle = d.hot ? '#fef9c3' : '#fdba74';
            ctx.beginPath();
            ctx.ellipse(0, 0, d.size * d.stretch * 0.85, d.size * 0.48, 0, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.globalCompositeOperation = 'source-over';
        }
      }

      // 3. Ambient edge Baryon lightning crackle
      if (cur.phase === 'active' && now >= nextAmbientBoltAtRef.current) {
        nextAmbientBoltAtRef.current = now + rand(2500, 4400);
        const onLeft = Math.random() > 0.5;
        const bx = onLeft ? rand(4, Math.min(72, vw * 0.14)) : vw - rand(4, Math.min(72, vw * 0.14));
        const by1 = rand(vh * 0.14, vh * 0.52);
        const by2 = by1 + rand(120, 260);
        boltsRef.current.push(
          createLightningBolt(bx, by1, bx + rand(-34, 34), by2, rand(0.18, 0.3), rand(1.8, 2.8), 0.78)
        );
      }

      // Golden Kurama lightning bolts — 3-pass additive bloom (10x faster than shadowBlur!)
      if (boltsRef.current.length > 0) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let i = boltsRef.current.length - 1; i >= 0; i--) {
          const b = boltsRef.current[i];
          b.life += dt;
          if (b.life >= b.maxLife) {
            boltsRef.current.splice(i, 1);
            continue;
          }
          const progress = b.life / b.maxLife;
          const flicker =
            progress < 0.32
              ? 1
              : Math.sin(now * 0.095 + i) > -0.25
              ? 1 - progress
              : 0.22 * (1 - progress);
          const a = Math.max(0, b.alpha * flicker);

          // Wide soft orange outer glow pass
          ctx.globalAlpha = a * 0.28;
          ctx.strokeStyle = '#ea580c';
          ctx.lineWidth = b.width * 5.2;
          drawBoltPolyline(b.points);
          ctx.lineWidth = b.width * 3.0;
          for (const br of b.branches) drawBoltPolyline(br);

          // Mid molten amber pass
          ctx.globalAlpha = a * 0.65;
          ctx.strokeStyle = '#fb923c';
          ctx.lineWidth = b.width * 2.2;
          drawBoltPolyline(b.points);
          ctx.lineWidth = b.width * 1.3;
          for (const br of b.branches) drawBoltPolyline(br);

          // Inner white-hot core pass
          ctx.globalAlpha = a;
          ctx.strokeStyle = '#fefce8';
          ctx.lineWidth = b.width * 0.85;
          drawBoltPolyline(b.points);
          ctx.lineWidth = b.width * 0.5;
          for (const br of b.branches) drawBoltPolyline(br);
        }
        ctx.globalCompositeOperation = 'source-over';
      }

      // 4. Rising Fine Solar Plasma Sparks (pre-baked glow stamp — silky 120fps!)
      if (cur.phase === 'active' || cur.phase === 'spreading') {
        const sparkGlobalFade =
          cur.phase === 'spreading'
            ? Math.min(1, Math.max(0, (now - strikeStartRef.current - 220) / 420))
            : 1;
        if (sparkGlobalFade > 0.01 && glowGold && glowOrange) {
          const cap = Math.max(14, Math.round((vw < 520 ? 22 : 34) * gpu.particleScale));
          ctx.globalCompositeOperation = 'lighter';
          for (let i = sparksRef.current.length - 1; i >= 0; i--) {
            const e = sparksRef.current[i];
            e.life += dt;
            e.x += (e.vx + Math.sin(e.life * 3.8 + e.flickerPhase) * 20) * dt;
            e.y += e.vy * dt;

            if (e.life >= e.maxLife || e.y < -20) {
              if (sparksRef.current.length <= cap) {
                e.x = rand(0, vw);
                e.y = vh - rand(0, 56);
                e.vx = rand(-24, 24);
                e.vy = -rand(48, 138);
                e.life = 0;
                e.maxLife = rand(1.6, 3.0);
              } else {
                sparksRef.current.splice(i, 1);
                continue;
              }
            }

            const progress = e.life / e.maxLife;
            const env = progress < 0.14 ? progress / 0.14 : 1 - (progress - 0.14) / 0.86;
            const flicker = 0.7 + 0.3 * Math.sin(now * 0.016 + e.flickerPhase);
            const alpha = Math.max(0, e.alpha * env * flicker * sparkGlobalFade);
            if (alpha <= 0.03) continue;

            const r = e.size * (1 - progress * 0.4) * 3.4;
            ctx.globalAlpha = alpha;
            ctx.drawImage(e.hot ? glowGold : glowOrange, e.x - r, e.y - r, r * 2, r * 2);
          }
          ctx.globalCompositeOperation = 'source-over';
        }
      }

      // 5. All 7 User Fireball/Ember Sprites (zero shadowBlur!)
      const embersImg = embersImgRef.current;
      if (embersImg && embersImg.complete && embersImg.naturalWidth > 0) {
        for (let i = fireballsRef.current.length - 1; i >= 0; i--) {
          const f = fireballsRef.current[i];
          f.life += dt;

          if (f.kind === 'ambient') {
            f.x += (f.vx + Math.sin(f.life * f.swaySpeed + f.swayPhase) * f.swayAmp) * dt;
            f.y += f.vy * dt;
            f.rot += f.vRot * dt;
            if (f.y < -70) {
              f.y = vh + rand(24, 110);
              f.x = rand(0, vw);
              f.spriteIdx = pickInt(EMBER_RECTS.length);
            }
            if (f.x < -70) f.x = vw + 50;
            if (f.x > vw + 70) f.x = -50;
          } else if (f.kind === 'burst') {
            f.vx *= Math.pow(0.24, dt);
            f.vy = f.vy * Math.pow(0.38, dt) - 68 * dt;
            f.x += (f.vx + Math.sin(f.life * f.swaySpeed + f.swayPhase) * f.swayAmp) * dt;
            f.y += f.vy * dt;
            f.rot += f.vRot * dt;
            if (f.life >= f.maxLife) {
              fireballsRef.current.splice(i, 1);
              continue;
            }
          } else {
            f.x += f.vx * dt;
            f.y += f.vy * dt;
            f.rot += f.vRot * dt;
            if (f.life >= f.maxLife) {
              fireballsRef.current.splice(i, 1);
              continue;
            }
          }

          const rect = EMBER_RECTS[f.spriteIdx % EMBER_RECTS.length];
          const aspect = rect.w / rect.h;
          const drawH = f.size;
          const drawW = f.size * aspect;
          const fadeOut =
            f.kind === 'ambient'
              ? Math.min(1, Math.max(0.15, (f.y + 40) / (vh * 0.25)))
              : Math.max(0, 1 - Math.pow(f.life / f.maxLife, 1.5));
          const pulseScale =
            f.kind === 'implode'
              ? 1 - (f.life / f.maxLife) * 0.8
              : 0.88 + 0.16 * Math.sin(f.life * f.shimmerSpeed + f.shimmerPhase);

          const cr = Math.cos(f.rot) * pulseScale;
          const sr = Math.sin(f.rot) * pulseScale;
          ctx.setTransform(dpr * cr, dpr * sr, -dpr * sr, dpr * cr, dpr * f.x, dpr * f.y);
          ctx.globalAlpha = Math.max(0, Math.min(1, f.alpha * fadeOut));
          ctx.drawImage(
            embersImg,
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

      // 6. Animated 5-Frame Fox-Fire Chakra Comets (zero shadowBlur!)
      const spritesImg = spritesImgRef.current;
      if (spritesImg && spritesImg.complete && spritesImg.naturalWidth > 0) {
        ctx.globalCompositeOperation = 'lighter';
        for (let i = cometsRef.current.length - 1; i >= 0; i--) {
          const c = cometsRef.current[i];
          c.life += dt;
          c.frameFloat = (c.frameFloat + c.frameSpeed * dt) % (FOX_FRAME_COUNT * 2 - 2);
          const rawIdx = Math.floor(c.frameFloat);
          const frameIdx =
            rawIdx < FOX_FRAME_COUNT ? rawIdx : (FOX_FRAME_COUNT * 2 - 2) - rawIdx;

          if (c.kind === 'burst') {
            const progress = c.life / c.maxLife;
            if (progress >= 1) {
              cometsRef.current.splice(i, 1);
              continue;
            }
            const curVy = c.vy + Math.sin(c.life * c.waveSpeed + c.wavePhase) * c.waveAmp;
            c.x += c.vx * dt;
            c.y += curVy * dt;
            c.vx += c.curve * dt * 0.42;
            c.scale += (c.targetScale - c.scale) * Math.min(1, dt * 4.8);

            const heading = Math.atan2(curVy, c.vx);
            const drawW = FOX_CELL_W * c.scale;
            const drawH = FOX_CELL_H * c.scale;
            const alpha =
              progress < 0.08
                ? (progress / 0.08) * c.alpha
                : progress > 0.68
                ? Math.max(0, (1 - (progress - 0.68) / 0.32) * c.alpha)
                : c.alpha;

            const ch = Math.cos(heading);
            const sh = Math.sin(heading);
            ctx.setTransform(dpr * ch, dpr * sh, -dpr * sh, dpr * ch, dpr * c.x, dpr * c.y);
            ctx.globalAlpha = alpha;
            ctx.drawImage(
              spritesImg,
              frameIdx * FOX_CELL_W,
              0,
              FOX_CELL_W,
              FOX_CELL_H,
              -drawW / 2,
              -drawH / 2,
              drawW,
              drawH
            );
          } else if (c.kind === 'ambient') {
            const curVy = c.vy + Math.sin(c.life * c.waveSpeed + c.wavePhase) * c.waveAmp;
            c.x += c.vx * dt;
            c.y += curVy * dt;
            const margin = 240;
            if (c.vx < 0 && c.x < -margin) {
              c.x = vw + rand(110, 340);
              c.y = rand(vh * 0.08, vh * 0.72);
            } else if (c.vx > 0 && c.x > vw + margin) {
              c.x = -rand(110, 340);
              c.y = rand(vh * 0.08, vh * 0.72);
            }

            const heading = Math.atan2(curVy, c.vx);
            const drawW = FOX_CELL_W * c.scale;
            const drawH = FOX_CELL_H * c.scale;
            const ch = Math.cos(heading);
            const sh = Math.sin(heading);
            ctx.setTransform(dpr * ch, dpr * sh, -dpr * sh, dpr * ch, dpr * c.x, dpr * c.y);
            ctx.globalAlpha = c.alpha;
            ctx.drawImage(
              spritesImg,
              frameIdx * FOX_CELL_W,
              0,
              FOX_CELL_W,
              FOX_CELL_H,
              -drawW / 2,
              -drawH / 2,
              drawW,
              drawH
            );
          } else {
            const progress = c.life / c.maxLife;
            if (progress >= 1) {
              cometsRef.current.splice(i, 1);
              continue;
            }
            c.x += c.vx * dt;
            c.y += c.vy * dt;
            const s = c.scale * (1 - progress * 0.84);
            const drawW = FOX_CELL_W * s;
            const drawH = FOX_CELL_H * s;
            const heading = Math.atan2(c.vy, c.vx);
            const ch = Math.cos(heading);
            const sh = Math.sin(heading);
            ctx.setTransform(dpr * ch, dpr * sh, -dpr * sh, dpr * ch, dpr * c.x, dpr * c.y);
            ctx.globalAlpha = c.alpha * (1 - progress);
            ctx.drawImage(
              spritesImg,
              frameIdx * FOX_CELL_W,
              0,
              FOX_CELL_W,
              FOX_CELL_H,
              -drawW / 2,
              -drawH / 2,
              drawW,
              drawH
            );
          }
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.globalCompositeOperation = 'source-over';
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
      data-testid="baryon-particle-canvas"
      className={`fixed inset-0 pointer-events-none select-none ${
        isForegroundBurst ? 'z-[57]' : 'z-[26]'
      }`}
    />
  );
};
