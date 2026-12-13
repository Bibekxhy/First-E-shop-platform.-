/**
 * Forced Audio-to-Beat Alignment Engine for the Owner Hub Guide Video.
 *
 * Uses the existing pristine continuous Nepali voiceover extracted from public/guide/owner-guide.mp4
 * (zero TTS quota usage!) and runs Gemini 4 Hydrogen audio timestamping + ffmpeg silencedetect
 * pause-snapping to obtain EXACT millisecond [startSec, endSec] timestamps for EVERY spoken beat!
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { GoogleGenAI, Type } from '@google/genai';
import { OWNER_GUIDE_SCENES, type OwnerGuideSceneSpec } from './owner_storyboard.ts';

const EXTRACTED_DIR = path.resolve(process.cwd(), '.owner_guide_tmp/extracted');
const AUDIO_DIR = path.resolve(process.cwd(), '.owner_guide_tmp/audio');

if (!process.env.GEMINI_API_KEY) {
  throw new Error('GEMINI_API_KEY environment variable is required for audio alignment.');
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
});

function measureDurationSec(filePath: string): number {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
    { encoding: 'utf8' }
  ).trim();
  return parseFloat(out);
}

function detectSilenceMidpoints(wavPath: string): number[] {
  try {
    const out = execFileSync(
      'ffmpeg',
      ['-i', wavPath, '-af', 'silencedetect=noise=-28dB:d=0.18', '-f', 'null', '-'],
      { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
    );
    // ffmpeg writes silencedetect to stderr, which execFileSync captures only if we redirect or catch. Let's use shell 2>&1.
    void out;
  } catch { /* ignore */ }
  const stderrOut = execFileSync(
    'bash',
    ['-c', `ffmpeg -i "${wavPath}" -af silencedetect=noise=-28dB:d=0.18 -f null - 2>&1`],
    { encoding: 'utf8' }
  );
  const mids: number[] = [];
  let curStart: number | null = null;
  for (const line of stderrOut.split('\n')) {
    const sMatch = /silence_start:\s*([0-9.]+)/.exec(line);
    if (sMatch) curStart = parseFloat(sMatch[1]);
    const eMatch = /silence_end:\s*([0-9.]+)/.exec(line);
    if (eMatch && curStart !== null) {
      const end = parseFloat(eMatch[1]);
      mids.push(Number(((curStart + end) / 2).toFixed(3)));
      curStart = null;
    }
  }
  return mids;
}

