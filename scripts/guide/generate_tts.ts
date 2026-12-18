/**
 * Customer Hub Walkthrough V3 — Energetic Nepali Male TTS Generator (Quota-Smart 3-Batch + DP Pause Alignment)
 * Synthesizes all 21 beats across 7 chapters using ONLY 3 Gemini TTS calls (Batches 1–3)
 * with male voice "Charon" at a brisk, lively conversational Nepali tempo, then splits each
 * batch strictly on natural inter-sentence silences via dynamic programming alignment into
 * per-beat WAVs + stitched scene WAVs + exact /tmp/guide_v3_tmp/audio/beats_timeline.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { GoogleGenAI } from '@google/genai';
import { GUIDE_SCENES, type GuideBeatSpec } from './storyboard.ts';

export const TMP_ROOT = '/tmp/guide_v3_tmp';
const AUDIO_DIR = path.join(TMP_ROOT, 'audio');
const BEATS_DIR = path.join(AUDIO_DIR, 'beats');
const BATCH_DIR = path.join(AUDIO_DIR, 'batches');
const INTER_BEAT_GAP_SEC = 0.2;
const TEMPO_POLISH = 1.07; // Brisk, engaging delivery while keeping voice natural

const MALE_VOICE_NAME = 'Charon';
const SPEECH_STYLE =
  'Energetic, upbeat, warm natural Nepali male presenter demonstrating an online fashion shop at a brisk, crisp, engaging pace with brief natural pauses between separate lines.';

// Prefer flagship gemini-3.8-flash-tts first, fallback to gemini-3.8-flash-lite-tts
const TTS_MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'] as const;
let activeModelIndex = 0;

if (!process.env.GEMINI_API_KEY) {
  throw new Error('GEMINI_API_KEY environment variable is required to generate Nepali male narration.');
}

const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
});

export interface BeatTimingEntry {
  id: string;
  startSec: number;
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

interface SilenceInterval {
  start: number;
  end: number;
  mid: number;
  dur: number;
}

function detectSilences(wavPath: string, noiseDb = -34, minDur = 0.16): SilenceInterval[] {
  const res = spawnSync(
    'ffmpeg',
    ['-i', wavPath, '-af', `silencedetect=noise=${noiseDb}dB:d=${minDur}`, '-f', 'null', '-'],
    { encoding: 'utf8' }
  );
  const stderr = res.stderr || '';
  const starts: number[] = [];
  const intervals: SilenceInterval[] = [];
  for (const line of stderr.split('\n')) {
    const mStart = line.match(/silence_start:\s*([0-9.]+)/);
    if (mStart) starts.push(parseFloat(mStart[1]));
    const mEnd = line.match(/silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/);
    if (mEnd) {
      const end = parseFloat(mEnd[1]);
      const dur = parseFloat(mEnd[2]);
      const start = starts.length > 0 ? starts.shift()! : Math.max(0, end - dur);
      intervals.push({ start, end, mid: (start + end) / 2, dur });
    }
  }
  return intervals;
}

/**
 * Picks exact (beats.length - 1) split timestamps inside [0, totalDur] aligned cleanly
 * on detected natural pauses using dynamic programming weighted by beat text lengths.
 */
