import React, { useEffect, useRef } from 'react';
import { getMobileGpuProfile, loadSpriteImageWithRetry } from '../utils/worldMotionPrefs';

export type JiraiyaPhase = 'idle' | 'building' | 'inhale' | 'spreading' | 'active' | 'closing';

interface JiraiyaParticleCanvasProps {
  phase: JiraiyaPhase;
  originX: number;
  originY: number;
  maxRadius: number;
  strikeKey: number;
  puffSpritesUrl: string;
  sparklesUrl: string;
  disabled?: boolean;
  paused?: boolean;
}

interface SpriteRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// 5 normalized 320x320 animated angel-winged puff cloud frames in puff-sprites.webp (1600x320)
const PUFF_CELL_W = 320;
const PUFF_CELL_H = 320;
const PUFF_FRAME_COUNT = 5;

// Exact 4 sprites measured in sparkles.webp (640x640):
// 0: Golden 4-point star sparkle, 1: Golden-green angel feather, 2: Swirly lime-gold mini puff, 3: Golden choir musical note
const SPARKLE_RECTS: readonly SpriteRect[] = [
  { x: 65, y: 65, w: 191, h: 199 },
  { x: 390, y: 77, w: 168, h: 174 },
  { x: 85, y: 388, w: 149, h: 186 },
  { x: 403, y: 384, w: 147, h: 185 },
];

// 2D Canvas focuses exclusively on Jiraiya's unique winged angel-puff sprite sheet,
// 4 heavenly comedy sprites (star, feather, mini puff, choir note), and rising incense motes
// while WebGL2 drives the full-screen Cathedral God-Ray Pillar, Billowing Smoke Wave & Sage Halo at 60fps!

interface AngelPuffSprite {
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
  bobPhase: number;
  bobSpeed: number;
  bobAmp: number;
  flipX: boolean;
  tilt: number;
}

interface HeavenlyMoteParticle {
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
  pulsePhase: number;
  pulseSpeed: number;
  alpha: number;
  life: number;
  maxLife: number;
}

interface IncenseSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  life: number;
  maxLife: number;
  limeTint: boolean;
  flickerPhase: number;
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

