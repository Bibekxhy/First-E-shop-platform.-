import React, { useEffect, useRef } from 'react';
import { getMobileGpuProfile, useActiveScrollDim } from '../utils/worldMotionPrefs';
import {
  renderCinematicBlastCore,
  spawnBlastDebris,
  type BlastDebrisSpark,
} from '../utils/cinematicBlastCanvas';

export type ShadowMonarchPhase = 'idle' | 'summon' | 'arise' | 'active' | 'closing';

interface ShadowMonarchParticleCanvasProps {
  phase: ShadowMonarchPhase;
  originX: number;
  originY: number;
  maxRadius: number;
  strikeKey: number;
  summonKey: number;
  summonDurationMs: number;
  disabled?: boolean;
  paused?: boolean;
}

interface ShadowWisp {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  life: number;
  maxLife: number;
  hue: 'violet' | 'cyan' | 'obsidian';
  wobblePhase: number;
  wobbleSpeed: number;
}

interface LightningBolt {
  points: Array<{ x: number; y: number }>;
  life: number;
  maxLife: number;
  width: number;
  color: string;
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);

function createBolt(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  jitter: number,
  color: string
): LightningBolt {
  const segments = 7;
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const damp = Math.sin(t * Math.PI);
    pts.push({
      x: x1 + (x2 - x1) * t + (i === 0 || i === segments ? 0 : rand(-jitter, jitter) * damp),
      y: y1 + (y2 - y1) * t + (i === 0 || i === segments ? 0 : rand(-jitter, jitter) * damp),
    });
  }
  return {
    points: pts,
    life: 0,
    maxLife: rand(0.14, 0.28),
    width: rand(1.4, 2.8),
    color,
  };
}

/**
 * Adaptive 60fps Canvas2D Shadow Monarch FX Engine for Sung Jinwoo Grid 4.
 * - Live mobile frame-budget governor steps down particle density if frame time > 19.5ms
 *   so mid-range Android & iOS devices stay butter-smooth without stutters.
 * - ACT I (summon): Inward dark-mana vortex rings + creeping bottom obsidian flames + electric arcs.
 * - ACT II (arise): Concentric violet/cyan mana shockwaves + X-shaped dual shadow-dagger slashes
 *   + explosive radial sparks + piercing Monarch lightning.
 * - ACT III (active): Calm, refined drifting violet embers & ice-cyan mana motes that softly dim
 *   while scrolling so every product card and price remains razor-readable.
 */
