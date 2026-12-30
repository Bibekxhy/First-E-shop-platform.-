/**
 * Customer Guide V6 (1080p60 Studio Edition) — Studio Asset & Voice-Priority SFX Preparation
 *  - Prepares crisp 1920x1080 studio backdrop & razor-sharp procedural 16:9 Nepali Dhaka filigree frame (zero distortion!)
 *  - Resizes extracted RGBA studio PNGs cleanly for motion-graphics compositing & live DOM pointer injection
 *  - Synthesizes ultra-clean 48kHz studio UI SFX (tap, swoosh, swipe, heart) + prepares permanent shop order chime
 *  - Synthesizes ultra-gentle Himalayan acoustic music bed (sidechain-ducked under voice)
 *  - Masters uploaded ElevenLabs Kaanchi voiceover at -16 LUFS 48kHz stereo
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
  // Crisp procedural 1920x1080 Nepali Dhaka geometric diamond filigree border in brushed gold & emerald-teal (34% alpha)
  const gold = '#f5d08a';
  const emerald = '#34d399';
  const pad = 16;
  const innerPad = 32;

  // Build repeating Dhaka diamond motifs along top, bottom, left, and right edges (keeping center 100% transparent!)
  let motifs = '';
  for (let x = 140; x <= VIDEO_W - 140; x += 48) {
    // Top edge repeating diamond weave
    motifs += `<polygon points="${x},14 ${x + 12},22 ${x},30 ${x - 12},22" fill="none" stroke="${gold}" stroke-width="1.4" opacity="0.85"/>`;
    motifs += `<polygon points="${x},18 ${x + 5},22 ${x},26 ${x - 5},22" fill="${emerald}" opacity="0.72"/>`;
    // Bottom edge repeating diamond weave
    const by = VIDEO_H - 22;
    motifs += `<polygon points="${x},${by - 8} ${x + 12},${by} ${x},${by + 8} ${x - 12},${by}" fill="none" stroke="${gold}" stroke-width="1.4" opacity="0.85"/>`;
    motifs += `<polygon points="${x},${by - 4} ${x + 5},${by} ${x},${by + 4} ${x - 5},${by}" fill="${emerald}" opacity="0.72"/>`;
  }
  for (let y = 140; y <= VIDEO_H - 140; y += 48) {
    // Left edge repeating diamond weave
    motifs += `<polygon points="22,${y - 12} 30,${y} 22,${y + 12} 14,${y}" fill="none" stroke="${gold}" stroke-width="1.4" opacity="0.85"/>`;
    motifs += `<polygon points="22,${y - 5} 26,${y} 22,${y + 5} 18,${y}" fill="${emerald}" opacity="0.72"/>`;
    // Right edge repeating diamond weave
    const rx = VIDEO_W - 22;
    motifs += `<polygon points="${rx},${y - 12} ${rx + 8},${y} ${rx},${y + 12} ${rx - 8},${y}" fill="none" stroke="${gold}" stroke-width="1.4" opacity="0.85"/>`;
    motifs += `<polygon points="${rx},${y - 5} ${rx + 4},${y} ${rx},${y + 5} ${rx - 4},${y}" fill="${emerald}" opacity="0.72"/>`;
  }

  const cornerOrnament = (tx: number, ty: number, sx: number, sy: number) => `
    <g transform="translate(${tx},${ty}) scale(${sx},${sy})">
      <path d="M 10,120 L 10,10 L 120,10" fill="none" stroke="${gold}" stroke-width="2.4"/>
      <path d="M 24,104 L 24,24 L 104,24" fill="none" stroke="${emerald}" stroke-width="1.6" opacity="0.85"/>
      <polygon points="44,44 68,26 92,44 68,62" fill="none" stroke="${gold}" stroke-width="1.8"/>
      <polygon points="44,44 26,68 44,92 62,68" fill="none" stroke="${gold}" stroke-width="1.8"/>
      <polygon points="34,34 52,34 34,52" fill="${gold}" opacity="0.75"/>
      <circle cx="44" cy="44" r="4.5" fill="${emerald}"/>
    </g>`;

  const svg = Buffer.from(
    `<svg width="${VIDEO_W}" height="${VIDEO_H}" xmlns="http://www.w3.org/2000/svg">
      <g opacity="0.34">
        <rect x="${pad}" y="${pad}" width="${VIDEO_W - pad * 2}" height="${VIDEO_H - pad * 2}" rx="8" fill="none" stroke="${gold}" stroke-width="1.4" opacity="0.65"/>
        <rect x="${innerPad}" y="${innerPad}" width="${VIDEO_W - innerPad * 2}" height="${VIDEO_H - innerPad * 2}" rx="6" fill="none" stroke="${emerald}" stroke-width="1.1" opacity="0.5"/>
        ${motifs}
        ${cornerOrnament(0, 0, 1, 1)}
        ${cornerOrnament(VIDEO_W, 0, -1, 1)}
        ${cornerOrnament(0, VIDEO_H, 1, -1)}
        ${cornerOrnament(VIDEO_W, VIDEO_H, -1, -1)}
      </g>
    </svg>`
  );

  await sharp(svg).png().toFile(outPng);
}

async function buildHostCornerBadge(outPng: string): Promise<void> {
  // Circular emerald-gold framed host portrait badge (148x148) for unobtrusive bottom-left corner hosting
  const size = 148;
  const inner = 126;
  const circleMask = Buffer.from(
    `<svg width="${inner}" height="${inner}" xmlns="http://www.w3.org/2000/svg">
      <circle cx="${inner / 2}" cy="${inner / 2}" r="${inner / 2}" fill="white"/>
    </svg>`
  );
  // Crop portrait upper chest & smiling face tightly
  const avatarCrop = await sharp(UPLOADED.hostAvatar)
    .extract({ left: 200, top: 60, width: 620, height: 620 })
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

  // 5. Real Shop Order Confirmation Chime (trimmed cleanly from permanent public/assets/audio/order-placed.mp3!)
  execFileSync(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-i', UPLOADED.orderChimeAudio,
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
          <stop offset="0%" stop-color="rgba(4,10,16,0.20)"/>
          <stop offset="72%" stop-color="rgba(4,10,16,0.38)"/>
          <stop offset="100%" stop-color="rgba(2,6,12,0.75)"/>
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

  // 2. Crisp procedural 16:9 Dhaka filigree overlay (non-stretched!)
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

  // 5. Master user's ElevenLabs Kaanchi voiceover at -16 LUFS 48kHz stereo WAV (delayed by LEAD_IN_SEC)
  execFileSync(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-i', UPLOADED.voiceMp3,
      '-af', 'aresample=48000,aformat=channel_layouts=stereo,loudnorm=I=-16:TP=-1.5:LRA=11,adelay=250|250,apad=whole_dur=' + TOTAL_VIDEO_DUR_SEC.toFixed(3),
      '-t', TOTAL_VIDEO_DUR_SEC.toFixed(3),
      path.join(SFX_DIR, 'voice_master.wav')
    ],
    { stdio: 'pipe' }
  );

  console.log('[v5-assets] Prepared 1080p studio backdrop, 16:9 Dhaka filigree frame, PNG stickers, mastered Kaanchi voice & studio SFX!');
}

run().catch((err) => {
  console.error('[v5-assets] Fatal error:', err);
  process.exit(1);
});
