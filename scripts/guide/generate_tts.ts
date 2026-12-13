/**
 * Generates natural Nepali narration WAV files for every storyboard scene
 * using server-side Gemini TTS (gemini-3.8-flash-lite-tts via loopback dev endpoint
 * or direct GEMINI_API_KEY when present in shell env).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { GoogleGenAI } from '@google/genai';
import { GUIDE_SCENES } from './storyboard.ts';

const AUDIO_DIR = path.resolve(process.cwd(), '.guide_tmp/audio');
const LOCAL_TTS_URL = 'http://127.0.0.1:3000/api/dev/guide-tts';

const SPEECH_STYLE =
  'Warm, friendly, natural everyday Nepali speaker explaining an online clothing shop to a customer in clear, conversational Nepali at a relaxed, helpful pace.';

const directTtsAi = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
    })
  : null;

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

async function synthesizeBuffer(text: string): Promise<Buffer> {
  if (directTtsAi) {
    const response = await directTtsAi.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [{ role: 'user', parts: [{ text, speechMetadata: { style: SPEECH_STYLE } }] }],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } }
      }
    } as any);
    const b64 = (response as any)?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!b64) throw new Error('Empty direct TTS response');
    return Buffer.from(b64, 'base64');
  }

  const res = await fetch(LOCAL_TTS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, style: SPEECH_STYLE, voiceName: 'Kore' })
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${errText}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function synthesizeScene(id: string, text: string, outPath: string): Promise<{ dur: number; wasCached: boolean }> {
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 4000) {
    const dur = measureDurationSec(outPath);
    console.log(`[tts] Cached ${id}.wav (${dur.toFixed(2)}s)`);
    return { dur, wasCached: true };
  }

  let lastErr: unknown;
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      const wav = await synthesizeBuffer(text);
      if (wav.length < 1000) throw new Error('Audio buffer too small');
      fs.writeFileSync(outPath, wav);
      const dur = measureDurationSec(outPath);
      console.log(`[tts] Generated ${id}.wav (${dur.toFixed(2)}s)`);
      return { dur, wasCached: false };
    } catch (err) {
      lastErr = err;
      const msg = (err as Error)?.message || String(err);
      const is429 = msg.includes('429') || msg.includes('quota') || msg.includes('rate');
      const waitMs = is429 ? 16000 + attempt * 5000 : 2000 * attempt;
      console.warn(`[tts] Attempt ${attempt} failed for ${id} (waiting ${(waitMs / 1000).toFixed(0)}s):`, msg.slice(0, 140));
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw lastErr;
}

async function run(): Promise<void> {
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
  const durations: Record<string, number> = {};
  let total = 0;

  for (let i = 0; i < GUIDE_SCENES.length; i++) {
    const scene = GUIDE_SCENES[i];
    const outPath = path.join(AUDIO_DIR, `${scene.id}.wav`);
    const { dur, wasCached } = await synthesizeScene(scene.id, scene.narrationNe, outPath);
    durations[scene.id] = dur;
    total += dur;
    if (!wasCached && i < GUIDE_SCENES.length - 1) {
      await new Promise((r) => setTimeout(r, 12500));
    }
  }

  fs.writeFileSync(path.join(AUDIO_DIR, 'durations.json'), JSON.stringify(durations, null, 2));
  console.log(`[tts] Done! ${GUIDE_SCENES.length} Nepali narration clips totaling ${total.toFixed(2)}s`);
}

run().catch((err) => {
  console.error('[tts] Fatal error:', err);
  process.exit(1);
});
