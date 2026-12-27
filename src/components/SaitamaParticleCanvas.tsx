import React, { useEffect, useRef } from 'react';
import {
  getMobileGpuProfile,
  useModalOrTabPaused,
} from '../utils/worldMotionPrefs';

export type SaitamaParticleMode = 'idle' | 'quake' | 'blast' | 'ambient';

interface SaitamaParticleCanvasProps {
  active: boolean;
  mode: SaitamaParticleMode;
  burstKey: number;
  debrisSpritesUrl: string;
  /** Optional normalized [0..1] live grid center X for concentric impact bursts */
  epicenterX?: number;
  /** Optional normalized [0..1] live grid center Y for concentric impact bursts */
  epicenterY?: number;
}

interface DebrisParticle {
  kind: 'rock' | 'puff' | 'spark' | 'mote';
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
 * Hardware-friendly Canvas2D physics engine for Saitama's Live Earthquake Shatter:
 * - `'quake'`   : Jagged concrete shards & golden-crimson fissure sparks erupting from the live grid center
 * - `'blast'`   : Explosive 3D tumbling rebar/concrete chunks with gravity + outward-curling anime smoke puffs
 * - `'ambient'` : World-space-anchored sandstone dust motes that track up & down scrolling continuously
 *                 with frame-rate-independent parallax across 30Hz/60Hz/120Hz mobile & desktop screens
 */
export const SaitamaParticleCanvas: React.FC<SaitamaParticleCanvasProps> = ({
  active,
  mode,
  burstKey,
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
  const spawnBurstRef = useRef<((kind: 'quake' | 'blast') => void) | null>(null);

  // Preload 4x2 concrete debris & anime dust puff atlas
  useEffect(() => {
    if (!debrisSpritesUrl || typeof window === 'undefined') return;
    const img = new window.Image();
    img.decoding = 'async';
    img.src = debrisSpritesUrl;
    spriteImgRef.current = img;
  }, [debrisSpritesUrl]);

  // Trigger fresh physics bursts on mode/key transitions
  useEffect(() => {
    if (!active) return;
    if (mode === 'quake') {
      spawnBurstRef.current?.('quake');
    } else if (mode === 'blast') {
      spawnBurstRef.current?.('blast');
    }
  }, [active, mode, burstKey]);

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

    const spawnQuakeBurst = () => {
      const { cx, cy } = getCenter();
      const rockCount = scaleCount(18);
      for (let i = 0; i < rockCount; i++) {
        const angle = (i / rockCount) * Math.PI * 2 + rand(-0.22, 0.22);
        const speed = rand(compact ? 180 : 260, compact ? 520 : 760);
        const startR = rand(10, 68);
        particles.push({
          kind: 'rock',
          x: cx + Math.cos(angle) * startR,
          y: cy + Math.sin(angle) * startR,
          baseY: 0,
          driftY: 0,
          depth: 1,
          phase: 0,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - rand(40, 140),
          gravity: rand(520, 880),
          drag: 0.965,
          size: rand(compact ? 18 : 24, compact ? 42 : 58),
          endSize: rand(compact ? 14 : 20, compact ? 36 : 48),
          rot: rand(0, Math.PI * 2),
          vRot: rand(-8, 8),
          alpha: 0.96,
          life: 0,
          maxLife: rand(0.58, 1.05),
          col: Math.floor(Math.random() * 4),
          row: 0,
          color: '#78716c',
        });
      }

      const sparkCount = scaleCount(22);
      for (let i = 0; i < sparkCount; i++) {
        const angle = rand(0, Math.PI * 2);
        const speed = rand(compact ? 320 : 480, compact ? 880 : 1280);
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
          size: rand(2.2, 4.4),
          endSize: 0.6,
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

    const spawnBlastBurst = () => {
      const { cx, cy } = getCenter();

      // 1. Heavy flying concrete & rebar chunks tumbling outward with gravity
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

      // 2. Billowing anime wind-gust smoke & dust puffs sweeping outward as cloud parts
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

      // 3. Hot crimson-gold anime impact speed sparks
      const sparkCount = scaleCount(26);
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
      if (kind === 'quake') spawnQuakeBurst();
      else spawnBlastBurst();
    };

    // Continuous world-space scroll tracker (read live every rAF frame for 100% accurate up & down tracking!)
    let smoothedScrollY = getLiveScrollY();
    let scrollVelPxPerSec = 0;
    let ambientInitialized = false;

    // Seed world-space-anchored sandstone dust motes across 3 parallax depth planes for settled Grid 4
    const ensureAmbientMotes = () => {
      const target = compact ? (gpu.tier === 'lite' ? 12 : 18) : 26;
      if (!ambientInitialized) {
        ambientInitialized = true;
        smoothedScrollY = getLiveScrollY();
        scrollVelPxPerSec = 0;
      }
      let moteCount = 0;
      for (let i = 0; i < particles.length; i++) {
        if (particles[i].kind === 'mote') moteCount++;
      }
      while (moteCount < target) {
        const depth = rand(0.24, 0.78);
        const startScreenY = rand(0, vh);
        particles.push({
          kind: 'mote',
          x: rand(0, vw),
          y: startScreenY,
          // Anchor baseY in world space relative to current scrollY so initial spawn never jumps
          baseY: startScreenY + smoothedScrollY * depth,
          driftY: 0,
          depth,
          phase: rand(0, Math.PI * 2),
          vx: rand(-10, 14) * depth,
          vy: rand(-22, -7) * (0.55 + depth * 0.65),
          gravity: 0,
          drag: 1,
          size: 1.4 + depth * 2.7,
          endSize: 1.4 + depth * 2.7,
          rot: 0,
          vRot: 0,
          alpha: 0.16 + depth * 0.28,
          life: rand(0, 5),
          maxLife: rand(6, 10),
          col: 0,
          row: 0,
          color: Math.random() > 0.35 ? '#d6b485' : '#f59e0b',
        });
        moteCount++;
      }
    };

    if (modeRef.current === 'quake') spawnQuakeBurst();
    else if (modeRef.current === 'blast') spawnBlastBurst();
    else if (modeRef.current === 'ambient') ensureAmbientMotes();

    let rafId: number | null = null;
    let lastMs = performance.now();
    let lastRenderMs = 0;
    let quakeDripAcc = 0;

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
      scrollVelPxPerSec = scrollVelPxPerSec * 0.72 + Math.max(-2400, Math.min(2400, instantVelPx)) * 0.28;
      if (Math.abs(scrollVelPxPerSec) < 2) scrollVelPxPerSec = 0;

      // Drip continuous micro concrete chips & sparks throughout the live earthquake cracking buildup
      if (curMode === 'quake') {
        ambientInitialized = false;
        quakeDripAcc += dt;
        if (quakeDripAcc >= 0.075) {
          quakeDripAcc = 0;
          const { cx, cy } = getCenter();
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
      } else if (curMode === 'blast') {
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
          const screenX = wrapCoord(p.x + Math.sin(p.life * 0.95 + p.phase) * 9 * p.depth, -16, vw + 16);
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

        if (p.life >= p.maxLife) {
          particles.splice(i, 1);
          continue;
        }

        const t = p.life / p.maxLife;
        const dragMul = Math.pow(p.drag, dt * 60);
        p.vx *= dragMul;
        p.vy = p.vy * dragMul + p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vRot * dt;

        const curSize = p.size + (p.endSize - p.size) * t;
        const fade = p.kind === 'puff'
          ? Math.sin(Math.min(1, t * 4.5) * Math.PI * 0.5) * Math.pow(1 - t, 1.35)
          : t < 0.72
          ? 1
          : Math.max(0, 1 - (t - 0.72) / 0.28);

        if (fade <= 0.01) continue;

        if (p.kind === 'spark') {
          ctx.save();
          ctx.globalAlpha = p.alpha * fade;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = Math.max(1, curSize);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 0.032, p.y - p.vy * 0.032);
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

  const isTransitioning = mode === 'quake' || mode === 'blast';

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
