import type { WorldSensoryStyle } from './worldMotionPrefs';
import { isWorldBlastRunning } from './worldBlastOrchestrator';

export interface BlastDebrisSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  tailFactor: number;
  alpha: number;
  life: number;
  maxLife: number;
  hot: boolean;
  gravity: number;
}

interface BlastPalette {
  outerRing: string;
  midRing: string;
  coreRing: string;
  echoRing: string;
  sparkOuter: string;
  sparkMid: string;
  sparkHot: string;
  gravityRange: [number, number];
  dragBase: number;
  fullCircleBias: boolean;
}

const BLAST_PALETTES: Record<WorldSensoryStyle, BlastPalette> = {
  tsukuyomi: {
    outerRing: '#991b1b',
    midRing: '#ef4444',
    coreRing: '#fff1f2',
    echoRing: '#dc2626',
    sparkOuter: '#b91c1c',
    sparkMid: '#f87171',
    sparkHot: '#fff1f2',
    gravityRange: [120, 280],
    dragBase: 0.14,
    fullCircleBias: false,
  },
  baryon: {
    outerRing: '#c2410c',
    midRing: '#fb923c',
    coreRing: '#fefce8',
    echoRing: '#f59e0b',
    sparkOuter: '#ea580c',
    sparkMid: '#fde047',
    sparkHot: '#ffffff',
    gravityRange: [-180, 60],
    dragBase: 0.12,
    fullCircleBias: false,
  },
  jiraiya: {
    outerRing: '#65a30d',
    midRing: '#facc15',
    coreRing: '#fefce8',
    echoRing: '#a3e635',
    sparkOuter: '#84cc16',
    sparkMid: '#fde047',
    sparkHot: '#ffffff',
    gravityRange: [-140, 40],
    dragBase: 0.16,
    fullCircleBias: false,
  },
  hinata: {
    outerRing: '#db2777',
    midRing: '#f472b6',
    coreRing: '#fffbeb',
    echoRing: '#fbbf24',
    sparkOuter: '#ec4899',
    sparkMid: '#fcd34d',
    sparkHot: '#fff5f7',
    gravityRange: [-90, 90],
    dragBase: 0.17,
    fullCircleBias: true,
  },
  'shadow-monarch': {
    outerRing: '#4c1d95',
    midRing: '#7c3aed',
    coreRing: '#e0f2fe',
    echoRing: '#38bdf8',
    sparkOuter: '#6d28d9',
    sparkMid: '#38bdf8',
    sparkHot: '#f0f9ff',
    gravityRange: [-190, -20],
    dragBase: 0.14,
    fullCircleBias: true,
  },
  saitama: {
    outerRing: '#b91c1c',
    midRing: '#f59e0b',
    coreRing: '#fffbeb',
    echoRing: '#d6c3a5',
    sparkOuter: '#dc2626',
    sparkMid: '#fbbf24',
    sparkHot: '#ffffff',
    gravityRange: [220, 480],
    dragBase: 0.12,
    fullCircleBias: true,
  },
};

const randRange = (min: number, max: number) => min + Math.random() * (max - min);

/**
 * Spawns 22-32 high-velocity luminous radial detonation sparks/debris streaks
 * with realistic exponential air drag for smooth 60-120fps blast realism.
 */
export function spawnBlastDebris(
  ox: number,
  oy: number,
  compact: boolean,
  style: WorldSensoryStyle,
  particleScale = 1
): BlastDebrisSpark[] {
  const palette = BLAST_PALETTES[style];
  const baseCount = compact ? 22 : 32;
  const count = Math.max(12, Math.round(baseCount * particleScale));
  const sparks: BlastDebrisSpark[] = [];
  const maxSpeed = compact ? 1320 : 1780;

  for (let i = 0; i < count; i++) {
    const angle = palette.fullCircleBias
      ? (i / count) * Math.PI * 2 + randRange(-0.14, 0.14)
      : i < count * 0.78
      ? randRange(-0.12, Math.PI + 0.12)
      : randRange(0, Math.PI * 2);
    const speed = randRange(580, maxSpeed);
    sparks.push({
      x: ox + randRange(-8, 8),
      y: oy + randRange(-8, 8),
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      width: randRange(1.4, compact ? 2.8 : 3.6),
      tailFactor: randRange(0.032, 0.056),
      alpha: randRange(0.75, 1),
      life: 0,
      maxLife: randRange(0.46, 0.92),
      hot: Math.random() > 0.36,
      gravity: randRange(palette.gravityRange[0], palette.gravityRange[1]),
    });
  }

  return sparks;
}

export interface CinematicBlastRenderParams {
  ctx: CanvasRenderingContext2D;
  style: WorldSensoryStyle;
  ox: number;
  oy: number;
  maxRadius: number;
  elapsedMs: number;
  dt: number;
  vw: number;
  vh: number;
  debris: BlastDebrisSpark[];
  glowBurst: HTMLCanvasElement | null;
}

/**
 * Renders a 3-stage GPU-friendly volumetric detonation sequence (ZERO ctx.shadowBlur):
 *  1. Core ignition bloom punch (0..280ms)
 *  2. Dual-ring quartic-eased volumetric pressure shockwave (0..780ms)
 *  3. Motion-blurred high-velocity radial sparks/debris streaks with air drag (0..920ms)
 */
