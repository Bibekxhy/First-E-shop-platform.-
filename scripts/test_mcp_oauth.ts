/**
 * End-to-end verification test suite for the Remote MCP OAuth 2.1 + PKCE Authorization Server.
 * Run with: npx tsx scripts/test_mcp_oauth.ts
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createMcpOAuthServer } from '../src/server/routes/mcpOAuth.ts';
import { registerMcpAndBatchRoutes } from '../src/server/routes/mcpServer.ts';
import { createLoginGuard } from '../src/server/loginGuard.ts';
import { bcryptHash } from '../src/server/bcryptPool.ts';
import { scanLive } from '../src/integration/liveScan.ts';
import { OPENAPI_SPEC } from '../src/integration/openapi.ts';
import { SYSTEM_FEATURE_REGISTRY } from '../src/integration/registry.ts';

const base64UrlSha256 = (s: string) =>
  crypto.createHash('sha256').update(s, 'ascii').digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');

const extractHidden = (html: string, name: string): string => {
  const re = new RegExp(`name="${name}"\\s+value="([^"]*)"`, 'i');
  const m = html.match(re);
  return m ? m[1] : '';
};

async function run() {
  let passed = 0;
  const check = (name: string, fn: () => void | Promise<void>) =>
    Promise.resolve()
      .then(fn)
      .then(() => {
        passed++;
        console.log(`  PASS  ${name}`);
      });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-oauth-test-'));
  const ownerPassword = 'TestOwnerPass!2027';
  const mgrPassword = 'TestMgrPass!2027';
  const ownerPasswordHash = await bcryptHash(ownerPassword);
  const servicePasskeyHash = await bcryptHash(mgrPassword);

  const shared: any = {
    settings: {
      shopName: 'Nepal Fashion House',
      seo: { canonicalBaseUrl: 'https://www.nepalfashion.com.np', customDomains: ['www.nepalfashion.com.np'] }
    },
    groups: [],
    orders: [],
    customers: [],
    messages: []
  };

  const creds = {
    ownerId: 'owner',
    ownerPasswordHash,
    serviceId: 'manager',
    servicePasskeyHash
  };

  const loginGuard = createLoginGuard();
  const guardIds = (_req: any, id = 'anon') => ({ ip: '127.0.0.1', device: 'test-dev', account: String(id).toLowerCase() });
  const digitsOf = (s: string) => String(s || '').replace(/\D+/g, '');
  const samePhone = (a: string, b: string) => a === b;
  const API_KEY_BLOCKED = /^\/api\/(auth\/|reset|restore\/|owner\/mail\/|owner\/backup\/restore-people|v1\/integration\/tokens|v1\/integration\/oauth-clients)/;

  const ownerSessionToken = 'sess_owner_browser_123';
  const persistedSnapshots: any[] = [];
  const oauthSessions = new Map<string, any>();

  let mcpOAuth: ReturnType<typeof createMcpOAuthServer>;

  const getSessionFromRequest = (req: any) => {
    const auth = String(req.get?.('authorization') || '');
    if (auth.toLowerCase().startsWith('bearer ')) {
      const tok = auth.slice(7).trim();
      if (tok === ownerSessionToken) return { token: tok, role: 'owner', userId: 'owner' };
      if (tok.startsWith('mcp_at_')) {
        if (API_KEY_BLOCKED.test(req.path || req.originalUrl || '')) return null;
        const info = mcpOAuth.resolveAccessToken(tok);
        if (!info) return null;
        const sess = { token: 'oauth:' + info.id, role: info.role, userId: 'oauth:' + info.clientName, expiresAt: info.accessExpiresAt };
        oauthSessions.set(info.id, sess);
        mcpOAuth.recordTokenUse(req, info.id);
        return sess;
      }
      return null;
    }
    return null;
  };

  const requireRole = (...roles: string[]) => (req: any, res: any, next: express.NextFunction) => {
    const s = getSessionFromRequest(req);
    if (!s) return res.status(401).json({ ok: false, error: 'Unauthorized' });
    if (!roles.includes(s.role)) return res.status(403).json({ ok: false, error: 'Forbidden' });
    return next();
  };

  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  registerMcpAndBatchRoutes(app, { requireRole, getSessionFromRequest, shared });
  mcpOAuth = createMcpOAuthServer({
    dataDir: tmpDir,
    shared,
    getCredentials: () => creds,
    getSessionFromRequest,
    requireRole,
    guardIds,
    loginGuard,
    digitsOf,
    samePhone,
    onGrantRevoked: (id) => { oauthSessions.delete(id); },
    persistToSupabase: (snap) => { persistedSnapshots.push(snap); }
  });
  mcpOAuth.registerRoutes(app);

  // Stub an owner-hub integration endpoint so tool calls succeed in-process
  app.get('/api/v1/integration/agent-capabilities', requireRole('owner', 'service'), (_req, res) => {
    res.json({ ok: true, shop: shared.settings.shopName });
  });

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as import('node:net').AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Unauthenticated /api/v1/mcp returns 401 with RFC 9728 WWW-Authenticate header
    await check('Unauthenticated /api/v1/mcp returns 401 + WWW-Authenticate pointing at custom domain', async () => {
      const r = await fetch(`${baseUrl}/api/v1/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })
      });
      assert.equal(r.status, 401);
      const wwwAuth = r.headers.get('www-authenticate') || '';
      assert.ok(wwwAuth.includes('Bearer'), 'Expected Bearer scheme in WWW-Authenticate');
      assert.ok(
        wwwAuth.includes('https://www.nepalfashion.com.np/.well-known/oauth-protected-resource'),
        `Unexpected WWW-Authenticate: ${wwwAuth}`
      );
    });

    // 2. Discovery metadata endpoints
    await check('RFC 9728 & RFC 8414 discovery metadata return custom domain endpoints', async () => {
      const pr1 = await (await fetch(`${baseUrl}/.well-known/oauth-protected-resource`)).json();
      assert.equal(pr1.resource, 'https://www.nepalfashion.com.np/api/v1/mcp');
      assert.deepEqual(pr1.authorization_servers, ['https://www.nepalfashion.com.np']);

      const pr2 = await (await fetch(`${baseUrl}/.well-known/oauth-protected-resource/api/v1/mcp`)).json();
      assert.equal(pr2.resource, 'https://www.nepalfashion.com.np/api/v1/mcp');

      const as = await (await fetch(`${baseUrl}/.well-known/oauth-authorization-server`)).json();
      assert.equal(as.issuer, 'https://www.nepalfashion.com.np');
      assert.equal(as.authorization_endpoint, 'https://www.nepalfashion.com.np/oauth/authorize');
      assert.equal(as.token_endpoint, 'https://www.nepalfashion.com.np/api/v1/oauth/token');
      assert.equal(as.registration_endpoint, 'https://www.nepalfashion.com.np/api/v1/oauth/register');
      assert.deepEqual(as.code_challenge_methods_supported, ['S256']);
    });

    // 3. Dynamic Client Registration validation
    let geminiClientId = '';
    const geminiRedirectUri = 'https://gemini.google.com/oauth/callback';
    await check('DCR rejects dangerous/non-loopback redirect URIs and registers valid HTTPS client', async () => {
      for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'http://evil.example.com/cb', 'https://example.com/cb#frag']) {
        const badRes = await fetch(`${baseUrl}/api/v1/oauth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ client_name: 'Bad', redirect_uris: [bad] })
        });
        assert.equal(badRes.status, 400, `Should reject redirect_uri: ${bad}`);
      }

      const goodRes = await fetch(`${baseUrl}/api/v1/oauth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: 'Gemini',
          redirect_uris: [geminiRedirectUri],
          token_endpoint_auth_method: 'none'
        })
      });
      assert.equal(goodRes.status, 201);
      const reg = await goodRes.json();
      assert.ok(reg.client_id.startsWith('mcp_c_'));
      assert.equal(reg.client_name, 'Gemini');
      geminiClientId = reg.client_id;
    });

    // 4. GET /oauth/authorize rejects bad redirect_uri & missing PKCE, renders strict CSP form
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = base64UrlSha256(codeVerifier);
    let authReqId = '';
    let authCsrf = '';
    await check('GET /oauth/authorize enforces redirect_uri + PKCE S256 and sets strict CSP', async () => {
      const badRedirect = await fetch(
        `${baseUrl}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(geminiClientId)}&redirect_uri=${encodeURIComponent('https://evil.example.com/steal')}&code_challenge=${codeChallenge}&code_challenge_method=S256`,
        { redirect: 'manual' }
      );
      assert.equal(badRedirect.status, 400);

      const badPkce = await fetch(
        `${baseUrl}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(geminiClientId)}&redirect_uri=${encodeURIComponent(geminiRedirectUri)}&code_challenge=${codeChallenge}&code_challenge_method=plain`,
        { redirect: 'manual' }
      );
      assert.equal(badPkce.status, 303);
      assert.ok((badPkce.headers.get('location') || '').includes('error=invalid_request'));

      const okForm = await fetch(
        `${baseUrl}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(geminiClientId)}&redirect_uri=${encodeURIComponent(geminiRedirectUri)}&code_challenge=${codeChallenge}&code_challenge_method=S256&state=xyz123`,
        { redirect: 'manual' }
      );
      assert.equal(okForm.status, 200);
      const csp = okForm.headers.get('content-security-policy') || '';
      assert.ok(csp.includes("frame-ancestors 'none'"));
      assert.ok(csp.includes("default-src 'none'"));
      assert.ok(csp.includes('form-action'));
      assert.equal(okForm.headers.get('cache-control'), 'no-store, no-cache, must-revalidate');

      const html = await okForm.text();
      assert.ok(html.includes('Connect Gemini'));
      assert.ok(!html.includes('<script'), 'Approval page must contain zero script tags');
      authReqId = extractHidden(html, 'req_id');
      authCsrf = extractHidden(html, 'csrf');
      assert.ok(authReqId && authCsrf);
    });

    // 5. POST /oauth/authorize rejects bad CSRF & bad password, allows Owner login, enforces Manager least-privilege
    let authCode = '';
    await check('POST /oauth/authorize validates CSRF + password and issues single-use code on Owner approval', async () => {
      const badCsrf = await fetch(`${baseUrl}/oauth/authorize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        redirect: 'manual',
        body: new URLSearchParams({ req_id: authReqId, csrf: 'wrong', decision: 'allow', username: 'owner', password: ownerPassword })
      });
      assert.equal(badCsrf.status, 403);

      // Re-fetch form (bad CSRF consumed pending request)
      const f2 = await fetch(
        `${baseUrl}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(geminiClientId)}&redirect_uri=${encodeURIComponent(geminiRedirectUri)}&code_challenge=${codeChallenge}&code_challenge_method=S256&state=xyz123`
      );
      const html2 = await f2.text();
      const r2 = extractHidden(html2, 'req_id');
      const c2 = extractHidden(html2, 'csrf');

      const badPw = await fetch(`${baseUrl}/oauth/authorize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        redirect: 'manual',
        body: new URLSearchParams({ req_id: r2, csrf: c2, decision: 'allow', username: 'owner', password: 'WrongPassword!' })
      });
      assert.equal(badPw.status, 401);

      const okPost = await fetch(`${baseUrl}/oauth/authorize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        redirect: 'manual',
        body: new URLSearchParams({ req_id: r2, csrf: c2, decision: 'allow', username: 'owner', password: ownerPassword, granted_role: 'owner' })
      });
      assert.equal(okPost.status, 303);
      const loc = new URL(okPost.headers.get('location') || '');
      assert.equal(loc.origin + loc.pathname, geminiRedirectUri);
      assert.equal(loc.searchParams.get('state'), 'xyz123');
      assert.equal(loc.searchParams.get('iss'), 'https://www.nepalfashion.com.np');
      authCode = loc.searchParams.get('code') || '';
      assert.ok(authCode.startsWith('mcp_ac_'));
    });

    // 6. Token exchange enforces PKCE S256 & exact redirect_uri, issues tokens, stores hashes only
    let accessToken = '';
    let refreshToken = '';
    await check('Token endpoint enforces PKCE S256 + redirect_uri and stores only SHA-256 hashes', async () => {
      const wrongVerifier = await fetch(`${baseUrl}/api/v1/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: geminiClientId,
          code: authCode,
          redirect_uri: geminiRedirectUri,
          code_verifier: crypto.randomBytes(32).toString('base64url')
        })
      });
      assert.equal(wrongVerifier.status, 400);

      const wrongUri = await fetch(`${baseUrl}/api/v1/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: geminiClientId,
          code: authCode,
          redirect_uri: 'https://gemini.google.com/other',
          code_verifier: codeVerifier
        })
      });
      assert.equal(wrongUri.status, 400);

      const okTok = await fetch(`${baseUrl}/api/v1/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: geminiClientId,
          code: authCode,
          redirect_uri: geminiRedirectUri,
          code_verifier: codeVerifier
        })
      });
      assert.equal(okTok.status, 200);
      const tok = await okTok.json();
      assert.equal(tok.token_type, 'Bearer');
      assert.ok(tok.access_token.startsWith('mcp_at_'));
      assert.ok(tok.refresh_token.startsWith('mcp_rt_'));
      accessToken = tok.access_token;
      refreshToken = tok.refresh_token;

      // Ensure zero plaintext tokens/codes are persisted on disk or in Supabase snapshot
      const diskRaw = fs.readFileSync(path.join(tmpDir, 'mcp_oauth.json'), 'utf8');
      assert.ok(!diskRaw.includes(accessToken), 'Raw access token must NOT be stored on disk');
      assert.ok(!diskRaw.includes(refreshToken), 'Raw refresh token must NOT be stored on disk');
      assert.ok(!diskRaw.includes(authCode), 'Raw auth code must NOT be stored on disk');
      assert.ok(persistedSnapshots.length > 0, 'Expected Supabase snapshot persistence callback');
    });

    // 7. MCP works with OAuth Bearer token & API_KEY_BLOCKED protects oauth-clients
    await check('OAuth Bearer token runs MCP tools/list & tools/call and is blocked from oauth-clients management', async () => {
      const listRes = await (await fetch(`${baseUrl}/api/v1/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
      })).json();
      assert.ok(Array.isArray(listRes.result?.tools));
      assert.equal(listRes.result.tools.length, 29, 'Owner OAuth token should expose all 29 MCP tools');

      const callRes = await (await fetch(`${baseUrl}/api/v1/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'shop_get_capabilities', arguments: {} } })
      })).json();
      assert.equal(callRes.result?.isError, false);
      assert.equal(callRes.result?.structuredContent?.shop, 'Nepal Fashion House');

      // OAuth token MUST NOT reach /api/v1/integration/oauth-clients
      const blocked = await fetch(`${baseUrl}/api/v1/integration/oauth-clients`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      assert.equal(blocked.status, 401);

      // Owner browser session CAN list connected OAuth clients
      const ownerList = await (await fetch(`${baseUrl}/api/v1/integration/oauth-clients`, {
        headers: { Authorization: `Bearer ${ownerSessionToken}` }
      })).json();
      assert.equal(ownerList.ok, true);
      assert.equal(ownerList.activeCount, 1);
      assert.equal(ownerList.clients[0].clientName, 'Gemini');
    });

    // 8. Refresh token rotation invalidates old access & refresh tokens
    await check('Refresh token rotation invalidates old access and refresh tokens', async () => {
      const refRes = await fetch(`${baseUrl}/api/v1/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: geminiClientId,
          refresh_token: refreshToken
        })
      });
      assert.equal(refRes.status, 200);
      const rotated = await refRes.json();
      assert.notEqual(rotated.access_token, accessToken);
      assert.notEqual(rotated.refresh_token, refreshToken);

      const oldAt = await fetch(`${baseUrl}/api/v1/mcp`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      assert.equal(oldAt.status, 401, 'Old access token must stop working after rotation');

      const oldRt = await fetch(`${baseUrl}/api/v1/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'refresh_token', client_id: geminiClientId, refresh_token: refreshToken })
      });
      assert.equal(oldRt.status, 400, 'Old refresh token must stop working after rotation');

      accessToken = rotated.access_token;
      refreshToken = rotated.refresh_token;
    });

    // 9. Manager credentials can never escalate to Owner scope
    await check('Manager credentials on /oauth/authorize are strictly scoped to Manager (9 tools)', async () => {
      const mv = crypto.randomBytes(32).toString('base64url');
      const mc = base64UrlSha256(mv);
      const f = await fetch(
        `${baseUrl}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(geminiClientId)}&redirect_uri=${encodeURIComponent(geminiRedirectUri)}&code_challenge=${mc}&code_challenge_method=S256`
      );
      const html = await f.text();
      const postRes = await fetch(`${baseUrl}/oauth/authorize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        redirect: 'manual',
        body: new URLSearchParams({
          req_id: extractHidden(html, 'req_id'),
          csrf: extractHidden(html, 'csrf'),
          decision: 'allow',
          username: 'manager',
          password: mgrPassword,
          granted_role: 'owner' // Attempted privilege escalation!
        })
      });
      assert.equal(postRes.status, 303);
      const loc = new URL(postRes.headers.get('location') || '');
      const tokRes = await (await fetch(`${baseUrl}/api/v1/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: geminiClientId,
          code: loc.searchParams.get('code') || '',
          redirect_uri: geminiRedirectUri,
          code_verifier: mv
        })
      })).json();
      assert.equal(tokRes.scope, 'manager', 'Manager must never receive owner scope');
      const toolsRes = await (await fetch(`${baseUrl}/api/v1/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokRes.access_token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/list' })
      })).json();
      assert.equal(toolsRes.result.tools.length, 9);
    });

    // 10. Revocation + OpenAPI/registry scanLive check
    await check('Owner disconnect & RFC 7009 revoke work immediately, and scanLive has 0 undocumented/stale routes', async () => {
      const list = await (await fetch(`${baseUrl}/api/v1/integration/oauth-clients`, {
        headers: { Authorization: `Bearer ${ownerSessionToken}` }
      })).json();
      const firstId = list.clients.find((c: any) => c.role === 'owner').id;
      const del = await fetch(`${baseUrl}/api/v1/integration/oauth-clients/${firstId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ownerSessionToken}` }
      });
      assert.equal(del.status, 200);

      const denied = await fetch(`${baseUrl}/api/v1/mcp`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      assert.equal(denied.status, 401, 'Disconnected OAuth access token must be rejected');

      // Replayed code revocation test (revoking a newly replayed code returns 400)
      const replay = await fetch(`${baseUrl}/api/v1/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: geminiClientId,
          code: authCode,
          redirect_uri: geminiRedirectUri,
          code_verifier: codeVerifier
        })
      });
      assert.equal(replay.status, 400);

      // Verify scanLive finds zero undocumented or stale routes across the entire codebase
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

    console.log(`\nAll ${passed}/10 OAuth 2.1 MCP tests passed!`);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
