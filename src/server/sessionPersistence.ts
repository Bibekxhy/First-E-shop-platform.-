// Server-side session map, revocation listeners, debounced durable persistence, and cookie helpers.

import fs from 'node:fs';
import path from 'node:path';
import type express from 'express';
import type { ServerSession } from './sessionTypes.ts';

export const SESSION_COOKIE_NAME = 'np_session';
export const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export class TrackedSessionMap extends Map<string, ServerSession> {
  private listeners: Set<(token: string) => void>;

  constructor(listeners: Set<(token: string) => void>) {
    super();
    this.listeners = listeners;
  }

  override delete(key: string): boolean {
    const existed = super.delete(key);
    if (existed) {
      for (const fn of this.listeners) {
        try { fn(key); } catch { /* ignore */ }
      }
    }
    return existed;
  }

  override clear(): void {
    const keys = Array.from(this.keys());
    super.clear();
    for (const key of keys) {
      for (const fn of this.listeners) {
        try { fn(key); } catch { /* ignore */ }
      }
    }
  }
}

export interface SessionPersistenceDeps {
  dataDir: string;
  sessionsFile: string;
  findCustomerByNumber: (customerNumber: unknown) => any | null;
  isCustomerBlacklisted: (acct: any) => boolean;
  getBlacklistInfo: (opts: { acct?: any; phone?: unknown; email?: unknown }) => { blocked: boolean; reason: string };
}