export function renderCinematicBlastCore({
  ctx,
  style,
  ox,
  oy,
  maxRadius,
  elapsedMs,
  dt,
  vw,
  vh,
  debris,
  glowBurst,
}: CinematicBlastRenderParams): void {
  if (elapsedMs < 0) return;
  // When the WebGL2 GPU shader blast engine is actively rendering the volumetric shockwave
  // and hardware-instanced particles, skip redundant 2D canvas blast rings to avoid double-overdraw.
  if (isWorldBlastRunning()) return;
  const palette = BLAST_PALETTES[style];

  ctx.globalCompositeOperation = 'lighter';

  // Stage 1: Tight core ignition bloom punch (0..280ms)
  if (glowBurst && elapsedMs < 280) {
    const it = elapsedMs / 280;
    const ease = 1 - Math.pow(1 - it, 3.2);
    const coreR = (0.14 + ease * 0.72) * Math.min(vw, vh);
    ctx.globalAlpha = Math.max(0, (1 - it * it) * 0.85);
    ctx.drawImage(glowBurst, ox - coreR, oy - coreR, coreR * 2, coreR * 2);
  }

  // Stage 2A: Primary volumetric pressure shockwave ring (0..640ms)
  if (elapsedMs < 640) {
    const t = elapsedMs / 640;
    const ease = 1 - Math.pow(1 - t, 3.8);
    const radius = Math.max(12, maxRadius * 1.04 * ease);
    const fade = t < 0.2 ? t / 0.2 : Math.pow(Math.max(0, 1 - (t - 0.2) / 0.8), 1.4);

    if (fade > 0.015) {
      // Wide soft outer shock bloom
      ctx.globalAlpha = fade * 0.34;
      ctx.strokeStyle = palette.outerRing;
      ctx.lineWidth = Math.max(3, 28 * (1 - t * 0.78));
      ctx.beginPath();
      ctx.arc(ox, oy, radius, 0, Math.PI * 2);
      ctx.stroke();

      // Vibrant mid pressure front
      ctx.globalAlpha = fade * 0.72;
      ctx.strokeStyle = palette.midRing;
      ctx.lineWidth = Math.max(1.5, 11 * (1 - t * 0.78));
      ctx.beginPath();
      ctx.arc(ox, oy, radius, 0, Math.PI * 2);
      ctx.stroke();

      // Razor-sharp white-hot leading compression edge
      ctx.globalAlpha = fade * 0.94;
      ctx.strokeStyle = palette.coreRing;
      ctx.lineWidth = Math.max(0.9, 3.4 * (1 - t * 0.72));
      ctx.beginPath();
      ctx.arc(ox, oy, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Stage 2B: Secondary harmonic pressure echo ring (+115ms -> 780ms)
  if (elapsedMs >= 115 && elapsedMs < 780) {
    const t = (elapsedMs - 115) / 665;
    const ease = 1 - Math.pow(1 - t, 3.2);
    const radius = Math.max(10, maxRadius * 0.96 * ease);
    const fade = t < 0.16 ? t / 0.16 : Math.pow(Math.max(0, 1 - (t - 0.16) / 0.84), 1.5);

    if (fade > 0.015) {
      ctx.globalAlpha = fade * 0.28;
      ctx.strokeStyle = palette.echoRing;
      ctx.lineWidth = Math.max(2, 16 * (1 - t * 0.75));
      ctx.beginPath();
      ctx.arc(ox, oy, radius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.globalAlpha = fade * 0.62;
      ctx.strokeStyle = palette.coreRing;
      ctx.lineWidth = Math.max(0.8, 2.2 * (1 - t * 0.7));
      ctx.beginPath();
      ctx.arc(ox, oy, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Stage 3: High-velocity luminous debris streaks with air drag
  if (debris.length > 0) {
    const drag = Math.pow(palette.dragBase, dt);
    ctx.lineCap = 'round';

    for (let i = debris.length - 1; i >= 0; i--) {
      const sp = debris[i];
      sp.life += dt;
      if (sp.life >= sp.maxLife) {
        debris.splice(i, 1);
        continue;
      }

      sp.vx *= drag;
      sp.vy = sp.vy * drag + sp.gravity * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;

      if (sp.x < -80 || sp.x > vw + 80 || sp.y < -80 || sp.y > vh + 80) {
        continue;
      }

      const progress = sp.life / sp.maxLife;
      const env = progress < 0.08 ? progress / 0.08 : Math.pow(1 - (progress - 0.08) / 0.92, 1.35);
      const alpha = sp.alpha * env;
      if (alpha <= 0.025) continue;

      const tailX = sp.x - sp.vx * sp.tailFactor;
      const tailY = sp.y - sp.vy * sp.tailFactor;

      // Colored glow streak
      ctx.globalAlpha = alpha * 0.45;
      ctx.strokeStyle = sp.hot ? palette.sparkMid : palette.sparkOuter;
      ctx.lineWidth = sp.width * (2.4 - progress * 1.1);
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.lineTo(sp.x, sp.y);
      ctx.stroke();

      // White-hot core spark head
      ctx.globalAlpha = alpha * 0.95;
      ctx.strokeStyle = sp.hot ? palette.sparkHot : palette.sparkMid;
      ctx.lineWidth = Math.max(0.8, sp.width * (1 - progress * 0.55));
      ctx.beginPath();
      ctx.moveTo((tailX + sp.x) * 0.5, (tailY + sp.y) * 0.5);
      ctx.lineTo(sp.x, sp.y);
      ctx.stroke();
    }
  }

  ctx.globalCompositeOperation = 'source-over';
}
