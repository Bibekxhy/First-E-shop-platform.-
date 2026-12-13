/**
 * Composites all 14 LIVE recorded interactive browser video clips into sleek
 * 16:9 HD device bezels (Desktop + Mobile), crossfades all scenes smoothly,
 * muxes the preserved Nepali narration + soft ambient audio track, and writes:
 *   - public/guide/customer-guide.mp4
 *   - public/guide/customer-guide-poster.jpg
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { GUIDE_SCENES, type GuideSceneSpec } from './storyboard.ts';
import { SCENE_CLIP_DURATIONS } from './record_live_clips.ts';

const CLIPS_DIR = path.resolve(process.cwd(), '.guide_tmp/clips');
const SHOTS_DIR = path.resolve(process.cwd(), '.guide_tmp/shots');
const AUDIO_PATH = path.resolve(process.cwd(), '.guide_tmp/audio/master_audio.m4a');
const RENDER_DIR = path.resolve(process.cwd(), '.guide_tmp/render_live');
const OUT_DIR = path.resolve(process.cwd(), 'public/guide');

const W = 1280;
const H = 720;
const FPS = 30;
const FADE_SEC = 0.35;

interface FrameRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const SCENE_VIDEO_MAP: Record<string, { primary: string; secondary?: string }> = {
  '01a_welcome': { primary: 'welcome_desktop', secondary: 'welcome_mobile' },
  '01b_auth': { primary: 'auth_login_mobile', secondary: 'auth_register_mobile' },
  '02a_home': { primary: 'home_desktop', secondary: 'home_mobile' },
  '02b_search_categories': { primary: 'filters_desktop', secondary: 'search_cat_mobile' },
  '03a_product_zoom': { primary: 'product_card_mobile', secondary: 'product_zoom_mobile' },
  '03b_combo_sizes': { primary: 'combo_desktop', secondary: 'size_guide_mobile' },
  '04a_order_modal': { primary: 'order_modal_mobile' },
  '04b_order_placed': { primary: 'order_placed_desktop', secondary: 'order_placed_mobile' },
  '05a_manager_flow': { primary: 'manager_flow_desktop' },
  '06a_my_orders': { primary: 'my_orders_desktop', secondary: 'my_orders_progress_mobile' },
  '06b_tracking_review': { primary: 'my_orders_tracking_mobile', secondary: 'my_orders_completed_mobile' },
  '07a_ai_assistant': { primary: 'ai_chat_mobile' },
  '07b_menu_tools': { primary: 'menu_drawer_desktop', secondary: 'menu_drawer_mobile' },
  '07c_closing': { primary: 'closing_desktop', secondary: 'closing_mobile' }
};

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function createRoundedMaskPng(outPath: string, w: number, h: number, radius: number): Promise<void> {
  const svg = Buffer.from(
    `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <rect width="${w}" height="${h}" fill="black"/>
      <rect x="0" y="0" width="${w}" height="${h}" rx="${radius}" ry="${radius}" fill="white"/>
    </svg>`
  );
  await sharp(svg).png().toFile(outPath);
}

async function roundClipImage(imgPath: string, targetW: number, targetH: number, radius: number): Promise<Buffer> {
  const mask = Buffer.from(
    `<svg width="${targetW}" height="${targetH}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${targetW}" height="${targetH}" rx="${radius}" ry="${radius}" fill="white"/>
    </svg>`
  );
  return sharp(imgPath)
    .resize(targetW, targetH, { fit: 'cover', position: 'top' })
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer();
}

function buildBackdropSvg(
  scene: GuideSceneSpec,
  frames: Array<{ kind: 'desktop' | 'phone'; rect: FrameRect }>,
  showArrowBetween?: { x: number; y: number }
): Buffer {
  const frameDefs = frames
    .map((f) => {
      const pad = f.kind === 'phone' ? 8 : 6;
      const topBar = f.kind === 'desktop' ? 22 : 0;
      const rx = f.kind === 'phone' ? 28 : 14;
      const bx = f.rect.x - pad;
      const by = f.rect.y - pad - topBar;
      const bw = f.rect.w + pad * 2;
      const bh = f.rect.h + pad * 2 + topBar;

      const chrome =
        f.kind === 'desktop'
          ? `
            <circle cx="${bx + 15}" cy="${by + 13}" r="4" fill="#ef4444" opacity="0.85"/>
            <circle cx="${bx + 29}" cy="${by + 13}" r="4" fill="#f59e0b" opacity="0.85"/>
            <circle cx="${bx + 43}" cy="${by + 13}" r="4" fill="#10b981" opacity="0.85"/>
            <rect x="${bx + 68}" y="${by + 6}" width="${Math.min(260, bw - 120)}" height="13" rx="6" fill="rgba(255,255,255,0.08)"/>
          `
          : `
            <rect x="${bx + bw / 2 - 28}" y="${by + 4}" width="56" height="4" rx="2" fill="rgba(255,255,255,0.2)"/>
          `;

      return `
        <rect x="${bx + 4}" y="${by + 10}" width="${bw}" height="${bh}" rx="${rx}" fill="rgba(0,0,0,0.45)" filter="url(#shadow)"/>
        <rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="${rx}" fill="#17202e" stroke="rgba(255,255,255,0.16)" stroke-width="1.5"/>
        ${chrome}
      `;
    })
    .join('\n');

  const arrowSvg = showArrowBetween
    ? `
      <g transform="translate(${showArrowBetween.x}, ${showArrowBetween.y})">
        <circle cx="0" cy="0" r="22" fill="rgba(16,185,129,0.16)" stroke="rgba(16,185,129,0.55)" stroke-width="1.5"/>
        <path d="M -8 0 L 7 0 M 2 -6 L 8 0 L 2 6" fill="none" stroke="#34d399" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
      </g>
    `
    : '';

  const wrapTwoLines = (text: string): [string, string] => {
    if (text.includes('·')) {
      const idx = text.indexOf('·');
      return [text.slice(0, idx).trim(), text.slice(idx + 1).trim()];
    }
    if (text.length <= 22) return [text, ''];
    const mid = text.lastIndexOf(' ', 22);
    if (mid > 0) return [text.slice(0, mid).trim(), text.slice(mid + 1).trim()];
    return [text, ''];
  };

  const [line1, line2] = wrapTwoLines(scene.label);
  const sideCallout =
    scene.layout === 'mobile-focus'
      ? `
        <g transform="translate(72, 232)">
          <rect x="0" y="0" width="320" height="2" fill="url(#accentLine)"/>
          <text x="0" y="42" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="14" font-weight="700" fill="#34d399" letter-spacing="1.6">CHAPTER ${escapeXml(scene.chapterIndex)}</text>
          <text x="0" y="82" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="30" font-weight="800" fill="#ffffff">${escapeXml(line1)}</text>
          ${line2 ? `<text x="0" y="118" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="24" font-weight="600" fill="#e2e8f0">${escapeXml(line2)}</text>` : ''}
          <text x="0" y="${line2 ? 156 : 122}" font-family="Noto Sans Devanagari, sans-serif" font-size="19" font-weight="600" fill="#94a3b8">${escapeXml(scene.labelNe)}</text>
        </g>
      `
      : '';

  const svg = `
    <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#0b111b"/>
          <stop offset="55%" stop-color="#111a28"/>
          <stop offset="100%" stop-color="#0a1618"/>
        </linearGradient>
        <radialGradient id="glow1" cx="20%" cy="18%" r="45%">
          <stop offset="0%" stop-color="rgba(16,185,129,0.14)"/>
          <stop offset="100%" stop-color="rgba(16,185,129,0)"/>
        </radialGradient>
        <radialGradient id="glow2" cx="85%" cy="80%" r="45%">
          <stop offset="0%" stop-color="rgba(20,184,166,0.12)"/>
          <stop offset="100%" stop-color="rgba(20,184,166,0)"/>
        </radialGradient>
        <linearGradient id="accentLine" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#10b981"/>
          <stop offset="100%" stop-color="rgba(16,185,129,0)"/>
        </linearGradient>
        <filter id="shadow" x="-10%" y="-10%" width="125%" height="125%">
          <feGaussianBlur stdDeviation="14"/>
        </filter>
      </defs>

      <rect width="${W}" height="${H}" fill="url(#bg)"/>
      <rect width="${W}" height="${H}" fill="url(#glow1)"/>
      <rect width="${W}" height="${H}" fill="url(#glow2)"/>

      <!-- Quiet Minimal Header Bar -->
      <line x1="36" y1="46" x2="${W - 36}" y2="46" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
      <text x="36" y="31" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="14" font-weight="700" fill="#34d399">${escapeXml(scene.chapterIndex)}</text>
      <text x="64" y="31" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="14" font-weight="600" fill="#f1f5f9">${escapeXml(scene.label)}</text>
      <text x="${W - 36}" y="31" text-anchor="end" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="13" font-weight="500" fill="#94a3b8">Trend Ware Nepal · Live Guide</text>

      ${sideCallout}
      ${frameDefs}
      ${arrowSvg}
    </svg>
  `;
  return Buffer.from(svg);
}

async function createPosterThumbnail(): Promise<void> {
  const deskImg = path.join(SHOTS_DIR, 'home_desktop.png');
  const mobImg = path.join(SHOTS_DIR, 'home_mobile.png');
  if (!fs.existsSync(deskImg) || !fs.existsSync(mobImg)) return;

  const deskRect: FrameRect = { x: 46, y: 152, w: 784, h: 441 };
  const mobRect: FrameRect = { x: 896, y: 82, w: 266, h: 576 };

  const deskBuf = await roundClipImage(deskImg, deskRect.w, deskRect.h, 10);
  const mobBuf = await roundClipImage(mobImg, mobRect.w, mobRect.h, 22);

  const svg = Buffer.from(`
    <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="pbg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#09111b"/>
          <stop offset="55%" stop-color="#0f1d2b"/>
          <stop offset="100%" stop-color="#0a201d"/>
        </linearGradient>
        <filter id="pshadow" x="-10%" y="-10%" width="125%" height="125%">
          <feGaussianBlur stdDeviation="16"/>
        </filter>
      </defs>
      <rect width="${W}" height="${H}" fill="url(#pbg)"/>
      <text x="48" y="64" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="14" font-weight="700" fill="#34d399" letter-spacing="2">CUSTOMER SHOPPING GUIDE · नेपाली</text>
      <text x="48" y="108" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="36" font-weight="800" fill="#ffffff">How to Shop on Trend Ware Nepal</text>
      <rect x="${deskRect.x - 4}" y="${deskRect.y - 18}" width="${deskRect.w + 12}" height="${deskRect.h + 30}" rx="14" fill="rgba(0,0,0,0.45)" filter="url(#pshadow)"/>
      <rect x="${deskRect.x - 6}" y="${deskRect.y - 26}" width="${deskRect.w + 12}" height="${deskRect.h + 32}" rx="14" fill="#182231" stroke="rgba(255,255,255,0.18)" stroke-width="1.5"/>
      <circle cx="${deskRect.x + 10}" cy="${deskRect.y - 13}" r="4" fill="#ef4444"/>
      <circle cx="${deskRect.x + 24}" cy="${deskRect.y - 13}" r="4" fill="#f59e0b"/>
      <circle cx="${deskRect.x + 38}" cy="${deskRect.y - 13}" r="4" fill="#10b981"/>
      <rect x="${mobRect.x - 6}" y="${mobRect.y - 4}" width="${mobRect.w + 16}" height="${mobRect.h + 20}" rx="28" fill="rgba(0,0,0,0.45)" filter="url(#pshadow)"/>
      <rect x="${mobRect.x - 8}" y="${mobRect.y - 8}" width="${mobRect.w + 16}" height="${mobRect.h + 16}" rx="28" fill="#182231" stroke="rgba(255,255,255,0.2)" stroke-width="1.5"/>
    </svg>
  `);

  await sharp(svg)
    .composite([
      { input: deskBuf, left: deskRect.x, top: deskRect.y },
      { input: mobBuf, left: mobRect.x, top: mobRect.y }
    ])
    .jpeg({ quality: 90, mozjpeg: true })
    .toFile(path.join(OUT_DIR, 'customer-guide-poster.jpg'));
  console.log('[assemble-live] Updated public/guide/customer-guide-poster.jpg');
}

async function renderCompositeScene(scene: GuideSceneSpec, clipDur: number, outMp4: string): Promise<void> {
  const map = SCENE_VIDEO_MAP[scene.id];
  if (!map) throw new Error(`Missing clip map for scene ${scene.id}`);
  const primaryClip = path.join(CLIPS_DIR, `${map.primary}.mp4`);
  const secondaryClip = map.secondary ? path.join(CLIPS_DIR, `${map.secondary}.mp4`) : null;
  if (!fs.existsSync(primaryClip)) throw new Error(`Missing recorded clip: ${primaryClip}`);

  const frames: Array<{ kind: 'desktop' | 'phone'; rect: FrameRect; radius: number }> = [];
  let arrowPt: { x: number; y: number } | undefined;

  if (scene.layout === 'split-desktop-mobile' && secondaryClip && fs.existsSync(secondaryClip)) {
    frames.push({ kind: 'desktop', rect: { x: 46, y: 124, w: 832, h: 468 }, radius: 8 });
    frames.push({ kind: 'phone', rect: { x: 944, y: 74, w: 274, h: 592 }, radius: 22 });
  } else if (scene.layout === 'dual-mobile' && secondaryClip && fs.existsSync(secondaryClip)) {
    frames.push({ kind: 'phone', rect: { x: 294, y: 72, w: 276, h: 596 }, radius: 22 });
    frames.push({ kind: 'phone', rect: { x: 710, y: 72, w: 276, h: 596 }, radius: 22 });
    arrowPt = { x: 640, y: 370 };
  } else if (scene.layout === 'mobile-focus') {
    frames.push({ kind: 'phone', rect: { x: 610, y: 68, w: 280, h: 604 }, radius: 22 });
  } else {
    frames.push({ kind: 'desktop', rect: { x: 144, y: 98, w: 992, h: 558 }, radius: 8 });
  }

  const bgPath = path.join(RENDER_DIR, `${scene.id}_bg.png`);
  const backdropSvg = buildBackdropSvg(scene, frames, arrowPt);
  await sharp(backdropSvg).png().toFile(bgPath);

  const mask1Path = path.join(RENDER_DIR, `${scene.id}_m1.png`);
  await createRoundedMaskPng(mask1Path, frames[0].rect.w, frames[0].rect.h, frames[0].radius);

  const args: string[] = [
    '-y',
    '-loop', '1', '-t', clipDur.toFixed(3), '-i', bgPath,
    '-i', primaryClip,
    '-loop', '1', '-t', clipDur.toFixed(3), '-i', mask1Path
  ];

  let filterComplex = '';
  const r0 = frames[0].rect;

  if (frames.length === 2 && secondaryClip) {
    const r1 = frames[1].rect;
    const mask2Path = path.join(RENDER_DIR, `${scene.id}_m2.png`);
    await createRoundedMaskPng(mask2Path, r1.w, r1.h, frames[1].radius);
    args.push('-i', secondaryClip, '-loop', '1', '-t', clipDur.toFixed(3), '-i', mask2Path);

    filterComplex =
      `[0:v]fps=${FPS},format=rgba[bg];` +
      `[1:v]fps=${FPS},scale=${r0.w}:${r0.h}:force_original_aspect_ratio=increase,crop=${r0.w}:${r0.h}:(in_w-${r0.w})/2:0,format=rgba[v1raw];` +
      `[2:v]format=gray[m1];` +
      `[v1raw][m1]alphamerge[v1];` +
      `[3:v]fps=${FPS},scale=${r1.w}:${r1.h}:force_original_aspect_ratio=increase,crop=${r1.w}:${r1.h}:(in_w-${r1.w})/2:0,format=rgba[v2raw];` +
      `[4:v]format=gray[m2];` +
      `[v2raw][m2]alphamerge[v2];` +
      `[bg][v1]overlay=x=${r0.x}:y=${r0.y}:shortest=1[tmp];` +
      `[tmp][v2]overlay=x=${r1.x}:y=${r1.y}:shortest=1,format=yuv420p[vout]`;
  } else {
    filterComplex =
      `[0:v]fps=${FPS},format=rgba[bg];` +
      `[1:v]fps=${FPS},scale=${r0.w}:${r0.h}:force_original_aspect_ratio=increase,crop=${r0.w}:${r0.h}:(in_w-${r0.w})/2:0,format=rgba[v1raw];` +
      `[2:v]format=gray[m1];` +
      `[v1raw][m1]alphamerge[v1];` +
      `[bg][v1]overlay=x=${r0.x}:y=${r0.y}:shortest=1,format=yuv420p[vout]`;
  }

  execFileSync(
    'ffmpeg',
    [
      ...args,
      '-filter_complex', filterComplex,
      '-map', '[vout]',
      '-t', clipDur.toFixed(3),
      '-c:v', 'libx264',
      '-preset', 'fast',
      '-crf', '20',
      '-pix_fmt', 'yuv420p',
      '-an',
      outMp4
    ],
    { stdio: 'pipe' }
  );
  console.log(`[assemble-live] Composited live scene ${scene.id} (${clipDur.toFixed(2)}s)`);
}

async function run(): Promise<void> {
  fs.mkdirSync(RENDER_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  if (!fs.existsSync(AUDIO_PATH)) {
    throw new Error(`Missing preserved audio file: ${AUDIO_PATH}`);
  }

  await createPosterThumbnail();

  const clipMp4s: string[] = [];
  const clipDurs: number[] = [];

  const forceAll = process.argv.includes('--force');
  for (const scene of GUIDE_SCENES) {
    const dur = SCENE_CLIP_DURATIONS[scene.id as keyof typeof SCENE_CLIP_DURATIONS];
    const sceneOut = path.join(RENDER_DIR, `${scene.id}.mp4`);
    if (forceAll || !fs.existsSync(sceneOut) || fs.statSync(sceneOut).size < 10_000) {
      await renderCompositeScene(scene, dur, sceneOut);
    } else {
      console.log(`[assemble-live] Reusing cached composite ${scene.id}`);
    }
    clipMp4s.push(sceneOut);
    clipDurs.push(dur);
  }

  // Crossfade all 14 live scenes smoothly with 0.35s transitions
  const videoOnlyPath = path.join(RENDER_DIR, 'video_stitched_live.mp4');
  const vInputs: string[] = [];
  for (const p of clipMp4s) vInputs.push('-i', p);

  const filterParts: string[] = [];
  let prevLabel = '0:v';
  let accOffset = 0;
  for (let i = 1; i < clipMp4s.length; i++) {
    accOffset += clipDurs[i - 1] - FADE_SEC;
    const outLabel = i === clipMp4s.length - 1 ? 'vout' : `v${i}`;
    filterParts.push(
      `[${prevLabel}][${i}:v]xfade=transition=fade:duration=${FADE_SEC}:offset=${accOffset.toFixed(3)}[${outLabel}]`
    );
    prevLabel = outLabel;
  }

  console.log('[assemble-live] Crossfading all 14 live interactive scenes into HD video...');
  execFileSync(
    'ffmpeg',
    [
      '-y',
      ...vInputs,
      '-filter_complex', filterParts.join(';'),
      '-map', '[vout]',
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', '22',
      '-pix_fmt', 'yuv420p',
      '-r', String(FPS),
      videoOnlyPath
    ],
    { stdio: 'pipe' }
  );

  // Mux live HD video with preserved Nepali audio track (+faststart for instant web streaming)
  const finalMp4 = path.join(OUT_DIR, 'customer-guide.mp4');
  console.log('[assemble-live] Muxing live video + Nepali audio into public/guide/customer-guide.mp4...');
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i', videoOnlyPath,
      '-i', AUDIO_PATH,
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

  const finalDurStr = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', finalMp4],
    { encoding: 'utf8' }
  ).trim();
  const sizeMb = (fs.statSync(finalMp4).size / (1024 * 1024)).toFixed(2);
  console.log(`[assemble-live] SUCCESS! public/guide/customer-guide.mp4 (${Number(finalDurStr).toFixed(1)}s, ${sizeMb} MB)`);
}

run().catch((err) => {
  console.error('[assemble-live] Fatal error:', err);
  process.exit(1);
});
