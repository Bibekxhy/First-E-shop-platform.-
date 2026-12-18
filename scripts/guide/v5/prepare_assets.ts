/**
 * Customer Guide V5 — Studio Asset & Voice-Priority SFX Preparation
 *  - Prepares crisp 1920x1080 studio backdrop & proper 16:9 Nepali Dhaka filigree frame (non-stretched!)
 *  - Resizes uploaded transparent PNGs cleanly for motion-graphics compositing & live DOM pointer injection
 *  - Synthesizes ultra-clean 48kHz studio UI SFX (tap, swoosh, swipe, heart) + prepares real shop order chime
 *  - Synthesizes ultra-gentle Himalayan acoustic music bed (will be sidechain-ducked under voice)
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import {
  ASSETS_DIR,
  SFX_DIR,
  TMP_ROOT,
  TOTAL_VIDEO_DUR_SEC,
  UPLOADED,
  VIDEO_H,
  VIDEO_W
} from './timeline.ts';

async function build16x9DhakaOverlay(outPng: string): Promise<void> {
  // Source Dhaka frame is 1024x1024 square with rich filigree along outer ~130px border.
  // Extract 4 corners (240x240 each) + thin top/bottom/left/right edge strips so it frames 1920x1080 with ZERO aspect distortion!
  const src = UPLOADED.dhakaFrame;
  const cornerSize = 230;
  const edgeThick = 92;

  const [tl, tr, bl, br, topMid, botMid, leftMid, rightMid] = await Promise.all([
    sharp(src).extract({ left: 0, top: 0, width: cornerSize, height: cornerSize }).png().toBuffer(),
    sharp(src).extract({ left: 1024 - cornerSize, top: 0, width: cornerSize, height: cornerSize }).png().toBuffer(),
    sharp(src).extract({ left: 0, top: 1024 - cornerSize, width: cornerSize, height: cornerSize }).png().toBuffer(),
    sharp(src).extract({ left: 1024 - cornerSize, top: 1024 - cornerSize, width: cornerSize, height: cornerSize }).png().toBuffer(),
    sharp(src)
      .extract({ left: cornerSize, top: 0, width: 1024 - cornerSize * 2, height: edgeThick })
      .resize(VIDEO_W - cornerSize * 2, edgeThick, { fit: 'fill' })
      .png()
      .toBuffer(),
    sharp(src)
      .extract({ left: cornerSize, top: 1024 - edgeThick, width: 1024 - cornerSize * 2, height: edgeThick })
      .resize(VIDEO_W - cornerSize * 2, edgeThick, { fit: 'fill' })
      .png()
      .toBuffer(),
    sharp(src)
      .extract({ left: 0, top: cornerSize, width: edgeThick, height: 1024 - cornerSize * 2 })
      .resize(edgeThick, VIDEO_H - cornerSize * 2, { fit: 'fill' })
      .png()
      .toBuffer(),
    sharp(src)
      .extract({ left: 1024 - edgeThick, top: cornerSize, width: edgeThick, height: 1024 - cornerSize * 2 })
      .resize(edgeThick, VIDEO_H - cornerSize * 2, { fit: 'fill' })
      .png()
      .toBuffer()
  ]);

  const rawFrame = await sharp({
    create: { width: VIDEO_W, height: VIDEO_H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }
  })
    .composite([
      { input: topMid, left: cornerSize, top: 0 },
      { input: botMid, left: cornerSize, top: VIDEO_H - edgeThick },
      { input: leftMid, left: 0, top: cornerSize },
      { input: rightMid, left: VIDEO_W - edgeThick, top: cornerSize },
      { input: tl, left: 0, top: 0 },
      { input: tr, left: VIDEO_W - cornerSize, top: 0 },
      { input: bl, left: 0, top: VIDEO_H - cornerSize },
      { input: br, left: VIDEO_W - cornerSize, top: VIDEO_H - cornerSize }
    ])
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  // Softly dial alpha to ~32% so the gold/emerald filigree elevates the dark luxury studio backdrop subtly
  const buf = Buffer.from(rawFrame.data);
  for (let i = 3; i < buf.length; i += 4) {
    buf[i] = Math.round(buf[i] * 0.34);
  }

  await sharp(buf, { raw: { width: VIDEO_W, height: VIDEO_H, channels: 4 } }).png().toFile(outPng);
}

async function buildHostCornerBadge(outPng: string): Promise<void> {
  // Circular emerald-gold framed host portrait badge (136x136) for unobtrusive bottom-left corner hosting
  const size = 148;
  const inner = 126;
  const circleMask = Buffer.from(
    `<svg width="${inner}" height="${inner}" xmlns="http://www.w3.org/2000/svg">
      <circle cx="${inner / 2}" cy="${inner / 2}" r="${inner / 2}" fill="white"/>
    </svg>`
  );
  // Crop portrait upper chest & smiling face tightly
  const avatarCrop = await sharp(UPLOADED.hostAvatar)
    .extract({ left: 170, top: 55, width: 684, height: 684 })
    .resize(inner, inner, { fit: 'cover' })
    .composite([{ input: circleMask, blend: 'dest-in' }])
    .png()
    .toBuffer();

  const ringSvg = Buffer.from(
    `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="hbg" cx="50%" cy="35%" r="65%">
          <stop offset="0%" stop-color="#1e2f38"/>
          <stop offset="100%" stop-color="#0b141c"/>
        </radialGradient>
        <linearGradient id="hring" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#34d399"/>
          <stop offset="50%" stop-color="#f5d08a"/>
          <stop offset="100%" stop-color="#10b981"/>
        </linearGradient>
        <filter id="hsh" x="-15%" y="-15%" width="130%" height="130%">
          <feGaussianBlur stdDeviation="5"/>
        </filter>
      </defs>
      <circle cx="${size / 2}" cy="${size / 2 + 4}" r="${inner / 2 + 4}" fill="rgba(0,0,0,0.55)" filter="url(#hsh)"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${inner / 2 + 4}" fill="url(#hbg)" stroke="url(#hring)" stroke-width="3.5"/>
    </svg>`
  );

  const offset = Math.round((size - inner) / 2);
  await sharp(ringSvg)
    .composite([{ input: avatarCrop, left: offset, top: offset }])
    .png()
    .toFile(outPng);
}

function buildStudioSfx(): void {
  fs.mkdirSync(SFX_DIR, { recursive: true });

  // 1. Soft rounded UI Tap Pop (65ms clean organic click-pop)
  execFileSync(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi',
      '-i', "aevalsrc='0.55*sin(2*PI*(620-340*t/0.065)*t)*exp(-48*t)+0.22*sin(2*PI*1280*t)*exp(-75*t)':s=48000:d=0.075",
      '-af', 'aformat=channel_layouts=stereo,highpass=f=140,lowpass=f=4200,afade=t=in:st=0:d=0.004,afade=t=out:st=0.045:d=0.03,volume=0.52',
      path.join(SFX_DIR, 'tap.wav')
    ],
    { stdio: 'pipe' }
  );

  // 2. Soft Airy Drawer / Modal Swoosh (240ms warm filtered breath glide)
  execFileSync(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi',
      '-i', 'anoisesrc=color=pink:r=48000:d=0.26',
      '-af', 'aformat=channel_layouts=stereo,bandpass=f=520:width_type=h:w=420,afade=t=in:st=0:d=0.08,afade=t=out:st=0.11:d=0.15,volume=0.36',
      path.join(SFX_DIR, 'swoosh.wav')
    ],
    { stdio: 'pipe' }
  );

  // 3. Light Swipe Flick (150ms crisp upward airy flick)
  execFileSync(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi',
      '-i', "aevalsrc='0.28*sin(2*PI*(320+760*t/0.14)*t)*sin(PI*t/0.14)*exp(-14*t)':s=48000:d=0.15",
      '-af', 'aformat=channel_layouts=stereo,lowpass=f=2400,afade=t=in:st=0:d=0.01,afade=t=out:st=0.09:d=0.06,volume=0.45',
      path.join(SFX_DIR, 'swipe.wav')
    ],
    { stdio: 'pipe' }
  );

  // 4. Delicate Wishlist Heart Sparkle Chime (280ms warm major-fifth bell ping)
  execFileSync(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi',
      '-i', "aevalsrc='0.34*sin(2*PI*880*t)*exp(-11*t)+0.28*sin(2*PI*1318.5*t)*exp(-10*max(0,t-0.055))*gte(t,0.055)':s=48000:d=0.34",
      '-af', 'aformat=channel_layouts=stereo,lowpass=f=3800,afade=t=in:st=0:d=0.005,afade=t=out:st=0.22:d=0.12,volume=0.46',
      path.join(SFX_DIR, 'heart.wav')
    ],
    { stdio: 'pipe' }
  );

  // 5. Real Shop Order Confirmation Chime (trimmed cleanly from the shop's own mixkit notification WAV!)
  execFileSync(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-i', UPLOADED.orderChimeWav,
      '-af', 'aresample=48000,aformat=channel_layouts=stereo,atrim=0:1.6,afade=t=out:st=1.25:d=0.35,volume=0.58',
      path.join(SFX_DIR, 'order_chime.wav')
    ],
    { stdio: 'pipe' }
  );

  // 6. Soft Himalayan Acoustic Ambient Bed (ultra-warm, calm, mixed well below narrator & sidechain-ducked)
  const bgmDur = TOTAL_VIDEO_DUR_SEC + 0.5;
  const fadeOut = Math.max(1, TOTAL_VIDEO_DUR_SEC - 2.4);
  const melodyFreq =
    `if(lt(mod(t,8),1.6),329.63,` +
    `if(lt(mod(t,8),3.0),369.99,` +
    `if(lt(mod(t,8),4.6),415.30,` +
    `if(lt(mod(t,8),6.0),493.88,` +
    `if(lt(mod(t,8),7.0),415.30,369.99)))))`;
  const noteEnv = `sin(PI*mod(t,1.6)/1.6)*sin(PI*mod(t,1.6)/1.6)`;
  const flute = `0.09*sin(2*PI*(${melodyFreq})*t + 0.05*sin(2*PI*4.5*t))*(0.35+0.65*(${noteEnv}))`;
  const drone =
    `0.14*sin(2*PI*164.81*t)*(0.7+0.3*sin(2*PI*0.11*t))` +
    `+0.10*sin(2*PI*246.94*t)*(0.65+0.35*sin(2*PI*0.08*t+1.2))` +
    `+0.06*sin(2*PI*329.63*t)*(0.6+0.4*sin(2*PI*0.06*t+2.1))`;
  const pluck = `0.045*sin(2*PI*246.94*t)*exp(-4.8*mod(t,0.8))`;

  execFileSync(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi',
      '-i', `aevalsrc='${drone}+${flute}+${pluck}|${drone}+0.92*(${flute})+0.85*(${pluck})':s=48000:d=${bgmDur.toFixed(3)}`,
      '-af', `lowpass=f=880,highpass=f=90,aecho=0.8:0.72:48:0.20,afade=t=in:st=0:d=1.8,afade=t=out:st=${fadeOut.toFixed(2)}:d=2.4,volume=0.22`,
      path.join(SFX_DIR, 'bgm_bed.wav')
    ],
    { stdio: 'pipe' }
  );
}

async function run(): Promise<void> {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  fs.mkdirSync(ASSETS_DIR, { recursive: true });

  // 1. 1920x1080 Studio Backdrop with subtle dark center vignette so screens pop sharply
  const vignetteSvg = Buffer.from(
    `<svg width="${VIDEO_W}" height="${VIDEO_H}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="vig" cx="50%" cy="52%" r="68%">
          <stop offset="0%" stop-color="rgba(4,10,16,0.18)"/>
          <stop offset="72%" stop-color="rgba(4,10,16,0.34)"/>
          <stop offset="100%" stop-color="rgba(2,6,12,0.72)"/>
        </radialGradient>
      </defs>
      <rect width="${VIDEO_W}" height="${VIDEO_H}" fill="url(#vig)"/>
    </svg>`
  );
  await sharp(UPLOADED.studioBg)
    .resize(VIDEO_W, VIDEO_H, { fit: 'cover', position: 'center' })
    .composite([{ input: vignetteSvg }])
    .png()
    .toFile(path.join(ASSETS_DIR, 'studio_bg_1080p.png'));

  // 2. 16:9 Dhaka filigree overlay (non-stretched!)
  await build16x9DhakaOverlay(path.join(ASSETS_DIR, 'dhaka_overlay_1080p.png'));

  // 3. Resized crisp motion-graphics PNG stickers
  await Promise.all([
    buildHostCornerBadge(path.join(ASSETS_DIR, 'host_corner_badge.png')),
    sharp(UPLOADED.hostAvatar).resize(540, 540, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(path.join(ASSETS_DIR, 'host_hero.png')),
    sharp(UPLOADED.codShield).resize(220, 220, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(path.join(ASSETS_DIR, 'cod_shield.png')),
    sharp(UPLOADED.parcelBox).resize(240, 240, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(path.join(ASSETS_DIR, 'parcel_box.png')),
    // Compact high-DPI PNGs for live Chromium DOM cursor/swipe injection
    sharp(UPLOADED.pointerHand).resize(128, 128, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(path.join(ASSETS_DIR, 'pointer_hand_dom.png')),
    sharp(UPLOADED.swipeHand).resize(140, 140, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(path.join(ASSETS_DIR, 'swipe_hand_dom.png'))
  ]);

  // 4. Studio SFX & Himalayan ambient bed
  buildStudioSfx();

  // 5. Master user's ElevenLabs voiceover to clean 48kHz stereo WAV (delayed by LEAD_IN_SEC)
  execFileSync(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-i', UPLOADED.voiceMp3,
      '-af', 'aresample=48000,aformat=channel_layouts=stereo,loudnorm=I=-15:TP=-1.2:LRA=9,adelay=250|250,apad=whole_dur=' + TOTAL_VIDEO_DUR_SEC.toFixed(3),
      '-t', TOTAL_VIDEO_DUR_SEC.toFixed(3),
      path.join(SFX_DIR, 'voice_master.wav')
    ],
    { stdio: 'pipe' }
  );

  console.log('[v5-assets] Prepared 1080p studio backdrop, 16:9 Dhaka frame, PNG stickers, mastered voice & studio SFX!');
}

run().catch((err) => {
  console.error('[v5-assets] Fatal error:', err);
  process.exit(1);
});
