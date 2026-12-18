/**
 * Customer Hub Walkthrough V3 — HD Dual-Layout Compositor & Nepali Acoustic Mixer
 * Composites:
 *  - Customer chapters (01–04, 06–07): Desktop + Mobile split-screen frame
 *  - Manager chapter (05): SOLO Manager Orders Hub full-width frame ONLY (no customer screen)
 * Mixes loudnorm-mastered energetic Nepali MALE voiceover + soft Himalayan pentatonic Nepali
 * acoustic background bed, writes millisecond-exact Nepali & English WebVTT captions, creates
 * a fresh live poster thumbnail, and updates CUSTOMER_GUIDE_VIDEO in src/data/guideVideo.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { GUIDE_SCENES, type CustomerGuideSceneSpec } from './storyboard.ts';
import type { SceneAudioTimeline } from './generate_tts.ts';

const TMP_ROOT = '/tmp/guide_v3_tmp';
const CLIPS_DIR = path.join(TMP_ROOT, 'clips');
const SHOTS_DIR = path.join(TMP_ROOT, 'shots');
const AUDIO_DIR = path.join(TMP_ROOT, 'audio');
const RENDER_DIR = path.join(TMP_ROOT, 'render');
const OUT_DIR = path.resolve(process.cwd(), 'public/guide');

const W = 1280;
const H = 720;
const FPS = 30;
const FADE_SEC = 0.3;
const LEAD_SILENCE = 0.25;
const TAIL_SILENCE = 0.35;

// Split-screen Customer rects
const DESK_RECT = { x: 40, y: 120, w: 836, h: 470 };
const MOB_RECT = { x: 946, y: 74, w: 276, h: 596 };

// Solo Manager full-width centered rect (16:9 preserving full crisp Orders Hub)
const MGR_RECT = { x: 112, y: 92, w: 1056, h: 594 };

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
  const ms = Math.min(999, Math.round((safe - Math.floor(safe)) * 1000));
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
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

function buildSplitBackdropSvg(scene: CustomerGuideSceneSpec): Buffer {
  const dPad = 6;
  const dTopBar = 22;
  const dbx = DESK_RECT.x - dPad;
  const dby = DESK_RECT.y - dPad - dTopBar;
  const dbw = DESK_RECT.w + dPad * 2;
  const dbh = DESK_RECT.h + dPad * 2 + dTopBar;

  const mPad = 8;
  const mbx = MOB_RECT.x - mPad;
  const mby = MOB_RECT.y - mPad;
  const mbw = MOB_RECT.w + mPad * 2;
  const mbh = MOB_RECT.h + mPad * 2;

  const svg = `
    <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#0b111b"/>
          <stop offset="55%" stop-color="#111a28"/>
          <stop offset="100%" stop-color="#0a1618"/>
        </linearGradient>
        <radialGradient id="glow1" cx="22%" cy="18%" r="48%">
          <stop offset="0%" stop-color="rgba(16,185,129,0.14)"/>
          <stop offset="100%" stop-color="rgba(16,185,129,0)"/>
        </radialGradient>
        <radialGradient id="glow2" cx="85%" cy="82%" r="45%">
          <stop offset="0%" stop-color="rgba(20,184,166,0.13)"/>
          <stop offset="100%" stop-color="rgba(20,184,166,0)"/>
        </radialGradient>
        <filter id="shadow" x="-10%" y="-10%" width="125%" height="125%">
          <feGaussianBlur stdDeviation="14"/>
        </filter>
      </defs>

      <rect width="${W}" height="${H}" fill="url(#bg)"/>
      <rect width="${W}" height="${H}" fill="url(#glow1)"/>
      <rect width="${W}" height="${H}" fill="url(#glow2)"/>

      <line x1="36" y1="46" x2="${W - 36}" y2="46" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
      <text x="36" y="31" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="14" font-weight="700" fill="#34d399">${escapeXml(scene.chapterIndex)}</text>
      <text x="64" y="31" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="14" font-weight="600" fill="#f1f5f9">${escapeXml(scene.label)}</text>
      <text x="${W - 36}" y="31" text-anchor="end" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="13" font-weight="500" fill="#94a3b8">Trend Ware Nepal · Live Customer Guide</text>

      <rect x="${dbx + 4}" y="${dby + 10}" width="${dbw}" height="${dbh}" rx="14" fill="rgba(0,0,0,0.48)" filter="url(#shadow)"/>
      <rect x="${dbx}" y="${dby}" width="${dbw}" height="${dbh}" rx="14" fill="#17202e" stroke="rgba(255,255,255,0.16)" stroke-width="1.5"/>
      <circle cx="${dbx + 15}" cy="${dby + 13}" r="4" fill="#ef4444" opacity="0.85"/>
      <circle cx="${dbx + 29}" cy="${dby + 13}" r="4" fill="#f59e0b" opacity="0.85"/>
      <circle cx="${dbx + 43}" cy="${dby + 13}" r="4" fill="#10b981" opacity="0.85"/>
      <rect x="${dbx + 68}" y="${dby + 6}" width="240" height="13" rx="6" fill="rgba(255,255,255,0.08)"/>
      <text x="${dbx + 322}" y="${dby + 16}" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="10.5" font-weight="600" fill="#94a3b8">Desktop Storefront</text>

      <text x="${DESK_RECT.x}" y="${DESK_RECT.y + DESK_RECT.h + 32}" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="13" font-weight="600" fill="#cbd5e1">Customer Hub</text>
      <text x="${DESK_RECT.x + 108}" y="${DESK_RECT.y + DESK_RECT.h + 32}" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="13" font-weight="500" fill="#34d399">·  ${escapeXml(scene.syncNote)}</text>

      <rect x="${mbx + 4}" y="${mby + 10}" width="${mbw}" height="${mbh}" rx="28" fill="rgba(0,0,0,0.48)" filter="url(#shadow)"/>
      <rect x="${mbx}" y="${mby}" width="${mbw}" height="${mbh}" rx="28" fill="#17202e" stroke="rgba(255,255,255,0.18)" stroke-width="1.5"/>
      <rect x="${mbx + mbw / 2 - 28}" y="${mby + 4}" width="56" height="4" rx="2" fill="rgba(255,255,255,0.22)"/>

      <text x="${MOB_RECT.x + MOB_RECT.w / 2}" y="${MOB_RECT.y + MOB_RECT.h + 30}" text-anchor="middle" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="12.5" font-weight="600" fill="#94a3b8">Mobile Shop</text>
    </svg>
  `;
  return Buffer.from(svg);
}

/**
 * SOLO Manager Interface Backdrop (Chapter 05 ONLY — zero customer phone/screen!)
 */
