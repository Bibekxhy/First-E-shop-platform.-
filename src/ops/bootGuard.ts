// Crash and Error Detection + Incident Recovery: remembers every start of the server (it survives restarts) to spot a crash LOOP.
//   * a marker file exists while the server runs; if it is still there at the next start, the last run ended badly (crash / kill)
//   * 3 starts within 10 minutes, at least 2 of them after a bad end = crash loop => SAFE MODE:
//     the shop itself keeps serving customers, but the extra background jobs (cloud sync, backups, e-mail worker) stay off,
//     so a faulty job cannot keep crashing the shop. Safe mode ends by itself after 10 minutes of stable running, or the owner clears it.
import fs from 'node:fs';
import path from 'node:path';
import type { Check } from './health';
import { recordBootHistoryInSupabase } from '../db/supabaseRepo.ts';

interface Boot { t: number; unclean: boolean; crashed?: boolean } // crashed = the previous run ended badly AND it had recorded a real crash (uncaught error). A plain forced stop (host redeploy / kill) is unclean but not crashed.
const LOOP_WINDOW = 10 * 60_000;
const LOOP_STARTS = 3;
const LOOP_UNCLEAN = 2;     // bad ends WITH a recorded crash needed for a loop
const LOOP_KILLED = 5;      // forced stops without any recorded crash: only a long run of them counts (hosts like AI Studio stop the app on every redeploy)
const STABLE_AFTER = 10 * 60_000;

export const createBootGuard = (dataDir: string, now: () => number = Date.now) => {
  const dir = path.join(dataDir, 'ops');
  const file = path.join(dir, 'boots.json');
  const marker = path.join(dir, '.running');
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* best effort on read-only fs */ }
  let boots: Boot[] = [];
  let lastCrash: { t: string; message: string } | null = null;
  let lastCrashMs = 0; // when the last real crash was recorded
  let resetAt = 0; // crashes before this moment no longer count (the owner cleared safe mode)
  try { const r = JSON.parse(fs.readFileSync(file, 'utf8')); boots = Array.isArray(r.boots) ? r.boots : []; lastCrash = r.lastCrash || null; resetAt = Number(r.resetAt) || 0; lastCrashMs = Number(r.lastCrashMs) || 0; } catch { /* first start */ }
  const save = () => { try { fs.writeFileSync(file + '.tmp', JSON.stringify({ boots: boots.slice(-50), lastCrash, resetAt, lastCrashMs })); fs.renameSync(file + '.tmp', file); } catch { /* best effort */ } };

  const startedAt = now();
  const unclean = fs.existsSync(marker);
  const prevT = boots.length ? boots[boots.length - 1].t : 0;
  const crashed = unclean && lastCrashMs >= prevT && lastCrashMs > resetAt && lastCrashMs > 0;
  boots.push({ t: startedAt, unclean, crashed });
  try { fs.writeFileSync(marker, String(process.pid)); } catch { /* best effort */ }
  save();

  const recent = () => boots.filter((b) => startedAt - b.t <= LOOP_WINDOW && b.t > resetAt);
  // a loop = this start FOLLOWS a bad end, and there were several quick starts with bad ends. A planned restart never starts safe mode.
  let safeMode = unclean && recent().length >= LOOP_STARTS && (recent().filter((b) => b.crashed).length >= LOOP_UNCLEAN || recent().filter((b) => b.unclean).length >= LOOP_KILLED);
  let safeModeSince: number | null = safeMode ? startedAt : null;
  let clearedBy: string | null = null;
  void recordBootHistoryInSupabase({
    id: `boot_${startedAt}_${process.pid}`,
    startedAt: new Date(startedAt).toISOString(),
    cleanStop: !unclean,
    safeMode,
    note: crashed ? 'previous_crashed' : unclean ? 'previous_unclean' : 'normal'
  }).catch(() => { /* best effort */ });

  const checkStable = () => {
    if (safeMode && now() - startedAt >= STABLE_AFTER) { safeMode = false; clearedBy = 'stable for 10 minutes'; }
  };
  const timer = setInterval(checkStable, 30_000); timer.unref();

  return {
    /** background jobs call this before they run */
    jobsAllowed: () => { checkStable(); return !safeMode; },
    isSafeMode: () => { checkStable(); return safeMode; },
    clearSafeMode: (by = 'owner') => {
      const was = safeMode;
      safeMode = false;
      clearedBy = by;
      resetAt = now();
      lastCrash = null; lastCrashMs = 0;
      boots = boots.map((b) => b.t <= resetAt ? { ...b, unclean: false } : b);
      save();
      return was;
    },
    /** the server is stopping on purpose (SIGTERM / SIGINT): the next start is a normal start */
    markClean: () => { try { fs.unlinkSync(marker); } catch { /* already gone */ } },
    noteCrash: (err: any) => {
      lastCrashMs = now();
      lastCrash = { t: new Date(now()).toISOString(), message: String(err?.message || err).replace(/\s+/g, ' ').slice(0, 200) };
      save();
    },
    checkStable,
    status: () => {
      checkStable();
      return {
        safeMode, safeModeSince: safeModeSince ? new Date(safeModeSince).toISOString() : null, clearedBy,
        startedAt: new Date(startedAt).toISOString(), previousRunEndedBadly: unclean, previousRunCrashed: crashed,
        startsLast10Min: recent().length, badEndsLast10Min: recent().filter((b) => b.unclean).length,
        badEndsLast24h: boots.filter((b) => b.unclean && startedAt - b.t <= 86_400_000 && b.t > resetAt).length,
        crashesLast24h: boots.filter((b) => b.crashed && startedAt - b.t <= 86_400_000 && b.t > resetAt).length,
        hostStopsLast24h: boots.filter((b) => b.unclean && !b.crashed && startedAt - b.t <= 86_400_000 && b.t > resetAt).length, lastCrash
      };
    },
    healthChecks: (): Check[] => {
      checkStable();
      const inDay = (b: Boot) => startedAt - b.t <= 86_400_000 && b.t > resetAt;
      const crashes = boots.filter((b) => b.crashed && inDay(b)).length;
      const hostStops = boots.filter((b) => b.unclean && !b.crashed && inDay(b)).length;
      const out: Check[] = [];
      out.push(safeMode
        ? { name: 'Crash loop guard', level: 'fail', detail: 'SAFE MODE: the server restarted several times in a row after crashing. The shop still works, but cloud sync, backups and the e-mail worker are paused. It ends by itself after 10 stable minutes, or the owner can clear it.' }
        : { name: 'Crash loop guard', level: 'ok', detail: clearedBy ? `Normal. (Safe mode ended: ${clearedBy}.)` : 'Normal. No crash loop.' });
      // A crash is the program failing. A "host stop" is the hosting platform stopping the app without warning (every redeploy / pull in AI Studio does this): the shop is fine.
      out.push({ name: 'Restarts after a bad end (24 h)', level: crashes >= 2 ? 'warn' : 'ok',
        detail: crashes
          ? `${crashes} real crash(es) in the last 24 hours.${lastCrash ? ' Last error: ' + lastCrash.message : ''}${hostStops ? ` (Plus ${hostStops} restart(s) where the host simply stopped the app.)` : ''}`
          : hostStops ? `No crashes. ${hostStops} restart(s) in 24 hours were the host stopping the app (normal when you redeploy or pull code). Nothing is wrong.` : 'No crashes and no unplanned restarts.' });
      return out;
    },
    stop: () => clearInterval(timer)
  };
};
export type BootGuard = ReturnType<typeof createBootGuard>;
