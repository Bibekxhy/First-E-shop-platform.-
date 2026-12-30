/**
 * Customer Guide V5 — 1080p60 Studio Motion-Graphics Compositor & Voice-Priority Audio Mixer
 *
 * Composites all 7 voice-locked scenes at crisp 1920x1080 @ 60fps CFR using:
 *  - User's luxury dark boutique studio backdrop + 16:9 Nepali Dhaka filigree frame
 *  - Kinetic Top 5-Step Journey Progress Bar (Welcome -> Browse -> Inspect -> Order -> Track)
 *  - Dual Split View (Desktop Glass Browser + Mobile Glass Phone) & Mobile Spotlight View
 *  - Eased 60fps motion-graphics slide-in frosted cards, COD Verified Shield, Happy Delivery Parcel,
 *    and floating Store Owner Host Avatar (full welcome intro, corner floating badge, warm outro)
 *  - Smooth 60fps xfade chapter transitions
 *  - Voice-priority sidechain-ducked audio mix (ElevenLabs voiceover 100% dominant over subtle SFX + BGM)
 *  - Zero CC captions (clean cinema presentation as requested)
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import {
  ASSETS_DIR,
  CLIPS_DIR,
  OUT_DIR,
  RENDER_DIR,
  SCENES_V5,
  SFX_DIR,
  SHOTS_DIR,
  TMP_ROOT,
  TOTAL_VIDEO_DUR_SEC,
  VIDEO_FPS,
  VIDEO_H,
  VIDEO_W,
  XFADE_SEC,
  type SceneSpecV5
} from './timeline.ts';
import type { SfxEvent } from './record_live_60fps.ts';

// 1920x1080 Stage Geometry
const SPLIT_DESK = { x: 84, y: 184, w: 1184, h: 666 };
const SPLIT_MOB = { x: 1384, y: 108, w: 420, h: 908 };
const SPOT_MOB = { x: 248, y: 100, w: 432, h: 934 };
const MGR_SPOT = { x: 224, y: 146, w: 1472, h: 828 };

const STAGES = ['01 Welcome', '02 Browse', '03 Inspect', '04 Order', '05 Track'];

function escXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function createRoundedMask(outPath: string, w: number, h: number, r: number): Promise<void> {
  const svg = Buffer.from(
    `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <rect width="${w}" height="${h}" fill="black"/>
      <rect x="0" y="0" width="${w}" height="${h}" rx="${r}" ry="${r}" fill="white"/>
    </svg>`
  );
  await sharp(svg).png().toFile(outPath);
}

function buildJourneyBarSvg(scene: SceneSpecV5): string {
  const stepW = 210;
  const startX = 435;
  const items = STAGES.map((label, idx) => {
    const cx = startX + idx * stepW;
    const isActive = idx === scene.stageIndex;
    const isDone = idx < scene.stageIndex;
    const fill = isActive ? '#34d399' : isDone ? '#10b981' : 'rgba(255,255,255,0.22)';
    const txtColor = isActive ? '#ffffff' : isDone ? '#a7f3d0' : '#94a3b8';
    const line =
      idx < STAGES.length - 1
        ? `<line x1="${cx + 150}" y1="40" x2="${cx + stepW - 14}" y2="40" stroke="${isDone ? '#34d399' : 'rgba(255,255,255,0.14)'}" stroke-width="2" stroke-linecap="round"/>`
        : '';
    return `
      <g>
        <circle cx="${cx}" cy="40" r="${isActive ? 7 : 5}" fill="${fill}"/>
        ${isActive ? `<circle cx="${cx}" cy="40" r="13" fill="none" stroke="rgba(52,211,153,0.45)" stroke-width="2"/>` : ''}
        <text x="${cx + 16}" y="45" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="16" font-weight="${isActive ? 700 : 500}" fill="${txtColor}">${escXml(label)}</text>
        ${line}
      </g>`;
  }).join('');

  return `
    <rect x="0" y="0" width="${VIDEO_W}" height="78" fill="rgba(5, 11, 20, 0.72)"/>
    <line x1="60" y1="78" x2="${VIDEO_W - 60}" y2="78" stroke="rgba(255,255,255,0.09)" stroke-width="1"/>
    <text x="64" y="46" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="19" font-weight="800" fill="#34d399">${escXml(scene.chapterIndex)}</text>
    <text x="104" y="46" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="18" font-weight="600" fill="#f1f5f9">${escXml(scene.title)}</text>
    ${items}
    <text x="${VIDEO_W - 64}" y="46" text-anchor="end" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="16" font-weight="600" fill="#fbbf24">LIVE WALKTHROUGH · 60FPS</text>
  `;
}

async function buildSceneBackdropPng(scene: SceneSpecV5, outPath: string): Promise<void> {
  let bezelsSvg = '';

  if (scene.layout === 'split') {
    const dp = 10;
    const dt = 34;
    const dbx = SPLIT_DESK.x - dp;
    const dby = SPLIT_DESK.y - dp - dt;
    const dbw = SPLIT_DESK.w + dp * 2;
    const dbh = SPLIT_DESK.h + dp * 2 + dt;

    const mp = 12;
    const mbx = SPLIT_MOB.x - mp;
    const mby = SPLIT_MOB.y - mp;
    const mbw = SPLIT_MOB.w + mp * 2;
    const mbh = SPLIT_MOB.h + mp * 2;

    bezelsSvg = `
      <!-- Desktop Glass Browser Bezel -->
      <rect x="${dbx + 8}" y="${dby + 18}" width="${dbw}" height="${dbh}" rx="20" fill="rgba(0,0,0,0.58)" filter="url(#sh)"/>
      <rect x="${dbx}" y="${dby}" width="${dbw}" height="${dbh}" rx="20" fill="#101a27" stroke="rgba(52,211,153,0.30)" stroke-width="2"/>
      <circle cx="${dbx + 24}" cy="${dby + 20}" r="5.5" fill="#ef4444" opacity="0.9"/>
      <circle cx="${dbx + 44}" cy="${dby + 20}" r="5.5" fill="#f59e0b" opacity="0.9"/>
      <circle cx="${dbx + 64}" cy="${dby + 20}" r="5.5" fill="#10b981" opacity="0.9"/>
      <rect x="${dbx + 98}" y="${dby + 11}" width="320" height="18" rx="9" fill="rgba(255,255,255,0.07)"/>
      <text x="${dbx + 436}" y="${dby + 25}" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="14" font-weight="600" fill="#94a3b8">Desktop Storefront</text>
      <text x="${SPLIT_DESK.x + 178}" y="${SPLIT_DESK.y + SPLIT_DESK.h + 52}" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="18" font-weight="600" fill="#e2e8f0">${escXml(scene.title)}</text>
      <text x="${SPLIT_DESK.x + 178}" y="${SPLIT_DESK.y + SPLIT_DESK.h + 80}" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="15" font-weight="500" fill="#34d399">Live Store Effects · Interactive Walkthrough</text>

      <!-- Mobile Glass Phone Bezel -->
      <rect x="${mbx + 8}" y="${mby + 18}" width="${mbw}" height="${mbh}" rx="42" fill="rgba(0,0,0,0.58)" filter="url(#sh)"/>
      <rect x="${mbx}" y="${mby}" width="${mbw}" height="${mbh}" rx="42" fill="#0f1824" stroke="rgba(245,208,138,0.34)" stroke-width="2"/>
      <rect x="${mbx + mbw / 2 - 42}" y="${mby + 7}" width="84" height="6" rx="3" fill="rgba(255,255,255,0.24)"/>
      <text x="${SPLIT_MOB.x + SPLIT_MOB.w / 2}" y="${SPLIT_MOB.y + SPLIT_MOB.h + 44}" text-anchor="middle" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="16" font-weight="600" fill="#cbd5e1">Mobile Shop</text>
    `;
  } else if (scene.layout === 'manager_spotlight') {
    const dp = 12;
    const dt = 38;
    const dbx = MGR_SPOT.x - dp;
    const dby = MGR_SPOT.y - dp - dt;
    const dbw = MGR_SPOT.w + dp * 2;
    const dbh = MGR_SPOT.h + dp * 2 + dt;

    bezelsSvg = `
      <!-- Solo Manager Orders Hub Full-Width Glass Browser Bezel -->
      <rect x="${dbx + 10}" y="${dby + 20}" width="${dbw}" height="${dbh}" rx="22" fill="rgba(0,0,0,0.62)" filter="url(#sh)"/>
      <rect x="${dbx}" y="${dby}" width="${dbw}" height="${dbh}" rx="22" fill="#101a27" stroke="rgba(251,191,36,0.42)" stroke-width="2.5"/>
      <circle cx="${dbx + 26}" cy="${dby + 22}" r="6" fill="#ef4444" opacity="0.9"/>
      <circle cx="${dbx + 48}" cy="${dby + 22}" r="6" fill="#f59e0b" opacity="0.9"/>
      <circle cx="${dbx + 70}" cy="${dby + 22}" r="6" fill="#10b981" opacity="0.9"/>
      <rect x="${dbx + 106}" y="${dby + 12}" width="380" height="20" rx="10" fill="rgba(255,255,255,0.07)"/>
      <text x="${dbx + 510}" y="${dby + 28}" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="16" font-weight="700" fill="#fbbf24">Manager Orders Hub · Live Order #209 Confirmation</text>
      <text x="${MGR_SPOT.x + MGR_SPOT.w / 2}" y="${MGR_SPOT.y + MGR_SPOT.h + 52}" text-anchor="middle" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="18" font-weight="600" fill="#e2e8f0">Instant Order Sync — Verified &amp; Accepted Live</text>
    `;
  } else {
    const mp = 14;
    const mbx = SPOT_MOB.x - mp;
    const mby = SPOT_MOB.y - mp;
    const mbw = SPOT_MOB.w + mp * 2;
    const mbh = SPOT_MOB.h + mp * 2;

    bezelsSvg = `
      <!-- Enlarged Mobile Spotlight Bezel -->
      <rect x="${mbx + 10}" y="${mby + 20}" width="${mbw}" height="${mbh}" rx="44" fill="rgba(0,0,0,0.62)" filter="url(#sh)"/>
      <rect x="${mbx}" y="${mby}" width="${mbw}" height="${mbh}" rx="44" fill="#0f1824" stroke="rgba(52,211,153,0.42)" stroke-width="2.5"/>
      <rect x="${mbx + mbw / 2 - 46}" y="${mby + 8}" width="92" height="6" rx="3" fill="rgba(255,255,255,0.24)"/>
      <!-- Right Stage Header -->
      <text x="820" y="182" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="18" font-weight="700" fill="#34d399" letter-spacing="2.5">CHAPTER ${escXml(scene.chapterIndex)} · MOBILE SPOTLIGHT</text>
      <text x="820" y="238" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="42" font-weight="800" fill="#ffffff">${escXml(scene.title)}</text>
      <line x1="820" y1="264" x2="1120" y2="264" stroke="url(#accentLine)" stroke-width="3" stroke-linecap="round"/>
    `;
  }

  const overlaySvg = Buffer.from(
    `<svg width="${VIDEO_W}" height="${VIDEO_H}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <filter id="sh" x="-15%" y="-15%" width="130%" height="130%">
          <feGaussianBlur stdDeviation="22"/>
        </filter>
        <linearGradient id="accentLine" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#34d399"/>
          <stop offset="65%" stop-color="#fbbf24"/>
          <stop offset="100%" stop-color="rgba(251,191,36,0)"/>
        </linearGradient>
      </defs>
      ${buildJourneyBarSvg(scene)}
      ${bezelsSvg}
    </svg>`
  );

  await sharp(path.join(ASSETS_DIR, 'studio_bg_1080p.png'))
    .composite([
      { input: path.join(ASSETS_DIR, 'dhaka_overlay_1080p.png'), left: 0, top: 0 },
      { input: overlaySvg, left: 0, top: 0 }
    ])
    .png()
    .toFile(outPath);
}

async function buildFrostedFeatureCardPng(
  tag: string,
  title: string,
  subtitle: string,
  outPath: string
): Promise<void> {
  const cw = 840;
  const ch = 148;
  const svg = Buffer.from(
    `<svg width="${cw}" height="${ch}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="cbg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="rgba(15, 28, 42, 0.90)"/>
          <stop offset="100%" stop-color="rgba(10, 22, 30, 0.84)"/>
        </linearGradient>
        <linearGradient id="cbr" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="rgba(52, 211, 153, 0.72)"/>
          <stop offset="100%" stop-color="rgba(251, 191, 36, 0.45)"/>
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="${cw - 4}" height="${ch - 4}" rx="20" fill="url(#cbg)" stroke="url(#cbr)" stroke-width="2"/>
      <rect x="24" y="26" width="6" height="96" rx="3" fill="#34d399"/>
      <text x="50" y="50" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="14" font-weight="700" fill="#fbbf24" letter-spacing="1.8">${escXml(tag)}</text>
      <text x="50" y="88" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="27" font-weight="800" fill="#ffffff">${escXml(title)}</text>
      <text x="50" y="120" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="17" font-weight="500" fill="#cbd5e1">${escXml(subtitle)}</text>
    </svg>`
  );
  await sharp(svg).png().toFile(outPath);
}

async function buildHostIntroCardPng(outPath: string): Promise<void> {
  // Translucent dark-glass studio welcome card for 0.0s - 4.6s (glides over live homepage!)
  const w = 1360;
  const h = 560;
  const svg = Buffer.from(
    `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="ibg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="rgba(8, 17, 28, 0.92)"/>
          <stop offset="100%" stop-color="rgba(9, 28, 28, 0.88)"/>
        </linearGradient>
        <linearGradient id="ibr" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#34d399"/>
          <stop offset="50%" stop-color="#fbbf24"/>
          <stop offset="100%" stop-color="#10b981"/>
        </linearGradient>
      </defs>
      <rect x="3" y="3" width="${w - 6}" height="${h - 6}" rx="32" fill="url(#ibg)" stroke="url(#ibr)" stroke-width="2.5"/>
      <text x="72" y="138" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="20" font-weight="700" fill="#34d399" letter-spacing="3">FIRST-TIME VISITOR GUIDE · 1080P 60FPS</text>
      <text x="72" y="218" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="56" font-weight="800" fill="#ffffff">Welcome to Our Shop</text>
      <text x="72" y="280" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="28" font-weight="600" fill="#fbbf24">Homepage to Cash on Delivery — Step by Step</text>
      <text x="72" y="352" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="22" font-weight="500" fill="#cbd5e1">Browse live collections, zoom fabric up close, apply promo</text>
      <text x="72" y="388" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="22" font-weight="500" fill="#cbd5e1">codes, confirm COD with zero advance pay, and track live.</text>
      <rect x="72" y="440" width="290" height="52" rx="14" fill="rgba(16,185,129,0.22)" stroke="#34d399" stroke-width="1.5"/>
      <text x="217" y="473" text-anchor="middle" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="18" font-weight="700" fill="#ecfdf5">All 77 Districts · Nepal COD</text>
    </svg>`
  );
  await sharp(svg)
    .composite([{ input: path.join(ASSETS_DIR, 'host_hero.png'), left: 800, top: 20 }])
    .png()
    .toFile(outPath);
}

async function buildOutroCardPng(outPath: string): Promise<void> {
  const w = 1320;
  const h = 540;
  const svg = Buffer.from(
    `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="obg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="rgba(8, 17, 28, 0.94)"/>
          <stop offset="100%" stop-color="rgba(9, 28, 28, 0.90)"/>
        </linearGradient>
        <linearGradient id="obr" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#34d399"/>
          <stop offset="50%" stop-color="#fbbf24"/>
          <stop offset="100%" stop-color="#10b981"/>
        </linearGradient>
      </defs>
      <rect x="3" y="3" width="${w - 6}" height="${h - 6}" rx="32" fill="url(#obg)" stroke="url(#obr)" stroke-width="2.5"/>
      <text x="72" y="148" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="20" font-weight="700" fill="#fbbf24" letter-spacing="3">READY FOR YOUR FIRST ORDER</text>
      <text x="72" y="232" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="60" font-weight="800" fill="#ffffff">Happy Shopping!</text>
      <text x="72" y="294" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="24" font-weight="500" fill="#cbd5e1">Fast Cash on Delivery · Easy Size Exchange · Live Support</text>
    </svg>`
  );
  await sharp(svg)
    .composite([
      { input: path.join(ASSETS_DIR, 'cod_shield.png'), left: 72, top: 324 },
      { input: path.join(ASSETS_DIR, 'parcel_box.png'), left: 316, top: 312 },
      { input: path.join(ASSETS_DIR, 'host_hero.png'), left: 770, top: 10 }
    ])
    .png()
    .toFile(outPath);
}

/**
 * Cubic ease-out slide expression for ffmpeg overlay x/y (smooth 0.55s entrance!)
 */
