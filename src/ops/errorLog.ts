// Operations: a small, safe error log. Keeps the latest errors in memory and in one capped file on disk.
// It never stores passwords, tokens, cookies or request bodies, and it never deletes shop data.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { recordOpsErrorInSupabase } from '../db/supabaseRepo.ts';

export type ErrorSource = 'server' | 'client' | 'process' | 'job';
export interface OpsError {
  id: string;
  at: string;
  source: ErrorSource;
  message: string;
  stack?: string;
  where?: string;       // route or page, never with a query string
  fingerprint: string;  // same problem = same fingerprint
  count: number;        // how many times this same problem happened
  lastAt: string;
  resolved?: boolean;   // cleared because the thing that caused it is working again (kept on disk as history)
}

const MAX_MEMORY = 200;
const MAX_FILE_BYTES = 2 * 1024 * 1024;

let logFile = '';
const recent: OpsError[] = [];
const byPrint = new Map<string, OpsError>();
const times: Array<{ t: number; source: ErrorSource; fp: string }> = [];

export const initErrorLog = (dataDir: string) => {
  try {
    const dir = path.join(dataDir, 'ops');
    fs.mkdirSync(dir, { recursive: true });
    logFile = path.join(dir, 'errors.jsonl');
  } catch { logFile = ''; }
};

/** Removes anything that looks like a secret before it is kept anywhere. */
export const scrub = (text: unknown, max = 600): string => {
  let s = String(text ?? '');
  s = s
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [hidden]')
    .replace(/(password|passkey|token|secret|authorization|cookie|code|otp)(["'\s:=]+)[^\s"',;&]+/gi, '$1$2[hidden]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[hidden]')
    .replace(/(\?|&)[^\s"']+/g, '?…');
  return s.length > max ? s.slice(0, max) + '…' : s;
};

const printOf = (source: string, message: string, where?: string) =>
  crypto.createHash('sha1').update(`${source}|${message.split('\n')[0].slice(0, 160)}|${where || ''}`).digest('hex').slice(0, 12);

export const recordError = (source: ErrorSource, err: unknown, where?: string): OpsError => {
  const e: any = err;
  const message = scrub(e?.message ?? e ?? 'Unknown error', 500);
  const stack = e?.stack ? scrub(e.stack, 1800) : undefined;
  const cleanWhere = where ? scrub(where.split('?')[0], 120) : undefined;
  const fingerprint = printOf(source, message, cleanWhere);
  const now = new Date().toISOString();
  times.push({ t: Date.now(), source, fp: fingerprint });
  if (times.length > 5000) times.splice(0, times.length - 5000);

  const known = byPrint.get(fingerprint);
  if (known) {
    known.count += 1;
    known.lastAt = now;
    known.resolved = false; // it happened again: show it again
    void recordOpsErrorInSupabase(known).catch(() => { /* best effort */ });
    return known;
  }
  const entry: OpsError = { id: crypto.randomBytes(5).toString('hex'), at: now, source, message, stack, where: cleanWhere, fingerprint, count: 1, lastAt: now };
  recent.unshift(entry);
  byPrint.set(fingerprint, entry);
  if (recent.length > MAX_MEMORY) {
    const gone = recent.pop();
    if (gone) byPrint.delete(gone.fingerprint);
  }
  appendToFile(entry);
  void recordOpsErrorInSupabase(entry).catch(() => { /* best effort */ });
  return entry;
};

const appendToFile = (entry: OpsError) => {
  if (!logFile) return;
  try {
    try {
      if (fs.statSync(logFile).size > MAX_FILE_BYTES) fs.renameSync(logFile, logFile + '.1'); // one older file is kept
    } catch { /* no file yet */ }
    fs.appendFileSync(logFile, JSON.stringify(entry) + '\n');
  } catch { /* logging must never break the shop */ }
};

export const recentErrors = (limit = 30): OpsError[] => recent.filter((e) => !e.resolved).slice(0, limit);

/** Hides (and stops counting) a repair agent's own error note once that agent is OK again. Nothing is deleted from the disk history. */
export const resolveErrors = (where: string, messagePrefix: string): number => {
  let n = 0;
  for (const e of recent) {
    if (!e.resolved && e.where === where && e.message.startsWith(messagePrefix)) {
      e.resolved = true; n++;
      for (let i = times.length - 1; i >= 0; i--) if (times[i].fp === e.fingerprint) times.splice(i, 1);
    }
  }
  return n;
};
export const errorsInLast = (ms: number, source?: ErrorSource): number => {
  const from = Date.now() - ms;
  return times.filter((x) => x.t >= from && (!source || x.source === source)).length;
};
