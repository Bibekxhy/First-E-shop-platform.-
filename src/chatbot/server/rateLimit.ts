// Keeps one customer (or a bot) from using up the shop's AI quota.
// Tracks daily and per-minute usage per authenticated customer account (falling back to IP when unauthenticated).
// Optionally persists daily counters to a server-managed JSON file so restarts do not wipe daily limits.

import fs from 'node:fs';
import path from 'node:path';

export interface LimitConfig {
  perIpPerMinute: number;
  perIpPerDay: number;
  globalPerMinute: number;
  globalPerDay: number;
  maxInFlight: number;
}

export const DEFAULT_LIMITS: LimitConfig = {
  perIpPerMinute: 15,
  perIpPerDay: 150,
  globalPerMinute: 60,
  globalPerDay: 1200,
  maxInFlight: 8
};

export function limitsFromEnv(env: NodeJS.ProcessEnv = process.env): LimitConfig {
  const n = (v: string | undefined, d: number) => {
    const x = Number(v);
    return Number.isFinite(x) && x > 0 ? Math.floor(x) : d;
  };
  return {
    perIpPerMinute: n(env.CHAT_CUSTOMER_PER_MINUTE ?? env.CHAT_IP_PER_MINUTE, DEFAULT_LIMITS.perIpPerMinute),
    perIpPerDay: n(env.CHAT_CUSTOMER_PER_DAY ?? env.CHAT_IP_PER_DAY, DEFAULT_LIMITS.perIpPerDay),
    globalPerMinute: n(env.CHAT_GLOBAL_PER_MINUTE, DEFAULT_LIMITS.globalPerMinute),
    globalPerDay: n(env.CHAT_GLOBAL_PER_DAY, DEFAULT_LIMITS.globalPerDay),
    maxInFlight: n(env.CHAT_MAX_IN_FLIGHT, DEFAULT_LIMITS.maxInFlight)
  };
}

interface Window { count: number; resetAt: number }

export type LimitDecision =
  | { ok: true }
  | { ok: false; retryAfterSeconds: number; reason: 'ip' | 'global' | 'busy'; window?: 'minute' | 'day'; resetAt?: number };

export interface ActorLimitStatus {
  limited: boolean;
  reason?: 'ip' | 'global' | 'busy';
  window?: 'minute' | 'day';
  usedToday: number;
  dailyLimit: number;
  remainingToday: number;
  retryAfterSeconds?: number;
  resetAt: number;
}

