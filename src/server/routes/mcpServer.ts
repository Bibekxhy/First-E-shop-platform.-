/**
 * Remote MCP (Model Context Protocol) Streamable HTTP Server (`/api/v1/mcp`)
 * + Multi-Action Batch Endpoint (`/api/v1/integration/batch`).
 *
 * Lets external AI agents (Gemini, Claude, ChatGPT, custom MCP clients) connect directly
 * to the shop as a native typed tool server instead of running shell/Python commands.
 *
 * Security invariants:
 * - Strictly requires a valid Owner or Manager session / Integration API key (`X-Integration-Key` or `Authorization: Bearer`).
 * - Tool list and tool execution are strictly role-scoped: Manager (`service`) keys only see
 *   and invoke Manager-safe tools; Owner-only endpoints remain enforced by Express `requireRole('owner')`.
 * - Every tool & batch sub-action dispatches in-process through the real Express route stack,
 *   preserving all validators, sanitizers, secret blocks, Supabase writes, and SSE broadcasts.
 * - Batch sub-actions are strictly allowlisted to `/api/v1/integration/*` (blocking traversal,
 *   recursive `/batch`, `/mcp`, `/api/auth/*`, and `/api/keys/*`), max 15 actions per request.
 */
import { EventEmitter } from 'node:events';
import type express from 'express';
import { SHOP } from '../../shopConfig.ts';

import { resolvePublicOrigin } from '../productMeta.ts';

export interface McpServerDeps {
  requireRole: (...roles: Array<'owner' | 'service' | 'customer'>) => any;
  getSessionFromRequest: (req: any) => any;
  shared: any;
  getPublicOrigin?: (req: any) => string;
}

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'] as const;
const MAX_BATCH_ACTIONS = 15;
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE']);

interface InternalCallSpec {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
}

interface InternalCallResult {
  status: number;
  ok: boolean;
  body: any;
}

/**
 * Validates and normalizes an internal integration sub-request path.
 * Only permits clean `/api/v1/integration/...` paths, never `/batch`, `/mcp`, traversal, or non-integration routes.
 */
