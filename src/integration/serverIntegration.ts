/**
 * Server-Side Integration Router for Website Discovery & Native Android Replication.
 * Exposes all authorized discovery endpoints, OpenAPI schema, token management, and audit logging.
 */

import { SHOP } from '../shopConfig';
import express, { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SYSTEM_FEATURE_REGISTRY } from './registry';
import { SYSTEM_PAGES } from './pages';
import { SYSTEM_COMPONENTS } from './components';
import { SYSTEM_WORKFLOWS } from './workflows';
import { SYSTEM_SCHEMAS } from './schema';
import { SYSTEM_DESIGN_TOKENS } from './designTokens';
import { OPENAPI_SPEC } from './openapi';
import { scanLive, type LiveScan } from './liveScan';
import { ACTIONS } from '../ops/permissions';
import { syncIntegrationTokensInSupabase } from '../db/supabaseRepo.ts';
import {
  IntegrationManifest,
  CompletenessReport,
  IntegrationToken,
  IntegrationAuditLog
} from './types';

export interface IntegrationServerDeps {
  dataDir: string;
  getSessions: () => Map<string, any>;
  getShared: () => any;
  appVersion?: string;
  /** project folder to read for the live scan (default: the folder the server runs in) */
  rootDir?: string;
  /** things only the running server knows (the repair agents), added to the live report */
  getLive?: () => { repairAgents?: Array<{ id?: string; name: string; job?: string; canFix?: boolean }> } | null;
}

/** a restored key file is read again by every integration router of this server */
const liveRouters = new Set<() => void>();
export const reloadIntegrationTokens = () => liveRouters.forEach((f) => f());

