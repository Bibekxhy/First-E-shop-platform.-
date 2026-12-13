import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { checkEmail } from './customerAuth.ts';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const MAX_TOKEN_LENGTH = 8192;
const CLOCK_SKEW_SECONDS = 60;
const MAX_IAT_SKEW_SECONDS = 300;

interface CertCache {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let certCache: CertCache | null = null;
let cachedProjectId: string | null | undefined;

function getFirebaseProjectId(): string | null {
  if (cachedProjectId !== undefined) return cachedProjectId;
  const envId = String(process.env.FIREBASE_PROJECT_ID || '').trim();
  if (envId) {
    cachedProjectId = envId;
    return cachedProjectId;
  }
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: unknown };
    const id = typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
    cachedProjectId = id || null;
  } catch {
    cachedProjectId = null;
  }
  return cachedProjectId;
}

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 3600;
  const match = /max-age=(\d+)/i.exec(cacheControl);
  if (!match) return 3600;
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed) || parsed < 60) return 60;
  return Math.min(parsed, 86400);
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && certCache.expiresAtMs > now) {
    return certCache.certs;
  }
  const res = await fetch(GOOGLE_CERTS_URL, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Google signing keys (${res.status}).`);
  }
  const data = (await res.json()) as unknown;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Unexpected response format from Google signing keys endpoint.');
  }
  const certs: Record<string, string> = {};
  for (const [kid, pem] of Object.entries(data as Record<string, unknown>)) {
    if (typeof kid === 'string' && typeof pem === 'string' && pem.includes('BEGIN CERTIFICATE')) {
      certs[kid] = pem;
    }
  }
  if (Object.keys(certs).length === 0) {
    throw new Error('No valid Google signing certificates returned.');
  }
  const maxAgeSec = parseMaxAgeSeconds(res.headers.get('cache-control'));
  certCache = {
    certs,
    expiresAtMs: now + maxAgeSec * 1000,
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const json = Buffer.from(segment, 'base64url').toString('utf8');
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

export type VerifiedGoogleTokenResult =
  | { ok: true; email: string; uid: string; name: string }
  | { ok: false; error: string };

/**
 * Cryptographically verifies a Firebase Auth Google ID token on the server against
 * Google's official public X.509 certificates without trusting any client-claimed email.
 */
export async function verifyFirebaseGoogleIdToken(rawToken: unknown): Promise<VerifiedGoogleTokenResult> {
  if (typeof rawToken !== 'string') {
    return { ok: false, error: 'Invalid Google sign-in token.' };
  }
  const token = rawToken.trim();
  if (!token || token.length > MAX_TOKEN_LENGTH) {
    return { ok: false, error: 'Invalid Google sign-in token.' };
  }

  const projectId = getFirebaseProjectId();
  if (!projectId) {
    return { ok: false, error: 'Google Gmail verification is not configured on the server.' };
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, error: 'Malformed Google sign-in token.' };
  }
  const [rawHeader, rawPayload, rawSignature] = parts;
  if (!rawHeader || !rawPayload || !rawSignature) {
    return { ok: false, error: 'Malformed Google sign-in token.' };
  }

  const header = decodeBase64UrlJson<{ alg?: unknown; kid?: unknown; typ?: unknown }>(rawHeader);
  const payload = decodeBase64UrlJson<{
    aud?: unknown;
    iss?: unknown;
    sub?: unknown;
    exp?: unknown;
    iat?: unknown;
    auth_time?: unknown;
    email?: unknown;
    email_verified?: unknown;
    name?: unknown;
    firebase?: { sign_in_provider?: unknown };
  }>(rawPayload);

  if (!header || !payload) {
    return { ok: false, error: 'Could not read Google sign-in token.' };
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return { ok: false, error: 'Unsupported Google sign-in token signature.' };
  }

  let certPem: string | undefined;
  try {
    const certs = await fetchGooglePublicCerts(false);
    certPem = certs[header.kid];
    if (!certPem) {
      const refreshed = await fetchGooglePublicCerts(true);
      certPem = refreshed[header.kid];
    }
  } catch (err) {
    console.error('[firebase-verify] Unable to load Google public certs:', err instanceof Error ? err.message : err);
    return { ok: false, error: 'Could not verify your Gmail with Google right now. Please try again.' };
  }

  if (!certPem) {
    return { ok: false, error: 'Google sign-in token key is no longer valid. Please select your Gmail again.' };
  }

  try {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${rawHeader}.${rawPayload}`);
    verifier.end();
    const signatureBuf = Buffer.from(rawSignature, 'base64url');
    if (!verifier.verify(certPem, signatureBuf)) {
      return { ok: false, error: 'Google sign-in verification failed. Please select your Gmail again.' };
    }
  } catch {
    return { ok: false, error: 'Google sign-in verification failed. Please select your Gmail again.' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (payload.aud !== projectId || payload.iss !== expectedIssuer) {
    return { ok: false, error: 'Google sign-in token does not belong to this app.' };
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    return { ok: false, error: 'Google sign-in token is missing a valid user identity.' };
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec - CLOCK_SKEW_SECONDS) {
    return { ok: false, error: 'Your selected Gmail session expired. Please tap to select your Gmail again.' };
  }
  if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSec + MAX_IAT_SKEW_SECONDS) {
    return { ok: false, error: 'Invalid Google sign-in token timestamp.' };
  }
  if (
    typeof payload.auth_time !== 'number' ||
    !Number.isFinite(payload.auth_time) ||
    payload.auth_time > nowSec + MAX_IAT_SKEW_SECONDS
  ) {
    return { ok: false, error: 'Invalid Google sign-in authentication time.' };
  }
  if (payload.firebase?.sign_in_provider !== 'google.com') {
    return { ok: false, error: 'Please select a Google (Gmail) account.' };
  }
  if (payload.email_verified !== true) {
    return { ok: false, error: 'This Google account does not have a verified e-mail address.' };
  }

  const emailCheck = checkEmail(payload.email);
  if (!emailCheck.ok) {
    return { ok: false, error: 'This Google account does not have a valid e-mail address.' };
  }

  return {
    ok: true,
    email: emailCheck.email,
    uid: payload.sub,
    name: typeof payload.name === 'string' ? payload.name.trim().slice(0, 80) : '',
  };
}
