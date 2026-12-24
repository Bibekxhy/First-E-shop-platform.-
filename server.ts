import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import os from 'node:os';
import fs from 'fs';
import crypto from 'crypto';
import zlib from 'zlib';
import nodemailer from 'nodemailer';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import { fileURLToPath } from 'url';
import sharp from 'sharp';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { mergePieces, catalogChecksum, countProducts, RESET_COUNTDOWN_SECONDS } from './src/utils/shopBackup.ts';
import { INITIAL_STORE_SETTINGS } from './src/data/initialCatalog.ts';
import { sanitizeCategoryTree, itemCategoryId, itemMatchesCategory } from './src/data/categories.ts';
import { assignProductCodes } from './src/utils/productCode.ts';
import { assignProductSlugs, resolveProductSlug } from './src/utils/productSlug.ts';
import { categorySlugFor, findCategoryBySlug } from './src/utils/categorySlug.ts';
import { auditStoreSeo } from './src/utils/seoAudit.ts';
import { collectProductImageCandidates } from './src/utils/productImage.ts';
import { prioritizePromotionalItems } from './src/utils/pricing.ts';
import {
  buildProductShareMeta,
  buildPublicProductPayload,
  escapeHtmlAttr,
  injectProductMetaIntoHtml,
  resolveProductOgImageSource,
  resolvePublicOrigin,
  resolveSharedProductFromGroups,
  resolveTrustedRequestHost
} from './src/server/productMeta.ts';
import {
  buildGoogleShoppingFeedXml,
  buildLlmsTxt,
  buildRobotsTxt,
  buildSitemapXml,
  collectAllPublicProductImageUrls,
  injectCategorySeoIntoHtml,
  injectHomepageSeoIntoHtml,
  injectNotFoundSeoIntoHtml,
  renderStorefrontOgBanner,
  resolveBingSiteVerification,
  resolveGoogleSiteVerification
} from './src/server/seoEngine.ts';
import { buildChartForClassification, type SizeAudience, type ChartGarmentType } from './src/utils/sizeChart.ts';
import { cleanEmail, repairEmail } from './src/utils/email.ts';
import { computePrice } from './src/utils/pricing.ts';
import { createDriverStore, DRIVER_KEY_DIGITS, reloadDriverStores, hydrateDriverStores } from './src/server/driverKeys.ts';
import { gzipMiddleware, writeRateLimiter, configureWriteRateLimiter } from './src/server/compress.ts';
import { cspModeFrom, securityHeadersFor, parseCspReports } from './src/server/securityHeaders.ts';
import { LEGACY_DEFAULT_PIN, checkPin, checkEmail, maskEmail as maskCustomerEmail, createCodeBook, createAccountPinGuard } from './src/server/customerAuth.ts';
import { createVolatileState, mapPart, timesPart, isRecord } from './src/server/volatileState.ts';
import { registerIntegrationRoutes } from './src/server/routes/integration.ts';
import { registerChatMessageRoutes } from './src/server/routes/chatmessages.ts';
import { registerOrdersAndSyncRoutes } from './src/server/routes/orderssync.ts';
import { registerOwnerCustomerRoutes } from './src/server/routes/ownercustomers.ts';
import { registerAiRoutes } from './src/server/routes/ai.ts';
import { registerAuthRoutes } from './src/server/routes/auth.ts';
import { codeEmailBody } from './src/server/codeMail.ts';
import { createCustomerDevices, customerNewDeviceEmail } from './src/server/customerDevices.ts';
import { registerOwnerApprovalRoutes } from './src/server/routes/ownerapproval.ts';
import { createOwnerApprovals, createOwnerBackupCodes } from './src/server/ownerApproval.ts';
import { registerCustomerAccountRoutes } from './src/server/routes/customeraccounts.ts';
import { registerOwnerResetRoutes } from './src/server/routes/ownerreset.ts';
import { registerOwnerBackupAndMailRoutes } from './src/server/routes/ownermail.ts';
import { registerStockAndReviewRoutes } from './src/server/routes/stock.ts';
import { registerCatalogResetRoutes } from './src/server/routes/catalog.ts';
import { registerPromoRoutes } from './src/server/routes/promos.ts';
import type { PromoCode } from './src/utils/promos.ts';
import type { ServerSession } from './src/server/sessionTypes.ts';
import { createCatalogLookup } from './src/server/catalogLookup.ts';
import { shutdownBcryptPool } from './src/server/bcryptPool.ts';
import { registerPushRoutes } from './src/server/routes/push.ts';
import { registerProfilePhotoRoutes } from './src/server/routes/profilephotos.ts';
import { createProfilePhotoStore, photoSpaceCheck } from './src/server/profilePhotos.ts';
import { PROFILE_PHOTOS_ENABLED } from './src/server/profilePhotoFlag.ts';
import { SHOP } from './src/shopConfig.ts';
import { applyEnvGuard, envGuardCheck } from './src/ops/envGuard.ts';
import { goLiveChecks } from './src/ops/goLiveCheck.ts';
import { pickRecoveryEmail } from './src/auth/recoveryEmail.ts';
import { createKnownDevices, newDeviceEmail, describeDevice, resolveIpLocation, type HubRole } from './src/server/knownDevices.ts';
import { createLoginGuard, cleanDeviceId, waitText, type LoginKind } from './src/server/loginGuard.ts';
import { normalizeComboItem } from './src/utils/combo.ts';
import { cleanPin } from './src/utils/deliveryPin.ts';
import { cleanDeliveryFee, deliveryFeeOf, orderDeliveryCharge, orderToPay } from './src/utils/delivery.ts';
import { repriceOrderLower, staffMoveAllowed, serviceMoveAllowed, applyStaffStatus, type PriceLookup } from './src/server/orderPricing.ts';
import { opsRequestTimer, initOps, registerOpsRoutes, opsErrorHandler } from './src/ops/index.ts';
import { createDurable, registerDurableRoutes } from './src/ops/durable/index.ts';
import { createEmailQueue, registerEmailRoutes, emailHealthChecks, maskEmail } from './src/ops/emailQueue.ts';
import { resolveSmtpConfig, smtpConfigFingerprint as computeSmtpFingerprint, smtpPassFingerprint, maskFromHeader } from './src/ops/smtpConfig.ts';
import { parseSmtpError, type ParsedSmtpError } from './src/ops/smtpErrorParser.ts';
import { createBootGuard } from './src/ops/bootGuard.ts';
import { registerCenterRoute, buildCenter } from './src/ops/agents.ts';
import { securitySummary, resetLagWindow, resetApiLatencyWindow } from './src/ops/metrics.ts';
import { recentErrors, recordError } from './src/ops/errorLog.ts';
import { createHeadAgent } from './src/ops/headAgent.ts';
import { createNightly, createAutonomousWatchdog } from './src/ops/headSchedule.ts';
import { applyRetention } from './src/ops/backups.ts';
import { createMailSetup, type SmtpProbe } from './src/ops/mailSetup.ts';
import { cleanShopName, escapeHtml, formatFrom, codeSubject, backupSubject, backupFileName, renameInSubject } from './src/ops/mailIdentity.ts';
import { staticGzip } from './src/ops/webSpeed.ts';
import { isExpired, isHiddenFromStaff } from './src/server/orderExpiry.ts';
import { addSale, summarizeSales, dropReturnedSales, pruneSalesLedgerBeforeReset } from './src/server/salesLedger.ts';
import { totalSales, orderValue } from './src/utils/sales.ts';
import { resolveCategories } from './src/data/categories.ts';
import { ensureUniqueTokens, tokensInUse } from './src/server/orderTokens.ts';
import { sessionLimit, tokensToEvict } from './src/server/sessionLimits.ts';
import { groupReports } from './src/server/reportGroups.ts';
import { declineForStock, waitingFor, keepWaitingFlags } from './src/server/stockHold.ts';
import { checkInput as checkFeedback, isVerifiedBuyer, saveReview, tooMany as tooManyReviews, summaryByProduct, summarize as summarizeFeedback, publicReviews, removeReview, setHidden, ownerList, mergeFeedback, type Feedback } from './src/server/feedback.ts';
import { addMessage, pruneMessages, messagesFor, markRead, restockText, rateText, OUT_OF_STOCK_TEXT, type CustomerMessage } from './src/server/customerMessages.ts';
import {
  appendDirectChatMessage,
  cleanDirectChatText,
  customerCanDirectChat,
  customerOrderNumbers,
  findThreadForCustomer,
  markDirectChatRead as markDirectChatThreadRead,
  pruneExpiredDirectChats
} from './src/server/directChat.ts';
import type { DirectChatThread } from './src/types/store.ts';
import dnsPromises from 'node:dns/promises';
import net from 'node:net';
import { registerPayments } from './src/payments/routes.ts'; // [payments]
import { createTrash, diffDeleted, catalogEntry, applyRecovery, trashPhotoNames, TRASH_RETENTION_DAYS } from './src/ops/trash.ts';
import { createRepairHub } from './src/ops/repair.ts';
import { buildRepairAgents } from './src/ops/repairAgents.ts';
import { repairCatalog } from './src/ops/catalogDoctor.ts';
import { cleanupTemp } from './src/ops/recovery.ts';
import { registerChatbotRoutes } from './src/chatbot/server/routes.ts';
import { ReplyCache, envReplyCacheEnabled } from './src/chatbot/server/replyCache.ts';
import { createIntegrationRouter, reloadIntegrationTokens } from './src/integration/serverIntegration.ts';
import {
  initPushService,
  getVapidPublicKey,
  getVapidKeysForOwner,
  addSubscription,
  removeSubscription,
  sendOrderTransitionPush,
  sendCustomerDirectPush,
  formatMilestoneMessage,
  hydratePushFromSupabase
} from './src/push/serverPush.ts';
import {
  autoResolveSupabaseFromAccessToken,
  checkSupabaseReadiness,
  ensureSupabaseBuckets,
  getSupabaseConfigStatus,
  isSupabaseAccessTokenInvalid,
  isSupabaseAuthError,
  isSupabaseAuthInvalid,
  isSupabaseConfigured,
  isSupabaseSchemaPending,
  markSupabaseAuthInvalid,
  fetchAllRows
} from './src/db/supabaseAdmin.ts';
import { runSupabaseBackfill, runStage2BootstrapOnBoot, verifySupabaseMigration } from './src/db/supabaseBackfill.ts';
import {
  hydrateAllFromSupabase,
  saveCredentialsToSupabase,
  saveSettingsAndVersionsToSupabase,
  syncCatalogToSupabase,
  syncSalesLedgerAndPurgeOrdersInSupabase,
  syncMessagesToSupabase,
  upsertCustomerMessageInSupabase,
  syncDirectChatsToSupabase,
  upsertAuthSessionInSupabase,
  deleteAuthSessionsInSupabase,
  upsertRevokedSessionInSupabase,
  upsertTrashItemInSupabase,
  replaceOrderItemsInSupabase,
  syncRepricedOrdersInSupabase,
  upsertCustomerInSupabase
} from './src/db/supabaseRepo.ts';
import { healDataIntegrity, inspectHealability } from './src/ops/guardian.ts';
import {
  trackPendingImageUpload,
  flushPendingImageUploads,
  downloadProductImageToDir,
  uploadOgImage,
  downloadOgImage
} from './src/db/supabaseStorage.ts';
import {
  cancelPendingSupabaseWritesOnAuthFailure,
  enqueueSupabaseWrite,
  flushSupabaseWriteQueue,
  getSupabaseWriteQueueStats,
  setSupabaseWriteQueueErrorReporter,
  supabaseWriteQueueHealthCheck
} from './src/db/supabaseWriteQueue.ts';
import {
  runSupabaseBackupDrill,
  backupDrillHealthCheck
} from './src/db/supabaseBackupDrill.ts';
import {
  BLACKLIST_BLOCK_MSG,
  SECRET_SETTING_KEYS,
  publicSettings,
  publicGroupsForRole,
  publicCustomer,
  createCustomerIndex,
  createBlacklistHelpers
} from './src/server/storeHelpers.ts';
import {
  SESSION_COOKIE_NAME,
  SESSION_DURATION_MS,
  createSessionPersistence
} from './src/server/sessionPersistence.ts';
import { createRealtimeHub, SSE_PAD, type SseClient } from './src/server/realtimeHub.ts';

dotenv.config();
applyEnvGuard(process.env, (m) => console.warn(m)); // example text from .env.example is never used as a real setting

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Normalize NODE_ENV to 'development' for `npm run dev` (or when dist/index.html is not built yet) so Vite
// middleware runs instead of serving a missing dist/ bundle. Never flip `npm start` to development when dist/ exists.
if (
  !fs.existsSync(path.resolve(__dirname, 'dist', 'index.html')) ||
  (!process.env.DATA_DIR && process.env.npm_lifecycle_event === 'dev')
) {
  process.env.NODE_ENV = 'development';
}

const app = express();
// Express 4 does not catch rejected promises returned by async route handlers; forward them to next(err)
// so unexpected async failures always reach opsErrorHandler instead of hanging client requests.
const installExpressAsyncErrorGuard = (expressApp: any) => {
  const wrapHandler = (fn: any): any => {
    if (Array.isArray(fn)) return fn.map(wrapHandler);
    if (typeof fn !== 'function' || fn.length === 4 || (fn as any).__asyncWrapped) return fn;
    // Do not wrap Express sub-apps / routers (which expose .handle and .use)
    if (typeof fn.handle === 'function' && typeof fn.use === 'function') return fn;
    const wrapped = function (this: any, req: any, res: any, next: any) {
      try {
        const ret = fn.call(this, req, res, next);
        if (ret && typeof ret.then === 'function') {
          ret.catch((err: unknown) => {
            if (typeof next === 'function') next(err);
          });
        }
        return ret;
      } catch (err) {
        if (typeof next === 'function') {
          next(err);
          return;
        }
        throw err;
      }
    };
    (wrapped as any).__asyncWrapped = true;
    return wrapped;
  };
  for (const method of ['get', 'post', 'put', 'patch', 'delete', 'all', 'use'] as const) {
    const orig = expressApp[method];
    if (typeof orig !== 'function') continue;
    expressApp[method] = function (this: any, ...args: any[]) {
      // Preserve Express app.get('settingName') single-arg getter
      if (method === 'get' && args.length === 1 && typeof args[0] === 'string') {
        return orig.apply(this, args);
      }
      return orig.apply(this, args.map(wrapHandler));
    };
  }
};
installExpressAsyncErrorGuard(app);
app.disable('x-powered-by');
// Behind Google's proxy (AI Studio / Cloud Run) every visitor would otherwise look like the same IP, so one attacker could use up the
// login and rate limits for everybody. Default to trusting 1 proxy hop, while allowing TRUST_PROXY=0/false on direct VPS deployments.
const resolveTrustProxySetting = (raw = process.env.TRUST_PROXY): boolean | number | string => {
  const v = String(raw ?? '').trim().toLowerCase();
  if (!v) return 1;
  if (v === '0' || v === 'false' || v === 'off' || v === 'no') return false;
  if (v === 'true' || v === 'on' || v === 'yes') return true;
  if (/^\d+$/.test(v)) return parseInt(v, 10);
  return String(raw).trim();
};
app.set('trust proxy', resolveTrustProxySetting());
// In AI Studio containers where Nginx listens on NGINX_PORT (8080) and proxies to DEFAULT_APP_PORT (3000),
// Node must never bind to NGINX_PORT (that causes EADDRINUSE). In standalone Cloud Run deployments without Nginx,
// Node binds directly to process.env.PORT (e.g. 8080).
const parseAppPort = () => {
  const args = process.argv.slice(2);
  const pIdx = args.indexOf('--port');
  if (pIdx !== -1 && args[pIdx + 1]) {
    const p = parseInt(args[pIdx + 1], 10);
    if (!isNaN(p)) return p;
  }
  const nginxPort = process.env.NGINX_PORT ? parseInt(process.env.NGINX_PORT, 10) : NaN;
  const envPort = process.env.PORT ? parseInt(process.env.PORT, 10) : NaN;
  const defaultAppPort = process.env.DEFAULT_APP_PORT ? parseInt(process.env.DEFAULT_APP_PORT, 10) : NaN;

  if (!isNaN(nginxPort)) {
    if (!isNaN(envPort) && envPort !== nginxPort) return envPort;
    if (!isNaN(defaultAppPort) && defaultAppPort !== nginxPort) return defaultAppPort;
    return nginxPort === 3000 ? 3001 : 3000;
  }
  if (!isNaN(envPort)) return envPort;
  if (!isNaN(defaultAppPort)) return defaultAppPort;
  return 3000;
};
const port = parseAppPort();

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.resolve(__dirname, 'data'));
const DATA_FILE = path.join(DATA_DIR, 'store.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const CREDENTIALS_FILE = path.join(DATA_DIR, 'credentials.json');
const CRITICAL_FILE = path.join(DATA_DIR, 'customers_orders.json'); // small, separate copy of customers + orders
const BACKUP_DIR = path.join(DATA_DIR, 'backups');

// Canonical phone helper routines (rejects foreign country prefixes such as +91-... from matching Nepal 10-digit numbers)
const digitsOf = (v: unknown) => String(v ?? '').replace(/\D/g, '');
const canonicalPhoneDigits = (v: unknown): string => {
  const d = digitsOf(v);
  if (d.length < 7) return '';
  if (d.length <= 10) return d;
  if (d.startsWith('00977') && d.length <= 15) return d.slice(5);
  if (d.startsWith('0977') && d.length <= 14) return d.slice(4);
  if (d.startsWith('977') && d.length <= 13) return d.slice(3);
  if (d.startsWith('0') && d.length === 11) return d.slice(1);
  return d; // preserve non-Nepal country code so foreign prefixes never collide with local 10-digit numbers
};
const samePhone = (a: unknown, b: unknown) => {
  const x = canonicalPhoneDigits(a), y = canonicalPhoneDigits(b);
  return x.length >= 7 && y.length >= 7 && x.length <= 10 && y.length <= 10 && x === y;
};

// ─────────────────────────────────────────────────────────────────────────────
// Authoritative Persistent Store Credentials (Never Revert to Defaults)
// ─────────────────────────────────────────────────────────────────────────────
import { createCredentialStore, type StoreCredentials } from './src/auth/credentialStore.ts';
import { readJsonDurable, writeJsonDurable, writeJsonDurableAsync, dailySnapshot, dailySnapshotAsync, mergeCritical } from './src/storage/durableStore.ts';

// Owner / manager logins: every change is written to disk (two copies) before the server answers, and on start-up the
// saved ones are always used. The built-in defaults only apply to a shop that has never been set up.
const credentialStore = createCredentialStore({
  dataFile: DATA_FILE,
  credFile: CREDENTIALS_FILE,
  outsideFile: process.env.CRED_BACKUP_FILE || path.join(os.homedir(), SHOP.credentialsFolder, 'credentials.json'),
  hash: (plain) => bcrypt.hashSync(plain, 12),
  env: process.env,
  log: (m) => console.log(m)
});
let credentials: StoreCredentials = credentialStore.get();
const getCredentials = () => credentials; // for files that cannot see this variable (it is replaced whenever a login is saved)

/** Saves a login change permanently and mirrors it into the shop settings. Throws if the disk write fails. */
function saveCredentials(updates: Partial<StoreCredentials>) {
  // keep the recovery email exactly as the owner last set it in the shop settings
  const currentEmail = String(shared?.settings?.recoveryEmail || shared?.settings?.email || '').trim().toLowerCase();
  credentials = credentialStore.save({ ...(currentEmail ? { recoveryEmail: currentEmail } : {}), ...updates });

  try {
    if (typeof shared !== 'undefined' && shared) {
      if (!shared.settings) shared.settings = {};
      if (credentials.ownerId) shared.settings.ownerId = credentials.ownerId;
      if (credentials.ownerPasswordHash) shared.settings.ownerPasswordHash = credentials.ownerPasswordHash;
      if (credentials.serviceId) shared.settings.serviceId = credentials.serviceId;
      if (credentials.servicePasskeyHash) shared.settings.servicePasskeyHash = credentials.servicePasskeyHash;
      if (credentials.recoveryEmail) {
        shared.settings.recoveryEmail = credentials.recoveryEmail;
        if (!shared.settings.email) shared.settings.email = credentials.recoveryEmail; // the public contact e-mail is only filled when empty
      }
      if (credentials.recoveryPhone) shared.settings.recoveryPhone = credentials.recoveryPhone;
      shared.settings.isOwnerConfigured = true;
      if (typeof flushShared === 'function') {
        flushShared();
      }
    }
  } catch {}
  // a changed owner/manager login goes to the cloud copy right now (not in 5 minutes): a restart seconds later must not lose it
  try { void (durableRef as any)?.pushNow?.('owner/manager login changed'); } catch { /* best effort */ }
  if (isSupabaseConfigured()) {
    const credSnap = { ...credentials };
    enqueueSupabaseWrite('credentials', () => saveCredentialsToSupabase(credSnap), { label: 'saveCredentials' });
    try {
      if (typeof shared !== 'undefined' && shared?.settings) {
        enqueueSupabaseWrite('settings_versions', () => saveSettingsAndVersionsToSupabase(shared), { label: 'saveCredentialsSettings' });
      }
    } catch { /* ignore */ }
  }
}

app.use(opsRequestTimer); // Operations Center: measures how fast every request is
app.use(gzipMiddleware); // shrink JSON / HTML / JS / CSS answers (not pictures or the live stream)
configureWriteRateLimiter({
  skipPaths: /^\/presence\/(ping|leave)$/,
  getSessionKey: (req: any) => {
    let raw = '';
    const xKey = typeof req.headers?.['x-integration-key'] === 'string' ? req.headers['x-integration-key'].trim() : '';
    if (xKey) {
      raw = xKey;
    } else {
      const auth = typeof req.headers?.authorization === 'string' ? req.headers.authorization : '';
      if (auth.toLowerCase().startsWith('bearer ')) {
        raw = auth.slice(7).trim();
      } else if (typeof req.headers?.cookie === 'string' && req.headers.cookie) {
        const prefix = `${SESSION_COOKIE_NAME}=`;
        for (const part of req.headers.cookie.split(';')) {
          const trimmed = part.trim();
          if (trimmed.startsWith(prefix)) {
            try { raw = decodeURIComponent(trimmed.slice(prefix.length)); } catch { raw = trimmed.slice(prefix.length); }
            break;
          }
        }
      }
    }
    if (!raw) return null;
    const sess = sessions.get(raw);
    if (sess && sess.expiresAt > Date.now()) {
      return `sess:${sess.role}:${sess.customerNumber || sess.userId || raw.slice(0, 16)}`;
    }
    try {
      const apiKey = typeof integrationRouter !== 'undefined' ? (integrationRouter as any)?.resolveApiKey?.(raw) : null;
      if (apiKey?.id) return `key:${apiKey.id}`;
    } catch { /* ignore */ }
    return null;
  }
});
app.use('/api', writeRateLimiter(300)); // generous per-IP cap on orders/logins/uploads; reads are never limited

// Payload limit: default 256 KB across API routes; /api/settings accepts up to 8 MB (logo/banner), and catalog/backup/media upload routes accept up to 50 MB.
const MEDIUM_JSON_BODY = /^\/api\/settings\b/;
const BIG_JSON_BODY = /^\/api\/(groups|restore\/chunk|owner\/backup|ai-classify-product|ai-infer-size-chart|customers\/me\/photo|v1\/integration\/(products|shop|orders\/[^/]+\/proof)|v1\/driver\/orders\/[^/]+\/proof)\b/;
const smallJson = express.json({ limit: '256kb' });
const mediumJson = express.json({ limit: '8mb' });
const bigJson = express.json({ limit: '50mb' });
app.use((req, res, next) => (BIG_JSON_BODY.test(req.path) ? bigJson : MEDIUM_JSON_BODY.test(req.path) ? mediumJson : smallJson)(req, res, next)); // exactly one parser per request
// Forms are not used by this app: a cookie-carrying form post from another website cannot reach a route
app.use(express.urlencoded({ extended: true, limit: '100kb' }));
// Browser security headers: CSP (built site only), HSTS (https only), Permissions-Policy, nosniff, referrer policy.
// No frame rules: the AI Studio preview needs to embed the app. CSP_MODE=report-only or off is the emergency switch.
const CSP_MODE = cspModeFrom(process.env.CSP_MODE);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
app.use((req, res, next) => {
  const secure = req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  for (const [k, v] of Object.entries(securityHeadersFor({ secure, mode: CSP_MODE, production: IS_PRODUCTION }))) res.setHeader(k, v);
  next();
});
// Where the browser reports what the CSP blocked: it shows up in the Operations Center errors so a break is noticed, not silent
let cspReportsThisMinute = { at: 0, n: 0 };
app.post('/api/csp-report', express.json({ type: () => true, limit: '20kb' }), (req, res) => {
  const now = Date.now();
  if (now - cspReportsThisMinute.at > 60_000) cspReportsThisMinute = { at: now, n: 0 };
  if (++cspReportsThisMinute.n <= 30) {
    for (const line of parseCspReports(req.body)) recordError('client', new Error(`Browser security rule (CSP) ${line}`), 'csp');
  }
  res.status(204).end();
});

// Persistent secure session secret
const SESSION_SECRET = process.env.SESSION_SECRET || (() => {
  const secretFile = path.join(DATA_DIR, '.session_secret');
  try {
    if (fs.existsSync(secretFile)) {
      try { fs.chmodSync(secretFile, 0o600); } catch { /* best effort */ }
      return fs.readFileSync(secretFile, 'utf8').trim();
    }
    const sec = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(secretFile, sec, { mode: 0o600 });
    return sec;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
})();
app.use(cookieParser(SESSION_SECRET));

// Cross-site request guard: a change that arrives with only the sign-in COOKIE (no valid Authorization / API key header) from another website
// is refused. The app's own pages send the same Origin as the server, so they are never affected.
app.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const authHdr = String(req.get('authorization') || '').trim();
  const intKeyHdr = String(req.get('x-integration-key') || '').trim();
  const bearerTok = /^Bearer\s+(.+)$/i.test(authHdr) ? authHdr.slice(7).trim() : '';
  const hasValidHeaderAuth = Boolean(
    (bearerTok && !bearerTok.startsWith('int_') && sessions.has(bearerTok)) ||
    (intKeyHdr && (integrationRouter as any)?.hasValidApiKey?.(intKeyHdr)) ||
    (bearerTok.startsWith('int_') && (integrationRouter as any)?.hasValidApiKey?.(bearerTok))
  );
  if (hasValidHeaderAuth) return next();
  if (!req.cookies?.[SESSION_COOKIE_NAME] && !req.signedCookies?.[SESSION_COOKIE_NAME]) return next(); // nothing to abuse

  const secFetchSite = String(req.get('sec-fetch-site') || '').trim().toLowerCase();
  const host = resolveTrustedRequestHost(req);
  const origin = req.get('origin');
  const referer = req.get('referer');

  if (origin !== undefined) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (!host || originHost === host) return next();
    } catch { /* null or unreadable origin */ }
    return res.status(403).json({ ok: false, error: 'This request came from another website and was blocked.' });
  }

  if (referer) {
    try {
      const refererHost = new URL(referer).host.toLowerCase();
      if (!host || refererHost === host) return next();
    } catch { /* unreadable referer */ }
    return res.status(403).json({ ok: false, error: 'This request came from another website and was blocked.' });
  }

  if (secFetchSite === 'cross-site') {
    return res.status(403).json({ ok: false, error: 'This request came from another website and was blocked.' });
  }

  // Browser HTML form submissions cannot send application/json or same-origin Sec-Fetch-Site headers; block non-JSON cookie-only mutations lacking Origin/Referer
  const contentType = String(req.get('content-type') || '').trim().toLowerCase();
  const safeFetchSite = secFetchSite === 'same-origin' || secFetchSite === 'none';
  if (!safeFetchSite && !contentType.startsWith('application/json')) {
    return res.status(403).json({ ok: false, error: 'Cross-site request validation failed.' });
  }

  return next();
});