export function createIntegrationRouter(deps: IntegrationServerDeps): express.Router {
  const router = express.Router();
  const tokensFile = path.join(deps.dataDir, 'integration_tokens.json');
  const auditFile = path.join(deps.dataDir, 'integration_audit.json');

  // Load or initialize integration tokens
  let tokens: IntegrationToken[] = [];
  const loadTokens = () => {
    try {
      if (fs.existsSync(tokensFile)) {
        tokens = JSON.parse(fs.readFileSync(tokensFile, 'utf8'));
      }
    } catch {
      tokens = [];
    }
  };
  const safeHashEqual = (a: string, b: string): boolean => {
    const ba = Buffer.from(String(a || ''), 'utf8');
    const bb = Buffer.from(String(b || ''), 'utf8');
    return ba.length > 0 && ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
  };
  const writeTokensDisk = () => {
    try {
      fs.mkdirSync(path.dirname(tokensFile), { recursive: true });
      fs.writeFileSync(tokensFile + '.tmp', JSON.stringify(tokens, null, 2), { mode: 0o600 });
      fs.renameSync(tokensFile + '.tmp', tokensFile);
      try { fs.chmodSync(tokensFile, 0o600); } catch { /* best effort */ }
    } catch (e) {
      console.warn('[integration] failed to save tokens:', e);
    }
  };
  const saveTokens = () => {
    writeTokensDisk();
    void syncIntegrationTokensInSupabase(tokens).catch(() => { /* best effort */ });
  };
  liveRouters.add(loadTokens);
  loadTokens();

  // Load or initialize audit log (keeps last 500 queries)
  let auditLogs: IntegrationAuditLog[] = [];
  const loadAudit = () => {
    try {
      if (fs.existsSync(auditFile)) {
        auditLogs = JSON.parse(fs.readFileSync(auditFile, 'utf8'));
      }
    } catch {
      auditLogs = [];
    }
  };
  let auditWriteTimer: NodeJS.Timeout | null = null;
  let auditDirty = false;
  const flushAuditSync = () => {
    if (auditWriteTimer) {
      clearTimeout(auditWriteTimer);
      auditWriteTimer = null;
    }
    if (!auditDirty) return;
    auditDirty = false;
    try {
      fs.mkdirSync(path.dirname(auditFile), { recursive: true });
      fs.writeFileSync(auditFile + '.tmp', JSON.stringify(auditLogs.slice(-500), null, 2));
      fs.renameSync(auditFile + '.tmp', auditFile);
    } catch (e) {
      console.warn('[integration] failed to save audit log:', e);
    }
  };
  const saveAudit = () => {
    auditDirty = true;
    if (auditWriteTimer) return;
    auditWriteTimer = setTimeout(() => {
      auditWriteTimer = null;
      flushAuditSync();
    }, 2000);
    auditWriteTimer.unref?.();
  };
  loadAudit();

  const recordAudit = (req: Request, statusCode: number, authMethod: IntegrationAuditLog['authMethod'], role?: string) => {
    const log: IntegrationAuditLog = {
      id: 'aud-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex'),
      timestamp: new Date().toISOString(),
      clientIp: req.ip || req.socket.remoteAddress || 'unknown',
      endpoint: req.originalUrl || req.path,
      method: req.method as any,
      authMethod,
      principalRole: role,
      statusCode,
      userAgent: req.header('user-agent') || 'unknown'
    };
    auditLogs.push(log);
    if (auditLogs.length > 500) auditLogs = auditLogs.slice(-500);
    if (req.method !== 'GET') {
      auditDirty = true;
      flushAuditSync();
    } else {
      saveAudit();
    }
  };

  // Throttle unauthenticated 401/403 audit writes so anonymous scanners cannot evict authenticated API key history
  const anonAuditThrottle = new Map<string, number>();
  const recordAnonymousFailureAudit = (req: Request, statusCode: number) => {
    const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const now = Date.now();
    const prev = anonAuditThrottle.get(ip) || 0;
    if (now - prev < 60_000) return;
    if (anonAuditThrottle.size > 2000) {
      for (const [k, ts] of anonAuditThrottle) if (now - ts >= 60_000) anonAuditThrottle.delete(k);
    }
    anonAuditThrottle.set(ip, now);
    recordAudit(req, statusCode, 'anonymous');
  };

  /**
   * Authentication Middleware for Integration Endpoints.
   * Accepts:
   * 1. Session Bearer token from /api/auth/login (Owner or Service role)
   * 2. np_session HTTP-only cookie
   * 3. X-Integration-Key or Bearer <int_key> issued specifically for Android client
   */
  const authenticateIntegration = (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.header('authorization');
    const customKeyHeader = req.header('x-integration-key');
    let rawToken = customKeyHeader;

    if (!rawToken && authHeader) {
      if (authHeader.toLowerCase().startsWith('bearer ')) {
        rawToken = authHeader.slice(7).trim();
      }
    }

    if (!rawToken && req.cookies?.np_session) {
      rawToken = req.cookies.np_session;
    }

    if (!rawToken) {
      recordAnonymousFailureAudit(req, 401);
      return res.status(401).json({
        ok: false,
        error: 'Authentication required for website discovery.',
        message: 'Provide an authorized Owner/Manager session token or an X-Integration-Key header.',
        help: {
          authMethods: [
            'Authorization: Bearer <session_token>',
            'X-Integration-Key: <api_key>',
            'Cookie: np_session=<session_token>'
          ],
          loginEndpoint: '/api/auth/login'
        }
      });
    }

    // 1. Check against dedicated Integration API keys
    const hashed = crypto.createHash('sha256').update(rawToken).digest('hex');
    const matchingKey = tokens.find((t) => safeHashEqual(t.keyHash, hashed) && !t.revokedAt && !(t.expiresAt && Date.parse(t.expiresAt) < Date.now()));
    if (matchingKey) {
      const nowMs = Date.now();
      const prevUsedMs = matchingKey.lastUsedAt ? Date.parse(matchingKey.lastUsedAt) : 0;
      if (!prevUsedMs || nowMs - prevUsedMs >= 60_000) {
        matchingKey.lastUsedAt = new Date(nowMs).toISOString();
        saveTokens();
      }
      (req as any).integrationAuth = {
        type: 'api_key',
        role: matchingKey.role,
        keyName: matchingKey.name
      };
      recordAudit(req, 200, 'api_key', matchingKey.role);
      return next();
    }

    // 2. Check against active server session store
    const sessionMap = deps.getSessions();
    const session = sessionMap.get(rawToken);
    if (session && session.expiresAt > Date.now()) {
      if (session.role !== 'owner' && session.role !== 'service') {
        recordAudit(req, 403, 'session_bearer', session.role);
        return res.status(403).json({
          ok: false,
          error: 'Owner or Manager access required for integration endpoints.'
        });
      }
      (req as any).integrationAuth = {
        type: 'session',
        role: session.role,
        userId: session.id
      };
      recordAudit(req, 200, 'session_bearer', session.role);
      return next();
    }

    recordAnonymousFailureAudit(req, 403);
    return res.status(403).json({
      ok: false,
      error: 'Invalid or revoked integration credentials.'
    });
  };

  // The live scan: reads the real code every time it is asked (cheap, cached until a file changes), so new endpoints,
  // screens and settings appear here by themselves. The written descriptions are only the "explained" part.
  const live = (): LiveScan => {
    const sh = deps.getShared() || {};
    return scanLive({
      rootDir: deps.rootDir,
      documentedRoutes: SYSTEM_FEATURE_REGISTRY.flatMap((f) => f.apiMappings),
      documentedComponents: SYSTEM_COMPONENTS,
      data: { customers: sh.customers, orders: sh.orders, groups: sh.groups, settings: sh.settings }
    });
  };
  const opsLive = () => { try { return deps.getLive?.() || null; } catch { return null; } };

  // Helper to compute manifest checksum (written descriptions + everything the live scan finds)
  const computeChecksum = () => {
    const payload = JSON.stringify({
      features: SYSTEM_FEATURE_REGISTRY,
      pages: SYSTEM_PAGES,
      components: SYSTEM_COMPONENTS,
      workflows: SYSTEM_WORKFLOWS,
      schemas: SYSTEM_SCHEMAS,
      live: live().fingerprint,
      agents: (opsLive()?.repairAgents || []).map((a) => a.name)
    });
    return crypto.createHash('sha256').update(payload).digest('hex');
  };

  // ───────────────────────────────────────────────────────
  // LIVE SCAN: GET /api/v1/integration/live  (everything found in the real code, right now)
  // ───────────────────────────────────────────────────────
  router.get('/live', authenticateIntegration, (_req: Request, res: Response) => {
    const lv = live();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      autoUpdates: true,
      how: 'Read from the running code on every request. Add an endpoint, a screen or a setting and it appears here without anyone editing a list.',
      ...lv,
      repairAgents: opsLive()?.repairAgents || []
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 1. COMPLETE DISCOVERY MANIFEST: GET /api/v1/integration/manifest
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/manifest', authenticateIntegration, (req: Request, res: Response) => {
    const shared = deps.getShared();
    const settings = shared.settings || {};
    const checksum = computeChecksum();
    const lv = live();
    const agents = opsLive()?.repairAgents || [];

    const manifest: IntegrationManifest & { live?: any; dataVersion?: number } = {
      manifestVersion: '2.0.0',
      generatedAt: new Date().toISOString(),
      checksum,
      website: {
        name: settings.shopName || SHOP.integrationName,
        version: deps.appVersion || '2.0.0',
        description: 'Complete e-commerce & boutique management application with self-healing ops and AI assistant.',
        baseUrl: `${req.protocol}://${req.get('host')}`,
        environment: process.env.NODE_ENV || 'production'
      },
      hubs: [
        {
          id: 'customer_store',
          name: 'Customer Boutique Shop',
          description: 'Catalog browsing, voice search, swipe category navigation, AI Shopping assistant, order confirmation.',
          entryRoute: '/store',
          requiredRole: 'customer'
        },
        {
          id: 'owner_hub',
          name: 'Owner Hub & Catalog Management',
          description: 'Inventory CRUD, pricing, discounts, staged changes live publishing, store customizer, backups.',
          entryRoute: '/owner',
          requiredRole: 'owner'
        },
        {
          id: 'manager_hub',
          name: 'Delivery Manager Hub',
          description: 'Full fulfillment pipeline (Pending → Accepted/Packing → Out for Delivery → Completed, plus Rejected/Cancelled/Returned), driver PIN accounts, live GPS tracking, delivery proofs, notes/messages, stock holds, and AI product helpers.',
          entryRoute: '/service',
          requiredRole: 'service'
        },
        {
          id: 'operations_center',
          name: 'Operations Center & Self-Healing Hub',
          description: `Operations Center with four tabs (Overview, Agents, Backups, Health), ${agents.length || 'several'} repair agents, the Head Agent (Fix everything + nightly run), live event stream, Gmail connect and recycle bin recovery.`,
          entryRoute: '/ops',
          requiredRole: 'owner'
        }
      ],
      pagesCount: SYSTEM_PAGES.length,
      featuresCount: SYSTEM_FEATURE_REGISTRY.length,
      componentsCount: SYSTEM_COMPONENTS.length,
      workflowsCount: SYSTEM_WORKFLOWS.length,
      apiOperationsCount: lv.stats.routes,
      assetsCount: SYSTEM_DESIGN_TOKENS.iconCatalog.length + SYSTEM_DESIGN_TOKENS.themePresets.length,
      permissionsCount: Object.keys(ACTIONS).length,
      endpoints: {
        manifest: '/api/v1/integration/manifest',
        pages: '/api/v1/integration/pages',
        features: '/api/v1/integration/features',
        components: '/api/v1/integration/components',
        workflows: '/api/v1/integration/workflows',
        permissions: '/api/v1/integration/permissions',
        assets: '/api/v1/integration/assets',
        schema: '/api/v1/integration/schema',
        openapi: '/api/v1/openapi.json',
        completeness: '/api/v1/integration/completeness',
        diff: '/api/v1/integration/diff',
        live: '/api/v1/integration/live'
      },
      dataVersion: Number(deps.getShared()?.sv || 0),
      live: { scannedAt: lv.scannedAt, lastCodeChangeAt: lv.lastCodeChangeAt, ...lv.stats, repairAgents: agents.length }
    };

    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Discovery-Checksum', checksum);
    res.json({ ok: true, manifest });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 2. DISCOVERED PAGES & ROUTES: GET /api/v1/integration/pages
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/pages', authenticateIntegration, (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      count: SYSTEM_PAGES.length,
      pages: SYSTEM_PAGES
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 3. FEATURE REGISTRY: GET /api/v1/integration/features
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/features', authenticateIntegration, (req: Request, res: Response) => {
    const hubFilter = req.query.hub as string | undefined;
    let list = SYSTEM_FEATURE_REGISTRY;
    if (hubFilter) {
      list = list.filter((f) => f.parentHub === hubFilter);
    }

    const lv = live();
    const autoDiscovered = lv.groups.filter((g) => g.undocumented > 0).map((g) => ({
      id: 'auto:' + g.id, name: g.title, status: 'auto_discovered', note: 'Found by reading the server code. Not written up by hand yet, so only the call details below are known.',
      callableBy: g.roles, routes: g.routes
    }));
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      count: list.length,
      totalCount: SYSTEM_FEATURE_REGISTRY.length + autoDiscovered.length,
      features: list,
      autoDiscovered
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 4. FRONTEND COMPONENTS: GET /api/v1/integration/components
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/components', authenticateIntegration, (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      count: SYSTEM_COMPONENTS.length,
      components: SYSTEM_COMPONENTS,
      autoDiscovered: live().undocumentedComponents
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 5. WORKFLOWS: GET /api/v1/integration/workflows
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/workflows', authenticateIntegration, (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      count: SYSTEM_WORKFLOWS.length,
      workflows: SYSTEM_WORKFLOWS
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 6. PERMISSIONS MATRIX: GET /api/v1/integration/permissions
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/permissions', authenticateIntegration, (_req: Request, res: Response) => {
    const roles = {
      owner: {
        description: 'Store Owner (Superuser). Full control over inventory, pricing, settings, backups, operations, and credentials.',
        inheritedRoles: ['service', 'customer', 'public'],
        permissions: Object.keys(ACTIONS)
      },
      service: {
        description: 'Delivery Manager. Order fulfillment (accept, packing, out_for_delivery, completed, reject, returned), notes/messages, delivery proofs, live tracking, driver accounts, stock hold/restock, and AI product/size-chart helpers.',
        inheritedRoles: ['customer', 'public'],
        permissions: ['service:read', 'service:write', 'orders:read', 'orders:update', 'orders:notes', 'orders:message', 'orders:proof', 'orders:track', 'drivers:write', 'stock:write', 'ai:helper']
      },
      customer: {
        description: 'Verified customer with Nepal mobile number. Catalog browsing, wishlist, placing orders, and order history.',
        inheritedRoles: ['public'],
        permissions: ['customer:read', 'customer:order', 'customer:profile', 'orders:self_cancel']
      },
      public: {
        description: 'Guest visitor. Public store catalog, search, and AI assistant interaction.',
        inheritedRoles: [],
        permissions: ['public:read', 'catalog:search', 'chat:interact']
      }
    };

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      roles,
      actionsMap: ACTIONS
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 7. DESIGN TOKENS & ASSETS: GET /api/v1/integration/assets
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/assets', authenticateIntegration, (req: Request, res: Response) => {
    const shared = deps.getShared();
    const settings = shared.settings || {};

    const liveAssets = [
      {
        id: 'asset_shop_logo',
        type: 'image',
        name: 'Shop Logo',
        url: settings.shopLogo || '/assets/brand-icon-512.png',
        description: 'Custom boutique brand logo',
        isCustomizable: true
      },
      {
        id: 'asset_mascot',
        type: 'mascot',
        name: 'Boutique Cactus Mascot',
        url: '/mascot.svg',
        description: 'Vector cactus mascot with purple sunglasses and blush cheeks',
        isCustomizable: false
      }
    ];

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      tokens: SYSTEM_DESIGN_TOKENS,
      liveAssets,
      themePresets: SYSTEM_DESIGN_TOKENS.themePresets
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 8. DATABASE SCHEMA: GET /api/v1/integration/schema
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/schema', authenticateIntegration, (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      count: SYSTEM_SCHEMAS.length,
      schemas: SYSTEM_SCHEMAS,
      liveFields: live().fields,
      liveFieldsNote: 'The real saved data right now: field names and types only (never values, never passwords or codes).'
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 9. OPENAPI 3.0 SPEC: GET /api/v1/openapi.json
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/openapi.json', authenticateIntegration, (req: Request, res: Response) => {
    const rawHost = String(req.get('host') || '').split(',')[0].trim();
    const host = /^[a-zA-Z0-9._-]+(?::\d{1,5})?$/.test(rawHost) ? rawHost : 'localhost:3000';
    const protocol = String(req.protocol || '').toLowerCase() === 'http' ? 'http' : 'https';
    const paths: Record<string, any> = { ...(OPENAPI_SPEC as any).paths };
    for (const r of live().undocumentedRoutes) {
      const oaPath = r.path.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, '{$1}');
      const method = r.method.toLowerCase();
      const params = [
        ...[...r.path.matchAll(/:([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } })),
        ...r.queryFields.map((q) => ({ name: q, in: 'query', required: false, schema: { type: 'string' } }))
      ];
      const op: any = {
        summary: `Auto-discovered: ${r.group}`,
        description: `Found by reading the server code (${r.source}). Who may call it: ${r.guard}. Field names come from the code; types and meaning are not described yet.`,
        tags: ['Auto-discovered'],
        parameters: params,
        responses: Object.fromEntries([200, ...r.statusCodes].filter((c, i, a) => a.indexOf(c) === i).map((c) => [String(c), { description: c === 200 ? 'Success' : 'Error or refusal' }])),
        'x-guard': r.guard
      };
      if (r.bodyFields.length && method !== 'get') op.requestBody = { content: { 'application/json': { schema: { type: 'object', properties: Object.fromEntries(r.bodyFields.map((f) => [f, {}])) } } } };
      if (r.guard !== 'public-or-checked-inside') op.security = [{ BearerAuth: [] }, { SessionCookie: [] }, { IntegrationKeyAuth: [] }];
      paths[oaPath] = { ...(paths[oaPath] || {}) };
      if (!paths[oaPath][method]) paths[oaPath][method] = op;
    }
    for (const r of live().routes) {
      const oaPath = r.path.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, '{$1}');
      const method = r.method.toLowerCase();
      if (paths[oaPath]?.[method] && !paths[oaPath][method]['x-guard']) {
        paths[oaPath] = { ...paths[oaPath], [method]: { ...paths[oaPath][method], 'x-guard': r.guard } };
      }
    }
    const dynamicSpec = {
      ...OPENAPI_SPEC,
      paths,
      servers: [
        { url: `${protocol}://${host}`, description: 'Active Shop Server' }
      ]
    };
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.send(JSON.stringify(dynamicSpec, null, 2));
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 10. INTEGRATION COMPLETENESS REPORT: GET /api/v1/integration/completeness
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/completeness', authenticateIntegration, (_req: Request, res: Response) => {
    const verifiedFeatures = SYSTEM_FEATURE_REGISTRY.filter((f) => f.integrationStatus === 'ready_for_android' || f.integrationStatus === 'verified').length;
    const lv = live();
    const readinessScore = Math.round((verifiedFeatures / Math.max(1, SYSTEM_FEATURE_REGISTRY.length)) * 100);
    const describedPercent = Math.round((lv.stats.documentedRoutes / Math.max(1, lv.stats.routes)) * 100);

    const report: CompletenessReport = {
      timestamp: new Date().toISOString(),
      version: '2.0.0',
      summary: {
        totalPages: SYSTEM_PAGES.length,
        totalFeatures: SYSTEM_FEATURE_REGISTRY.length,
        totalComponents: SYSTEM_COMPONENTS.length,
        totalWorkflows: SYSTEM_WORKFLOWS.length,
        totalApiOperations: lv.stats.routes,
        totalAssets: SYSTEM_DESIGN_TOKENS.iconCatalog.length + SYSTEM_DESIGN_TOKENS.themePresets.length + 2,
        totalPermissions: Object.keys(ACTIONS).length,
        readinessScorePercent: readinessScore,
        describedPercent,
        discoveredPercent: lv.stats.routes > 0 ? 100 : 0,
        liveRoutes: lv.stats.routes,
        describedRoutes: lv.stats.documentedRoutes,
        autoDiscoveredRoutes: lv.stats.undocumentedRoutes,
        staleDescriptions: lv.stats.staleDocs,
        liveComponents: lv.stats.components,
        autoDiscoveredComponents: lv.stats.undocumentedComponents,
        lastCodeChangeAt: lv.lastCodeChangeAt,
        scannedAt: lv.scannedAt,
        statusBreakdown: {
          ready_for_android: SYSTEM_FEATURE_REGISTRY.filter((f) => f.integrationStatus === 'ready_for_android').length,
          verified: SYSTEM_FEATURE_REGISTRY.filter((f) => f.integrationStatus === 'verified').length,
          requires_native_adapter: SYSTEM_FEATURE_REGISTRY.filter((f) => f.integrationStatus === 'requires_native_adapter').length,
          unsupported_in_mobile: SYSTEM_FEATURE_REGISTRY.filter((f) => f.integrationStatus === 'unsupported_in_mobile').length
        }
      },
      coverageNotes: {
        fullyDiscoveredHubs: [
          'Customer Boutique Store (Catalog, Grid, Voice Search, History, Favourites, Deep Links, Cart Orders)',
          'Owner Management Hub (CRUD, Staged Publishing, Store Customizer, Category Sales, Discounts)',
          'Delivery Manager Hub (Pending → Accepted/Packing → Out for Delivery → Completed pipeline, Driver PIN accounts, Live GPS tracking, Proof photos, Notes/Messages, Stock holds & restocks, AI helpers)',
          'Operations Center (Self-healing agents, Pulse feed, Recycle bin zero-loss recovery)'
        ],
        nativeAdaptersRequired: [
          'Web Speech API -> Android SpeechRecognizer / Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)',
          'Web Push -> Firebase Cloud Messaging (FCM)',
          'SSE Stream -> OkHttp EventSource / WebSocket'
        ],
        unsupportedOrWebOnlyAreas: []
      }
    };

    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, report });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 11. FEATURE CHANGE DETECTION / DIFF: POST /api/v1/integration/diff
  // ─────────────────────────────────────────────────────────────────────────────
  router.post('/diff', authenticateIntegration, (req: Request, res: Response) => {
    const clientChecksum = req.body?.savedChecksum;
    const currentChecksum = computeChecksum();

    if (clientChecksum === currentChecksum) {
      return res.json({
        ok: true,
        isUpToDate: true,
        currentChecksum,
        message: 'Mobile client integration manifest is identical to the current website version. Zero feature drift.'
      });
    }

    res.json({
      ok: true,
      isUpToDate: false,
      currentChecksum,
      clientChecksum: clientChecksum || 'none',
      manifestVersion: '2.0.0',
      changeSummary: 'The shop code or its data shape changed since your saved copy (new or changed endpoints, screens or fields). Mobile client should re-synchronize using /api/v1/integration/manifest and /api/v1/integration/live.',
      liveChangedAt: live().lastCodeChangeAt
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 12. AUDIT LOGS: GET /api/v1/integration/audit
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/audit', authenticateIntegration, (req: Request, res: Response) => {
    const auth = (req as any).integrationAuth;
    if (auth?.role !== 'owner') {
      return res.status(403).json({ ok: false, error: 'Audit logs restricted to owner role.' });
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      count: auditLogs.length,
      logs: [...auditLogs].reverse()
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // 13. API TOKEN MANAGEMENT: GET / POST / DELETE /api/v1/integration/tokens
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/tokens', authenticateIntegration, (req: Request, res: Response) => {
    const auth = (req as any).integrationAuth;
    if (auth?.type !== 'session' || auth?.role !== 'owner') {
      return res.status(403).json({ ok: false, error: 'Keys can only be managed from a real owner sign-in, not with a key.' });
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      tokens: tokens.map(({ keyHash, ...safe }) => safe)
    });
  });

  router.post('/tokens', authenticateIntegration, (req: Request, res: Response) => {
    const auth = (req as any).integrationAuth;
    if (auth?.type !== 'session' || auth?.role !== 'owner') {
      return res.status(403).json({ ok: false, error: 'Keys can only be created from a real owner sign-in, not with a key.' });
    }

    const name = String(req.body?.name || 'Android Management Client').trim();
    const role = req.body?.role === 'owner' ? 'owner' : 'service';
    const reqDays = Math.floor(Number(req.body?.expiresInDays));
    const days = reqDays === 0 ? 0 : Math.min(365, Math.max(1, reqDays || 90));
    const scope = req.body?.scope === 'discovery' ? 'discovery' : 'shop';

    // Generate secure random API key: int_live_<random_bytes>
    const secretKey = 'int_' + crypto.randomBytes(24).toString('base64url');
    const keyPrefix = secretKey.slice(0, 10) + '...';
    const keyHash = crypto.createHash('sha256').update(secretKey).digest('hex');

    const newToken: IntegrationToken = {
      id: 'tok_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'),
      name,
      keyPrefix,
      keyHash,
      role,
      scope,
      expiresAt: days ? new Date(Date.now() + days * 86_400_000).toISOString() : undefined,
      createdAt: new Date().toISOString(),
      createdBy: auth.userId || 'owner'
    };

    tokens.push(newToken);
    saveTokens();

    res.json({
      ok: true,
      token: {
        id: newToken.id,
        name: newToken.name,
        role: newToken.role,
        scope: newToken.scope,
        expiresAt: newToken.expiresAt,
        keyPrefix: newToken.keyPrefix,
        createdAt: newToken.createdAt,
        apiKey: secretKey // Returned once upon creation only
      },
      instructions: 'Save this API key in your Android application. Pass it via "X-Integration-Key: <apiKey>" header or "Authorization: Bearer <apiKey>".'
    });
  });

  router.delete('/tokens/:id', authenticateIntegration, (req: Request, res: Response) => {
    const auth = (req as any).integrationAuth;
    if (auth?.type !== 'session' || auth?.role !== 'owner') {
      return res.status(403).json({ ok: false, error: 'Keys can only be revoked from a real owner sign-in, not with a key.' });
    }

    const targetId = String(req.params.id);
    const item = tokens.find((t) => t.id === targetId);
    if (!item) {
      return res.status(404).json({ ok: false, error: 'Token not found.' });
    }

    item.revokedAt = new Date().toISOString();
    saveTokens();
    try { onKeyRevoke?.(item.id); } catch { /* ignore */ }

    res.json({
      ok: true,
      message: `API Key "${item.name}" has been revoked.`
    });
  });

  // ---- used by the shop server: a key becomes a role-limited session on the shop's own routes ----
  let onKeyRevoke: ((id: string) => void) | null = null;
  (router as any).setKeyRevokeListener = (fn: (id: string) => void) => {
    onKeyRevoke = typeof fn === 'function' ? fn : null;
  };
  (router as any).isApiKeyIdActive = (id: string): boolean => {
    if (!id) return false;
    const k = tokens.find((t) => t.id === id);
    if (!k || k.revokedAt || k.scope !== 'shop') return false;
    const exp = k.expiresAt ? Date.parse(k.expiresAt) : Date.now() + 10 * 365 * 86_400_000;
    return Boolean(exp && exp >= Date.now());
  };
  const lastGetAudit = new Map<string, number>();
  let lastUsedSaved = 0;
  /** Returns the key's identity when it is valid for the shop routes (not revoked, not expired, scope 'shop'). */
  (router as any).hasValidApiKey = (raw: string): boolean => {
    if (!raw) return false;
    const hashed = crypto.createHash('sha256').update(raw).digest('hex');
    return tokens.some((t) => safeHashEqual(t.keyHash, hashed) && !t.revokedAt && !(t.expiresAt && Date.parse(t.expiresAt) < Date.now()));
  };
  (router as any).resolveApiKey = (raw: string): { id: string; name: string; role: 'owner' | 'service'; expiresAt: number } | null => {
    if (!raw) return null;
    const hashed = crypto.createHash('sha256').update(raw).digest('hex');
    const k = tokens.find((t) => safeHashEqual(t.keyHash, hashed));
    if (!k || k.revokedAt || k.scope !== 'shop') return null;
    // A key with no expiry date never expires (until the owner revokes it); one with a date stops at that date.
    const exp = k.expiresAt ? Date.parse(k.expiresAt) : Date.now() + 10 * 365 * 86_400_000;
    if (!exp || exp < Date.now()) return null;
    return { id: k.id, name: k.name, role: k.role, expiresAt: exp };
  };
  /** For the owner app: the shop keys (never their hashes). */
  (router as any).appListKeys = () => tokens.filter((t) => t.scope === 'shop').map(({ keyHash, ...safe }) => safe);
  /** For the owner app: makes a MANAGER key only (role service). The secret is returned once. */
  (router as any).appCreateManagerKey = (name: string, days: number, by: string) => {
    const secretKey = 'int_' + crypto.randomBytes(24).toString('base64url');
    const t: IntegrationToken = {
      id: 'tok_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'), name,
      keyPrefix: secretKey.slice(0, 10) + '...', keyHash: crypto.createHash('sha256').update(secretKey).digest('hex'),
      role: 'service', scope: 'shop', expiresAt: days > 0 ? new Date(Date.now() + days * 86_400_000).toISOString() : undefined, createdAt: new Date().toISOString(), createdBy: by
    };
    tokens.push(t); saveTokens();
    return { id: t.id, name: t.name, role: 'manager', expiresAt: t.expiresAt || '', apiKey: secretKey };
  };
  /** For the owner app: cancels a MANAGER key only. */
  (router as any).appRevokeManagerKey = (id: string): 'ok' | 'notfound' | 'forbidden' => {
    const k = tokens.find((t) => t.id === id);
    if (!k || k.scope !== 'shop') return 'notfound';
    if (k.role !== 'service') return 'forbidden';
    if (!k.revokedAt) { k.revokedAt = new Date().toISOString(); saveTokens(); }
    try { onKeyRevoke?.(k.id); } catch { /* ignore */ }
    return 'ok';
  };
  /** Every change a key makes is logged; plain reads are logged at most once a minute per key (the log keeps 500 lines). */
  (router as any).recordKeyUse = (req: Request, key: { id: string; role: string }) => {
    const now = Date.now();
    if (req.method === 'GET') { if (now - (lastGetAudit.get(key.id) || 0) < 60_000) return; lastGetAudit.set(key.id, now); }
    recordAudit(req, 200, 'api_key', key.role);
    if (now - lastUsedSaved > 60_000) { lastUsedSaved = now; const k = tokens.find((t) => t.id === key.id); if (k) { k.lastUsedAt = new Date().toISOString(); saveTokens(); } }
  };

  (router as any).hydrateTokens = (nextTokens: IntegrationToken[]) => {
    if (!Array.isArray(nextTokens)) return;
    tokens = nextTokens;
    writeTokensDisk();
  };
  (router as any).flushAudit = flushAuditSync;

  return router;
}