function buildSoloManagerBackdropSvg(scene: CustomerGuideSceneSpec): Buffer {
  const pad = 6;
  const topBar = 24;
  const bx = MGR_RECT.x - pad;
  const by = MGR_RECT.y - pad - topBar;
  const bw = MGR_RECT.w + pad * 2;
  const bh = MGR_RECT.h + pad * 2 + topBar;

  const svg = `
    <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="mbg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#09131f"/>
          <stop offset="55%" stop-color="#0e1c2e"/>
          <stop offset="100%" stop-color="#091922"/>
        </linearGradient>
        <radialGradient id="mglow" cx="50%" cy="15%" r="55%">
          <stop offset="0%" stop-color="rgba(14,165,233,0.16)"/>
          <stop offset="100%" stop-color="rgba(14,165,233,0)"/>
        </radialGradient>
        <filter id="mshadow" x="-10%" y="-10%" width="125%" height="125%">
          <feGaussianBlur stdDeviation="16"/>
        </filter>
      </defs>

      <rect width="${W}" height="${H}" fill="url(#mbg)"/>
      <rect width="${W}" height="${H}" fill="url(#mglow)"/>

      <line x1="36" y1="44" x2="${W - 36}" y2="44" stroke="rgba(255,255,255,0.09)" stroke-width="1"/>
      <text x="36" y="30" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="14" font-weight="700" fill="#38bdf8">${escapeXml(scene.chapterIndex)}</text>
      <text x="64" y="30" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="14" font-weight="600" fill="#f1f5f9">${escapeXml(scene.label)}</text>
      <text x="${W - 36}" y="30" text-anchor="end" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="13" font-weight="600" fill="#38bdf8">Solo Manager View · Orders Hub</text>

      <rect x="${bx + 4}" y="${by + 10}" width="${bw}" height="${bh}" rx="14" fill="rgba(0,0,0,0.52)" filter="url(#mshadow)"/>
      <rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="14" fill="#162233" stroke="rgba(56,189,248,0.28)" stroke-width="1.5"/>
      <circle cx="${bx + 16}" cy="${by + 14}" r="4" fill="#ef4444" opacity="0.85"/>
      <circle cx="${bx + 30}" cy="${by + 14}" r="4" fill="#f59e0b" opacity="0.85"/>
      <circle cx="${bx + 44}" cy="${by + 14}" r="4" fill="#10b981" opacity="0.85"/>
      <rect x="${bx + 70}" y="${by + 7}" width="260" height="13" rx="6" fill="rgba(255,255,255,0.08)"/>
      <text x="${bx + 344}" y="${by + 17}" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="11" font-weight="600" fill="#94a3b8">Manager Orders Hub — Live Verification &amp; Confirmation</text>
    </svg>
  `;
  return Buffer.from(svg);
}