// Health checks and the Operations Center routes are registered further down (src/ops)

// ─────────────────────────────────────────────────────────────────────────────
// Shared Store Types & Data Persistence
// ─────────────────────────────────────────────────────────────────────────────
interface SharedStore {
  gv: number; // groups version
  sv: number; // settings version
  ov: number; // orders version
  groups: any[] | null;
  settings: any | null;
  orders: any[];
  customers: any[];
  messages: CustomerMessage[]; // customer inbox (see src/server/customerMessages.ts)
  mv: number;                  // messages version
  directChats?: DirectChatThread[]; // temporary direct customer-manager threads (auto-deleted 24h after idle)
  cv?: number;                 // direct chat version
  salesLedger: { id: string; amount: number; at: string }[]; // one line per completed order that was deleted after 24 h, so Total Sales stays right
  reports: { id: string; text: string; createdAt: string; by?: string }[]; // problems customers reported (the owner sees only id, text, time)
  feedback: Feedback[];        // customer star ratings + comments on products (see src/server/feedback.ts)
  promos: PromoCode[];         // promo codes & coupons managed by owner
  pv: number;                  // promos version
  blacklistedPhones?: { phone: string; customerNumber?: string; name?: string; reason?: string; blacklistedAt: string }[];
  blacklistedEmails?: { email: string; customerNumber?: string; name?: string; reason?: string; blacklistedAt: string }[];
}

const shared: SharedStore = { gv: 0, sv: 0, ov: 0, groups: null, settings: null, orders: [], customers: [], messages: [], mv: 0, directChats: [], cv: 0, reports: [], feedback: [], promos: [], pv: 0, salesLedger: [], blacklistedPhones: [], blacklistedEmails: [] };
{
  const main = readJsonDurable<any>(DATA_FILE);
  if (main.corruptMovedTo) console.warn(`[storage] ${DATA_FILE} could not be read; kept as ${main.corruptMovedTo}`);
  if (main.source === 'backup') console.warn('[storage] shop data restored from store.json.bak');
  if (main.data) Object.assign(shared, main.data); // (shared is a fixed object so other files can hold it; same result as replacing it)
  if (!Array.isArray(shared.messages)) shared.messages = [];
  if (!Array.isArray(shared.directChats)) shared.directChats = [];
  if (!Array.isArray(shared.reports)) shared.reports = [];
  if (!Array.isArray(shared.feedback)) shared.feedback = [];
  if (!Array.isArray(shared.promos)) shared.promos = [];
  if (!Array.isArray(shared.salesLedger)) shared.salesLedger = [];
  if (!Array.isArray(shared.blacklistedPhones)) shared.blacklistedPhones = [];
  if (!Array.isArray(shared.blacklistedEmails)) shared.blacklistedEmails = [];
  shared.mv = Number(shared.mv) || 0;
  shared.cv = Number(shared.cv) || 0;
  shared.pv = Number(shared.pv) || 0;
  const crit = readJsonDurable<any>(CRITICAL_FILE, (d) => d && Array.isArray(d.customers));
  const merged = mergeCritical(shared.customers, shared.orders, Boolean(main.data), crit.data);
  shared.customers = merged.customers;
  shared.orders = merged.orders;
  if (Array.isArray(crit.data?.blacklistedPhones)) {
    const havePhone = new Set(
      shared.blacklistedPhones.map((e: any) => digitsOf(e?.phone).slice(-10)).filter((k) => k.length >= 8)
    );
    for (const entry of crit.data.blacklistedPhones) {
      const k = digitsOf(entry?.phone).slice(-10);
      if (k.length >= 8 && !havePhone.has(k)) {
        shared.blacklistedPhones.push(entry);
        havePhone.add(k);
      }
    }
  }
  if (Array.isArray(crit.data?.blacklistedEmails)) {
    const haveEmail = new Set(
      shared.blacklistedEmails.map((e: any) => String(e?.email || '').trim().toLowerCase()).filter(Boolean)
    );
    for (const entry of crit.data.blacklistedEmails) {
      const k = String(entry?.email || '').trim().toLowerCase();
      if (k && k.includes('@') && !haveEmail.has(k)) {
        shared.blacklistedEmails.push({ ...entry, email: k });
        haveEmail.add(k);
      }
    }
  }
  if (Array.isArray(crit.data?.promos) && crit.data.promos.length > 0) {
    const byId = new Map<string, any>(shared.promos.map((p: any) => [String(p?.id || ''), p]));
    for (const cp of crit.data.promos) {
      if (!cp?.id) continue;
      const cur = byId.get(String(cp.id));
      if (!cur) {
        shared.promos.push(cp);
        byId.set(String(cp.id), cp);
      } else {
        const custSet = new Set<string>([...(cur.usedByCustomers || []), ...(cp.usedByCustomers || [])]);
        const acctSet = new Set<string>([...(cur.usedByAccounts || []), ...(cp.usedByAccounts || [])]);
        const recByOrder = new Map<string, any>();
        for (const r of [...(cur.redemptions || []), ...(cp.redemptions || [])]) {
          if (r?.orderId) recByOrder.set(String(r.orderId), r);
        }
        cur.usedByCustomers = [...custSet];
        cur.usedByAccounts = [...acctSet];
        if (recByOrder.size > 0) cur.redemptions = [...recByOrder.values()];
        cur.usedCount = Math.max(Number(cur.usedCount) || 0, Number(cp.usedCount) || 0, recByOrder.size);
      }
    }
  }
  if (merged.restoredCustomers || merged.restoredOrders) {
    console.warn(`[storage] restored ${merged.restoredCustomers} customer(s) and ${merged.restoredOrders} order(s) from ${path.basename(CRITICAL_FILE)}`);
  }
}

// Auto-migrate any legacy plaintext passwords to bcrypt hashes on startup & ensure default credentials
let needsInitialPersist = false;

// Heal duplicated order items, mismatched totals, missing backfillable fields, and ID collisions on startup
if (Array.isArray(shared.orders) || Array.isArray(shared.customers)) {
  const bootHeal = healDataIntegrity({
    customers: shared.customers || [],
    orders: shared.orders || [],
    groups: (shared.groups as any[]) || null
  });
  if (bootHeal.ordersModified > 0 || bootHeal.customersModified > 0) {
    if (bootHeal.ordersModified > 0) shared.ov++;
    if (bootHeal.customersModified > 0) shared.cv = (shared.cv || 0) + 1;
    needsInitialPersist = true;
    console.log(
      `[storage] healed ${bootHeal.ordersModified} order(s) and ${bootHeal.customersModified} customer(s) on boot: ${bootHeal.actions.slice(0, 6).join('; ')}`
    );
    if (isSupabaseConfigured()) {
      if (bootHeal.healedOrderIds.length > 0) {
        const healedOrders = (shared.orders || []).filter((o: any) => bootHeal.healedOrderIds.includes(String(o?.id)));
        enqueueSupabaseWrite('order_items_heal', () => replaceOrderItemsInSupabase(healedOrders), { label: 'healOrderItemsBoot' });
        enqueueSupabaseWrite('orders_total_heal', () => syncRepricedOrdersInSupabase(healedOrders), { label: 'healOrderTotalsBoot' });
      }
      if (bootHeal.healedCustomerNumbers.length > 0) {
        const healedCusts = (shared.customers || []).filter((c: any) => bootHeal.healedCustomerNumbers.includes(String(c?.customerNumber)));
        for (const c of healedCusts) {
          enqueueSupabaseWrite(`cust_heal_${c.customerNumber}`, () => upsertCustomerInSupabase(c, { cv: shared.cv }), { label: 'healCustBoot' });
        }
      }
    }
  }
}

if (!Array.isArray(shared.groups) || shared.groups.length === 0) {
  shared.groups = []; // the shop starts empty: there is no built-in demo catalog
  shared.gv = Math.max(1, shared.gv || 1);
  needsInitialPersist = true;
}
{
  // every product has its own unique code (existing codes never change) and clean URL slug
  const coded = assignProductCodes(shared.groups);
  if (coded.changed > 0) { shared.groups = coded.groups; needsInitialPersist = true; }
  const slugged = assignProductSlugs(shared.groups);
  if (slugged.changed > 0) { shared.groups = slugged.groups; needsInitialPersist = true; }
}

// Demo orders that ship inside the app (ord-1001 ... ord-1007) must never live on the shared server
const DEMO_ORDER_ID = /^ord-100[1-7]$/;
if (!shared.settings) {
  shared.settings = {
    shopName: SHOP.shopName,
    email: credentials.recoveryEmail,
    recoveryEmail: credentials.recoveryEmail,
    recoveryPhone: credentials.recoveryPhone,
    ownerId: credentials.ownerId,
    ownerPasswordHash: credentials.ownerPasswordHash,
    serviceId: credentials.serviceId,
    servicePasskeyHash: credentials.servicePasskeyHash,
    isOwnerConfigured: true
  };
  needsInitialPersist = true;
} else {
  shared.settings.ownerId = credentials.ownerId;
  shared.settings.ownerPasswordHash = credentials.ownerPasswordHash;
  shared.settings.serviceId = credentials.serviceId;
  shared.settings.servicePasskeyHash = credentials.servicePasskeyHash;
  // the reset e-mail the owner last chose (kept in the login file) is final: an older copy in the settings can never bring the old Gmail back
  { const chosen = pickRecoveryEmail(credentials.recoveryEmail, shared.settings.recoveryEmail, shared.settings.email); if (chosen) shared.settings.recoveryEmail = chosen; }
  if (!shared.settings.email) shared.settings.email = shared.settings.recoveryEmail || credentials.recoveryEmail;
  if (!shared.settings.recoveryPhone) shared.settings.recoveryPhone = credentials.recoveryPhone;
  shared.settings.isOwnerConfigured = true;
  delete shared.settings.ownerPassword;
  delete shared.settings.servicePasskey;
}

// The public contact e-mail must be one clean address. If other text got mixed into it, rescue it from the owner's own known address
if (shared.settings?.email && !cleanEmail(shared.settings.email)) {
  const fixed = repairEmail(shared.settings.email, [shared.settings.recoveryEmail, credentials.recoveryEmail]);
  if (fixed) {
    console.warn('[settings] contact e-mail had extra text; restored to the owner address');
    shared.settings.emailBeforeRepair = String(shared.settings.email).slice(0, 300); // kept, nothing is lost
    shared.settings.email = fixed;
    needsInitialPersist = true;
  }
}

// Initialize real Web Push service (free VAPID, durable subscription store)
initPushService({
  dataDir: DATA_DIR,
  shopEmail: shared.settings?.email || credentials.recoveryEmail || ''
});

// Migrate any legacy customer passwords to bcrypt
if (Array.isArray(shared.customers)) {
  for (const c of shared.customers) {
    if (c.password && !c.passHash) {
      c.passHash = bcrypt.hashSync(c.password.trim(), 12);
      delete c.password;
      delete c.passSalt;
      needsInitialPersist = true;
    }
  }
}

// Only seed default WhatsApp number on brand-new unconfigured shops; never overwrite an owner's saved setting on restart
if (shared.settings && Number(shared.sv) === 0 && shared.settings.whatsapp === undefined) {
  shared.settings.whatsapp = SHOP.whatsapp;
  needsInitialPersist = true;
}

const {
  invalidateCustomerIndex,
  findCustomerByNumber,
  findCustomerByPhone,
  findCustomerByEmail,
  getRegisteredCustomerCount
} = createCustomerIndex(shared, digitsOf, samePhone);

let persistTimer: NodeJS.Timeout | null = null;
let onDataSaved: (() => void) | null = null; // set by the durable-copy service once it has started
// Writes the shop data to disk right now. Returns false if the disk write failed.
const buildCriticalSnapshot = () => ({
  customers: shared.customers,
  orders: shared.orders,
  promos: shared.promos || [],
  blacklistedPhones: shared.blacklistedPhones || [],
  blacklistedEmails: shared.blacklistedEmails || [],
  savedAt: new Date().toISOString()
});

const flushShared = (): boolean => {
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
  try {
    // customers + orders first (small file, the part that must never be lost), then the full shop file
    const critical = buildCriticalSnapshot();
    writeJsonDurable(CRITICAL_FILE, critical);
    writeJsonDurable(DATA_FILE, shared);
    dailySnapshot(BACKUP_DIR, 'customers_orders', critical);
    try { onDataSaved?.(); } catch { /* the cloud copy must never break a save */ }
    return true;
  } catch (e) {
    console.warn('Could not save shared store file:', e);
    return false;
  }
};

// Single-flight coalesced async flush: batches overlapping concurrent checkouts into consecutive
// async fsyncs without blocking the event loop while guaranteeing every caller waits for durability.
let activeFlushPromise: Promise<boolean> | null = null;
let queuedFlushPromise: Promise<boolean> | null = null;
const runSingleAsyncFlush = async (): Promise<boolean> => {
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
  try {
    const critical = buildCriticalSnapshot();
    await writeJsonDurableAsync(CRITICAL_FILE, critical);
    await writeJsonDurableAsync(DATA_FILE, shared);
    void dailySnapshotAsync(BACKUP_DIR, 'customers_orders', critical);
    try { onDataSaved?.(); } catch { /* the cloud copy must never break a save */ }
    return true;
  } catch (e) {
    console.warn('Could not save shared store file:', e);
    return false;
  }
};
const flushSharedAsync = (): Promise<boolean> => {
  if (!activeFlushPromise) {
    activeFlushPromise = runSingleAsyncFlush().finally(() => {
      activeFlushPromise = null;
    });
    return activeFlushPromise;
  }
  if (!queuedFlushPromise) {
    queuedFlushPromise = activeFlushPromise.then(() => {
      queuedFlushPromise = null;
      return flushSharedAsync();
    });
  }
  return queuedFlushPromise;
};

const persistShared = () => {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => { persistTimer = null; void flushSharedAsync(); }, 300);
};

const {
  normalizePhoneKey,
  normalizeEmailKey,
  findBlacklistPhoneEntry,
  findBlacklistEmailEntry,
  isPhoneBlacklisted,
  isEmailBlacklisted,
  isCustomerBlacklisted,
  getBlacklistInfo
} = createBlacklistHelpers(shared, digitsOf);

if (needsInitialPersist) {
  persistShared();
}

// ── Photos live in their own cached files ──────────────────────────────────
const IMG_DIR = path.join(DATA_DIR, 'img');
const IMG_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const IMG_MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
const DATA_IMG = /^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/;

const IMG_CDN_BASE_URL = (() => {
  const raw = String(process.env.IMG_CDN_BASE_URL || '').trim().replace(/\/+$/, '');
  return /^https?:\/\/[^/\s]+/i.test(raw) ? raw : '';
})();

const LQIP_DIR = path.join(DATA_DIR, 'img-lqip');
const lqipCache = new Map<string, string>();
const pendingLqipBuilds = new Map<string, Promise<string | null>>();

