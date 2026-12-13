/**
 * Composites all 8 beat-locked synchronized live split-screen scenes (Desktop Owner Hub on LEFT,
 * Live Customer Mobile Storefront on RIGHT) into a 1280x720 30fps HD Guide Video,
 * mixes natural Nepali narration + subtle ambient BGM, writes MILLISECOND-EXACT per-beat WebVTT
 * captions (Nepali + English), generates the HD split-screen poster thumbnail, and
 * updates OWNER_GUIDE_VIDEO exact timestamps in src/data/guideVideo.ts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { OWNER_GUIDE_SCENES, type OwnerGuideSceneSpec } from './owner_storyboard.ts';
import type { SceneAudioTimeline } from './owner_tts.ts';

const TMP_ROOT = path.resolve(process.cwd(), '.owner_guide_tmp');
const CLIPS_DIR = path.join(TMP_ROOT, 'clips');
const SHOTS_DIR = path.join(TMP_ROOT, 'shots');
const AUDIO_DIR = path.join(TMP_ROOT, 'audio');
const RENDER_DIR = path.join(TMP_ROOT, 'render');
const OUT_DIR = path.resolve(process.cwd(), 'public/guide');

const W = 1280;
const H = 720;
const FPS = 30;
const FADE_SEC = 0.35;
const LEAD_SILENCE = 0.3;
const TAIL_SILENCE = 0.45;

const DESK_RECT = { x: 40, y: 120, w: 836, h: 470 };
const MOB_RECT = { x: 946, y: 74, w: 276, h: 596 };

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

function buildSplitBackdropSvg(scene: OwnerGuideSceneSpec): Buffer {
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

  const arrowX = 910;
  const arrowY = 356;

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
      <text x="${W - 36}" y="31" text-anchor="end" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="13" font-weight="500" fill="#94a3b8">Trend Ware Nepal · Owner Hub Live Preview</text>

      <rect x="${dbx + 4}" y="${dby + 10}" width="${dbw}" height="${dbh}" rx="14" fill="rgba(0,0,0,0.48)" filter="url(#shadow)"/>
      <rect x="${dbx}" y="${dby}" width="${dbw}" height="${dbh}" rx="14" fill="#17202e" stroke="rgba(255,255,255,0.16)" stroke-width="1.5"/>
      <circle cx="${dbx + 15}" cy="${dby + 13}" r="4" fill="#ef4444" opacity="0.85"/>
      <circle cx="${dbx + 29}" cy="${dby + 13}" r="4" fill="#f59e0b" opacity="0.85"/>
      <circle cx="${dbx + 43}" cy="${dby + 13}" r="4" fill="#10b981" opacity="0.85"/>
      <rect x="${dbx + 68}" y="${dby + 6}" width="240" height="13" rx="6" fill="rgba(255,255,255,0.08)"/>
      <text x="${dbx + 322}" y="${dby + 16}" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="10.5" font-weight="600" fill="#94a3b8">Owner Hub · Computer Controls</text>

      <text x="${DESK_RECT.x}" y="${DESK_RECT.y + DESK_RECT.h + 32}" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="13" font-weight="600" fill="#cbd5e1">Owner Computer</text>
      <text x="${DESK_RECT.x + 124}" y="${DESK_RECT.y + DESK_RECT.h + 32}" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="13" font-weight="500" fill="#34d399">·  ${escapeXml(scene.syncNote)}</text>

      <g transform="translate(${arrowX}, ${arrowY})">
        <circle cx="0" cy="0" r="20" fill="rgba(16,185,129,0.16)" stroke="rgba(16,185,129,0.6)" stroke-width="1.5"/>
        <path d="M -7 0 L 6 0 M 1 -5.5 L 7 0 L 1 5.5" fill="none" stroke="#34d399" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
      </g>

      <rect x="${mbx + 4}" y="${mby + 10}" width="${mbw}" height="${mbh}" rx="28" fill="rgba(0,0,0,0.48)" filter="url(#shadow)"/>
      <rect x="${mbx}" y="${mby}" width="${mbw}" height="${mbh}" rx="28" fill="#17202e" stroke="rgba(255,255,255,0.18)" stroke-width="1.5"/>
      <rect x="${mbx + mbw / 2 - 28}" y="${mby + 4}" width="56" height="4" rx="2" fill="rgba(255,255,255,0.22)"/>

      <text x="${MOB_RECT.x + MOB_RECT.w / 2}" y="${MOB_RECT.y + MOB_RECT.h + 30}" text-anchor="middle" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="12.5" font-weight="600" fill="#94a3b8">Live Customer Mobile</text>
    </svg>
  `;
  return Buffer.from(svg);
}

async function createOwnerPosterThumbnail(): Promise<void> {
  // Capture a super clean mid-frame of Scene 02 (Dashboard + Sales Insights on left, crisp Mobile storefront on right)
  const deskImg = path.join(SHOTS_DIR, 'owner_poster_desk_clean.jpg');
  const mobImg = path.join(SHOTS_DIR, 'owner_poster_mob_clean.jpg');
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '1.5', '-i', path.join(CLIPS_DIR, '02_dashboard_metrics_desktop.mp4'), '-vframes', '1', deskImg]);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '1.5', '-i', path.join(CLIPS_DIR, '02_dashboard_metrics_mobile.mp4'), '-vframes', '1', mobImg]);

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
      <text x="46" y="64" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="14" font-weight="700" fill="#34d399" letter-spacing="2">OWNER HUB LIVE GUIDE · नेपाली</text>
      <text x="46" y="108" font-family="Noto Sans, DejaVu Sans, sans-serif" font-size="35" font-weight="800" fill="#ffffff">Owner Computer + Live Mobile Preview</text>
      <rect x="${dRect.x - 4}" y="${dRect.y - 18}" width="${dRect.w + 12}" height="${dRect.h + 30}" rx="14" fill="rgba(0,0,0,0.45)" filter="url(#pshadow)"/>
      <rect x="${dRect.x - 6}" y="${dRect.y - 26}" width="${dRect.w + 12}" height="${dRect.h + 32}" rx="14" fill="#182231" stroke="rgba(255,255,255,0.18)" stroke-width="1.5"/>
      <circle cx="${dRect.x + 10}" cy="${dRect.y - 13}" r="4" fill="#ef4444"/>
      <circle cx="${dRect.x + 24}" cy="${dRect.y - 13}" r="4" fill="#f59e0b"/>
      <circle cx="${dRect.x + 38}" cy="${dRect.y - 13}" r="4" fill="#10b981"/>
      <g transform="translate(866, 372)">
        <circle cx="0" cy="0" r="18" fill="rgba(16,185,129,0.2)" stroke="rgba(16,185,129,0.7)" stroke-width="1.5"/>
        <path d="M -6 0 L 5 0 M 1 -5 L 6 0 L 1 5" fill="none" stroke="#34d399" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
      </g>
      <rect x="${mRect.x - 6}" y="${mRect.y - 4}" width="${mRect.w + 16}" height="${mRect.h + 20}" rx="28" fill="rgba(0,0,0,0.45)" filter="url(#pshadow)"/>
      <rect x="${mRect.x - 8}" y="${mRect.y - 8}" width="${mRect.w + 16}" height="${mRect.h + 16}" rx="28" fill="#182231" stroke="rgba(255,255,255,0.2)" stroke-width="1.5"/>
    </svg>
  `);

  await sharp(svg)
    .composite([
      { input: deskBuf, left: dRect.x, top: dRect.y },
      { input: mobBuf, left: mRect.x, top: mRect.y }
    ])
    .jpeg({ quality: 90, mozjpeg: true })
    .toFile(path.join(OUT_DIR, 'owner-guide-poster.jpg'));
  console.log('[owner-assemble] Created public/guide/owner-guide-poster.jpg');
}

function buildExactBeatCaptionsVtt(
  timeline: Array<{
    scene: OwnerGuideSceneSpec;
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

function updateOwnerManifestInSource(
  finalDur: number,
  chapters: Array<{ id: string; index: string; title: string; titleNe: string; startSec: number; summary: string }>
): void {
  const filePath = path.resolve(process.cwd(), 'src/data/guideVideo.ts');
  let src = fs.readFileSync(filePath, 'utf8');
  const marker = 'export const OWNER_GUIDE_VIDEO: GuideVideoMeta = {';
  const startIdx = src.indexOf(marker);
  if (startIdx === -1) return;

  const before = src.slice(0, startIdx);
  let ownerPart = src.slice(startIdx);
  ownerPart = ownerPart.replace(/durationSeconds:\s*\d+,/, `durationSeconds: ${Math.round(finalDur)},`);
  ownerPart = ownerPart.replace(
    /chapters:\s*\[[\s\S]*?\]\s*\n\};/,
    `chapters: ${JSON.stringify(chapters, null, 2).replace(/\n/g, '\n  ')}\n};`
  );
  fs.writeFileSync(filePath, before + ownerPart, 'utf8');
  console.log('[owner-assemble] Synced OWNER_GUIDE_VIDEO exact duration & chapter timestamps in src/data/guideVideo.ts');
}

async function run(): Promise<void> {
  fs.mkdirSync(RENDER_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  type AlignedSceneTimeline = SceneAudioTimeline & { preMixedAudio?: boolean };
  const beatsPath = path.join(AUDIO_DIR, 'beats_timeline.json');
  if (!fs.existsSync(beatsPath)) throw new Error(`Missing ${beatsPath} — run align_owner_audio.ts or owner_tts.ts first.`);
  const beatsMap = JSON.parse(fs.readFileSync(beatsPath, 'utf8')) as Record<string, AlignedSceneTimeline>;
  const isAllPreMixed = OWNER_GUIDE_SCENES.every((sc) => Boolean(beatsMap[sc.id]?.preMixedAudio));

  await createOwnerPosterThumbnail();

  const deskMask = path.join(RENDER_DIR, 'mask_desk.png');
  const mobMask = path.join(RENDER_DIR, 'mask_mob.png');
  await createRoundedMaskPng(deskMask, DESK_RECT.w, DESK_RECT.h, 8);
  await createRoundedMaskPng(mobMask, MOB_RECT.w, MOB_RECT.h, 22);

  const clipMp4s: string[] = [];
  const clipDurs: number[] = [];
  const paddedWavs: string[] = [];
  const timeline: Array<{
    scene: OwnerGuideSceneSpec;
    sceneStart: number;
    speechStart: number;
    beats: Array<{ id: string; startSec: number; endSec: number }>;
  }> = [];
  let timelineCursor = 0;

  for (let i = 0; i < OWNER_GUIDE_SCENES.length; i++) {
    const scene = OWNER_GUIDE_SCENES[i];
    const isLast = i === OWNER_GUIDE_SCENES.length - 1;
    const sceneAudio = beatsMap[scene.id];
    if (!sceneAudio) throw new Error(`Missing beat timeline for ${scene.id}`);
    const isPreMixed = Boolean(sceneAudio.preMixedAudio);
    const speechDur = sceneAudio.totalSpeechSec;
    const spokenWindowDur = isPreMixed ? speechDur : speechDur + LEAD_SILENCE + TAIL_SILENCE;
    const videoClipDur = isLast ? spokenWindowDur : spokenWindowDur + FADE_SEC;

    const deskClip = path.join(CLIPS_DIR, `${scene.id}_desktop.mp4`);
    const mobClip = path.join(CLIPS_DIR, `${scene.id}_mobile.mp4`);
    const wavIn = path.join(AUDIO_DIR, `${scene.id}.wav`);
    if (!fs.existsSync(deskClip) || !fs.existsSync(mobClip) || !fs.existsSync(wavIn)) {
      throw new Error(`Missing assets for scene ${scene.id}`);
    }

    const bgPath = path.join(RENDER_DIR, `${scene.id}_bg.png`);
    await sharp(buildSplitBackdropSvg(scene)).png().toFile(bgPath);

    const sceneOut = path.join(RENDER_DIR, `${scene.id}.mp4`);
    const filterComplex =
      `[0:v]fps=${FPS},format=rgba[bg];` +
      `[1:v]fps=${FPS},scale=${DESK_RECT.w}:${DESK_RECT.h}:force_original_aspect_ratio=increase,crop=${DESK_RECT.w}:${DESK_RECT.h}:(in_w-${DESK_RECT.w})/2:0,format=rgba[v1raw];` +
      `[2:v]format=gray[m1];` +
      `[v1raw][m1]alphamerge[v1];` +
      `[3:v]fps=${FPS},scale=${MOB_RECT.w}:${MOB_RECT.h}:force_original_aspect_ratio=increase,crop=${MOB_RECT.w}:${MOB_RECT.h}:(in_w-${MOB_RECT.w})/2:0,format=rgba[v2raw];` +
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
        '-t', videoClipDur.toFixed(3),
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '20',
        '-pix_fmt', 'yuv420p',
        '-an',
        sceneOut
      ],
      { stdio: 'pipe' }
    );

    const paddedWav = path.join(RENDER_DIR, `${scene.id}_pad.wav`);
    const leadMs = Math.round(LEAD_SILENCE * 1000);
    const audioWindow = isLast ? videoClipDur : spokenWindowDur;
    const afChain = isPreMixed
      ? `aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=${audioWindow.toFixed(3)}`
      : `aresample=48000,aformat=channel_layouts=stereo,adelay=${leadMs}|${leadMs},apad=whole_dur=${audioWindow.toFixed(3)}`;
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-i', wavIn,
        '-af', afChain,
        '-t', audioWindow.toFixed(3),
        paddedWav
      ],
      { stdio: 'pipe' }
    );

    const sceneStart = timelineCursor;
    const speechStart = isPreMixed ? sceneStart : sceneStart + LEAD_SILENCE;
    timeline.push({
      scene,
      sceneStart,
      speechStart,
      beats: sceneAudio.beats.map((b) => ({ id: b.id, startSec: b.startSec, endSec: b.endSec }))
    });
    timelineCursor += audioWindow;

    clipMp4s.push(sceneOut);
    clipDurs.push(videoClipDur);
    paddedWavs.push(paddedWav);
    console.log(`[owner-assemble] Composited beat-locked scene ${scene.id} (${videoClipDur.toFixed(2)}s @ ${sceneStart.toFixed(2)}s)`);
  }

  const totalDur = timelineCursor;

  // Crossfade all 8 split-screen scenes
  const videoOnlyPath = path.join(RENDER_DIR, 'owner_video_stitched.mp4');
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

  console.log('[owner-assemble] Crossfading all 8 beat-locked split-screen scenes...');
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

  // Concatenate Nepali voiceover track
  const concatList = path.join(RENDER_DIR, 'audio_concat.txt');
  fs.writeFileSync(concatList, paddedWavs.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));
  const voiceTrackPath = path.join(RENDER_DIR, 'owner_voice_full.wav');
  execFileSync('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', concatList, '-c', 'copy', voiceTrackPath], { stdio: 'pipe' });

  const finalMp4 = path.join(OUT_DIR, 'owner-guide.mp4');
  if (isAllPreMixed) {
    console.log('[owner-assemble] Muxing beat-locked video with pre-mixed Nepali voiceover + soft BGM into public/guide/owner-guide.mp4...');
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-i', videoOnlyPath,
        '-i', voiceTrackPath,
        '-map', '0:v:0',
        '-map', '1:a:0',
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
  } else {
    // Synthesize warm soft ambient BGM bed
    const bgmPath = path.join(RENDER_DIR, 'owner_bgm_soft.wav');
    const fadeOutStart = Math.max(1, totalDur - 2.5);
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

    // Final mux -> public/guide/owner-guide.mp4 (+faststart)
    console.log('[owner-assemble] Mixing Nepali voiceover + BGM into public/guide/owner-guide.mp4...');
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
  }

  // Write MILLISECOND-EXACT per-beat Nepali & English WebVTT captions
  fs.writeFileSync(path.join(OUT_DIR, 'owner-captions-ne.vtt'), buildExactBeatCaptionsVtt(timeline, 'ne'), 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, 'owner-captions-en.vtt'), buildExactBeatCaptionsVtt(timeline, 'en'), 'utf8');
  console.log('[owner-assemble] Created exact beat-locked public/guide/owner-captions-ne.vtt & owner-captions-en.vtt');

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
  updateOwnerManifestInSource(finalDur, chapters);

  const sizeMb = (fs.statSync(finalMp4).size / (1024 * 1024)).toFixed(2);
  console.log(`[owner-assemble] SUCCESS! public/guide/owner-guide.mp4 (${finalDur.toFixed(1)}s, ${sizeMb} MB)`);
}

run().catch((err) => {
  console.error('[owner-assemble] Fatal error:', err);
  process.exit(1);
});
