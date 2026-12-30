import React, { useEffect, useRef } from 'react';
import {
  getMobileGpuProfile,
  useModalOrTabPaused,
} from '../utils/worldMotionPrefs';

export type SaitamaParticleMode =
  | 'idle'
  | 'approach'
  | 'quake'
  | 'tension'
  | 'blast'
  | 'ambient';

interface SaitamaParticleCanvasProps {
  active: boolean;
  mode: SaitamaParticleMode;
  burstKey: number;
  /** Increments at exact 280ms secondary fracture crunch to fire secondary fissure shards */
  fractureKey?: number;
  debrisSpritesUrl: string;
  /** Optional normalized [0..1] live grid center X for concentric impact bursts */
  epicenterX?: number;
  /** Optional normalized [0..1] live grid center Y for concentric impact bursts */
  epicenterY?: number;
}

type ParticleKind =
  | 'rock'
  | 'puff'
  | 'spark'
  | 'speedline'
  | 'vacuum'
  | 'shear'
  | 'mote'
  | 'wisp';

interface DebrisParticle {
  kind: ParticleKind;
  x: number;
  y: number;
  /** World-space anchor Y & accumulated upward drift for exact bidirectional scroll tracking */
  baseY: number;
  driftY: number;
  /** Parallax depth factor [0.24..0.78] for multi-plane scroll tracking */
  depth: number;
  phase: number;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  size: number;
  endSize: number;
  /** Secondary dimension (stroke length for speedlines/vacuum/shear, ribbon width for wisps) */
  length: number;
  rot: number;
  vRot: number;
  alpha: number;
  life: number;
  maxLife: number;
  col: number; // 0..3 sprite column
  row: number; // 0 = rock chunk, 1 = dust puff
  color: string;
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);

function getLiveScrollY(): number {
  if (typeof window === 'undefined') return 0;
  return (
    window.scrollY ??
    window.pageYOffset ??
    document.documentElement?.scrollTop ??
    document.body?.scrollTop ??
    0
  );
}

/** Exact positive modulo wrap into [min, max) so scrolling up or down never stalls or clips at edges */
function wrapCoord(value: number, min: number, max: number): number {
  const span = Math.max(1, max - min);
  return (((value - min) % span) + span) % span + min;
}

/**
 * Hardware-friendly Canvas2D sakuga & physics engine for Saitama's Serious Punch:
 * - `'approach'` : Converging anime focus speed-lines pulling eye tension into (cx, cy) during 0..100ms
 * - `'quake'`    : Explosive radial anime speed-lines, concrete shards & golden-crimson fissure sparks (+ 280ms secondary fracture burst)
 * - `'tension'`  : One Punch Man pre-detonation air-vacuum inhale — decelerates & pulls debris/wind-streaks INWARD toward epicenter
 * - `'blast'`    : Supersonic radial manga speed-lines, Serious Punch sky-split wind-shear streaks, 3D tumbling rocks & anime dust puffs
 * - `'ambient'`  : Deterministic bidirectional scroll-tracked sandstone dust motes, heroic ember specks & sunlit desert wind wisps
 */