async function createCustomerPosterThumbnail(): Promise<void> {
  const deskImg = path.join(SHOTS_DIR, 'poster_v3_desktop.jpg');
  const mobImg = path.join(SHOTS_DIR, 'poster_v3_mobile.jpg');
  if (!fs.existsSync(deskImg) || !fs.existsSync(mobImg)) {
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '1.0', '-i', path.join(CLIPS_DIR, '02_storefront_search_grid_desktop.mp4'), '-vframes', '1', deskImg]);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '1.0', '-i', path.join(CLIPS_DIR, '02_storefront_search_grid_mobile.mp4'), '-vframes', '1', mobImg]);
  }

  const dRect = { x: 44, y: 152, w: 786, h: 442 };
  const mRect = { x: 904, y: 80, w: 268, h: 578 };
  const deskBuf = await roundClipImage(deskImg, dRect.w, dRect.h, 10);
  const mobBuf = await roundClipImage(mobImg, mRect.w, mRect.h, 22);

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
      <text x="46" y="64" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="14" font-weight="700" fill="#34d399" letter-spacing="2">LIVE CUSTOMER WALKTHROUGH · नेपाली</text>
      <text x="46" y="108" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="35" font-weight="800" fill="#ffffff">How to Shop on Trend Ware Nepal</text>
      <rect x="${dRect.x - 4}" y="${dRect.y - 18}" width="${dRect.w + 12}" height="${dRect.h + 30}" rx="14" fill="rgba(0,0,0,0.45)" filter="url(#pshadow)"/>
      <rect x="${dRect.x - 6}" y="${dRect.y - 26}" width="${dRect.w + 12}" height="${dRect.h + 32}" rx="14" fill="#182231" stroke="rgba(255,255,255,0.18)" stroke-width="1.5"/>
      <circle cx="${dRect.x + 10}" cy="${dRect.y - 13}" r="4" fill="#ef4444"/>
      <circle cx="${dRect.x + 24}" cy="${dRect.y - 13}" r="4" fill="#f59e0b"/>
      <circle cx="${dRect.x + 38}" cy="${dRect.y - 13}" r="4" fill="#10b981"/>
      <rect x="${mRect.x - 6}" y="${mRect.y - 4}" width="${mRect.w + 16}" height="${mRect.h + 20}" rx="28" fill="rgba(0,0,0,0.45)" filter="url(#pshadow)"/>
      <rect x="${mRect.x - 8}" y="${mRect.y - 8}" width="${mRect.w + 16}" height="${mRect.h + 16}" rx="28" fill="#182231" stroke="rgba(255,255,255,0.2)" stroke-width="1.5"/>
    </svg>
  `);

  await sharp(svg)
    .composite([
      { input: deskBuf, left: dRect.x, top: dRect.y },
      { input: mobBuf, left: mRect.x, top: mRect.y }
    ])
    .jpeg({ quality: 88, mozjpeg: true })
    .toFile(path.join(OUT_DIR, 'customer-guide-poster.jpg'));
  console.log('[cust-assemble-v3] Created fresh public/guide/customer-guide-poster.jpg');
}

function buildExactBeatCaptionsVtt(
  timeline: Array<{
    scene: CustomerGuideSceneSpec;
    speechStart: number;
    beats: Array<{ id: string; startSec: number; endSec: number }>;
  }>,
  lang: 'ne' | 'en'
): string {
  const out: string[] = ['WEBVTT', ''];
  let idx = 1;
  for (const item of timeline) {
    for (let i = 0; i < item.scene.beats.length; i++) {
      const beatSpec = item.scene.beats[i];
      const timing = item.beats[i];
      if (!timing) continue;
      const cueStart = item.speechStart + timing.startSec;
      const cueEnd = item.speechStart + timing.endSec;
      out.push(String(idx++));
      out.push(`${formatVttTime(cueStart)} --> ${formatVttTime(cueEnd)}`);
      out.push(lang === 'ne' ? beatSpec.captionNe : beatSpec.captionEn);
      out.push('');
    }
  }
  return out.join('\n');
}

function updateCustomerManifestInSource(
  finalDur: number,
  chapters: Array<{ id: string; index: string; title: string; titleNe: string; startSec: number; summary: string }>
): void {
  const filePath = path.resolve(process.cwd(), 'src/data/guideVideo.ts');
  const src = fs.readFileSync(filePath, 'utf8');
  const custMarker = 'export const CUSTOMER_GUIDE_VIDEO: GuideVideoMeta = {';
  const ownerMarker = 'export const OWNER_GUIDE_VIDEO: GuideVideoMeta = {';
  const startIdx = src.indexOf(custMarker);
  const ownerIdx = src.indexOf(ownerMarker);
  if (startIdx === -1 || ownerIdx === -1) throw new Error('Could not locate CUSTOMER_GUIDE_VIDEO block in src/data/guideVideo.ts');

  const before = src.slice(0, startIdx);
  const after = src.slice(ownerIdx);
  const vTag = 'v=4';

  const updatedCust = `export const CUSTOMER_GUIDE_VIDEO: GuideVideoMeta = {
  id: 'customer-hub-walkthrough-v4',
  variant: 'customer',
  title: \`How to Shop on \${SHOP.appName}\`,
  titleNe: 'ट्रेन्ड वेयर नेपालमा सपिङ गर्ने तरिका',
  subtitle: 'Live-action Desktop + Mobile walkthrough with solo Manager confirmation & visual pointers in energetic Nepali',
  videoUrl: '/guide/customer-guide.mp4?${vTag}',
  posterUrl: '/guide/customer-guide-poster.jpg?${vTag}',
  downloadFilename: 'trend-ware-nepal-customer-guide.mp4',
  durationSeconds: ${Math.round(finalDur)},
  updatedLabel: 'Live Action Walkthrough',
  narrationLanguage: 'नेपाली अडियो',
  captions: [
    {
      code: 'ne',
      label: 'नेपाली',
      shortLabel: 'नेपाली',
      srclang: 'ne',
      src: '/guide/captions-ne.vtt?${vTag}',
      default: true
    },
    {
      code: 'en',
      label: 'English',
      shortLabel: 'EN',
      srclang: 'en',
      src: '/guide/captions-en.vtt?${vTag}'
    }
  ],
  chapters: ${JSON.stringify(chapters, null, 2).replace(/\n/g, '\n  ')}
};

`;

  fs.writeFileSync(filePath, before + updatedCust + after, 'utf8');
  console.log('[cust-assemble-v3] Synced CUSTOMER_GUIDE_VIDEO in src/data/guideVideo.ts');
}