const ensureLqipForImage = async (name: string, srcBuf?: Buffer): Promise<string | null> => {
  const key = `/api/img/${name}`;
  const cached = lqipCache.get(key);
  if (cached) return cached;
  const inflight = pendingLqipBuilds.get(name);
  if (inflight) return inflight;

  const task = (async () => {
    try {
      const stem = name.replace(/\.[^.]+$/, '');
      const lqipFile = path.resolve(LQIP_DIR, `${stem}.webp.b64`);
      const resolvedLqipDir = path.resolve(LQIP_DIR);
      const isSafePath = lqipFile.startsWith(resolvedLqipDir + path.sep);
      if (isSafePath && (await fileExistsAsync(lqipFile))) {
        const stored = (await fs.promises.readFile(lqipFile, 'utf8')).trim();
        if (stored.startsWith('data:image/webp;base64,')) {
          lqipCache.set(key, stored);
          return stored;
        }
      }
      const buf = srcBuf || (await fs.promises.readFile(path.join(IMG_DIR, name)));
      const tinyBuf = await sharp(buf)
        .rotate()
        .resize(20, 20, { fit: 'inside', withoutEnlargement: true })
        .blur(1.2)
        .webp({ quality: 28 })
        .toBuffer();
      const dataUri = `data:image/webp;base64,${tinyBuf.toString('base64')}`;
      lqipCache.set(key, dataUri);
      if (isSafePath) {
        try {
          await fs.promises.mkdir(LQIP_DIR, { recursive: true });
          const tmpFile = `${lqipFile}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
          await fs.promises.writeFile(tmpFile, dataUri, 'utf8');
          await fs.promises.rename(tmpFile, lqipFile);
        } catch { /* non-fatal lqip cache error */ }
      }
      return dataUri;
    } catch {
      return null;
    }
  })().finally(() => {
    pendingLqipBuilds.delete(name);
  });

  pendingLqipBuilds.set(name, task);
  return task;
};

const prebuildSingleImageAssets = async (name: string, srcBuf: Buffer): Promise<void> => {
  if (shuttingDown) return;
  const thumbDir = path.join(DATA_DIR, 'img-thumbs');
  const resolvedThumbDir = path.resolve(thumbDir);
  const stem = name.replace(/\.[^.]+$/, '');
  try {
    await fs.promises.mkdir(thumbDir, { recursive: true });
    for (const targetW of [320, 480] as const) {
      if (shuttingDown) return;
      const thumbFile = path.resolve(thumbDir, `${stem}-w${targetW}.webp`);
      if (!thumbFile.startsWith(resolvedThumbDir + path.sep)) continue;
      if (await fileExistsAsync(thumbFile)) continue;
      const outBuf = await sharp(srcBuf)
        .rotate()
        .resize(targetW, targetW, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();
      const tmpFile = `${thumbFile}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
      await fs.promises.writeFile(tmpFile, outBuf);
      await fs.promises.rename(tmpFile, thumbFile);
    }
    await ensureLqipForImage(name, srcBuf);
  } catch { /* non-fatal background asset generation */ }
};

const savePhoto = (value: string): string => {
  if (value.length < 2000) return value;
  const m = DATA_IMG.exec(value);
  if (!m) return value;
  try {
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) return value;
    const name = `${crypto.createHash('sha1').update(buf).digest('hex')}.${IMG_EXT[m[1]]}`;
    const file = path.join(IMG_DIR, name);
    if (!fs.existsSync(file)) {
      fs.mkdirSync(IMG_DIR, { recursive: true });
      fs.writeFileSync(file + '.tmp', buf);
      fs.renameSync(file + '.tmp', file);
    }
    trackPendingImageUpload(name, buf, m[1]);
    setImmediate(() => {
      void prebuildSingleImageAssets(name, buf).catch(() => {});
    });
    return `/api/img/${name}`;
  } catch (e) {
    console.warn('Could not save photo file, keeping it inside the data:', e);
    return value;
  }
};

const externalizePhotos = (v: any): any => {
  if (typeof v === 'string') return v.startsWith('data:image/') ? savePhoto(v) : v;
  if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = externalizePhotos(v[i]); return v; }
  if (v && typeof v === 'object') { for (const k of Object.keys(v)) v[k] = externalizePhotos(v[k]); return v; }
  return v;
};

const pendingImgFetches = new Map<string, Promise<boolean>>();
const pendingThumbBuilds = new Map<string, Promise<Buffer>>();
const fileExistsAsync = (p: string): Promise<boolean> =>
  fs.promises.access(p, fs.constants.R_OK).then(() => true, () => false);

app.get('/api/img/:name', async (req, res) => {
  const name = String(req.params.name);
  const m = /^[a-f0-9]{40}\.(jpg|png|webp|gif)$/.exec(name);
  const file = path.join(IMG_DIR, name);
  if (!m) return res.status(404).end();
  // The photo is missing from this server's disk (for example after the host wiped it): fetch it back from Supabase/cloud once, then serve it.
  if (!(await fileExistsAsync(file))) {
    res.locals.__opsWarmup = true; // one-time cold-cache restore from cloud storage after a restart/redeploy
    let inflight = pendingImgFetches.get(name);
    if (!inflight) {
      inflight = (async () => {
        try { await downloadProductImageToDir(name, IMG_DIR); } catch { /* fallback below */ }
        if (!(await fileExistsAsync(file))) {
          try { await durableRef?.fetchPhoto?.(name); } catch { /* falls through to 404 */ }
        }
        return fileExistsAsync(file);
      })().finally(() => {
        pendingImgFetches.delete(name);
      });
      pendingImgFetches.set(name, inflight);
    }
    const ok = await inflight;
    if (!ok) return res.status(404).set('Cache-Control', 'no-store').end();
  }
  const rawW = Number(req.query.w || 0);
  const targetW = rawW > 0 ? (rawW <= 360 ? 320 : rawW <= 560 ? 480 : 800) : 0;
  const wantsWebp = targetW > 0 && /\bimage\/webp\b/i.test(String(req.headers.accept || ''));
  const etag = `"img-${name}-${targetW || 'orig'}-${targetW > 0 ? (wantsWebp ? 'webp' : 'jpg') : 'raw'}"`;
  const applyImmutableImgHeaders = (contentType: string, varyAccept: boolean) => {
    res.set('Content-Type', contentType);
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.set('CDN-Cache-Control', 'public, max-age=31536000, immutable');
    res.set('Cloudflare-CDN-Cache-Control', 'public, max-age=31536000, immutable');
    res.set('ETag', etag);
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    res.set('Access-Control-Allow-Origin', '*');
    res.set('X-Content-Type-Options', 'nosniff');
    if (varyAccept) res.set('Vary', 'Accept');
  };
  if (req.headers['if-none-match'] === etag) {
    applyImmutableImgHeaders(
      targetW > 0 ? (wantsWebp ? 'image/webp' : 'image/jpeg') : IMG_MIME[m[1]],
      targetW > 0
    );
    return res.status(304).end();
  }
  if (targetW > 0) {
    try {
      const thumbDir = path.join(DATA_DIR, 'img-thumbs');
      const extOut = wantsWebp ? 'webp' : 'jpg';
      const thumbName = `${name.replace(/\.[^.]+$/, '')}-w${targetW}.${extOut}`;
      const thumbFile = path.resolve(thumbDir, thumbName);
      const isSafeThumbPath = thumbFile.startsWith(path.resolve(thumbDir) + path.sep);
      if (isSafeThumbPath && (await fileExistsAsync(thumbFile))) {
        applyImmutableImgHeaders(wantsWebp ? 'image/webp' : 'image/jpeg', true);
        return res.sendFile(thumbFile);
      }
      // Deduplicate concurrent cold-cache thumbnail builds so 100 simultaneous shoppers only invoke sharp once per image+size
      let buildPromise = pendingThumbBuilds.get(thumbName);
      if (!buildPromise) {
        buildPromise = (async () => {
          const srcBuf = await fs.promises.readFile(file);
          const pipeline = sharp(srcBuf).rotate().resize(targetW, targetW, { fit: 'inside', withoutEnlargement: true });
          const outBuf = wantsWebp
            ? await pipeline.webp({ quality: 82 }).toBuffer()
            : await pipeline.flatten({ background: '#ffffff' }).jpeg({ quality: 84, mozjpeg: true }).toBuffer();
          if (isSafeThumbPath) {
            try {
              await fs.promises.mkdir(thumbDir, { recursive: true });
              const tmpFile = `${thumbFile}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
              await fs.promises.writeFile(tmpFile, outBuf);
              await fs.promises.rename(tmpFile, thumbFile);
            } catch { /* non-fatal thumb cache error */ }
          }
          return outBuf;
        })().finally(() => {
          pendingThumbBuilds.delete(thumbName);
        });
        pendingThumbBuilds.set(thumbName, buildPromise);
      }
      const outBuf = await buildPromise;
      applyImmutableImgHeaders(wantsWebp ? 'image/webp' : 'image/jpeg', true);
      return res.send(outBuf);
    } catch { /* fall through to original file */ }
  }
  applyImmutableImgHeaders(IMG_MIME[m[1]], false);
  res.sendFile(file);
});

const collectCatalogLocalImageNames = (limit = 60): string[] => {
  const seen = new Set<string>();
  const addLocalImg = (url: unknown) => {
    if (typeof url !== 'string') return;
    const m = url.match(/^\/api\/img\/([a-f0-9]{16,64}\.(?:jpe?g|png|webp|gif))(?:[?#].*)?$/i);
    if (m && !seen.has(m[1])) seen.add(m[1]);
  };
  const groups = Array.isArray(shared.groups) ? shared.groups : [];
  for (const g of groups) {
    if (!g || !Array.isArray(g.items)) continue;
    for (const it of g.items) {
      if (!it || it.hidden) continue;
      addLocalImg(it.imageUrl);
      if (Array.isArray(it.images) && it.images[0]) addLocalImg(it.images[0]);
    }
  }
  const customCats = Array.isArray(shared.settings?.customCategories) ? shared.settings.customCategories : [];
  for (const cat of customCats) {
    addLocalImg(cat?.stickerUrl);
    if (Array.isArray(cat?.subcategories)) {
      for (const sub of cat.subcategories) addLocalImg(sub?.imageUrl);
    }
  }
  return Array.from(seen).slice(0, limit);
};

let thumbWarmupRunning = false;
const warmCatalogThumbnails = async (): Promise<void> => {
  if (thumbWarmupRunning || shuttingDown) return;
  thumbWarmupRunning = true;
  try {
    const thumbDir = path.join(DATA_DIR, 'img-thumbs');
    const resolvedThumbDir = path.resolve(thumbDir);
    const targets = collectCatalogLocalImageNames(60);
    if (targets.length === 0) return;
    await fs.promises.mkdir(thumbDir, { recursive: true });

    for (const name of targets) {
      if (shuttingDown) break;
      const srcFile = path.join(IMG_DIR, name);
      if (!(await fileExistsAsync(srcFile))) continue;
      let srcBuf: Buffer | null = null;
      const stem = name.replace(/\.[^.]+$/, '');

      for (const targetW of [320, 480] as const) {
        if (shuttingDown) break;
        const thumbName = `${stem}-w${targetW}.webp`;
        const thumbFile = path.resolve(thumbDir, thumbName);
        if (!thumbFile.startsWith(resolvedThumbDir + path.sep)) continue;
        if (await fileExistsAsync(thumbFile)) continue;
        if (pendingThumbBuilds.has(thumbName)) continue;

        try {
          if (!srcBuf) srcBuf = await fs.promises.readFile(srcFile);
          const outBuf = await sharp(srcBuf)
            .rotate()
            .resize(targetW, targetW, { fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 82 })
            .toBuffer();
          const tmpFile = `${thumbFile}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
          await fs.promises.writeFile(tmpFile, outBuf);
          await fs.promises.rename(tmpFile, thumbFile);
        } catch { /* non-fatal background warmup error */ }

        await new Promise((r) => setImmediate(r));
      }

      if (!shuttingDown && !lqipCache.has(`/api/img/${name}`)) {
        try {
          if (!srcBuf) srcBuf = await fs.promises.readFile(srcFile);
          await ensureLqipForImage(name, srcBuf);
        } catch { /* non-fatal lqip warmup error */ }
        await new Promise((r) => setImmediate(r));
      }
    }
  } finally {
    thumbWarmupRunning = false;
  }
};

const publicGuestGroups = (groups: any[]): any[] => publicGroupsForRole(groups, 'guest');

const escapeJsonForScriptTag = (rawJson: string): string =>
  rawJson
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

const injectBootDataIntoHtml = (html: string, req: express.Request): { html: string; authenticated: boolean } => {
  try {
    const session = getSessionFromRequest(req);
    const role = (session?.role || 'customer') as 'customer' | 'service' | 'owner';
    const viewerRole = session ? role : 'guest';
    const isStaff = Boolean(session && (role === 'owner' || role === 'service'));
    const rawGroups = Array.isArray(shared.groups) ? shared.groups : [];
    const bootGroups = publicGroupsForRole(rawGroups, viewerRole);
    const lqipMap: Record<string, string> = {};
    for (const name of collectCatalogLocalImageNames(60)) {
      const key = `/api/img/${name}`;
      const uri = lqipCache.get(key);
      if (uri) lqipMap[key] = uri;
    }
    const payload: Record<string, any> = {
      authenticated: Boolean(session),
      sv: Number(shared.sv) || 0,
      settings: publicSettings(shared.settings || {}, Boolean(session && role === 'owner'), isStaff),
      groups: bootGroups,
      lqip: lqipMap,
      ...(IMG_CDN_BASE_URL ? { imgCdnBase: IMG_CDN_BASE_URL } : {})
    };
    if (session) {
      payload.gv = Number(shared.gv) || 0;
      try {
        payload.gh = crypto
          .createHash('sha1')
          .update(JSON.stringify(bootGroups))
          .digest('hex')
          .slice(0, 12);
      } catch {
        payload.gh = String(payload.gv);
      }
    }
    const safeJson = escapeJsonForScriptTag(JSON.stringify(payload));
    const scriptTag = `<script id="np-boot-data" type="application/json">${safeJson}</script>`;
    const nextHtml = html.includes('</head>')
      ? html.replace('</head>', `${scriptTag}\n</head>`)
      : `${scriptTag}\n${html}`;
    return { html: nextHtml, authenticated: Boolean(session) };
  } catch {
    return { html, authenticated: false };
  }
};

const supabaseProfilePhotoVersions = new Map<string, number>();
let integrationHydrator: ((hyd: any) => void) | null = null;
let supabaseHydratePromise: Promise<void> | null = null;
let supabaseHydratedDone = !isSupabaseConfigured() && !getSupabaseConfigStatus().accessTokenPresent;
const ensureSupabaseHydrated = async (): Promise<void> => {
  if (
    supabaseHydratedDone ||
    isSupabaseAuthInvalid() ||
    (!isSupabaseConfigured() && (!getSupabaseConfigStatus().accessTokenPresent || isSupabaseAccessTokenInvalid()))
  ) {
    return;
  }
  const initPromise = startSupabaseInit();
  // When local store data is already loaded from disk, never block HTML or API responses waiting on remote Supabase calls;
  // startSupabaseInit() broadcasts a realtime sync event as soon as background hydration finishes.
  if (Array.isArray(shared.groups) && shared.groups.length > 0) {
    return;
  }
  try {
    await Promise.race([
      initPromise,
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 1200);
        t.unref?.();
      })
    ]);
  } catch { /* fallback safely to local state */ }
};

// Compress API answers (and wait for initial Supabase hydration on data routes)
app.use('/api', async (req, res, next) => {
  if (!req.path.startsWith('/img/') && !req.path.startsWith('/og/')) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  if (!supabaseHydratedDone && !req.path.startsWith('/health') && !req.path.startsWith('/ops/health')) {
    res.locals.__opsWarmup = true; // request waited for cold-start Supabase boot hydration
    await ensureSupabaseHydrated();
  }
  (res as any).json = (body: any) => {
    const text = JSON.stringify(body);
    res.type('application/json');
    if (text.length < 1024 || !/\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
      return res.send(text);
    }
    zlib.gzip(text, { level: 5 }, (err, out) => {
      if (err) return res.send(text);
      res.set('Content-Encoding', 'gzip');
      res.set('Vary', 'Accept-Encoding');
      res.send(out);
    });
    return res;
  };
  next();
});

// ─────────────────────────────────────────────────────────────────────────────
// Secure Server-Side Sessions (HttpOnly Cookie + Bearer Token)
// ─────────────────────────────────────────────────────────────────────────────
const {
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
} = createSessionPersistence({
  dataDir: DATA_DIR,
  sessionsFile: SESSIONS_FILE,
  findCustomerByNumber,
  isCustomerBlacklisted,
  getBlacklistInfo
});

setInterval(() => {
  const now = Date.now();
  const expired: string[] = [];
  for (const [t, s] of sessions.entries()) {
    if (s.expiresAt <= now) {
      sessions.delete(t);
      expired.push(t);
    }
  }
  if (expired.length) {
    persistSessions();
    if (isSupabaseConfigured()) {
      const batch = [...expired];
      enqueueSupabaseWrite('sessions_expire', () => deleteAuthSessionsInSupabase(batch), { label: 'expireAuthSessions' });
    }
  }
}, 5 * 60 * 1000).unref?.();

// Session cookie constants are imported from src/server/sessionPersistence.ts

function createSession(
  role: 'owner' | 'service' | 'customer',
  userId: string,
  extra?: { username?: string; customerNumber?: string }
): ServerSession {
  if (role === 'customer') {
    const custNum = extra?.customerNumber || userId;
    const acct = findCustomerByNumber(custNum);
    if (acct && isCustomerBlacklisted(acct)) {
      throw new Error('Cannot initialize session for a blacklisted customer account.');
    }
  }
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const session: ServerSession = {
    token,
    role,
    userId,
    username: extra?.username,
    customerNumber: extra?.customerNumber,
    createdAt: now,
    expiresAt: now + SESSION_DURATION_MS
  };
  sessions.set(token, session);
  // device limit: owner 1, customer 1, managers 20 (one passkey); the oldest sign-in is signed out
  const evict = tokensToEvict(Array.from(sessions.values()), session, sessionLimit(role, process.env));
  for (const t of evict) { sessions.delete(t); replacedTokens.set(t, now); }
  if (evict.length) persistReplaced();
  persistSessions();
  if (isSupabaseConfigured()) {
    enqueueSupabaseWrite(`session_upsert:${session.token}`, () => upsertAuthSessionInSupabase(session), { label: 'upsertAuthSession' });
    if (evict.length) {
      const evicted = [...evict];
      enqueueSupabaseWrite(`session_evict:${now}`, () => deleteAuthSessionsInSupabase(evicted), { label: 'deleteEvictedSessions' });
      for (const t of evicted) {
        enqueueSupabaseWrite(`session_revoked:${t}`, () => upsertRevokedSessionInSupabase(t, 'replaced', now), { label: 'upsertRevokedSession' });
      }
    }
  }
  return session;
}

// Request token, replaced/blacklisted status, and cookie helpers come from createSessionPersistence()
const {
  sseClients,
  SSE_TICKET_TTL_MS,
  issueSseTicket,
  consumeSseTicket,
  revokeSseForSession,
  broadcastRealtimeSync,
  closeAllClients: closeAllSseClients
} = createRealtimeHub({
  getSession: (token) => sessions.get(token),
  hasSession: (token) => sessions.has(token),
  isApiKeyActive: (keyId) =>
    typeof integrationRouter !== 'undefined' && Boolean((integrationRouter as any)?.isApiKeyIdActive?.(keyId)),
  findCustomerByNumber,
  isCustomerBlacklisted,
  registerSessionRevokeListener: (fn) => sessionRevokeListeners.add(fn)
});

const photoStore = createProfilePhotoStore(DATA_DIR);
registerIntegrationRoutes(app, { photoStore: PROFILE_PHOTOS_ENABLED ? photoStore : null, profilePhotoVersionMap: supabaseProfilePhotoVersions, setIntegrationHydrator: (fn: (hyd: any) => void) => { integrationHydrator = fn; }, getSessionFromRequest, shared, requireRole, DATA_DIR, flushShared, broadcastRealtimeSync, DATA_IMG, IMG_EXT, IMG_DIR, storeCustomerMessage, late: () => ({ purgeExpiredOrders, prunePresence, presence, registeredCustomerCount, integrationRouter, setProductStock, findProduct, productExists, repriceOpenOrders, postOrdersHandler, putSettingsHandler, trash }) });

// ---- Integration keys on the shop's own routes ----
// A valid key (scope 'shop', not revoked, not expired) acts as a session with the key's role (owner or manager), so an
// app can run the shop without the password. Keys can NOT reach sign-in, password, recovery, restore or reset routes,
// and cannot create or revoke keys: those need a real sign-in.
const API_KEY_BLOCKED = /^\/api\/(auth\/|reset|restore\/|owner\/mail\/|owner\/backup\/restore-people|v1\/integration\/tokens)/;
const apiKeySessions = new Map<string, ServerSession>();
function apiKeySessionFor(req: express.Request): ServerSession | null {
  const h = req.header('authorization');
  const raw = String(req.header('x-integration-key') || (h && h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : '')).trim();
  if (!raw.startsWith('int_')) return null;
  if (API_KEY_BLOCKED.test(req.path || req.originalUrl || '')) return null;
  const cached = (req as any).__apiKeySession;
  if (cached !== undefined) return cached;
  const info = (integrationRouter as any).resolveApiKey?.(raw) || null;
  if (!info) { (req as any).__apiKeySession = null; return null; }
  let sess = apiKeySessions.get(info.id);
  if (!sess) { sess = { token: 'api:' + info.id, role: info.role, userId: 'api:' + info.name, createdAt: Date.now(), expiresAt: info.expiresAt }; apiKeySessions.set(info.id, sess); }
  sess.role = info.role; sess.expiresAt = info.expiresAt;
  (integrationRouter as any).recordKeyUse?.(req, info);
  (req as any).__apiKeySession = sess;
  return sess;
}

function getSessionFromRequest(req: express.Request): ServerSession | null {
  const injected = (req as any).__injectedSession; // set only by the shop's own driver routes, after they checked the driver
  if (injected) return injected as ServerSession;
  const viaKey = apiKeySessionFor(req);
  if (viaKey) return viaKey;

  const candidates: string[] = [];
  const authHeader = req.header('authorization');
  const hasExplicitBearer = Boolean(
    authHeader &&
    authHeader.toLowerCase().startsWith('bearer ') &&
    authHeader.slice(7).trim() &&
    !authHeader.slice(7).trim().startsWith('int_')
  );
  if (hasExplicitBearer) {
    // Explicit Bearer token is authoritative: never silently fall back to a different account's session cookie
    candidates.push(authHeader!.slice(7).trim());
  } else {
    const cookieTok =
      typeof req.cookies?.[SESSION_COOKIE_NAME] === 'string'
        ? req.cookies[SESSION_COOKIE_NAME].trim()
        : '';
    if (cookieTok) candidates.push(cookieTok);
  }

  for (const token of candidates) {
    const sess = sessions.get(token);
    if (!sess) continue;
    if (sess.expiresAt < Date.now()) {
      sessions.delete(token);
      persistSessions();
      if (isSupabaseConfigured()) {
        enqueueSupabaseWrite(`session_del:${token}`, () => deleteAuthSessionsInSupabase([token]), { label: 'expiredDeleteSession' });
      }
      continue;
    }
    if (sess.role === 'customer') {
      const acct = sess.customerNumber
        ? findCustomerByNumber(sess.customerNumber)
        : null;
      if (!acct || isCustomerBlacklisted(acct)) {
        if (acct && isCustomerBlacklisted(acct)) {
          const bl = getBlacklistInfo({ acct });
          const nowMs = Date.now();
          blacklistedTokenInfo.set(token, { at: nowMs, reason: bl.reason });
          persistBlacklistedTokens();
          sessions.delete(token);
          persistSessions();
          if (isSupabaseConfigured()) {
            const blReason = bl.reason || '';
            enqueueSupabaseWrite(`session_del:${token}`, () => deleteAuthSessionsInSupabase([token]), { label: 'blacklistedDeleteSession' });
            enqueueSupabaseWrite(`session_revoked:${token}`, () => upsertRevokedSessionInSupabase(token, 'blacklisted', nowMs, blReason), { label: 'blacklistedRevokeSession' });
          }
          return null;
        }
        sessions.delete(token);
        persistSessions();
        if (isSupabaseConfigured()) {
          enqueueSupabaseWrite(`session_del:${token}`, () => deleteAuthSessionsInSupabase([token]), { label: 'missingAcctDeleteSession' });
        }
        continue;
      }
    }
    return sess;
  }
  return null;
}

// SECRET_SETTING_KEYS, publicSettings, and publicCustomer are imported from src/server/storeHelpers.ts

// Authentication rate limiter: max 10 failed attempts per 10 minutes per IP
const authFails = new Map<string, { n: number; t: number }>();
const isAuthRateLimited = (req: express.Request) => {
  const k = req.ip || req.socket.remoteAddress || 'unknown';
  const f = authFails.get(k);
  if (!f) return false;
  if (Date.now() - f.t > 10 * 60 * 1000) { authFails.delete(k); return false; }
  return f.n >= 10;
};
const recordAuthFailure = (req: express.Request) => {
  const k = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const f = authFails.get(k);
  if (!f || now - f.t > 10 * 60 * 1000) authFails.set(k, { n: 1, t: now });
  else f.n++;
  if (authFails.size > 10_000) {
    for (const [ip, rec] of authFails) if (now - rec.t > 10 * 60 * 1000) authFails.delete(ip);
    if (authFails.size > 10_000) {
      for (const ip of authFails.keys()) {
        authFails.delete(ip);
        if (authFails.size <= 8_000) break;
      }
    }
  }
};
const clearAuthFailure = (req: express.Request) => {
  const k = req.ip || req.socket.remoteAddress || 'unknown';
  authFails.delete(k);
};

// Authentication guard: rejects any request carrying a token/cookie belonging to a blacklisted customer
// (even if the token itself is otherwise valid/unexpired) and clears the session cookie immediately.
function rejectIfBlacklistedSession(req: express.Request, res: express.Response): boolean {
  const token = tokenOfRequest(req);
  if (!token) return false;
  const sess = sessions.get(token);
  if (sess && sess.role === 'customer') {
    const acct = sess.customerNumber
      ? findCustomerByNumber(sess.customerNumber)
      : null;
    if (acct && isCustomerBlacklisted(acct)) {
      const bl = getBlacklistInfo({ acct });
      const nowMs = Date.now();
      sessions.delete(token);
      persistSessions();
      blacklistedTokenInfo.set(token, { at: nowMs, reason: bl.reason });
      persistBlacklistedTokens();
      if (isSupabaseConfigured()) {
        const blReason = bl.reason || '';
        enqueueSupabaseWrite(`session_del:${token}`, () => deleteAuthSessionsInSupabase([token]), { label: 'guardBlacklistedDeleteSession' });
        enqueueSupabaseWrite(`session_revoked:${token}`, () => upsertRevokedSessionInSupabase(token, 'blacklisted', nowMs, blReason), { label: 'guardBlacklistedRevokeSession' });
      }
      try { clearSessionCookie(res); } catch { /* ignore */ }
      res.status(403).json({
        ok: false,
        authenticated: false,
        blacklisted: true,
        ...(bl.reason ? { blacklistReason: bl.reason } : {}),
        error: BLACKLIST_BLOCK_MSG
      });
      return true;
    }
  }
  const bl = wasBlacklistedReason(req);
  if (bl.blacklisted) {
    try { clearSessionCookie(res); } catch { /* ignore */ }
    res.status(403).json({
      ok: false,
      authenticated: false,
      blacklisted: true,
      ...(bl.reason ? { blacklistReason: bl.reason } : {}),
      error: BLACKLIST_BLOCK_MSG
    });
    return true;
  }
  return false;
}

const requireNotBlacklisted = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (rejectIfBlacklistedSession(req, res)) return;
  next();
};

// Role authorization middleware
function requireRole(...allowedRoles: Array<'owner' | 'service' | 'customer'>) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (rejectIfBlacklistedSession(req, res)) return;
    const session = getSessionFromRequest(req);
    if (!session) {
      return res.status(401).json({ ok: false, error: 'Authentication required. Please sign in.' });
    }
    // Owner role automatically possesses manager privileges
    const effectiveRoles = session.role === 'owner' ? ['owner', 'service', 'customer'] : [session.role];
    const isPermitted = allowedRoles.some((r) => effectiveRoles.includes(r));
    if (!isPermitted) {
      return res.status(403).json({ ok: false, error: 'Access denied: insufficient permissions.' });
    }
    (req as any).session = session;
    next();
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// AI Rate Limiting & Request Validation
// ─────────────────────────────────────────────────────────────────────────────
const aiRateLimits = new Map<string, { count: number; resetAt: number }>();
function checkAIRateLimit(req: express.Request, res: express.Response, next: express.NextFunction) {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const record = aiRateLimits.get(ip);
  if (!record || record.resetAt < now) {
    aiRateLimits.set(ip, { count: 1, resetAt: now + 60 * 1000 });
    if (aiRateLimits.size > 10_000) {
      for (const [k, v] of aiRateLimits) if (v.resetAt < now) aiRateLimits.delete(k);
      if (aiRateLimits.size > 10_000) {
        for (const k of aiRateLimits.keys()) {
          aiRateLimits.delete(k);
          if (aiRateLimits.size <= 8_000) break;
        }
      }
    }
    return next();
  }
  if (record.count >= 15) {
    return res.status(429).json({
      ok: false,
      error: 'AI search request rate limit exceeded. Please wait a minute before trying again.'
    });
  }
  record.count++;
  next();
}

function parseAndValidateImage(rawImage: any, defaultMime = 'image/jpeg'): {
  isValid: boolean;
  cleanBase64?: string;
  mimeType?: string;
  error?: string;
} {
  if (!rawImage || typeof rawImage !== 'string' || !rawImage.trim()) {
    return { isValid: false, error: 'Image data is required and must be a non-empty string.' };
  }

  let cleanBase64 = rawImage.trim();
  let detectedMime = defaultMime;

  const dataUrlMatch = cleanBase64.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-+.]+);base64,(.+)$/s);
  if (dataUrlMatch) {
    detectedMime = dataUrlMatch[1].toLowerCase();
    cleanBase64 = dataUrlMatch[2].trim();
  } else {
    cleanBase64 = cleanBase64.replace(/^data:[^;]+;base64,/, '').trim();
  }

  cleanBase64 = cleanBase64.replace(/\s+/g, '');
  if (cleanBase64.length < 32) {
    return { isValid: false, error: 'The provided image data is too short or corrupted.' };
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(cleanBase64, 'base64');
  } catch {
    return { isValid: false, error: 'Invalid base64 encoding.' };
  }

  if (buffer.length < 16) {
    return { isValid: false, error: 'Image file size is too small or corrupt.' };
  }

  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    detectedMime = 'image/jpeg';
  } else if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    detectedMime = 'image/png';
  } else if (buffer.length >= 12 && buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP') {
    detectedMime = 'image/webp';
  } else if (buffer.length >= 6 && buffer.subarray(0, 3).toString() === 'GIF') {
    detectedMime = 'image/gif';
  } else {
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic'].includes(detectedMime)) {
      detectedMime = 'image/jpeg';
    }
  }

  return { isValid: true, cleanBase64, mimeType: detectedMime };
}