export function createSessionPersistence(deps: SessionPersistenceDeps) {
  const { dataDir, sessionsFile, findCustomerByNumber, isCustomerBlacklisted, getBlacklistInfo } = deps;
  const sessionRevokeListeners = new Set<(token: string) => void>();
  const sessions = new TrackedSessionMap(sessionRevokeListeners);

  // Tokens signed out because the same login exceeded the device limit
  const replacedTokens = new Map<string, number>();
  const replacedFile = path.join(dataDir, 'replaced_sessions.json');
  try {
    if (fs.existsSync(replacedFile)) {
      for (const [t, at] of JSON.parse(fs.readFileSync(replacedFile, 'utf8'))) {
        if (Date.now() - Number(at) < SESSION_DURATION_MS) replacedTokens.set(String(t), Number(at));
      }
    }
  } catch { /* optional */ }

  let replacedWriteTimer: NodeJS.Timeout | null = null;
  let replacedWriting = false;
  let replacedDirty = false;
  const replacedPayloadJson = () =>
    JSON.stringify([...replacedTokens.entries()].filter(([, at]) => Date.now() - at < SESSION_DURATION_MS));
  const flushReplacedAsync = async () => {
    if (replacedWriting) { replacedDirty = true; return; }
    replacedWriting = true;
    try {
      do {
        replacedDirty = false;
        await fs.promises.mkdir(dataDir, { recursive: true });
        const tmp = `${replacedFile}.tmp`;
        await fs.promises.writeFile(tmp, replacedPayloadJson(), 'utf8');
        await fs.promises.rename(tmp, replacedFile);
      } while (replacedDirty);
    } catch { /* optional */ } finally {
      replacedWriting = false;
    }
  };
  const persistReplacedSync = () => {
    if (replacedWriteTimer) { clearTimeout(replacedWriteTimer); replacedWriteTimer = null; }
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(`${replacedFile}.tmp`, replacedPayloadJson());
      fs.renameSync(`${replacedFile}.tmp`, replacedFile);
    } catch { /* optional */ }
  };
  const persistReplaced = () => {
    replacedDirty = true;
    if (replacedWriteTimer) return;
    replacedWriteTimer = setTimeout(() => { replacedWriteTimer = null; void flushReplacedAsync(); }, 100);
    replacedWriteTimer.unref?.();
  };

  // Tokens revoked because the account/phone/email was blacklisted
  const blacklistedTokenInfo = new Map<string, { at: number; reason: string }>();
  const blacklistedTokensFile = path.join(dataDir, 'blacklisted_sessions.json');
  try {
    if (fs.existsSync(blacklistedTokensFile)) {
      for (const [t, info] of JSON.parse(fs.readFileSync(blacklistedTokensFile, 'utf8'))) {
        const at = Number(info?.at || 0);
        if (t && Date.now() - at < SESSION_DURATION_MS) {
          blacklistedTokenInfo.set(String(t), { at, reason: String(info?.reason || '') });
        }
      }
    }
  } catch { /* optional */ }

  let blacklistWriteTimer: NodeJS.Timeout | null = null;
  let blacklistWriting = false;
  let blacklistDirty = false;
  const blacklistPayloadJson = () =>
    JSON.stringify([...blacklistedTokenInfo.entries()].filter(([, info]) => Date.now() - info.at < SESSION_DURATION_MS));
  const flushBlacklistedTokensAsync = async () => {
    if (blacklistWriting) { blacklistDirty = true; return; }
    blacklistWriting = true;
    try {
      do {
        blacklistDirty = false;
        await fs.promises.mkdir(dataDir, { recursive: true });
        const tmp = `${blacklistedTokensFile}.tmp`;
        await fs.promises.writeFile(tmp, blacklistPayloadJson(), 'utf8');
        await fs.promises.rename(tmp, blacklistedTokensFile);
      } while (blacklistDirty);
    } catch { /* optional */ } finally {
      blacklistWriting = false;
    }
  };
  const persistBlacklistedTokensSync = () => {
    if (blacklistWriteTimer) { clearTimeout(blacklistWriteTimer); blacklistWriteTimer = null; }
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(`${blacklistedTokensFile}.tmp`, blacklistPayloadJson());
      fs.renameSync(`${blacklistedTokensFile}.tmp`, blacklistedTokensFile);
    } catch { /* optional */ }
  };
  const persistBlacklistedTokens = () => {
    blacklistDirty = true;
    if (blacklistWriteTimer) return;
    blacklistWriteTimer = setTimeout(() => { blacklistWriteTimer = null; void flushBlacklistedTokensAsync(); }, 100);
    blacklistWriteTimer.unref?.();
  };

  // Hydrate persisted active sessions on boot, purging expired or blacklisted customer tokens
  try {
    if (fs.existsSync(sessionsFile)) {
      const saved = JSON.parse(fs.readFileSync(sessionsFile, 'utf8'));
      const now = Date.now();
      let purgedBlacklisted = false;
      if (Array.isArray(saved)) {
        for (const s of saved) {
          if (!s || !s.token || s.expiresAt <= now) continue;
          if (s.role === 'customer') {
            const acct = s.customerNumber ? findCustomerByNumber(s.customerNumber) : null;
            if (!acct) continue;
            if (isCustomerBlacklisted(acct)) {
              const bl = getBlacklistInfo({ acct });
              blacklistedTokenInfo.set(s.token, { at: now, reason: bl.reason });
              purgedBlacklisted = true;
              continue;
            }
          }
          sessions.set(s.token, s);
        }
      }
      if (purgedBlacklisted) persistBlacklistedTokensSync();
    }
  } catch (e) {
    console.warn('Could not read sessions file:', e);
  }

  let sessionsWriteTimer: NodeJS.Timeout | null = null;
  let sessionsWriting = false;
  let sessionsDirty = false;
  const activeSessionsJson = () => {
    const now = Date.now();
    return JSON.stringify(Array.from(sessions.values()).filter((s) => s.expiresAt > now));
  };
  const flushSessionsAsync = async () => {
    if (sessionsWriting) { sessionsDirty = true; return; }
    sessionsWriting = true;
    try {
      do {
        sessionsDirty = false;
        await fs.promises.mkdir(dataDir, { recursive: true });
        const tmp = `${sessionsFile}.tmp`;
        await fs.promises.writeFile(tmp, activeSessionsJson(), { encoding: 'utf8', mode: 0o600 });
        await fs.promises.rename(tmp, sessionsFile);
        await fs.promises.chmod(sessionsFile, 0o600).catch(() => {});
      } while (sessionsDirty);
    } catch (e) {
      console.warn('Could not save sessions file:', e);
    } finally {
      sessionsWriting = false;
    }
  };
  const persistSessionsSync = () => {
    if (sessionsWriteTimer) { clearTimeout(sessionsWriteTimer); sessionsWriteTimer = null; }
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(`${sessionsFile}.tmp`, activeSessionsJson(), { mode: 0o600 });
      fs.renameSync(`${sessionsFile}.tmp`, sessionsFile);
      try { fs.chmodSync(sessionsFile, 0o600); } catch { /* best effort */ }
    } catch (e) {
      console.warn('Could not save sessions file:', e);
    }
  };
  const persistSessions = () => {
    sessionsDirty = true;
    if (sessionsWriteTimer) return;
    sessionsWriteTimer = setTimeout(() => { sessionsWriteTimer = null; void flushSessionsAsync(); }, 100);
    sessionsWriteTimer.unref?.();
  };

  const extractTokens = (req: express.Request): string[] => {
    const authHeader =
      typeof req.header === 'function'
        ? req.header('authorization')
        : (req.headers?.authorization as string | undefined);
    if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
      const b = authHeader.slice(7).trim();
      if (b && !b.startsWith('int_')) {
        // Explicit Bearer token is authoritative: never silently fall back to another account's cookie
        return [b];
      }
    }
    const c =
      typeof req.cookies?.[SESSION_COOKIE_NAME] === 'string'
        ? req.cookies[SESSION_COOKIE_NAME].trim()
        : '';
    return c ? [c] : [];
  };

  const tokenOfRequest = (req: express.Request): string => {
    const candidates = extractTokens(req);
    if (!candidates.length) return '';
    for (const cand of candidates) {
      if (sessions.has(cand)) return cand;
    }
    return candidates[0];
  };

  const wasReplaced = (req: express.Request): boolean => {
    const candidates = extractTokens(req);
    if (candidates.some((t) => sessions.has(t))) return false;
    return candidates.some((t) => replacedTokens.has(t));
  };

  const wasBlacklistedReason = (req: express.Request): { blacklisted: boolean; reason: string } => {
    const candidates = extractTokens(req);
    for (const t of candidates) {
      if (sessions.has(t)) {
        const s = sessions.get(t)!;
        if (s.role === 'customer' && s.customerNumber) {
          const acct = findCustomerByNumber(s.customerNumber);
          if (acct && isCustomerBlacklisted(acct)) {
            const bl = getBlacklistInfo({ acct });
            return { blacklisted: true, reason: bl.reason || '' };
          }
        }
        return { blacklisted: false, reason: '' };
      }
    }
    for (const t of candidates) {
      const hit = blacklistedTokenInfo.get(t);
      if (hit) return { blacklisted: true, reason: hit.reason || '' };
    }
    return { blacklisted: false, reason: '' };
  };

  const isHttpsRequest = (res: express.Response): boolean => {
    const req = (res as any)?.req as express.Request | undefined;
    if (!req) return true;
    if (req.secure) return true;
    const fwd = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    if (fwd === 'https') return true;
    if (fwd === 'http') return false;
    const origin = String(req.headers?.origin || '').trim().toLowerCase();
    if (origin.startsWith('https://')) return true;
    if (origin.startsWith('http://')) return false;
    return false;
  };

  const resolveCookieSameSite = (https: boolean): 'lax' | 'strict' | 'none' => {
    const explicit = String(process.env.COOKIE_SAMESITE || '').trim().toLowerCase();
    if (explicit === 'strict' || explicit === 'lax') return explicit;
    if (explicit === 'none') return https ? 'none' : 'lax';
    if (!https) return 'lax';
    const appUrl = String(process.env.APP_URL || '').trim();
    if (appUrl && !/example\.com/i.test(appUrl)) {
      try {
        const host = new URL(appUrl).hostname.toLowerCase();
        const isEmbeddedPreviewHost =
          host === 'localhost' ||
          host === '127.0.0.1' ||
          host === 'aistudio.google.com' ||
          host.endsWith('.run.app') ||
          host.endsWith('.ai.studio');
        if (host && !isEmbeddedPreviewHost) {
          return 'lax';
        }
      } catch {
        /* fall back to none for embedded preview compatibility */
      }
    }
    return 'none';
  };

  const setSessionCookie = (res: express.Response, token: string) => {
    const https = isHttpsRequest(res);
    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: https,
      sameSite: resolveCookieSameSite(https),
      maxAge: SESSION_DURATION_MS,
      path: '/'
    });
  };

  const clearSessionCookie = (res: express.Response) => {
    const https = isHttpsRequest(res);
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: https,
      sameSite: resolveCookieSameSite(https),
      path: '/'
    });
  };

  return {
    sessions,
    sessionRevokeListeners,
    replacedTokens,
    blacklistedTokenInfo,
    persistSessions,
    persistSessionsSync,
    persistReplaced,
    persistReplacedSync,
    persistBlacklistedTokens,
    persistBlacklistedTokensSync,
    tokenOfRequest,
    wasReplaced,
    wasBlacklistedReason,
    setSessionCookie,
    clearSessionCookie
  };
}