export const SaitamaParticleCanvas: React.FC<SaitamaParticleCanvasProps> = ({
  active,
  mode,
  burstKey,
  fractureKey = 0,
  debrisSpritesUrl,
  epicenterX = 0.5,
  epicenterY = 0.48,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const spriteImgRef = useRef<HTMLImageElement | null>(null);
  const modeRef = useRef<SaitamaParticleMode>(mode);
  modeRef.current = mode;
  const epicenterRef = useRef<{ x: number; y: number }>({ x: epicenterX, y: epicenterY });
  epicenterRef.current = { x: epicenterX, y: epicenterY };

  const paused = useModalOrTabPaused(active && mode === 'ambient');
  const pausedRef = useRef<boolean>(paused);
  pausedRef.current = paused;

  const particlesRef = useRef<DebrisParticle[]>([]);
  const spawnBurstRef = useRef<
    ((kind: 'approach' | 'quake' | 'fracture' | 'tension' | 'blast') => void) | null
  >(null);

  // Preload 4x2 concrete debris & anime dust puff atlas
  useEffect(() => {
    if (!debrisSpritesUrl || typeof window === 'undefined') return;
    const img = new window.Image();
    img.decoding = 'async';
    img.src = debrisSpritesUrl;
    spriteImgRef.current = img;
  }, [debrisSpritesUrl]);

  // Trigger fresh sakuga physics bursts on mode/key transitions
  useEffect(() => {
    if (!active) return;
    if (mode === 'approach') {
      spawnBurstRef.current?.('approach');
    } else if (mode === 'quake') {
      spawnBurstRef.current?.('quake');
    } else if (mode === 'tension') {
      spawnBurstRef.current?.('tension');
    } else if (mode === 'blast') {
      spawnBurstRef.current?.('blast');
    }
  }, [active, mode, burstKey]);

  // Trigger secondary fissure burst on exact 280ms secondary audio crunch
  const prevFractureKeyRef = useRef<number>(fractureKey);
  useEffect(() => {
    if (!active) {
      prevFractureKeyRef.current = fractureKey;
      return;
    }
    if (fractureKey > 0 && fractureKey !== prevFractureKeyRef.current) {
      prevFractureKeyRef.current = fractureKey;
      if (modeRef.current === 'quake') {
        spawnBurstRef.current?.('fracture');
      }
    }
  }, [active, fractureKey]);

  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const gpu = getMobileGpuProfile();
    const dpr = Math.min(gpu.maxDpr, window.devicePixelRatio || 1);
    let vw = window.innerWidth || 390;
    let vh = window.innerHeight || 844;
    let compact = vw < 640;
    let resizeTimer: number | null = null;

    const applyResize = (force = false) => {
      const nextW = window.innerWidth || 390;
      const nextH = window.innerHeight || 844;
      // Ignore mobile Chrome/Safari dynamic URL-bar height shifts during up/down scrolling
      if (!force && nextW === vw && Math.abs(nextH - vh) < 180) {
        return;
      }
      vw = nextW;
      vh = nextH;
      compact = vw < 640;
      canvas.width = Math.max(1, Math.round(vw * dpr));
      canvas.height = Math.max(1, Math.round(vh * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const resize = () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        applyResize(false);
      }, 120);
    };
    applyResize(true);

    const particles = particlesRef.current;
    particles.length = 0;

    const scaleCount = (base: number) =>
      Math.max(4, Math.round(base * (compact ? 0.72 : 1) * gpu.particleScale));

    const getCenter = () => ({
      cx: vw * Math.max(0.2, Math.min(0.8, epicenterRef.current.x)),
      cy: vh * Math.max(0.25, Math.min(0.7, epicenterRef.current.y)),
    });

    // 0..100ms: Converging anime focus speed-lines pulling kinetic energy into the fist impact point
    const spawnApproachBurst = () => {
      const { cx, cy } = getCenter();
      const maxR = Math.hypot(vw, vh) * 0.62;
      const lineCount = scaleCount(20);
      for (let i = 0; i < lineCount; i++) {
        const angle = (i / lineCount) * Math.PI * 2 + rand(-0.12, 0.12);
        const startR = rand(maxR * 0.58, maxR * 0.96);
        const speed = rand(compact ? 1100 : 1650, compact ? 1900 : 2650);
        particles.push({
          kind: 'vacuum',
          x: cx + Math.cos(angle) * startR,
          y: cy + Math.sin(angle) * startR,
          baseY: 0,
          driftY: 0,
          depth: 1,
          phase: 0,
          vx: -Math.cos(angle) * speed,
          vy: -Math.sin(angle) * speed,
          gravity: 0,
          drag: 1.02,
          size: rand(1.1, 2.2),
          endSize: 0.4,
          length: rand(compact ? 42 : 68, compact ? 92 : 145),
          rot: angle,
          vRot: 0,
          alpha: rand(0.32, 0.64),
          life: 0,
          maxLife: rand(0.08, 0.14),
          col: 0,
          row: 0,
          color: i % 3 === 0 ? '#fef3c7' : i % 2 === 0 ? '#fb923c' : '#ffffff',
        });
      }
    };

    // 100ms: Exact fist collision — radial anime impact speed-lines + concrete shards + crimson/gold sparks
    const spawnQuakeBurst = () => {
      const { cx, cy } = getCenter();

      // 1. Razor-sharp outward radial anime speed-lines
      const speedLineCount = scaleCount(26);
      for (let i = 0; i < speedLineCount; i++) {
        const angle = (i / speedLineCount) * Math.PI * 2 + rand(-0.1, 0.1);
        const startR = rand(18, 64);
        const speed = rand(compact ? 1150 : 1650, compact ? 2100 : 3000);
        particles.push({
          kind: 'speedline',
          x: cx + Math.cos(angle) * startR,
          y: cy + Math.sin(angle) * startR,
          baseY: 0,
          driftY: 0,
          depth: 1,
          phase: 0,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          gravity: 0,
          drag: 0.92,
          size: rand(1.6, 3.6),
          endSize: 0.5,
          length: rand(compact ? 56 : 86, compact ? 132 : 210),
          rot: angle,
          vRot: 0,
          alpha: rand(0.75, 0.98),
          life: 0,
          maxLife: rand(0.16, 0.32),
          col: 0,
          row: 0,
          color: i % 4 === 0 ? '#ffffff' : i % 3 === 0 ? '#fef08a' : i % 2 === 0 ? '#fb923c' : '#ef4444',
        });
      }

      // 2. Jagged concrete shards exploding outward from epicenter
      const rockCount = scaleCount(20);
      for (let i = 0; i < rockCount; i++) {
        const angle = (i / rockCount) * Math.PI * 2 + rand(-0.22, 0.22);
        const speed = rand(compact ? 200 : 280, compact ? 560 : 820);
        const startR = rand(10, 68);
        const startSz = rand(compact ? 18 : 24, compact ? 44 : 60);
        particles.push({
          kind: 'rock',
          x: cx + Math.cos(angle) * startR,
          y: cy + Math.sin(angle) * startR,
          baseY: 0,
          driftY: 0,
          depth: 1,
          phase: 0,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - rand(45, 150),
          gravity: rand(520, 880),
          drag: 0.965,
          size: startSz,
          endSize: startSz * rand(0.84, 1.16),
          length: 0,
          rot: rand(0, Math.PI * 2),
          vRot: rand(-9, 9),
          alpha: 0.96,
          life: 0,
          maxLife: rand(0.58, 1.05),
          col: Math.floor(Math.random() * 4),
          row: 0,
          color: '#78716c',
        });
      }

      // 3. Incandescent fissure impact sparks
      const sparkCount = scaleCount(24);
      for (let i = 0; i < sparkCount; i++) {
        const angle = rand(0, Math.PI * 2);
        const speed = rand(compact ? 340 : 500, compact ? 920 : 1340);
        particles.push({
          kind: 'spark',
          x: cx + rand(-24, 24),
          y: cy + rand(-24, 24),
          baseY: 0,
          driftY: 0,
          depth: 1,
          phase: 0,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          gravity: rand(120, 280),
          drag: 0.91,
          size: rand(2.2, 4.6),
          endSize: 0.6,
          length: 0,
          rot: angle,
          vRot: 0,
          alpha: 1,
          life: 0,
          maxLife: rand(0.28, 0.62),
          col: 0,
          row: 0,
          color: i % 3 === 0 ? '#fff7ed' : i % 2 === 0 ? '#fbbf24' : '#ef4444',
        });
      }
    };

    // 280ms: Secondary tectonic fracture crunch — jagged outer ring of fissure splinters & molten embers
    const spawnFractureBurst = () => {
      const { cx, cy } = getCenter();
      const ringR = Math.min(vw, vh) * 0.24;

      const chipCount = scaleCount(12);
      for (let i = 0; i < chipCount; i++) {
        const angle = (i / chipCount) * Math.PI * 2 + rand(-0.25, 0.25);
        const speed = rand(compact ? 180 : 240, compact ? 460 : 680);
        const sz = rand(compact ? 14 : 20, compact ? 32 : 44);
        particles.push({
          kind: 'rock',
          x: cx + Math.cos(angle) * rand(ringR * 0.55, ringR * 1.15),
          y: cy + Math.sin(angle) * rand(ringR * 0.55, ringR * 1.15),
          baseY: 0,
          driftY: 0,
          depth: 1,
          phase: 0,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - rand(40, 120),
          gravity: rand(640, 960),
          drag: 0.96,
          size: sz,
          endSize: sz * 0.9,
          length: 0,
          rot: rand(0, Math.PI * 2),
          vRot: rand(-11, 11),
          alpha: 0.95,
          life: 0,
          maxLife: rand(0.38, 0.68),
          col: i % 4,
          row: 0,
          color: '#78716c',
        });
      }

      const emberCount = scaleCount(18);
      for (let i = 0; i < emberCount; i++) {
        const angle = rand(0, Math.PI * 2);
        const r = rand(ringR * 0.35, ringR * 1.1);
        const speed = rand(compact ? 360 : 520, compact ? 860 : 1240);
        particles.push({
          kind: 'spark',
          x: cx + Math.cos(angle) * r,
          y: cy + Math.sin(angle) * r,
          baseY: 0,
          driftY: 0,
          depth: 1,
          phase: 0,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          gravity: 160,
          drag: 0.9,
          size: rand(2.4, 4.4),
          endSize: 0.5,
          length: 0,
          rot: angle,
          vRot: 0,
          alpha: 1,
          life: 0,
          maxLife: rand(0.22, 0.44),
          col: 0,
          row: 0,
          color: i % 2 === 0 ? '#ef4444' : '#fde047',
        });
      }
    };

    // 480..710ms: Pre-drop OPM Air Vacuum Inhale — reverses ambient debris momentum & pulls wind-streaks inward!
    const spawnTensionInhale = () => {
      const { cx, cy } = getCenter();
      // Damp existing outward rocks so they momentarily suspend & get tugged toward epicenter
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (p.kind === 'rock') {
          p.vx *= 0.28;
          p.vy *= 0.28;
          p.gravity *= 0.25;
        }
      }

      const maxR = Math.hypot(vw, vh) * 0.58;
      const streakCount = scaleCount(24);
      for (let i = 0; i < streakCount; i++) {
        const angle = (i / streakCount) * Math.PI * 2 + rand(-0.14, 0.14);
        const startR = rand(maxR * 0.45, maxR * 0.95);
        const speed = rand(compact ? 780 : 1150, compact ? 1480 : 2150);
        particles.push({
          kind: 'vacuum',
          x: cx + Math.cos(angle) * startR,
          y: cy + Math.sin(angle) * startR,
          baseY: 0,
          driftY: 0,
          depth: 1,
          phase: 0,
          vx: -Math.cos(angle) * speed,
          vy: -Math.sin(angle) * speed,
          gravity: 0,
          drag: 1.03,
          size: rand(1.4, 2.8),
          endSize: 0.4,
          length: rand(compact ? 48 : 74, compact ? 105 : 165),
          rot: angle,
          vRot: 0,
          alpha: rand(0.5, 0.88),
          life: 0,
          maxLife: rand(0.16, 0.25),
          col: 0,
          row: 0,
          color: i % 3 === 0 ? '#fffbeb' : i % 2 === 0 ? '#fbbf24' : '#f87171',
        });
      }
    };

    // 710ms+: Serious Punch Sky-Split Detonation — radial manga lines, horizontal wind-shear, heavy rocks & billowing puffs
    const spawnBlastBurst = () => {
      const { cx, cy } = getCenter();

      // 1. Supersonic radial manga speed-lines punching out to the viewport corners
      const speedLineCount = scaleCount(34);
      for (let i = 0; i < speedLineCount; i++) {
        const angle = (i / speedLineCount) * Math.PI * 2 + rand(-0.08, 0.08);
        const startR = rand(12, 54);
        const speed = rand(compact ? 1500 : 2150, compact ? 2700 : 3800);
        particles.push({
          kind: 'speedline',
          x: cx + Math.cos(angle) * startR,
          y: cy + Math.sin(angle) * startR,
          baseY: 0,
          driftY: 0,
          depth: 1,
          phase: 0,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          gravity: 0,
          drag: 0.91,
          size: rand(1.8, 4.4),
          endSize: 0.4,
          length: rand(compact ? 74 : 115, compact ? 165 : 260),
          rot: angle,
          vRot: 0,
          alpha: rand(0.76, 1),
          life: 0,
          maxLife: rand(0.22, 0.42),
          col: 0,
          row: 0,
          color: i % 4 === 0 ? '#ffffff' : i % 3 === 0 ? '#fef08a' : i % 2 === 0 ? '#f97316' : '#dc2626',
        });
      }

      // 2. Iconic Serious Punch "Sky-Split" wind-shear ribbons slicing horizontally/diagonally left & right
      const shearCount = scaleCount(16);
      for (let i = 0; i < shearCount; i++) {
        const dir = i % 2 === 0 ? 1 : -1;
        const tilt = dir * rand(-0.14, 0.14);
        const speed = rand(compact ? 1250 : 1800, compact ? 2350 : 3300);
        particles.push({
          kind: 'shear',
          x: cx + dir * rand(10, 80),
          y: cy + rand(-vh * 0.24, vh * 0.24),
          baseY: 0,
          driftY: 0,
          depth: 1,
          phase: 0,
          vx: dir * Math.cos(tilt) * speed,
          vy: Math.sin(tilt) * speed,
          gravity: 0,
          drag: 0.94,
          size: rand(2.2, 5.2),
          endSize: 0.8,
          length: rand(compact ? 110 : 175, compact ? 240 : 380),
          rot: tilt,
          vRot: 0,
          alpha: rand(0.42, 0.78),
          life: 0,
          maxLife: rand(0.45, 0.85),
          col: 0,
          row: 0,
          color: i % 3 === 0 ? '#fffbeb' : '#e7d7bc',
        });
      }

      // 3. Heavy flying concrete & rebar chunks tumbling outward with gravity
      const rockCount = scaleCount(30);
      for (let i = 0; i < rockCount; i++) {
        const angle = (i / rockCount) * Math.PI * 2 + rand(-0.2, 0.2);
        const speed = rand(compact ? 320 : 460, compact ? 920 : 1340);
        const baseSize = rand(compact ? 28 : 38, compact ? 72 : 102);
        particles.push({
          kind: 'rock',
          x: cx + Math.cos(angle) * rand(8, 56),
          y: cy + Math.sin(angle) * rand(8, 56),
          baseY: 0,
          driftY: 0,
          depth: 1,
          phase: 0,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - rand(90, 260),
          gravity: rand(720, 1180),
          drag: 0.968,
          size: baseSize,
          endSize: baseSize * rand(1.12, 1.48),
          length: 0,
          rot: rand(0, Math.PI * 2),
          vRot: rand(-10.5, 10.5),
          alpha: 1,
          life: 0,
          maxLife: rand(0.85, 1.55),
          col: i % 4,
          row: 0,
          color: '#78716c',
        });
      }

      // 4. Billowing anime wind-gust smoke & dust puffs sweeping outward as cloud parts
      const puffCount = scaleCount(20);
      for (let i = 0; i < puffCount; i++) {
        const angle = (i / puffCount) * Math.PI * 2 + rand(-0.24, 0.24);
        const speed = rand(compact ? 220 : 320, compact ? 640 : 940);
        const startSz = rand(compact ? 64 : 88, compact ? 132 : 185);
        particles.push({
          kind: 'puff',
          x: cx + Math.cos(angle) * rand(16, 84),
          y: cy + Math.sin(angle) * rand(16, 84),
          baseY: 0,
          driftY: 0,
          depth: 1,
          phase: 0,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          gravity: rand(-60, 40),
          drag: 0.935,
          size: startSz,
          endSize: startSz * rand(1.65, 2.35),
          length: 0,
          rot: rand(0, Math.PI * 2),
          vRot: rand(-2.2, 2.2),
          alpha: rand(0.72, 0.94),
          life: 0,
          maxLife: rand(0.95, 1.75),
          col: i % 4,
          row: 1,
          color: '#d6c3a5',
        });
      }

      // 5. Hot crimson-gold anime impact speed sparks
      const sparkCount = scaleCount(28);
      for (let i = 0; i < sparkCount; i++) {
        const angle = rand(0, Math.PI * 2);
        const speed = rand(compact ? 520 : 760, compact ? 1280 : 1820);
        particles.push({
          kind: 'spark',
          x: cx,
          y: cy,
          baseY: 0,
          driftY: 0,
          depth: 1,
          phase: 0,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          gravity: 160,
          drag: 0.9,
          size: rand(2.5, 5.2),
          endSize: 0.5,
          length: 0,
          rot: angle,
          vRot: 0,
          alpha: 1,
          life: 0,
          maxLife: rand(0.32, 0.68),
          col: 0,
          row: 0,
          color: i % 3 === 0 ? '#ffffff' : i % 2 === 0 ? '#facc15' : '#ef4444',
        });
      }
    };

    spawnBurstRef.current = (kind) => {
      if (kind === 'approach') spawnApproachBurst();
      else if (kind === 'quake') spawnQuakeBurst();
      else if (kind === 'fracture') spawnFractureBurst();
      else if (kind === 'tension') spawnTensionInhale();
      else spawnBlastBurst();
    };

    // Continuous world-space scroll tracker (read live every rAF frame for 100% accurate up & down tracking!)
    let smoothedScrollY = getLiveScrollY();
    let scrollVelPxPerSec = 0;
    let ambientInitialized = false;

    // Seed world-space-anchored sandstone dust motes + subtle sunlit wind wisps for settled Grid 4
    const ensureAmbientMotes = () => {
      const targetMotes = compact ? (gpu.tier === 'lite' ? 12 : 18) : 26;
      const targetWisps = gpu.tier === 'lite' ? (compact ? 0 : 2) : compact ? 3 : 5;

      if (!ambientInitialized) {
        ambientInitialized = true;
        smoothedScrollY = getLiveScrollY();
        scrollVelPxPerSec = 0;
      }
      let moteCount = 0;
      let wispCount = 0;
      for (let i = 0; i < particles.length; i++) {
        if (particles[i].kind === 'mote') moteCount++;
        else if (particles[i].kind === 'wisp') wispCount++;
      }
      while (moteCount < targetMotes) {
        const depth = rand(0.24, 0.78);
        const startScreenY = rand(0, vh);
        const roll = Math.random();
        const moteColor =
          roll > 0.84 ? '#ef4444' : roll > 0.42 ? '#d6b485' : '#f59e0b';
        particles.push({
          kind: 'mote',
          x: rand(0, vw),
          y: startScreenY,
          // Anchor baseY in world space relative to current scrollY so initial spawn never jumps
          baseY: startScreenY + smoothedScrollY * depth,
          driftY: 0,
          depth,
          phase: rand(0, Math.PI * 2),
          vx: rand(-10, 16) * depth,
          vy: rand(-22, -7) * (0.55 + depth * 0.65),
          gravity: 0,
          drag: 1,
          size: 1.4 + depth * 2.7,
          endSize: 1.4 + depth * 2.7,
          length: 0,
          rot: 0,
          vRot: 0,
          alpha: (roll > 0.84 ? 0.14 : 0.16) + depth * 0.26,
          life: rand(0, 5),
          maxLife: rand(6, 10),
          col: 0,
          row: 0,
          color: moteColor,
        });
        moteCount++;
      }

      while (wispCount < targetWisps) {
        const depth = rand(0.22, 0.52);
        const startScreenY = rand(0, vh);
        particles.push({
          kind: 'wisp',
          x: rand(0, vw),
          y: startScreenY,
          baseY: startScreenY + smoothedScrollY * depth,
          driftY: 0,
          depth,
          phase: rand(0, Math.PI * 2),
          vx: rand(24, 52) * (0.65 + depth),
          vy: rand(-6, 4),
          gravity: 0,
          drag: 1,
          size: rand(1.1, 2.2),
          endSize: 1.5,
          length: rand(compact ? 68 : 110, compact ? 130 : 210),
          rot: 0,
          vRot: 0,
          alpha: 0.08 + depth * 0.12,
          life: rand(0, 6),
          maxLife: rand(8, 12),
          col: 0,
          row: 0,
          color: '#e5c99f',
        });
        wispCount++;
      }
    };

    if (modeRef.current === 'approach') spawnApproachBurst();
    else if (modeRef.current === 'quake') spawnQuakeBurst();
    else if (modeRef.current === 'tension') spawnTensionInhale();
    else if (modeRef.current === 'blast') spawnBlastBurst();
    else if (modeRef.current === 'ambient') ensureAmbientMotes();

    let rafId: number | null = null;
    let lastMs = performance.now();
    let lastRenderMs = 0;
    let quakeDripAcc = 0;
    let tensionInhaleAcc = 0;

    const tick = (nowMs: number) => {
      rafId = window.requestAnimationFrame(tick);
      const curMode = modeRef.current;

      if (curMode === 'ambient' && pausedRef.current) {
        lastMs = nowMs;
        smoothedScrollY = getLiveScrollY();
        scrollVelPxPerSec = 0;
        return;
      }

      // Pace settled ambient dust on lite mobile GPUs at ~30fps (never freeze mid-scroll!)
      if (curMode === 'ambient' && gpu.tier === 'lite' && nowMs - lastRenderMs < 33) {
        return;
      }
      lastRenderMs = nowMs;

      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastMs) * 0.001));
      lastMs = nowMs;

      // Frame-rate-independent live scroll tracking (tracks up, down, & iOS momentum bounce identically!)
      const liveScrollY = getLiveScrollY();
      const prevSmoothedScrollY = smoothedScrollY;
      const scrollLerp = 1 - Math.exp(-dt * 18);
      smoothedScrollY += (liveScrollY - smoothedScrollY) * scrollLerp;
      const instantVelPx = (smoothedScrollY - prevSmoothedScrollY) / dt;
      scrollVelPxPerSec =
        scrollVelPxPerSec * 0.72 + Math.max(-2400, Math.min(2400, instantVelPx)) * 0.28;
      if (Math.abs(scrollVelPxPerSec) < 2) scrollVelPxPerSec = 0;

      const { cx, cy } = getCenter();

      // Continuous mode-specific emitters
      if (curMode === 'quake') {
        ambientInitialized = false;
        quakeDripAcc += dt;
        if (quakeDripAcc >= 0.07) {
          quakeDripAcc = 0;
          const a = rand(0, Math.PI * 2);
          const sp = rand(180, 480);
          particles.push({
            kind: 'rock',
            x: cx + rand(-vw * 0.22, vw * 0.22),
            y: cy + rand(-vh * 0.22, vh * 0.22),
            baseY: 0,
            driftY: 0,
            depth: 1,
            phase: 0,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp - 90,
            gravity: 780,
            drag: 0.97,
            size: rand(14, 34),
            endSize: rand(12, 28),
            length: 0,
            rot: rand(0, Math.PI * 2),
            vRot: rand(-9, 9),
            alpha: 0.9,
            life: 0,
            maxLife: rand(0.42, 0.72),
            col: Math.floor(Math.random() * 4),
            row: 0,
            color: '#78716c',
          });
        }
      } else if (curMode === 'tension') {
        ambientInitialized = false;
        tensionInhaleAcc += dt;
        if (tensionInhaleAcc >= 0.032) {
          tensionInhaleAcc = 0;
          const maxR = Math.hypot(vw, vh) * 0.56;
          const a = rand(0, Math.PI * 2);
          const r = rand(maxR * 0.42, maxR * 0.92);
          const sp = rand(compact ? 900 : 1300, compact ? 1650 : 2300);
          particles.push({
            kind: 'vacuum',
            x: cx + Math.cos(a) * r,
            y: cy + Math.sin(a) * r,
            baseY: 0,
            driftY: 0,
            depth: 1,
            phase: 0,
            vx: -Math.cos(a) * sp,
            vy: -Math.sin(a) * sp,
            gravity: 0,
            drag: 1.03,
            size: rand(1.3, 2.5),
            endSize: 0.4,
            length: rand(compact ? 42 : 68, compact ? 96 : 148),
            rot: a,
            vRot: 0,
            alpha: rand(0.48, 0.86),
            life: 0,
            maxLife: rand(0.14, 0.22),
            col: 0,
            row: 0,
            color: Math.random() > 0.45 ? '#fde68a' : '#f87171',
          });
        }
      } else if (curMode === 'blast' || curMode === 'approach') {
        ambientInitialized = false;
      } else if (curMode === 'ambient') {
        ensureAmbientMotes();
      }

      ctx.clearRect(0, 0, vw, vh);
      const sheet = spriteImgRef.current;
      const sheetReady = Boolean(sheet && sheet.complete && sheet.naturalWidth > 0);
      const scrollStretchBase = Math.min(1.6, Math.abs(scrollVelPxPerSec) / 950);

      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life += dt;

        if (p.kind === 'mote') {
          if (curMode !== 'ambient') {
            particles.splice(i, 1);
            continue;
          }
          p.x = wrapCoord(p.x + p.vx * dt, -16, vw + 16);
          p.driftY += p.vy * dt;

          // Deterministic world-space Y tracking: scrolling down moves motes up, scrolling up moves motes down with zero drift!
          const worldY = p.baseY + p.driftY - smoothedScrollY * p.depth;
          const screenY = wrapCoord(worldY, -16, vh + 16);
          const screenX = wrapCoord(
            p.x + Math.sin(p.life * 0.95 + p.phase) * 9 * p.depth,
            -16,
            vw + 16
          );
          p.y = screenY;

          // Soft vertical edge fade so top/bottom wraps are completely invisible during fast scrolling
          const edgeFade = Math.min(1, Math.min(screenY + 12, vh + 12 - screenY) / 36);
          const pulse = 0.65 + 0.35 * Math.sin(p.life * 2.1 + p.phase);
          ctx.globalAlpha = Math.max(0, p.alpha * pulse * edgeFade);
          ctx.fillStyle = p.color;

          const stretchY = 1 + scrollStretchBase * p.depth;
          if (stretchY > 1.08) {
            ctx.beginPath();
            ctx.ellipse(screenX, screenY, p.size * 0.92, p.size * stretchY, 0, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.arc(screenX, screenY, p.size, 0, Math.PI * 2);
            ctx.fill();
          }
          continue;
        }

        if (p.kind === 'wisp') {
          if (curMode !== 'ambient') {
            particles.splice(i, 1);
            continue;
          }
          p.x = wrapCoord(p.x + p.vx * dt, -p.length, vw + p.length);
          p.driftY += p.vy * dt;
          const worldY = p.baseY + p.driftY - smoothedScrollY * p.depth;
          const screenY = wrapCoord(worldY, -24, vh + 24);
          const swayY = Math.sin(p.life * 1.15 + p.phase) * 8;
          const edgeFade = Math.min(1, Math.min(screenY + 18, vh + 18 - screenY) / 48);
          const pulse = 0.55 + 0.45 * Math.sin(p.life * 1.3 + p.phase);
          const alpha = Math.max(0, p.alpha * pulse * edgeFade);
          if (alpha > 0.008) {
            const grad = ctx.createLinearGradient(p.x - p.length * 0.5, screenY, p.x + p.length * 0.5, screenY);
            grad.addColorStop(0, 'rgba(229, 201, 159, 0)');
            grad.addColorStop(0.5, p.color);
            grad.addColorStop(1, 'rgba(229, 201, 159, 0)');
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.strokeStyle = grad;
            ctx.lineWidth = p.size;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(p.x - p.length * 0.5, screenY + swayY);
            ctx.quadraticCurveTo(p.x, screenY - swayY * 0.7, p.x + p.length * 0.5, screenY + swayY * 0.5);
            ctx.stroke();
            ctx.restore();
          }
          continue;
        }

        if (p.life >= p.maxLife) {
          particles.splice(i, 1);
          continue;
        }

        const t = p.life / p.maxLife;

        // During 480..710ms pre-drop vacuum breath, tug floating rocks subtly inward toward epicenter
        if (curMode === 'tension' && p.kind === 'rock') {
          const dx = cx - p.x;
          const dy = cy - p.y;
          const dist = Math.max(24, Math.hypot(dx, dy));
          const pull = 1450 * dt;
          p.vx += (dx / dist) * pull;
          p.vy += (dy / dist) * pull;
        }

        const dragMul = Math.pow(p.drag, dt * 60);
        p.vx *= dragMul;
        p.vy = p.vy * dragMul + p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vRot * dt;

        // Terminate vacuum streaks cleanly once they cross the epicenter
        if (p.kind === 'vacuum') {
          const distToCenter = Math.hypot(p.x - cx, p.y - cy);
          if (distToCenter < 22) {
            particles.splice(i, 1);
            continue;
          }
        }

        const curSize = p.size + (p.endSize - p.size) * t;
        const fade =
          p.kind === 'puff'
            ? Math.sin(Math.min(1, t * 4.5) * Math.PI * 0.5) * Math.pow(1 - t, 1.35)
            : p.kind === 'speedline' || p.kind === 'shear'
            ? Math.sin(Math.min(1, t * 6) * Math.PI * 0.5) * Math.pow(1 - t, 1.15)
            : p.kind === 'vacuum'
            ? Math.sin(Math.min(1, t * 3.5) * Math.PI * 0.5) * (1 - t * 0.45)
            : t < 0.72
            ? 1
            : Math.max(0, 1 - (t - 0.72) / 0.28);

        if (fade <= 0.01) continue;

        if (p.kind === 'speedline' || p.kind === 'vacuum' || p.kind === 'shear') {
          const speedMag = Math.max(1, Math.hypot(p.vx, p.vy));
          const ux = p.vx / speedMag;
          const uy = p.vy / speedMag;
          const segLen = p.length * (p.kind === 'vacuum' ? 0.65 + t * 0.55 : 1 - t * 0.35);
          ctx.save();
          ctx.globalAlpha = p.alpha * fade;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = Math.max(0.8, curSize);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - ux * segLen, p.y - uy * segLen);
          ctx.stroke();
          ctx.restore();
        } else if (p.kind === 'spark') {
          ctx.save();
          ctx.globalAlpha = p.alpha * fade;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = Math.max(1, curSize);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 0.034, p.y - p.vy * 0.034);
          ctx.stroke();
          ctx.restore();
        } else if (sheetReady && sheet) {
          ctx.save();
          ctx.globalAlpha = p.alpha * fade;
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.drawImage(
            sheet,
            p.col * 256,
            p.row * 256,
            256,
            256,
            -curSize * 0.5,
            -curSize * 0.5,
            curSize,
            curSize
          );
          ctx.restore();
        } else {
          ctx.save();
          ctx.globalAlpha = p.alpha * fade;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, curSize * 0.35, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
      ctx.globalAlpha = 1;
    };

    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('orientationchange', resize, { passive: true });
    rafId = window.requestAnimationFrame(tick);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      window.removeEventListener('resize', resize);
      window.removeEventListener('orientationchange', resize);
      spawnBurstRef.current = null;
      particles.length = 0;
    };
  }, [active]);

  if (!active) return null;

  const isTransitioning =
    mode === 'approach' || mode === 'quake' || mode === 'tension' || mode === 'blast';

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="saitama-particle-canvas"
      className={`fixed inset-0 w-full h-full pointer-events-none select-none ${
        isTransitioning ? 'z-[68]' : 'z-[25]'
      }`}
      style={{ contain: 'strict' }}
    />
  );
};