// ─────────────────────────────────────────────────────────────────────────────
// Authentication & Session Endpoints
// ─────────────────────────────────────────────────────────────────────────────

// Lock-out timers: 5 wrong tries lock a device for 1 minute, then 5, 15, 60 minutes, 6 hours, 24 hours (owner, manager and customer logins)
const loginGuard = createLoginGuard();
const normalizeGuardAccountKey = (account: string): string => {
  const raw = String(account || '').trim().toLowerCase();
  if (!raw || /[a-z@]/.test(raw)) return raw;
  const canon = canonicalPhoneDigits(raw);
  return canon || raw;
};
const guardIds = (req: express.Request, account: string) => ({
  ip: String(req.ip || req.socket.remoteAddress || 'unknown'),
  device: cleanDeviceId(req.get('x-device-id')),
  account: normalizeGuardAccountKey(account)
});
const lockedReply = (res: express.Response, seconds: number) =>
  res.status(429).set('Retry-After', String(seconds)).json({
    ok: false,
    error: `Too many wrong tries. Please wait ${waitText(seconds)} and try again.`,
    retryAfterSeconds: seconds,
    lockedUntil: new Date(Date.now() + seconds * 1000).toISOString()
  });

// A sign-in to the Owner Hub / Manager Hub from a device not seen before is e-mailed to the owner (the very first device is remembered silently)
const knownDevices = createKnownDevices(path.join(DATA_DIR, 'known_devices.json'));
// Owner Hub: a NEW device is let in only after the owner taps "Yes, it is me" in an e-mail (or uses a paper backup code).
// OWNER_DEVICE_APPROVAL=off is the emergency switch (set it in the server secrets, then restart) if the e-mail ever cannot be reached.
const ownerApprovals = createOwnerApprovals(path.join(DATA_DIR, 'owner_approvals.json'));
const ownerBackupCodes = createOwnerBackupCodes(path.join(DATA_DIR, 'owner_backup_codes.json'));
const ownerApprovalEnabled = () => !/^(off|false|0|no)$/i.test(String(process.env.OWNER_DEVICE_APPROVAL || '').trim());
const deviceInfoOf = (req: express.Request) => ({
  ip: String(req.ip || req.socket.remoteAddress || 'unknown'),
  userAgent: String(req.get('user-agent') || ''),
  deviceId: cleanDeviceId(req.get('x-device-id')),
  modelHint: String(req.get('x-device-model') || '').replace(/[^\x20-\x7E]/g, '').trim().slice(0, 80)
});
/** the address the owner is using right now (the e-mail link must open the same site — never an untrusted third-party Origin) */
const originOf = (req: express.Request): string => {
  const canonical = resolvePublicOrigin(req);
  const o = String(req.get('origin') || '').trim();
  if (/^https?:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(o)) {
    try {
      const originUrl = new URL(o);
      const canonicalUrl = new URL(canonical);
      if (originUrl.host.toLowerCase() === canonicalUrl.host.toLowerCase()) {
        return `${canonicalUrl.protocol}//${canonicalUrl.host}`;
      }
    } catch { /* fall through to canonical origin */ }
  }
  return canonical;
};
// Customer Hub: a sign-in from a device this customer has not used before is e-mailed to the account's e-mail (the first device is silent)
const customerDevices = createCustomerDevices(path.join(DATA_DIR, 'customer_devices.json'));
function noteCustomerSignIn(req: express.Request, customerNumber: string, opts?: { silent?: boolean }) {
  try {
    const info = deviceInfoOf(req);
    const seen = customerDevices.note(customerNumber, info);
    if (seen !== 'new' || opts?.silent) return;
    const acct: any = findCustomerByNumber(customerNumber);
    const to = String(acct?.email || '').trim();
    if (!to || !customerDevices.mayNotify(customerNumber)) return;
    const headersCopy = { ...(req.headers || {}) };
    const shopName = cleanShopName(shared.settings?.shopName);
    const firstName = String(acct?.name || '').split(' ')[0];
    void (async () => {
      const location = await resolveIpLocation(info.ip, headersCopy).catch(() => 'Location unavailable');
      const mail = customerNewDeviceEmail({ shopName, name: firstName, info: { ...info, location } });
      const q = emailQueue.enqueue({ kind: 'customer-new-device', key: `customer-new-device:${customerNumber}:${Date.now()}`, to, subject: mail.subject, text: mail.text, html: mail.html });
      void emailQueue.attemptNow(q.id).catch(() => {});
    })();
  } catch (e) { console.warn('[security] customer new-device notice failed:', (e as any)?.message || e); }
}
function enqueueOwnerMail(to: string, mail: { subject: string; text: string; html?: string }, key: string) {
  try {
    const q = emailQueue.enqueue({ kind: 'owner-approval', key, to, subject: mail.subject, text: mail.text, html: mail.html });
    void emailQueue.attemptNow(q.id).catch(() => {}); // not sent now = the queue retries it
  } catch (e) { console.warn('[security] owner approval e-mail failed:', (e as any)?.message || e); }
}
function noteHubSignIn(req: express.Request, role: HubRole) {
  try {
    const info = deviceInfoOf(req);
    if (knownDevices.note(role, info) !== 'new') return;
    const to = String(shared.settings?.recoveryEmail || shared.settings?.email || '').trim();
    if (!to) { console.warn(`[security] new ${role} device signed in, but no reset e-mail is set, so no alert was sent`); return; }
    const headersCopy = { ...(req.headers || {}) };
    const shopName = cleanShopName(shared.settings?.shopName);
    void (async () => {
      const location = await resolveIpLocation(info.ip, headersCopy).catch(() => 'Location unavailable');
      const mail = newDeviceEmail({ shopName, role, info: { ...info, location } });
      const q = emailQueue.enqueue({ kind: 'new-device', key: `new-device:${role}:${Date.now()}`, to, subject: mail.subject, text: mail.text, html: mail.html });
      void emailQueue.attemptNow(q.id).catch(() => {}); // not sent now = the queue retries it
    })();
  } catch (e) { console.warn('[security] new-device alert failed:', (e as any)?.message || e); }
}

// ─────────────────────────────────────────────────────────────────────────────
// Real Email Verification Codes & Secure Password Reset (Phase 2)
// ─────────────────────────────────────────────────────────────────────────────
interface PendingVerificationCode {
  codeHash: string;
  expiresAt: number;
  attempts: number;
}

const emailVerificationCodes = new Map<string, PendingVerificationCode>();
// reset tokens are kept by their hash, so the saved copy on disk (see volatileState) never holds a usable token
const pendingResetTokens = new Map<string, { email: string; expiresAt: number }>();
const resetTokenKey = (t: string) => crypto.createHash('sha256').update(String(t)).digest('hex');
const emailCooldowns = new Map<string, number>();
// Code limits: at most 6 codes an hour per person (and 12 an hour for the whole shop) so nobody can flood the owner's inbox,
// and at most 8 wrong codes per person (30 wrong ones for the whole shop) per hour so a 6-digit code cannot be guessed over time.
const codeSends = new Map<string, number[]>();
const codeWrongs = new Map<string, number[]>();
const recent = (m: Map<string, number[]>, k: string, ms = 3600_000) => { const t = Date.now(); const a = (m.get(k) || []).filter((x) => t - x < ms); m.set(k, a); return a; };
const ipOf = (req: express.Request) => req.ip || req.socket.remoteAddress || 'unknown';
const senderKeyOf = (req: express.Request) => cleanDeviceId(req.get('x-device-id')) || ipOf(req);
const codeSendAllowed = (req: express.Request, purpose: string) => {
  const mine = recent(codeSends, `${purpose}:${senderKeyOf(req)}`), all = recent(codeSends, `${purpose}:*`);
  if (mine.length >= 6 || all.length >= 12) return false;
  mine.push(Date.now()); all.push(Date.now()); return true;
};
const codeCheckBlocked = (req: express.Request, purpose: string) => recent(codeWrongs, `${purpose}:${senderKeyOf(req)}`).length >= 8 || recent(codeWrongs, `${purpose}:*`).length >= 30;
const noteWrongCode = (req: express.Request, purpose: string) => { recent(codeWrongs, `${purpose}:${senderKeyOf(req)}`).push(Date.now()); recent(codeWrongs, `${purpose}:*`).push(Date.now()); };

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of emailVerificationCodes.entries()) {
    if (v.expiresAt <= now) emailVerificationCodes.delete(k);
  }
  for (const [k, v] of pendingResetTokens.entries()) {
    if (v.expiresAt <= now) pendingResetTokens.delete(k);
  }
}, 60 * 1000);

const nudgeSentinelNow = () => nudgeSentinel(); // (nudgeSentinel is set further down, once the cloud copy system exists)
const authRouteDeps: Record<string, any> = { digitsOf, guardIds, loginGuard, lockedReply, getCredentials, shared, samePhone, nudgeSentinelNow, noteHubSignIn, createSession, setSessionCookie, getSessionFromRequest, sessions, persistSessions, clearSessionCookie, wasReplaced, wasBlacklistedReason, publicCustomer, emailVerificationCodes, codeCheckBlocked, noteWrongCode, requireRole, saveCredentials, persistShared, isCustomerBlacklisted, getBlacklistInfo, blacklistedTokenInfo, persistBlacklistedTokens, BLACKLIST_BLOCK_MSG, requireNotBlacklisted, findCustomerByNumber, ownerApprovals, ownerBackupCodes, knownDevices, ownerApprovalEnabled, deviceInfoOf, originOf, enqueueOwnerMail, cleanShopName, describeDevice };
registerAuthRoutes(app, authRouteDeps);
registerOwnerApprovalRoutes(app, authRouteDeps);

function getSmtpConfig() {
  return resolveSmtpConfig(credentials, process.env);
}

function smtpConfigFingerprint(): string {
  return computeSmtpFingerprint(getSmtpConfig());
}

function getMailTransporter() {
  const config = getSmtpConfig();
  if (!config.isConfigured) return null;

  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    auth: { user: config.user, pass: config.pass },
    // never leave a customer waiting minutes on a mail server that does not answer
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000
  });
}

// Crash-loop guard: remembers every start; after repeated crashes the extra background jobs pause (safe mode), the shop keeps serving
const bootGuard = createBootGuard(DATA_DIR);

const effectiveMailFrom = () => formatFrom({
  shopName: shared.settings?.shopName,
  savedUser: credentials?.mailUser && credentials?.mailAppPassword ? credentials.mailUser : '',
  envFrom: process.env.SMTP_FROM,
  smtpUser: getSmtpConfig().user
});

// E-mail queue: background mail is saved and retried; mail a person waits for (codes) is tried now and never stored.
const emailQueue = createEmailQueue({
  dataDir: DATA_DIR,
  getTransport: () => getMailTransporter(),
  configFingerprint: smtpConfigFingerprint,
  describeTransport: () => {
    const cfg = getSmtpConfig();
    return {
      source: cfg.source,
      user: cfg.user,
      host: cfg.host,
      port: cfg.port,
      passLen: cfg.pass.length,
      passFp: smtpPassFingerprint(cfg.pass),
      configFp: computeSmtpFingerprint(cfg),
      isConfigured: cfg.isConfigured
    };
  },
  verifyTransport: async (t) => { await (t as any).verify(); },
  log: (m) => console.log(m),
  // Sender = the Gmail the owner connected (a saved, checked login beats the old SMTP_FROM secret); display name = the CURRENT shop name
  from: effectiveMailFrom
});
registerEmailRoutes(app, emailQueue, requireRole('owner'));

function buildEmailDiagnosticReport() {
  const cfg = getSmtpConfig();
  const snap = emailQueue.snapshot();
  const secretsCfg = resolveSmtpConfig(null, process.env);
  const ownerMailUser = String(credentials?.mailUser || '').trim();
  const ownerHasPass = Boolean(String(credentials?.mailAppPassword || '').trim());
  const recCred = String(credentials?.recoveryEmail || '').trim();
  const recSettings = String(shared?.settings?.recoveryEmail || '').trim();
  return {
    checkedAt: new Date().toISOString(),
    priorityRule: 'owner_profile (Owner Section -> Reset Email) > secrets (SMTP_USER / SMTP_PASS)',
    activeSmtp: {
      isConfigured: cfg.isConfigured,
      source: cfg.source,
      smtpUser: cfg.user ? maskEmail(cfg.user) : '(unset)',
      host: cfg.host,
      port: cfg.port,
      passLen: snap.passLen,
      passFp: snap.passFp,
      configFp: snap.configFp,
      effectiveFrom: maskFromHeader(effectiveMailFrom())
    },
    sources: {
      ownerProfile: {
        active: cfg.source === 'owner_profile',
        hasMailUser: Boolean(ownerMailUser),
        hasMailAppPassword: ownerHasPass,
        mailUser: ownerMailUser ? maskEmail(ownerMailUser) : '',
        recoveryEmail: recCred ? maskEmail(recCred) : '',
        settingsRecoveryEmail: recSettings ? maskEmail(recSettings) : '',
        credentialStoreSource: credentialStore.source
      },
      secretsDefault: {
        active: cfg.source === 'secrets',
        hasSmtpUser: Boolean(secretsCfg.user),
        smtpUser: secretsCfg.user ? maskEmail(secretsCfg.user) : '',
        hasSmtpPass: Boolean(secretsCfg.pass),
        smtpPassLen: secretsCfg.pass.length,
        smtpPassFp: smtpPassFingerprint(secretsCfg.pass),
        envFromSet: Boolean(process.env.SMTP_FROM)
      }
    },
    queueStatus: emailQueue.status(),
    recentResetTraces: emailQueue.traces()
  };
}

app.get('/api/ops/email/diagnostic', requireRole('owner'), (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, ...buildEmailDiagnosticReport() });
});

app.post('/api/ops/email/diagnostic/probe', requireRole('owner'), async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const vr = await emailQueue.verifyAndRecover();
  if (vr.ok && req.body?.flushQueue !== false) {
    await emailQueue.tick().catch(() => {});
  }
  const report = buildEmailDiagnosticReport();
  res.json({
    ok: true,
    verified: vr.ok,
    ...(vr.error ? { error: vr.error } : {}),
    trace: vr.trace || null,
    ...report
  });
});

setInterval(() => { if (!bootGuard.jobsAllowed()) return; emailQueue.tick().catch((e) => console.warn('[email] worker:', e?.message || e)); }, 15_000).unref();
setTimeout(async () => {
  if (!bootGuard.jobsAllowed()) return;
  await ensureSupabaseHydrated();
  const cfg = getSmtpConfig();
  if (!cfg.isConfigured) return;
  const fp = smtpConfigFingerprint();
  const st = emailQueue.status();
  if (cfg.source === 'secrets' && st.provider?.state === 'auth_failed' && st.provider?.configFp === fp) {
    console.warn(`[email] Skipping boot SMTP probe for previously rejected Secrets login (user=${maskEmail(cfg.user)}). Connect a Gmail in Owner Profile or update SMTP_PASS in Secrets.`);
    return;
  }
  const res = await emailQueue.verifyAndRecover();
  if (res.ok) {
    console.log(`[email] SMTP verified (${cfg.source}, user=${maskEmail(cfg.user)}, host=${cfg.host}:${cfg.port})`);
    await emailQueue.tick().catch(() => {});
  } else {
    console.warn(`[email] SMTP verify failed (${cfg.source}, user=${maskEmail(cfg.user)}, host=${cfg.host}:${cfg.port}, passLen=${cfg.pass.length}): ${res.error}`);
  }
}, 2500).unref();

registerOwnerBackupAndMailRoutes(app, { shared, requireRole, DATA_DIR, getMailTransporter, emailQueue, port, getCredentials, saveCredentials, emailVerificationCodes, emailCooldowns, pendingResetTokens, persistShared, flushShared, broadcastRealtimeSync });

registerOwnerResetRoutes(app, { shared, getSessionFromRequest, codeSendAllowed, emailCooldowns, emailVerificationCodes, emailQueue, codeCheckBlocked, noteWrongCode, pendingResetTokens, resetTokenKey, saveCredentials, persistShared, sessions, persistSessions, clearSessionCookie, loginGuard, guardIds });

// ─────────────────────────────────────────────────────────────────────────────
// Customer Authentication & Security (Phase 3)
// ─────────────────────────────────────────────────────────────────────────────

// Same rule as the sign-up form: 10 digits starting with 97 or 98
const isNepalMobile = (v: unknown) => {
  const d = digitsOf(v);
  return d.length === 10 && (d.startsWith('98') || d.startsWith('97'));
};

// Customer Registration
// ── Customer login PIN + recovery e-mail codes ──
const customerCodes = createCodeBook();
const accountPinGuard = createAccountPinGuard();
const codeProblem = (v: 'wrong' | 'expired' | 'locked') =>
  v === 'wrong' ? 'That code is not correct. Please check it and try again.' : v === 'locked' ? 'Too many wrong codes. Please ask for a new code.' : 'That code has expired or was not asked for. Please ask for a new code.';
const codeSendsByIp = new Map<string, number[]>();
const ipMayAskForCode = (req: express.Request): boolean => {
  const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
  const dev = cleanDeviceId(req.get('x-device-id'));
  const now = Date.now();
  if (dev) {
    const devKey = `dev:${dev}`;
    const devRecent = (codeSendsByIp.get(devKey) || []).filter((t) => now - t < 3_600_000);
    if (devRecent.length >= 10) return false;
    const ipRecent = (codeSendsByIp.get(ip) || []).filter((t) => now - t < 3_600_000);
    if (ipRecent.length >= 60) return false;
    devRecent.push(now); codeSendsByIp.set(devKey, devRecent);
    ipRecent.push(now); codeSendsByIp.set(ip, ipRecent);
  } else {
    const recent = (codeSendsByIp.get(ip) || []).filter((t) => now - t < 3_600_000);
    if (recent.length >= 15) return false;
    recent.push(now); codeSendsByIp.set(ip, recent);
  }
  if (codeSendsByIp.size > 20000) { const first = codeSendsByIp.keys().next().value; if (first) codeSendsByIp.delete(first); }
  return true;
};
// Short-lived security state survives a restart (codes just e-mailed, lockouts, "too many codes" counters) - see src/server/volatileState.ts
const volatileState = createVolatileState(path.join(DATA_DIR, 'volatile_state.json'));
volatileState.register('loginGuard', loginGuard);
volatileState.register('customerCodes', customerCodes);
volatileState.register('accountPinGuard', accountPinGuard);
volatileState.register('ownerCodes', mapPart(emailVerificationCodes, (v, now) => v.expiresAt > now, (v): v is PendingVerificationCode => isRecord(v) && typeof v.codeHash === 'string' && v.codeHash.length === 64 && Number.isFinite(v.expiresAt) && Number.isFinite(v.attempts)));
volatileState.register('resetTokens', mapPart(pendingResetTokens, (v, now) => v.expiresAt > now, (v): v is { email: string; expiresAt: number } => isRecord(v) && typeof v.email === 'string' && Number.isFinite(v.expiresAt)));
volatileState.register('emailCooldowns', mapPart(emailCooldowns, (t, now) => now - t < 30_000, (v): v is number => typeof v === 'number' && Number.isFinite(v)));
volatileState.register('codeSends', timesPart(codeSends, 3_600_000));
volatileState.register('codeWrongs', timesPart(codeWrongs, 3_600_000));
volatileState.register('codeSendsByIp', timesPart(codeSendsByIp, 3_600_000));
volatileState.register('authFails', mapPart(authFails, (f, now) => now - f.t <= 10 * 60 * 1000, (v): v is { n: number; t: number } => isRecord(v) && Number.isFinite(v.n) && Number.isFinite(v.t)));
try { const n = volatileState.load(); if (n) console.log(`> Restored short-lived security state (${n} parts)`); } catch { /* start clean */ }
volatileState.start();

async function mailCustomerCode(to: string, code: string, why: string, purpose = 'customer_code'): Promise<{ sent: boolean; errorDetail?: ParsedSmtpError }> {
  const shop = cleanShopName(shared.settings?.shopName);
  try {
    const r = await emailQueue.sendInline({
      kind: 'customer-code',
      purpose,
      key: `ccode:${to}:${crypto.createHash('sha256').update(code).digest('hex').slice(0, 16)}`,
      to,
      subject: `${shop}: your verification code`,
      ...codeEmailBody({ shop, intro: why, code, footer: 'If you did not ask for it, ignore this e-mail.' })
    });
    if (r.sent) return { sent: true };
    const parsed = parseSmtpError(r.rawError || r.trace?.error, {
      reason: r.reason,
      audience: 'customer'
    });
    return {
      sent: false,
      errorDetail: {
        ...parsed,
        ...(r.trace?.source ? { source: r.trace.source } : {})
      }
    };
  } catch (err) {
    return { sent: false, errorDetail: parseSmtpError(err, { audience: 'customer' }) };
  }
}
const customerAcctOfSession = (req: express.Request) => {
  const sess = getSessionFromRequest(req);
  if (!sess || sess.role !== 'customer' || !sess.customerNumber) return null;
  return findCustomerByNumber(sess.customerNumber);
};
const pushCustomerNow = (why: string) => { try { void (durableRef as any)?.pushNow?.(why); } catch { /* best effort */ } };
/** Same, but the caller can wait until the cloud copy really has it (never throws; resolves ok=false when there is no cloud copy or it failed). */
const pushToCloudAndWait = async (why: string): Promise<{ ok: boolean; note?: string }> => { try { return (await (durableRef as any)?.pushNow?.(why)) || { ok: false, note: 'no cloud copy' }; } catch (e: any) { return { ok: false, note: String(e?.message || e) }; } };
Object.assign(authRouteDeps, {
  noteCustomerSignIn,
  accountPinGuard,
  isPhoneBlacklisted,
  isEmailBlacklisted,
  findCustomerByPhone,
  findCustomerByEmail
});
registerCustomerAccountRoutes(app, { noteCustomerSignIn, guardIds, loginGuard, accountPinGuard, lockedReply, isNepalMobile, customerCodes, codeProblem, shared, samePhone, flushShared, flushSharedAsync, pushCustomerNow, createSession, setSessionCookie, clearSessionCookie, publicCustomer, digitsOf, nudgeSentinelNow, customerAcctOfSession, ipMayAskForCode, mailCustomerCode, getSessionFromRequest, isPhoneBlacklisted, isEmailBlacklisted, isCustomerBlacklisted, getBlacklistInfo, BLACKLIST_BLOCK_MSG, findCustomerByNumber, findCustomerByPhone, findCustomerByEmail, invalidateCustomerIndex, broadcastRealtimeSync, sessions, persistSessions });

registerPushRoutes(app, { requireRole, getSessionFromRequest, shared });
registerProfilePhotoRoutes(app, { getSessionFromRequest, photoStore, profilePhotoVersionMap: supabaseProfilePhotoVersions, shared, broadcastRealtimeSync, cloudPhotos: () => (durableRef as any)?.profilePhotos || null });
// ─────────────────────────────────────────────────────────────────────────────
// Protected Store Data & Catalog Endpoints (Phase 4)
// ─────────────────────────────────────────────────────────────────────────────

// Verified 24-hour order expiration
const DAY_MS = 24 * 60 * 60 * 1000;
// category of a product by its id, from the current catalogue (used to keep sales by category after an order is deleted)
const categoryOfProduct = (pid: string): string => {
  for (const g of shared.groups || []) for (const it of (g as any)?.items || []) if (it?.id === pid) return String((g as any).category || '');
  return '';
};
const purgeExpiredOrders = () => {
  const now = Date.now();
  const before = shared.orders.length;
  // A delivered order leaves the manager's list after 24 hours but stays for the customer: its sale is saved to the sales record at that moment
  let ledgerChanged = false;
  const resetAt = shared.settings?.salesResetAt;
  for (const o of shared.orders) if (o.status === 'completed' && isHiddenFromStaff(o, now) && addSale(shared.salesLedger, o, categoryOfProduct, resetAt)) ledgerChanged = true;
  if (pruneSalesLedgerBeforeReset(shared.salesLedger, resetAt)) ledgerChanged = true;
  if (dropReturnedSales(shared.salesLedger, shared.orders)) ledgerChanged = true;
  const expiredIds = shared.orders.filter((o) => isExpired(o, now)).map((o) => String(o?.id || '')).filter(Boolean);
  shared.orders = shared.orders.filter((o) => !isExpired(o, now)); // finished orders only; see src/server/orderExpiry.ts
  if (ledgerChanged) persistShared();
  if (shared.orders.length !== before) {
    shared.ov++;
    persistShared();
  }
  if (isSupabaseConfigured() && (ledgerChanged || expiredIds.length > 0)) {
    const idsToPurge = [...expiredIds];
    enqueueSupabaseWrite(
      'sales_ledger_and_purge',
      () => syncSalesLedgerAndPurgeOrdersInSupabase(shared.salesLedger, idsToPurge, shared.ov),
      { label: 'purgeExpiredOrders' }
    );
  }
};
setInterval(() => { try { purgeExpiredOrders(); } catch { /* next hour */ } }, 3600000).unref?.(); // also when nobody has the app open