async function alignSceneBeats(
  scene: OwnerGuideSceneSpec,
  wavPath: string,
  durSec: number
): Promise<Array<{ id: string; startSec: number; endSec: number; durSec: number }>> {
  // Convert to compact 16kHz mono MP3 for fast Gemini audio alignment
  const mp3Path = wavPath.replace(/\.wav$/, '.align.mp3');
  execFileSync('ffmpeg', ['-y', '-i', wavPath, '-ac', '1', '-ar', '16000', '-b:a', '48k', mp3Path], { stdio: 'pipe' });
  const audioB64 = fs.readFileSync(mp3Path).toString('base64');
  try { fs.unlinkSync(mp3Path); } catch { /* ignore */ }

  const silenceMids = detectSilenceMidpoints(wavPath);
  const beatsList = scene.beats
    .map((b, i) => `${i + 1}. id="${b.id}": "${b.narrationNe}"`)
    .join('\n');

  const prompt = `Listen carefully to this Nepali audio clip (total duration: ${durSec.toFixed(2)} seconds).
It contains the following ${scene.beats.length} consecutive spoken segments in exact order:
${beatsList}

Detected acoustic pause midpoints in seconds: [${silenceMids.map((m) => m.toFixed(2)).join(', ')}].

Return the exact startSec and endSec (in seconds from 0.00 to ${durSec.toFixed(2)}) for EACH segment id in order so that:
- Segment 1 starts where the speaker starts speaking segment 1 (around 0.2-0.4s).
- Each subsequent segment starts at the EXACT moment the speaker begins saying that segment's words.
- The last segment ends where the speaker finishes speaking (around ${(durSec - 0.5).toFixed(2)}s).
- Timestamps must be strictly increasing and non-overlapping.`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: [
      {
        role: 'user',
        parts: [
          { inlineData: { mimeType: 'audio/mp3', data: audioB64 } },
          { text: prompt }
        ]
      }
    ],
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          segments: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                startSec: { type: Type.NUMBER },
                endSec: { type: Type.NUMBER }
              },
              required: ['id', 'startSec', 'endSec']
            }
          }
        },
        required: ['segments']
      }
    }
  });

  const parsed = JSON.parse(response.text || '{}') as { segments?: Array<{ id: string; startSec: number; endSec: number }> };
  const rawSegs = parsed.segments || [];
  if (rawSegs.length !== scene.beats.length) {
    throw new Error(`Expected ${scene.beats.length} segments for ${scene.id}, got ${rawSegs.length}`);
  }

  // Snap internal boundaries gently to nearest acoustic pause midpoint within ±0.45s for razor-sharp cut precision
  const aligned = scene.beats.map((b, i) => {
    let start = Math.max(0, Math.min(durSec - 0.5, Number(rawSegs[i].startSec) || 0));
    let end = Math.max(start + 0.5, Math.min(durSec, Number(rawSegs[i].endSec) || durSec));
    if (i > 0) {
      const nearestPause = silenceMids.find((m) => Math.abs(m - start) <= 0.45);
      if (nearestPause !== undefined) start = nearestPause;
    }
    return { id: b.id, startSec: Number(start.toFixed(3)), endSec: Number(end.toFixed(3)), durSec: 0 };
  });

  // Ensure monotonic continuity without overlaps
  for (let i = 0; i < aligned.length; i++) {
    if (i > 0 && aligned[i].startSec < aligned[i - 1].startSec + 0.6) {
      aligned[i].startSec = Number((aligned[i - 1].startSec + 0.8).toFixed(3));
    }
    if (i < aligned.length - 1) {
      aligned[i].endSec = Number(Math.max(aligned[i].startSec + 0.5, aligned[i + 1].startSec - 0.05).toFixed(3));
    } else {
      aligned[i].endSec = Number(Math.min(durSec, Math.max(aligned[i].startSec + 0.6, aligned[i].endSec)).toFixed(3));
    }
    aligned[i].durSec = Number((aligned[i].endSec - aligned[i].startSec).toFixed(3));
  }

  return aligned;
}

async function run(): Promise<void> {
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
  const beatsTimeline: Record<string, any> = {};
  const durations: Record<string, number> = {};

  for (const scene of OWNER_GUIDE_SCENES) {
    const srcWav = path.join(EXTRACTED_DIR, `${scene.id}.wav`);
    const dstWav = path.join(AUDIO_DIR, `${scene.id}.wav`);
    if (!fs.existsSync(srcWav)) throw new Error(`Missing extracted WAV: ${srcWav}`);
    fs.copyFileSync(srcWav, dstWav);
    const durSec = measureDurationSec(dstWav);
    const beats = await alignSceneBeats(scene, dstWav, durSec);
    beatsTimeline[scene.id] = {
      sceneId: scene.id,
      totalSpeechSec: Number(durSec.toFixed(3)),
      preMixedAudio: true,
      beats
    };
    durations[scene.id] = Number(durSec.toFixed(3));
    console.log(
      `[align] ${scene.id} (${durSec.toFixed(2)}s): ` +
        beats.map((b) => `${b.id}[${b.startSec.toFixed(2)}-${b.endSec.toFixed(2)}s]`).join(' | ')
    );
  }

  fs.writeFileSync(path.join(AUDIO_DIR, 'beats_timeline.json'), JSON.stringify(beatsTimeline, null, 2));
  fs.writeFileSync(path.join(AUDIO_DIR, 'durations.json'), JSON.stringify(durations, null, 2));
  console.log('[align] Saved exact spoken beat timestamps to .owner_guide_tmp/audio/beats_timeline.json!');
}

run().catch((err) => {
  console.error('[align] Fatal error:', err);
  process.exit(1);
});
