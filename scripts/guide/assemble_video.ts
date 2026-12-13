/**
 * Assembles the final 16:9 HD Guide Video (public/guide/customer-guide.mp4),
 * poster thumbnail (public/guide/customer-guide-poster.jpg),
 * synchronized Nepali Devanagari & English WebVTT captions,
 * and updates src/data/guideVideo.ts with exact measured chapter timestamps.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { GUIDE_SCENES, type GuideSceneSpec } from './storyboard.ts';

const SHOTS_DIR = path.resolve(process.cwd(), '.guide_tmp/shots');
const AUDIO_DIR = path.resolve(process.cwd(), '.guide_tmp/audio');
const RENDER_DIR = path.resolve(process.cwd(), '.guide_tmp/render');
const OUT_DIR = path.resolve(process.cwd(), 'public/guide');

const W = 1280;
const H = 720;
const FPS = 30;
const FADE_SEC = 0.35;
const LEAD_SILENCE = 0.3;
const TAIL_SILENCE = 0.45;

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatVttTime(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  const adjMs = ms >= 1000 ? 999 : ms;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(adjMs).padStart(3, '0')}`;
}

async function roundClipImage(
  imgPath: string,
  targetW: number,
  targetH: number,
  radius: number
): Promise<Buffer> {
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

interface FrameRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ComposedSceneResult {
  imagePath: string;
  secondaryImagePath?: string;
  pointerPx?: { x: number; y: number };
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

  const sideCallout =
    scene.layout === 'mobile-focus'
      ? `
        <g transform="translate(88, 250)">
          <rect x="0" y="0" width="320" height="2" fill="url(#accentLine)"/>
          <text x="0" y="42" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="14" font-weight="700" fill="#34d399" letter-spacing="1.6">CHAPTER ${escapeXml(scene.chapterIndex)}</text>
          <text x="0" y="80" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="28" font-weight="700" fill="#ffffff">${escapeXml(scene.label)}</text>
          <text x="0" y="118" font-family="Noto Sans Devanagari, sans-serif" font-size="20" font-weight="600" fill="#cbd5e1">${escapeXml(scene.labelNe)}</text>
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
      <text x="${W - 36}" y="31" text-anchor="end" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="13" font-weight="500" fill="#94a3b8">Trend Ware Nepal · Guide</text>

      ${sideCallout}
      ${frameDefs}
      ${arrowSvg}
    </svg>
  `;
  return Buffer.from(svg);
}

async function composeSceneFrame(
  scene: GuideSceneSpec,
  pointers: Record<string, { x: number; y: number }>,
  outImagePath: string,
  overridePrimaryShot?: string
): Promise<{ pointerPx?: { x: number; y: number } }> {
  const primaryPath = path.join(SHOTS_DIR, `${overridePrimaryShot || scene.primaryShot}.png`);
  const secondaryPath = scene.secondaryShot ? path.join(SHOTS_DIR, `${scene.secondaryShot}.png`) : null;

  const frames: Array<{ kind: 'desktop' | 'phone'; rect: FrameRect }> = [];
  const composites: sharp.OverlayOptions[] = [];
  let primaryRect: FrameRect;
  let secondaryRect: FrameRect | null = null;
  let arrowPt: { x: number; y: number } | undefined;

  if (scene.layout === 'split-desktop-mobile' && secondaryPath && fs.existsSync(secondaryPath)) {
    primaryRect = { x: 46, y: 124, w: 832, h: 468 };
    secondaryRect = { x: 944, y: 74, w: 274, h: 592 };
    frames.push({ kind: 'desktop', rect: primaryRect });
    frames.push({ kind: 'phone', rect: secondaryRect });

    const deskBuf = await roundClipImage(primaryPath, primaryRect.w, primaryRect.h, 8);
    const mobBuf = await roundClipImage(secondaryPath, secondaryRect.w, secondaryRect.h, 22);
    composites.push({ input: deskBuf, left: primaryRect.x, top: primaryRect.y });
    composites.push({ input: mobBuf, left: secondaryRect.x, top: secondaryRect.y });
  } else if (scene.layout === 'dual-mobile' && secondaryPath && fs.existsSync(secondaryPath)) {
    primaryRect = { x: 294, y: 72, w: 276, h: 596 };
    secondaryRect = { x: 710, y: 72, w: 276, h: 596 };
    arrowPt = { x: 640, y: 370 };
    frames.push({ kind: 'phone', rect: primaryRect });
    frames.push({ kind: 'phone', rect: secondaryRect });

    const leftBuf = await roundClipImage(primaryPath, primaryRect.w, primaryRect.h, 22);
    const rightBuf = await roundClipImage(secondaryPath, secondaryRect.w, secondaryRect.h, 22);
    composites.push({ input: leftBuf, left: primaryRect.x, top: primaryRect.y });
    composites.push({ input: rightBuf, left: secondaryRect.x, top: secondaryRect.y });
  } else if (scene.layout === 'mobile-focus') {
    primaryRect = { x: 520, y: 68, w: 280, h: 604 };
    frames.push({ kind: 'phone', rect: primaryRect });
    const mobBuf = await roundClipImage(primaryPath, primaryRect.w, primaryRect.h, 22);
    composites.push({ input: mobBuf, left: primaryRect.x, top: primaryRect.y });
  } else {
    // desktop-focus
    primaryRect = { x: 144, y: 98, w: 992, h: 558 };
    frames.push({ kind: 'desktop', rect: primaryRect });
    const deskBuf = await roundClipImage(primaryPath, primaryRect.w, primaryRect.h, 8);
    composites.push({ input: deskBuf, left: primaryRect.x, top: primaryRect.y });
  }

  const backdrop = buildBackdropSvg(scene, frames, arrowPt);
  await sharp(backdrop)
    .composite(composites)
    .png()
    .toFile(outImagePath);

  // Resolve pixel coordinate of pointer highlight ring
  let pointerPx: { x: number; y: number } | undefined;
  const recorded = scene.pointerKey ? pointers[scene.pointerKey] : undefined;
  if (recorded && secondaryRect && scene.pointerKey?.includes('mobile')) {
    pointerPx = {
      x: Math.round(secondaryRect.x + recorded.x * secondaryRect.w),
      y: Math.round(secondaryRect.y + recorded.y * secondaryRect.h)
    };
  } else if (scene.pointerFallback) {
    const r = scene.pointerFallback.target === 'secondary' && secondaryRect ? secondaryRect : primaryRect;
    pointerPx = {
      x: Math.round(r.x + scene.pointerFallback.x * r.w),
      y: Math.round(r.y + scene.pointerFallback.y * r.h)
    };
  }

  return { pointerPx };
}

async function createPosterThumbnail(): Promise<void> {
  const deskRect: FrameRect = { x: 46, y: 152, w: 784, h: 441 };
  const mobRect: FrameRect = { x: 896, y: 82, w: 266, h: 576 };

  const deskBuf = await roundClipImage(path.join(SHOTS_DIR, 'home_desktop.png'), deskRect.w, deskRect.h, 10);
  const mobBuf = await roundClipImage(path.join(SHOTS_DIR, 'home_mobile.png'), mobRect.w, mobRect.h, 22);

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
  console.log('[assemble] Created public/guide/customer-guide-poster.jpg');
}

async function createPointerPng(outPath: string): Promise<void> {
  const svg = Buffer.from(`
    <svg width="72" height="72" xmlns="http://www.w3.org/2000/svg">
      <circle cx="36" cy="36" r="28" fill="rgba(16,185,129,0.22)" stroke="#34d399" stroke-width="3"/>
      <circle cx="36" cy="36" r="14" fill="rgba(16,185,129,0.38)" stroke="#ffffff" stroke-width="2.5"/>
      <circle cx="36" cy="36" r="5" fill="#ffffff"/>
    </svg>
  `);
  await sharp(svg).png().toFile(outPath);
}

function renderSceneClip(
  imagePath: string,
  clipDur: number,
  outMp4: string,
  pointerPngPath: string,
  pointerPx?: { x: number; y: number },
  secondImagePath?: string
): void {
  if (secondImagePath && fs.existsSync(secondImagePath)) {
    // Two-stage desktop clip (e.g., Manager Hub Pending -> Accepted smooth crossfade at midpoint)
    const half = clipDur / 2;
    const xfDur = 0.65;
    const offset = Math.max(0.5, half - xfDur / 2);
    const args = [
      '-y',
      '-loop', '1', '-t', (offset + xfDur + 0.1).toFixed(3), '-i', imagePath,
      '-loop', '1', '-t', (clipDur - offset + 0.1).toFixed(3), '-i', secondImagePath,
      '-filter_complex',
      `[0:v]fps=${FPS},format=yuv420p[v0];[1:v]fps=${FPS},format=yuv420p[v1];[v0][v1]xfade=transition=fade:duration=${xfDur}:offset=${offset.toFixed(3)},trim=duration=${clipDur.toFixed(3)},setpts=PTS-STARTPTS[v]`,
      '-map', '[v]',
      '-c:v', 'libx264',
      '-preset', 'fast',
      '-crf', '18',
      '-pix_fmt', 'yuv420p',
      '-an',
      outMp4
    ];
    execFileSync('ffmpeg', args, { stdio: 'pipe' });
    return;
  }

  if (pointerPx) {
    const px = Math.max(0, Math.min(W - 72, pointerPx.x - 36));
    const py = Math.max(0, Math.min(H - 72, pointerPx.y - 36));
    const startT = Math.min(1.1, clipDur * 0.18);
    const endT = Math.max(startT + 2.2, clipDur - 0.6);
    const filter =
      `[0:v]fps=${FPS},format=rgba[bg];` +
      `[1:v]format=rgba,fade=t=in:st=${startT.toFixed(2)}:d=0.35:alpha=1,fade=t=out:st=${(endT - 0.35).toFixed(2)}:d=0.35:alpha=1[ptr];` +
      `[bg][ptr]overlay=x=${px}:y=${py}:enable='between(t,${startT.toFixed(2)},${endT.toFixed(2)})',format=yuv420p[v]`;

    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-loop', '1', '-t', clipDur.toFixed(3), '-i', imagePath,
        '-loop', '1', '-t', clipDur.toFixed(3), '-i', pointerPngPath,
        '-filter_complex', filter,
        '-map', '[v]',
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '18',
        '-pix_fmt', 'yuv420p',
        '-an',
        outMp4
      ],
      { stdio: 'pipe' }
    );
    return;
  }

  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-loop', '1', '-t', clipDur.toFixed(3), '-i', imagePath,
      '-vf', `fps=${FPS},format=yuv420p`,
      '-c:v', 'libx264',
      '-preset', 'fast',
      '-crf', '18',
      '-pix_fmt', 'yuv420p',
      '-an',
      outMp4
    ],
    { stdio: 'pipe' }
  );
}

function buildCaptionsVtt(
  scenesTimeline: Array<{ scene: GuideSceneSpec; speechStart: number; speechEnd: number }>,
  lang: 'ne' | 'en'
): string {
  const lines: string[] = ['WEBVTT', ''];
  let idx = 1;
  for (const item of scenesTimeline) {
    const chunks = lang === 'ne' ? item.scene.captionsNe : item.scene.captionsEn;
    if (!chunks.length) continue;
    const weights = chunks.map((c) => Math.max(8, c.length));
    const totalW = weights.reduce((a, b) => a + b, 0);
    const totalDur = Math.max(1.2, item.speechEnd - item.speechStart);
    let cursor = item.speechStart;
    for (let i = 0; i < chunks.length; i++) {
      const segDur = (weights[i] / totalW) * totalDur;
      const start = cursor;
      const end = i === chunks.length - 1 ? item.speechEnd : Math.min(item.speechEnd, cursor + segDur - 0.06);
      lines.push(String(idx++));
      lines.push(`${formatVttTime(start)} --> ${formatVttTime(Math.max(start + 0.5, end))}`);
      lines.push(chunks[i]);
      lines.push('');
      cursor += segDur;
    }
  }
  return lines.join('\n');
}

function updateGuideVideoManifest(
  totalDurationSec: number,
  chapters: Array<{ id: string; index: string; title: string; titleNe: string; startSec: number; summary: string }>
): void {
  const manifestPath = path.resolve(process.cwd(), 'src/data/guideVideo.ts');
  const content = `export type GuideCaptionCode = 'ne' | 'en';

export interface GuideCaptionTrack {
  code: GuideCaptionCode;
  label: string;
  shortLabel: string;
  srclang: string;
  src: string;
  default?: boolean;
}

export interface GuideVideoChapter {
  id: string;
  index: string;
  title: string;
  titleNe: string;
  startSec: number;
  summary: string;
}

export interface GuideVideoMeta {
  id: string;
  title: string;
  titleNe: string;
  subtitle: string;
  videoUrl: string;
  posterUrl: string;
  durationSeconds: number;
  updatedLabel: string;
  narrationLanguage: string;
  captions: GuideCaptionTrack[];
  chapters: GuideVideoChapter[];
}

/**
 * Decoupled Guide Video configuration.
 * Replace assets under /public/guide/ and update this manifest whenever
 * the storefront workflow changes—no Customer Hub logic changes required.
 */
