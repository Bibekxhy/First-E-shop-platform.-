import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { registerOwnerAgentApiRoutes } from '../src/server/routes/ownerAgentApi.ts';
import { registerMcpAndBatchRoutes, sanitizeInternalIntegrationPath } from '../src/server/routes/mcpServer.ts';
import { scanLive } from '../src/integration/liveScan.ts';
import { SYSTEM_FEATURE_REGISTRY } from '../src/integration/registry.ts';
import { OPENAPI_SPEC } from '../src/integration/openapi.ts';

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err: any) {
    console.error(`  FAIL  ${name}\n        ${err?.stack || err}`);
    process.exitCode = 1;
  }
}

async function main() {
  console.log('Running Remote MCP Server & Multi-Action Batch API verification...');

  const app = express();
  app.use(express.json());

  const shared: any = {
    groups: [
      {
        id: 'grp-1',
        name: 'Winter Jacket',
        category: 'jacket',
        gender: 'unisex',
        defaultPrice: 2200,
        items: [{ id: 'p-1', name: 'Black Puffer', price: 2200, category: 'jacket', availableSizes: ['M', 'L'], isOutOfStock: false }]
      }
    ],
    settings: {
      shopName: 'Kathmandu Test Shop',
      deliveryFee: 100,
      ownerPasswordHash: '$2b$10$secretHashNeverExpose',
      seo: { canonicalBaseUrl: 'https://kathmandutest.com.np' }
    },
    orders: [],
    customers: [{ customerNumber: 'NP-000101', name: 'Aarav', phone: '9841000101' }],
    messages: [],
    directChats: [],
    salesLedger: [],
    feedback: [],
    reports: [],
    blacklistedPhones: [],
    blacklistedEmails: [],
    promos: [],
    gv: 1,
    sv: 1,
    ov: 1,
    mv: 1,
    cv: 1,
    pv: 1
  };

  const getSessionFromRequest = (req: any) => {
    const key = String(req.get?.('x-integration-key') || req.headers?.['x-integration-key'] || '').trim();
    const auth = String(req.get?.('authorization') || req.headers?.authorization || '').trim();
    const tok = key || (auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '');
    if (tok === 'int_owner_test_key') return { token: 'api:owner', role: 'owner', userId: 'key:OwnerAgent', expiresAt: Date.now() + 3600_000 };
    if (tok === 'int_manager_test_key') return { token: 'api:service', role: 'service', userId: 'key:ManagerAgent', expiresAt: Date.now() + 3600_000 };
    return null;
  };

  const requireRole = (...roles: Array<'owner' | 'service' | 'customer'>) => (req: any, res: any, next: any) => {
    const s = getSessionFromRequest(req);
    if (!s) return res.status(401).json({ ok: false, error: 'Authentication required' });
    if (!roles.includes(s.role as any)) return res.status(403).json({ ok: false, error: 'Owner role required' });
    return next();
  };

  registerOwnerAgentApiRoutes(app, {
    requireRole,
    getSessionFromRequest,
    shared,
    flushShared: () => true,
    persistShared: () => {},
    broadcastRealtimeSync: () => {},
    putSettingsHandler: async (req: any, res: any) => {
      const incoming = req.body?.settings || {};
      shared.settings = { ...shared.settings, ...incoming };
      shared.sv++;
      return res.json({ ok: true, sv: shared.sv, settings: shared.settings });
    },
    repriceOpenOrders: () => {},
    purgeExpiredOrders: () => {},
    trash: { list: () => [], record: () => {}, get: () => null, remove: () => {} },
    productNameOf: () => 'Black Puffer',
    pushCustomerNow: () => {},
    normalizePhoneKey: (p: unknown) => String(p || '').replace(/\D/g, '').slice(-10),
    normalizeEmailKey: (e: unknown) => String(e || '').trim().toLowerCase(),
    findBlacklistPhoneEntry: () => null,
    findBlacklistEmailEntry: () => null,
    sessions: new Map(),
    blacklistedTokenInfo: new Map(),
    persistSessions: () => {},
    persistBlacklistedTokens: () => {},
    presence: new Map(),
    prunePresence: () => {},
    digitsOf: (v: unknown) => String(v || '').replace(/\D/g, '')
  });

  registerMcpAndBatchRoutes(app, { requireRole, getSessionFromRequest, shared });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}`;

  const reqJson = async (method: string, urlPath: string, opts: { key?: string; body?: any } = {}) => {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (opts.key) headers['X-Integration-Key'] = opts.key;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${base}${urlPath}`, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    });
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    return { status: res.status, json, headers: res.headers };
  };

  try {
    await check('Path sanitizer allows /api/v1/integration/* and blocks traversal, /batch, /mcp, and /api/auth/*', () => {
      assert.equal(sanitizeInternalIntegrationPath('/api/v1/integration/settings'), '/api/v1/integration/settings');
      assert.equal(sanitizeInternalIntegrationPath('/api/v1/integration/batch'), null);
      assert.equal(sanitizeInternalIntegrationPath('/api/v1/integration/../auth/logout'), null);
      assert.equal(sanitizeInternalIntegrationPath('/api/v1/integration/%2e%2e/auth/logout'), null);
      assert.equal(sanitizeInternalIntegrationPath('/api/auth/credentials/owner'), null);
      assert.equal(sanitizeInternalIntegrationPath('/api/v1/mcp'), null);
    });

    await check('Unauthenticated requests to /api/v1/mcp and /api/v1/integration/batch return 401', async () => {
      const r1 = await reqJson('GET', '/api/v1/mcp');
      assert.equal(r1.status, 401);
      const r2 = await reqJson('POST', '/api/v1/mcp', { body: { jsonrpc: '2.0', id: 1, method: 'ping' } });
      assert.equal(r2.status, 401);
      const r3 = await reqJson('POST', '/api/v1/integration/batch', { body: { actions: [] } });
      assert.equal(r3.status, 401);
    });

    await check('GET /api/v1/mcp returns discovery info scoped to role (owner sees 29 tools, manager sees fewer)', async () => {
      const ownerRes = await reqJson('GET', '/api/v1/mcp', { key: 'int_owner_test_key' });
      assert.equal(ownerRes.status, 200);
      assert.equal(ownerRes.json.protocol, 'mcp');
      assert.equal(ownerRes.json.role, 'owner');
      assert.ok(ownerRes.json.toolCount >= 28);

      const mgrRes = await reqJson('GET', '/api/v1/mcp', { key: 'int_manager_test_key' });
      assert.equal(mgrRes.status, 200);
      assert.equal(mgrRes.json.role, 'service');
      assert.ok(mgrRes.json.toolCount < ownerRes.json.toolCount);
    });

    await check('MCP handshake: initialize, notifications/initialized (202), ping, and role-scoped tools/list', async () => {
      const init = await reqJson('POST', '/api/v1/mcp', {
        key: 'int_owner_test_key',
        body: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', clientInfo: { name: 'gemini-agent', version: '1.0' } } }
      });
      assert.equal(init.status, 200);
      assert.equal(init.json.result.protocolVersion, '2025-03-26');
      assert.equal(init.headers.get('mcp-protocol-version'), '2025-03-26');

      const notif = await reqJson('POST', '/api/v1/mcp', {
        key: 'int_owner_test_key',
        body: { jsonrpc: '2.0', method: 'notifications/initialized' }
      });
      assert.equal(notif.status, 202);

      const ownerTools = await reqJson('POST', '/api/v1/mcp', {
        key: 'int_owner_test_key',
        body: { jsonrpc: '2.0', id: 2, method: 'tools/list' }
      });
      const ownerNames = ownerTools.json.result.tools.map((t: any) => t.name);
      assert.ok(ownerNames.includes('shop_activate_sale'));
      assert.ok(ownerNames.includes('shop_update_settings'));
      assert.ok(ownerNames.includes('shop_batch_actions'));

      const mgrTools = await reqJson('POST', '/api/v1/mcp', {
        key: 'int_manager_test_key',
        body: { jsonrpc: '2.0', id: 3, method: 'tools/list' }
      });
      const mgrNames = mgrTools.json.result.tools.map((t: any) => t.name);
      assert.ok(mgrNames.includes('shop_list_orders'));
      assert.ok(!mgrNames.includes('shop_activate_sale'));
      assert.ok(!mgrNames.includes('shop_update_settings'));
    });

    await check('MCP tools/call executes Owner Hub actions end-to-end (settings update + Christmas sale) and strips secrets', async () => {
      const readRes = await reqJson('POST', '/api/v1/mcp', {
        key: 'int_owner_test_key',
        body: { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'shop_get_settings', arguments: {} } }
      });
      assert.equal(readRes.status, 200);
      assert.equal(readRes.json.result.isError, false);
      assert.equal(readRes.json.result.structuredContent.settings.shopName, 'Kathmandu Test Shop');
      assert.equal(readRes.json.result.structuredContent.settings.ownerPasswordHash, undefined);

      const saleRes = await reqJson('POST', '/api/v1/mcp', {
        key: 'int_owner_test_key',
        body: {
          jsonrpc: '2.0',
          id: 11,
          method: 'tools/call',
          params: {
            name: 'shop_activate_sale',
            arguments: { preset: 'christmas', discountPercent: 25, decoratePage: true, hours: 48 }
          }
        }
      });
      assert.equal(saleRes.status, 200);
      assert.equal(saleRes.json.result.isError, false);
      assert.equal(shared.settings.categorySale?.active, true);
      assert.equal(shared.settings.pageDecor?.themeId, 'christmas');
    });

    await check('MCP tools/call blocks Manager key from calling Owner-only tools (-32003)', async () => {
      const res = await reqJson('POST', '/api/v1/mcp', {
        key: 'int_manager_test_key',
        body: {
          jsonrpc: '2.0',
          id: 12,
          method: 'tools/call',
          params: { name: 'shop_activate_sale', arguments: { preset: 'christmas', discountPercent: 20 } }
        }
      });
      assert.equal(res.status, 200);
      assert.equal(res.json.error.code, -32003);
    });

    await check('POST /api/v1/integration/batch runs multiple Owner Hub actions in 1 call and blocks forbidden paths', async () => {
      const batch = await reqJson('POST', '/api/v1/integration/batch', {
        key: 'int_owner_test_key',
        body: {
          actions: [
            { id: 'update_fee', method: 'PATCH', path: '/api/v1/integration/settings', body: { settings: { deliveryFee: 150 } } },
            { id: 'create_cat', method: 'POST', path: '/api/v1/integration/categories', body: { name: 'Festive Gifts' } },
            { id: 'read_cats', method: 'GET', path: '/api/v1/integration/categories' }
          ]
        }
      });
      assert.equal(batch.status, 200);
      assert.equal(batch.json.ok, true);
      assert.equal(batch.json.succeeded, 3);
      assert.equal(batch.json.failed, 0);
      assert.equal(shared.settings.deliveryFee, 150);

      // Forbidden path inside batch is rejected without executing
      const badBatch = await reqJson('POST', '/api/v1/integration/batch', {
        key: 'int_owner_test_key',
        body: {
          stopOnError: true,
          actions: [
            { id: 'evil', method: 'POST', path: '/api/auth/credentials/owner', body: { ownerPassword: 'hacked' } },
            { id: 'never_runs', method: 'GET', path: '/api/v1/integration/settings' }
          ]
        }
      });
      assert.equal(badBatch.status, 200);
      assert.equal(badBatch.json.ok, false);
      assert.equal(badBatch.json.results.length, 1);
      assert.equal(badBatch.json.results[0].status, 400);

      // Manager key inside batch gets 403 on owner-only sub-action
      const mgrBatch = await reqJson('POST', '/api/v1/integration/batch', {
        key: 'int_manager_test_key',
        body: {
          actions: [
            { id: 'caps', method: 'GET', path: '/api/v1/integration/agent-capabilities' },
            { id: 'owner_only', method: 'GET', path: '/api/v1/integration/settings' }
          ]
        }
      });
      assert.equal(mgrBatch.status, 200);
      assert.equal(mgrBatch.json.results[0].status, 200);
      assert.equal(mgrBatch.json.results[1].status, 403);
    });

    await check('scanLive reports 0 undocumented and 0 stale OpenAPI routes after adding MCP & batch endpoints', () => {
      const openApiRoutes: Array<{ method: string; path: string }> = [];
      for (const [p, ops] of Object.entries((OPENAPI_SPEC as any).paths || {})) {
        for (const m of Object.keys(ops as any)) {
          if (['get', 'post', 'put', 'patch', 'delete'].includes(m.toLowerCase())) {
            openApiRoutes.push({ method: m.toUpperCase(), path: p.replace(/\{([A-Za-z0-9_]+)\}/g, ':$1') });
          }
        }
      }
      const scan = scanLive({
        rootDir: process.cwd(),
        documentedRoutes: [...SYSTEM_FEATURE_REGISTRY.flatMap((f) => f.apiMappings), ...openApiRoutes],
        documentedComponents: []
      });
      assert.equal(scan.stats.undocumentedRoutes, 0, `Undocumented routes: ${JSON.stringify(scan.undocumentedRoutes)}`);
      assert.equal(scan.stats.staleDocs, 0, `Stale docs: ${JSON.stringify(scan.staleDocs)}`);
    });
  } finally {
    server.close();
  }

  console.log(`\nMCP & Batch API checks passed: ${passed}/8`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