// ─────────────────────────────────────────────────────────────────────────────
// Real-Time Push Synchronization (SSE Event Stream — initialized via createRealtimeHub above)
// ─────────────────────────────────────────────────────────────────────────────

/** Customer messages are deleted by themselves after 7 days: checked at start and then every hour; open pages are told to refresh. */
const expireCustomerMessages = () => {
  try {
    if (!Array.isArray(shared.messages) || shared.messages.length === 0) return;
    if (pruneMessages(shared.messages) > 0) {
      shared.mv++;
      persistShared();
      broadcastRealtimeSync({ mv: shared.mv, type: 'messages' });
      if (isSupabaseConfigured()) {
        enqueueSupabaseWrite('messages_sync', () => syncMessagesToSupabase(shared.messages, shared.mv), { label: 'syncMessages' });
      }
    }
  } catch { /* try again next hour */ }
};
setTimeout(expireCustomerMessages, 5000).unref?.();
setInterval(expireCustomerMessages, 3600000).unref?.();

/** Direct customer-manager chats auto-delete 24h after messaging stops. */
const expireDirectChats = () => {
  try {
    if (!Array.isArray(shared.directChats) || shared.directChats.length === 0) return;
    const pruned = pruneExpiredDirectChats(shared.directChats);
    if (pruned.removed > 0) {
      shared.directChats = pruned.threads;
      shared.cv = (shared.cv || 0) + 1;
      persistShared();
      broadcastRealtimeSync({ cv: shared.cv, type: 'chat' });
      if (isSupabaseConfigured()) {
        const chatsSnap = shared.directChats || [];
        const cvSnap = shared.cv || 0;
        enqueueSupabaseWrite('direct_chats_sync', () => syncDirectChatsToSupabase(chatsSnap, cvSnap), { label: 'syncDirectChats' });
      }
    }
  } catch { /* try again next hour */ }
};
setTimeout(expireDirectChats, 5000).unref?.();
setInterval(expireDirectChats, 3600000).unref?.();

/** Puts one message into a customer's inbox (once per event) and tells open pages to look. */
function storeCustomerMessage(m: Parameters<typeof addMessage>[1]): boolean {
  if (!Array.isArray(shared.messages)) shared.messages = [];
  const added = addMessage(shared.messages, m);
  if (!added) return false;
  pruneMessages(shared.messages);
  shared.mv++;
  persistShared();
  broadcastRealtimeSync({
    mv: shared.mv,
    type: 'messages',
    targetCustomerNumbers: m?.customerNumber ? [String(m.customerNumber)] : undefined
  });
  if (isSupabaseConfigured()) {
    enqueueSupabaseWrite(`customer_message:${added.id}`, () => upsertCustomerMessageInSupabase(added, shared.mv), { label: 'upsertCustomerMessage' });
  }
  return true;
}

// Broadcast and throttled presence helpers are provided by createRealtimeHub()

// Real-Time Event Stream for Instant Multi-Device Sync
const MAX_SSE_CLIENTS = Math.max(1000, Number(process.env.MAX_SSE_CLIENTS) || 25000);

// Mints a short-lived (30s), single-use opaque ticket for EventSource connections so long-lived session tokens never appear in URLs
app.post('/api/sync/ticket', requireNotBlacklisted, (req, res) => {
  const sess = getSessionFromRequest(req);
  if (!sess) {
    return res.status(401).json({ ok: false, error: 'Authentication required' });
  }
  const ticket = issueSseTicket(sess);
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ ok: true, ticket, expiresInMs: SSE_TICKET_TTL_MS });
});

app.use('/api/sync/stream', requireNotBlacklisted);
app.get('/api/sync/stream', (req, res) => {
  // Too many open live connections: the app still works through its normal 4-second refresh
  if (sseClients.size >= MAX_SSE_CLIENTS) return res.status(503).end();
  let role: SseClient['role'] = 'guest';
  let customerNumber = '';
  let boundSessionToken: string | undefined;

  const hasTicketParam = typeof req.query?.ticket === 'string' && req.query.ticket.trim().length > 0;
  if (hasTicketParam) {
    const ticketAuth = consumeSseTicket(req.query.ticket);
    if (!ticketAuth) {
      return res.status(401).json({ ok: false, error: 'Invalid or expired stream ticket' });
    }
    role = ticketAuth.role;
    customerNumber = ticketAuth.customerNumber;
    boundSessionToken = ticketAuth.sessionToken;
  } else {
    const sess = getSessionFromRequest(req);
    if (sess) {
      role = sess.role;
      customerNumber = sess.role === 'customer' ? String(sess.customerNumber || '') : '';
      boundSessionToken = sess.token;
    }
  }

  let closed = false;
  const client: SseClient = {
    res,
    role,
    customerNumber,
    sessionToken: boundSessionToken,
    ip: ipOf(req)
  };
  const closeClient = () => {
    if (closed) return;
    closed = true;
    sseClients.delete(client);
    try { res.end(); } catch { /* ignore */ }
  };
  client.close = closeClient;

  req.socket?.setTimeout?.(0);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });

  res.write(`data: ${JSON.stringify({ type: 'connected', gv: role === 'guest' ? -1 : shared.gv, sv: shared.sv, ov: role === 'guest' ? -1 : shared.ov })}\n\n: ${SSE_PAD}\n\n`);
  try { (res as any).flushHeaders?.(); } catch { /* nothing to flush */ }
  sseClients.add(client);

  req.on('close', closeClient);
});

// Single shared O(1) SSE heartbeat timer instead of one setInterval per connected shopper
setInterval(() => {
  if (sseClients.size === 0) return;
  for (const client of [...sseClients]) {
    if (client.sessionToken) {
      if (client.sessionToken.startsWith('api:')) {
        const keyId = client.sessionToken.slice(4);
        if (typeof integrationRouter !== 'undefined' && !(integrationRouter as any)?.isApiKeyIdActive?.(keyId)) {
          client.close?.();
          continue;
        }
      } else if (!sessions.has(client.sessionToken)) {
        client.close?.();
        continue;
      }
    }
    try {
      client.res.write(': keepalive\n\n');
    } catch {
      client.close?.();
    }
  }
}, 25_000).unref?.();

// Data Synchronization (Enforces role-based order and settings isolation)
// ---- Customers online right now ----
// A signed-in customer's open shop page pings every 45 s. Someone counts as online while a tab pinged in the last 120 s
// (a closed tab sends "leave"; a phone that lost signal simply times out). Nothing here is saved: a restart starts at zero.
const PRESENCE_TTL_MS = 120_000;
const presence = new Map<string, { since: number; lastSeen: number; tabs: Map<string, number> }>();
const prunePresence = () => {
  const now = Date.now();
  for (const [num, p] of presence) {
    for (const [cid, t] of p.tabs) if (now - t > PRESENCE_TTL_MS) p.tabs.delete(cid);
    if (p.tabs.size === 0) presence.delete(num);
  }
};
/** Registered accounts: every real customer record (a record needs a customer number). */
const registeredCustomerCount = (): number => getRegisteredCustomerCount();
const customerStatsNow = () => { prunePresence(); return { activeCustomers: presence.size, totalRegisteredCustomers: registeredCustomerCount() }; };
const cleanCid = (v: any) => String(v || 'tab').replace(/[^\w-]/g, '').slice(0, 40) || 'tab';

registerOwnerCustomerRoutes(app, { requireNotBlacklisted, getSessionFromRequest, presence, cleanCid, broadcastRealtimeSync, tokenOfRequest, sessions, requireRole, customerStatsNow, shared, findBlacklistPhoneEntry, findBlacklistEmailEntry, normalizePhoneKey, normalizeEmailKey, blacklistedTokenInfo, persistSessions, persistBlacklistedTokens, prunePresence, digitsOf, flushShared, flushSharedAsync, findCustomerByNumber, invalidateCustomerIndex });

const { findProduct, setProductStock, productExists, productNameOf } = createCatalogLookup(shared, broadcastRealtimeSync);
// The recycle bin is made here (it only reads its own file; the cloud copy is looked up later, when something is deleted).
const trash = createTrash(path.join(DATA_DIR, 'trash.json'), () => {
  if (isSupabaseConfigured()) {
    return {
      put: (e) => upsertTrashItemInSupabase(e),
      list: async () => (await fetchAllRows('trash_items')).map((r: any) => ({
        id: String(r.id),
        kind: r.kind,
        name: String(r.name || ''),
        deletedAt: String(r.deleted_at || new Date().toISOString()),
        deletedBy: String(r.deleted_by || 'owner'),
        state: r.state || 'deleted',
        ...(r.recovered_at ? { recoveredAt: String(r.recovered_at) } : {}),
        ...(r.purged_at ? { purgedAt: String(r.purged_at) } : {}),
        payload: r.payload ?? null,
        cloud: true
      }))
    };
  }
  return (durableRef as any)?.trashCloud || null;
});

// The orders/sync routes live in src/server/routes/orderssync.ts; these three helpers are also used by the integration routes below,
// so they are handed back by the module and called through this holder (they are only called when a request arrives, after start-up).
let ordersApi: Record<string, any> = {};
const repriceOpenOrders = (...args: any[]): boolean => ordersApi.repriceOpenOrders(...args);
const postOrdersHandler = async (req: any, res: any): Promise<any> => ordersApi.postOrdersHandler(req, res);
const putSettingsHandler = async (req: any, res: any): Promise<any> => ordersApi.putSettingsHandler(req, res);
ordersApi = registerOrdersAndSyncRoutes(app, { pushToCloudAndWait, purgeExpiredOrders, getSessionFromRequest, wasBlacklistedReason, clearSessionCookie, shared, persistShared, wasReplaced, customerStatsNow, publicSettings, requireRole, externalizePhotos, trash, broadcastRealtimeSync, SECRET_SETTING_KEYS, emailQueue, flushShared, flushSharedAsync, rejectIfBlacklistedSession, DEMO_ORDER_ID, findProduct, storeCustomerMessage, productExists, productNameOf, categoryOfProduct, findCustomerByNumber });


registerStockAndReviewRoutes(app, { getSessionFromRequest, requireRole, shared, setProductStock, findProduct, flushShared, flushSharedAsync, broadcastRealtimeSync, storeCustomerMessage, persistShared, purgeExpiredOrders, productExists, pushCustomerNow, productNameOf, findCustomerByNumber });

registerCatalogResetRoutes(app, { requireRole, shared, trash, flushShared, flushSharedAsync, IMG_DIR, broadcastRealtimeSync, externalizePhotos });
// ─────────────────────────────────────────────────────────────────────────────
// AI Endpoints (Protected with strict validation & rate limiting)
// ─────────────────────────────────────────────────────────────────────────────
// Shop features that only a signed-in person may use
const requireSignedIn = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (rejectIfBlacklistedSession(req, res)) return;
  if (!getSessionFromRequest(req)) return res.status(401).json({ ok: false, error: 'Please sign in first.' });
  next();
};

registerAiRoutes(app, { checkAIRateLimit, parseAndValidateImage, requireRole, shared });

registerPromoRoutes(app, { requireRole, requireSignedIn, getSessionFromRequest, shared, flushShared, flushSharedAsync, broadcastRealtimeSync, findCustomerByNumber });

// Direct temporary customer <-> manager support chat (unlocked after accepted order, auto-deletes 24h after idle)
registerChatMessageRoutes(app, { requireSignedIn, getSessionFromRequest, shared, flushShared, flushSharedAsync, broadcastRealtimeSync, persistShared, findCustomerByNumber });
// The assistant reads the live catalog, so it is only for signed-in people (its health check stays open)
app.use('/api/chat', (req, res, next) => (req.path === '/health' ? next() : requireSignedIn(req, res, next)));

const replyCache = new ReplyCache({ file: path.join(DATA_DIR, 'chat_replies.json'), enabled: envReplyCacheEnabled() });
registerChatbotRoutes(app, {
  replyCache, // saved replies for repeated general questions
  usageFile: path.join(DATA_DIR, 'chat_usage.json'),
  getActorKey: (req) => {
    const s = getSessionFromRequest(req as any);
    if (s?.role === 'customer') {
      const id = (s.customerNumber || s.userId || '').trim().toLowerCase();
      if (id) return `customer:${id}`;
    } else if (s?.userId) {
      return `${s.role}:${s.userId.trim().toLowerCase()}`;
    }
    return `ip:${req.ip || req.socket?.remoteAddress || 'unknown'}`;
  },
  canProbe: (req) => {
    const s = getSessionFromRequest(req as any);
    return Boolean(s && (s.role === 'owner' || s.role === 'service'));
  },
  getShop: () => ({
    groups: Array.isArray(shared.groups) ? shared.groups : [],
    settings: shared.settings || INITIAL_STORE_SETTINGS,
    promos: Array.isArray(shared.promos) ? shared.promos : []
  })
});

// Operations: monitoring routes (health, owner summary, browser error reports)
let shuttingDown = false;
const opsDeps = {
  dataDir: DATA_DIR,
  counts: () => ({ customers: shared.customers.length, orders: shared.orders.length, groups: (shared.groups || []).length }),
  requireOwner: requireRole('owner'),
  flushData: flushShared,
  bootGuard,
  isDraining: () => shuttingDown,
  emailConfigured: () => getSmtpConfig().isConfigured,
  extraChecks: () => [
    ...bootGuard.healthChecks(),
    ...emailHealthChecks(emailQueue),
    ...(durableRef?.healthChecks() || []),
    supabaseWriteQueueHealthCheck(),
    backupDrillHealthCheck(DATA_DIR),
    ...(PROFILE_PHOTOS_ENABLED ? [photoSpaceCheck(photoStore)] : []),
    envGuardCheck(),
    ...goLiveChecks({
      isProduction:
        IS_PRODUCTION &&
        Boolean(
          process.env.K_SERVICE ||
          process.env.RENDER ||
          (process.env.APP_URL && !/localhost|127\.0\.0\.1/i.test(String(process.env.APP_URL)))
        ),
      durableConfigured: Boolean(durableRef?.configured || isSupabaseConfigured()),
      persistenceTopology: durableRef?.topology || null,
      credentialSource: credentialStore.source,
      emailConfigured: getSmtpConfig().isConfigured,
      sessionSecretEnvSet: Boolean(String(process.env.SESSION_SECRET || '').trim()),
      seo: (() => {
        const allProds = (shared.groups || []).flatMap((g: any) => (Array.isArray(g?.items) ? g.items : []));
        const withoutPhotos = allProds.filter(
          (p: any) => collectProductImageCandidates(p, { shopLogoUrl: shared.settings?.logoUrl }).length === 0
        ).length;
        return {
          gscVerified: Boolean(resolveGoogleSiteVerification(shared.settings)),
          productsCount: allProds.length,
          productsWithoutPhotos: withoutPhotos
        };
      })()
    })
  ]
};
setSupabaseWriteQueueErrorReporter((err, ctx) => recordError('job', err, ctx));
let nudgeSentinel: () => void = () => {}; // asks the Login Sentinel to check right now (set below)
let durableRef: ({ healthChecks: () => any[]; fetchPhoto?: (name: string) => Promise<Buffer | null> } & Record<string, any>) | null = null; // set when the cloud-copy service has started
// the integration documents ask the running server which repair agents exist (set once the repair hub is created)
let opsLiveInfo: () => { repairAgents: Array<{ id?: string; name: string; job?: string; canFix?: boolean }> } | null = () => null;
registerOpsRoutes(app, opsDeps);
void initOps(opsDeps);