function easeOutSlideExpr(startT: number, fromVal: number, toVal: number, dur = 0.55): string {
  const p = `clip((t-${startT.toFixed(2)})/${dur.toFixed(2)},0,1)`;
  const ease = `(1-pow(1-${p},3))`;
  return `${fromVal}+(${toVal - fromVal})*${ease}`;
}

async function renderScene1080p60(scene: SceneSpecV5, sceneIdx: number): Promise<void> {
  const isLast = sceneIdx === SCENES_V5.length - 1;
  const sceneDur = scene.endSec - scene.startSec;
  const clipDur = isLast ? sceneDur : sceneDur + XFADE_SEC;
  const sceneOut = path.join(RENDER_DIR, `${scene.id}_1080p60.mp4`);

  const bgPath = path.join(RENDER_DIR, `${scene.id}_bg.png`);
  await buildSceneBackdropPng(scene, bgPath);

  const deskMask = path.join(RENDER_DIR, 'mask_desk.png');
  const mobMask = path.join(RENDER_DIR, 'mask_mob.png');
  const spotMask = path.join(RENDER_DIR, 'mask_spot.png');
  const mgrMask = path.join(RENDER_DIR, 'mask_mgr.png');
  if (!fs.existsSync(deskMask)) await createRoundedMask(deskMask, SPLIT_DESK.w, SPLIT_DESK.h, 14);
  if (!fs.existsSync(mobMask)) await createRoundedMask(mobMask, SPLIT_MOB.w, SPLIT_MOB.h, 30);
  if (!fs.existsSync(spotMask)) await createRoundedMask(spotMask, SPOT_MOB.w, SPOT_MOB.h, 32);
  if (!fs.existsSync(mgrMask)) await createRoundedMask(mgrMask, MGR_SPOT.w, MGR_SPOT.h, 16);

  // Continuous global timeline progress bar along the very top (0 -> 1920px smoothly over 265.85s!)
  const progDraw = `drawbox=x=0:y=0:w='max(4,1920*(${scene.startSec.toFixed(3)}+t)/${TOTAL_VIDEO_DUR_SEC.toFixed(3)})':h=5:color=#34d399@0.95:t=fill`;

  if (scene.layout === 'split') {
    const deskClip = path.join(CLIPS_DIR, `${scene.id}_desktop.mp4`);
    const mobClip = path.join(CLIPS_DIR, `${scene.id}_mobile.mp4`);
    const hostBadge = path.join(ASSETS_DIR, 'host_corner_badge.png');

    const inputs: string[] = [
      '-loop', '1', '-t', clipDur.toFixed(3), '-i', bgPath,
      '-i', deskClip,
      '-loop', '1', '-t', clipDur.toFixed(3), '-i', deskMask,
      '-i', mobClip,
      '-loop', '1', '-t', clipDur.toFixed(3), '-i', mobMask,
      '-loop', '1', '-t', clipDur.toFixed(3), '-i', hostBadge
    ];

    let fc =
      `[0:v]fps=${VIDEO_FPS},format=rgba[bg];` +
      `[1:v]fps=${VIDEO_FPS},scale=${SPLIT_DESK.w}:${SPLIT_DESK.h}:flags=lanczos:force_original_aspect_ratio=increase,crop=${SPLIT_DESK.w}:${SPLIT_DESK.h}:(in_w-${SPLIT_DESK.w})/2:0,format=rgba[d_raw];` +
      `[2:v]format=gray[dm];[d_raw][dm]alphamerge[d_vid];` +
      `[3:v]fps=${VIDEO_FPS},scale=${SPLIT_MOB.w}:${SPLIT_MOB.h}:flags=lanczos:force_original_aspect_ratio=increase,crop=${SPLIT_MOB.w}:${SPLIT_MOB.h}:(in_w-${SPLIT_MOB.w})/2:0,format=rgba[m_raw];` +
      `[4:v]format=gray[mm];[m_raw][mm]alphamerge[m_vid];` +
      `[5:v]fps=${VIDEO_FPS},format=rgba[badge];` +
      `[bg][d_vid]overlay=x=${SPLIT_DESK.x}:y=${SPLIT_DESK.y}:shortest=1[t1];` +
      `[t1][m_vid]overlay=x=${SPLIT_MOB.x}:y=${SPLIT_MOB.y}:shortest=1[t2];` +
      // Floating Host Owner Corner Badge with gentle breathing vertical hover motion!
      `[t2][badge]overlay=x=86:y='884+5*sin(1.9*t)':shortest=1[t3];`;

    let lastLabel = 't3';

    // Scene 01: Smooth Host Intro Card gliding in 0.0s -> 3.05s ("नमस्ते! ट्रेन्ड वेयर नेपालमा स्वागत छ।") and exiting gracefully!
    if (sceneIdx === 0) {
      const introCard = path.join(RENDER_DIR, 'host_intro_card.png');
      await buildHostIntroCardPng(introCard);
      inputs.push('-loop', '1', '-t', clipDur.toFixed(3), '-i', introCard);
      const introIn = easeOutSlideExpr(0.05, 2000, 280, 0.48);
      const introOut = easeOutSlideExpr(2.75, 280, -1500, 0.48);
      fc +=
        `[6:v]fps=${VIDEO_FPS},format=rgba[intro];` +
        `[${lastLabel}][intro]overlay=x='if(lt(t,2.75),${introIn},${introOut})':y=260:enable='between(t,0,3.25)':shortest=1[t4];`;
      lastLabel = 't4';
    }

    // Scene 07: Warm Happy Shopping Studio Outro gliding in smoothly on final "ट्रेन्ड वेयर नेपालमा खुसी सपिङ!" line!
    if (sceneIdx === 6) {
      const outroCard = path.join(RENDER_DIR, 'host_outro_card.png');
      await buildOutroCardPng(outroCard);
      inputs.push('-loop', '1', '-t', clipDur.toFixed(3), '-i', outroCard);
      const outroRelStart = Math.max(1, clipDur - 4.15);
      const outroX = easeOutSlideExpr(outroRelStart, 1980, 300, 0.58);
      fc +=
        `[6:v]fps=${VIDEO_FPS},format=rgba[outro];` +
        `[${lastLabel}][outro]overlay=x='${outroX}':y=270:enable='gte(t,${outroRelStart.toFixed(2)})':shortest=1[t4];`;
      lastLabel = 't4';
    }

    fc += `[${lastLabel}]${progDraw},format=yuv420p[vout]`;

    execFileSync(
      'ffmpeg',
      [
        '-y', '-loglevel', 'error',
        ...inputs,
        '-filter_complex', fc,
        '-map', '[vout]',
        '-vsync', 'cfr',
        '-r', String(VIDEO_FPS),
        '-t', clipDur.toFixed(3),
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '18',
        '-pix_fmt', 'yuv420p',
        '-an',
        sceneOut
      ],
      { stdio: 'pipe' }
    );
  } else if (scene.layout === 'manager_spotlight') {
    // SOLO MANAGER ORDERS HUB SPOTLIGHT LAYOUT (Scene 05)
    const mgrClip = path.join(CLIPS_DIR, `${scene.id}_manager.mp4`);
    const hostBadge = path.join(ASSETS_DIR, 'host_corner_badge.png');

    const inputs: string[] = [
      '-loop', '1', '-t', clipDur.toFixed(3), '-i', bgPath,
      '-i', mgrClip,
      '-loop', '1', '-t', clipDur.toFixed(3), '-i', mgrMask,
      '-loop', '1', '-t', clipDur.toFixed(3), '-i', hostBadge
    ];

    const fc =
      `[0:v]fps=${VIDEO_FPS},format=rgba[bg];` +
      `[1:v]fps=${VIDEO_FPS},scale=${MGR_SPOT.w}:${MGR_SPOT.h}:flags=lanczos:force_original_aspect_ratio=increase,crop=${MGR_SPOT.w}:${MGR_SPOT.h}:(in_w-${MGR_SPOT.w})/2:0,format=rgba[m_raw];` +
      `[2:v]format=gray[mm];[m_raw][mm]alphamerge[m_vid];` +
      `[3:v]fps=${VIDEO_FPS},format=rgba[badge];` +
      `[bg][m_vid]overlay=x=${MGR_SPOT.x}:y=${MGR_SPOT.y}:shortest=1[t1];` +
      `[t1][badge]overlay=x=46:y='890+5*sin(1.9*t)':shortest=1[t2];` +
      `[t2]${progDraw},format=yuv420p[vout]`;

    execFileSync(
      'ffmpeg',
      [
        '-y', '-loglevel', 'error',
        ...inputs,
        '-filter_complex', fc,
        '-map', '[vout]',
        '-vsync', 'cfr',
        '-r', String(VIDEO_FPS),
        '-t', clipDur.toFixed(3),
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '18',
        '-pix_fmt', 'yuv420p',
        '-an',
        sceneOut
      ],
      { stdio: 'pipe' }
    );
  } else {
    // MOBILE SPOTLIGHT LAYOUT (Scene 04 Checkout) — Enlarged Phone + 3 Kinetic Slide-In Feature Cards + COD Shield & Parcel Box!
    const mobClip = path.join(CLIPS_DIR, `${scene.id}_mobile.mp4`);
    const hostBadge = path.join(ASSETS_DIR, 'host_corner_badge.png');
    const codShield = path.join(ASSETS_DIR, 'cod_shield.png');
    const parcelBox = path.join(ASSETS_DIR, 'parcel_box.png');

    const cards = scene.spotlightCards || [];
    const cardPngs: string[] = [];
    for (let c = 0; c < cards.length; c++) {
      const cp = path.join(RENDER_DIR, `${scene.id}_card_${c}.png`);
      await buildFrostedFeatureCardPng(cards[c].tag, cards[c].title, cards[c].subtitle, cp);
      cardPngs.push(cp);
    }

    const inputs: string[] = [
      '-loop', '1', '-t', clipDur.toFixed(3), '-i', bgPath,
      '-i', mobClip,
      '-loop', '1', '-t', clipDur.toFixed(3), '-i', spotMask,
      '-loop', '1', '-t', clipDur.toFixed(3), '-i', hostBadge,
      '-loop', '1', '-t', clipDur.toFixed(3), '-i', codShield,
      '-loop', '1', '-t', clipDur.toFixed(3), '-i', parcelBox
    ];
    for (const cp of cardPngs) {
      inputs.push('-loop', '1', '-t', clipDur.toFixed(3), '-i', cp);
    }

    let fc =
      `[0:v]fps=${VIDEO_FPS},format=rgba[bg];` +
      `[1:v]fps=${VIDEO_FPS},scale=${SPOT_MOB.w}:${SPOT_MOB.h}:flags=lanczos:force_original_aspect_ratio=increase,crop=${SPOT_MOB.w}:${SPOT_MOB.h}:(in_w-${SPOT_MOB.w})/2:0,format=rgba[m_raw];` +
      `[2:v]format=gray[mm];[m_raw][mm]alphamerge[m_vid];` +
      `[3:v]fps=${VIDEO_FPS},format=rgba[badge];` +
      `[4:v]fps=${VIDEO_FPS},format=rgba[shield];` +
      `[5:v]fps=${VIDEO_FPS},format=rgba[parcel];` +
      `[bg][m_vid]overlay=x=${SPOT_MOB.x}:y=${SPOT_MOB.y}:shortest=1[s0];` +
      `[s0][badge]overlay=x=46:y='890+5*sin(1.9*t)':shortest=1[s1];`;

    let last = 's1';
    for (let c = 0; c < cards.length; c++) {
      const inIdx = 6 + c;
      const targetY = 304 + c * 172;
      const slideX = easeOutSlideExpr(cards[c].showFromRelSec, 1960, 820, 0.58);
      const next = `sc_${c}`;
      fc +=
        `[${inIdx}:v]fps=${VIDEO_FPS},format=rgba[c_${c}];` +
        `[${last}][c_${c}]overlay=x='${slideX}':y=${targetY}:enable='gte(t,${cards[c].showFromRelSec.toFixed(2)})':shortest=1[${next}];`;
      last = next;
    }

    // COD Shield glides in as address/total is verified (t=10.2s rel), Parcel Box bounces in on Confirm Order #209 (t=14.0s rel)!
    const shY = easeOutSlideExpr(10.2, 1140, 824, 0.55);
    const prY = easeOutSlideExpr(14.0, 1140, 814, 0.58);
    fc +=
      `[${last}][shield]overlay=x=1310:y='${shY}+5*sin(2.1*t)':enable='gte(t,10.2)':shortest=1[st1];` +
      `[st1][parcel]overlay=x=1565:y='${prY}+6*sin(2.4*t+1)':enable='gte(t,14.0)':shortest=1[st_end];`;
    last = 'st_end';

    fc += `[${last}]${progDraw},format=yuv420p[vout]`;

    execFileSync(
      'ffmpeg',
      [
        '-y', '-loglevel', 'error',
        ...inputs,
        '-filter_complex', fc,
        '-map', '[vout]',
        '-vsync', 'cfr',
        '-r', String(VIDEO_FPS),
        '-t', clipDur.toFixed(3),
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '18',
        '-pix_fmt', 'yuv420p',
        '-an',
        sceneOut
      ],
      { stdio: 'pipe' }
    );
  }

  console.log(`[v5-comp] Rendered 1080p60 scene ${scene.id} (${clipDur.toFixed(2)}s)`);
}

