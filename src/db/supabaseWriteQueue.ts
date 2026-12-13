// Deduplicated background retry queue for asynchronous Supabase writes.
// Prevents transient network or PostgREST hiccups from silently dropping cloud state updates,
// coalesces rapid mutations on the same logical key, surfaces persistent failures to Operations,
// and flushes cleanly during graceful server shutdown.

import {
  autoResolveSupabaseFromAccessToken,
  cleanEnvVal,
  getSupabaseAuthInvalidReason,
  getSupabaseSchemaPendingReason,
  isSupabaseAccessTokenInvalid,
  isSupabaseAuthError,
  isSupabaseAuthInvalid,
  isSupabaseConfigured,
  isSupabaseSchemaMissingError,
  isSupabaseSchemaPending,
  markSupabaseAuthInvalid,
  markSupabaseSchemaPending,
  sanitizeErr
} from './supabaseAdmin.ts';

export interface SupabaseWriteOptions {
  label?: string;
  maxAttempts?: number;
  backoffMs?: readonly number[];
  /** For unit tests without real Supabase env vars. */
  forceRun?: boolean;
}

export interface SupabaseWriteQueueStats {
  pending: number;
  inFlight: number;
  retrying: number;
  succeeded: number;
  retried: number;
  failed: number;
  dropped: number;
  lastError: { key: string; message: string; at: string } | null;
  lastSuccessAt: string | null;
}

interface QueueEntry {
  key: string;
  label: string;
  task: () => Promise<unknown>;
  nextTask: (() => Promise<unknown>) | null;
  attempts: number;
  maxAttempts: number;
  backoffMs: readonly number[];
  inFlight: boolean;
  timer: NodeJS.Timeout | null;
  forceRun: boolean;
}

const DEFAULT_BACKOFF_MS: readonly number[] = [2_000, 5_000, 15_000, 45_000, 120_000];
const DEFAULT_MAX_ATTEMPTS = 6; // 1 immediate attempt + 5 retries
const MAX_QUEUE_SIZE = 500;

const entries = new Map<string, QueueEntry>();
let succeededCount = 0;
let retriedCount = 0;
let failedCount = 0;
let droppedCount = 0;
let lastError: { key: string; message: string; at: string } | null = null;
let lastSuccessAt: string | null = null;
let errorReporter: ((err: Error, context: string) => void) | null = null;

export function setSupabaseWriteQueueErrorReporter(
  fn: ((err: Error, context: string) => void) | null
): void {
  errorReporter = fn;
}

function scheduleEntry(entry: QueueEntry, delayMs: number): void {
  if (entry.timer) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  entry.timer = setTimeout(() => {
    entry.timer = null;
    void runEntry(entry);
  }, delayMs);
  entry.timer.unref?.();
}

export function cancelPendingSupabaseWritesOnAuthFailure(): void {
  for (const [k, entry] of Array.from(entries.entries())) {
    if (entry.forceRun) continue;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    entry.nextTask = null;
    entries.delete(k);
  }
}

export function cancelPendingSupabaseWritesOnSchemaPending(): void {
  for (const [k, entry] of [...entries.entries()]) {
    if (entry.forceRun) continue;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    entry.nextTask = null;
    entries.delete(k);
  }
}