export function sanitizeInternalIntegrationPath(rawPath: unknown): string | null {
  const s = String(rawPath ?? '').trim();
  if (!s || s.length > 260) return null;
  if (/[\u0000-\u001F\u007F\s\\]/.test(s)) return null;
  // Disallow query/fragment embedded in path when callers should pass `query`
  const [cleanPath] = s.split(/[?#]/, 1);
  if (!cleanPath.startsWith('/api/v1/integration/')) return null;
  let decoded = cleanPath;
  try {
    decoded = decodeURIComponent(cleanPath);
  } catch {
    return null;
  }
  if (decoded.includes('..') || decoded.includes('//') || decoded.includes('\\')) return null;
  if (decoded === '/api/v1/integration/batch' || decoded.startsWith('/api/v1/integration/batch/')) return null;
  return cleanPath;
}

function encodeSegment(raw: unknown, label: string): string {
  const s = String(raw ?? '').trim();
  if (!s || s.length > 160 || /[/?#\\]/.test(s) || s.includes('..')) {
    throw new Error(`Invalid ${label}.`);
  }
  return encodeURIComponent(s);
}

/**
 * Dispatches an authenticated API request in-process through the real Express `app` stack
 * without spawning a network socket. Preserves Express auth, role checks, sanitizers, and persistence.
 */
export async function invokeInternalApi(
  app: express.Express,
  parentReq: any,
  spec: InternalCallSpec
): Promise<InternalCallResult> {
  const safePath = sanitizeInternalIntegrationPath(spec.path);
  if (!safePath) {
    return { status: 400, ok: false, body: { ok: false, error: 'Path must be a valid /api/v1/integration/* endpoint.' } };
  }
  const method = String(spec.method || 'GET').toUpperCase() as InternalCallSpec['method'];
  if (!ALLOWED_METHODS.has(method)) {
    return { status: 400, ok: false, body: { ok: false, error: `Unsupported HTTP method: ${method}` } };
  }

  const qs = new URLSearchParams();
  if (spec.query && typeof spec.query === 'object') {
    for (const [k, v] of Object.entries(spec.query)) {
      if (v === undefined || v === null || v === '') continue;
      qs.set(String(k), String(v));
    }
  }
  const queryString = qs.toString();
  const fullUrl = queryString ? `${safePath}?${queryString}` : safePath;

  const headers: Record<string, string> = {
    host: String(parentReq.get?.('host') || parentReq.headers?.host || '127.0.0.1:3000'),
    accept: 'application/json',
    'accept-encoding': 'identity',
    'user-agent': String(parentReq.get?.('user-agent') || 'ShopMCPInternal/1.0')
  };
  const authHdr = parentReq.get?.('authorization') || parentReq.headers?.authorization;
  if (authHdr) headers.authorization = String(authHdr);
  const keyHdr = parentReq.get?.('x-integration-key') || parentReq.headers?.['x-integration-key'];
  if (keyHdr) headers['x-integration-key'] = String(keyHdr);
  const cookieHdr = parentReq.get?.('cookie') || parentReq.headers?.cookie;
  if (cookieHdr) headers.cookie = String(cookieHdr);
  const originHdr = parentReq.get?.('origin') || parentReq.headers?.origin;
  if (originHdr) headers.origin = String(originHdr);
  if (method !== 'GET' && spec.body !== undefined) {
    headers['content-type'] = 'application/json';
  }

  return await new Promise<InternalCallResult>((resolve) => {
    let settled = false;
    const finish = (status: number, rawPayload: any) => {
      if (settled) return;
      settled = true;
      let parsed: any = rawPayload;
      if (Buffer.isBuffer(rawPayload)) {
        const text = rawPayload.toString('utf8');
        try {
          parsed = text ? JSON.parse(text) : {};
        } catch {
          parsed = { text };
        }
      } else if (typeof rawPayload === 'string') {
        try {
          parsed = rawPayload ? JSON.parse(rawPayload) : {};
        } catch {
          parsed = { text: rawPayload };
        }
      }
      const ok = status >= 200 && status < 300 && parsed?.ok !== false;
      resolve({ status, ok, body: parsed });
    };

    const reqEmitter = new EventEmitter() as any;
    const fakeReq: any = Object.assign(reqEmitter, {
      app,
      method,
      url: fullUrl,
      originalUrl: fullUrl,
      baseUrl: '',
      path: safePath,
      headers,
      rawHeaders: [],
      httpVersion: '1.1',
      httpVersionMajor: 1,
      httpVersionMinor: 1,
      complete: true,
      readable: false,
      readableEnded: true,
      cookies: parentReq.cookies || {},
      signedCookies: parentReq.signedCookies || {},
      params: {},
      body: spec.body !== undefined ? spec.body : {},
      _body: true,
      ip: parentReq.ip || parentReq.socket?.remoteAddress || '127.0.0.1',
      ips: parentReq.ips || [],
      protocol: parentReq.protocol || 'https',
      secure: Boolean(parentReq.secure),
      socket: {
        remoteAddress: parentReq.socket?.remoteAddress || '127.0.0.1',
        encrypted: Boolean(parentReq.secure)
      },
      connection: {
        remoteAddress: parentReq.socket?.remoteAddress || '127.0.0.1',
        encrypted: Boolean(parentReq.secure)
      },
      get(name: string) {
        return headers[String(name).toLowerCase()];
      },
      header(name: string) {
        return headers[String(name).toLowerCase()];
      },
      is(type: string) {
        return headers['content-type']?.includes(type) ? type : false;
      },
      accepts() {
        return 'json';
      },
      resume() {
        return this;
      },
      pause() {
        return this;
      },
      pipe() {
        return this;
      }
    });

    const respHeaders = new Map<string, any>();
    const chunks: Buffer[] = [];
    const resEmitter = new EventEmitter() as any;
    const fakeRes: any = Object.assign(resEmitter, {
      app,
      req: fakeReq,
      locals: {},
      statusCode: 200,
      statusMessage: 'OK',
      headersSent: false,
      writableEnded: false,
      finished: false,
      setHeader(name: string, val: any) {
        respHeaders.set(String(name).toLowerCase(), val);
        return this;
      },
      getHeader(name: string) {
        return respHeaders.get(String(name).toLowerCase());
      },
      getHeaders() {
        return Object.fromEntries(respHeaders.entries());
      },
      hasHeader(name: string) {
        return respHeaders.has(String(name).toLowerCase());
      },
      removeHeader(name: string) {
        respHeaders.delete(String(name).toLowerCase());
        return this;
      },
      set(name: string | Record<string, any>, val?: any) {
        if (typeof name === 'string') {
          respHeaders.set(name.toLowerCase(), val);
        } else if (name && typeof name === 'object') {
          for (const [k, v] of Object.entries(name)) respHeaders.set(k.toLowerCase(), v);
        }
        return this;
      },
      header(name: string | Record<string, any>, val?: any) {
        return this.set(name, val);
      },
      type(ct: string) {
        respHeaders.set('content-type', ct);
        return this;
      },
      contentType(ct: string) {
        return this.type(ct);
      },
      vary(field: string) {
        const cur = respHeaders.get('vary');
        respHeaders.set('vary', cur ? `${cur}, ${field}` : field);
        return this;
      },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      writeHead(code: number, hdrs?: Record<string, any>) {
        this.statusCode = code;
        if (hdrs && typeof hdrs === 'object') {
          for (const [k, v] of Object.entries(hdrs)) respHeaders.set(k.toLowerCase(), v);
        }
        this.headersSent = true;
        return this;
      },
      write(chunk: any) {
        if (chunk !== undefined && chunk !== null) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
        }
        return true;
      },
      json(payload: any) {
        this.headersSent = true;
        this.writableEnded = true;
        this.finished = true;
        resEmitter.emit('finish');
        finish(this.statusCode, payload);
        return this;
      },
      send(payload?: any) {
        this.headersSent = true;
        this.writableEnded = true;
        this.finished = true;
        resEmitter.emit('finish');
        if (payload !== undefined) {
          finish(this.statusCode, payload);
        } else {
          finish(this.statusCode, Buffer.concat(chunks));
        }
        return this;
      },
      end(payload?: any) {
        if (payload !== undefined && payload !== null) {
          chunks.push(Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8'));
        }
        this.headersSent = true;
        this.writableEnded = true;
        this.finished = true;
        resEmitter.emit('finish');
        finish(this.statusCode, Buffer.concat(chunks));
        return this;
      },
      sendStatus(code: number) {
        this.statusCode = code;
        return this.send({ ok: code >= 200 && code < 300, status: code });
      },
      cookie() {
        return this;
      },
      clearCookie() {
        return this;
      }
    });

    const timeout = setTimeout(() => {
      finish(504, { ok: false, error: 'Internal tool call timed out.' });
    }, 15_000);
    timeout.unref?.();

    const done = (err?: any) => {
      clearTimeout(timeout);
      if (!settled) {
        if (err) {
          finish(Number(err?.status || err?.statusCode) || 500, {
            ok: false,
            error: String(err?.message || 'Internal tool error')
          });
        } else {
          finish(404, { ok: false, error: `Endpoint not found: ${method} ${safePath}` });
        }
      }
    };

    try {
      (app as any)(fakeReq, fakeRes, done);
    } catch (err: any) {
      done(err);
    } finally {
      resEmitter.once('finish', () => clearTimeout(timeout));
    }
  });
}

interface McpToolDef {
  name: string;
  description: string;
  roles: Array<'owner' | 'service'>;
  inputSchema: Record<string, any>;
  toRequest?: (args: Record<string, any>) => InternalCallSpec;
  customExec?: (app: express.Express, req: any, args: Record<string, any>) => Promise<InternalCallResult>;
}

const MCP_TOOLS: McpToolDef[] = [
  {
    name: 'shop_get_capabilities',
    description: 'Discover all live Owner/Manager Hub API endpoints, category IDs, sale themes, and festive page decoration presets.',
    roles: ['owner', 'service'],
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    toRequest: () => ({ method: 'GET', path: '/api/v1/integration/agent-capabilities' })
  },
  {
    name: 'shop_get_overview',
    description: 'Get Owner Hub live dashboard KPIs: today/month/all sales, product/OOS counts, order counts by status, and online/registered customers.',
    roles: ['owner'],
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    toRequest: () => ({ method: 'GET', path: '/api/v1/integration/overview' })
  },
  {
    name: 'shop_get_sales_analytics',
    description: 'Fetch Owner Hub sales analytics: day summary, multi-day sales trend, daily report, or itemized sales ledger.',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: {
        report: {
          type: 'string',
          enum: ['day_summary', 'sales_trend', 'daily_report', 'ledger'],
          description: 'Which analytics report to fetch (default: sales_trend)'
        },
        days: { type: 'number', description: 'Number of days for sales_trend (7, 14, or 30)' },
        date: { type: 'string', description: 'Optional YYYY-MM-DD Nepal date for daily_report' },
        limit: { type: 'number', description: 'Max entries for ledger' }
      }
    },
    toRequest: (args) => {
      const rep = String(args.report || 'sales_trend');
      if (rep === 'day_summary') return { method: 'GET', path: '/api/v1/integration/day-summary' };
      if (rep === 'daily_report') return { method: 'GET', path: '/api/v1/integration/daily-report', query: { date: args.date } };
      if (rep === 'ledger') return { method: 'GET', path: '/api/v1/integration/sales/ledger', query: { limit: args.limit } };
      return { method: 'GET', path: '/api/v1/integration/sales-trend', query: { days: args.days } };
    }
  },
  {
    name: 'shop_get_settings',
    description: 'Read all non-secret Owner Hub store settings (shopName, theme, colors, deliveryFee, SEO & custom domains, policies, animations, hideChatbot, social links).',
    roles: ['owner'],
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    toRequest: () => ({ method: 'GET', path: '/api/v1/integration/settings' })
  },
  {
    name: 'shop_update_settings',
    description: 'Update any non-secret Owner Hub settings (deliveryFee, shopName, theme, colors, seo including canonicalBaseUrl/customDomains, policies, hideChatbot, animations, etc.).',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: {
        settings: {
          type: 'object',
          description: 'Partial StoreSettings object with fields to update'
        }
      },
      required: ['settings']
    },
    toRequest: (args) => ({ method: 'PATCH', path: '/api/v1/integration/settings', body: { settings: args.settings } })
  },
  {
    name: 'shop_get_sales_and_decor',
    description: 'Inspect current store-wide discount, category/festive sale (e.g. Christmas sale), and storefront page decoration status.',
    roles: ['owner'],
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    toRequest: () => ({ method: 'GET', path: '/api/v1/integration/sales' })
  },
  {
    name: 'shop_activate_sale',
    description: 'Activate a festive or category sale (e.g. Christmas sale with snowfall/lights, Dashain, Tihar, Black Friday, or store-wide discount) in a single call.',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: {
        preset: { type: 'string', description: 'Festive preset e.g. christmas, dashain, tihar, black-friday, new-year, valentine, holi, summer, winter' },
        title: { type: 'string', description: 'Optional custom banner title' },
        discountPercent: { type: 'number', description: 'Percentage discount (1-90)' },
        salePrice: { type: 'number', description: 'Optional fixed sale price in NPR' },
        categories: { type: 'array', items: { type: 'string' }, description: 'Category IDs (empty = all categories)' },
        storeWide: { type: 'boolean', description: 'Apply as store-wide discount' },
        hours: { type: 'number', description: 'Optional duration in hours' },
        days: { type: 'number', description: 'Optional duration in days' },
        decoratePage: { type: 'boolean', description: 'Also enable matching festive page decoration (default true when preset is set)' },
        effectLevel: { type: 'string', enum: ['subtle', 'standard', 'festive'], description: 'Decoration intensity' }
      }
    },
    toRequest: (args) => ({ method: 'POST', path: '/api/v1/integration/sales/activate', body: args })
  },
  {
    name: 'shop_stop_sale',
    description: 'Stop active category/festive sale, store-wide discount, and/or page decoration.',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: {
        stopCategorySale: { type: 'boolean' },
        stopStoreDiscount: { type: 'boolean' },
        stopPageDecor: { type: 'boolean' }
      }
    },
    toRequest: (args) => ({ method: 'POST', path: '/api/v1/integration/sales/stop', body: args })
  },
  {
    name: 'shop_update_page_decor',
    description: 'Configure storefront festive page decoration independently (themeId, active/enabled, hangingBarTitle, effectLevel, activationMode).',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: {
        themeId: { type: 'string', description: 'e.g. christmas, dashain, tihar, holi, new-year, none' },
        enabled: { type: 'boolean' },
        hangingBarTitle: { type: 'string' },
        effectLevel: { type: 'string', enum: ['subtle', 'standard', 'festive'] },
        activationMode: { type: 'string', enum: ['manual', 'auto_with_sale', 'scheduled'] }
      }
    },
    toRequest: (args) => ({ method: 'PATCH', path: '/api/v1/integration/page-decor', body: args })
  },
  {
    name: 'shop_list_categories',
    description: 'List all storefront categories and subcategories (including hidden/deleted flags).',
    roles: ['owner', 'service'],
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    toRequest: () => ({ method: 'GET', path: '/api/v1/integration/categories' })
  },
  {
    name: 'shop_create_category',
    description: 'Add a new storefront category with optional subcategories.',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        id: { type: 'string' },
        image: { type: 'string' },
        hidden: { type: 'boolean' },
        subcategories: { type: 'array', items: { type: 'object' } }
      },
      required: ['name']
    },
    toRequest: (args) => ({ method: 'POST', path: '/api/v1/integration/categories', body: args })
  },
  {
    name: 'shop_update_category',
    description: 'Rename, hide/unhide, or add/remove/update subcategories on an existing category.',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Category ID' },
        name: { type: 'string' },
        hidden: { type: 'boolean' },
        image: { type: 'string' },
        addSubcategories: { type: 'array', items: { type: 'object' } },
        removeSubcategoryIds: { type: 'array', items: { type: 'string' } },
        subcategories: { type: 'array', items: { type: 'object' } }
      },
      required: ['id']
    },
    toRequest: (args) => {
      const { id, ...body } = args;
      return { method: 'PATCH', path: `/api/v1/integration/categories/${encodeSegment(id, 'category id')}`, body };
    }
  },
  {
    name: 'shop_delete_category',
    description: 'Soft-delete a category from the storefront.',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Category ID' } },
      required: ['id']
    },
    toRequest: (args) => ({ method: 'DELETE', path: `/api/v1/integration/categories/${encodeSegment(args.id, 'category id')}` })
  },
  {
    name: 'shop_restore_category',
    description: 'Restore a previously deleted category.',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Category ID' } },
      required: ['id']
    },
    toRequest: (args) => ({ method: 'POST', path: `/api/v1/integration/categories/${encodeSegment(args.id, 'category id')}/restore` })
  },
  {
    name: 'shop_reorder_categories',
    description: 'Reorder storefront categories by passing an ordered array of category IDs.',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: { order: { type: 'array', items: { type: 'string' } } },
      required: ['order']
    },
    toRequest: (args) => ({ method: 'PUT', path: '/api/v1/integration/categories/reorder', body: { order: args.order } })
  },
  {
    name: 'shop_list_catalog',
    description: 'List product groups or flat products in the catalog with prices, stock, sizes, and codes.',
    roles: ['owner', 'service'],
    inputSchema: {
      type: 'object',
      properties: {
        view: { type: 'string', enum: ['groups', 'products'], description: 'Return grouped catalog or flat product list (default: groups)' },
        category: { type: 'string', description: 'Optional category filter' },
        search: { type: 'string', description: 'Optional search text' }
      }
    },
    toRequest: (args) => ({
      method: 'GET',
      path: args.view === 'products' ? '/api/v1/integration/products' : '/api/v1/integration/groups',
      query: { category: args.category, search: args.search }
    })
  },
  {
    name: 'shop_manage_group',
    description: 'Create, update, or delete a product group.',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'update', 'delete'] },
        id: { type: 'string', description: 'Group ID (required for update/delete)' },
        payload: { type: 'object', description: 'Group fields (name, category, subcategory, gender, defaultPrice, items)' }
      },
      required: ['action']
    },
    toRequest: (args) => {
      if (args.action === 'create') return { method: 'POST', path: '/api/v1/integration/groups', body: args.payload || {} };
      if (args.action === 'update') {
        return { method: 'PATCH', path: `/api/v1/integration/groups/${encodeSegment(args.id, 'group id')}`, body: args.payload || {} };
      }
      return { method: 'DELETE', path: `/api/v1/integration/groups/${encodeSegment(args.id, 'group id')}` };
    }
  },
  {
    name: 'shop_manage_product',
    description: 'Create, update (price, stock, sizes, description, OOS), or delete an individual product.',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'update', 'delete'] },
        id: { type: 'string', description: 'Product ID (required for update/delete)' },
        payload: { type: 'object', description: 'Product fields (groupId, name, price, category, availableSizes, isOutOfStock, stockQty, description)' }
      },
      required: ['action']
    },
    toRequest: (args) => {
      if (args.action === 'create') return { method: 'POST', path: '/api/v1/integration/products', body: args.payload || {} };
      if (args.action === 'update') {
        return { method: 'PATCH', path: `/api/v1/integration/products/${encodeSegment(args.id, 'product id')}`, body: args.payload || {} };
      }
      return { method: 'DELETE', path: `/api/v1/integration/products/${encodeSegment(args.id, 'product id')}` };
    }
  },
  {
    name: 'shop_manage_trash',
    description: 'List deleted items in the recycle bin or restore a deleted product/group by trash ID.',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'restore'] },
        id: { type: 'string', description: 'Trash item ID (required when action=restore)' }
      },
      required: ['action']
    },
    toRequest: (args) =>
      args.action === 'restore'
        ? { method: 'POST', path: `/api/v1/integration/trash/${encodeSegment(args.id, 'trash id')}/restore` }
        : { method: 'GET', path: '/api/v1/integration/trash' }
  },
  {
    name: 'shop_list_orders',
    description: 'List customer orders with optional status filter (pending, accepted, out_for_delivery, completed, cancelled, rejected).',
    roles: ['owner', 'service'],
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string' },
        limit: { type: 'number' }
      }
    },
    toRequest: (args) => ({ method: 'GET', path: '/api/v1/integration/orders', query: { status: args.status, limit: args.limit } })
  },
  {
    name: 'shop_order_action',
    description: 'Manage an order: accept, reject, dispatch, complete, cancel, add internal notes, message customer, or assign a delivery driver.',
    roles: ['owner', 'service'],
    inputSchema: {
      type: 'object',
      properties: {
        orderId: { type: 'string' },
        operation: { type: 'string', enum: ['status_action', 'add_note', 'send_message', 'assign_driver'] },
        payload: { type: 'object', description: 'Operation body (e.g. { action: "accept" } or { text: "..." } or { driverPhone: "..." })' }
      },
      required: ['orderId', 'operation', 'payload']
    },
    toRequest: (args) => {
      const id = encodeSegment(args.orderId, 'order id');
      if (args.operation === 'add_note') return { method: 'PATCH', path: `/api/v1/integration/orders/${id}/notes`, body: args.payload };
      if (args.operation === 'send_message') return { method: 'POST', path: `/api/v1/integration/orders/${id}/message`, body: args.payload };
      if (args.operation === 'assign_driver') return { method: 'POST', path: `/api/v1/integration/orders/${id}/assign-driver`, body: args.payload };
      return { method: 'POST', path: `/api/v1/integration/orders/${id}/action`, body: args.payload };
    }
  },
  {
    name: 'shop_list_drivers',
    description: 'List delivery drivers and active assignments.',
    roles: ['owner', 'service'],
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    toRequest: () => ({ method: 'GET', path: '/api/v1/integration/drivers' })
  },
  {
    name: 'shop_list_messages',
    description: 'Read customer direct chat inbox threads or open a specific customer conversation by customerNumber.',
    roles: ['owner', 'service'],
    inputSchema: {
      type: 'object',
      properties: {
        customerNumber: { type: 'string', description: 'Optional customerNumber to view one specific thread' },
        channel: { type: 'string', enum: ['owner', 'manager', 'all'] }
      }
    },
    toRequest: (args) =>
      args.customerNumber
        ? {
            method: 'GET',
            path: `/api/v1/integration/messages/${encodeSegment(args.customerNumber, 'customer number')}`,
            query: { channel: args.channel }
          }
        : { method: 'GET', path: '/api/v1/integration/messages', query: { channel: args.channel } }
  },
  {
    name: 'shop_reply_message',
    description: 'Reply to a customer direct chat thread or mark a thread as read.',
    roles: ['owner', 'service'],
    inputSchema: {
      type: 'object',
      properties: {
        customerNumber: { type: 'string' },
        action: { type: 'string', enum: ['reply', 'mark_read'], description: 'Default: reply' },
        text: { type: 'string', description: 'Reply message text (required for reply)' },
        channel: { type: 'string', enum: ['owner', 'manager'], description: 'Channel (manager keys are always forced to manager)' }
      },
      required: ['customerNumber']
    },
    toRequest: (args) => {
      const num = encodeSegment(args.customerNumber, 'customer number');
      if (args.action === 'mark_read') {
        return { method: 'POST', path: `/api/v1/integration/messages/${num}/read`, body: { channel: args.channel } };
      }
      return { method: 'POST', path: `/api/v1/integration/messages/${num}/reply`, body: { text: args.text, channel: args.channel } };
    }
  },
  {
    name: 'shop_manage_promos',
    description: 'List, create, pause/update, or delete promo codes.',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'create', 'update', 'delete'] },
        id: { type: 'string', description: 'Promo ID (required for update/delete)' },
        payload: { type: 'object' }
      },
      required: ['action']
    },
    toRequest: (args) => {
      if (args.action === 'create') return { method: 'POST', path: '/api/v1/integration/promos', body: args.payload || {} };
      if (args.action === 'update') {
        return { method: 'PATCH', path: `/api/v1/integration/promos/${encodeSegment(args.id, 'promo id')}`, body: args.payload || {} };
      }
      if (args.action === 'delete') {
        return { method: 'DELETE', path: `/api/v1/integration/promos/${encodeSegment(args.id, 'promo id')}` };
      }
      return { method: 'GET', path: '/api/v1/integration/promos' };
    }
  },
  {
    name: 'shop_manage_feedback',
    description: 'List product reviews/feedback, hide/unhide a review, or delete a review.',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'moderate', 'delete'] },
        id: { type: 'string', description: 'Feedback ID (for moderate/delete)' },
        hidden: { type: 'boolean', description: 'Whether to hide the review (for moderate)' }
      },
      required: ['action']
    },
    toRequest: (args) => {
      if (args.action === 'moderate') {
        return { method: 'PATCH', path: `/api/v1/integration/feedback/${encodeSegment(args.id, 'feedback id')}`, body: { hidden: Boolean(args.hidden) } };
      }
      if (args.action === 'delete') {
        return { method: 'DELETE', path: `/api/v1/integration/feedback/${encodeSegment(args.id, 'feedback id')}` };
      }
      return { method: 'GET', path: '/api/v1/integration/feedback' };
    }
  },
  {
    name: 'shop_manage_reports',
    description: 'List customer problem reports or dismiss a report by ID.',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'dismiss'] },
        id: { type: 'string', description: 'Report ID (for dismiss)' }
      },
      required: ['action']
    },
    toRequest: (args) =>
      args.action === 'dismiss'
        ? { method: 'DELETE', path: `/api/v1/integration/reports/${encodeSegment(args.id, 'report id')}` }
        : { method: 'GET', path: '/api/v1/integration/reports' }
  },
  {
    name: 'shop_manage_blacklist',
    description: 'List blacklisted customers/phones/emails, blacklist an identity, or remove from blacklist.',
    roles: ['owner'],
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add', 'remove'] },
        payload: { type: 'object', description: '{ customerNumber?, phone?, email?, reason? }' }
      },
      required: ['action']
    },
    toRequest: (args) => {
      if (args.action === 'add') return { method: 'POST', path: '/api/v1/integration/blacklist', body: args.payload || {} };
      if (args.action === 'remove') return { method: 'DELETE', path: '/api/v1/integration/blacklist', body: args.payload || {} };
      return { method: 'GET', path: '/api/v1/integration/blacklist' };
    }
  },
  {
    name: 'shop_batch_actions',
    description: 'Execute up to 15 Owner/Manager Hub API operations sequentially in a single tool call to avoid repeated round-trips.',
    roles: ['owner', 'service'],
    inputSchema: {
      type: 'object',
      properties: {
        stopOnError: { type: 'boolean', description: 'Stop executing remaining actions if one fails (default: false)' },
        actions: {
          type: 'array',
          maxItems: MAX_BATCH_ACTIONS,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              method: { type: 'string', enum: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] },
              path: { type: 'string', description: 'Must start with /api/v1/integration/' },
              query: { type: 'object' },
              body: {}
            },
            required: ['method', 'path']
          }
        }
      },
      required: ['actions']
    },
    customExec: async (app, req, args) => executeBatchActions(app, req, args)
  }
];

