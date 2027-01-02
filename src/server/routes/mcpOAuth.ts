/**
 * Standard OAuth 2.1 + PKCE Authorization Server for the Remote MCP Server (`/api/v1/mcp`).
 *
 * Implements the MCP Authorization specification so Gemini, Claude, ChatGPT, and other
 * OAuth-based MCP clients can connect natively via browser "Sign In & Approve" — no manual
 * API keys required:
 *   - RFC 9728 Protected Resource Metadata:
 *       GET /.well-known/oauth-protected-resource
 *       GET /.well-known/oauth-protected-resource/api/v1/mcp
 *   - RFC 8414 Authorization Server Metadata:
 *       GET /.well-known/oauth-authorization-server
 *   - RFC 7591 Dynamic Client Registration:
 *       POST /api/v1/oauth/register
 *   - OAuth 2.1 + PKCE (S256) Authorization Screen:
 *       GET  /oauth/authorize
 *       POST /oauth/authorize
 *   - Token Exchange & Refresh Rotation:
 *       POST /api/v1/oauth/token
 *   - RFC 7009 Token Revocation:
 *       POST /api/v1/oauth/revoke
 *   - Owner-only Connected Agent Management:
 *       GET    /api/v1/integration/oauth-clients
 *       DELETE /api/v1/integration/oauth-clients/:id
 *
 * Security invariants:
 *   - Raw auth codes, access tokens (`mcp_at_...`), refresh tokens (`mcp_rt_...`), and
 *     client secrets are NEVER persisted — only SHA-256 hashes are stored.
 *   - Redirect URIs are validated (public HTTPS or loopback HTTP only) and matched exactly.
 *   - PKCE (`S256`) is mandatory on authorization and verified with timing-safe comparison.
 *   - Authorization codes are single-use (5 min TTL). Replaying a used code revokes the
 *     grant issued from it.
 *   - Refresh tokens rotate on every use (old access & refresh tokens stop working immediately).
 *   - `/oauth/authorize` uses zero inline scripts, `frame-ancestors 'none'`, `no-store`,
 *     single-use CSRF token, and the shop's real bcrypt + `loginGuard` credential checks.
 *   - Customer accounts can never authorize MCP access. Manager credentials can only grant
 *     `service` (manager) scope and never escalate to `owner`.
 *   - Persisted durably to `data/mcp_oauth.json` (mode 0600) and mirrored to Supabase
 *     `volatile_security_state` under namespace `__mcp_oauth` (survives republishing).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type express from 'express';
import { isSupabaseConfigured } from '../../db/supabaseAdmin.ts';
import { saveVolatileNamespaceInSupabase } from '../../db/supabaseRepo.ts';
import { enqueueSupabaseWrite } from '../../db/supabaseWriteQueue.ts';
import { bcryptCompare } from '../bcryptPool.ts';
import { resolvePublicOrigin } from '../productMeta.ts';
import { SHOP } from '../../shopConfig.ts';

export const OAUTH_VOLATILE_NAMESPACE = '__mcp_oauth';
const ACCESS_TOKEN_PREFIX = 'mcp_at_';
const REFRESH_TOKEN_PREFIX = 'mcp_rt_';
const AUTH_CODE_PREFIX = 'mcp_ac_';
const CLIENT_ID_PREFIX = 'mcp_c_';
const CLIENT_SECRET_PREFIX = 'mcp_cs_';

const PENDING_TTL_MS = 10 * 60 * 1000; // 10 minutes to finish approving in browser
const AUTH_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes to exchange code
const ACCESS_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour
const REFRESH_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
const MAX_CLIENTS = 200;
const MAX_GRANTS = 300;
const MAX_PENDING = 500;
const MAX_AUTH_CODES = 500;
const MAX_REGISTER_PER_HOUR = 60;
const LAST_USED_PERSIST_INTERVAL_MS = 60 * 1000;

export type OAuthRole = 'owner' | 'service';
export type OAuthAuthMethod = 'none' | 'client_secret_post' | 'client_secret_basic';

export interface OAuthClientRecord {
  clientId: string;
  clientSecretHash?: string;
  clientName: string;
  redirectUris: string[];
  tokenEndpointAuthMethod: OAuthAuthMethod;
  createdAt: number;
  lastUsedAt?: number;
  clientUri?: string;
}

export interface OAuthGrantRecord {
  id: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  role: OAuthRole;
  scope: string;
  subjectLabel: string;
  accessTokenHash: string;
  accessExpiresAt: number;
  refreshTokenHash: string;
  refreshExpiresAt: number;
  createdAt: number;
  rotatedAt?: number;
  revokedAt?: number;
  lastUsedAt?: number;
  lastUsedIp?: string;
}

export interface OAuthResolvedGrant {
  id: string;
  clientId: string;
  clientName: string;
  role: OAuthRole;
  scope: string;
  accessExpiresAt: number;
}

interface PendingAuthRequest {
  reqId: string;
  csrfToken: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  state?: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  requestedRole: OAuthRole;
  canChooseRole: boolean;
  requestedScope: string;
  origin: string;
  expiresAt: number;
}

interface AuthCodeRecord {
  codeHash: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  role: OAuthRole;
  scope: string;
  subjectLabel: string;
  expiresAt: number;
  used: boolean;
  grantId?: string;
}

interface PersistedOAuthState {
  version: 1;
  updatedAt: number;
  clients: OAuthClientRecord[];
  grants: OAuthGrantRecord[];
}

export interface McpOAuthDeps {
  dataDir: string;
  shared: any;
  getCredentials: () => any;
  getSessionFromRequest: (req: any) => any;
  requireRole: (...roles: Array<'owner' | 'service' | 'customer'>) => any;
  guardIds: (req: any, id: string) => any;
  loginGuard: {
    check: (kind: 'owner' | 'manager', ids: any) => number;
    fail: (kind: 'owner' | 'manager', ids: any) => number;
    success: (kind: 'owner' | 'manager', ids: any) => void;
  };
  digitsOf: (raw: string) => string;
  samePhone: (a: string, b: string) => boolean;
  onGrantRevoked?: (grantId: string) => void;
  getPublicOrigin?: (req: any) => string;
  persistToSupabase?: (payload: PersistedOAuthState) => void;
  bcryptCompareFn?: (plain: string, hash: string) => Promise<boolean>;
}

const sha256Hex = (raw: string): string => crypto.createHash('sha256').update(raw, 'utf8').digest('hex');

const sha256Base64Url = (raw: string): string =>
  crypto
    .createHash('sha256')
    .update(raw, 'ascii')
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');

const safeEqualStr = (a: string, b: string): boolean => {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
};

const esc = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const cleanShopName = (raw: unknown): string => {
  const s = String(raw || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60);
  return s || SHOP.appName || 'Online Shop';
};

const safeHostOf = (uri: string): string => {
  try {
    return new URL(uri).host;
  } catch {
    return uri;
  }
};

export const isValidOAuthRedirectUri = (raw: unknown): raw is string => {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return false;
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (u.hash) return false;
  const protocol = u.protocol.toLowerCase();
  const host = u.hostname.toLowerCase();
  if (!host) return false;
  if (protocol === 'https:') return true;
  if (protocol === 'http:') {
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  }
  return false;
};

const isValidClientUri = (raw: unknown): string | undefined => {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 256) return undefined;
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'https:' && u.hostname && !u.username && !u.password) return u.toString();
  } catch {
    return undefined;
  }
  return undefined;
};

const sanitizeClientName = (raw: unknown): string => {
  const s = String(raw ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 80);
  return s || 'AI Assistant';
};

const parseRequestedScopes = (rawScope: unknown): { role: OAuthRole; scope: string; explicitManagerOnly: boolean } => {
  const tokens = String(rawScope ?? '')
    .trim()
    .split(/\s+/)
    .map((t) => t.toLowerCase())
    .filter(Boolean);
  const wantsOwner = tokens.includes('owner') || tokens.includes('shop:owner') || tokens.includes('admin');
  const wantsManager = tokens.includes('manager') || tokens.includes('service') || tokens.includes('shop:manager');
  if (wantsManager && !wantsOwner) {
    return { role: 'service', scope: 'manager', explicitManagerOnly: true };
  }
  // Default to owner when unspecified or when owner is requested (Owner can still downgrade on the approval screen)
  return { role: 'owner', scope: 'owner manager', explicitManagerOnly: false };
};

const roleToScopeString = (role: OAuthRole): string => (role === 'owner' ? 'owner manager' : 'manager');

const isValidPkceVerifier = (raw: unknown): raw is string => {
  if (typeof raw !== 'string') return false;
  return /^[A-Za-z0-9\-._~]{43,128}$/.test(raw);
};

const isValidPkceChallenge = (raw: unknown): raw is string => {
  if (typeof raw !== 'string') return false;
  return /^[A-Za-z0-9\-_]{43,128}$/.test(raw);
};

const setAuthorizeSecurityHeaders = (res: express.Response): void => {
  res.set({
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    Pragma: 'no-cache',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy':
      "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'"
  });
};

const renderPage = (title: string, body: string): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex,nofollow">
<title>${esc(title)}</title>
<style>
*{box-sizing:border-box}
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f4f4f5;margin:0;padding:24px 16px;color:#18181b;-webkit-font-smoothing:antialiased}
.card{max-width:440px;margin:20px auto;background:#fff;border:1px solid #e4e4e7;border-radius:18px;padding:24px;box-shadow:0 10px 30px rgba(0,0,0,.06)}
.badge{display:inline-block;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#166534;background:#dcfce7;border:1px solid #86efac;padding:4px 10px;border-radius:999px;margin-bottom:12px}
h1{font-size:21px;line-height:1.25;margin:0 0 8px;color:#09090b}
p{font-size:14px;line-height:1.5;color:#52525b;margin:0 0 14px}
.meta{background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;padding:12px 14px;margin:14px 0 16px;font-size:13px}
.meta-row{display:flex;justify-content:space-between;gap:12px;padding:4px 0}
.meta-label{color:#71717a;flex-shrink:0}
.meta-value{color:#18181b;font-weight:600;text-align:right;word-break:break-all}
.err{background:#fef2f2;border:1px solid #fecaca;color:#991b1b;border-radius:10px;padding:10px 12px;font-size:13px;font-weight:600;margin-bottom:14px}
.ok-box{background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;border-radius:10px;padding:10px 12px;font-size:13px;margin-bottom:14px}
label.field{display:block;font-size:12.5px;font-weight:600;color:#3f3f46;margin:10px 0 4px}
input[type=text],input[type=password]{width:100%;font-size:14px;padding:11px 12px;border:1px solid #d4d4d8;border-radius:10px;background:#fff;color:#18181b}
input[type=text]:focus,input[type=password]:focus{outline:none;border-color:#18181b;box-shadow:0 0 0 2px rgba(24,24,27,.08)}
.roles{border:1px solid #e4e4e7;border-radius:12px;padding:10px 12px;margin:14px 0}
.role-opt{display:flex;align-items:flex-start;gap:8px;padding:6px 0;font-size:13px;color:#27272a;cursor:pointer}
.role-opt input{margin-top:2px}
.role-opt small{display:block;color:#71717a;font-size:11.5px;font-weight:400;margin-top:1px}
.note{font-size:12px;color:#71717a;line-height:1.45;margin:12px 0 0}
button{display:block;width:100%;font-size:15px;font-weight:700;border:0;border-radius:12px;padding:13px 16px;margin-top:10px;cursor:pointer}
.allow{background:#16a34a;color:#fff}
.allow:hover{background:#15803d}
.deny{background:#f4f4f5;color:#3f3f46;border:1px solid #e4e4e7}
.deny:hover{background:#e4e4e7}
</style>
</head>
<body><div class="card">${body}</div></body>
</html>`;

export function createMcpOAuthServer(deps: McpOAuthDeps) {
  const {
    dataDir,
    shared,
    getCredentials,
    getSessionFromRequest,
    requireRole,
    guardIds,
    loginGuard,
    digitsOf,
    samePhone,
    onGrantRevoked
  } = deps;
  const comparePw = deps.bcryptCompareFn || bcryptCompare;
  const stateFile = path.join(dataDir, 'mcp_oauth.json');

  const clients = new Map<string, OAuthClientRecord>();
  const grants = new Map<string, OAuthGrantRecord>();
  const grantIdByAccessHash = new Map<string, string>();
  const grantIdByRefreshHash = new Map<string, string>();
  const pendingRequests = new Map<string, PendingAuthRequest>();
  const authCodes = new Map<string, AuthCodeRecord>();
  const registerTimestamps: number[] = [];

  const getOrigin = (req: any): string =>
    deps.getPublicOrigin
      ? deps.getPublicOrigin(req)
      : resolvePublicOrigin(req, process.env.APP_URL, shared.settings);

  const rebuildGrantIndexes = (): void => {
    grantIdByAccessHash.clear();
    grantIdByRefreshHash.clear();
    for (const g of grants.values()) {
      if (g.revokedAt) continue;
      if (g.accessTokenHash) grantIdByAccessHash.set(g.accessTokenHash, g.id);
      if (g.refreshTokenHash) grantIdByRefreshHash.set(g.refreshTokenHash, g.id);
    }
  };

  const pruneExpired = (): void => {
    const now = Date.now();
    for (const [k, v] of pendingRequests.entries()) {
      if (v.expiresAt < now) pendingRequests.delete(k);
    }
    for (const [k, v] of authCodes.entries()) {
      if (v.expiresAt < now) authCodes.delete(k);
    }
    let grantRemoved = false;
    for (const [id, g] of grants.entries()) {
      const deadRevoked = g.revokedAt && now - g.revokedAt > 30 * 24 * 60 * 60 * 1000;
      const deadExpired = g.refreshExpiresAt < now - 7 * 24 * 60 * 60 * 1000;
      if (deadRevoked || deadExpired) {
        grants.delete(id);
        grantRemoved = true;
      }
    }
    if (grantRemoved) rebuildGrantIndexes();
  };

  const snapshot = (): PersistedOAuthState => ({
    version: 1,
    updatedAt: Date.now(),
    clients: Array.from(clients.values()),
    grants: Array.from(grants.values())
  });

  const persistLocal = (snap: PersistedOAuthState): void => {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      const tmp = `${stateFile}.tmp.${process.pid}.${Date.now()}`;
      fs.writeFileSync(tmp, JSON.stringify(snap), { mode: 0o600 });
      fs.renameSync(tmp, stateFile);
    } catch {
      // Ignore write failures in read-only test contexts
    }
  };

  const persistState = (): void => {
    const snap = snapshot();
    persistLocal(snap);
    if (deps.persistToSupabase) {
      deps.persistToSupabase(snap);
    } else if (isSupabaseConfigured()) {
      enqueueSupabaseWrite(
        `volatile:${OAUTH_VOLATILE_NAMESPACE}`,
        () => saveVolatileNamespaceInSupabase(OAUTH_VOLATILE_NAMESPACE, snap),
        { label: 'mcpOAuthState' }
      );
    }
  };

  const applyPersistedState = (raw: any, mode: 'load' | 'hydrate-live'): void => {
    if (!raw || typeof raw !== 'object') return;
    if (mode === 'hydrate-live') {
      // Live-Shop-First: trust live remote OAuth state so revocations made on the live shop stay revoked
      const hasArrays = Array.isArray(raw.clients) || Array.isArray(raw.grants);
      if (!hasArrays) return;
      clients.clear();
      grants.clear();
    }
    if (Array.isArray(raw.clients)) {
      for (const c of raw.clients) {
        if (!c || typeof c.clientId !== 'string' || !Array.isArray(c.redirectUris) || c.redirectUris.length === 0) continue;
        const validUris = c.redirectUris.filter((u: unknown) => isValidOAuthRedirectUri(u));
        if (validUris.length === 0) continue;
        const authMethod: OAuthAuthMethod =
          c.tokenEndpointAuthMethod === 'client_secret_post' || c.tokenEndpointAuthMethod === 'client_secret_basic'
            ? c.tokenEndpointAuthMethod
            : 'none';
        clients.set(c.clientId, {
          clientId: c.clientId,
          ...(typeof c.clientSecretHash === 'string' && c.clientSecretHash ? { clientSecretHash: c.clientSecretHash } : {}),
          clientName: sanitizeClientName(c.clientName),
          redirectUris: validUris,
          tokenEndpointAuthMethod: authMethod,
          createdAt: Number(c.createdAt) || Date.now(),
          ...(Number(c.lastUsedAt) > 0 ? { lastUsedAt: Number(c.lastUsedAt) } : {}),
          ...(isValidClientUri(c.clientUri) ? { clientUri: isValidClientUri(c.clientUri) } : {})
        });
      }
    }
    if (Array.isArray(raw.grants)) {
      for (const g of raw.grants) {
        if (!g || typeof g.id !== 'string' || typeof g.clientId !== 'string') continue;
        if (typeof g.accessTokenHash !== 'string' || typeof g.refreshTokenHash !== 'string') continue;
        const role: OAuthRole = g.role === 'owner' ? 'owner' : 'service';
        grants.set(g.id, {
          id: g.id,
          clientId: g.clientId,
          clientName: sanitizeClientName(g.clientName),
          redirectUri: String(g.redirectUri || ''),
          role,
          scope: typeof g.scope === 'string' && g.scope.trim() ? g.scope.trim() : roleToScopeString(role),
          subjectLabel: String(g.subjectLabel || role).slice(0, 80),
          accessTokenHash: g.accessTokenHash,
          accessExpiresAt: Number(g.accessExpiresAt) || 0,
          refreshTokenHash: g.refreshTokenHash,
          refreshExpiresAt: Number(g.refreshExpiresAt) || 0,
          createdAt: Number(g.createdAt) || Date.now(),
          ...(Number(g.rotatedAt) > 0 ? { rotatedAt: Number(g.rotatedAt) } : {}),
          ...(Number(g.revokedAt) > 0 ? { revokedAt: Number(g.revokedAt) } : {}),
          ...(Number(g.lastUsedAt) > 0 ? { lastUsedAt: Number(g.lastUsedAt) } : {}),
          ...(typeof g.lastUsedIp === 'string' && g.lastUsedIp ? { lastUsedIp: g.lastUsedIp.slice(0, 64) } : {})
        });
      }
    }
    rebuildGrantIndexes();
    pruneExpired();
  };

  // Initial load from local disk
  try {
    if (fs.existsSync(stateFile)) {
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      applyPersistedState(parsed, 'load');
    }
  } catch {
    // Start fresh if unreadable
  }

  const hydrate = (remoteState: any): void => {
    if (!remoteState || typeof remoteState !== 'object') return;
    applyPersistedState(remoteState, 'hydrate-live');
    persistLocal(snapshot());
  };

  const resolveAccessToken = (rawToken: string): OAuthResolvedGrant | null => {
    if (!rawToken || !rawToken.startsWith(ACCESS_TOKEN_PREFIX)) return null;
    const hash = sha256Hex(rawToken);
    const id = grantIdByAccessHash.get(hash);
    if (!id) return null;
    const g = grants.get(id);
    if (!g || g.revokedAt) return null;
    if (!safeEqualStr(g.accessTokenHash, hash)) return null;
    if (g.accessExpiresAt <= Date.now()) return null;
    return {
      id: g.id,
      clientId: g.clientId,
      clientName: g.clientName,
      role: g.role,
      scope: g.scope,
      accessExpiresAt: g.accessExpiresAt
    };
  };

  const hasValidAccessToken = (rawToken: string): boolean => Boolean(resolveAccessToken(rawToken));

  const recordTokenUse = (req: any, grantId: string): void => {
    const g = grants.get(grantId);
    if (!g || g.revokedAt) return;
    const now = Date.now();
    const shouldPersist = !g.lastUsedAt || now - g.lastUsedAt >= LAST_USED_PERSIST_INTERVAL_MS;
    g.lastUsedAt = now;
    const ip = String(req?.ip || req?.socket?.remoteAddress || '').replace(/^::ffff:/, '').slice(0, 64);
    if (ip) g.lastUsedIp = ip;
    const c = clients.get(g.clientId);
    if (c) c.lastUsedAt = now;
    if (shouldPersist) persistState();
  };

  const revokeGrantById = (grantId: string): boolean => {
    const g = grants.get(grantId);
    if (!g || g.revokedAt) return false;
    g.revokedAt = Date.now();
    rebuildGrantIndexes();
    onGrantRevoked?.(grantId);
    persistState();
    return true;
  };

  const buildProtectedResourceMetadata = (req: express.Request) => {
    const origin = getOrigin(req);
    return {
      resource: `${origin}/api/v1/mcp`,
      authorization_servers: [origin],
      scopes_supported: ['owner', 'manager'],
      bearer_methods_supported: ['header'],
      resource_name: `${cleanShopName(shared.settings?.shopName)} MCP Server`,
      resource_documentation: `${origin}/api/v1/integration/agent-capabilities`
    };
  };

  const buildAuthServerMetadata = (req: express.Request) => {
    const origin = getOrigin(req);
    return {
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/api/v1/oauth/token`,
      registration_endpoint: `${origin}/api/v1/oauth/register`,
      revocation_endpoint: `${origin}/api/v1/oauth/revoke`,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      code_challenge_methods_supported: ['S256'],
      scopes_supported: ['owner', 'manager'],
      authorization_response_iss_parameter_supported: true,
      service_documentation: `${origin}/api/v1/integration/agent-capabilities`
    };
  };

  const redirectWithParams = (res: express.Response, baseRedirectUri: string, params: Record<string, string | undefined>): void => {
    const target = new URL(baseRedirectUri);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') target.searchParams.set(k, v);
    }
    res.redirect(303, target.toString());
  };

  const verifyStaffCredentials = async (
    req: express.Request,
    rawId: string,
    rawSecret: string
  ): Promise<
    | { ok: true; role: OAuthRole; subjectLabel: string }
    | { ok: false; error: string; lockedSeconds?: number }
  > => {
    const idTrim = String(rawId || '').trim();
    const idLower = idTrim.toLowerCase();
    const idDigits = digitsOf(idTrim);
    const isEmailInput = idTrim.includes('@');
    const secret = String(rawSecret || '');

    if (!idTrim || !secret || secret.length > 72) {
      return { ok: false, error: 'Enter your Owner or Manager ID and password.' };
    }

    const creds = getCredentials() || {};
    const configuredOwnerId = String(creds.ownerId || shared.settings?.ownerId || 'owner').trim().toLowerCase();
    const ownerHash = creds.ownerPasswordHash || shared.settings?.ownerPasswordHash;
    const ownerPhones = [creds.recoveryPhone, shared.settings?.recoveryPhone, shared.settings?.phone]
      .map((p) => digitsOf(String(p || '')))
      .filter((d) => d.length >= 8);
    const matchesOwnerId = Boolean(configuredOwnerId && idLower === configuredOwnerId);
    const matchesOwnerPhone = Boolean(!isEmailInput && idDigits.length >= 8 && ownerPhones.some((p) => samePhone(p, idDigits)));

    if (matchesOwnerId || matchesOwnerPhone) {
      const gidsOwner = guardIds(req, configuredOwnerId || idDigits);
      const waitNow = loginGuard.check('owner', gidsOwner);
      if (waitNow > 0) {
        return { ok: false, error: `Too many failed attempts. Try again in ${waitNow} seconds.`, lockedSeconds: waitNow };
      }
      if (ownerHash && (await comparePw(secret, ownerHash))) {
        loginGuard.success('owner', gidsOwner);
        return { ok: true, role: 'owner', subjectLabel: configuredOwnerId || 'owner' };
      }
      const w = loginGuard.fail('owner', gidsOwner);
      if (w > 0) {
        return { ok: false, error: `Too many failed attempts. Try again in ${w} seconds.`, lockedSeconds: w };
      }
      return { ok: false, error: 'Incorrect Owner or Manager credentials.' };
    }

    const configuredServiceId = String(creds.serviceId || shared.settings?.serviceId || 'manager').trim().toLowerCase();
    const serviceHash = creds.servicePasskeyHash || shared.settings?.servicePasskeyHash;
    const servicePhones = [
      shared.settings?.defaultDeliveryPhone,
      creds.recoveryPhone,
      ...(Array.isArray(shared.settings?.deliveryDriverPhones) ? shared.settings.deliveryDriverPhones : [])
    ]
      .map((p) => digitsOf(String(p || '')))
      .filter((d) => d.length >= 8);
    const matchesServiceId = Boolean(configuredServiceId && idLower === configuredServiceId);
    const matchesServicePhone = Boolean(!isEmailInput && idDigits.length >= 8 && servicePhones.some((p) => samePhone(p, idDigits)));

    if (matchesServiceId || matchesServicePhone) {
      const gidsMgr = guardIds(req, configuredServiceId || idDigits);
      const waitNow = loginGuard.check('manager', gidsMgr);
      if (waitNow > 0) {
        return { ok: false, error: `Too many failed attempts. Try again in ${waitNow} seconds.`, lockedSeconds: waitNow };
      }
      if (serviceHash && (await comparePw(secret, serviceHash))) {
        loginGuard.success('manager', gidsMgr);
        return { ok: true, role: 'service', subjectLabel: configuredServiceId || 'manager' };
      }
      const w = loginGuard.fail('manager', gidsMgr);
      if (w > 0) {
        return { ok: false, error: `Too many failed attempts. Try again in ${w} seconds.`, lockedSeconds: w };
      }
      return { ok: false, error: 'Incorrect Owner or Manager credentials.' };
    }

    // Apply uniform lockout penalty even on unknown IDs
    const gidsFallback = guardIds(req, idLower || 'unknown');
    const waitFallback = loginGuard.check('manager', gidsFallback);
    if (waitFallback > 0) {
      return { ok: false, error: `Too many failed attempts. Try again in ${waitFallback} seconds.`, lockedSeconds: waitFallback };
    }
    const w = loginGuard.fail('manager', gidsFallback);
    if (w > 0) {
      return { ok: false, error: `Too many failed attempts. Try again in ${w} seconds.`, lockedSeconds: w };
    }
    return { ok: false, error: 'Incorrect Owner or Manager credentials.' };
  };

  const renderApprovalForm = (
    pending: PendingAuthRequest,
    signedInRole: OAuthRole | null,
    errorMsg?: string
  ): string => {
    const shopName = cleanShopName(shared.settings?.shopName);
    const redirectDomain = safeHostOf(pending.redirectUri);
    const defaultRole: OAuthRole = signedInRole === 'service' ? 'service' : pending.requestedRole;

    const roleSelector =
      signedInRole === 'service'
        ? `<div class="meta"><div class="meta-row"><span class="meta-label">Access level</span><span class="meta-value">Manager Hub</span></div></div>
           <input type="hidden" name="granted_role" value="service">`
        : pending.canChooseRole
          ? `<div class="roles">
              <div style="font-size:12px;font-weight:700;color:#52525b;text-transform:uppercase;letter-spacing:.04em;margin-bottom:4px">Access Level</div>
              <label class="role-opt">
                <input type="radio" name="granted_role" value="owner"${defaultRole === 'owner' ? ' checked' : ''}>
                <span><b>Owner Hub (Full Access)</b><small>Settings, sales &amp; festive themes, categories, products, orders, messages, promos, and reports.</small></span>
              </label>
              <label class="role-opt">
                <input type="radio" name="granted_role" value="service"${defaultRole === 'service' ? ' checked' : ''}>
                <span><b>Manager Hub (Limited Access)</b><small>Orders, drivers, customer chat, and read-only catalog access.</small></span>
              </label>
            </div>`
          : `<div class="meta"><div class="meta-row"><span class="meta-label">Access level</span><span class="meta-value">Manager Hub</span></div></div>
             <input type="hidden" name="granted_role" value="service">`;

    const authSection = signedInRole
      ? `<div class="ok-box">Signed in as <b>${signedInRole === 'owner' ? 'Shop Owner' : 'Manager'}</b>. Review the connection details and click Allow to connect.</div>`
      : `<p style="margin-bottom:8px">Sign in with your <b>Owner</b> or <b>Manager</b> credentials to approve this connection:</p>
         <label class="field" for="oauth-id">Owner or Manager ID (or phone)</label>
         <input id="oauth-id" type="text" name="username" autocomplete="username" placeholder="owner" required>
         <label class="field" for="oauth-pw">Password</label>
         <input id="oauth-pw" type="password" name="password" autocomplete="current-password" placeholder="Enter password" required>`;

    const allowLabel = signedInRole ? 'Allow Connection' : 'Sign In & Allow';

    return renderPage(
      `Authorize ${pending.clientName} — ${shopName}`,
      `<span class="badge">OAuth 2.1 · MCP</span>
       <h1>Connect ${esc(pending.clientName)}</h1>
       <p><b>${esc(pending.clientName)}</b> is asking to connect to <b>${esc(shopName)}</b> via Remote MCP.</p>
       <div class="meta">
         <div class="meta-row"><span class="meta-label">App</span><span class="meta-value">${esc(pending.clientName)}</span></div>
         <div class="meta-row"><span class="meta-label">Redirects to</span><span class="meta-value">${esc(redirectDomain)}</span></div>
         <div class="meta-row"><span class="meta-label">Security</span><span class="meta-value">PKCE (S256) · Revocable anytime</span></div>
       </div>
       ${errorMsg ? `<div class="err">${esc(errorMsg)}</div>` : ''}
       <form method="post" action="/oauth/authorize">
         <input type="hidden" name="req_id" value="${esc(pending.reqId)}">
         <input type="hidden" name="csrf" value="${esc(pending.csrfToken)}">
         ${authSection}
         ${roleSelector}
         <button class="allow" type="submit" name="decision" value="allow">${esc(allowLabel)}</button>
         <button class="deny" type="submit" name="decision" value="deny" formnovalidate>Deny</button>
       </form>
       <p class="note">Your password is never shared with ${esc(pending.clientName)}. Connected agents cannot change passwords, recovery settings, or API keys. You can disconnect anytime in <b>Owner Hub &rarr; Android Sync &rarr; Agents Connected</b>.</p>`
    );
  };

  const authenticateTokenClient = (
    req: express.Request,
    body: any
  ): { ok: true; client: OAuthClientRecord } | { ok: false; status: number; error: string; error_description: string } => {
    let basicClientId = '';
    let basicClientSecret = '';
    const authHeader = String(req.get('authorization') || '').trim();
    if (/^Basic\s+/i.test(authHeader)) {
      try {
        const decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8');
        const idx = decoded.indexOf(':');
        if (idx >= 0) {
          basicClientId = decodeURIComponent(decoded.slice(0, idx));
          basicClientSecret = decodeURIComponent(decoded.slice(idx + 1));
        }
      } catch {
        return { ok: false, status: 401, error: 'invalid_client', error_description: 'Malformed Basic authentication header.' };
      }
    }

    const clientId = String(basicClientId || body?.client_id || '').trim();
    const clientSecret = String(basicClientSecret || body?.client_secret || '').trim();
    if (!clientId) {
      return { ok: false, status: 401, error: 'invalid_client', error_description: 'Missing client_id.' };
    }
    const client = clients.get(clientId);
    if (!client) {
      return { ok: false, status: 401, error: 'invalid_client', error_description: 'Unknown client_id.' };
    }

    if (client.tokenEndpointAuthMethod !== 'none' && client.clientSecretHash) {
      if (!clientSecret) {
        return { ok: false, status: 401, error: 'invalid_client', error_description: 'Missing client_secret.' };
      }
      if (!safeEqualStr(client.clientSecretHash, sha256Hex(clientSecret))) {
        return { ok: false, status: 401, error: 'invalid_client', error_description: 'Invalid client_secret.' };
      }
    }
    return { ok: true, client };
  };

  const registerRoutes = (app: express.Express): void => {
    // 1. RFC 9728 OAuth 2.0 Protected Resource Metadata (root + path-aware MCP path)
    const sendProtectedResource = (req: express.Request, res: express.Response) => {
      res.set({
        'Cache-Control': 'public, max-age=300',
        'Access-Control-Allow-Origin': '*'
      });
      return res.json(buildProtectedResourceMetadata(req));
    };
    app.get('/.well-known/oauth-protected-resource', sendProtectedResource);
    app.get('/.well-known/oauth-protected-resource/api/v1/mcp', sendProtectedResource);

    // 2. RFC 8414 OAuth 2.0 Authorization Server Metadata
    app.get('/.well-known/oauth-authorization-server', (req: express.Request, res: express.Response) => {
      res.set({
        'Cache-Control': 'public, max-age=300',
        'Access-Control-Allow-Origin': '*'
      });
      return res.json(buildAuthServerMetadata(req));
    });

    // 3. RFC 7591 Dynamic Client Registration
    app.post('/api/v1/oauth/register', (req: express.Request, res: express.Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const now = Date.now();
      while (registerTimestamps.length > 0 && now - registerTimestamps[0] > 60 * 60 * 1000) {
        registerTimestamps.shift();
      }
      if (registerTimestamps.length >= MAX_REGISTER_PER_HOUR) {
        return res.status(429).json({
          error: 'slow_down',
          error_description: 'Too many client registrations. Please try again later.'
        });
      }

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const rawUris = body.redirect_uris;
      if (!Array.isArray(rawUris) || rawUris.length === 0 || rawUris.length > 10) {
        return res.status(400).json({
          error: 'invalid_redirect_uri',
          error_description: 'redirect_uris must be a non-empty array of valid HTTPS or loopback redirect URIs.'
        });
      }
      const redirectUris: string[] = [];
      for (const u of rawUris) {
        if (!isValidOAuthRedirectUri(u)) {
          return res.status(400).json({
            error: 'invalid_redirect_uri',
            error_description: `Unsupported redirect_uri: ${String(u).slice(0, 120)}. Only HTTPS or localhost HTTP URIs are allowed.`
          });
        }
        const normalized = u.trim();
        if (!redirectUris.includes(normalized)) redirectUris.push(normalized);
      }

      const reqAuthMethod = String(body.token_endpoint_auth_method || 'none').trim();
      const authMethod: OAuthAuthMethod =
        reqAuthMethod === 'client_secret_post' || reqAuthMethod === 'client_secret_basic' || reqAuthMethod === 'none'
          ? reqAuthMethod
          : 'none';

      const clientId = `${CLIENT_ID_PREFIX}${crypto.randomBytes(18).toString('base64url')}`;
      const rawSecret = authMethod !== 'none' ? `${CLIENT_SECRET_PREFIX}${crypto.randomBytes(24).toString('base64url')}` : undefined;
      const clientName = sanitizeClientName(body.client_name);
      const clientUri = isValidClientUri(body.client_uri);

      if (clients.size >= MAX_CLIENTS) {
        const sorted = Array.from(clients.values()).sort((a, b) => (a.lastUsedAt || a.createdAt) - (b.lastUsedAt || b.createdAt));
        const activeClientIds = new Set(Array.from(grants.values()).filter((g) => !g.revokedAt).map((g) => g.clientId));
        for (const old of sorted) {
          if (!activeClientIds.has(old.clientId)) {
            clients.delete(old.clientId);
            if (clients.size < MAX_CLIENTS) break;
          }
        }
        if (clients.size >= MAX_CLIENTS && sorted[0]) clients.delete(sorted[0].clientId);
      }

      const record: OAuthClientRecord = {
        clientId,
        ...(rawSecret ? { clientSecretHash: sha256Hex(rawSecret) } : {}),
        clientName,
        redirectUris,
        tokenEndpointAuthMethod: authMethod,
        createdAt: now,
        ...(clientUri ? { clientUri } : {})
      };
      clients.set(clientId, record);
      registerTimestamps.push(now);
      persistState();

      return res.status(201).json({
        client_id: clientId,
        ...(rawSecret ? { client_secret: rawSecret, client_secret_expires_at: 0 } : {}),
        client_id_issued_at: Math.floor(now / 1000),
        client_name: clientName,
        redirect_uris: redirectUris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: authMethod,
        scope: 'owner manager',
        ...(clientUri ? { client_uri: clientUri } : {})
      });
    });

    // 4. OAuth 2.1 + PKCE Authorization Endpoint (GET displays approval UI)
    app.get('/oauth/authorize', (req: express.Request, res: express.Response) => {
      setAuthorizeSecurityHeaders(res);
      pruneExpired();

      const clientId = String(req.query?.client_id || '').trim();
      const redirectUri = String(req.query?.redirect_uri || '').trim();
      const responseType = String(req.query?.response_type || '').trim();
      const codeChallenge = String(req.query?.code_challenge || '').trim();
      const codeChallengeMethod = String(req.query?.code_challenge_method || '').trim();
      const state = typeof req.query?.state === 'string' ? req.query.state.slice(0, 512) : undefined;
      const scopeRaw = req.query?.scope;

      const client = clientId ? clients.get(clientId) : undefined;
      if (!client) {
        return res
          .status(400)
          .type('html')
          .send(
            renderPage(
              'Invalid Client',
              '<h1>Unknown application</h1><p>This app is not registered with this shop. Try reconnecting from your AI assistant so it can register automatically.</p>'
            )
          );
      }

      if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
        return res
          .status(400)
          .type('html')
          .send(
            renderPage(
              'Invalid Redirect Address',
              '<h1>Redirect address mismatch</h1><p>The callback address supplied by this app does not match its registered redirect URL.</p>'
            )
          );
      }

      const origin = getOrigin(req);
      if (responseType !== 'code') {
        return redirectWithParams(res, redirectUri, {
          error: 'unsupported_response_type',
          error_description: 'Only response_type=code is supported.',
          state,
          iss: origin
        });
      }

      if (!isValidPkceChallenge(codeChallenge) || codeChallengeMethod !== 'S256') {
        return redirectWithParams(res, redirectUri, {
          error: 'invalid_request',
          error_description: 'PKCE with code_challenge_method=S256 is required.',
          state,
          iss: origin
        });
      }

      const parsedScope = parseRequestedScopes(scopeRaw);
      const session = getSessionFromRequest(req);
      const signedInRole: OAuthRole | null =
        session?.role === 'owner' ? 'owner' : session?.role === 'service' ? 'service' : null;

      if (pendingRequests.size >= MAX_PENDING) {
        const firstKey = pendingRequests.keys().next().value;
        if (firstKey) pendingRequests.delete(firstKey);
      }

      const reqId = crypto.randomBytes(24).toString('base64url');
      const csrfToken = crypto.randomBytes(24).toString('base64url');
      const pending: PendingAuthRequest = {
        reqId,
        csrfToken,
        clientId: client.clientId,
        clientName: client.clientName,
        redirectUri,
        state,
        codeChallenge,
        codeChallengeMethod: 'S256',
        requestedRole: parsedScope.role,
        canChooseRole: !parsedScope.explicitManagerOnly,
        requestedScope: parsedScope.scope,
        origin,
        expiresAt: Date.now() + PENDING_TTL_MS
      };
      pendingRequests.set(reqId, pending);

      return res.type('html').send(renderApprovalForm(pending, signedInRole));
    });

    // 5. OAuth 2.1 + PKCE Authorization Submission (POST verifies approval & issues code)
    app.post('/oauth/authorize', async (req: express.Request, res: express.Response) => {
      setAuthorizeSecurityHeaders(res);
      pruneExpired();

      const reqId = String(req.body?.req_id || '').trim();
      const csrf = String(req.body?.csrf || '').trim();
      const decision = String(req.body?.decision || '').trim().toLowerCase();

      const pending = reqId ? pendingRequests.get(reqId) : undefined;
      if (!pending || pending.expiresAt < Date.now()) {
        return res
          .status(400)
          .type('html')
          .send(
            renderPage(
              'Request Expired',
              '<h1>Authorization request expired</h1><p>Please go back to your AI assistant and start the connection again.</p>'
            )
          );
      }

      if (!csrf || !safeEqualStr(pending.csrfToken, csrf)) {
        pendingRequests.delete(reqId);
        return res
          .status(403)
          .type('html')
          .send(
            renderPage(
              'Invalid Request',
              '<h1>Security check failed</h1><p>This authorization form could not be verified. Please restart the connection from your AI assistant.</p>'
            )
          );
      }

      if (decision !== 'allow') {
        pendingRequests.delete(reqId);
        return redirectWithParams(res, pending.redirectUri, {
          error: 'access_denied',
          error_description: 'The shop owner denied the connection request.',
          state: pending.state,
          iss: pending.origin
        });
      }

      const session = getSessionFromRequest(req);
      let authRole: OAuthRole | null =
        session?.role === 'owner' ? 'owner' : session?.role === 'service' ? 'service' : null;
      let subjectLabel = String(session?.userId || authRole || '').replace(/^(api|oauth):/i, '').slice(0, 80);

      // If no Owner/Manager browser session, verify the credentials entered on the approval form
      if (!authRole) {
        const username = String(req.body?.username || '');
        const password = String(req.body?.password || '');
        const verified = await verifyStaffCredentials(req, username, password);
        if (!verified.ok) {
          // Keep pending request alive so user can retry password without restarting OAuth flow
          return res.status(verified.lockedSeconds ? 429 : 401).type('html').send(renderApprovalForm(pending, null, verified.error));
        }
        authRole = verified.role;
        subjectLabel = verified.subjectLabel;
      }

      // Enforce least privilege: manager can only grant 'service'; owner can choose 'owner' or 'service'
      const chosenRaw = String(req.body?.granted_role || pending.requestedRole).trim().toLowerCase();
      const grantedRole: OAuthRole =
        authRole === 'owner' && pending.canChooseRole && chosenRaw !== 'service' ? 'owner' : 'service';
      const grantedScope = roleToScopeString(grantedRole);

      pendingRequests.delete(reqId);

      if (authCodes.size >= MAX_AUTH_CODES) {
        const firstKey = authCodes.keys().next().value;
        if (firstKey) authCodes.delete(firstKey);
      }

      const rawCode = `${AUTH_CODE_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
      const codeHash = sha256Hex(rawCode);
      authCodes.set(codeHash, {
        codeHash,
        clientId: pending.clientId,
        redirectUri: pending.redirectUri,
        codeChallenge: pending.codeChallenge,
        codeChallengeMethod: 'S256',
        role: grantedRole,
        scope: grantedScope,
        subjectLabel: subjectLabel || grantedRole,
        expiresAt: Date.now() + AUTH_CODE_TTL_MS,
        used: false
      });

      return redirectWithParams(res, pending.redirectUri, {
        code: rawCode,
        state: pending.state,
        iss: pending.origin
      });
    });

    // 6. OAuth 2.1 Token Endpoint (authorization_code + PKCE S256, and refresh_token rotation)
    app.post('/api/v1/oauth/token', (req: express.Request, res: express.Response) => {
      res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });
      pruneExpired();

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const grantType = String(body.grant_type || '').trim();

      const clientAuth = authenticateTokenClient(req, body);
      if (!clientAuth.ok) {
        return res.status(clientAuth.status).json({
          error: clientAuth.error,
          error_description: clientAuth.error_description
        });
      }
      const { client } = clientAuth;
      const now = Date.now();

      if (grantType === 'authorization_code') {
        const rawCode = String(body.code || '').trim();
        const redirectUri = String(body.redirect_uri || '').trim();
        const codeVerifier = String(body.code_verifier || '').trim();

        if (!rawCode || !rawCode.startsWith(AUTH_CODE_PREFIX)) {
          return res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid authorization code.' });
        }
        const codeHash = sha256Hex(rawCode);
        const rec = authCodes.get(codeHash);
        if (!rec || rec.expiresAt < now) {
          return res.status(400).json({ error: 'invalid_grant', error_description: 'Authorization code is invalid or expired.' });
        }
        if (rec.used) {
          // OAuth 2.1 replay protection: revoke any grant originally created from this code
          if (rec.grantId) revokeGrantById(rec.grantId);
          return res.status(400).json({ error: 'invalid_grant', error_description: 'Authorization code has already been used.' });
        }
        if (rec.clientId !== client.clientId) {
          return res.status(400).json({ error: 'invalid_grant', error_description: 'Authorization code does not belong to this client.' });
        }
        if (!redirectUri || rec.redirectUri !== redirectUri) {
          return res.status(400).json({ error: 'invalid_grant', error_description: 'redirect_uri does not match authorization request.' });
        }
        if (!isValidPkceVerifier(codeVerifier)) {
          return res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid PKCE code_verifier format.' });
        }
        const computedChallenge = sha256Base64Url(codeVerifier);
        if (!safeEqualStr(computedChallenge, rec.codeChallenge)) {
          return res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE code_verifier mismatch.' });
        }

        // Consume authorization code (single-use)
        rec.used = true;

        const accessToken = `${ACCESS_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
        const refreshToken = `${REFRESH_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
        const grantId = `og_${crypto.randomBytes(12).toString('base64url')}`;
        rec.grantId = grantId;

        if (grants.size >= MAX_GRANTS) {
          const oldest = Array.from(grants.values()).sort((a, b) => (a.revokedAt || a.lastUsedAt || a.createdAt) - (b.revokedAt || b.lastUsedAt || b.createdAt))[0];
          if (oldest) grants.delete(oldest.id);
        }

        const grant: OAuthGrantRecord = {
          id: grantId,
          clientId: client.clientId,
          clientName: client.clientName,
          redirectUri: rec.redirectUri,
          role: rec.role,
          scope: rec.scope,
          subjectLabel: rec.subjectLabel,
          accessTokenHash: sha256Hex(accessToken),
          accessExpiresAt: now + ACCESS_TOKEN_TTL_MS,
          refreshTokenHash: sha256Hex(refreshToken),
          refreshExpiresAt: now + REFRESH_TOKEN_TTL_MS,
          createdAt: now
        };
        grants.set(grantId, grant);
        client.lastUsedAt = now;
        rebuildGrantIndexes();
        persistState();

        return res.status(200).json({
          access_token: accessToken,
          token_type: 'Bearer',
          expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
          refresh_token: refreshToken,
          scope: grant.scope
        });
      }

      if (grantType === 'refresh_token') {
        const rawRefresh = String(body.refresh_token || '').trim();
        if (!rawRefresh || !rawRefresh.startsWith(REFRESH_TOKEN_PREFIX)) {
          return res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid refresh_token.' });
        }
        const refreshHash = sha256Hex(rawRefresh);
        const grantId = grantIdByRefreshHash.get(refreshHash);
        if (!grantId) {
          return res.status(400).json({ error: 'invalid_grant', error_description: 'Refresh token is invalid, rotated, or revoked.' });
        }
        const grant = grants.get(grantId);
        if (!grant || grant.revokedAt || grant.refreshExpiresAt < now) {
          return res.status(400).json({ error: 'invalid_grant', error_description: 'Refresh token is expired or revoked.' });
        }
        if (grant.clientId !== client.clientId) {
          return res.status(400).json({ error: 'invalid_grant', error_description: 'Refresh token does not belong to this client.' });
        }
        if (!safeEqualStr(grant.refreshTokenHash, refreshHash)) {
          return res.status(400).json({ error: 'invalid_grant', error_description: 'Refresh token mismatch.' });
        }

        // Rotate both access and refresh tokens immediately
        const newAccessToken = `${ACCESS_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
        const newRefreshToken = `${REFRESH_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
        grant.accessTokenHash = sha256Hex(newAccessToken);
        grant.accessExpiresAt = now + ACCESS_TOKEN_TTL_MS;
        grant.refreshTokenHash = sha256Hex(newRefreshToken);
        grant.refreshExpiresAt = now + REFRESH_TOKEN_TTL_MS;
        grant.rotatedAt = now;
        grant.lastUsedAt = now;
        client.lastUsedAt = now;
        onGrantRevoked?.(grant.id);
        rebuildGrantIndexes();
        persistState();

        return res.status(200).json({
          access_token: newAccessToken,
          token_type: 'Bearer',
          expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
          refresh_token: newRefreshToken,
          scope: grant.scope
        });
      }

      return res.status(400).json({
        error: 'unsupported_grant_type',
        error_description: 'Supported grant_types are authorization_code and refresh_token.'
      });
    });

    // 7. RFC 7009 Token Revocation Endpoint
    app.post('/api/v1/oauth/revoke', (req: express.Request, res: express.Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const rawToken = String(req.body?.token || '').trim();
      if (rawToken) {
        const hash = sha256Hex(rawToken);
        const grantId = grantIdByAccessHash.get(hash) || grantIdByRefreshHash.get(hash);
        if (grantId) {
          const g = grants.get(grantId);
          const clientIdParam = String(req.body?.client_id || '').trim();
          if (g && (!clientIdParam || g.clientId === clientIdParam)) {
            revokeGrantById(grantId);
          }
        }
      }
      // RFC 7009 always responds 200 OK
      return res.status(200).json({ ok: true });
    });

    // 8. Owner-only Connected OAuth Agents list (never exposed to API keys or OAuth tokens via API_KEY_BLOCKED)
    app.get('/api/v1/integration/oauth-clients', requireRole('owner'), (_req: express.Request, res: express.Response) => {
      res.setHeader('Cache-Control', 'no-store');
      pruneExpired();
      const now = Date.now();
      const list = Array.from(grants.values())
        .sort((a, b) => (b.lastUsedAt || b.createdAt) - (a.lastUsedAt || a.createdAt))
        .map((g) => ({
          id: g.id,
          clientId: g.clientId,
          clientName: g.clientName,
          redirectUri: g.redirectUri,
          redirectDomain: safeHostOf(g.redirectUri),
          role: g.role,
          scope: g.scope,
          subjectLabel: g.subjectLabel,
          createdAt: g.createdAt,
          rotatedAt: g.rotatedAt || null,
          lastUsedAt: g.lastUsedAt || null,
          lastUsedIp: g.lastUsedIp || null,
          accessExpiresAt: g.accessExpiresAt,
          refreshExpiresAt: g.refreshExpiresAt,
          revokedAt: g.revokedAt || null,
          active: !g.revokedAt && g.refreshExpiresAt > now
        }));
      return res.json({
        ok: true,
        clients: list,
        activeCount: list.filter((c) => c.active).length,
        registeredClientCount: clients.size
      });
    });

    // 9. Owner-only Disconnect / Revoke connected OAuth Agent
    app.delete('/api/v1/integration/oauth-clients/:id', requireRole('owner'), (req: express.Request, res: express.Response) => {
      res.setHeader('Cache-Control', 'no-store');
      const id = String(req.params?.id || '').trim();
      if (!id || !grants.has(id)) {
        return res.status(404).json({ ok: false, error: 'Connected OAuth agent not found.' });
      }
      revokeGrantById(id);
      return res.json({ ok: true, id, revoked: true });
    });
  };

  return {
    registerRoutes,
    resolveAccessToken,
    hasValidAccessToken,
    recordTokenUse,
    revokeGrantById,
    hydrate,
    getOrigin
  };
}