export interface ChatLimiterOptions {
  /** Optional server-managed JSON file for persisting daily per-customer usage across restarts. */
  file?: string;
}

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export class ChatLimiter {
  private actors = new Map<string, { minute: Window; day: Window }>();
  private globalMinute: Window = { count: 0, resetAt: 0 };
  private globalDay: Window = { count: 0, resetAt: 0 };
  private inFlight = 0;
  private lastSweep = 0;

  private cfg: LimitConfig;
  private now: () => number;
  private file: string | null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(cfg: LimitConfig = DEFAULT_LIMITS, now: () => number = Date.now, options?: ChatLimiterOptions) {
    this.cfg = cfg;
    this.now = now;
    this.file = options?.file ? path.resolve(options.file) : null;
    if (this.file) this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!this.file) return;
    try {
      if (!fs.existsSync(this.file)) return;
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const t = this.now();
      if (raw?.globalDay && typeof raw.globalDay.count === 'number' && typeof raw.globalDay.resetAt === 'number' && raw.globalDay.resetAt > t) {
        this.globalDay = { count: Math.max(0, Math.floor(raw.globalDay.count)), resetAt: raw.globalDay.resetAt };
      }
      if (raw?.actors && typeof raw.actors === 'object') {
        for (const [key, val] of Object.entries(raw.actors as Record<string, any>)) {
          if (val && typeof val.count === 'number' && typeof val.resetAt === 'number' && val.resetAt > t) {
            this.actors.set(key, {
              minute: { count: 0, resetAt: 0 },
              day: { count: Math.max(0, Math.floor(val.count)), resetAt: val.resetAt }
            });
          }
        }
      }
    } catch {
      /* ignore corrupt or missing persistence file */
    }
  }

  private scheduleSave(): void {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushToDisk();
    }, 1500);
    if (typeof (this.saveTimer as any).unref === 'function') (this.saveTimer as any).unref();
  }

  flushToDisk(): void {
    if (!this.file) return;
    try {
      const t = this.now();
      const actors: Record<string, Window> = {};
      for (const [key, rec] of this.actors) {
        if (rec.day.resetAt > t && rec.day.count > 0) {
          actors[key] = { count: rec.day.count, resetAt: rec.day.resetAt };
        }
      }
      const payload = {
        globalDay: this.globalDay.resetAt > t ? this.globalDay : { count: 0, resetAt: 0 },
        actors
      };
      const dir = path.dirname(this.file);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch {
      /* ignore disk write failure so chat remains available */
    }
  }

  private peekWait(w: Window | undefined, max: number, t: number): number {
    if (!w || w.resetAt <= t) return 0;
    if (w.count >= max) return Math.max(1, Math.ceil((w.resetAt - t) / 1000));
    return 0;
  }

  private hit(w: Window, span: number, max: number, t: number): number {
    if (w.resetAt <= t) { w.count = 0; w.resetAt = t + span; }
    if (w.count >= max) return Math.max(1, Math.ceil((w.resetAt - t) / 1000));
    return 0;
  }

  /** Non-consuming read of the customer's current usage and limit state. */
  status(actorKey: string): ActorLimitStatus {
    const t = this.now();
    this.sweep(t);

    const rec = this.actors.get(actorKey);
    const activeDay = rec && rec.day.resetAt > t ? rec.day : null;
    const usedToday = activeDay ? activeDay.count : 0;
    const dailyLimit = this.cfg.perIpPerDay;
    const remainingToday = Math.max(0, dailyLimit - usedToday);
    const dayResetAt = activeDay ? activeDay.resetAt : t + DAY_MS;

    const waits = [
      { s: this.peekWait(rec?.day, this.cfg.perIpPerDay, t), reason: 'ip' as const, window: 'day' as const, resetAt: dayResetAt },
      { s: this.peekWait(rec?.minute, this.cfg.perIpPerMinute, t), reason: 'ip' as const, window: 'minute' as const, resetAt: rec?.minute.resetAt || (t + MINUTE_MS) },
      { s: this.peekWait(this.globalDay, this.cfg.globalPerDay, t), reason: 'global' as const, window: 'day' as const, resetAt: this.globalDay.resetAt || (t + DAY_MS) },
      { s: this.peekWait(this.globalMinute, this.cfg.globalPerMinute, t), reason: 'global' as const, window: 'minute' as const, resetAt: this.globalMinute.resetAt || (t + MINUTE_MS) }
    ];

    const blocked = waits.filter((w) => w.s > 0).sort((a, b) => b.s - a.s)[0];
    if (blocked) {
      return {
        limited: true,
        reason: blocked.reason,
        window: blocked.window,
        usedToday,
        dailyLimit,
        remainingToday,
        retryAfterSeconds: blocked.s,
        resetAt: blocked.resetAt
      };
    }

    if (this.inFlight >= this.cfg.maxInFlight) {
      return {
        limited: true,
        reason: 'busy',
        usedToday,
        dailyLimit,
        remainingToday,
        retryAfterSeconds: 5,
        resetAt: t + 5000
      };
    }

    return {
      limited: false,
      usedToday,
      dailyLimit,
      remainingToday,
      resetAt: dayResetAt
    };
  }

  /** Call before starting work. On ok, call release() when the request finishes. */
  acquire(actorKey: string): LimitDecision {
    const t = this.now();
    this.sweep(t);

    if (this.inFlight >= this.cfg.maxInFlight) {
      return { ok: false, retryAfterSeconds: 5, reason: 'busy', resetAt: t + 5000 };
    }

    let rec = this.actors.get(actorKey);
    if (!rec) {
      rec = { minute: { count: 0, resetAt: 0 }, day: { count: 0, resetAt: 0 } };
      this.actors.set(actorKey, rec);
    }
    // Check everything first, count only when all limits allow it
    const waits = [
      { s: this.hit(rec.minute, MINUTE_MS, this.cfg.perIpPerMinute, t), reason: 'ip' as const, window: 'minute' as const, resetAt: rec.minute.resetAt },
      { s: this.hit(rec.day, DAY_MS, this.cfg.perIpPerDay, t), reason: 'ip' as const, window: 'day' as const, resetAt: rec.day.resetAt },
      { s: this.hit(this.globalMinute, MINUTE_MS, this.cfg.globalPerMinute, t), reason: 'global' as const, window: 'minute' as const, resetAt: this.globalMinute.resetAt },
      { s: this.hit(this.globalDay, DAY_MS, this.cfg.globalPerDay, t), reason: 'global' as const, window: 'day' as const, resetAt: this.globalDay.resetAt }
    ];
    const blocked = waits.filter((w) => w.s > 0).sort((a, b) => b.s - a.s)[0];
    if (blocked) {
      return {
        ok: false,
        retryAfterSeconds: blocked.s,
        reason: blocked.reason,
        window: blocked.window,
        resetAt: blocked.resetAt
      };
    }

    rec.minute.count++; rec.day.count++; this.globalMinute.count++; this.globalDay.count++;
    this.inFlight++;
    this.scheduleSave();
    return { ok: true };
  }

  release(): void {
    if (this.inFlight > 0) this.inFlight--;
  }

  // Drop visitors that have not been seen for a day so the map cannot grow forever
  private sweep(t: number): void {
    if (t - this.lastSweep < 600_000) return;
    this.lastSweep = t;
    for (const [k, v] of this.actors) if (v.day.resetAt <= t && v.minute.resetAt <= t) this.actors.delete(k);
  }
}