function buildVoicePriorityAudioMix(outM4a: string): void {
  const voiceWav = path.join(SFX_DIR, 'voice_master.wav');
  const bgmWav = path.join(SFX_DIR, 'bgm_bed.wav');
  const sfxEventsPath = path.join(TMP_ROOT, 'sfx_events.json');
  const sfxEvents: SfxEvent[] = fs.existsSync(sfxEventsPath) ? JSON.parse(fs.readFileSync(sfxEventsPath, 'utf8')) : [];

  // Deduplicate ultra-close SFX (< 0.22s apart) so clicks never clutter or overwhelm the narrator
  const filtered: SfxEvent[] = [];
  for (const ev of sfxEvents) {
    if (ev.tSec < 0.3 || ev.tSec > TOTAL_VIDEO_DUR_SEC - 0.5) continue;
    const prev = filtered[filtered.length - 1];
    if (prev && ev.kind !== 'order_chime' && ev.kind !== 'heart' && ev.tSec - prev.tSec < 0.24) continue;
    filtered.push(ev);
  }

  // Ensure the real shop Order Confirmation Chime fires cleanly on Scene 04 Confirm Order even if click logged slightly early
  if (!filtered.some((e) => e.kind === 'order_chime')) {
    filtered.push({ tSec: 77.6, kind: 'order_chime', sceneId: '04_customer_places_order' });
  }
  filtered.sort((a, b) => a.tSec - b.tSec);

  const sfxTrackWav = path.join(RENDER_DIR, 'sfx_master.wav');
  if (filtered.length > 0) {
    // Build clean SFX timeline in batches of <= 35 inputs so filter_complex stays fast and crisp
    const batchWavs: string[] = [];
    for (let i = 0; i < filtered.length; i += 32) {
      const slice = filtered.slice(i, i + 32);
      const bOut = path.join(RENDER_DIR, `sfx_b_${i}.wav`);
      const inputs: string[] = [];
      const filters: string[] = [];
      const labels: string[] = [];
      slice.forEach((ev, idx) => {
        const fileMap: Record<string, string> = {
          tap: 'tap.wav',
          swoosh: 'swoosh.wav',
          swipe: 'swipe.wav',
          heart: 'heart.wav',
          order_chime: 'order_chime.wav'
        };
        inputs.push('-i', path.join(SFX_DIR, fileMap[ev.kind] || 'tap.wav'));
        const ms = Math.max(0, Math.round(ev.tSec * 1000));
        const vol = ev.kind === 'order_chime' ? 0.55 : ev.kind === 'heart' ? 0.42 : 0.32;
        filters.push(`[${idx}:a]volume=${vol},adelay=${ms}|${ms}[a${idx}]`);
        labels.push(`[a${idx}]`);
      });
      filters.push(`${labels.join('')}amix=inputs=${slice.length}:duration=longest:normalize=0,apad=whole_dur=${TOTAL_VIDEO_DUR_SEC.toFixed(3)}[out]`);
      execFileSync(
        'ffmpeg',
        ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', filters.join(';'), '-map', '[out]', '-ar', '48000', '-ac', '2', '-t', TOTAL_VIDEO_DUR_SEC.toFixed(3), bOut],
        { stdio: 'pipe' }
      );
      batchWavs.push(bOut);
    }

    if (batchWavs.length === 1) {
      fs.copyFileSync(batchWavs[0], sfxTrackWav);
    } else {
      const bIn = batchWavs.flatMap((p) => ['-i', p]);
      const bLbl = batchWavs.map((_, i) => `[${i}:a]`).join('');
      execFileSync(
        'ffmpeg',
        ['-y', '-loglevel', 'error', ...bIn, '-filter_complex', `${bLbl}amix=inputs=${batchWavs.length}:duration=longest:normalize=0[out]`, '-map', '[out]', '-ar', '48000', '-ac', '2', '-t', TOTAL_VIDEO_DUR_SEC.toFixed(3), sfxTrackWav],
        { stdio: 'pipe' }
      );
    }
    console.log(`[v5-audio] Built synced SFX track (${filtered.length} events)`);
  } else {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', TOTAL_VIDEO_DUR_SEC.toFixed(3), sfxTrackWav], { stdio: 'pipe' });
  }

  // VOICE-PRIORITY MASTER MIX:
  // Sidechain-compress BGM + subtle SFX keyed directly by voice_master.wav so the explainer's voice is ALWAYS 100% crisp & dominant!
  const fc =
    `[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asplit=3[v_main][v_sc1][v_sc2];` +
    `[1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume=0.20[bgm_raw];` +
    `[bgm_raw][v_sc1]sidechaincompress=threshold=0.02:ratio=7:attack=12:release=280[bgm_duck];` +
    `[2:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume=0.80[sfx_raw];` +
    `[sfx_raw][v_sc2]sidechaincompress=threshold=0.03:ratio=3.5:attack=8:release=160[sfx_duck];` +
    `[v_main][bgm_duck][sfx_duck]amix=inputs=3:duration=first:normalize=0,alimiter=limit=0.95[aout]`;

  execFileSync(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-i', voiceWav,
      '-i', bgmWav,
      '-i', sfxTrackWav,
      '-filter_complex', fc,
      '-map', '[aout]',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-ar', '48000',
      '-t', TOTAL_VIDEO_DUR_SEC.toFixed(3),
      outM4a
    ],
    { stdio: 'pipe' }
  );
  console.log('[v5-audio] Mastered voice-priority sidechain-ducked audio mix!');
}

