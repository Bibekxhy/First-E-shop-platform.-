/**
 * Short-lived security state that must survive a restart: pending e-mail codes, reset tokens, wrong-code / wrong-PIN counters, "ask for a code" limits.
 * Without this, every restart (a deploy, a crash, the host moving the app) erased the lockouts - and threw away codes the owner had just been e-mailed.
 *
 * Each part registers a `dump` (what to keep) and a `load` (how to put it back, dropping whatever has expired).
 * The file is written atomically (temp file + rename), only when something changed, and once more on a planned stop.
 * A missing, empty or damaged file is simply ignored: the shop starts with clean counters, exactly as before this existed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { saveVolatilePartsInSupabase } from '../db/supabaseRepo.ts';
import { enqueueSupabaseWrite } from '../db/supabaseWriteQueue.ts';

export interface VolatilePart { dump(now: number): unknown; load(data: unknown, now: number): void }

export function createVolatileState(file: string, opts: { now?: () => number } = {}) {
  const now = opts.now || Date.now;
  const parts = new Map<string, VolatilePart>();
  let last = '';
  let timer: NodeJS.Timeout | null = null;
  const api = {
    register(name: string, part: VolatilePart) { parts.set(name, part); },
    hydrateParts(remoteParts: Record<string, unknown>): number {
      if (!remoteParts || typeof remoteParts !== 'object') return 0;
      let n = 0;
      const t = now();
      for (const [name, part] of parts) {
        if (!(name in remoteParts)) continue;
        try { part.load(remoteParts[name], t); n++; } catch { /* skip damaged part */ }
      }
      last = '';
      return n;
    },
    /** put the saved state back; returns how many parts were restored (a damaged part is skipped, never fatal) */
    load(): number {
      let raw: any;
      try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return 0; }
      if (!raw || typeof raw !== 'object' || Number(raw.v) !== 1 || typeof raw.parts !== 'object' || !raw.parts) return 0;
      let n = 0; const t = now();
      for (const [name, part] of parts) {
        if (!(name in raw.parts)) continue;
        try { part.load(raw.parts[name], t); n++; } catch { /* skip this part, keep the others */ }
      }
      last = ''; // the next save() writes the cleaned-up state
      return n;
    },
    /** write now if anything changed since the last write; returns true when a file was written */
    save(): boolean {
      const t = now(); const out: Record<string, unknown> = {};
      for (const [name, part] of parts) { try { out[name] = part.dump(t); } catch { /* leave this part out */ } }
      const json = JSON.stringify({ v: 1, parts: out });
      if (json === last) return false;
      enqueueSupabaseWrite('volatile_security_parts', () => saveVolatilePartsInSupabase(out), { label: 'saveVolatileParts' });
      try {
        const tmp = `${file}.${process.pid}.tmp`;
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(tmp, json, { mode: 0o600 });
        fs.renameSync(tmp, file);
        last = json; return true;
      } catch {
        last = json;
        return false;
      }
    },
    start(everyMs = 15_000) { if (!timer) { timer = setInterval(() => api.save(), everyMs); timer.unref?.(); } },
    stop() { if (timer) { clearInterval(timer); timer = null; } },
  };
  return api;
}

// ── helpers to describe the usual shapes ──
const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === 'object' && !Array.isArray(x);

/** a Map<string, V>: keep the entries `keep` says are still alive; on load, take only well-formed ones */
export function mapPart<V>(m: Map<string, V>, keep: (v: V, now: number) => boolean, valid: (v: unknown) => v is V, max = 20000): VolatilePart {
  return {
    dump: (now) => [...m.entries()].filter(([, v]) => keep(v, now)).slice(-max),
    load: (data, now) => {
      if (!Array.isArray(data)) return;
      for (const e of data.slice(-max)) {
        if (!Array.isArray(e) || typeof e[0] !== 'string' || !valid(e[1]) || !keep(e[1], now)) continue;
        m.set(e[0], e[1]);
      }
    },
  };
}
/** a Map<string, number[]> of event times, each kept for `ms` */
export const timesPart = (m: Map<string, number[]>, ms: number, max = 20000): VolatilePart => mapPart<number[]>(
  m, (a, now) => a.some((t) => now - t < ms), (v): v is number[] => Array.isArray(v) && v.every((t) => typeof t === 'number' && Number.isFinite(t)), max);
export const isRecord = isObj;
