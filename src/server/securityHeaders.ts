import fs from 'node:fs';
import path from 'node:path';

// Browser security headers: Content-Security-Policy, HSTS, Permissions-Policy.
// Kept in one small file so it can be tested without starting the server.

/** CSP_MODE (env): 'enforce' (default) | 'report-only' (log violations, block nothing) | 'off' (no CSP at all: the emergency switch). */
export type CspMode = 'enforce' | 'report-only' | 'off';
export const cspModeFrom = (v: unknown): CspMode => {
  const s = String(v ?? '').trim().toLowerCase();
  return s === 'off' || s === 'report-only' ? (s as CspMode) : 'enforce';
};

// Third-party hosts the shop really uses (found by searching the whole source):
//  - the 3D model viewer script (4 fallbacks) and its model file
//  - Google Fonts
//  - Firebase Authentication (Google Sign-In popup/iframe) & Firestore
//  - eSewa payment form
const VIEWER_SCRIPT_HOSTS = ['https://ajax.googleapis.com', 'https://cdn.jsdelivr.net', 'https://unpkg.com', 'https://esm.sh', 'https://www.gstatic.com'];
const VIEWER_DATA_HOSTS = ['https://cdn.jsdelivr.net', 'https://raw.githubusercontent.com', 'https://www.gstatic.com', 'https://unpkg.com', 'https://esm.sh', 'https://ajax.googleapis.com'];
const MAP_DATA_HOSTS = ['https://tiles.openfreemap.org', 'https://server.arcgisonline.com', 'https://photon.komoot.io'];
const ESEWA_FORM_HOSTS = ['https://rc-epay.esewa.com.np', 'https://epay.esewa.com.np', 'https://esewa.com.np'];

const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i;