async function build1080pPoster(): Promise<void> {
  const deskImg = path.join(SHOTS_DIR, 'poster_desktop.jpg');
  const mobImg = path.join(SHOTS_DIR, 'poster_mobile.jpg');
  if (!fs.existsSync(deskImg)) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '2.0', '-i', path.join(CLIPS_DIR, '02_storefront_search_grid_desktop.mp4'), '-vframes', '1', deskImg]);
  }
  if (!fs.existsSync(mobImg)) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '2.0', '-i', path.join(CLIPS_DIR, '02_storefront_search_grid_mobile.mp4'), '-vframes', '1', mobImg]);
  }

  const dRect = { x: 76, y: 242, w: 1020, h: 574 };
  const mRect = { x: 1170, y: 158, w: 344, h: 744 };

  const roundBuf = async (src: string, w: number, h: number, r: number) => {
    const mask = Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg"><rect width="${w}" height="${h}" rx="${r}" ry="${r}" fill="white"/></svg>`);
    return sharp(src).resize(w, h, { fit: 'cover', position: 'top' }).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
  };

  const [dBuf, mBuf, hostSmall, shieldSmall] = await Promise.all([
    roundBuf(deskImg, dRect.w, dRect.h, 16),
    roundBuf(mobImg, mRect.w, mRect.h, 28),
    sharp(path.join(ASSETS_DIR, 'host_hero.png')).resize(420, 420, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer(),
    sharp(path.join(ASSETS_DIR, 'cod_shield.png')).resize(150, 150, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()
  ]);

  const titleSvg = Buffer.from(
    `<svg width="${VIDEO_W}" height="${VIDEO_H}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <filter id="psh" x="-15%" y="-15%" width="130%" height="130%"><feGaussianBlur stdDeviation="20"/></filter>
      </defs>
      <text x="76" y="102" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="22" font-weight="700" fill="#34d399" letter-spacing="3">COMPLETE LIVE CUSTOMER WALKTHROUGH · 1080P 60FPS</text>
      <text x="76" y="168" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="54" font-weight="800" fill="#ffffff">Homepage to Order Confirmation</text>
      <rect x="${dRect.x - 8}" y="${dRect.y - 36}" width="${dRect.w + 16}" height="${dRect.h + 44}" rx="18" fill="rgba(0,0,0,0.55)" filter="url(#psh)"/>
      <rect x="${dRect.x - 8}" y="${dRect.y - 36}" width="${dRect.w + 16}" height="${dRect.h + 44}" rx="18" fill="#101a27" stroke="rgba(52,211,153,0.38)" stroke-width="2"/>
      <circle cx="${dRect.x + 14}" cy="${dRect.y - 18}" r="5" fill="#ef4444"/>
      <circle cx="${dRect.x + 32}" cy="${dRect.y - 18}" r="5" fill="#f59e0b"/>
      <circle cx="${dRect.x + 50}" cy="${dRect.y - 18}" r="5" fill="#10b981"/>
      <rect x="${mRect.x - 10}" y="${mRect.y - 10}" width="${mRect.w + 20}" height="${mRect.h + 20}" rx="38" fill="rgba(0,0,0,0.55)" filter="url(#psh)"/>
      <rect x="${mRect.x - 10}" y="${mRect.y - 10}" width="${mRect.w + 20}" height="${mRect.h + 20}" rx="38" fill="#0f1824" stroke="rgba(251,191,36,0.42)" stroke-width="2"/>
    </svg>`
  );

  await sharp(path.join(ASSETS_DIR, 'studio_bg_1080p.png'))
    .composite([
      { input: path.join(ASSETS_DIR, 'dhaka_overlay_1080p.png'), left: 0, top: 0 },
      { input: titleSvg, left: 0, top: 0 },
      { input: dBuf, left: dRect.x, top: dRect.y },
      { input: mBuf, left: mRect.x, top: mRect.y },
      { input: hostSmall, left: 1510, top: 590 },
      { input: shieldSmall, left: 1680, top: 150 }
    ])
    .jpeg({ quality: 88, mozjpeg: true })
    .toFile(path.join(OUT_DIR, 'customer-guide-poster.jpg'));
  console.log('[v5-comp] Generated crisp 1080p public/guide/customer-guide-poster.jpg');
}

async function run(): Promise<void> {
  fs.mkdirSync(RENDER_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const fromArg = process.argv.find((a) => a.startsWith('--from='));
  const toArg = process.argv.find((a) => a.startsWith('--to='));
  const stitchOnly = process.argv.includes('--stitch');
  const stitchVideoOnly = process.argv.includes('--stitch-video');
  const muxOnly = process.argv.includes('--mux');

  if (!stitchOnly && !stitchVideoOnly && !muxOnly) {
    const startScene = fromArg ? Math.max(0, Number(fromArg.split('=')[1])) : 0;
    const endScene = toArg ? Math.min(SCENES_V5.length - 1, Number(toArg.split('=')[1])) : SCENES_V5.length - 1;
    for (let i = startScene; i <= endScene; i++) {
      await renderScene1080p60(SCENES_V5[i], i);
    }
    if (fromArg || toArg) return;
  }

  const stitchedVideo = path.join(RENDER_DIR, 'stitched_1080p60.mp4');

  if (!muxOnly) {
    await build1080pPoster();

    // Stitch all 7 1080p60 scenes with smooth 60fps xfade transitions!
    const sceneFiles = SCENES_V5.map((s) => path.join(RENDER_DIR, `${s.id}_1080p60.mp4`));
    const clipDurs = SCENES_V5.map((s, idx) => (idx === SCENES_V5.length - 1 ? s.endSec - s.startSec : s.endSec - s.startSec + XFADE_SEC));

    const vInputs = sceneFiles.flatMap((p) => ['-i', p]);
    const transitions = ['smoothleft', 'fade', 'smoothleft', 'fade', 'smoothleft', 'fade'];
    const xParts: string[] = [];
    let prev = '0:v';
    let offset = 0;
    for (let i = 1; i < sceneFiles.length; i++) {
      offset += clipDurs[i - 1] - XFADE_SEC;
      const out = i === sceneFiles.length - 1 ? 'vout' : `vx${i}`;
      const tr = transitions[(i - 1) % transitions.length];
      xParts.push(`[${prev}][${i}:v]xfade=transition=${tr}:duration=${XFADE_SEC}:offset=${offset.toFixed(3)}[${out}]`);
      prev = out;
    }

    console.log('[v5-comp] Crossfading all 7 1080p60 studio scenes...');
    execFileSync(
      'ffmpeg',
      [
        '-y', '-loglevel', 'error',
        ...vInputs,
        '-filter_complex', xParts.join(';'),
        '-map', '[vout]',
        '-c:v', 'libx264',
        '-profile:v', 'high',
        '-level', '4.2',
        '-preset', 'veryfast',
        '-crf', '23',
        '-maxrate', '920k',
        '-bufsize', '1840k',
        '-g', '120',
        '-keyint_min', '60',
        '-bf', '2',
        '-vsync', 'cfr',
        '-r', String(VIDEO_FPS),
        '-pix_fmt', 'yuv420p',
        stitchedVideo
      ],
      { stdio: 'pipe' }
    );
    console.log('[v5-comp] Stitched 1080p60 video complete!');
    if (stitchVideoOnly) return;
  }

  if (!fs.existsSync(path.join(OUT_DIR, 'customer-guide-poster.jpg'))) {
    await build1080pPoster();
  }

  const audioM4a = path.join(RENDER_DIR, 'voice_priority_mix.m4a');
  buildVoicePriorityAudioMix(audioM4a);

  const finalMp4 = path.join(OUT_DIR, 'customer-guide.mp4');
  execFileSync(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-i', stitchedVideo,
      '-i', audioM4a,
      '-map', '0:v:0',
      '-map', '1:a:0',
      '-c:v', 'copy',
      '-c:a', 'copy',
      '-movflags', '+faststart',
      '-shortest',
      finalMp4
    ],
    { stdio: 'pipe' }
  );

  const probe = execFileSync(
    'ffprobe',
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate', '-show_entries', 'format=duration,size', '-of', 'default=noprint_wrappers=1', finalMp4],
    { encoding: 'utf8' }
  ).trim();
  const sizeMb = (fs.statSync(finalMp4).size / (1024 * 1024)).toFixed(2);
  console.log(`[v5-comp] SUCCESS! public/guide/customer-guide.mp4 (${sizeMb} MB)\n${probe}`);
}

run().catch((err) => {
  console.error('[v5-comp] Fatal error:', err);
  process.exit(1);
});