function alignBeatsToSilences(wavPath: string, beats: GuideBeatSpec[]): Array<{ start: number; end: number }> {
  const totalDur = measureDurationSec(wavPath);
  const n = beats.length;
  if (n === 1) return [{ start: 0, end: totalDur }];

  // Gather candidate internal silence midpoints (try progressively softer thresholds if needed)
  let silences = detectSilences(wavPath, -34, 0.22).filter((s) => s.mid > 0.8 && s.mid < totalDur - 0.8);
  if (silences.length < n - 1) {
    silences = detectSilences(wavPath, -30, 0.14).filter((s) => s.mid > 0.6 && s.mid < totalDur - 0.6);
  }
  if (silences.length < n - 1) {
    silences = detectSilences(wavPath, -26, 0.08).filter((s) => s.mid > 0.4 && s.mid < totalDur - 0.4);
  }

  // Expected proportional split boundaries based on Devanagari spoken character weight
  const weights = beats.map((b) => Math.max(12, b.narrationNe.replace(/\s+/g, '').length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const expectedSplits: number[] = [];
  let acc = 0;
  for (let i = 0; i < n - 1; i++) {
    acc += weights[i];
    expectedSplits.push((acc / totalWeight) * totalDur);
  }

  // Build sorted candidate split points (silences + expected fallback points if sparse)
  const candidates = silences.map((s) => ({ t: s.mid, bonus: Math.min(0.6, s.dur) }));
  if (candidates.length < n - 1) {
    for (const expT of expectedSplits) {
      candidates.push({ t: expT, bonus: -1.5 });
    }
  }
  candidates.sort((a, b) => a.t - b.t);

  // DP: choose strictly increasing candidate indices c[0] < c[1] < ... < c[n-2]
  const m = candidates.length;
  const k = n - 1;
  const INF = 1e12;
  const dp: number[][] = Array.from({ length: k }, () => Array(m).fill(INF));
  const prev: number[][] = Array.from({ length: k }, () => Array(m).fill(-1));

  for (let j = 0; j < m; j++) {
    const err = Math.abs(candidates[j].t - expectedSplits[0]);
    dp[0][j] = err * err - candidates[j].bonus * 0.8;
  }

  for (let i = 1; i < k; i++) {
    const expSegDur = (weights[i] / totalWeight) * totalDur;
    for (let j = i; j < m; j++) {
      const posErr = Math.abs(candidates[j].t - expectedSplits[i]);
      const baseCost = posErr * posErr - candidates[j].bonus * 0.8;
      for (let p = i - 1; p < j; p++) {
        if (dp[i - 1][p] >= INF / 2) continue;
        const segDur = candidates[j].t - candidates[p].t;
        if (segDur < 1.8) continue; // Beat is always >= 1.8s
        const durErr = Math.abs(segDur - expSegDur);
        const cost = dp[i - 1][p] + baseCost + durErr * durErr * 1.4;
        if (cost < dp[i][j]) {
          dp[i][j] = cost;
          prev[i][j] = p;
        }
      }
    }
  }

  let bestLast = -1;
  let bestCost = INF;
  for (let j = k - 1; j < m; j++) {
    if (totalDur - candidates[j].t < 1.8) continue;
    if (dp[k - 1][j] < bestCost) {
      bestCost = dp[k - 1][j];
      bestLast = j;
    }
  }

  const chosen: number[] = [];
  if (bestLast !== -1) {
    let cur = bestLast;
    for (let i = k - 1; i >= 0; i--) {
      chosen.unshift(candidates[cur].t);
      cur = prev[i][cur];
    }
  } else {
    chosen.push(...expectedSplits);
  }

  const cuts: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (let i = 0; i < n; i++) {
    const end = i < k ? chosen[i] : totalDur;
    cuts.push({ start: cursor, end });
    cursor = end;
  }
  return cuts;
}

async function synthesizeBatchWav(batchId: string, beats: GuideBeatSpec[], outWav: string, force: boolean): Promise<void> {
  if (!force && fs.existsSync(outWav) && fs.statSync(outWav).size > 20_000) {
    console.log(`[cust-tts-v3] Reusing cached batch ${batchId} (${measureDurationSec(outWav).toFixed(2)}s)`);
    return;
  }

  const combinedText = beats.map((b) => b.narrationNe.trim()).join('\n\n');
  const rawPath = outWav.replace(/\.wav$/, '.raw.wav');

  let lastErr: unknown;
  for (let attempt = 1; attempt <= 6; attempt++) {
    const model = TTS_MODELS[activeModelIndex];
    try {
      const interaction = await audioAi.interactions.create({
        model,
        input: [
          {
            type: 'text',
            text: combinedText,
            annotations: [
              {
                type: 'speech_metadata',
                style: SPEECH_STYLE
              }
            ]
          }
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [{ voice: MALE_VOICE_NAME }]
        },
        store: false
      } as any);

      const b64 = (interaction as any)?.output_audio?.data;
      if (!b64) throw new Error('Empty TTS audio payload from interactions.create');
      const wavBuf = Buffer.from(b64, 'base64');
      if (wavBuf.length < 4000) throw new Error('Audio buffer too small');
      fs.writeFileSync(rawPath, wavBuf);

      // Resample to 48kHz stereo + brisk natural tempo polish
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-i', rawPath,
          '-af',
          `aresample=48000,aformat=channel_layouts=stereo,atempo=${TEMPO_POLISH.toFixed(2)},silenceremove=start_periods=1:start_duration=0.02:start_threshold=-55dB:detection=peak`,
          outWav
        ],
        { stdio: 'pipe' }
      );
      try {
        fs.unlinkSync(rawPath);
      } catch {
        /* ignore */
      }
      console.log(
        `[cust-tts-v3] Generated energetic Nepali male batch ${batchId} (${measureDurationSec(outWav).toFixed(2)}s, ${beats.length} beats) via ${model}`
      );
      return;
    } catch (err) {
      lastErr = err;
      const msg = (err as Error)?.message || String(err);
      const isQuota = msg.includes('per day') || msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
      if (isQuota && activeModelIndex < TTS_MODELS.length - 1) {
        activeModelIndex++;
        console.warn(`[cust-tts-v3] ${model} quota hit on ${batchId}; switching to ${TTS_MODELS[activeModelIndex]}`);
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      const waitMs = isQuota ? 14000 + attempt * 5000 : 2500 * attempt;
      console.warn(`[cust-tts-v3] Attempt ${attempt} failed for ${batchId} (${model}):`, msg.slice(0, 160));
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw lastErr;
}

async function run(): Promise<void> {
  const force = process.argv.includes('--force');
  fs.mkdirSync(BEATS_DIR, { recursive: true });
  fs.mkdirSync(BATCH_DIR, { recursive: true });

  const gapWav = path.join(BEATS_DIR, '_gap.wav');
  execFileSync(
    'ffmpeg',
    ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', INTER_BEAT_GAP_SEC.toFixed(3), gapWav],
    { stdio: 'pipe' }
  );

  // Group 7 scenes into 3 balanced batches (only 3 API calls total!)
  const batches = [
    { id: 'batch_01_ch1_2', scenes: GUIDE_SCENES.slice(0, 2) },
    { id: 'batch_02_ch3_5', scenes: GUIDE_SCENES.slice(2, 5) },
    { id: 'batch_03_ch6_7', scenes: GUIDE_SCENES.slice(5, 7) }
  ];

  for (const batch of batches) {
    const batchBeats = batch.scenes.flatMap((s) => s.beats);
    const batchWav = path.join(BATCH_DIR, `${batch.id}.wav`);
    await synthesizeBatchWav(batch.id, batchBeats, batchWav, force);

    const cuts = alignBeatsToSilences(batchWav, batchBeats);
    for (let i = 0; i < batchBeats.length; i++) {
      const beat = batchBeats[i];
      const cut = cuts[i];
      const segDur = Math.max(0.6, cut.end - cut.start);
      const beatOut = path.join(BEATS_DIR, `${beat.id}.wav`);
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-ss', cut.start.toFixed(3),
          '-t', segDur.toFixed(3),
          '-i', batchWav,
          '-af',
          'silenceremove=start_periods=1:start_duration=0.02:start_threshold=-50dB:detection=peak,areverse,silenceremove=start_periods=1:start_duration=0.02:start_threshold=-50dB:detection=peak,areverse,afade=t=in:st=0:d=0.015',
          beatOut
        ],
        { stdio: 'pipe' }
      );
      const cleanDur = measureDurationSec(beatOut);
      console.log(`  -> Split beat ${beat.id}.wav (${cleanDur.toFixed(2)}s)`);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  // Stitch per-scene WAVs + write exact beats_timeline.json
  const durations: Record<string, number> = {};
  const beatsTimeline: Record<string, SceneAudioTimeline> = {};
  let grandTotal = 0;

  for (const scene of GUIDE_SCENES) {
    const beatEntries: BeatTimingEntry[] = [];
    const concatParts: string[] = [];
    let cursor = 0;

    for (let b = 0; b < scene.beats.length; b++) {
      const beat = scene.beats[b];
      const beatWav = path.join(BEATS_DIR, `${beat.id}.wav`);
      const dur = measureDurationSec(beatWav);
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
    }

    const concatTxt = path.join(BEATS_DIR, `${scene.id}_concat.txt`);
    fs.writeFileSync(concatTxt, concatParts.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'), 'utf8');
    const sceneWav = path.join(AUDIO_DIR, `${scene.id}.wav`);
    execFileSync('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', concatTxt, '-c', 'copy', sceneWav], { stdio: 'pipe' });
    const exactSceneDur = measureDurationSec(sceneWav);

    durations[scene.id] = Number(exactSceneDur.toFixed(3));
    beatsTimeline[scene.id] = {
      sceneId: scene.id,
      totalSpeechSec: Number(exactSceneDur.toFixed(3)),
      beats: beatEntries
    };
    grandTotal += exactSceneDur;
    console.log(`[cust-tts-v3] Stitched ${scene.id}.wav (${exactSceneDur.toFixed(2)}s across ${beatEntries.length} beats)`);
  }

  fs.writeFileSync(path.join(AUDIO_DIR, 'durations.json'), JSON.stringify(durations, null, 2));
  fs.writeFileSync(path.join(AUDIO_DIR, 'beats_timeline.json'), JSON.stringify(beatsTimeline, null, 2));
  console.log(
    `[cust-tts-v3] SUCCESS! 21 energetic Nepali MALE (${MALE_VOICE_NAME}) beats across 7 scenes (${grandTotal.toFixed(2)}s speech total)`
  );
}

run().catch((err) => {
  console.error('[cust-tts-v3] Fatal error:', err);
  process.exit(1);
});