export const JiraiyaParticleCanvas: React.FC<JiraiyaParticleCanvasProps> = ({
  phase,
  originX,
  originY,
  maxRadius,
  strikeKey,
  puffSpritesUrl,
  sparklesUrl,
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

  const puffImgRef = useRef<HTMLImageElement | null>(null);
  const sparklesImgRef = useRef<HTMLImageElement | null>(null);
  const glowGoldRef = useRef<HTMLCanvasElement | null>(null);
  const glowLimeRef = useRef<HTMLCanvasElement | null>(null);

  const puffsRef = useRef<AngelPuffSprite[]>([]);
  const motesRef = useRef<HeavenlyMoteParticle[]>([]);
  const sparksRef = useRef<IncenseSpark[]>([]);
  const strikeStartRef = useRef<number>(0);
  const closeStartRef = useRef<number>(0);
  const resumeFadeRef = useRef<number>(1);
  const viewportRef = useRef({ vw: 390, vh: 844 });
  const lastPhaseRef = useRef<JiraiyaPhase>('idle');
  const lastStrikeKeyRef = useRef<number>(0);
  const lastScrollAtRef = useRef<number>(0);

  // Load sprite sheets & pre-bake soft glow stamps once
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!glowGoldRef.current) {
      glowGoldRef.current = createGlowStamp(
        'rgba(255,254,235,1)',
        'rgba(253,224,71,0.78)',
        'rgba(234,179,8,0.16)',
        64
      );
    }
    if (!glowLimeRef.current) {
      glowLimeRef.current = createGlowStamp(
        'rgba(247,254,231,0.96)',
        'rgba(190,242,100,0.74)',
        'rgba(132,204,22,0.18)',
        64
      );
    }
    const cleanups: Array<() => void> = [];
    if (puffSpritesUrl) {
      cleanups.push(
        loadSpriteImageWithRetry(puffSpritesUrl, (img) => {
          puffImgRef.current = img;
        })
      );
    }
    if (sparklesUrl) {
      cleanups.push(
        loadSpriteImageWithRetry(sparklesUrl, (img) => {
          sparklesImgRef.current = img;
        })
      );
    }
    return () => {
      cleanups.forEach((fn) => fn());
    };
  }, [puffSpritesUrl, sparklesUrl]);

  // Spawn phase-specific particle bursts & living Mount Myoboku comedy elements
  useEffect(() => {
    if (disabled || typeof window === 'undefined') return;
    const vw = window.innerWidth || 390;
    const vh = window.innerHeight || 844;
    const compact = vw < 520;
    const gpu = getMobileGpuProfile();
    const scaleCount = (n: number, min = 2) => Math.max(min, Math.round(n * gpu.particleScale));
    const { originX: ox, originY: oy } = stateRef.current;

    // ACT II: DIVINE TOOT Choir Drop — Winged Angel-Puffs + Heavenly Sprites + Incense Sparkles
    // (WebGL2 handles the Stage-1 vertical cathedral god-ray buildup, Stage-2/3 burst, & Stage-4 summoning smoke wave!)
    if (phase === 'spreading' && strikeKey !== lastStrikeKeyRef.current) {
      lastStrikeKeyRef.current = strikeKey;
      strikeStartRef.current = performance.now();

      // 1. Winged Angel-Puff Clouds bursting cheerily outward from button 4 + slow-mo ambient flock
      const burstPuffs = scaleCount(compact ? 6 : 10, 5);
      const nextPuffs: AngelPuffSprite[] = [];
      for (let i = 0; i < burstPuffs; i++) {
        const ang =
          i < burstPuffs * 0.72
            ? rand(0.05, Math.PI - 0.05)
            : rand(0, Math.PI * 2);
        const speed = rand(280, compact ? 540 : 760);
        const vx = Math.cos(ang) * speed;
        nextPuffs.push({
          kind: 'burst',
          frameFloat: rand(0, PUFF_FRAME_COUNT),
          frameSpeed: rand(10, 14),
          x: ox + rand(-14, 14),
          y: oy + rand(-10, 10),
          vx,
          vy: Math.sin(ang) * speed,
          scale: rand(0.14, 0.24),
          targetScale: rand(0.28, compact ? 0.42 : 0.54),
          alpha: rand(0.9, 1),
          life: 0,
          maxLife: rand(1.05, 1.65),
          bobPhase: rand(0, Math.PI * 2),
          bobSpeed: rand(5.5, 9),
          bobAmp: rand(12, 24),
          flipX: vx < 0,
          tilt: rand(-0.16, 0.16),
        });
      }

      // Dreamy slow-mo winged angel-puffs lazily flapping across the Mount Myoboku sky (2 on lite Android for locked 60fps)
      const ambientPuffs = gpu.tier === 'lite' ? 2 : compact ? 3 : 4;
      for (let i = 0; i < ambientPuffs; i++) {
        const fromRight = i % 2 === 1;
        nextPuffs.push({
          kind: 'ambient',
          frameFloat: rand(0, PUFF_FRAME_COUNT),
          frameSpeed: rand(6.5, 9.5),
          x: fromRight ? vw + rand(70, 260) : -rand(90, 280),
          y: rand(vh * 0.12, vh * 0.74),
          vx: fromRight ? -rand(38, 72) : rand(38, 72),
          vy: -rand(4, 14),
          scale: rand(0.22, compact ? 0.30 : 0.38),
          targetScale: 0.3,
          alpha: rand(0.68, 0.88),
          life: 0,
          maxLife: 999,
          bobPhase: rand(0, Math.PI * 2),
          bobSpeed: rand(2.2, 3.6),
          bobAmp: rand(14, 26),
          flipX: fromRight,
          tilt: rand(-0.08, 0.08),
        });
      }
      puffsRef.current = nextPuffs;

      // 2. All 4 Heavenly Sprites (Star, Feather, Mini Stink-Puff, Musical Note) bursting + rising like holy incense!
      const nextMotes: HeavenlyMoteParticle[] = [];
      const ambientMotes = scaleCount(compact ? 8 : 12, 5);
      for (let i = 0; i < ambientMotes; i++) {
        const spriteIdx = i % SPARKLE_RECTS.length;
        nextMotes.push({
          kind: 'ambient',
          spriteIdx,
          x: rand(12, vw - 12),
          y: rand(vh * 0.12, vh + 80),
          vx: rand(-14, 14),
          vy: -rand(24, 58),
          size: spriteIdx === 0 ? rand(24, 38) : rand(26, 42),
          rot: rand(-0.35, 0.35),
          vRot: spriteIdx === 1 ? rand(-0.7, 0.7) : rand(-0.4, 0.4),
          swayPhase: rand(0, Math.PI * 2),
          swaySpeed: rand(1.1, 2.2),
          swayAmp: rand(14, 32),
          pulsePhase: rand(0, Math.PI * 2),
          pulseSpeed: rand(2.0, 4.0),
          alpha: rand(0.66, 0.92),
          life: 0,
          maxLife: 999,
        });
      }
      const burstMotes = scaleCount(compact ? 10 : 14, 6);
      for (let i = 0; i < burstMotes; i++) {
        const ang = rand(-0.1, Math.PI + 0.1);
        const spd = rand(180, 460);
        nextMotes.push({
          kind: 'burst',
          spriteIdx: pickInt(SPARKLE_RECTS.length),
          x: ox + rand(-14, 14),
          y: oy + rand(-14, 14),
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          size: rand(26, 44),
          rot: rand(-0.6, 0.6),
          vRot: rand(-3.2, 3.2),
          swayPhase: rand(0, Math.PI * 2),
          swaySpeed: rand(2.0, 3.6),
          swayAmp: rand(10, 22),
          pulsePhase: rand(0, Math.PI * 2),
          pulseSpeed: rand(3.5, 6.0),
          alpha: 0.96,
          life: 0,
          maxLife: rand(1.1, 1.8),
        });
      }
      motesRef.current = nextMotes;

      // 3. Fine glowing gold & sneaky lime-gold incense sparkles rising continuously (lean count for Android 60fps)
      const sparkCount = scaleCount(compact ? 18 : 28, 12);
      const nextSparks: IncenseSpark[] = [];
      for (let i = 0; i < sparkCount; i++) {
        nextSparks.push({
          x: rand(0, vw),
          y: vh - rand(0, vh * 0.4),
          vx: rand(-18, 18),
          vy: -rand(34, 96),
          size: rand(2.0, 4.4),
          alpha: rand(0.55, 0.96),
          life: rand(0, 2.2),
          maxLife: rand(2.0, 3.8),
          limeTint: Math.random() > 0.56,
          flickerPhase: rand(0, Math.PI * 2),
        });
      }
      sparksRef.current = nextSparks;
    }

    // ACT IV: Seamless comedic pull/suck of existing live puffs & motes back into button 4 (zero hard visual pop!)
    if (phase === 'closing' && lastPhaseRef.current !== 'closing') {
      closeStartRef.current = performance.now();
      const closeSec = 0.31;

      const implodePuffs: AngelPuffSprite[] = puffsRef.current
        .filter((p) => p.x > -120 && p.x < vw + 120 && p.y > -120 && p.y < vh + 120)
        .slice(0, 8)
        .map((p) => ({
          ...p,
          kind: 'implode' as const,
          frameSpeed: 14,
          vx: (ox - p.x) / closeSec,
          vy: (oy - p.y) / closeSec,
          targetScale: 0.05,
          life: 0,
          maxLife: closeSec + 0.03,
          bobAmp: 0,
          flipX: ox < p.x,
        }));

      for (let i = implodePuffs.length; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2 + rand(-0.2, 0.2);
        const dist = rand(120, Math.max(vw, vh) * 0.58);
        const sx = ox + Math.cos(ang) * dist;
        const sy = oy + Math.sin(ang) * dist;
        implodePuffs.push({
          kind: 'implode',
          frameFloat: rand(0, PUFF_FRAME_COUNT),
          frameSpeed: 14,
          x: sx,
          y: sy,
          vx: (ox - sx) / closeSec,
          vy: (oy - sy) / closeSec,
          scale: rand(0.22, 0.32),
          targetScale: 0.05,
          alpha: 0.88,
          life: 0,
          maxLife: closeSec + 0.03,
          bobPhase: 0,
          bobSpeed: 0,
          bobAmp: 0,
          flipX: ox < sx,
          tilt: 0,
        });
      }
      puffsRef.current = implodePuffs;

      const implodeMotes: HeavenlyMoteParticle[] = motesRef.current
        .filter((m) => m.x > -60 && m.x < vw + 60 && m.y > -60 && m.y < vh + 60)
        .slice(0, 10)
        .map((m) => ({
          ...m,
          kind: 'implode' as const,
          vx: (ox - m.x) / closeSec,
          vy: (oy - m.y) / closeSec,
          vRot: rand(-5.5, 5.5),
          swayAmp: 0,
          pulseSpeed: 0,
          life: 0,
          maxLife: closeSec + 0.03,
        }));

      for (let i = implodeMotes.length; i < 7; i++) {
        const ang = rand(0, Math.PI * 2);
        const dist = rand(90, Math.max(vw, vh) * 0.56);
        const sx = ox + Math.cos(ang) * dist;
        const sy = oy + Math.sin(ang) * dist;
        implodeMotes.push({
          kind: 'implode',
          spriteIdx: pickInt(SPARKLE_RECTS.length),
          x: sx,
          y: sy,
          vx: (ox - sx) / closeSec,
          vy: (oy - sy) / closeSec,
          size: rand(22, 32),
          rot: rand(0, Math.PI * 2),
          vRot: rand(-5.5, 5.5),
          swayPhase: 0,
          swaySpeed: 0,
          swayAmp: 0,
          pulsePhase: 0,
          pulseSpeed: 0,
          alpha: 0.86,
          life: 0,
          maxLife: closeSec + 0.03,
        });
      }
      motesRef.current = implodeMotes;
    }

    if (phase === 'idle') {
      puffsRef.current = [];
      motesRef.current = [];
      sparksRef.current = [];
    }

    lastPhaseRef.current = phase;
  }, [phase, strikeKey, disabled]);

  // Subtle interactive tap & scroll sparkle/feather/puff pop (non-blocking; skipped on lite Android GPUs for 60fps)
  useEffect(() => {
    if (disabled || paused || phase !== 'active' || typeof window === 'undefined') return;
    const gpuTier = getMobileGpuProfile().tier;
    if (gpuTier === 'lite') return;
    let lastScrollSpawn = 0;

    const spawnAt = (x: number, y: number, countMotes: number, countSparks: number) => {
      for (let i = 0; i < countMotes; i++) {
        if (motesRef.current.length > 26) break;
        motesRef.current.push({
          kind: 'burst',
          spriteIdx: pickInt(SPARKLE_RECTS.length),
          x: x + rand(-12, 12),
          y: y + rand(-12, 12),
          vx: rand(-70, 70),
          vy: -rand(45, 115),
          size: rand(20, 32),
          rot: rand(-0.4, 0.4),
          vRot: rand(-2.2, 2.2),
          swayPhase: rand(0, Math.PI * 2),
          swaySpeed: rand(1.8, 3.2),
          swayAmp: rand(10, 20),
          pulsePhase: rand(0, Math.PI * 2),
          pulseSpeed: rand(2.5, 4.5),
          alpha: 0.88,
          life: 0,
          maxLife: rand(1.0, 1.55),
        });
      }
      for (let i = 0; i < countSparks; i++) {
        if (sparksRef.current.length > 44) break;
        sparksRef.current.push({
          x: x + rand(-14, 14),
          y: y + rand(-10, 10),
          vx: rand(-52, 52),
          vy: -rand(42, 105),
          size: rand(2.0, 3.6),
          alpha: 0.92,
          life: 0,
          maxLife: rand(0.9, 1.5),
          limeTint: Math.random() > 0.5,
          flickerPhase: rand(0, Math.PI * 2),
        });
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      spawnAt(e.clientX, e.clientY, gpuTier === 'high' ? 2 : 1, 3);
    };

    const onScroll = () => {
      const now = performance.now();
      lastScrollAtRef.current = now;
      if (now - lastScrollSpawn < 380) return;
      lastScrollSpawn = now;
      const { vw, vh } = viewportRef.current;
      spawnAt(rand(24, vw - 24), vh - rand(18, 65), 1, 2);
    };

    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    if (gpuTier === 'high') {
      window.addEventListener('scroll', onScroll, { passive: true });
    }
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      if (gpuTier === 'high') {
        window.removeEventListener('scroll', onScroll);
      }
    };
  }, [phase, disabled, paused]);

  // Only mount & run the 2D sprite canvas after detonation (WebGL2 handles 100% of Stage-1 buildup at 60fps!)
  const canvasMounted =
    !disabled && (phase === 'spreading' || phase === 'active' || phase === 'closing');

  // Smooth 60-120fps requestAnimationFrame loop (ZERO ctx.shadowBlur!)
  useEffect(() => {
    if (!canvasMounted || paused || typeof window === 'undefined') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let rafId = 0;
    let resizeTimer: number | null = null;
    const gpu = getMobileGpuProfile();
    const isLiteOrBalanced = gpu.tier !== 'high';
    let dpr = Math.min(window.devicePixelRatio || 1, gpu.maxDpr);
    let vw = window.innerWidth || 390;
    let vh = window.innerHeight || 844;

    const applyCanvasSize = (nextVw: number, nextVh: number) => {
      dpr = Math.min(window.devicePixelRatio || 1, gpu.maxDpr);
      vw = nextVw;
      vh = nextVh;
      viewportRef.current = { vw, vh };
      canvas.width = Math.round(vw * dpr);
      canvas.height = Math.round(vh * dpr);
      canvas.style.width = `${vw}px`;
      canvas.style.height = `${vh}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const handleResize = () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        const nextVw = window.innerWidth || 390;
        const nextVh = window.innerHeight || 844;
        // Ignore Android Chrome dynamic URL-bar height shifts during vertical scrolling
        // so fast scrolling NEVER reallocates the full-screen GPU canvas backing buffer!
        if (Math.abs(nextVw - vw) < 2 && Math.abs(nextVh - vh) < 160) {
          return;
        }
        applyCanvasSize(nextVw, nextVh);
      }, 140);
    };

    const onScrollPassive = () => {
      lastScrollAtRef.current = performance.now();
    };

    applyCanvasSize(vw, vh);
    window.addEventListener('resize', handleResize, { passive: true });
    window.addEventListener('scroll', onScrollPassive, { passive: true });

    let prevTime = performance.now();
    // Smooth alpha ramp when waking back up after modal/tab pause so sprites glide in without popping
    resumeFadeRef.current = stateRef.current.phase === 'active' ? 0.08 : 1;

    const frame = (now: number) => {
      const cur = stateRef.current;
      // On mid-range & lite Android, pace ambient particle redraws to ~30fps during active fast scrolling
      // so the GPU compositor reserves full 60-120fps headroom for touch scrolling!
      if (
        isLiteOrBalanced &&
        cur.phase === 'active' &&
        now - lastScrollAtRef.current < 240 &&
        now - prevTime < 31
      ) {
        rafId = window.requestAnimationFrame(frame);
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) / 1000));
      prevTime = now;
      if (resumeFadeRef.current < 1) {
        resumeFadeRef.current = Math.min(1, resumeFadeRef.current + dt * 5.2);
      }

      const glowGold = glowGoldRef.current;
      const glowLime = glowLimeRef.current;
      const spreadElapsedMs = cur.phase === 'spreading' ? now - strikeStartRef.current : 9999;
      // Bloom puffs & motes smoothly OUT of WebGL2's 125ms Stage 3 cloud eclipse (zero early pop-in!)
      const spreadBloom =
        cur.phase === 'spreading'
          ? Math.min(1, Math.max(0, (spreadElapsedMs - 85) / 175))
          : 1;
      const closeFade =
        cur.phase === 'closing'
          ? Math.max(0, 1 - (now - closeStartRef.current) / 280)
          : 1;
      const globalFade = resumeFadeRef.current;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, vw, vh);

      // 1. Rising Celestial Gold & Sneaky Lime-Gold Incense Sparkles (with graceful fade during closing!)
      if (cur.phase === 'active' || cur.phase === 'spreading' || cur.phase === 'closing') {
        const sparkGlobalFade =
          cur.phase === 'spreading'
            ? Math.min(1, Math.max(0, (spreadElapsedMs - 160) / 380)) * globalFade
            : cur.phase === 'closing'
            ? closeFade
            : globalFade;
        if (sparkGlobalFade > 0.01 && glowGold && glowLime) {
          const cap = Math.max(12, Math.round((vw < 520 ? 18 : 28) * gpu.particleScale));
          ctx.globalCompositeOperation = 'lighter';
          for (let i = sparksRef.current.length - 1; i >= 0; i--) {
            const e = sparksRef.current[i];
            e.life += dt;
            e.x += (e.vx + Math.sin(e.life * 2.8 + e.flickerPhase) * 18) * dt;
            e.y += e.vy * dt;

            if (e.life >= e.maxLife || e.y < -20) {
              if (sparksRef.current.length <= cap) {
                e.x = rand(0, vw);
                e.y = vh - rand(0, 64);
                e.vx = rand(-18, 18);
                e.vy = -rand(32, 92);
                e.life = 0;
                e.maxLife = rand(2.0, 3.8);
              } else {
                sparksRef.current.splice(i, 1);
                continue;
              }
            }

            const progress = e.life / e.maxLife;
            const env = progress < 0.16 ? progress / 0.16 : 1 - (progress - 0.16) / 0.84;
            const flicker = 0.68 + 0.32 * Math.sin(now * 0.013 + e.flickerPhase);
            const alpha = Math.max(0, e.alpha * env * flicker * sparkGlobalFade);
            if (alpha <= 0.03) continue;

            const r = e.size * (1 - progress * 0.35) * 3.4;
            ctx.globalAlpha = alpha;
            ctx.drawImage(e.limeTint ? glowLime : glowGold, e.x - r, e.y - r, r * 2, r * 2);
          }
          ctx.globalCompositeOperation = 'source-over';
        }
      }

      // 4. All 4 Heavenly Sprites (Star, Feather, Mini Stink-Puff, Musical Note)
      const sparklesImg = sparklesImgRef.current;
      if (sparklesImg && sparklesImg.complete && sparklesImg.naturalWidth > 0) {
        for (let i = motesRef.current.length - 1; i >= 0; i--) {
          const m = motesRef.current[i];
          m.life += dt;

          if (m.kind === 'ambient') {
            m.x += (m.vx + Math.sin(m.life * m.swaySpeed + m.swayPhase) * m.swayAmp) * dt;
            m.y += m.vy * dt;
            m.rot += m.vRot * dt;
            if (m.y < -64) {
              m.y = vh + rand(24, 100);
              m.x = rand(12, vw - 12);
              m.spriteIdx = pickInt(SPARKLE_RECTS.length);
            }
            if (m.x < -64) m.x = vw + 44;
            if (m.x > vw + 64) m.x = -44;
          } else if (m.kind === 'burst') {
            m.vx *= Math.pow(0.28, dt);
            m.vy = m.vy * Math.pow(0.36, dt) - 52 * dt;
            m.x += (m.vx + Math.sin(m.life * m.swaySpeed + m.swayPhase) * m.swayAmp) * dt;
            m.y += m.vy * dt;
            m.rot += m.vRot * dt;
            if (m.life >= m.maxLife) {
              motesRef.current.splice(i, 1);
              continue;
            }
          } else {
            m.x += m.vx * dt;
            m.y += m.vy * dt;
            m.rot += m.vRot * dt;
            if (m.life >= m.maxLife) {
              motesRef.current.splice(i, 1);
              continue;
            }
          }

          const rect = SPARKLE_RECTS[m.spriteIdx % SPARKLE_RECTS.length];
          const aspect = rect.w / rect.h;
          const drawH = m.size;
          const drawW = m.size * aspect;
          const fadeOut =
            m.kind === 'ambient'
              ? Math.min(1, Math.max(0.18, (m.y + 40) / (vh * 0.22)))
              : Math.max(0, 1 - Math.pow(m.life / m.maxLife, 1.55));
          const pulseScale =
            m.kind === 'implode'
              ? 1 - (m.life / m.maxLife) * 0.8
              : 0.9 + 0.14 * Math.sin(m.life * m.pulseSpeed + m.pulsePhase);

          const cr = Math.cos(m.rot) * pulseScale;
          const sr = Math.sin(m.rot) * pulseScale;
          ctx.setTransform(dpr * cr, dpr * sr, -dpr * sr, dpr * cr, dpr * m.x, dpr * m.y);
          ctx.globalAlpha = Math.max(0, Math.min(1, m.alpha * fadeOut * spreadBloom * globalFade));
          ctx.drawImage(
            sparklesImg,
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

      // 5. Animated 5-Frame Winged Angel-Puff Clouds (flapping cheerfully across the sky!)
      const puffImg = puffImgRef.current;
      if (puffImg && puffImg.complete && puffImg.naturalWidth > 0) {
        for (let i = puffsRef.current.length - 1; i >= 0; i--) {
          const p = puffsRef.current[i];
          p.life += dt;
          // Smooth ping-pong wing flap cycle across the 5 frames (0,1,2,3,4,3,2,1)
          p.frameFloat = (p.frameFloat + p.frameSpeed * dt) % (PUFF_FRAME_COUNT * 2 - 2);
          const rawIdx = Math.floor(p.frameFloat);
          const frameIdx =
            rawIdx < PUFF_FRAME_COUNT ? rawIdx : PUFF_FRAME_COUNT * 2 - 2 - rawIdx;

          if (p.kind === 'burst') {
            const progress = p.life / p.maxLife;
            if (progress >= 1) {
              puffsRef.current.splice(i, 1);
              continue;
            }
            p.vx *= Math.pow(0.45, dt);
            p.vy = p.vy * Math.pow(0.45, dt) - 48 * dt;
            const bobY = Math.sin(p.life * p.bobSpeed + p.bobPhase) * p.bobAmp * dt * 2.4;
            p.x += p.vx * dt;
            p.y += p.vy * dt + bobY;
            p.scale += (p.targetScale - p.scale) * Math.min(1, dt * 4.5);

            const drawW = PUFF_CELL_W * p.scale;
            const drawH = PUFF_CELL_H * p.scale;
            const alpha =
              progress < 0.08
                ? (progress / 0.08) * p.alpha
                : progress > 0.7
                ? Math.max(0, (1 - (progress - 0.7) / 0.3) * p.alpha)
                : p.alpha;

            const sx = p.flipX ? -1 : 1;
            const rot = p.tilt + Math.sin(p.life * 4 + p.bobPhase) * 0.08;
            const cr = Math.cos(rot);
            const sr = Math.sin(rot);
            ctx.setTransform(dpr * cr * sx, dpr * sr * sx, -dpr * sr, dpr * cr, dpr * p.x, dpr * p.y);
            ctx.globalAlpha = alpha * spreadBloom * globalFade;
            ctx.drawImage(
              puffImg,
              frameIdx * PUFF_CELL_W,
              0,
              PUFF_CELL_W,
              PUFF_CELL_H,
              -drawW / 2,
              -drawH / 2,
              drawW,
              drawH
            );
          } else if (p.kind === 'ambient') {
            p.x += p.vx * dt;
            p.y += (p.vy + Math.sin(p.life * p.bobSpeed + p.bobPhase) * p.bobAmp) * dt;
            const margin = 200;
            if (p.vx < 0 && p.x < -margin) {
              p.x = vw + rand(90, 260);
              p.y = rand(vh * 0.14, vh * 0.78);
            } else if (p.vx > 0 && p.x > vw + margin) {
              p.x = -rand(90, 260);
              p.y = rand(vh * 0.14, vh * 0.78);
            }
            if (p.y < -110) p.y = vh + 80;

            const drawW = PUFF_CELL_W * p.scale;
            const drawH = PUFF_CELL_H * p.scale;
            const sx = p.flipX ? -1 : 1;
            const rot = p.tilt + Math.sin(p.life * 2.1 + p.bobPhase) * 0.06;
            const cr = Math.cos(rot);
            const sr = Math.sin(rot);
            ctx.setTransform(dpr * cr * sx, dpr * sr * sx, -dpr * sr, dpr * cr, dpr * p.x, dpr * p.y);
            ctx.globalAlpha = p.alpha * spreadBloom * globalFade;
            ctx.drawImage(
              puffImg,
              frameIdx * PUFF_CELL_W,
              0,
              PUFF_CELL_W,
              PUFF_CELL_H,
              -drawW / 2,
              -drawH / 2,
              drawW,
              drawH
            );
          } else {
            const progress = p.life / p.maxLife;
            if (progress >= 1) {
              puffsRef.current.splice(i, 1);
              continue;
            }
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            const s = p.scale * (1 - progress * 0.84);
            const drawW = PUFF_CELL_W * s;
            const drawH = PUFF_CELL_H * s;
            const sx = p.flipX ? -1 : 1;
            ctx.setTransform(dpr * sx, 0, 0, dpr, dpr * p.x, dpr * p.y);
            ctx.globalAlpha = p.alpha * (1 - progress);
            ctx.drawImage(
              puffImg,
              frameIdx * PUFF_CELL_W,
              0,
              PUFF_CELL_W,
              PUFF_CELL_H,
              -drawW / 2,
              -drawH / 2,
              drawW,
              drawH
            );
          }
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', onScrollPassive);
    };
  }, [canvasMounted, paused]);

  if (!canvasMounted) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="jiraiya-particle-canvas"
      className="fixed inset-0 z-[26] pointer-events-none select-none"
    />
  );
};