/**
 * Generates a warm, gentle Nepali Himalayan pentatonic acoustic music bed
 * (E-major pentatonic bansuri-like soft melody over warm tanpura-inspired E2+B2 acoustic drone).
 */
function buildNepaliAcousticBgm(outWav: string, totalDur: number): void {
  const fadeOutStart = Math.max(1, totalDur - 2.4);
  // Himalayan E-pentatonic folk notes: E4(329.63), F#4(369.99), G#4(415.30), B4(493.88), C#5(554.37)
  // Soft flowing phrase cycling every 8 seconds with gentle breath vibrato + warm fifth drone (E3=164.81, B3=246.94)
  const melodyFreq =
    `if(lt(mod(t,8),1.6),329.63,` +
    `if(lt(mod(t,8),3.0),369.99,` +
    `if(lt(mod(t,8),4.6),415.30,` +
    `if(lt(mod(t,8),6.0),493.88,` +
    `if(lt(mod(t,8),7.0),415.30,369.99)))))`;

  const noteEnv = `sin(PI*mod(t,1.6)/1.6)*sin(PI*mod(t,1.6)/1.6)`;
  const flute = `0.11*sin(2*PI*(${melodyFreq})*t + 0.06*sin(2*PI*4.8*t))*(0.35+0.65*(${noteEnv}))`;
  const drone =
    `0.15*sin(2*PI*164.81*t)*(0.7+0.3*sin(2*PI*0.12*t))` +
    `+0.11*sin(2*PI*246.94*t)*(0.65+0.35*sin(2*PI*0.09*t+1.2))` +
    `+0.07*sin(2*PI*329.63*t)*(0.6+0.4*sin(2*PI*0.07*t+2.1))`;
  // Subtle plucked folk pulse every 0.8s (gentle acoustic rhythm)
  const pluck = `0.06*sin(2*PI*246.94*t)*exp(-4.5*mod(t,0.8))`;

  const leftExpr = `${drone}+${flute}+${pluck}`;
  const rightExpr = `${drone}+0.92*(${flute})+0.85*(${pluck})`;

  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-f', 'lavfi',
      '-i', `aevalsrc='${leftExpr}|${rightExpr}':s=48000:d=${(totalDur + 0.5).toFixed(3)}`,
      '-af', `lowpass=f=960,highpass=f=95,aecho=0.8:0.75:45:0.22,afade=t=in:st=0:d=1.6,afade=t=out:st=${fadeOutStart.toFixed(2)}:d=2.2,volume=0.14`,
      outWav
    ],
    { stdio: 'pipe' }
  );
}