// Operations: durable copy (Supabase PostgreSQL / Storage, or Firestore / Storage fallback), verified backups, data checks, approval-gated restore.
// The local files stay the main copy; this only adds a second copy and never deletes shop data.
{
  const isDefaultCreds = () => credentialStore.source === 'unset' || credentialStore.source === 'environment';
  const durableP = createDurable({
    dataDir: DATA_DIR,
    imgDir: IMG_DIR,
    profilePhotos: PROFILE_PHOTOS_ENABLED ? photoStore : undefined, // customers' profile photos are kept in the cloud copy too (only when the feature is on)
    reloadKeys: () => { reloadIntegrationTokens(); reloadDriverStores(); },
    getShared: () => shared,
    flushData: flushShared,
    requireOwner: requireRole('owner'),
    readCredentials: () => { try { const c: any = credentialStore.get(); return c && !isDefaultCreds() ? c : null; } catch { return null; } },
    credentialsAreDefault: isDefaultCreds,
    restoreCredentials: (c: any) => { credentials = credentialStore.save(c); },
    hasMailLogin: () => !!(credentials?.mailUser && credentials?.mailAppPassword),
    restoreMailLogin: (c) => { credentials = credentialStore.save({ mailUser: c.mailUser, mailAppPassword: c.mailAppPassword }); },
    onOrdersChanged: () => broadcastRealtimeSync({ ov: shared.ov, type: 'orders' }),
    jobsAllowed: () => bootGuard.jobsAllowed(),
    retryFailedEmails: () => emailQueue.retryAllFailed(),
    autoRestoreWhenEmpty: process.env.OPS_AUTO_RESTORE_EMPTY === 'true'
  });
  registerDurableRoutes(app, durableP, requireRole('owner'));
  // one snapshot for the Operations Center screen (read only)
  registerCenterRoute(app, requireRole('owner'), async () => {
    const d = await durableP;
    return { ...opsDeps, dataDir: DATA_DIR, email: emailQueue, boot: bootGuard, durableStatus: () => d.status(false) };
  });
  // Shared autonomous 24/7 recovery hooks used by both the repair agents and Head Agent's multi-issue escalation playbook
  const catalogFixAction = () => {
    const r = repairCatalog((shared.groups as any[]) || []);
    if (r.fixed === 0) return { fixed: 0, changes: [] };
    const prev = shared.groups; shared.groups = r.groups as any; shared.gv++;
    if (!flushShared()) { shared.groups = prev; shared.gv--; return null; }
    if (isSupabaseConfigured()) {
      enqueueSupabaseWrite('catalog_sync', () => syncCatalogToSupabase(shared.groups as any[], shared.gv), { label: 'repairCatalogSync' });
    }
    broadcastRealtimeSync({ gv: shared.gv, type: 'groups' });
    try { (durableRef as any)?.history?.('repair.catalog', `repaired photo data of ${r.fixed} product(s): ${r.changes.slice(0, 5).join(' | ')}`.slice(0, 600), 'Catalog Doctor'); } catch { /* best effort */ }
    return { fixed: r.fixed, changes: r.changes };
  };

  const reconnectCloudAction = async (): Promise<boolean> => {
    try { await autoResolveSupabaseFromAccessToken(); } catch { /* ignore */ }
    try { await startSupabaseInit(); } catch { /* ignore */ }
    return Boolean(durableRef || isSupabaseConfigured());
  };

  const dbQueueHooks = {
    configured: () => isSupabaseConfigured(),
    stats: () => getSupabaseWriteQueueStats(),
    flush: (timeoutMs = 8000) => flushSupabaseWriteQueue(timeoutMs),
    reconnect: reconnectCloudAction
  };

  const keysHooks = {
    inspect: () => {
      const kb: any = durableRef?.keysBackup;
      if (!kb) return { missingKeys: false, backupCount: 0, cloud: false };
      const info = kb.info();
      const tokensPath = path.join(DATA_DIR, 'integration_tokens.json');
      const driversPath = path.join(DATA_DIR, 'driver_keys.json');
      let tokensFresh = true;
      try {
        const j = JSON.parse(fs.readFileSync(tokensPath, 'utf8'));
        tokensFresh = !Array.isArray(j) || j.length === 0 || (j.length === 1 && j[0]?.id === 'tok-bootstrap-master');
      } catch { tokensFresh = true; }
      let driversEmpty = true;
      try {
        const j = JSON.parse(fs.readFileSync(driversPath, 'utf8'));
        driversEmpty = !Array.isArray(j) || j.length === 0;
      } catch { driversEmpty = true; }
      const hasBackup = info.localCopies > 0;
      return { missingKeys: hasBackup && tokensFresh && driversEmpty, backupCount: info.localCopies, cloud: Boolean(info.cloud) };
    },
    repair: async () => {
      const kb: any = durableRef?.keysBackup;
      if (!kb) return { restored: [] as string[], backedUp: false };
      const res = await kb.restoreIfMissing('keys-vault-guard').catch(() => ({ restored: [] as string[] }));
      const runRes = await kb.run('keys-vault-guard').catch(() => ({ ok: false }));
      return { restored: Array.isArray(res?.restored) ? res.restored : [], backedUp: Boolean(runRes?.ok) };
    }
  };

  const hygieneHooks = {
    inspect: () => {
      const nowMs = Date.now();
      let expiredSessions = 0;
      for (const s of sessions.values()) if (s && s.expiresAt <= nowMs) expiredSessions++;
      let stalePresence = 0;
      for (const p of presence.values()) {
        for (const t of p.tabs.values()) if (nowMs - t > PRESENCE_TTL_MS) stalePresence++;
      }
      const promos = Array.isArray(shared.promos) ? shared.promos : [];
      let expiredPromos = 0;
      for (const pr of promos) {
        if (pr?.active && pr?.expiresAt && Number.isFinite(Date.parse(pr.expiresAt)) && Date.parse(pr.expiresAt) <= nowMs) expiredPromos++;
      }
      const msgs = Array.isArray(shared.messages) ? shared.messages : [];
      const expiredMessages = pruneMessages([...msgs], new Date(nowMs));
      const chats = Array.isArray(shared.directChats) ? shared.directChats : [];
      const expiredChats = pruneExpiredDirectChats(chats, nowMs).removed;
      return { expiredSessions, stalePresence, expiredPromos, expiredMessages, expiredChats };
    },
    clean: async () => {
      const nowMs = Date.now();
      let sessionsRemoved = 0;
      for (const [tok, s] of sessions.entries()) {
        if (!s || s.expiresAt <= nowMs) { sessions.delete(tok); sessionsRemoved++; }
      }
      if (sessionsRemoved > 0) persistSessions();
      const beforePresence = [...presence.values()].reduce((n, p) => n + p.tabs.size, 0);
      prunePresence();
      const afterPresence = [...presence.values()].reduce((n, p) => n + p.tabs.size, 0);
      const presenceRemoved = Math.max(0, beforePresence - afterPresence);

      let promosDeactivated = 0;
      if (Array.isArray(shared.promos)) {
        for (const pr of shared.promos as any[]) {
          if (pr?.active && pr?.expiresAt && Number.isFinite(Date.parse(pr.expiresAt)) && Date.parse(pr.expiresAt) <= nowMs) {
            pr.active = false;
            pr.updatedAt = new Date(nowMs).toISOString();
            promosDeactivated++;
          }
        }
        if (promosDeactivated > 0) {
          shared.pv = (Number(shared.pv) || 0) + 1;
          persistShared();
          broadcastRealtimeSync({ type: 'promos' });
        }
      }

      const beforeMsgs = Array.isArray(shared.messages) ? shared.messages.length : 0;
      try { expireCustomerMessages(); } catch { /* best effort */ }
      const messagesRemoved = Math.max(0, beforeMsgs - (Array.isArray(shared.messages) ? shared.messages.length : 0));

      const beforeChats = Array.isArray(shared.directChats) ? shared.directChats.length : 0;
      try { expireDirectChats(); } catch { /* best effort */ }
      const chatsRemoved = Math.max(0, beforeChats - (Array.isArray(shared.directChats) ? shared.directChats.length : 0));

      const beforeOrders = Array.isArray(shared.orders) ? shared.orders.length : 0;
      try { purgeExpiredOrders(); } catch { /* best effort */ }
      const ordersRemoved = Math.max(0, beforeOrders - (Array.isArray(shared.orders) ? shared.orders.length : 0));

      return { sessions: sessionsRemoved, presence: presenceRemoved, promos: promosDeactivated, messages: messagesRemoved, chats: chatsRemoved, orders: ordersRemoved };
    }
  };

  const realtimeHooks = {
    inspect: () => {
      let deadSse = 0;
      for (const c of sseClients as Set<any>) {
        if (!c?.res || c.res.writableEnded || c.res.destroyed) deadSse++;
      }
      return { activeSse: sseClients.size, deadSse };
    },
    pruneDeadSse: () => {
      let removed = 0;
      for (const c of [...(sseClients as Set<any>)]) {
        if (!c?.res || c.res.writableEnded || c.res.destroyed) {
          sseClients.delete(c);
          removed++;
        }
      }
      return removed;
    }
  };

  const shopSnapshotForAi = () => ({
    groups: Array.isArray(shared.groups) ? shared.groups : [],
    settings: shared.settings || INITIAL_STORE_SETTINGS,
    promos: Array.isArray(shared.promos) ? shared.promos : []
  });

  const aiHooks = {
    inspect: () => {
      const enabled = envReplyCacheEnabled();
      const cacheFile = path.join(DATA_DIR, 'chat_replies.json');
      let corruptFile = false;
      if (enabled && fs.existsSync(cacheFile)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
          if (!parsed || !Array.isArray(parsed.entries)) corruptFile = true;
        } catch { corruptFile = true; }
      }
      const st = replyCache.stats();
      const staleEntries = enabled ? replyCache.countStale(shopSnapshotForAi()) : 0;
      return { enabled, entries: st.entries, staleEntries, corruptFile };
    },
    repair: () => {
      const pruned = replyCache.pruneStale(shopSnapshotForAi());
      const cacheFile = path.join(DATA_DIR, 'chat_replies.json');
      let repairedFile = false;
      if (fs.existsSync(cacheFile)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
          if (!parsed || !Array.isArray(parsed.entries)) repairedFile = true;
        } catch { repairedFile = true; }
      }
      if (repairedFile) replyCache.flush();
      return { pruned, repairedFile };
    }
  };

  const integrityHooks = {
    inspect: () => {
      const scan = (durableRef as any)?.runScan?.();
      const { fixableIssues, manualOnlyIssues } = inspectHealability({
        customers: Array.isArray(shared.customers) ? shared.customers : [],
        orders: Array.isArray(shared.orders) ? shared.orders : [],
        groups: Array.isArray(shared.groups) ? (shared.groups as any[]) : null
      });
      const scanErrors = Number(scan?.counts?.error) || 0;
      const scanWarnings = Number(scan?.counts?.warn) || 0;
      const actualRegistered = Array.isArray(shared.customers)
        ? shared.customers.filter((c: any) => c && String(c.customerNumber || '').trim()).length
        : 0;
      const indexDrift = registeredCustomerCount() !== actualRegistered ? 1 : 0;
      return { scanErrors, scanWarnings, fixableIssues, manualOnlyIssues, repriceableOrders: indexDrift };
    },
    repair: async (deep = false) => {
      invalidateCustomerIndex();
      let repriced = false;
      try { if (typeof ordersApi.repriceOpenOrders === 'function') repriced = Boolean(ordersApi.repriceOpenOrders()); } catch { /* best effort */ }

      const heal = healDataIntegrity({
        customers: Array.isArray(shared.customers) ? shared.customers : [],
        orders: Array.isArray(shared.orders) ? shared.orders : [],
        groups: Array.isArray(shared.groups) ? (shared.groups as any[]) : null
      });

      if (heal.ordersModified > 0) {
        shared.ov++;
      }
      if (heal.customersModified > 0) {
        shared.cv = (shared.cv || 0) + 1;
        invalidateCustomerIndex();
      }

      if (repriced || heal.ordersModified > 0 || heal.customersModified > 0) {
        persistShared();
        if (isSupabaseConfigured()) {
          if (heal.healedOrderIds.length > 0 && Array.isArray(shared.orders)) {
            const healedOrders = shared.orders.filter((o: any) => heal.healedOrderIds.includes(String(o?.id)));
            enqueueSupabaseWrite('order_items_heal', () => replaceOrderItemsInSupabase(healedOrders), { label: 'healOrderItemsRepair' });
            enqueueSupabaseWrite('orders_total_heal', () => syncRepricedOrdersInSupabase(healedOrders), { label: 'healOrderTotalsRepair' });
          }
          if (heal.healedCustomerNumbers.length > 0 && Array.isArray(shared.customers)) {
            const healedCusts = shared.customers.filter((c: any) => heal.healedCustomerNumbers.includes(String(c?.customerNumber)));
            for (const c of healedCusts) {
              enqueueSupabaseWrite(`cust_heal_${c.customerNumber}`, () => upsertCustomerInSupabase(c, { cv: shared.cv }), { label: 'healCustRepair' });
            }
          }
        }
        if (heal.ordersModified > 0) broadcastRealtimeSync({ ov: shared.ov, type: 'orders' });
        if (heal.customersModified > 0) broadcastRealtimeSync({ cv: shared.cv, type: 'customers' });
        try {
          (durableRef as any)?.history?.(
            'repair.integrity',
            `healed ${heal.ordersModified} order(s) and ${heal.customersModified} customer(s): ${heal.actions.slice(0, 4).join('; ') || 'record normalization'}`,
            deep ? 'head-agent' : 'Order & Promo Integrity Guard'
          );
        } catch { /* best effort */ }
      }

      if (deep && (durableRef as any)?.runSync) {
        try { await (durableRef as any).runSync(true); } catch { /* best effort */ }
      }
      const scan = (durableRef as any)?.runScan?.();
      const healedRecords = heal.ordersModified + heal.customersModified;
      return {
        repriced,
        healedRecords,
        healedOrders: heal.ordersModified,
        healedCustomers: heal.customersModified,
        indexRefreshed: true,
        actions: heal.actions,
        scanErrors: Number(scan?.counts?.error) || 0,
        scanWarnings: Number(scan?.counts?.warn) || 0
      };
    }
  };

  const memoryHooks = {
    reclaim: () => {
      const nowMs = Date.now();
      let prunedSessions = 0;
      for (const [tok, s] of sessions.entries()) {
        if (!s || s.expiresAt <= nowMs) { sessions.delete(tok); prunedSessions++; }
      }
      if (prunedSessions > 0) persistSessions();
      const beforeP = [...presence.values()].reduce((n, p) => n + p.tabs.size, 0);
      prunePresence();
      const afterP = [...presence.values()].reduce((n, p) => n + p.tabs.size, 0);
      const prunedCache = replyCache.pruneStale(shopSnapshotForAi());
      let gcRan = false;
      try { if (typeof (globalThis as any).gc === 'function') { (globalThis as any).gc(); gcRan = true; } } catch { /* ignore */ }
      return { prunedSessions, prunedPresence: Math.max(0, beforeP - afterP), prunedCache, gcRan };
    }
  };

  const diskHooks = {
    pruneOldBackups: async () => {
      const dir = (durableRef as any)?.localBackupDir || path.join(DATA_DIR, 'backups');
      try { return await applyRetention(null, dir); } catch { return 0; }
    }
  };

  let watchdogRef: ReturnType<typeof createAutonomousWatchdog> | null = null;

  // Repair agents: full 24/7 autonomous fleet across every shop area. Safe fixes only (permissions.ts); live feed shown in Operations Center.
  const repairHub = createRepairHub({
    agents: buildRepairAgents({
      dataDir: DATA_DIR, imgDir: IMG_DIR, getShared: () => shared, flushData: flushShared, email: emailQueue,
      credentialsFileMissing: () => credentialStore.source === 'file' && !fs.existsSync(CREDENTIALS_FILE),
      rewriteCredentials: () => { credentials = credentialStore.save(credentialStore.get() as any); },
      durable: () => durableRef, trash, boot: bootGuard, port, hub: () => repairHub,
      catalog: { fix: catalogFixAction },
      dbQueue: dbQueueHooks,
      keys: keysHooks,
      hygiene: hygieneHooks,
      realtime: realtimeHooks,
      ai: aiHooks,
      integrity: integrityHooks,
      memory: memoryHooks,
      disk: diskHooks,
      reconnectCloud: reconnectCloudAction,
      flushSessions: () => { persistSessions(); persistBlacklistedTokens(); }
    }),
    jobsOk: () => bootGuard.jobsAllowed(),
    history: (a, detail, by) => { try { durableRef?.history?.(a, detail, by); } catch { /* best effort */ } },
    onNeedsOwner: (info) => {
      if (info.id === 'solver' || info.ownerOnly) return;
      watchdogRef?.notify(`${info.name} escalated (${info.note.slice(0, 80)})`);
    }
  });
  opsLiveInfo = () => ({ repairAgents: (repairHub.status().agents || []).map((a: any) => ({ id: a.id, name: a.name, job: a.job, canFix: a.canFix })) });
  if (process.env.OPS_REPAIR_AGENTS !== 'off') repairHub.start(); // OPS_REPAIR_AGENTS=off: only for the disaster rehearsal, which needs to watch the damage before anything repairs it
  // Head Agent: autonomous multi-issue orchestrator (runs on owner button, nightly schedule, or 24/7 watchdog trigger)
  const headAgent = createHeadAgent({
    hubStatus: () => repairHub.status() as any,
    hubRun: (id, force) => repairHub.run(id, force),
    center: async () => { const d = await durableP; return buildCenter({ ...opsDeps, dataDir: DATA_DIR, email: emailQueue, boot: bootGuard, durableStatus: () => d.status(false) }) as any; },
    sync: async () => {
      const d: any = durableRef;
      if (!d) return { ok: false, wrote: 0, error: 'The cloud copy system is not connected yet.' };
      const r = await d.runSync(true);
      if (r && r.ok === false && /paused/i.test(r.error || '')) return r;
      // runSync answers at once when another copy is already running: wait until the copy has REALLY finished at least once
      const mirror = async () => (await d.status(false))?.durable?.mirror;
      for (let i = 0; i < 80; i++) {
        const m = await mirror();
        if (m?.pausedReason) return { ok: false, wrote: r?.wrote || 0, error: 'paused to protect the cloud copy: ' + m.pausedReason };
        if (m?.lastError) return { ok: false, wrote: r?.wrote || 0, error: m.lastError };
        if (m?.lastSyncAt && !m?.pending) return { ok: true, wrote: m.lastWrote ?? r?.wrote ?? 0 };
        if (i === 3 && m && !m.pending && !m.lastSyncAt) await d.runSync(true); // nothing running and never finished: start one
        await new Promise((res) => setTimeout(res, 1000));
      }
      return { ok: false, wrote: 0, error: 'The cloud copy is still running after 80 seconds (a big shop with many photos can take longer). Press Fix everything again in a few minutes.' };
    },
    reconcileSync: async () => {
      const d: any = durableRef;
      if (!d) return { ok: false, wrote: 0, error: 'The cloud copy system is not connected yet.' };
      return d.reconcilePausedSync('head-agent');
    },
    healPhotos: async () => {
      const d: any = durableRef;
      if (!d) return { restored: 0, stillMissing: 0 };
      return d.healPhotos();
    },
    clearSafeMode: () => {
      const b = bootGuard.status();
      const crashedNow = b.lastCrash && Date.parse(b.lastCrash.t) >= Date.parse(b.startedAt);
      return (b.safeMode && !crashedNow) ? bootGuard.clearSafeMode('head-agent') : false;
    },
    retryEmails: () => emailQueue.retryAllFailed(),
    flushFiles: () => flushShared(),
    cleanupTemp: () => cleanupTemp(DATA_DIR).removed,
    resetAgentLockouts: () => repairHub.resetLockouts(),
    flushDbQueue: () => dbQueueHooks.flush(10000),
    restoreKeys: () => keysHooks.repair(),
    repairCatalog: () => catalogFixAction(),
    syncTrash: () => trash.sync(),
    runHygiene: () => hygieneHooks.clean(),
    reclaimMemory: () => memoryHooks.reclaim(),
    reclaimDisk: () => diskHooks.pruneOldBackups(),
    repairRealtime: () => { const p = realtimeHooks.pruneDeadSse(); resetLagWindow(); resetApiLatencyWindow(); return { prunedSse: p }; },
    repairAiCache: () => aiHooks.repair(),
    repairIntegrity: () => integrityHooks.repair(true),
    reconnectCloud: () => reconnectCloudAction(),
    backup: async () => { const d: any = durableRef; if (!d) throw new Error('The cloud copy system is not connected yet.'); return d.runBackup('head-agent'); },
    drill: async () => { const d: any = durableRef; if (!d) return { ok: false, note: 'No cloud copy to test yet.' }; return d.drillRestore('head-agent'); },
    settle: async () => { try { (durableRef as any)?.runScan?.(); } catch { /* best effort */ } resetLagWindow(); resetApiLatencyWindow(); await new Promise((res) => setTimeout(res, 4000)); }, // measure speed fresh, not our own backup or cold-start spike
    securityRecent: () => securitySummary().recent as any,
    recentErrors: () => recentErrors(6).map((e: any) => ({ at: e.lastAt || e.at, source: e.source, message: e.message })),
    history: (a, detail, by) => { try { durableRef?.history?.(a, detail, by); } catch { /* best effort */ } },
    onFinished: (job) => {
      nightly.mark(Date.now());
      void (durableRef as any)?.headMark?.set(Date.now());
      // a night/auto run that leaves something for the owner sends ONE mail a day (to the reset e-mail); the owner's own button never mails
      const rep = job.report;
      if (job.by === 'owner' || !rep || rep.stillNeeds.length === 0) return;
      const to = String(shared?.settings?.recoveryEmail || shared?.settings?.email || '').trim();
      if (!to.includes('@')) return;
      try {
        emailQueue.enqueue({ kind: 'head-report', key: `head-night:${new Date().toISOString().slice(0, 10)}`, to, subject: `${cleanShopName(shared.settings?.shopName)} ${job.by === 'auto' ? 'auto-heal' : 'night'} check: ${rep.stillNeeds.length} thing(s) need you`,
          text: `${rep.headline}\n\n${rep.stillNeeds.map((x) => `- ${x.name}: ${x.why}`).join('\n')}\n\nOpen Owner Hub > Operations Center > Fix everything for the steps.\n\n(Report for Claude, with no passwords:)\n${rep.forClaude}` } as any);
      } catch { /* mail is best effort */ }
    }
  });
  const SHOP_TZ = process.env.OPS_TIMEZONE || 'Asia/Kathmandu';
  const nightly = createNightly({
    tz: SHOP_TZ, startHour: Number(process.env.OPS_NIGHT_START_HOUR || 2), endHour: Number(process.env.OPS_NIGHT_END_HOUR || 5),
    uptimeMs: () => process.uptime() * 1000,
    readLast: async () => { const d: any = durableRef; return d?.headMark ? d.headMark.get() : null; },
    writeLast: async (ms) => { await (durableRef as any)?.headMark?.set(ms); },
    run: (why) => { headAgent.start(why); },
    everyMs: Number(process.env.OPS_NIGHT_CHECK_MS) || undefined,
    log: (m) => console.log(m)
  });
  if (process.env.OPS_NIGHTLY !== 'off') nightly.start();
  const watchdog = createAutonomousWatchdog({
    uptimeMs: () => process.uptime() * 1000,
    getAgents: () => repairHub.status().agents as any,
    isHeadRunning: () => headAgent.latest()?.state === 'running',
    triggerHead: (reason) => {
      try { durableRef?.history?.('head.auto', reason, '24/7 Watchdog'); } catch { /* best effort */ }
      headAgent.start('auto');
    },
    everyMs: Number(process.env.OPS_WATCHDOG_MS) || 2 * 60_000,
    cooldownMs: Number(process.env.OPS_WATCHDOG_COOLDOWN_MS) || 15 * 60_000,
    log: (m) => console.log(m)
  });
  watchdogRef = watchdog;
  if (process.env.OPS_AUTONOMOUS !== 'off' && process.env.OPS_REPAIR_AGENTS !== 'off') watchdog.start();
  app.post('/api/ops/head/run', requireRole('owner'), (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json(headAgent.start()); });
  app.get('/api/ops/head/latest', requireRole('owner'), (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ ok: true, job: headAgent.latest(), watchdog: watchdog.status() }); });
  app.get('/api/ops/watchdog', requireRole('owner'), (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ ok: true, ...watchdog.status() }); });
  app.get('/api/ops/head/:id', requireRole('owner'), (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const j = headAgent.get(String(req.params.id));
    if (!j) return res.status(404).json({ ok: false, error: 'This run is no longer available. Press Fix everything again.' });
    return res.json({ ok: true, job: j });
  });
  let lastNudge = 0;
  nudgeSentinel = () => { if (Date.now() - lastNudge < 10_000) return; lastNudge = Date.now(); void repairHub.run('sentinel', true); };
  // Recycle bin (owner only): list, recover, delete forever
  app.get('/api/ops/trash', requireRole('owner'), async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    // Never make the owner wait for the cloud: answer from the local list at once (the cloud sync gets at most 2.5 s, then carries on in the background).
    const syncing = Promise.resolve().then(() => trash.sync()).catch(() => { /* cloud unreachable: the local list is shown */ });
    await Promise.race([syncing, new Promise((r) => setTimeout(r, 2500))]);
    res.json({ ok: true, items: trash.summary(), unsynced: trash.unsynced(), retentionDays: TRASH_RETENTION_DAYS });
  });
  app.post('/api/ops/trash/:id/recover', requireRole('owner'), async (req, res) => {
    const e = trash.get(String(req.params.id));
    if (!e || e.state !== 'deleted' || !e.payload) return res.status(404).json({ ok: false, error: 'This item is not in the recycle bin any more.' });
    const r = applyRecovery((shared.groups as any[]) || [], e);
    const codedRecovery = assignProductSlugs(assignProductCodes(r.groups as any).groups as any).groups;
    const prev = shared.groups; shared.groups = codedRecovery as any; shared.gv++;
    if (!flushShared()) { shared.groups = prev; shared.gv--; return res.status(500).json({ ok: false, error: 'Could not save to disk. Nothing was changed.' }); }
    if (isSupabaseConfigured()) {
      try {
        await syncCatalogToSupabase(shared.groups as any[], shared.gv);
      } catch {
        shared.groups = prev; shared.gv--; flushShared();
        return res.status(500).json({ ok: false, error: 'Could not save recovered items to Supabase.' });
      }
    }
    await trash.markRecovered(e);
    broadcastRealtimeSync({ gv: shared.gv, type: 'groups' });
    let photos: any = null; try { photos = await (durableRef as any)?.healPhotos?.(); } catch { /* photos are re-checked hourly */ }
    try { (durableRef as any)?.history?.('trash.recover', `${e.kind} "${e.name}" put back in the shop (${r.added} product(s))`, 'owner'); } catch { /* best effort */ }
    res.json({ ok: true, added: r.added, name: e.name, photosFetched: photos?.restored || 0 });
  });
  // Delete forever: the owner's click + the on-screen "are you sure" is the confirmation (no typing).
  app.post('/api/ops/trash/purge-all', requireRole('owner'), async (_req, res) => {
    const list = trash.all().filter((e: any) => e.state === 'deleted');
    for (const e of list) await trash.purge(e);
    try { if (list.length) (durableRef as any)?.history?.('trash.purge', `recycle bin emptied (${list.length} item(s) deleted forever)`, 'owner'); } catch { /* best effort */ }
    res.json({ ok: true, count: list.length });
  });
  app.post('/api/ops/trash/:id/purge', requireRole('owner'), async (req, res) => {
    const e = trash.get(String(req.params.id));
    if (!e || e.state !== 'deleted') return res.status(404).json({ ok: false, error: 'This item is not in the recycle bin.' });
    const name = e.name; await trash.purge(e);
    try { (durableRef as any)?.history?.('trash.purge', `"${name}" deleted forever from the recycle bin`, 'owner'); } catch { /* best effort */ }
    res.json({ ok: true, name, cloudUpdated: e.cloud === true });
  });
  // the daily copy of the login keys: what it holds, and a button to copy now
  app.get('/api/ops/keys-backup', requireRole('owner'), (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ ok: true, ...(durableRef?.keysBackup?.info() || { note: 'starting' }) }); });
  app.post('/api/ops/keys-backup/run', requireRole('owner'), async (_req, res) => { res.setHeader('Cache-Control', 'no-store'); try { res.json(durableRef?.keysBackup ? await durableRef.keysBackup.run('owner') : { ok: false, error: 'The backup service is still starting. Try again in a minute.' }); } catch (e: any) { res.status(500).json({ ok: false, error: String(e?.message || e).slice(0, 120) }); } });
  app.get('/api/ops/incidents', requireRole('owner'), (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ ok: true, ...repairHub.incidents() }); });
  app.get('/api/ops/repair', requireRole('owner'), (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ ok: true, ...repairHub.status() }); });
  app.post('/api/ops/data-heal', requireRole('owner'), async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await integrityHooks.repair(true);
      await repairHub.run('integrity', true);
      const scan = (durableRef as any)?.runScan?.() || null;
      return res.json({ ok: true, ...result, scan });
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: String(e?.message || 'Database repair failed').slice(0, 140) });
    }
  });
  app.get('/api/ops/live', requireRole('owner'), (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json({ ok: true, ...repairHub.events(Number(req.query.since) || 0) }); });
  app.get('/api/ops/supabase/status', requireRole('owner'), async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const report = await checkSupabaseReadiness();
      return res.json({ ok: true, ...report });
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: String(e?.message || 'Supabase check failed').slice(0, 120) });
    }
  });
  app.post('/api/ops/supabase/bootstrap-buckets', requireRole('owner'), async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await ensureSupabaseBuckets();
      return res.status(result.ok ? 200 : 500).json(result);
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: String(e?.message || 'Bucket bootstrap failed').slice(0, 120) });
    }
  });
  let supabaseBackfillInFlight: Promise<any> | null = null;
  app.post('/api/ops/supabase/backfill', requireRole('owner'), async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (supabaseBackfillInFlight) {
      return res.status(409).json({ ok: false, error: 'A Supabase backfill run is already in progress.' });
    }
    const dryRun = Boolean(req.body?.dryRun);
    try {
      supabaseBackfillInFlight = runSupabaseBackfill({ dataDir: DATA_DIR, dryRun, source: 'owner-api' });
      const report = await supabaseBackfillInFlight;
      return res.status(report.ok ? 200 : 500).json(report);
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: String(e?.message || 'Supabase backfill failed').slice(0, 140) });
    } finally {
      supabaseBackfillInFlight = null;
    }
  });
  app.get('/api/ops/supabase/verify', requireRole('owner'), async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const result = await verifySupabaseMigration({ dataDir: DATA_DIR });
      return res.json(result);
    } catch (e: any) {
      return res.status(500).json({ ok: false, error: String(e?.message || 'Supabase verification failed').slice(0, 140) });
    }
  });
  // hand the cloud-copy service to the rest of the server (change notifications, photo fetch, repair agents)
  durableP.then((d) => { onDataSaved = d.notifySaved; durableRef = d; }).catch((e) => console.warn('[durable] could not start:', e));
}

// ─────────────────────────────────────────────────────────────────────────────
// Authorised Website Discovery & Native Android Integration System
// ─────────────────────────────────────────────────────────────────────────────
const integrationRouter = createIntegrationRouter({
  dataDir: DATA_DIR,
  getSessions: () => sessions,
  getShared: () => shared,
  appVersion: '1.0.0',
  rootDir: __dirname,
  getLive: () => opsLiveInfo()
});
(integrationRouter as any).setKeyRevokeListener?.((keyId: string) => {
  if (!keyId) return;
  apiKeySessions.delete(keyId);
  revokeSseForSession('api:' + keyId);
});
app.use('/api/v1/integration', integrationRouter);
app.get('/api/v1/openapi.json', (req, res, next) => {
  req.url = '/openapi.json';
  integrationRouter(req, res, next);
});

// Public optimized OpenGraph / social preview image for any shared product (no auth required, never falls back to shop logo)
const PUBLIC_ASSETS_ROOT = path.resolve(__dirname, 'public');
const OG_CACHE_DIR = path.join(DATA_DIR, 'og-cache');

app.get('/api/og/product-image/:key', async (req, res) => {
  const rawKey = String(req.params.key || '').replace(/\.(?:jpe?g|png|webp)$/i, '');
  const hit = resolveSharedProductFromGroups(shared.groups as any[], rawKey);
  if (!hit) return res.status(404).set('Cache-Control', 'no-store').end();

  const candidates = collectProductImageCandidates(hit.product as any, { shopLogoUrl: shared.settings?.logoUrl });
  const source = await resolveProductOgImageSource(candidates, {
    imgDir: IMG_DIR,
    publicDir: PUBLIC_ASSETS_ROOT,
    fetchRemoteCachePhoto: async (name) => {
      const ok = await downloadProductImageToDir(name, IMG_DIR);
      if (!ok) await durableRef?.fetchPhoto?.(name);
    }
  });
  if (!source) return res.status(404).set('Cache-Control', 'no-store').end();

  if (source.kind === 'external') {
    if (!/^https:\/\//i.test(source.url)) return res.status(404).set('Cache-Control', 'no-store').end();
    res.set('Cache-Control', 'public, max-age=3600');
    return res.redirect(302, source.url);
  }

  try {
    const safeCacheDir = path.resolve(OG_CACHE_DIR);
    const cachedName = `${source.key.replace(/[^a-f0-9]/gi, '').slice(0, 40) || 'img'}-800.jpg`;
    const cachedFile = path.resolve(safeCacheDir, cachedName);
    let outBuf: Buffer | null = null;
    if (cachedFile.startsWith(safeCacheDir + path.sep) && fs.existsSync(cachedFile)) {
      outBuf = await fs.promises.readFile(cachedFile);
    } else {
      outBuf = await downloadOgImage(cachedName, safeCacheDir);
    }
    if (!outBuf) {
      outBuf = await sharp(source.buffer)
        .rotate()
        .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 84, mozjpeg: true })
        .toBuffer();
      try {
        await fs.promises.mkdir(safeCacheDir, { recursive: true });
        if (cachedFile.startsWith(safeCacheDir + path.sep)) {
          await fs.promises.writeFile(cachedFile + '.tmp', outBuf);
          await fs.promises.rename(cachedFile + '.tmp', cachedFile);
        }
      } catch {
        /* non-fatal cache write */
      }
      void uploadOgImage(cachedName, outBuf, 'image/jpeg').catch(() => {});
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(outBuf);
  } catch (err) {
    console.warn('[og-image] failed to optimize product preview image:', err);
    return res.status(404).set('Cache-Control', 'no-store').end();
  }
});

