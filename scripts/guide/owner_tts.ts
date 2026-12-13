/**
 * Generates natural Nepali narration WAV files for EVERY atomic beat across all 8 Owner Hub
 * Guide chapters using Gemini TTS (gemini-3.8-flash-lite-tts), then stitches each scene's beats
 * with crisp natural pauses and writes exact beat timestamps to beats_timeline.json so the
 * dual-browser recorder and caption generator lock visuals and subtitles to EVERY spoken word.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { GoogleGenAI } from '@google/genai';
import { OWNER_GUIDE_SCENES } from './owner_storyboard.ts';

const AUDIO_DIR = path.resolve(process.cwd(), '.owner_guide_tmp/audio');
const BEATS_DIR = path.join(AUDIO_DIR, 'beats');
const INTER_BEAT_GAP_SEC = 0.24;

const SPEECH_STYLE =
  'Warm, confident, natural everyday Nepali speaker explaining an e-commerce store Owner Dashboard to a shop owner in clear, friendly conversational Nepali at a steady, helpful pace.';

if (!process.env.GEMINI_API_KEY) {
  throw new Error('GEMINI_API_KEY environment variable is required to generate Nepali Owner Guide voiceover.');
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
});

export interface BeatTimingEntry {
  id: string;
  startSec: number; // relative to start of scene speech (0.0s)
  endSec: number;
  durSec: number;
}

export interface SceneAudioTimeline {
  sceneId: string;
  totalSpeechSec: number;
  beats: BeatTimingEntry[];
}

function measureDurationSec(filePath: string): number {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
    { encoding: 'utf8' }
  ).trim();
  const val = parseFloat(out);
  if (!Number.isFinite(val) || val <= 0) {
    throw new Error(`Invalid audio duration for ${filePath}: "${out}"`);
  }
  return val;
}

function pcmOrWavToWav(rawBuf: Buffer, mimeType: string, outPath: string): void {
  if (rawBuf.subarray(0, 4).toString('ascii') === 'RIFF') {
    fs.writeFileSync(outPath, rawBuf);
    return;
  }
  const rateMatch = /rate=(\d+)/i.exec(mimeType || '');
  const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + rawBuf.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(rawBuf.length, 40);
  fs.writeFileSync(outPath, Buffer.concat([header, rawBuf]));
}

function normalizeAndTrimBeatWav(rawWav: string, cleanWav: string): number {
  // Trim trailing digital dead-air gently and standardize to 48kHz stereo WAV for zero-click concat
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i', rawWav,
      '-af', 'aresample=48000,aformat=channel_layouts=stereo,silenceremove=start_periods=1:start_duration=0.02:start_threshold=-55dB:detection=peak',
      cleanWav
    ],
    { stdio: 'pipe' }
  );
  return measureDurationSec(cleanWav);
}

async function synthesizeBeat(id: string, text: string, cleanPath: string): Promise<{ dur: number; wasCached: boolean }> {
  if (fs.existsSync(cleanPath) && fs.statSync(cleanPath).size > 4000) {
    const dur = measureDurationSec(cleanPath);
    console.log(`[owner-tts] Cached beat ${id}.wav (${dur.toFixed(2)}s)`);
    return { dur, wasCached: true };
  }

  const rawPath = cleanPath.replace(/\.wav$/, '.raw.wav');
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [{ role: 'user', parts: [{ text, speechMetadata: { style: SPEECH_STYLE } }] }],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } }
        }
      } as any);
      const inline = (response as any)?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      const b64 = inline?.data;
      if (!b64) throw new Error('Empty TTS audio payload');
      const rawBuf = Buffer.from(b64, 'base64');
      if (rawBuf.length < 1000) throw new Error('Audio buffer too small');
      pcmOrWavToWav(rawBuf, inline?.mimeType || '', rawPath);
      const dur = normalizeAndTrimBeatWav(rawPath, cleanPath);
      try { fs.unlinkSync(rawPath); } catch { /* ignore */ }
      console.log(`[owner-tts] Generated beat ${id}.wav (${dur.toFixed(2)}s)`);
      return { dur, wasCached: false };
    } catch (err) {
      lastErr = err;
      const msg = (err as Error)?.message || String(err);
      const is429 = msg.includes('429') || msg.includes('quota') || msg.includes('rate') || msg.includes('RESOURCE_EXHAUSTED');
      const waitMs = is429 ? 16000 + attempt * 6000 : 2500 * attempt;
      console.warn(`[owner-tts] Attempt ${attempt} failed for ${id} (waiting ${(waitMs / 1000).toFixed(0)}s):`, msg.slice(0, 160));
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw lastErr;
}