const TOOL_BY_NAME = new Map<string, McpToolDef>(MCP_TOOLS.map((t) => [t.name, t]));

async function executeBatchActions(app: express.Express, req: any, rawBody: any): Promise<InternalCallResult> {
  const actions = Array.isArray(rawBody?.actions) ? rawBody.actions : null;
  if (!actions || actions.length === 0) {
    return { status: 400, ok: false, body: { ok: false, error: 'Provide a non-empty actions array (1-15 items).' } };
  }
  if (actions.length > MAX_BATCH_ACTIONS) {
    return { status: 400, ok: false, body: { ok: false, error: `Maximum ${MAX_BATCH_ACTIONS} actions allowed per batch.` } };
  }
  const stopOnError = Boolean(rawBody?.stopOnError);
  const results: Array<{ id: string; method: string; path: string; status: number; ok: boolean; body: any }> = [];
  let succeeded = 0;
  let failed = 0;

  for (let i = 0; i < actions.length; i++) {
    const item = actions[i] || {};
    const id = String(item.id || `step_${i + 1}`);
    const method = String(item.method || 'GET').toUpperCase();
    const rawPath = String(item.path || '');
    const safePath = sanitizeInternalIntegrationPath(rawPath);
    if (!safePath || !ALLOWED_METHODS.has(method)) {
      const errBody = { ok: false, error: !safePath ? 'Invalid or forbidden path (only /api/v1/integration/* allowed).' : `Unsupported method: ${method}` };
      results.push({ id, method, path: rawPath, status: 400, ok: false, body: errBody });
      failed++;
      if (stopOnError) break;
      continue;
    }
    const r = await invokeInternalApi(app, req, {
      method: method as InternalCallSpec['method'],
      path: safePath,
      query: item.query && typeof item.query === 'object' ? item.query : undefined,
      body: item.body
    });
    results.push({ id, method, path: safePath, status: r.status, ok: r.ok, body: r.body });
    if (r.ok) succeeded++;
    else {
      failed++;
      if (stopOnError) break;
    }
  }

  return {
    status: 200,
    ok: failed === 0,
    body: {
      ok: failed === 0,
      total: results.length,
      succeeded,
      failed,
      results
    }
  };
}