export const resolveFirebaseAuthOrigins = (cwd: string = process.cwd()): string[] => {
  const hosts = new Set<string>(['proud-brace-k0z9n.firebaseapp.com']);
  try {
    const raw = fs.readFileSync(path.resolve(cwd, 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { authDomain?: unknown; projectId?: unknown };
    const authDomain = typeof parsed.authDomain === 'string' ? parsed.authDomain.trim().toLowerCase() : '';
    const projectId = typeof parsed.projectId === 'string' ? parsed.projectId.trim().toLowerCase() : '';
    if (authDomain && HOSTNAME_RE.test(authDomain)) hosts.add(authDomain);
    if (projectId && /^[a-z0-9-]+$/.test(projectId)) {
      hosts.add(`${projectId}.firebaseapp.com`);
      hosts.add(`${projectId}.web.app`);
    }
  } catch {
    // Fallback to default configured authDomain above when config file is absent in isolated unit tests
  }
  return Array.from(hosts).map((h) => `https://${h}`);
};

const FIREBASE_AUTH_ORIGINS = resolveFirebaseAuthOrigins();
const FIREBASE_SCRIPT_HOSTS = ['https://apis.google.com', 'https://accounts.google.com'];
const FIREBASE_FRAME_HOSTS = [...FIREBASE_AUTH_ORIGINS, 'https://accounts.google.com'];
const FIREBASE_CONNECT_HOSTS = [
  'https://identitytoolkit.googleapis.com',
  'https://securetoken.googleapis.com',
  'https://www.googleapis.com',
  'https://firestore.googleapis.com',
  'https://firebase.googleapis.com',
  'https://firebaseinstallations.googleapis.com',
  'https://apis.google.com',
  'https://accounts.google.com',
  ...FIREBASE_AUTH_ORIGINS,
];

const AISTUDIO_FRAME_ANCESTORS =
  `'self' https://aistudio.google.com https://*.aistudio.google.com https://*.googleusercontent.com https://*.ai.studio`;

/**
 * Resolves the CSP frame-ancestors directive:
 *  - Explicit CSP_FRAME_ANCESTORS env var always wins (e.g. "'none'" or "'self'").
 *  - On standalone custom production domains (APP_URL not on AI Studio / Cloud Run preview), defaults to strict "'self'".
 *  - On AI Studio preview runtimes, restricts framing strictly to self + official AI Studio preview hosts (blocking arbitrary third-party clickjacking).
 */
export const resolveFrameAncestors = (env: Record<string, string | undefined> = process.env): string => {
  const explicit = String(env.CSP_FRAME_ANCESTORS || '').replace(/[;\r\n]+/g, ' ').trim();
  if (explicit) return explicit;
  const containerCsp = String(env.CSP_HEADER_VALUE || '').trim();
  const m = containerCsp.match(/frame-ancestors\s+([^;]+)/i);
  if (m && m[1]?.trim()) {
    return `${m[1].trim()} https://*.aistudio.google.com https://*.googleusercontent.com https://*.ai.studio`;
  }
  const appUrl = String(env.APP_URL || '').trim().toLowerCase();
  const isCustomDomain =
    appUrl.startsWith('http') &&
    !/ais-(dev|pre)-/.test(appUrl) &&
    !appUrl.includes('localhost') &&
    !appUrl.includes('127.0.0.1') &&
    !appUrl.includes('aistudio.google.com');
  return isCustomDomain ? `'self'` : AISTUDIO_FRAME_ANCESTORS;
};

export const buildCsp = (opts?: { frameAncestors?: string }): string =>
  [
    `default-src 'self'`,
    // no 'unsafe-inline' and no 'unsafe-eval' for scripts: an injected <script> or inline handler will not run
    `script-src 'self' 'wasm-unsafe-eval' ${VIEWER_SCRIPT_HOSTS.join(' ')} ${FIREBASE_SCRIPT_HOSTS.join(' ')}`,
    `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net`,
    `font-src 'self' data: https://fonts.gstatic.com`,
    // product photos can be any https address the owner pastes
    `img-src 'self' data: blob: https:`,
    `media-src 'self' data: blob: https:`,
    `connect-src 'self' data: blob: ${VIEWER_DATA_HOSTS.join(' ')} ${MAP_DATA_HOSTS.join(' ')} ${FIREBASE_CONNECT_HOSTS.join(' ')}`,
    `worker-src 'self' blob:`,
    `frame-src 'self' ${FIREBASE_FRAME_HOSTS.join(' ')}`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self' ${ESEWA_FORM_HOSTS.join(' ')}`,
    `manifest-src 'self'`,
    `frame-ancestors ${opts?.frameAncestors || resolveFrameAncestors()}`,
    `report-uri /api/csp-report`
  ].join('; ');

export const PERMISSIONS_POLICY = 'camera=(self), microphone=(self), geolocation=(self), payment=(self), usb=(), serial=(), bluetooth=(), midi=(), magnetometer=(), gyroscope=(self), accelerometer=(self)';

/** headers to set for one request */
export const securityHeadersFor = (opts: { secure: boolean; mode: CspMode; production: boolean; frameAncestors?: string }): Record<string, string> => {
  const resolvedFrameAncestors = opts.frameAncestors || resolveFrameAncestors();
  const h: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': PERMISSIONS_POLICY,
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups'
  };
  if (resolvedFrameAncestors === `'none'`) {
    h['X-Frame-Options'] = 'DENY';
  } else if (resolvedFrameAncestors === `'self'`) {
    h['X-Frame-Options'] = 'SAMEORIGIN';
  }
  // HSTS only over https (a browser ignores it on plain http anyway). One year; no includeSubDomains / preload on purpose
  // (those also affect other sub-sites of the domain and are hard to undo).
  if (opts.secure) h['Strict-Transport-Security'] = 'max-age=31536000';
  // CSP only for the built site: the development server needs inline / eval scripts for itself
  if (opts.production && opts.mode !== 'off') {
    h[opts.mode === 'report-only' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy'] = buildCsp({
      frameAncestors: resolvedFrameAncestors
    });
  }
  return h;
};

/** Turns a browser's violation report (old `csp-report` format or the newer Reporting API list) into short plain lines. Extension noise is dropped. */
export const parseCspReports = (body: unknown): string[] => {
  const items: any[] = [];
  const b: any = body;
  if (b && typeof b === 'object') {
    if (b['csp-report'] && typeof b['csp-report'] === 'object') items.push(b['csp-report']);
    else if (Array.isArray(b)) { for (const r of b) if (r && typeof r === 'object') items.push(r.body || r); }
    else items.push(b.body || b);
  }
  const out: string[] = [];
  for (const r of items.slice(0, 5)) {
    const directive = String(r['effective-directive'] || r['effectiveDirective'] || r['violated-directive'] || r['violatedDirective'] || '').split(' ')[0].slice(0, 40);
    let blocked = String(r['blocked-uri'] || r['blockedURL'] || r['blocked'] || '').slice(0, 200);
    if (!directive) continue;
    if (/^(chrome|moz|safari|ms-browser)-extension:|^(chrome|moz)-extension|^webkit-masked-url|^about:/i.test(blocked)) continue; // a browser add-on, not our site
    blocked = blocked.replace(/[?#].*$/, ''); // never keep query strings (they can hold tokens)
    out.push(`${directive} blocked ${blocked || '(inline / eval)'}`);
  }
  return out;
};