export const ShadowMonarchParticleCanvas: React.FC<ShadowMonarchParticleCanvasProps> = ({
  phase,
  originX,
  originY,
  maxRadius,
  strikeKey,
  summonKey,
  summonDurationMs,
  disabled = false,
  paused = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const phaseRef = useRef<ShadowMonarchPhase>(phase);
  phaseRef.current = phase;
  const originRef = useRef({ x: originX, y: originY, maxR: maxRadius });
  originRef.current = { x: originX, y: originY, maxR: maxRadius };
  const summonDurRef = useRef(Math.max(480, summonDurationMs));
  summonDurRef.current = Math.max(480, summonDurationMs);

  const scrolling = useActiveScrollDim(phase === 'active' && !disabled && !paused);
  const scrollDimRef = useRef(1);
  const scrollingRef = useRef(scrolling);
  scrollingRef.current = scrolling;

  const summonStartRef = useRef(0);
  const ariseStartRef = useRef(0);
  const debrisRef = useRef<BlastDebrisSpark[]>([]);
  const boltsRef = useRef<LightningBolt[]>([]);

  useEffect(() => {
    if (phase === 'summon') {
      summonStartRef.current = performance.now();
      boltsRef.current = [];
    }
  }, [phase, summonKey]);

  useEffect(() => {
    if (phase === 'arise') {
      ariseStartRef.current = performance.now();
      const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
      const compact = vw < 640;
      const gpu = getMobileGpuProfile();
      debrisRef.current = spawnBlastDebris(
        vw * 0.5,
        vh * 0.45,
        compact,
        'shadow-monarch',
        gpu.particleScale
      );
      // Spawn initial Monarch lightning burst radiating from center
      const cx = vw * 0.5;
      const cy = vh * 0.44;
      const initialBolts: LightningBolt[] = [];
      const count = compact ? 5 : 8;
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + rand(-0.22, 0.22);
        const reach = Math.min(vw, vh) * rand(0.32, 0.62);
        initialBolts.push(
          createBolt(
            cx,
            cy,
            cx + Math.cos(ang) * reach,
            cy + Math.sin(ang) * reach,
            compact ? 22 : 34,
            i % 2 === 0 ? '#38bdf8' : '#a78bfa'
          )
        );
      }
      boltsRef.current = initialBolts;
    }
  }, [phase, strikeKey]);

  useEffect(() => {
    if (disabled || paused || phase === 'idle') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const gpu = getMobileGpuProfile();
    let vw = window.innerWidth || 390;
    let vh = window.innerHeight || 844;
    let dynamicQuality = 1; // Adapts smoothly down to 0.55 on slow frames
    let slowFrameStreak = 0;

    const syncSize = (force = false) => {
      const nextW = window.innerWidth || 390;
      const nextH = window.innerHeight || 844;
      if (!force && nextW === vw && Math.abs(nextH - vh) < 180) return;
      vw = nextW;
      vh = nextH;
      const dpr = Math.min(window.devicePixelRatio || 1, gpu.maxDpr) * (dynamicQuality < 0.72 ? 0.8 : 1);
      const targetW = Math.max(1, Math.round(vw * dpr));
      const targetH = Math.max(1, Math.round(vh * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(targetW / vw, 0, 0, targetH / vh, 0, 0);
    };
    const onResize = () => syncSize(false);
    syncSize(true);
    window.addEventListener('resize', onResize, { passive: true });

    // Pre-allocate reusable pool of ambient shadow embers & mana motes
    const compact = vw < 640;
    const basePoolCount = Math.round((compact ? 28 : 46) * gpu.particleScale);
    const wisps: ShadowWisp[] = [];
    const spawnWisp = (randomY: boolean): ShadowWisp => {
      const r = Math.random();
      const hue: ShadowWisp['hue'] = r < 0.45 ? 'violet' : r < 0.8 ? 'cyan' : 'obsidian';
      return {
        x: rand(0, vw),
        y: randomY ? rand(vh * 0.18, vh + 24) : rand(vh - 18, vh + 36),
        vx: rand(-14, 14),
        vy: rand(-26, -68),
        size: hue === 'obsidian' ? rand(8, 18) : rand(1.8, 4.4),
        alpha: hue === 'obsidian' ? rand(0.22, 0.42) : rand(0.45, 0.92),
        life: randomY ? rand(0, 3.2) : 0,
        maxLife: rand(3.0, 5.8),
        hue,
        wobblePhase: rand(0, Math.PI * 2),
        wobbleSpeed: rand(1.6, 3.4),
      };
    };
    for (let i = 0; i < basePoolCount; i++) {
      wisps.push(spawnWisp(true));
    }

    let rafId = 0;
    let lastNow = performance.now();
    let boltCooldown = 0;

    const drawXSlash = (cx: number, cy: number, progress: number) => {
      if (progress <= 0 || progress >= 1) return;
      const fade = progress < 0.2 ? progress / 0.2 : Math.pow(1 - (progress - 0.2) / 0.8, 1.6);
      const span = Math.min(vw, vh) * (0.48 + progress * 0.56);
      const thick = (compact ? 6.5 : 9.5) * (1 - progress * 0.65);

      const drawBlade = (angleRad: number, tint: string) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(angleRad);
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = fade * 0.88;
        const grad = ctx.createLinearGradient(-span, 0, span, 0);
        grad.addColorStop(0, 'rgba(56, 189, 248, 0)');
        grad.addColorStop(0.28, tint);
        grad.addColorStop(0.5, 'rgba(240, 249, 255, 0.98)');
        grad.addColorStop(0.72, tint);
        grad.addColorStop(1, 'rgba(124, 58, 237, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(-span, 0);
        ctx.quadraticCurveTo(0, -thick, span, 0);
        ctx.quadraticCurveTo(0, thick, -span, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      };

      drawBlade(-0.52, 'rgba(139, 92, 246, 0.88)');
      drawBlade(0.52, 'rgba(56, 189, 248, 0.92)');
    };

    const drawBolts = (dt: number) => {
      const bolts = boltsRef.current;
      if (!bolts.length) return;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (let i = bolts.length - 1; i >= 0; i--) {
        const b = bolts[i];
        b.life += dt;
        if (b.life >= b.maxLife) {
          bolts.splice(i, 1);
          continue;
        }
        const alpha = 1 - b.life / b.maxLife;
        ctx.strokeStyle = b.color;
        ctx.globalAlpha = alpha * 0.85;
        ctx.lineWidth = b.width * 2.1;
        ctx.beginPath();
        b.points.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.stroke();

        ctx.strokeStyle = '#f0f9ff';
        ctx.globalAlpha = alpha * 0.95;
        ctx.lineWidth = Math.max(0.8, b.width * 0.72);
        ctx.stroke();
      }
      ctx.restore();
    };

    const tick = (now: number) => {
      const rawDtMs = now - lastNow;
      lastNow = now;

      // Adaptive mobile 60fps governor: trim quality gracefully if frames slow down
      if (rawDtMs > 19.5 && rawDtMs < 240) {
        slowFrameStreak += 1;
        if (slowFrameStreak >= 2 && dynamicQuality > 0.56) {
          slowFrameStreak = 0;
          dynamicQuality = Math.max(0.55, dynamicQuality - 0.15);
          syncSize();
        }
      } else if (rawDtMs <= 17.5) {
        slowFrameStreak = 0;
      }

      const dt = Math.min(0.05, Math.max(0.008, rawDtMs * 0.001));
      const curPhase = phaseRef.current;

      // Smoothly ease scroll-dim multiplier when browsing active lobby
      const targetDim = curPhase === 'active' && scrollingRef.current ? 0.42 : 1;
      scrollDimRef.current += (targetDim - scrollDimRef.current) * Math.min(1, dt * 8);

      ctx.clearRect(0, 0, vw, vh);

      const { x: ox, y: oy, maxR } = originRef.current;
      const cx = vw * 0.5;
      const cy = vh * 0.44;

      if (curPhase === 'summon') {
        const elapsedMs = Math.max(0, now - summonStartRef.current);
        const p = Math.min(1, elapsedMs / summonDurRef.current);

        // Creeping dark shadow-mana mist rising from bottom during ARISE charge
        const mistH = vh * (0.2 + p * 0.28);
        const mistGrad = ctx.createLinearGradient(0, vh, 0, vh - mistH);
        mistGrad.addColorStop(0, `rgba(12, 6, 32, ${0.42 + p * 0.34})`);
        mistGrad.addColorStop(0.55, `rgba(76, 29, 149, ${0.18 + p * 0.22})`);
        mistGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
        ctx.fillStyle = mistGrad;
        ctx.fillRect(0, vh - mistH, vw, mistH);

        // Converging shadow-mana suction rings pulling into Grid 4 button
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (let rIdx = 0; rIdx < 3; rIdx++) {
          const cycle = (1 - ((elapsedMs * 0.0014 + rIdx / 3) % 1));
          const rad = 18 + cycle * Math.min(vw, vh) * (0.34 + p * 0.22);
          const alpha = Math.sin(cycle * Math.PI) * (0.28 + p * 0.45);
          ctx.strokeStyle = rIdx === 1 ? `rgba(56, 189, 248, ${alpha})` : `rgba(139, 92, 246, ${alpha})`;
          ctx.lineWidth = 1.6 + (1 - cycle) * 2.2;
          ctx.beginPath();
          ctx.arc(ox, oy, rad, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();

        // Periodic dark-mana lightning snapping toward button 4
        boltCooldown -= dt;
        if (boltCooldown <= 0 && p > 0.24 && boltsRef.current.length < 4) {
          boltCooldown = rand(0.14, 0.28);
          const ang = rand(0, Math.PI * 2);
          const dist = rand(90, Math.min(vw, vh) * 0.45);
          boltsRef.current.push(
            createBolt(
              ox + Math.cos(ang) * dist,
              oy + Math.sin(ang) * dist,
              ox,
              oy,
              18,
              Math.random() > 0.45 ? '#38bdf8' : '#a855f7'
            )
          );
        }
        drawBolts(dt);
      }

      if (curPhase === 'arise') {
        const sec = Math.max(0, (now - ariseStartRef.current) * 0.001);

        // Expanding dual concentric Monarch shockwave rings (0.00s -> 1.15s)
        if (sec < 1.2) {
          const t = sec / 1.2;
          const ease = 1 - Math.pow(1 - t, 3);
          const ringR = ease * maxR * 1.05;
          const alpha = Math.pow(1 - t, 1.5);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = `rgba(124, 58, 237, ${alpha * 0.85})`;
          ctx.lineWidth = 10 * (1 - t * 0.72);
          ctx.beginPath();
          ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle = `rgba(56, 189, 248, ${alpha * 0.95})`;
          ctx.lineWidth = 4 * (1 - t * 0.6);
          ctx.beginPath();
          ctx.arc(cx, cy, ringR * 0.86, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        // X-shaped Dual Shadow-Dagger Cross-Slash (0.04s -> 0.76s)
        if (sec > 0.03 && sec < 0.82) {
          drawXSlash(cx, cy, (sec - 0.03) / 0.79);
        }

        // Explosive radial sparks & fallback volumetric blast core (when WebGL2 blast is unavailable)
        if (sec < 1.4) {
          renderCinematicBlastCore({
            ctx,
            style: 'shadow-monarch',
            ox: cx,
            oy: cy,
            maxRadius: maxR,
            elapsedMs: sec * 1000,
            dt,
            vw,
            vh,
            debris: debrisRef.current,
            glowBurst: null,
          });
        }

        // Secondary Monarch bass-thump shockwave pulse synced to the 8.60s audio hit (sec ~2.58s -> 3.26s)
        if (sec >= 2.58 && sec < 3.26) {
          const t2 = (sec - 2.58) / 0.68;
          const ease2 = 1 - Math.pow(1 - t2, 2.8);
          const ringR2 = ease2 * maxR * 0.96;
          const alpha2 = Math.pow(1 - t2, 1.45);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = `rgba(56, 189, 248, ${alpha2 * 0.88})`;
          ctx.lineWidth = 7 * (1 - t2 * 0.62);
          ctx.beginPath();
          ctx.arc(cx, cy, ringR2, 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle = `rgba(139, 92, 246, ${alpha2 * 0.72})`;
          ctx.lineWidth = 12 * (1 - t2 * 0.68);
          ctx.beginPath();
          ctx.arc(cx, cy, ringR2 * 0.86, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        // Crackling Monarch lightning arcs across eruption, Igris/Beru slash cut-ins & Shadow Monarch climax (0.0s -> 3.35s)
        boltCooldown -= dt;
        if (boltCooldown <= 0 && sec < 3.35 && boltsRef.current.length < (compact ? 4 : 6)) {
          boltCooldown = rand(0.16, 0.34);
          const ang = rand(0, Math.PI * 2);
          const reach = Math.min(vw, vh) * rand(0.28, 0.58);
          boltsRef.current.push(
            createBolt(
              cx + rand(-34, 34),
              cy + rand(-28, 28),
              cx + Math.cos(ang) * reach,
              cy + Math.sin(ang) * reach,
              compact ? 18 : 26,
              Math.random() > 0.45 ? '#38bdf8' : '#a78bfa'
            )
          );
        }
        drawBolts(dt);
      }

      // Ambient drifting abyssal shadow embers & ice-cyan mana sparks (arise + active + closing)
      if (curPhase === 'arise' || curPhase === 'active' || curPhase === 'closing') {
        const activeCount = Math.max(10, Math.round(wisps.length * dynamicQuality));
        const globalAlphaScale =
          (curPhase === 'closing' ? 0.35 : curPhase === 'arise' ? 1.0 : 0.78) * scrollDimRef.current;

        ctx.save();
        for (let i = 0; i < activeCount; i++) {
          const w = wisps[i];
          w.life += dt;
          if (w.life >= w.maxLife || w.y < -30) {
            wisps[i] = spawnWisp(false);
            continue;
          }
          w.wobblePhase += w.wobbleSpeed * dt;
          const speedBoost = curPhase === 'arise' ? 1.85 : 1;
          w.x += (w.vx + Math.sin(w.wobblePhase) * 14) * dt * speedBoost;
          w.y += w.vy * dt * speedBoost;

          const lifeNorm = w.life / w.maxLife;
          const env = lifeNorm < 0.16 ? lifeNorm / 0.16 : 1 - (lifeNorm - 0.16) / 0.84;
          const alpha = Math.max(0, w.alpha * env * globalAlphaScale);
          if (alpha <= 0.01) continue;

          if (w.hue === 'obsidian') {
            ctx.globalCompositeOperation = 'source-over';
            const g = ctx.createRadialGradient(w.x, w.y, 0, w.x, w.y, w.size);
            g.addColorStop(0, `rgba(76, 29, 149, ${alpha * 0.75})`);
            g.addColorStop(0.55, `rgba(17, 12, 38, ${alpha * 0.45})`);
            g.addColorStop(1, 'rgba(17, 12, 38, 0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(w.x, w.y, w.size, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.globalCompositeOperation = 'lighter';
            const isCyan = w.hue === 'cyan';
            ctx.fillStyle = isCyan
              ? `rgba(125, 211, 252, ${alpha})`
              : `rgba(167, 139, 250, ${alpha})`;
            ctx.beginPath();
            ctx.arc(w.x, w.y, w.size, 0, Math.PI * 2);
            ctx.fill();
            // Crisp hot core speck
            ctx.fillStyle = `rgba(240, 249, 255, ${alpha * 0.85})`;
            ctx.beginPath();
            ctx.arc(w.x, w.y, w.size * 0.44, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
    };
  }, [disabled, paused, phase]);

  if (disabled || phase === 'idle') return null;

  const isOverlayBurst = phase === 'summon' || phase === 'arise';

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="shadow-monarch-particle-canvas"
      className={`fixed inset-0 pointer-events-none select-none ${
        isOverlayBurst ? 'z-[58]' : 'z-[25]'
      }`}
      style={{ width: '100vw', height: '100vh' }}
    />
  );
};