async function runEntry(entry: QueueEntry): Promise<void> {
  if (entry.inFlight) return;
  if (!entry.forceRun && (isSupabaseAuthInvalid() || isSupabaseSchemaPending())) {
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    entry.nextTask = null;
    entries.delete(entry.key);
    return;
  }
  entry.inFlight = true;
  entry.attempts += 1;
  const currentTask = entry.task;

  try {
    await currentTask();
    succeededCount += 1;
    lastSuccessAt = new Date().toISOString();
    entry.inFlight = false;

    if (entry.nextTask) {
      entry.task = entry.nextTask;
      entry.nextTask = null;
      entry.attempts = 0;
      void runEntry(entry);
      return;
    }
    entries.delete(entry.key);
  } catch (err) {
    entry.inFlight = false;
    const msg = sanitizeErr(err);
    lastError = { key: entry.label, message: msg, at: new Date().toISOString() };

    // On auth errors (Invalid API key / signature verification / 401 / 403), try PAT auto-resolve once.
    // If credentials remain rejected, trip the auth circuit breaker and stop retrying so local store mode runs cleanly.
    if (!entry.forceRun && isSupabaseAuthError(msg)) {
      let recovered = false;
      if (entry.attempts === 1 && cleanEnvVal(process.env.SUPABASE_ACCESS_TOKEN) && !isSupabaseAccessTokenInvalid()) {
        const res = await autoResolveSupabaseFromAccessToken().catch(() => ({ ok: false, resolved: false }));
        recovered = Boolean(res?.ok);
      }
      if (recovered && entry.attempts < entry.maxAttempts) {
        retriedCount += 1;
        scheduleEntry(entry, 500);
        return;
      }
      markSupabaseAuthInvalid(msg);
      cancelPendingSupabaseWritesOnAuthFailure();
      return;
    }

    // On missing-table / schema-cache errors (PGRST205 before SQL migrations apply), trip the schema-pending
    // circuit breaker immediately rather than looping 6 retries and reporting permanent failures.
    if (!entry.forceRun && isSupabaseSchemaMissingError(msg)) {
      markSupabaseSchemaPending(msg);
      cancelPendingSupabaseWritesOnSchemaPending();
      return;
    }

    // If a newer state snapshot arrived while this attempt failed, run the newer snapshot immediately
    if (entry.nextTask) {
      entry.task = entry.nextTask;
      entry.nextTask = null;
      entry.attempts = 0;
      retriedCount += 1;
      void runEntry(entry);
      return;
    }

    if (entry.attempts < entry.maxAttempts) {
      const idx = Math.min(entry.attempts - 1, entry.backoffMs.length - 1);
      const delay = Math.max(10, entry.backoffMs[idx] ?? 5_000);
      retriedCount += 1;
      console.warn(
        `[supabase-queue] ${entry.label} failed (attempt ${entry.attempts}/${entry.maxAttempts}), retrying in ${delay}ms: ${msg}`
      );
      scheduleEntry(entry, delay);
      return;
    }

    failedCount += 1;
    entries.delete(entry.key);
    console.warn(
      `[supabase-queue] ${entry.label} permanently failed after ${entry.attempts} attempts: ${msg}`
    );
    try {
      errorReporter?.(
        new Error(`Supabase background sync failed for ${entry.label}: ${msg}`),
        `supabase-write:${entry.key}`
      );
    } catch { /* never throw from error reporter */ }
  }
}

export function enqueueSupabaseWrite(
  key: string,
  task: () => Promise<unknown>,
  opts: SupabaseWriteOptions = {}
): void {
  if (!opts.forceRun && (!isSupabaseConfigured() || isSupabaseAuthInvalid() || isSupabaseSchemaPending())) return;
  const cleanKey = String(key || '').trim() || `anon_${Date.now()}`;
  const label = String(opts.label || cleanKey);
  const maxAttempts = Math.max(1, Math.min(10, Math.floor(opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS)));
  const backoffMs = Array.isArray(opts.backoffMs) && opts.backoffMs.length > 0 ? opts.backoffMs : DEFAULT_BACKOFF_MS;

  const existing = entries.get(cleanKey);
  if (existing) {
    existing.label = label;
    existing.maxAttempts = maxAttempts;
    existing.backoffMs = backoffMs;
    if (existing.inFlight) {
      existing.nextTask = task;
      return;
    }
    // Coalesce onto latest payload and attempt immediately with fresh retry budget
    if (existing.timer) {
      clearTimeout(existing.timer);
      existing.timer = null;
    }
    existing.task = task;
    existing.attempts = 0;
    void runEntry(existing);
    return;
  }

  // Enforce bounded queue size under prolonged cloud outages
  if (entries.size >= MAX_QUEUE_SIZE) {
    for (const [oldKey, oldEntry] of entries) {
      if (!oldEntry.inFlight) {
        if (oldEntry.timer) clearTimeout(oldEntry.timer);
        entries.delete(oldKey);
        droppedCount += 1;
        break;
      }
    }
  }

  const entry: QueueEntry = {
    key: cleanKey,
    label,
    task,
    nextTask: null,
    attempts: 0,
    maxAttempts,
    backoffMs,
    inFlight: false,
    timer: null,
    forceRun: Boolean(opts.forceRun)
  };
  entries.set(cleanKey, entry);
  void runEntry(entry);
}