// Public single-product lookup by clean slug, historical slug, or legacy ID (no auth required, excludes internal codes)
app.get('/api/public/products/:key', async (req, res) => {
  await ensureSupabaseHydrated();
  const hit = resolveSharedProductFromGroups(shared.groups as any[], String(req.params.key || ''));
  if (!hit) {
    return res.status(404).set('Cache-Control', 'no-store').json({ ok: false, error: 'Product not found' });
  }
  const pub = buildPublicProductPayload({
    product: hit.product,
    group: hit.group,
    canonicalSlug: hit.canonicalSlug,
    settings: shared.settings
  });
  const catId = itemCategoryId(hit.product as any, hit.group as any);
  const resolvedCats = resolveCategories(shared.settings || {});
  const catObj = resolvedCats.find((c) => c.id === catId && !c.hidden && !c.deleted);
  const ratingSummary = summarizeFeedback(shared.feedback || [], String(hit.product.id));
  const reviewList = publicReviews(shared.feedback || [], String(hit.product.id), undefined, 6).map((r) => ({
    id: r.id,
    author: r.name,
    rating: r.rating,
    comment: r.comment,
    createdAt: r.updatedAt || r.createdAt
  }));
  return res.set('Cache-Control', 'no-cache').json({
    ok: true,
    canonicalSlug: hit.canonicalSlug,
    redirected: hit.needsRedirect,
    product: {
      ...pub,
      ...(catObj ? { categoryName: catObj.name, categorySlug: categorySlugFor(catObj) } : {}),
      ...(ratingSummary.count > 0 ? { ratingAvg: ratingSummary.avg, ratingCount: ratingSummary.count } : {}),
      reviews: reviewList
    },
    categories: resolvedCats
      .filter((c) => !c.hidden && !c.deleted)
      .map((c) => ({ id: c.id, name: c.name, slug: categorySlugFor(c) })),
    shopName: String(shared.settings?.shopName || SHOP.shopName),
    location: String(shared.settings?.location || SHOP.location || ''),
    whatsapp: String(shared.settings?.whatsapp || ''),
    phone: String(shared.settings?.phone || ''),
    email: cleanEmail(shared.settings?.email || ''),
    facebookUrl: String(shared.settings?.facebookUrl || ''),
    instagramUrl: String(shared.settings?.instagramUrl || ''),
    tiktokUrl: String(shared.settings?.tiktokUrl || ''),
    deliveryFee: deliveryFeeOf(shared.settings),
    deliveryMinDays: typeof shared.settings?.seo?.deliveryMinDays === 'number' ? shared.settings.seo.deliveryMinDays : 1,
    deliveryMaxDays: typeof shared.settings?.seo?.deliveryMaxDays === 'number' ? shared.settings.seo.deliveryMaxDays : 4,
    returnDays: typeof shared.settings?.seo?.returnDays === 'number' ? shared.settings.seo.returnDays : 7
  });
});