async function run(): Promise<void> {
  fs.mkdirSync(BEATS_DIR, { recursive: true });

  // Create reusable 0.24s stereo 48kHz silence gap WAV
  const gapWav = path.join(BEATS_DIR, '_gap.wav');
  execFileSync(
    'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', INTER_BEAT_GAP_SEC.toFixed(3), gapWav],
    { stdio: 'pipe' }
  );

  const durations: Record<string, number> = {};
  const beatsTimeline: Record<string, SceneAudioTimeline> = {};
  let grandTotal = 0;

  for (const scene of OWNER_GUIDE_SCENES) {
    const beatEntries: BeatTimingEntry[] = [];
    const concatParts: string[] = [];
    let cursor = 0;

    for (let b = 0; b < scene.beats.length; b++) {
      const beat = scene.beats[b];
      const beatWav = path.join(BEATS_DIR, `${beat.id}.wav`);
      const { dur, wasCached } = await synthesizeBeat(beat.id, beat.narrationNe, beatWav);
      beatEntries.push({
        id: beat.id,
        startSec: Number(cursor.toFixed(3)),
        endSec: Number((cursor + dur).toFixed(3)),
        durSec: Number(dur.toFixed(3))
      });
      concatParts.push(beatWav);
      cursor += dur;
      if (b < scene.beats.length - 1) {
        concatParts.push(gapWav);
        cursor += INTER_BEAT_GAP_SEC;
      }
      if (!wasCached) {
        await new Promise((r) => setTimeout(r, 2200));
      }
    }

    // Stitch scene WAV cleanly from its beats + gaps
    const sceneConcatTxt = path.join(BEATS_DIR, `${scene.id}_concat.txt`);
    fs.writeFileSync(
      sceneConcatTxt,
      concatParts.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'),
      'utf8'
    );
    const sceneWav = path.join(AUDIO_DIR, `${scene.id}.wav`);
    execFileSync('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', sceneConcatTxt, '-c', 'copy', sceneWav], {
      stdio: 'pipe'
    });
    const exactSceneDur = measureDurationSec(sceneWav);

    durations[scene.id] = Number(exactSceneDur.toFixed(3));
    beatsTimeline[scene.id] = {
      sceneId: scene.id,
      totalSpeechSec: Number(exactSceneDur.toFixed(3)),
      beats: beatEntries
    };
    grandTotal += exactSceneDur;
    console.log(`[owner-tts] Stitched ${scene.id}.wav (${exactSceneDur.toFixed(2)}s across ${beatEntries.length} synced beats)`);
  }

  fs.writeFileSync(path.join(AUDIO_DIR, 'durations.json'), JSON.stringify(durations, null, 2));
  fs.writeFileSync(path.join(AUDIO_DIR, 'beats_timeline.json'), JSON.stringify(beatsTimeline, null, 2));
  console.log(`[owner-tts] Done! 32 exact Nepali beats stitched across ${OWNER_GUIDE_SCENES.length} scenes (${grandTotal.toFixed(2)}s total)`);
}

run().catch((err) => {
  console.error('[owner-tts] Fatal error:', err);
  process.exit(1);
});