async function run(): Promise<void> {
  fs.mkdirSync(RENDER_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const beatsPath = path.join(AUDIO_DIR, 'beats_timeline.json');
  if (!fs.existsSync(beatsPath)) throw new Error(`Missing ${beatsPath}`);
  const beatsMap = JSON.parse(fs.readFileSync(beatsPath, 'utf8')) as Record<string, SceneAudioTimeline>;

  await createCustomerPosterThumbnail();

  const deskMask = path.join(RENDER_DIR, 'mask_desk.png');
  const mobMask = path.join(RENDER_DIR, 'mask_mob.png');
  const mgrMask = path.join(RENDER_DIR, 'mask_mgr.png');
  await createRoundedMaskPng(deskMask, DESK_RECT.w, DESK_RECT.h, 8);
  await createRoundedMaskPng(mobMask, MOB_RECT.w, MOB_RECT.h, 22);
  await createRoundedMaskPng(mgrMask, MGR_RECT.w, MGR_RECT.h, 10);

  const clipMp4s: string[] = [];
  const clipDurs: number[] = [];
  const paddedWavs: string[] = [];
  const timeline: Array<{
    scene: CustomerGuideSceneSpec;
    sceneStart: number;
    speechStart: number;
    beats: Array<{ id: string; startSec: number; endSec: number }>;
  }> = [];
  let timelineCursor = 0;

  const preservedAudioPath = path.join(AUDIO_DIR, 'preserved_mix.m4a');
  const usePreservedAudio = fs.existsSync(preservedAudioPath) && !fs.existsSync(path.join(AUDIO_DIR, `${GUIDE_SCENES[0].id}.wav`));

  for (let i = 0; i < GUIDE_SCENES.length; i++) {
    const scene = GUIDE_SCENES[i];
    const isLast = i === GUIDE_SCENES.length - 1;
    const sceneAudio = beatsMap[scene.id];
    if (!sceneAudio) throw new Error(`Missing beat timeline for ${scene.id}`);

    const spokenWindowDur = sceneAudio.totalSpeechSec + LEAD_SILENCE + TAIL_SILENCE;
    const videoClipDur = isLast ? spokenWindowDur : spokenWindowDur + FADE_SEC;
    const wavIn = path.join(AUDIO_DIR, `${scene.id}.wav`);
    const sceneOut = path.join(RENDER_DIR, `${scene.id}.mp4`);

    if (scene.layout === 'manager') {
      const mgrClip = path.join(CLIPS_DIR, `${scene.id}_manager.mp4`);
      if (!fs.existsSync(mgrClip) || (!usePreservedAudio && !fs.existsSync(wavIn))) {
        throw new Error(`Missing solo manager assets for scene ${scene.id}`);
      }
      const bgPath = path.join(RENDER_DIR, `${scene.id}_bg.png`);
      await sharp(buildSoloManagerBackdropSvg(scene)).png().toFile(bgPath);

      const filterComplex =
        `[0:v]fps=${FPS},format=rgba[bg];` +
        `[1:v]mpdecimate=max=4:hi=768:lo=320:frac=0.04,minterpolate=fps=${FPS}:mi_mode=blend,scale=${MGR_RECT.w}:${MGR_RECT.h}:flags=lanczos:force_original_aspect_ratio=increase,crop=${MGR_RECT.w}:${MGR_RECT.h}:(in_w-${MGR_RECT.w})/2:0,format=rgba[vmraw];` +
        `[2:v]format=gray[mm];` +
        `[vmraw][mm]alphamerge[vm];` +
        `[bg][vm]overlay=x=${MGR_RECT.x}:y=${MGR_RECT.y}:shortest=1,format=yuv420p[vout]`;

      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-loop', '1', '-t', videoClipDur.toFixed(3), '-i', bgPath,
          '-i', mgrClip,
          '-loop', '1', '-t', videoClipDur.toFixed(3), '-i', mgrMask,
          '-filter_complex', filterComplex,
          '-map', '[vout]',
          '-vsync', 'cfr',
          '-r', String(FPS),
          '-t', videoClipDur.toFixed(3),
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
      const deskClip = path.join(CLIPS_DIR, `${scene.id}_desktop.mp4`);
      const mobClip = path.join(CLIPS_DIR, `${scene.id}_mobile.mp4`);
      if (!fs.existsSync(deskClip) || !fs.existsSync(mobClip) || (!usePreservedAudio && !fs.existsSync(wavIn))) {
        throw new Error(`Missing split assets for scene ${scene.id}`);
      }

      const bgPath = path.join(RENDER_DIR, `${scene.id}_bg.png`);
      await sharp(buildSplitBackdropSvg(scene)).png().toFile(bgPath);

      const filterComplex =
        `[0:v]fps=${FPS},format=rgba[bg];` +
        `[1:v]mpdecimate=max=4:hi=768:lo=320:frac=0.04,minterpolate=fps=${FPS}:mi_mode=blend,scale=${DESK_RECT.w}:${DESK_RECT.h}:flags=lanczos:force_original_aspect_ratio=increase,crop=${DESK_RECT.w}:${DESK_RECT.h}:(in_w-${DESK_RECT.w})/2:0,format=rgba[v1raw];` +
        `[2:v]format=gray[m1];` +
        `[v1raw][m1]alphamerge[v1];` +
        `[3:v]mpdecimate=max=4:hi=768:lo=320:frac=0.04,minterpolate=fps=${FPS}:mi_mode=blend,scale=${MOB_RECT.w}:${MOB_RECT.h}:flags=lanczos:force_original_aspect_ratio=increase,crop=${MOB_RECT.w}:${MOB_RECT.h}:(in_w-${MOB_RECT.w})/2:0,format=rgba[v2raw];` +
        `[4:v]format=gray[m2];` +
        `[v2raw][m2]alphamerge[v2];` +
        `[bg][v1]overlay=x=${DESK_RECT.x}:y=${DESK_RECT.y}:shortest=1[tmp];` +
        `[tmp][v2]overlay=x=${MOB_RECT.x}:y=${MOB_RECT.y}:shortest=1,format=yuv420p[vout]`;

      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-loop', '1', '-t', videoClipDur.toFixed(3), '-i', bgPath,
          '-i', deskClip,
          '-loop', '1', '-t', videoClipDur.toFixed(3), '-i', deskMask,
          '-i', mobClip,
          '-loop', '1', '-t', videoClipDur.toFixed(3), '-i', mobMask,
          '-filter_complex', filterComplex,
          '-map', '[vout]',
          '-vsync', 'cfr',
          '-r', String(FPS),
          '-t', videoClipDur.toFixed(3),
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

    const audioWindow = isLast ? videoClipDur : spokenWindowDur;
    if (!usePreservedAudio) {
      const paddedWav = path.join(RENDER_DIR, `${scene.id}_pad.wav`);
      const leadMs = Math.round(LEAD_SILENCE * 1000);
      const afChain = `aresample=48000,aformat=channel_layouts=stereo,adelay=${leadMs}|${leadMs},apad=whole_dur=${audioWindow.toFixed(3)}`;
      execFileSync('ffmpeg', ['-y', '-i', wavIn, '-af', afChain, '-t', audioWindow.toFixed(3), paddedWav], { stdio: 'pipe' });
      paddedWavs.push(paddedWav);
    }

    const sceneStart = timelineCursor;
    const speechStart = sceneStart + LEAD_SILENCE;
    timeline.push({
      scene,
      sceneStart,
      speechStart,
      beats: sceneAudio.beats.map((b) => ({ id: b.id, startSec: b.startSec, endSec: b.endSec }))
    });
    timelineCursor += audioWindow;

    clipMp4s.push(sceneOut);
    clipDurs.push(videoClipDur);
    console.log(`[cust-assemble-v3] Composited smooth ${scene.layout} scene ${scene.id} (${videoClipDur.toFixed(2)}s @ ${sceneStart.toFixed(2)}s)`);
  }

  const totalDur = timelineCursor;

  // Crossfade all 7 scenes cleanly
  const videoOnlyPath = path.join(RENDER_DIR, 'customer_v3_stitched.mp4');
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

  console.log('[cust-assemble-v3] Crossfading all 7 smooth 30fps scenes (split Customer + solo Manager)...');
  execFileSync(
    'ffmpeg',
    [
      '-y',
      ...vInputs,
      '-filter_complex', filterParts.join(';'),
      '-map', '[vout]',
      '-c:v', 'libx264',
      '-profile:v', 'main',
      '-level', '4.0',
      '-preset', 'medium',
      '-crf', '23',
      '-maxrate', '900k',
      '-bufsize', '1800k',
      '-g', '60',
      '-keyint_min', '30',
      '-bf', '2',
      '-vsync', 'cfr',
      '-r', String(FPS),
      '-pix_fmt', 'yuv420p',
      videoOnlyPath
    ],
    { stdio: 'pipe' }
  );

  const finalMp4 = path.join(OUT_DIR, 'customer-guide.mp4');
  if (usePreservedAudio) {
    console.log('[cust-assemble-v3] Muxing preserved studio Nepali MALE voiceover + Nepali acoustic BGM...');
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-i', videoOnlyPath,
        '-i', preservedAudioPath,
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
  } else {
    // Concatenate energetic Nepali MALE voiceover track
    const concatList = path.join(RENDER_DIR, 'audio_concat.txt');
    fs.writeFileSync(concatList, paddedWavs.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));
    const voiceTrackPath = path.join(RENDER_DIR, 'customer_male_voice_full.wav');
    execFileSync('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', concatList, '-c', 'copy', voiceTrackPath], { stdio: 'pipe' });

    // Synthesize soft Nepali pentatonic acoustic BGM bed
    const bgmPath = path.join(RENDER_DIR, 'nepali_acoustic_bgm.wav');
    buildNepaliAcousticBgm(bgmPath, totalDur);

    // Final mux -> public/guide/customer-guide.mp4 (+faststart)
    console.log('[cust-assemble-v3] Mixing energetic Nepali MALE voiceover + soft Nepali acoustic BGM...');
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-i', videoOnlyPath,
        '-i', voiceTrackPath,
        '-i', bgmPath,
        '-filter_complex',
        '[1:a]loudnorm=I=-16:TP=-1.5:LRA=11[vo];[2:a]volume=0.36[bg];[vo][bg]amix=inputs=2:duration=first:dropout_transition=2,alimiter=limit=0.95[aout]',
        '-map', '0:v:0',
        '-map', '[aout]',
        '-c:v', 'copy',
        '-c:a', 'aac',
        '-b:a', '96k',
        '-ar', '48000',
        '-movflags', '+faststart',
        '-shortest',
        finalMp4
      ],
      { stdio: 'pipe' }
    );
  }

  // Write exact beat-locked Nepali & English WebVTT captions
  fs.writeFileSync(path.join(OUT_DIR, 'captions-ne.vtt'), buildExactBeatCaptionsVtt(timeline, 'ne'), 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'captions-en.vtt'), buildExactBeatCaptionsVtt(timeline, 'en'), 'utf8');
  console.log('[cust-assemble-v3] Wrote exact beat-locked captions-ne.vtt & captions-en.vtt');

  const finalDurStr = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', finalMp4],
    { encoding: 'utf8' }
  ).trim();
  const finalDur = parseFloat(finalDurStr) || totalDur;

  const chapters = timeline.map((item) => ({
    id: item.scene.chapterId,
    index: item.scene.chapterIndex,
    title: item.scene.chapterTitle,
    titleNe: item.scene.chapterTitleNe,
    startSec: Number(item.sceneStart.toFixed(1)),
    summary: item.scene.chapterSummary
  }));
  updateCustomerManifestInSource(finalDur, chapters);

  const sizeMb = (fs.statSync(finalMp4).size / (1024 * 1024)).toFixed(2);
  console.log(`[cust-assemble-v3] SUCCESS! public/guide/customer-guide.mp4 (${finalDur.toFixed(1)}s, ${sizeMb} MB)`);
}

run().catch((err) => {
  console.error('[cust-assemble-v3] Fatal error:', err);
  process.exit(1);
});