export const CUSTOMER_GUIDE_VIDEO: GuideVideoMeta = {
  id: 'customer-hub-walkthrough-v1',
  title: 'How to Shop on Trend Ware Nepal',
  titleNe: 'ट्रेन्ड वेयर नेपालमा सपिङ गर्ने तरिका',
  subtitle: 'Complete step-by-step walkthrough of the live store in natural Nepali',
  videoUrl: '/guide/customer-guide.mp4',
  posterUrl: '/guide/customer-guide-poster.jpg',
  durationSeconds: ${Math.round(totalDurationSec)},
  updatedLabel: 'Live Store Guide',
  narrationLanguage: 'नेपाली अडियो',
  captions: [
    {
      code: 'ne',
      label: 'नेपाली',
      shortLabel: 'नेपाली',
      srclang: 'ne',
      src: '/guide/captions-ne.vtt',
      default: true
    },
    {
      code: 'en',
      label: 'English',
      shortLabel: 'EN',
      srclang: 'en',
      src: '/guide/captions-en.vtt'
    }
  ],
  chapters: ${JSON.stringify(chapters, null, 2).replace(/\n/g, '\n  ')}
};
`;
  fs.writeFileSync(manifestPath, content, 'utf8');
  console.log('[assemble] Synced exact timestamps into src/data/guideVideo.ts');
}

async function run(): Promise<void> {
  fs.mkdirSync(RENDER_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const durations: Record<string, number> = JSON.parse(
    fs.readFileSync(path.join(AUDIO_DIR, 'durations.json'), 'utf8')
  );
  const pointers: Record<string, { x: number; y: number }> = fs.existsSync(
    path.join(SHOTS_DIR, 'pointers.json')
  )
    ? JSON.parse(fs.readFileSync(path.join(SHOTS_DIR, 'pointers.json'), 'utf8'))
    : {};

  const pointerPng = path.join(RENDER_DIR, 'pointer.png');
  await createPointerPng(pointerPng);
  await createPosterThumbnail();

  // 1. Compose high-res 16:9 frames and render per-scene video + padded audio clips
  const clipMp4s: string[] = [];
  const paddedWavs: string[] = [];
  const clipDurs: number[] = [];
  const timeline: Array<{ scene: GuideSceneSpec; sceneStart: number; speechStart: number; speechEnd: number }> = [];

  let timelineCursor = 0;

  for (let i = 0; i < GUIDE_SCENES.length; i++) {
    const scene = GUIDE_SCENES[i];
    const wavIn = path.join(AUDIO_DIR, `${scene.id}.wav`);
    const speechDur = durations[scene.id];
    const isLast = i === GUIDE_SCENES.length - 1;
    // Video clip duration includes lead-in + speech + tail (+ fade overlap compensation for non-last scenes)
    const spokenWindowDur = LEAD_SILENCE + speechDur + TAIL_SILENCE;
    const videoClipDur = isLast ? spokenWindowDur + 0.4 : spokenWindowDur + FADE_SEC;

    const frameImg = path.join(RENDER_DIR, `${scene.id}.png`);
    const { pointerPx } = await composeSceneFrame(scene, pointers, frameImg);

    let secondFrameImg: string | undefined;
    if (scene.layout === 'desktop-focus' && scene.secondaryShot) {
      secondFrameImg = path.join(RENDER_DIR, `${scene.id}_b.png`);
      await composeSceneFrame(scene, pointers, secondFrameImg, scene.secondaryShot);
    }

    const clipMp4 = path.join(RENDER_DIR, `${scene.id}.mp4`);
    renderSceneClip(frameImg, videoClipDur, clipMp4, pointerPng, pointerPx, secondFrameImg);
    clipMp4s.push(clipMp4);
    clipDurs.push(videoClipDur);

    // Padded stereo 48kHz audio clip whose exact duration equals spokenWindowDur (matching xfade timeline!)
    const paddedWav = path.join(RENDER_DIR, `${scene.id}_pad.wav`);
    const leadMs = Math.round(LEAD_SILENCE * 1000);
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-i', wavIn,
        '-af', `aresample=48000,aformat=channel_layouts=stereo,adelay=${leadMs}|${leadMs},apad=whole_dur=${(isLast ? videoClipDur : spokenWindowDur).toFixed(3)}`,
        '-t', (isLast ? videoClipDur : spokenWindowDur).toFixed(3),
        paddedWav
      ],
      { stdio: 'pipe' }
    );
    paddedWavs.push(paddedWav);

    const sceneStart = timelineCursor;
    const speechStart = sceneStart + LEAD_SILENCE;
    const speechEnd = speechStart + speechDur;
    timeline.push({ scene, sceneStart, speechStart, speechEnd });
    timelineCursor += isLast ? videoClipDur : spokenWindowDur;
    console.log(`[assemble] Rendered scene ${scene.id} (${videoClipDur.toFixed(2)}s @ ${sceneStart.toFixed(2)}s)`);
  }

  const totalDur = timelineCursor;

  // 2. Stitch all scene MP4s with smooth 0.35s crossfade transitions
  const videoOnlyPath = path.join(RENDER_DIR, 'video_stitched.mp4');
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

  console.log('[assemble] Crossfading all scenes into seamless 16:9 HD video...');
  execFileSync(
    'ffmpeg',
    [
      '-y',
      ...vInputs,
      '-filter_complex', filterParts.join(';'),
      '-map', '[vout]',
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', '21',
      '-pix_fmt', 'yuv420p',
      '-r', String(FPS),
      videoOnlyPath
    ],
    { stdio: 'pipe' }
  );

  // 3. Concatenate voiceover WAVs cleanly
  const concatList = path.join(RENDER_DIR, 'audio_concat.txt');
  fs.writeFileSync(concatList, paddedWavs.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));
  const voiceTrackPath = path.join(RENDER_DIR, 'voice_full.wav');
  execFileSync(
    'ffmpeg',
    ['-y', '-f', 'concat', '-safe', '0', '-i', concatList, '-c', 'copy', voiceTrackPath],
    { stdio: 'pipe' }
  );

  // 4. Generate soft, pleasant ambient background music bed and mix underneath normalized Nepali voice
  const bgmPath = path.join(RENDER_DIR, 'bgm_soft.wav');
  const fadeOutStart = Math.max(1, totalDur - 2.5);
  // Warm, gentle Cmaj9 / Am9 / Fmaj7 / G6 ambient pad chord progression
  const synthExpr =
    `0.16*sin(2*PI*130.81*t)*((0.6+0.4*sin(2*PI*0.08*t)))` +
    `+0.12*sin(2*PI*196.00*t)*((0.6+0.4*sin(2*PI*0.06*t+1.1)))` +
    `+0.10*sin(2*PI*246.94*t)*((0.5+0.5*sin(2*PI*0.05*t+2.2)))` +
    `+0.09*sin(2*PI*293.66*t)*((0.5+0.5*sin(2*PI*0.07*t+0.5)))` +
    `+0.07*sin(2*PI*329.63*t)*((0.5+0.5*sin(2*PI*0.04*t+1.8)))`;

  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-f', 'lavfi',
      '-i', `aevalsrc='${synthExpr}|${synthExpr}':s=48000:d=${(totalDur + 0.5).toFixed(3)}`,
      '-af', `lowpass=f=720,highpass=f=85,afade=t=in:st=0:d=1.8,afade=t=out:st=${fadeOutStart.toFixed(2)}:d=2.4,volume=0.14`,
      bgmPath
    ],
    { stdio: 'pipe' }
  );

  // 5. Final mux: Video + Loudness-normalized Nepali narration + subtle ducked BGM -> web-ready MP4 (+faststart)
  const finalMp4 = path.join(OUT_DIR, 'customer-guide.mp4');
  console.log('[assemble] Mixing audio & encoding final public/guide/customer-guide.mp4...');
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i', videoOnlyPath,
      '-i', voiceTrackPath,
      '-i', bgmPath,
      '-filter_complex',
      '[1:a]loudnorm=I=-16:TP=-1.5:LRA=11[vo];[2:a]volume=0.35[bg];[vo][bg]amix=inputs=2:duration=first:dropout_transition=2,alimiter=limit=0.95[aout]',
      '-map', '0:v:0',
      '-map', '[aout]',
      '-c:v', 'copy',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-ar', '48000',
      '-movflags', '+faststart',
      '-shortest',
      finalMp4
    ],
    { stdio: 'pipe' }
  );

  // 6. Write exact-timestamped Nepali Devanagari & English WebVTT files
  fs.writeFileSync(path.join(OUT_DIR, 'captions-ne.vtt'), buildCaptionsVtt(timeline, 'ne'), 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'captions-en.vtt'), buildCaptionsVtt(timeline, 'en'), 'utf8');
  console.log('[assemble] Created public/guide/captions-ne.vtt & public/guide/captions-en.vtt');

  // 7. Extract unique chapter start timestamps and update src/data/guideVideo.ts
  const seenChapters = new Set<string>();
  const chapters: Array<{ id: string; index: string; title: string; titleNe: string; startSec: number; summary: string }> = [];
  for (const item of timeline) {
    if (!seenChapters.has(item.scene.chapterId)) {
      seenChapters.add(item.scene.chapterId);
      chapters.push({
        id: item.scene.chapterId,
        index: item.scene.chapterIndex,
        title: item.scene.chapterTitle,
        titleNe: item.scene.chapterTitleNe,
        startSec: Number(item.sceneStart.toFixed(1)),
        summary: item.scene.chapterSummary
      });
    }
  }

  const finalDurStr = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', finalMp4],
    { encoding: 'utf8' }
  ).trim();
  const finalDur = parseFloat(finalDurStr) || totalDur;
  updateGuideVideoManifest(finalDur, chapters);

  const sizeMb = (fs.statSync(finalMp4).size / (1024 * 1024)).toFixed(2);
  console.log(`[assemble] SUCCESS! customer-guide.mp4 (${finalDur.toFixed(1)}s, ${sizeMb} MB)`);
}

run().catch((err) => {
  console.error('[assemble] Fatal error:', err);
  process.exit(1);
});