function jsonRpcResult(id: any, result: any) {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcError(id: any, code: number, message: string, data?: any) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data !== undefined ? { data } : {}) } };
}

export function registerMcpAndBatchRoutes(app: express.Express, deps: McpServerDeps): void {
  const { requireRole, getSessionFromRequest, shared } = deps;
  const getOrigin = (req: any): string =>
    deps.getPublicOrigin
      ? deps.getPublicOrigin(req)
      : resolvePublicOrigin(req, process.env.APP_URL, shared.settings);

  // OAuth 2.1 / RFC 9728-aware auth middleware for /api/v1/mcp:
  // emits WWW-Authenticate pointing at Protected Resource Metadata so Gemini & other
  // standard MCP OAuth clients automatically launch the browser Sign In & Approve flow.
  const requireMcpAuth = (req: any, res: any, next: express.NextFunction) => {
    const session = getSessionFromRequest(req);
    if (!session) {
      const origin = getOrigin(req);
      res.setHeader(
        'WWW-Authenticate',
        `Bearer realm="mcp", resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="owner manager"`
      );
      res.setHeader('Cache-Control', 'no-store');
      return res.status(401).json({
        ok: false,
        error: 'Authentication required. Connect via OAuth 2.1 or pass a valid X-Integration-Key header.',
        resource_metadata: `${origin}/.well-known/oauth-protected-resource`
      });
    }
    if (session.role !== 'owner' && session.role !== 'service') {
      return res.status(403).json({ ok: false, error: 'Owner or Manager access is required.' });
    }
    return next();
  };

  // 1. Multi-Action Batch Endpoint: executes up to 15 /api/v1/integration/* calls in one round-trip
  app.post('/api/v1/integration/batch', requireRole('owner', 'service'), async (req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const out = await executeBatchActions(app, req, req.body);
    return res.status(out.status).json(out.body);
  });

  // 2. MCP Streamable HTTP Discovery / SSE endpoint
  app.get('/api/v1/mcp', requireMcpAuth, (req: any, res: any) => {
    const session = getSessionFromRequest(req);
    const role: 'owner' | 'service' = session?.role === 'owner' ? 'owner' : 'service';
    const accept = String(req.get?.('accept') || '');
    if (accept.includes('text/event-stream')) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('MCP-Protocol-Version', SUPPORTED_PROTOCOL_VERSIONS[0]);
      res.flushHeaders?.();
      res.write(`: connected (${role})\n\n`);
      const keepalive = setInterval(() => {
        try { res.write(': ping\n\n'); } catch { /* closed */ }
      }, 25_000);
      keepalive.unref?.();
      req.on('close', () => clearInterval(keepalive));
      return;
    }
    const tools = MCP_TOOLS.filter((t) => t.roles.includes(role));
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('MCP-Protocol-Version', SUPPORTED_PROTOCOL_VERSIONS[0]);
    return res.json({
      ok: true,
      protocol: 'mcp',
      transport: 'streamable-http',
      endpoint: '/api/v1/mcp',
      protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
      serverInfo: {
        name: `${String(shared.settings?.shopName || SHOP.appName || 'Shop').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-mcp`,
        version: '1.0.0'
      },
      role,
      toolCount: tools.length
    });
  });

  // 3. MCP Session Close (Streamable HTTP spec)
  app.delete('/api/v1/mcp', requireMcpAuth, (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ ok: true });
  });

  // 4. MCP Streamable HTTP JSON-RPC 2.0 Endpoint
  app.post('/api/v1/mcp', requireMcpAuth, async (req: any, res: any) => {
    const session = getSessionFromRequest(req);
    const role: 'owner' | 'service' = session?.role === 'owner' ? 'owner' : 'service';
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('MCP-Protocol-Version', SUPPORTED_PROTOCOL_VERSIONS[0]);

    const handleSingle = async (msg: any): Promise<any | null> => {
      if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
        return jsonRpcError(msg?.id ?? null, -32600, 'Invalid JSON-RPC 2.0 request.');
      }
      const { id, method, params } = msg;
      const isNotification = id === undefined;

      if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
        return null;
      }

      if (method === 'ping') {
        return isNotification ? null : jsonRpcResult(id, {});
      }

      if (method === 'initialize') {
        const reqVersion = String(params?.protocolVersion || '');
        const protocolVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(reqVersion)
          ? reqVersion
          : SUPPORTED_PROTOCOL_VERSIONS[0];
        return jsonRpcResult(id, {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { listChanged: false },
            prompts: { listChanged: false }
          },
          serverInfo: {
            name: 'shop-owner-hub-mcp',
            version: '1.0.0'
          },
          instructions:
            role === 'owner'
              ? 'Full Owner Hub MCP server. Call typed tools directly (no shell/Python scripts needed). Use shop_batch_actions to combine multiple actions in one step.'
              : 'Manager Hub MCP server. Call typed order, driver, catalog read, and customer chat tools directly.'
        });
      }

      if (method === 'resources/list') {
        return isNotification ? null : jsonRpcResult(id, { resources: [] });
      }

      if (method === 'prompts/list') {
        return isNotification ? null : jsonRpcResult(id, { prompts: [] });
      }

      if (method === 'tools/list') {
        const tools = MCP_TOOLS.filter((t) => t.roles.includes(role)).map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema
        }));
        return isNotification ? null : jsonRpcResult(id, { tools });
      }

      if (method === 'tools/call') {
        const toolName = String(params?.name || '').trim();
        const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        const def = TOOL_BY_NAME.get(toolName);
        if (!def) {
          return jsonRpcError(id, -32602, `Unknown tool: ${toolName}`);
        }
        if (!def.roles.includes(role)) {
          return jsonRpcError(id, -32003, `Tool '${toolName}' requires an Owner API key.`);
        }
        try {
          const result = def.customExec
            ? await def.customExec(app, req, toolArgs)
            : await invokeInternalApi(app, req, def.toRequest!(toolArgs));
          const payload = result.body && typeof result.body === 'object' ? result.body : { ok: result.ok, result: result.body };
          return jsonRpcResult(id, {
            content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
            structuredContent: payload,
            isError: !result.ok
          });
        } catch (err: any) {
          return jsonRpcResult(id, {
            content: [{ type: 'text', text: JSON.stringify({ ok: false, error: String(err?.message || 'Tool execution error') }) }],
            isError: true
          });
        }
      }

      return isNotification ? null : jsonRpcError(id, -32601, `Method not found: ${method}`);
    };

    const payload = req.body;
    if (Array.isArray(payload)) {
      if (payload.length === 0) {
        return res.status(400).json(jsonRpcError(null, -32600, 'Empty JSON-RPC batch.'));
      }
      if (payload.length > MAX_BATCH_ACTIONS) {
        return res.status(400).json(jsonRpcError(null, -32600, `JSON-RPC batch limited to ${MAX_BATCH_ACTIONS} requests.`));
      }
      const replies = (await Promise.all(payload.map((m) => handleSingle(m)))).filter((r) => r !== null);
      if (replies.length === 0) return res.status(202).end();
      return res.status(200).json(replies);
    }

    const reply = await handleSingle(payload);
    if (reply === null) return res.status(202).end();
    return res.status(200).json(reply);
  });
}