/** Triggers waiting retries immediately and waits up to timeoutMs for active writes to settle. */
export async function flushSupabaseWriteQueue(timeoutMs = 3000): Promise<{ remaining: number }> {
  for (const entry of Array.from(entries.values())) {
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
      void runEntry(entry);
    }
  }
  const deadline = Date.now() + Math.max(50, timeoutMs);
  while (entries.size > 0 && Date.now() < deadline) {
    const anyActive = Array.from(entries.values()).some((e) => e.inFlight || e.nextTask);
    if (!anyActive) break;
    await new Promise((r) => setTimeout(r, 40));
  }
  return { remaining: entries.size };
}

export function getSupabaseWriteQueueStats(): SupabaseWriteQueueStats {
  let inFlight = 0;
  let retrying = 0;
  for (const entry of entries.values()) {
    if (entry.inFlight) inFlight += 1;
    else if (entry.timer) retrying += 1;
  }
  return {
    pending: entries.size,
    inFlight,
    retrying,
    succeeded: succeededCount,
    retried: retriedCount,
    failed: failedCount,
    dropped: droppedCount,
    lastError,
    lastSuccessAt
  };
}

export function supabaseWriteQueueHealthCheck(): { name: string; level: 'ok' | 'warn' | 'fail'; detail: string } {
  const s = getSupabaseWriteQueueStats();
  if (isSupabaseAuthInvalid()) {
    return {
      name: 'Database sync queue',
      level: 'warn',
      detail: `Local store fallback active (Supabase credentials rejected: ${getSupabaseAuthInvalidReason()}). Update SUPABASE_SERVICE_ROLE_KEY in Secrets to resume cloud sync.`
    };
  }
  if (isSupabaseSchemaPending()) {
    return {
      name: 'Database sync queue',
      level: 'warn',
      detail: `SQL schema pending (${getSupabaseSchemaPendingReason()}); table sync paused until schema migrations apply.`
    };
  }
  if (!isSupabaseConfigured()) {
    return { name: 'Database sync queue', level: 'ok', detail: 'Local store mode (Supabase not configured).' };
  }
  if (s.dropped > 0 || s.retrying >= 25) {
    return {
      name: 'Database sync queue',
      level: 'fail',
      detail: `${s.retrying} write(s) retrying, ${s.failed} failed, ${s.dropped} dropped.${s.lastError ? ` Last error: ${s.lastError.key} (${s.lastError.message})` : ''}`
    };
  }
  if (s.retrying > 0 || s.failed > 0) {
    return {
      name: 'Database sync queue',
      level: 'warn',
      detail: `${s.retrying} retrying, ${s.failed} exhausted, ${s.succeeded} succeeded.${s.lastError ? ` Last error: ${s.lastError.key} (${s.lastError.message})` : ''}`
    };
  }
  return {
    name: 'Database sync queue',
    level: 'ok',
    detail: `Healthy (${s.succeeded} synced, ${s.retried} recovered via retry, 0 pending).`
  };
}

export function resetSupabaseWriteQueueForTests(): void {
  for (const entry of entries.values()) {
    if (entry.timer) clearTimeout(entry.timer);
  }
  entries.clear();
  succeededCount = 0;
  retriedCount = 0;
  failedCount = 0;
  droppedCount = 0;
  lastError = null;
  lastSuccessAt = null;
}