// Public homepage/search catalog summary (no auth required, excludes internal codes & customer data)
app.get('/api/public/catalog', async (req, res) => {
  await ensureSupabaseHydrated();
  const qRaw = String(req.query.q || '').trim().slice(0, 80);
  const qLower = qRaw.toLowerCase();
  const resolvedCats = resolveCategories(shared.settings || {}).filter((c) => !c.hidden && !c.deleted);
  const visiblePublicGroups = ((shared.groups as any[]) || []).filter((g) => g && !g.hidden && Array.isArray(g.items));
  const allProducts = visiblePublicGroups.flatMap((g) => g.items.filter((it: any) => it && !it.hidden));
  const ratings = summaryByProduct(shared.feedback || []);

  const entries: Array<{ product: any; group: any; slug: string }> = [];
  const seenSlugs = new Set<string>();
  for (const g of visiblePublicGroups) {
    for (const it of g.items || []) {
      if (!it || !it.id || it.hidden) continue;
      const slug = resolveProductSlug(it, allProducts);
      if (!slug || seenSlugs.has(slug)) continue;
      seenSlugs.add(slug);
      entries.push({ product: it, group: g, slug });
    }
  }

  const categories = resolvedCats.map((cat) => {
    const count =
      cat.id === 'new_arrivals'
        ? entries.length
        : entries.filter(({ product, group }) => itemMatchesCategory(product, group, cat.id)).length;
    return {
      id: cat.id,
      name: cat.name,
      slug: categorySlugFor(cat),
      description: cat.description || '',
      count
    };
  });

  const filtered = qLower
    ? entries.filter(({ product, group }) => {
        const hay = `${product.name || ''} ${product.description || ''} ${product.subcategory || ''} ${group?.name || ''}`.toLowerCase();
        return hay.includes(qLower);
      })
    : [...entries].sort((a, b) => {
        const stockA = a.product?.isOutOfStock ? 1 : 0;
        const stockB = b.product?.isOutOfStock ? 1 : 0;
        if (stockA !== stockB) return stockA - stockB;
        return Date.parse(String(b.product?.createdAt || 0)) - Date.parse(String(a.product?.createdAt || 0));
      });

  const products = filtered.slice(0, qLower ? 48 : 24).map(({ product, group, slug }) => {
    const pub = buildPublicProductPayload({
      product,
      group,
      canonicalSlug: slug,
      settings: shared.settings
    });
    const rating = ratings[String(product.id)];
    return {
      ...pub,
      ...(rating ? { ratingAvg: rating.avg, ratingCount: rating.count } : {})
    };
  });

  return res.set('Cache-Control', 'no-cache').json({
    ok: true,
    query: qRaw,
    totalProducts: entries.length,
    matchedCount: filtered.length,
    categories,
    products,
    shopName: String(shared.settings?.shopName || SHOP.shopName),
    location: String(shared.settings?.location || SHOP.location || ''),
    whatsapp: String(shared.settings?.whatsapp || ''),
    phone: String(shared.settings?.phone || ''),
    email: cleanEmail(shared.settings?.email || ''),
    deliveryFee: deliveryFeeOf(shared.settings),
    deliveryMinDays: typeof shared.settings?.seo?.deliveryMinDays === 'number' ? shared.settings.seo.deliveryMinDays : 1,
    deliveryMaxDays: typeof shared.settings?.seo?.deliveryMaxDays === 'number' ? shared.settings.seo.deliveryMaxDays : 4,
    returnDays: typeof shared.settings?.seo?.returnDays === 'number' ? shared.settings.seo.returnDays : 7
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Google Search, Bing, AI Search (/llms.txt), Sitemap, Robots, Shopping Feed & Category Public SEO Routes
// ─────────────────────────────────────────────────────────────────────────────
app.get('/robots.txt', (req, res) => {
  const origin = resolvePublicOrigin(req);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  return res.send(buildRobotsTxt(origin));
});

app.get('/llms.txt', async (req, res) => {
  await ensureSupabaseHydrated();
  const origin = resolvePublicOrigin(req);
  const md = buildLlmsTxt({
    origin,
    groups: (shared.groups as any[]) || [],
    settings: shared.settings,
    feedback: shared.feedback || []
  });
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=600');
  return res.send(md);
});

app.get('/sitemap.xml', async (req, res) => {
  await ensureSupabaseHydrated();
  const origin = resolvePublicOrigin(req);
  const xml = buildSitemapXml({
    origin,
    groups: (shared.groups as any[]) || [],
    settings: shared.settings,
    imgDir: IMG_DIR,
    publicDir: PUBLIC_ASSETS_ROOT
  });
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=600');
  return res.send(xml);
});

app.get('/feeds/google-shopping.xml', async (req, res) => {
  await ensureSupabaseHydrated();
  const origin = resolvePublicOrigin(req);
  const xml = buildGoogleShoppingFeedXml({
    origin,
    groups: (shared.groups as any[]) || [],
    settings: shared.settings,
    imgDir: IMG_DIR,
    publicDir: PUBLIC_ASSETS_ROOT
  });
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=600');
  return res.send(xml);
});

let cachedStorefrontBanner: { key: string; buffer: Buffer } | null = null;
app.get('/api/og/storefront.jpg', async (_req, res) => {
  await ensureSupabaseHydrated();
  const productsCount = countProducts(shared.groups as any[]);
  const cacheKey = `logo-v4:${shared.sv}:${productsCount}:${String(shared.settings?.shopName || '')}:${String(shared.settings?.homeBannerUrl || '')}`;
  try {
    if (!cachedStorefrontBanner || cachedStorefrontBanner.key !== cacheKey) {
      const buf = await renderStorefrontOgBanner({
        settings: shared.settings,
        productsCount,
        deps: {
          imgDir: IMG_DIR,
          publicDir: PUBLIC_ASSETS_ROOT,
          fetchRemoteCachePhoto: async (name) => {
            const ok = await downloadProductImageToDir(name, IMG_DIR);
            if (!ok) await durableRef?.fetchPhoto?.(name);
          }
        }
      });
      cachedStorefrontBanner = { key: cacheKey, buffer: buf };
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=1800');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(cachedStorefrontBanner.buffer);
  } catch (err) {
    console.warn('[og-storefront] banner render failed:', err);
    return res.status(404).set('Cache-Control', 'no-store').end();
  }
});

app.get('/api/og/category-image/:slug', async (req, res) => {
  await ensureSupabaseHydrated();
  const rawSlug = String(req.params.slug || '').replace(/\.(?:jpe?g|png|webp)$/i, '');
  const categories = resolveCategories(shared.settings || {});
  const catHit = findCategoryBySlug(categories, rawSlug);
  if (catHit) {
    const visibleGroups = ((shared.groups as any[]) || []).filter((g) => g && !g.hidden && Array.isArray(g.items));
    const allItems = visibleGroups.flatMap((g) => g.items.filter((it: any) => it && !it.hidden));
    for (const g of visibleGroups) {
      for (const it of g.items || []) {
        if (!it || !it.id || it.hidden) continue;
        if (catHit.category.id !== 'new_arrivals' && !itemMatchesCategory(it, g, catHit.category.id)) continue;
        const candidates = collectProductImageCandidates(it, { shopLogoUrl: shared.settings?.logoUrl });
        if (candidates.length > 0) {
          const prodSlug = resolveProductSlug(it, allItems);
          if (prodSlug) {
            res.set('Cache-Control', 'public, max-age=1800');
            return res.redirect(302, `/api/og/product-image/${encodeURIComponent(prodSlug)}.jpg`);
          }
        }
      }
    }
  }
  res.set('Cache-Control', 'public, max-age=1800');
  return res.redirect(302, '/api/og/storefront.jpg?v=4');
});

// Public category catalog payload for `/category/:slug` landing pages (no auth required, excludes internal codes)
app.get('/api/public/categories/:slug', async (req, res) => {
  await ensureSupabaseHydrated();
  const categories = resolveCategories(shared.settings || {});
  const hit = findCategoryBySlug(categories, String(req.params.slug || ''));
  if (!hit) {
    return res.status(404).set('Cache-Control', 'no-store').json({ ok: false, error: 'Category not found' });
  }
  const visibleGroups = ((shared.groups as any[]) || []).filter((g) => g && !g.hidden && Array.isArray(g.items));
  const allProducts = visibleGroups.flatMap((g) => g.items.filter((it: any) => it && !it.hidden));
  const ratings = summaryByProduct(shared.feedback || []);
  const matched: Array<{ product: any; group: any; slug: string }> = [];
  for (const g of visibleGroups) {
    for (const it of g.items || []) {
      if (!it || !it.id || it.hidden) continue;
      if (hit.category.id !== 'new_arrivals' && !itemMatchesCategory(it, g, hit.category.id)) continue;
      matched.push({ product: it, group: g, slug: resolveProductSlug(it, allProducts) });
    }
  }
  const ordered =
    hit.category.id === 'new_arrivals'
      ? matched.sort((a, b) => Date.parse(String(b.product?.createdAt || 0)) - Date.parse(String(a.product?.createdAt || 0))).slice(0, 48)
      : matched;

  const products = prioritizePromotionalItems(
    ordered.map(({ product, group, slug }) => {
      const pub = buildPublicProductPayload({
        product,
        group,
        canonicalSlug: slug,
        settings: shared.settings
      });
      const rating = ratings[String(product.id)];
      return {
        ...pub,
        ...(rating ? { ratingAvg: rating.avg, ratingCount: rating.count } : {})
      };
    }),
    (p) => Boolean(p.onSale),
    (p) => Boolean(p.isOutOfStock)
  );

  return res.set('Cache-Control', 'no-cache').json({
    ok: true,
    canonicalSlug: hit.canonicalSlug,
    redirected: hit.needsRedirect,
    category: {
      id: hit.category.id,
      name: hit.category.name,
      slug: hit.canonicalSlug,
      description: hit.category.description || '',
      subcategories: hit.category.subcategories || []
    },
    categories: categories
      .filter((c) => !c.hidden && !c.deleted)
      .map((c) => ({ id: c.id, name: c.name, slug: categorySlugFor(c) })),
    products,
    shopName: String(shared.settings?.shopName || SHOP.shopName),
    location: String(shared.settings?.location || ''),
    whatsapp: String(shared.settings?.whatsapp || ''),
    phone: String(shared.settings?.phone || ''),
    email: cleanEmail(shared.settings?.email || ''),
    deliveryFee: deliveryFeeOf(shared.settings),
    deliveryMinDays: typeof shared.settings?.seo?.deliveryMinDays === 'number' ? shared.settings.seo.deliveryMinDays : 1,
    deliveryMaxDays: typeof shared.settings?.seo?.deliveryMaxDays === 'number' ? shared.settings.seo.deliveryMaxDays : 4,
    returnDays: typeof shared.settings?.seo?.returnDays === 'number' ? shared.settings.seo.returnDays : 7
  });
});

// Owner Only: Live SEO Readiness & Catalog Audit endpoint
app.get('/api/owner/seo/audit', requireRole('owner'), async (req, res) => {
  await ensureSupabaseHydrated();
  const origin = resolvePublicOrigin(req);
  const appUrl = String(process.env.APP_URL || '').trim();
  const reviewCountsByProduct = summaryByProduct(shared.feedback || []);
  const report = auditStoreSeo({
    groups: (shared.groups as any[]) || [],
    settings: shared.settings,
    origin,
    appUrl,
    reviewCountsByProduct
  });
  const categoriesCount = resolveCategories(shared.settings || {}).filter((c) => !c.hidden && !c.deleted).length;
  res.setHeader('Cache-Control', 'no-store');
  return res.json({
    ok: true,
    origin,
    appUrl,
    gscVerified: Boolean(resolveGoogleSiteVerification(shared.settings)),
    categoriesCount,
    endpoints: {
      robots: `${origin}/robots.txt`,
      llmsTxt: `${origin}/llms.txt`,
      sitemap: `${origin}/sitemap.xml`,
      shoppingFeed: `${origin}/feeds/google-shopping.xml`,
      storefrontOg: `${origin}/api/og/storefront.jpg?v=4`
    },
    report
  });
});

// Mount Vite middleware in development (opsErrorHandler is attached after HTML/static routes inside startServer)
async function startServer() {
  let viteInstance: any = null;
  let vitePromise: Promise<any> | null = null;
  const getOrStartVite = (): Promise<any> => {
    if (viteInstance) return Promise.resolve(viteInstance);
    if (!vitePromise) {
      vitePromise = import('vite')
        .then(({ createServer: createViteServer }) =>
          createViteServer({
            server: {
              middlewareMode: true,
              hmr: false,
              ws: false
            },
            appType: 'spa',
          })
        )
        .then((v) => {
          viteInstance = v;
          return v;
        })
        .catch((err) => {
          console.error('Vite initialization error:', err);
          vitePromise = null;
          throw err;
        });
    }
    return vitePromise;
  };

  const distDir = path.resolve(__dirname, 'dist');
  const distAssetsDir = path.resolve(distDir, 'assets');
  let lastKnownDistHtml = '';
  let lastKnownCssBuffer: Buffer | null = null;

  const refreshLastKnownCss = (): string | null => {
    try {
      if (!fs.existsSync(distAssetsDir)) return null;
      const files = fs
        .readdirSync(distAssetsDir)
        .filter((f) => f.endsWith('.css') && !f.endsWith('.gz'))
        .map((f) => {
          const full = path.join(distAssetsDir, f);
          const st = fs.statSync(full);
          return { full, mtimeMs: st.mtimeMs, size: st.size };
        })
        .filter((f) => f.size > 0)
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      if (files[0]?.full) {
        lastKnownCssBuffer = fs.readFileSync(files[0].full);
        return files[0].full;
      }
    } catch {
      // ignore transient build I/O errors
    }
    return null;
  };
  // Prime CSS snapshot on server start if dist/assets already exists
  refreshLastKnownCss();

  const hasBuiltDist = (): boolean => {
    const distHtml = path.resolve(distDir, 'index.html');
    return fs.existsSync(distHtml) && fs.existsSync(distAssetsDir);
  };

  const resolveStaleAssetFallback = (relAsset: string): string | null => {
    // Only fall back for CSS stylesheets (never JS chunks — serving a newer JS chunk
    // to an older page imports a second React runtime hash and crashes with React error #321).
    const m = /^([A-Za-z0-9_.-]+?)(?:-[A-Za-z0-9_-]{4,16})?\.(css)$/i.exec(relAsset);
    if (!m) return null;
    const prefix = `${m[1]}-`;
    const suffix = `.${m[2].toLowerCase()}`;
    try {
      if (fs.existsSync(distAssetsDir)) {
        const files = fs
          .readdirSync(distAssetsDir)
          .filter((f) => (f.startsWith(prefix) || f.startsWith('index-')) && f.toLowerCase().endsWith(suffix) && !f.endsWith('.gz'))
          .map((f) => {
            const full = path.join(distAssetsDir, f);
            const st = fs.statSync(full);
            return { full, mtimeMs: st.mtimeMs, size: st.size };
          })
          .filter((f) => f.size > 0)
          .sort((a, b) => b.mtimeMs - a.mtimeMs);
        if (files[0]?.full) {
          lastKnownCssBuffer = fs.readFileSync(files[0].full);
          return files[0].full;
        }
      }
    } catch {
      // ignore transient filesystem race during build
    }
    return refreshLastKnownCss();
  };

  const renderHtmlTemplate = async (req: express.Request, htmlContent: string): Promise<string> => {
    // Only invoke vite.transformIndexHtml when serving raw unbundled index.html that references /src/main.tsx
    if (process.env.NODE_ENV !== 'production' && htmlContent.includes('/src/main.tsx')) {
      const vite = await getOrStartVite().catch(() => null);
      if (vite && typeof vite.transformIndexHtml === 'function') {
        return await vite.transformIndexHtml(req.originalUrl, htmlContent);
      }
    }
    return htmlContent;
  };

  const getBaseHtmlTemplate = (): string => {
    const distHtml = path.resolve(distDir, 'index.html');
    if (hasBuiltDist()) {
      try {
        const content = fs.readFileSync(distHtml, 'utf8');
        if (content && content.length > 200) {
          lastKnownDistHtml = content;
          refreshLastKnownCss();
          return content;
        }
      } catch {
        // fall through to lastKnownDistHtml
      }
    }
    if (lastKnownDistHtml) {
      return lastKnownDistHtml;
    }
    return fs.readFileSync(path.resolve(__dirname, 'index.html'), 'utf8');
  };

  // Legacy short link compatibility: /p/:id and /product?id=... and /?p=... -> 301/302 to canonical /product/:slug
  app.get('/p/:id', async (req, res) => {
    await ensureSupabaseHydrated();
    const hit = resolveSharedProductFromGroups(shared.groups as any[], String(req.params.id || ''));
    if (hit) {
      return res.redirect(301, `/product/${encodeURIComponent(hit.canonicalSlug)}`);
    }
    return res.redirect(302, '/');
  });

  app.get('/product', async (req, res) => {
    await ensureSupabaseHydrated();
    const key = String(req.query.id || req.query.p || req.query.product || req.query.slug || '').trim();
    if (key) {
      const hit = resolveSharedProductFromGroups(shared.groups as any[], key);
      if (hit) {
        return res.redirect(301, `/product/${encodeURIComponent(hit.canonicalSlug)}`);
      }
    }
    return res.redirect(302, '/');
  });

  app.get('/', async (req, res, next) => {
    try {
      await ensureSupabaseHydrated();
      const legacyId = String(req.query.p || req.query.product || '').trim();
      if (legacyId) {
        const hit = resolveSharedProductFromGroups(shared.groups as any[], legacyId);
        if (hit) {
          return res.redirect(301, `/product/${encodeURIComponent(hit.canonicalSlug)}`);
        }
      }
      const baseHtml = getBaseHtmlTemplate();
      const origin = resolvePublicOrigin(req);
      const htmlWithSeo = injectHomepageSeoIntoHtml({
        templateHtml: baseHtml,
        origin,
        settings: shared.settings,
        groups: (shared.groups as any[]) || [],
        feedback: shared.feedback || []
      });
      const booted = injectBootDataIntoHtml(htmlWithSeo, req);
      const finalHtml = await renderHtmlTemplate(req, booted.html);
      res.status(200);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Vary', 'Cookie');
      res.setHeader('Cache-Control', booted.authenticated ? 'no-store' : 'no-cache');
      return res.send(finalHtml);
    } catch (err) {
      return next(err);
    }
  });

  // Server-rendered Category SEO & OpenGraph Route (/category/:slug)
  app.get('/category/:slug', async (req, res, next) => {
    try {
      if (req.path.length > 1 && req.path.endsWith('/')) {
        return res.redirect(301, req.path.slice(0, -1));
      }
      await ensureSupabaseHydrated();
      const slugParam = String(req.params.slug || '').trim();
      const categories = resolveCategories(shared.settings || {});
      const hit = findCategoryBySlug(categories, slugParam);
      if (hit && hit.needsRedirect) {
        return res.redirect(301, `/category/${encodeURIComponent(hit.canonicalSlug)}`);
      }
      const baseHtml = getBaseHtmlTemplate();
      let htmlWithMeta = baseHtml;
      if (hit) {
        const origin = resolvePublicOrigin(req);
        htmlWithMeta = injectCategorySeoIntoHtml({
          templateHtml: baseHtml,
          origin,
          category: hit.category,
          canonicalSlug: hit.canonicalSlug,
          groups: (shared.groups as any[]) || [],
          settings: shared.settings
        });
      } else {
        htmlWithMeta = injectNotFoundSeoIntoHtml({
          templateHtml: baseHtml,
          settings: shared.settings,
          title: `Category Not Found | ${String(shared.settings?.shopName || SHOP.shopName)}`
        });
      }
      const finalHtml = await renderHtmlTemplate(req, htmlWithMeta);
      res.status(hit ? 200 : 404);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      return res.send(finalHtml);
    } catch (err) {
      return next(err);
    }
  });

  // Server-rendered Product SEO & OpenGraph Route (/product/:slug)
  app.get('/product/:slug', async (req, res, next) => {
    try {
      if (req.path.length > 1 && req.path.endsWith('/')) {
        return res.redirect(301, req.path.slice(0, -1));
      }
      await ensureSupabaseHydrated();
      const slugParam = String(req.params.slug || '').trim();
      const hit = resolveSharedProductFromGroups(shared.groups as any[], slugParam);
      if (hit && hit.needsRedirect) {
        return res.redirect(301, `/product/${encodeURIComponent(hit.canonicalSlug)}`);
      }
      const baseHtml = getBaseHtmlTemplate();
      let htmlWithMeta = baseHtml;
      if (hit) {
        const origin = resolvePublicOrigin(req);
        const catId = itemCategoryId(hit.product as any, hit.group as any);
        const resolvedCats = resolveCategories(shared.settings || {});
        const catObj = resolvedCats.find((c) => c.id === catId && !c.hidden && !c.deleted);
        const ratingSummary = summarizeFeedback(shared.feedback || [], String(hit.product.id));
        const reviewList = publicReviews(shared.feedback || [], String(hit.product.id), undefined, 5).map((r) => ({
          author: r.name,
          rating: r.rating,
          comment: r.comment,
          createdAt: r.updatedAt || r.createdAt
        }));
        const allImages = collectAllPublicProductImageUrls({
          product: hit.product,
          canonicalSlug: hit.canonicalSlug,
          origin,
          settings: shared.settings,
          imgDir: IMG_DIR,
          publicDir: PUBLIC_ASSETS_ROOT,
          maxImages: 6
        });
        const meta = buildProductShareMeta({
          product: hit.product,
          group: hit.group,
          canonicalSlug: hit.canonicalSlug,
          settings: shared.settings,
          origin,
          imgDir: IMG_DIR,
          publicDir: PUBLIC_ASSETS_ROOT,
          categoryName: catObj?.name,
          categorySlug: catObj ? categorySlugFor(catObj) : undefined,
          additionalImages: allImages.slice(1),
          deliveryFee: deliveryFeeOf(shared.settings),
          ratingAvg: ratingSummary.count > 0 ? ratingSummary.avg : undefined,
          ratingCount: ratingSummary.count > 0 ? ratingSummary.count : undefined,
          reviews: reviewList,
          googleSiteVerification: resolveGoogleSiteVerification(shared.settings),
          bingSiteVerification: resolveBingSiteVerification()
        });
        htmlWithMeta = injectProductMetaIntoHtml(baseHtml, meta);
      } else {
        htmlWithMeta = injectNotFoundSeoIntoHtml({
          templateHtml: baseHtml,
          settings: shared.settings,
          title: `Product Not Found | ${String(shared.settings?.shopName || SHOP.shopName)}`
        });
      }
      const finalHtml = await renderHtmlTemplate(req, htmlWithMeta);
      res.status(hit ? 200 : 404);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      return res.send(finalHtml);
    } catch (err) {
      return next(err);
    }
  });

  app.get('/sw.js', (_req, res) => {
    const swDir = process.env.NODE_ENV !== 'production' ? path.resolve(__dirname, 'public') : distDir;
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    return res.sendFile(path.join(swDir, 'sw.js'));
  });

  app.get('/favicon.ico', (_req, res) => {
    const iconDir = process.env.NODE_ENV !== 'production' ? path.resolve(__dirname, 'public') : distDir;
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.sendFile(path.join(iconDir, 'favicon.ico'));
  });

  app.get('/brand-favicon.ico', (_req, res) => {
    const iconDir = process.env.NODE_ENV !== 'production' ? path.resolve(__dirname, 'public') : distDir;
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.sendFile(path.join(iconDir, 'brand-favicon.ico'));
  });

  app.get('/manifest.webmanifest', (_req, res) => {
    const manDir = process.env.NODE_ENV !== 'production' ? path.resolve(__dirname, 'public') : distDir;
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.sendFile(path.join(manDir, 'manifest.webmanifest'));
  });

  // Stream /guide/*.mp4 in <=2 MiB HTTP 206 chunks when browsers request open-ended ranges (Range: bytes=0-),
  // ensuring instant mobile playback startup, smooth seeking, and full compatibility with Cloud Run's 32 MiB proxy limit.
  const createGuideVideoRangeMiddleware = (guideDir: string): express.RequestHandler => (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const rel = req.path.replace(/^\/+/, '');
    if (!rel || !/\.mp4$/i.test(rel) || rel.includes('..') || rel.includes('\\')) return next();
    const candidate = path.resolve(guideDir, rel);
    if (!candidate.startsWith(guideDir + path.sep)) return next();
    let stat: fs.Stats;
    try {
      stat = fs.statSync(candidate);
      if (!stat.isFile()) return next();
    } catch {
      return next();
    }
    const rangeHeader = req.headers.range;
    if (!rangeHeader || !rangeHeader.startsWith('bytes=')) return next();

    const fileSize = stat.size;
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) return next();

    const MAX_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MiB per chunk
    let start = match[1] ? Number.parseInt(match[1], 10) : 0;
    let end = match[2] ? Number.parseInt(match[2], 10) : Math.min(fileSize - 1, start + MAX_CHUNK_BYTES - 1);
    if (!match[1] && match[2]) {
      const suffixLen = Number.parseInt(match[2], 10);
      start = Math.max(0, fileSize - suffixLen);
      end = fileSize - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= fileSize || end < start) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`);
      return res.end();
    }
    end = Math.min(end, fileSize - 1, start + MAX_CHUNK_BYTES - 1);
    const chunkSize = end - start + 1;

    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(chunkSize));
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    if (req.method === 'HEAD') return res.end();

    const stream = fs.createReadStream(candidate, { start, end });
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    req.on('close', () => {
      if (!stream.destroyed) stream.destroy();
    });
    stream.pipe(res);
  };

  if (process.env.NODE_ENV !== 'production') {
    const publicDir = path.resolve(__dirname, 'public');
    app.use(staticGzip(distDir));
    app.use('/assets', express.static(path.join(publicDir, 'assets'), { maxAge: '1d', immutable: false }));
    app.use('/assets', express.static(distAssetsDir, { maxAge: '1y', immutable: true }));
    app.use('/guide', createGuideVideoRangeMiddleware(path.join(publicDir, 'guide')));
    app.use('/guide', express.static(path.join(publicDir, 'guide'), { maxAge: '1d', immutable: false }));
    app.get('/theme-init.js', (_req, res) => res.sendFile(path.join(publicDir, 'theme-init.js'), { maxAge: '1d' }));
    app.use(express.static(distDir, { maxAge: '1h', index: false }));

    const isViteDevPath = (p: string): boolean =>
      p.startsWith('/src/') || p.startsWith('/@') || p.startsWith('/node_modules/');

    const vite = {
      middlewares: (req: express.Request, res: express.Response, next: express.NextFunction) => {
        if ((req.method === 'GET' || req.method === 'HEAD') && req.path.startsWith('/assets/')) {
          const relAsset = req.path.slice('/assets/'.length);
          const candidate = path.resolve(distAssetsDir, relAsset);
          if (candidate.startsWith(distAssetsDir + path.sep) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return res.sendFile(candidate);
          }
          const fallback = resolveStaleAssetFallback(relAsset);
          if (fallback) {
            res.setHeader('Cache-Control', 'no-store');
            return res.sendFile(fallback);
          }
          if (/\.css$/i.test(relAsset) && lastKnownCssBuffer) {
            res.setHeader('Content-Type', 'text/css; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            return res.status(200).send(lastKnownCssBuffer);
          }
          // Missing hashed JS/CSS bundle must return 404 (not SPA HTML fallback) so lazyRetry reloads cleanly
          if (/\.(?:js|mjs|css|map)$/i.test(relAsset)) {
            return res.status(404).set('Cache-Control', 'no-store').end();
          }
        }
        // Only boot Vite dev server on demand when dist/ is missing or a raw Vite dev module path is requested.
        // Keeping Vite lazy eliminates heavy CPU/RAM spikes on server boot when dist/ is already built.
        if (hasBuiltDist() && !isViteDevPath(req.path)) {
          if (req.method !== 'GET' && req.method !== 'HEAD') return next();
          if (req.path.startsWith('/api/')) return next();
          const baseHtml = getBaseHtmlTemplate();
          const notFoundHtml = injectNotFoundSeoIntoHtml({
            templateHtml: baseHtml,
            settings: shared.settings
          });
          res.status(404).setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          return res.send(notFoundHtml);
        }
        if (viteInstance) return viteInstance.middlewares(req, res, next);
        return getOrStartVite().then((v) => v.middlewares(req, res, next)).catch(next);
      }
    };
    app.use(vite.middlewares);
  } else {
    app.use('/guide', createGuideVideoRangeMiddleware(path.join(distDir, 'guide')));
    app.use(staticGzip(distDir));
    app.use(express.static(distDir, { maxAge: '1h' }));
    app.use('/assets', (req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const relAsset = req.path.replace(/^\/+/, '');
      const fallback = resolveStaleAssetFallback(relAsset);
      if (fallback) {
        res.setHeader('Cache-Control', 'no-store');
        return res.sendFile(fallback);
      }
      if (/\.css$/i.test(relAsset) && lastKnownCssBuffer) {
        res.setHeader('Content-Type', 'text/css; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).send(lastKnownCssBuffer);
      }
      return res.status(404).set('Cache-Control', 'no-store').end();
    });
    app.get('/{*splat}', async (req, res, next) => {
      try {
        await ensureSupabaseHydrated();
        const baseHtml = getBaseHtmlTemplate();
        const pathname = String(req.path || '/');
        if (pathname === '/' || pathname === '/index.html') {
          const origin = resolvePublicOrigin(req);
          const html = injectHomepageSeoIntoHtml({
            templateHtml: baseHtml,
            origin,
            settings: shared.settings,
            groups: (shared.groups as any[]) || [],
            feedback: shared.feedback || []
          });
          const booted = injectBootDataIntoHtml(html, req);
          res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Vary', 'Cookie');
          res.setHeader('Cache-Control', booted.authenticated ? 'no-store' : 'no-cache');
          return res.send(booted.html);
        }
        // Return genuine HTTP 404 + noindex for unknown paths to prevent Google Search Console soft-404s
        const notFoundHtml = injectNotFoundSeoIntoHtml({
          templateHtml: baseHtml,
          settings: shared.settings
        });
        res.status(404).setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        return res.send(notFoundHtml);
      } catch (err) {
        return next(err);
      }
    });
  }

  // Safe production error handler: registered after all API + HTML routes so errors never leak stack traces
  app.use(opsErrorHandler);

  // Listen immediately (dual-stack :: accepts both IPv4 127.0.0.1/0.0.0.0 and IPv6 ::1)
  // before Vite finishes warming so pre-warm probes to http://localhost:3000/ never hit ECONNREFUSED.
  const server = app.listen(port, () => {
    resetLagWindow();
    console.log(`> Server ready on port ${port}`);
    setTimeout(() => {
      void startSupabaseInit().finally(() => {
        void warmCatalogThumbnails().catch(() => {});
        // Automated non-destructive restore drill after boot hydration (never touches live data)
        void runSupabaseBackupDrill(shared, {
          includeCloudParity: false,
          persistReportDir: DATA_DIR
        }).catch((err) => console.warn('[backup-drill] startup drill warning:', err?.message || err));
      });
    }, 300).unref();
    setTimeout(() => {
      void warmCatalogThumbnails().catch(() => {});
    }, 1500).unref();
    // Periodic daily restore + Supabase parity verification drill
    setInterval(() => {
      void runSupabaseBackupDrill(shared, {
        includeCloudParity: true,
        persistReportDir: DATA_DIR
      }).catch((err) => console.warn('[backup-drill] scheduled drill warning:', err?.message || err));
    }, 24 * 60 * 60 * 1000).unref();
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  server.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`> Port ${port} is already in use by an active instance.`);
    } else {
      console.error('Server listen error:', err);
    }
  });

  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true; // immediately flips /health, /healthz, /api/health to HTTP 503 draining
    // write anything still waiting (the 0.3s save timer) before the process ends
    flushShared();
    persistSessionsSync();
    persistReplacedSync();
    persistBlacklistedTokensSync();
    try { emailQueue?.flush?.(); } catch { /* ignore */ }
    try { (integrationRouter as any)?.flushAudit?.(); } catch { /* ignore */ }
    volatileState.save();
    bootGuard.markClean(); // a planned stop: the next start is a normal one, not a crash
    try { durableRef?.stop?.(); } catch { /* ignore */ }
    shutdownBcryptPool();
    closeAllSseClients();
    if (viteInstance && typeof viteInstance.close === 'function') {
      viteInstance.close().catch(() => {});
    }

    const withDeadline = <T,>(p: Promise<T>, ms: number): Promise<T | null> =>
      Promise.race([
        p.catch(() => null),
        new Promise<null>((resolve) => {
          const t = setTimeout(() => resolve(null), ms);
          t.unref?.();
        })
      ]);

    const serverClosed = new Promise<void>((resolve) => {
      try {
        server.close(() => resolve());
      } catch {
        resolve();
      }
      try { (server as any).closeIdleConnections?.(); } catch { /* ignore */ }
    });

    const hardExit = setTimeout(() => {
      try { (server as any).closeAllConnections?.(); } catch { /* ignore */ }
      process.exit(0);
    }, 4000);
    hardExit.unref?.();

    const cloudMirrorPush =
      typeof durableRef?.pushNow === 'function'
        ? withDeadline(durableRef.pushNow('graceful-shutdown'), 2500)
        : Promise.resolve(null);

    void Promise.allSettled([
      withDeadline(serverClosed, 2500),
      withDeadline(flushPendingImageUploads(2500), 2500),
      withDeadline(flushSupabaseWriteQueue(2500), 2500),
      cloudMirrorPush
    ]).finally(() => {
      clearTimeout(hardExit);
      try { (server as any).closeAllConnections?.(); } catch { /* ignore */ }
      process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  process.on('SIGHUP', shutdown);   // hosts that restart with these signals are also planned stops, not crashes
  process.on('SIGUSR2', shutdown);
}

function startSupabaseInit(): Promise<void> {
  if (supabaseHydratePromise) return supabaseHydratePromise;
  supabaseHydratePromise = (async () => {
    const sbCfg = getSupabaseConfigStatus();
    if (!sbCfg.configured && (!sbCfg.accessTokenPresent || isSupabaseAccessTokenInvalid())) {
      supabaseHydratedDone = true;
      return;
    }
    try {
      await runStage2BootstrapOnBoot({ dataDir: DATA_DIR });
    } catch (e: any) {
      console.warn('[supabase] stage 2 boot check notice:', e?.message || e);
    }
    if (!isSupabaseConfigured() || isSupabaseAuthInvalid() || isSupabaseSchemaPending()) {
      supabaseHydratedDone = true;
      return;
    }
    try {
      const localSvBefore = Number(shared.sv) || 0;
      const localGvBefore = Number(shared.gv) || 0;
      const hyd = await hydrateAllFromSupabase();
      if (hyd.shared) {
        const remoteGv = Number(hyd.shared.gv) || 0;
        const remoteSv = Number(hyd.shared.sv) || 0;
        const ownerEditedGroupsDuringBoot = (Number(shared.gv) || 0) > localGvBefore;
        const ownerEditedSettingsDuringBoot = (Number(shared.sv) || 0) > localSvBefore;

        // Owner catalog modifications are primary: never overwrite newer local or in-flight owner edits with older cloud data
        if (
          !ownerEditedGroupsDuringBoot &&
          Array.isArray(hyd.shared.groups) &&
          (remoteGv > localGvBefore || !Array.isArray(shared.groups) || shared.groups.length === 0)
        ) {
          if (hyd.shared.groups.length > 0 || !Array.isArray(shared.groups) || shared.groups.length === 0) {
            shared.groups = hyd.shared.groups;
          }
        } else if ((ownerEditedGroupsDuringBoot || localGvBefore > remoteGv) && Array.isArray(shared.groups)) {
          const groupsSnap = shared.groups;
          const gvSnap = Number(shared.gv) || 0;
          enqueueSupabaseWrite('catalog_sync', () => syncCatalogToSupabase(groupsSnap, gvSnap), { label: 'pushNewerLocalCatalog' });
        }

        const localResetAt = String(shared.settings?.salesResetAt || '');
        const remoteResetAt = String(hyd.shared.settings?.salesResetAt || '');
        const localResetMs = localResetAt ? Date.parse(localResetAt) : 0;
        const remoteResetMs = remoteResetAt ? Date.parse(remoteResetAt) : 0;
        const effectiveResetAt =
          Number.isFinite(localResetMs) && localResetMs >= (Number.isFinite(remoteResetMs) ? remoteResetMs : 0) && localResetAt
            ? localResetAt
            : remoteResetAt || localResetAt || undefined;

        // Owner settings modifications are primary:
        // - If owner edited settings while boot hydration was running, or local sv > remote sv, keep local settings and push to cloud.
        // - If remote sv > local sv (fresh container / newer cloud state), hydrate from remote.
        // - If remote sv === local sv and both exist, preserve local non-empty owner values so blank remote fields never wipe local data.
        if (hyd.shared.settings && typeof hyd.shared.settings === 'object') {
          if (ownerEditedSettingsDuringBoot || localSvBefore > remoteSv) {
            if (effectiveResetAt && shared.settings) shared.settings.salesResetAt = effectiveResetAt;
            enqueueSupabaseWrite('settings_versions', () => saveSettingsAndVersionsToSupabase(shared), { label: 'pushNewerLocalSettings' });
          } else if (remoteSv > localSvBefore || localSvBefore === 0 || !shared.settings) {
            shared.settings = {
              ...(shared.settings || {}),
              ...hyd.shared.settings,
              ...(effectiveResetAt ? { salesResetAt: effectiveResetAt } : {})
            };
          } else {
            const merged: any = { ...hyd.shared.settings, ...(shared.settings || {}) };
            for (const [k, v] of Object.entries(hyd.shared.settings)) {
              const cur = merged[k];
              if ((cur === undefined || cur === null || cur === '') && v !== undefined && v !== null && v !== '') {
                merged[k] = v;
              }
            }
            if (effectiveResetAt) merged.salesResetAt = effectiveResetAt;
            shared.settings = merged;
          }
        }
        if (Array.isArray(hyd.shared.orders) && (hyd.shared.orders.length > 0 || shared.orders.length === 0)) {
          shared.orders = hyd.shared.orders;
        }
        if (Array.isArray(hyd.shared.customers) && (hyd.shared.customers.length > 0 || shared.customers.length === 0)) {
          const localPrefsByNum = new Map<string, any>();
          for (const existingCust of shared.customers || []) {
            if (existingCust?.customerNumber && existingCust.preferences) {
              localPrefsByNum.set(String(existingCust.customerNumber), existingCust.preferences);
            }
          }
          shared.customers = hyd.shared.customers.map((c: any) => {
            if (c?.customerNumber && !c.preferences && localPrefsByNum.has(String(c.customerNumber))) {
              return { ...c, preferences: localPrefsByNum.get(String(c.customerNumber)) };
            }
            return c;
          });
        }
        if (Array.isArray(hyd.shared.messages) && (hyd.shared.messages.length > 0 || shared.messages.length === 0)) {
          shared.messages = hyd.shared.messages;
        }
        if (Array.isArray(hyd.shared.directChats) && (hyd.shared.directChats.length > 0 || !shared.directChats?.length)) {
          shared.directChats = hyd.shared.directChats;
        }
        if (Array.isArray(hyd.shared.salesLedger) && (hyd.shared.salesLedger.length > 0 || shared.salesLedger.length === 0)) {
          shared.salesLedger = hyd.shared.salesLedger;
        }
        pruneSalesLedgerBeforeReset(shared.salesLedger, effectiveResetAt);
        if (Array.isArray(hyd.shared.feedback) && (hyd.shared.feedback.length > 0 || shared.feedback.length === 0)) {
          shared.feedback = hyd.shared.feedback;
        }
        if (Array.isArray(hyd.shared.reports) && (hyd.shared.reports.length > 0 || shared.reports.length === 0)) {
          shared.reports = hyd.shared.reports;
        }
        if (Array.isArray(hyd.shared.blacklistedPhones) && (hyd.shared.blacklistedPhones.length > 0 || !shared.blacklistedPhones?.length)) {
          shared.blacklistedPhones = hyd.shared.blacklistedPhones;
        }
        if (Array.isArray(hyd.shared.blacklistedEmails) && (hyd.shared.blacklistedEmails.length > 0 || !shared.blacklistedEmails?.length)) {
          shared.blacklistedEmails = hyd.shared.blacklistedEmails;
        }
        if (Array.isArray(hyd.shared.promos) && (hyd.shared.promos.length > 0 || shared.promos.length === 0)) {
          shared.promos = hyd.shared.promos;
        }
        shared.gv = Math.max(Number(shared.gv) || 0, remoteGv);
        shared.sv = Math.max(Number(shared.sv) || 0, remoteSv);
        shared.ov = Math.max(Number(shared.ov) || 0, Number(hyd.shared.ov) || 0);
        shared.mv = Math.max(Number(shared.mv) || 0, Number(hyd.shared.mv) || 0);
        shared.cv = Math.max(Number(shared.cv) || 0, Number(hyd.shared.cv) || 0);
        shared.pv = Math.max(Number(shared.pv) || 0, Number(hyd.shared.pv) || 0);
      }
      if (hyd.credentials) {
        const h = credentialStore.hydrate(hyd.credentials as Partial<StoreCredentials>);
        credentials = h.cred;
        if (shared.settings) {
          if (credentials.ownerId) shared.settings.ownerId = credentials.ownerId;
          if (credentials.ownerPasswordHash) shared.settings.ownerPasswordHash = credentials.ownerPasswordHash;
          if (credentials.serviceId) shared.settings.serviceId = credentials.serviceId;
          if (credentials.servicePasskeyHash) shared.settings.servicePasskeyHash = credentials.servicePasskeyHash;
          const chosen = pickRecoveryEmail(credentials.recoveryEmail, shared.settings.recoveryEmail, shared.settings.email);
          if (chosen) shared.settings.recoveryEmail = chosen;
          if (!shared.settings.email && chosen) shared.settings.email = chosen;
          if (credentials.recoveryPhone) shared.settings.recoveryPhone = credentials.recoveryPhone;
          shared.settings.isOwnerConfigured = true;
        }
        const remoteMissingMail = Boolean(credentials.mailUser && credentials.mailAppPassword) && !hyd.credentials.mailAppPassword;
        if (h.envChanged || remoteMissingMail) {
          await saveCredentialsToSupabase(credentials).catch(() => {});
        }
      }
      if (Array.isArray(hyd.sessions)) {
        for (const s of hyd.sessions) {
          if (s?.token && Number(s.expiresAt) > Date.now() && !sessions.has(s.token)) {
            sessions.set(s.token, s);
          }
        }
      }
      if (Array.isArray(hyd.replacedTokens)) {
        for (const [t, at] of hyd.replacedTokens) {
          if (t && !replacedTokens.has(t)) replacedTokens.set(String(t), Number(at) || Date.now());
        }
      }
      if (Array.isArray(hyd.blacklistedTokens)) {
        for (const [t, info] of hyd.blacklistedTokens) {
          if (t && !blacklistedTokenInfo.has(t)) {
            blacklistedTokenInfo.set(String(t), { at: Number(info?.at) || Date.now(), reason: String(info?.reason || '') });
          }
        }
      }
      if (hyd.volatileParts) volatileState.hydrateParts(hyd.volatileParts);
      if (hyd.knownDevices) knownDevices.hydrate(hyd.knownDevices);
      if (Array.isArray(hyd.driverKeys) && (hyd.driverKeys.length > 0 || hyd.specialState?.driverSecretHex)) {
        hydrateDriverStores(hyd.driverKeys, hyd.specialState?.driverSecretHex);
      }
      if (Array.isArray(hyd.integrationTokens) && hyd.integrationTokens.length > 0) {
        (integrationRouter as any).hydrateTokens?.(hyd.integrationTokens);
      }
      integrationHydrator?.(hyd);
      if (Array.isArray(hyd.trashItems)) trash.hydrate(hyd.trashItems);
      if (hyd.emailQueue) emailQueue.hydrate(hyd.emailQueue as any);
      if (hyd.pushStore) hydratePushFromSupabase(hyd.pushStore, hyd.vapidKeys, shared.settings?.email);
      if (Array.isArray(hyd.chatReplyEntries) && hyd.chatReplyEntries.length > 0) {
        replyCache.hydrate(hyd.chatReplyEntries);
      }
      if (Array.isArray(hyd.customerProfilePhotos)) {
        for (const cp of hyd.customerProfilePhotos) {
          if (cp?.customerNumber && Number(cp.version) > 0) {
            supabaseProfilePhotoVersions.set(String(cp.customerNumber), Number(cp.version));
          }
        }
      }
      invalidateCustomerIndex();
      flushShared();
      broadcastRealtimeSync({ gv: shared.gv, sv: shared.sv, ov: shared.ov, mv: shared.mv, cv: shared.cv, type: 'sync' });
      console.log(`[supabase] Hydrated state (groups=${(shared.groups || []).length}, orders=${shared.orders.length}, customers=${shared.customers.length})`);
    } catch (e: any) {
      const msg = String(e?.message || e || '');
      if (isSupabaseAuthError(msg)) {
        markSupabaseAuthInvalid(msg);
        cancelPendingSupabaseWritesOnAuthFailure();
        console.log('[supabase] remote credentials were not accepted during hydration — local store fallback is active.');
      } else {
        console.warn('[supabase] Hydration notice (continuing with local store):', msg);
      }
    } finally {
      supabaseHydratedDone = true;
    }
  })();
  return supabaseHydratePromise;
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
