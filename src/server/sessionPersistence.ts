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
        await fs.promises.writeFile(tmp, activeSessionsJson(), 'utf8');
        await fs.promises.rename(tmp, sessionsFile);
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
      fs.writeFileSync(`${sessionsFile}.tmp`, activeSessionsJson());
      fs.renameSync(`${sessionsFile}.tmp`, sessionsFile);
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

  const tokenOfRequest = (req: express.Request): string => {
    let token = req.cookies?.[SESSION_COOKIE_NAME];
    if (!token) {
      const h = req.header('authorization');
      if (h && h.toLowerCase().startsWith('bearer ')) token = h.slice(7).trim();
    }
    return String(token || '');
  };

  const wasReplaced = (req: express.Request): boolean => {
    const t = tokenOfRequest(req);
    return Boolean(t) && replacedTokens.has(t) && !sessions.has(t);
  };

  const wasBlacklistedReason = (req: express.Request): { blacklisted: boolean; reason: string } => {
    const t = tokenOfRequest(req);
    if (!t || sessions.has(t)) return { blacklisted: false, reason: '' };
    const hit = blacklistedTokenInfo.get(t);
    if (!hit) return { blacklisted: false, reason: '' };
    return { blacklisted: true, reason: hit.reason || '' };
  };

  const setSessionCookie = (res: express.Response, token: string) => {
    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      maxAge: SESSION_DURATION_MS,
      path: '/'
    });
  };

  const clearSessionCookie = (res: express.Response) => {
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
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
