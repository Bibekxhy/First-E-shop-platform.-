/**
 * Full Owner Hub AI Agent & Integration REST API (`/api/v1/integration/*`).
 *
 * Gives an Owner-level Integration API key (`int_...`, role: 'owner') complete,
 * ergonomic, validated, audit-logged control over every Owner Hub capability:
 *   - AI Agent self-discovery manifest (`/agent-capabilities`)
 *   - Full shop settings read/patch (`/settings`) — non-secret fields via putSettingsHandler
 *   - Festive & Category Sales + Page Decorations (`/sales`, `/sales/activate`, `/sales/stop`, `/page-decor`)
 *   - Categories & Subcategories CRUD + Reorder + Restore (`/categories`, `/categories/:id`, `/categories/:id/restore`, `/categories/reorder`)
 *   - Customer Messages & Support Inbox (`/messages`, `/messages/:customerNumber`, `/reply`, `/read`)
 *   - Product Groups CRUD (`/groups`, `/groups/:id`)
 *   - Promo Codes CRUD (`/promos`, `/promos/:id`)
 *   - Reviews / Feedback Moderation (`/feedback`, `/feedback/:id`)
 *   - Problem Reports (`/reports`, `/reports/:id`)
 *   - Blacklist Management (`/blacklist`)
 *   - Sales Ledger & Recycle Bin (`/sales/ledger`, `/trash`, `/trash/:id/restore`)
 *
 * Security invariants:
 *   - Never exposes or mutates SECRET_SETTING_KEYS (passwords, recovery secrets, PIN hashes).
 *   - Authentication, password changes, full catalog wipes/restores, and API key creation
 *     remain strictly blocked for API keys by API_KEY_BLOCKED in server.ts.
 *   - Manager-level (`service`) keys are strictly rejected from owner-only endpoints and
 *     restricted to the `manager` channel on `/messages`.
 */
import crypto from 'crypto';
import type express from 'express';
import { SALE_THEMES, DEFAULT_SALE_THEME, saleThemeById } from '../../data/saleThemes.ts';
import {
  PAGE_DECOR_THEMES,
  PAGE_DECOR_MAP,
  DEFAULT_PAGE_DECOR,
  getDefaultHangingBarTitle,
  sanitizePageDecor,
  getActiveDiscountSummaryLabel,
  type PageDecorActivationMode,
  type PageDecorEffectLevel
} from '../../data/pageDecorThemes.ts';
import { categorySaleLive, TIMER_UNIT_MS, type CategorySale } from '../../utils/pricing.ts';
import {
  resolveCategories,
  categoriesToTree,
  sanitizeCategoryTree,
  newCategoryId,
  newSubcategoryId,
  defaultSubId,
  type CategoryNode,
  type SubcategoryNode
} from '../../data/categories.ts';
import { publicSettings, SECRET_SETTING_KEYS } from '../storeHelpers.ts';
import {
  pruneExpiredDirectChats,
  findCustomerThreads,
  findThreadForCustomer,
  appendDirectChatMessage,
  markDirectChatRead as markDirectChatThreadRead,
  normalizeDirectChatChannel,
  cleanDirectChatText,
  customerOrderNumbers
} from '../directChat.ts';
import { sendCustomerDirectPush } from '../../push/serverPush.ts';
import { assignProductCodes } from '../../utils/productCode.ts';
import { assignProductSlugs } from '../../utils/productSlug.ts';
import { diffDeleted, applyRecovery } from '../../ops/trash.ts';
import { waitingFor } from '../stockHold.ts';
import {
  normalizePromoCode,
  validatePromoDraft,
  isPromoExpired,
  type PromoCode
} from '../../utils/promos.ts';
import { ownerList, setHidden as setFeedbackHidden, removeReview as removeFeedbackReview } from '../feedback.ts';
import { groupReports } from '../reportGroups.ts';
import { summarizeSales, pruneSalesLedgerBeforeReset } from '../salesLedger.ts';
import { isSupabaseConfigured, sanitizeErr } from '../../db/supabaseAdmin.ts';
import {
  syncCatalogToSupabase,
  upsertDirectChatMessageInSupabase,
  markDirectChatReadInSupabase,
  upsertPromoInSupabase,
  deletePromoInSupabase,
  upsertFeedbackInSupabase,
  deleteFeedbackInSupabase,
  syncReportsInSupabase,
  saveBlacklistStateInSupabase,
  deleteAuthSessionsInSupabase,
  upsertRevokedSessionInSupabase
} from '../../db/supabaseRepo.ts';
import { enqueueSupabaseWrite } from '../../db/supabaseWriteQueue.ts';

export interface OwnerAgentApiDeps {
  requireRole: (...roles: Array<'owner' | 'service' | 'customer'>) => any;
  getSessionFromRequest: (req: any) => any;
  shared: any;
  flushShared: () => boolean;
  flushSharedAsync?: () => Promise<boolean>;
  persistShared: () => void;
  broadcastRealtimeSync: (payload?: any) => void;
  putSettingsHandler: (req: any, res: any) => Promise<any>;
  repriceOpenOrders: () => void;
  purgeExpiredOrders: () => void;
  trash: any;
  productNameOf: (pid: string) => string;
  pushCustomerNow: (reason: string) => void;
  findCustomerByNumber?: (num: string) => any;
  invalidateCustomerIndex?: () => void;
  normalizePhoneKey: (phone: unknown) => string;
  normalizeEmailKey: (email: unknown) => string;
  findBlacklistPhoneEntry: (phone: unknown) => any;
  findBlacklistEmailEntry: (email: unknown) => any;
  sessions: Map<string, any>;
  blacklistedTokenInfo: Map<string, { at: number; reason?: string }>;
  persistSessions: () => void;
  persistBlacklistedTokens: () => void;
  presence: Map<string, any>;
  prunePresence: () => void;
  digitsOf: (v: unknown) => string;
}

const DECOR_ALIASES: Record<string, string> = {
  xmas: 'christmas',
  'merry christmas': 'christmas',
  christmas: 'christmas',
  'christmas sale': 'christmas',
  dashain: 'dashain',
  dasain: 'dashain',
  tihar: 'tihar',
  diwali: 'tihar',
  deepawali: 'tihar',
  teej: 'teej',
  holi: 'holi',
  fagu: 'holi',
  'nepali new year': 'nepali-new-year',
  'new year': 'english-new-year',
  'english new year': 'english-new-year',
  lhosar: 'lhosar',
  chhath: 'chhath',
  'maghe sankranti': 'maghe-sankranti',
  shivaratri: 'maha-shivaratri',
  'maha shivaratri': 'maha-shivaratri',
  'buddha jayanti': 'buddha-jayanti',
  eid: 'eid',
  'eid mubarak': 'eid',
  'black friday': 'black-friday',
  wedding: 'wedding-season',
  bihe: 'wedding-season',
  'wedding season': 'wedding-season',
  valentine: 'valentines',
  valentines: 'valentines',
  "valentine's": 'valentines',
  "valentine's day": 'valentines',
  "mother's day": 'mothers-day',
  'mothers day': 'mothers-day',
  "father's day": 'fathers-day',
  'fathers day': 'fathers-day',
  winter: 'winter-sale',
  'winter sale': 'winter-sale',
  summer: 'summer-monsoon',
  monsoon: 'summer-monsoon',
  'summer sale': 'summer-monsoon',
  clearance: 'mega-clearance',
  'mega clearance': 'mega-clearance',
  anniversary: 'anniversary',
  default: 'default',
  none: 'default'
};

function resolveDecorThemeId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  if (PAGE_DECOR_MAP.has(trimmed)) return trimmed;
  const normalized = trimmed.replace(/[_]+/g, ' ').replace(/\s+/g, ' ');
  if (DECOR_ALIASES[normalized]) return DECOR_ALIASES[normalized];
  const dashed = normalized.replace(/\s+/g, '-');
  if (PAGE_DECOR_MAP.has(dashed)) return dashed;
  const byName = PAGE_DECOR_THEMES.find(
    (t) =>
      t.name.toLowerCase() === normalized ||
      t.shortName.toLowerCase() === normalized ||
      t.id === dashed
  );
  return byName ? byName.id : null;
}

const cleanShortText = (v: unknown, max: number) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

export function registerOwnerAgentApiRoutes(app: any, deps: OwnerAgentApiDeps): void {
  const {
    requireRole,
    getSessionFromRequest,
    shared,
    flushShared,
    flushSharedAsync,
    persistShared,
    broadcastRealtimeSync,
    putSettingsHandler,
    repriceOpenOrders,
    purgeExpiredOrders,
    trash,
    productNameOf,
    pushCustomerNow,
    findCustomerByNumber,
    invalidateCustomerIndex,
    normalizePhoneKey,
    normalizeEmailKey,
    findBlacklistPhoneEntry,
    findBlacklistEmailEntry,
    sessions,
    blacklistedTokenInfo,
    persistSessions,
    persistBlacklistedTokens,
    presence,
    prunePresence,
    digitsOf
  } = deps;

  const saveDiskAsync = async (): Promise<boolean> =>
    typeof flushSharedAsync === 'function' ? await flushSharedAsync() : Boolean(flushShared());

  const lookupCustomerByNumber = (num: string) =>
    typeof findCustomerByNumber === 'function'
      ? findCustomerByNumber(num)
      : (shared.customers || []).find((c: any) => c && c.customerNumber === num) || null;

  const SECRET_SETTING_KEY_SET = new Set<string>(SECRET_SETTING_KEYS);

  /** Delegate a settings patch through the canonical putSettingsHandler so every sanitizer, repricing hook, Supabase sync, and SSE broadcast runs identically to the web Owner Hub. */
  const applySettingsPatch = async (
    req: express.Request,
    patch: Record<string, unknown>
  ): Promise<{ ok: true; body: any } | { ok: false; status: number; error: string }> => {
    const safePatch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch)) {
      if (SECRET_SETTING_KEY_SET.has(k)) continue;
      safePatch[k] = v;
    }
    let inner: { status: number; body: any } = { status: 200, body: null };
    const fakeRes: any = {
      status(code: number) {
        inner.status = code;
        return fakeRes;
      },
      json(body: any) {
        inner.body = body;
        return fakeRes;
      },
      setHeader() {
        return fakeRes;
      },
      set() {
        return fakeRes;
      }
    };
    const fakeReq: any = Object.create(req);
    fakeReq.body = { settings: safePatch };
    await putSettingsHandler(fakeReq, fakeRes);
    if (inner.status >= 400 || !inner.body?.ok) {
      return {
        ok: false,
        status: inner.status >= 400 ? inner.status : 500,
        error: inner.body?.error || 'Could not save settings right now. Please try again.'
      };
    }
    return { ok: true, body: inner.body };
  };

  const countProductsByCategory = (): Map<string, number> => {
    const counts = new Map<string, number>();
    for (const g of shared.groups || []) {
      for (const it of g?.items || []) {
        if (!it?.id) continue;
        const cat = String(it.category || g?.category || '').trim();
        if (cat) counts.set(cat, (counts.get(cat) || 0) + 1);
      }
    }
    return counts;
  };

  const formatCategoryList = () => {
    const counts = countProductsByCategory();
    return resolveCategories(shared.settings).map((c) => ({
      ...c,
      productCount: counts.get(c.id) || 0
    }));
  };

  const revokeCustomerSessions = (
    customerNumber?: string,
    phone?: string,
    email?: string,
    reason?: string
  ): number => {
    const targetNum = String(customerNumber || '').trim();
    const targetPhone = normalizePhoneKey(phone);
    const targetEmail = normalizeEmailKey(email);
    const nowMs = Date.now();
    let revoked = 0;
    const deletedTokens: string[] = [];
    for (const [tok, sess] of sessions.entries()) {
      if (sess.role !== 'customer') continue;
      const acct = sess.customerNumber ? lookupCustomerByNumber(sess.customerNumber) : null;
      const matchesNum = Boolean(targetNum && sess.customerNumber === targetNum);
      const matchesPhone = Boolean(targetPhone && acct && normalizePhoneKey(acct.phone) === targetPhone);
      const matchesEmail = Boolean(targetEmail && acct && normalizeEmailKey(acct.email) === targetEmail);
      if (matchesNum || matchesPhone || matchesEmail) {
        sessions.delete(tok);
        deletedTokens.push(tok);
        blacklistedTokenInfo.set(tok, { at: nowMs, ...(reason ? { reason } : {}) });
        revoked++;
      }
    }
    if (revoked > 0) {
      persistSessions();
      persistBlacklistedTokens();
      if (isSupabaseConfigured()) {
        const blReason = reason || '';
        enqueueSupabaseWrite(
          `session_del_batch:${nowMs}`,
          () => deleteAuthSessionsInSupabase(deletedTokens),
          { label: 'agentBlacklistDeleteSessions' }
        );
        for (const tok of deletedTokens) {
          enqueueSupabaseWrite(
            `session_revoked:${tok}`,
            () => upsertRevokedSessionInSupabase(tok, 'blacklisted', nowMs, blReason),
            { label: 'agentBlacklistRevokeSession' }
          );
        }
      }
    }
    if (targetNum && presence.has(targetNum)) {
      presence.delete(targetNum);
    }
    prunePresence();
    return revoked;
  };

  // =========================================================================
  // 1. AI AGENT CAPABILITIES MANIFEST (Owner & Manager aware)
  // =========================================================================
  app.get('/api/v1/integration/agent-capabilities', requireRole('owner', 'service'), (req: any, res: any) => {
    const session = getSessionFromRequest(req);
    const isOwner = session?.role === 'owner';
    const st: any = shared.settings || {};

    const managerCapabilities = [
      {
        area: 'Overview & Analytics',
        endpoints: [
          { method: 'GET', path: '/api/v1/integration/whoami', summary: 'Verify API key identity, role, and scope' },
          { method: 'GET', path: '/api/v1/integration/overview', summary: 'Live shop KPIs, order counts, sales totals, and online customers' },
          { method: 'GET', path: '/api/v1/integration/day-summary', summary: 'Today sales, order breakdown, and activity summary' }
        ]
      },
      {
        area: 'Orders & Delivery',
        endpoints: [
          { method: 'GET', path: '/api/v1/integration/orders', summary: 'List/search orders (status, q, limit, offset)' },
          { method: 'GET', path: '/api/v1/integration/orders-activity', summary: 'Recent order timeline and action history' },
          { method: 'POST', path: '/api/v1/integration/orders/:id/action', summary: 'Accept, decline, mark out_for_delivery, complete, or return an order' },
          { method: 'PATCH', path: '/api/v1/integration/orders/:id/notes', summary: 'Update staff notes on an order' },
          { method: 'POST', path: '/api/v1/integration/orders/:id/message', summary: 'Send a direct order notification message to the customer' },
          { method: 'POST', path: '/api/v1/integration/orders/:id/assign-driver', summary: 'Assign a delivery driver to an order' },
          { method: 'GET', path: '/api/v1/integration/drivers', summary: 'List delivery drivers' },
          { method: 'POST', path: '/api/v1/integration/drivers', summary: 'Create a delivery driver' }
        ]
      },
      {
        area: 'Customer Direct Messages (Inbox)',
        endpoints: [
          { method: 'GET', path: '/api/v1/integration/messages', summary: 'List customer direct-chat threads (?channel=all|owner|manager&unreadOnly=1)' },
          { method: 'GET', path: '/api/v1/integration/messages/:customerNumber', summary: 'Read full conversation history for a customer' },
          { method: 'POST', path: '/api/v1/integration/messages/:customerNumber/reply', summary: 'Reply to a customer message (triggers live sync & push notification)' },
          { method: 'POST', path: '/api/v1/integration/messages/:customerNumber/read', summary: 'Mark customer message thread(s) as read' }
        ]
      },
      {
        area: 'Native AI Agent Transports (MCP & Multi-Action Batch)',
        endpoints: [
          { method: 'POST', path: '/api/v1/mcp', summary: 'Remote MCP (Model Context Protocol) Streamable HTTP JSON-RPC 2.0 endpoint exposing typed Owner/Manager Hub tools without shell commands' },
          { method: 'GET', path: '/api/v1/mcp', summary: 'MCP server discovery metadata (or SSE stream when Accept: text/event-stream)' },
          { method: 'DELETE', path: '/api/v1/mcp', summary: 'Close MCP Streamable HTTP session' },
          { method: 'POST', path: '/api/v1/integration/batch', summary: 'Run up to 15 /api/v1/integration/* actions sequentially in a single authenticated request' }
        ]
      }
    ];

    const ownerOnlyCapabilities = [
      {
        area: 'Full Owner Hub Settings',
        endpoints: [
          { method: 'GET', path: '/api/v1/integration/settings', summary: 'Read all non-secret Owner Hub settings (theme, colors, delivery fee, SEO, policies, social links, animations, chatbot toggle, sales, decor)' },
          { method: 'PATCH', path: '/api/v1/integration/settings', summary: 'Update any non-secret Owner Hub setting with full server validation and live storefront sync' },
          { method: 'GET', path: '/api/v1/integration/shop', summary: 'Read core shop contact details & policies' },
          { method: 'PATCH', path: '/api/v1/integration/shop', summary: 'Update shop contact details & policies' }
        ]
      },
      {
        area: 'Festive & Category Sales + Page Decorations',
        endpoints: [
          { method: 'GET', path: '/api/v1/integration/sales', summary: 'Inspect active category sale, store-wide discount, festive page decor, and all available sale/decor theme presets' },
          {
            method: 'POST',
            path: '/api/v1/integration/sales/activate',
            summary: 'One-call launcher to toggle/configure any festive or category sale (e.g., Christmas Sale with snowfall decor, Dashain, Tihar, Black Friday, or custom % off / flat Rs. price)',
            exampleBody: {
              preset: 'christmas',
              discountPercent: 25,
              allCategories: true,
              hours: 72,
              decoratePage: true,
              decorEffectLevel: 'festive',
              customTitle: 'Merry Christmas Sale'
            }
          },
          { method: 'POST', path: '/api/v1/integration/sales/stop', summary: 'Stop active category sale, store-wide discount, and/or reset festive page decor' },
          { method: 'PATCH', path: '/api/v1/integration/page-decor', summary: 'Independently configure storefront festive theme, snowfall/particles effectLevel, customTitle, customYear, and activationMode' },
          { method: 'GET', path: '/api/v1/integration/sales/ledger', summary: 'View full completed sales ledger and totals' },
          { method: 'GET', path: '/api/v1/integration/sales-trend', summary: 'Daily revenue & order trend chart data' },
          { method: 'GET', path: '/api/v1/integration/daily-report', summary: 'Daily revenue & operational report' }
        ]
      },
      {
        area: 'Categories & Subcategories',
        endpoints: [
          { method: 'GET', path: '/api/v1/integration/categories', summary: 'List all categories, subcategories, hidden/deleted flags, and product counts' },
          { method: 'POST', path: '/api/v1/integration/categories', summary: 'Add a new storefront category with optional subcategories, emoji/sticker, and description' },
          { method: 'PATCH', path: '/api/v1/integration/categories/:id', summary: 'Rename, hide/show, edit description/emoji, or add/remove/replace subcategories' },
          { method: 'DELETE', path: '/api/v1/integration/categories/:id', summary: 'Remove (soft-delete) a category without losing products (?permanent=1 removes empty custom categories)' },
          { method: 'POST', path: '/api/v1/integration/categories/:id/restore', summary: 'Restore a previously removed category' },
          { method: 'PUT', path: '/api/v1/integration/categories/reorder', summary: 'Reorder categories by passing { orderedIds: [...] }' }
        ]
      },
      {
        area: 'Catalog, Products, Groups & Recycle Bin',
        endpoints: [
          { method: 'GET', path: '/api/v1/integration/groups', summary: 'List all product groups' },
          { method: 'POST', path: '/api/v1/integration/groups', summary: 'Create a new product group inside a category' },
          { method: 'PATCH', path: '/api/v1/integration/groups/:id', summary: 'Update a product group name, category, subcategory, gender, or visibility' },
          { method: 'DELETE', path: '/api/v1/integration/groups/:id', summary: 'Delete a product group (moves products safely to recycle bin)' },
          { method: 'GET', path: '/api/v1/integration/products', summary: 'Search & paginate products (?q=&out=1&limit=&offset=)' },
          { method: 'POST', path: '/api/v1/integration/products', summary: 'Add a new product to a group' },
          { method: 'PATCH', path: '/api/v1/integration/products/:id', summary: 'Update product name, price, description, sizes, category, subcategory, stock status, or hidden state' },
          { method: 'DELETE', path: '/api/v1/integration/products/:id', summary: 'Move a product to the recycle bin' },
          { method: 'POST', path: '/api/v1/integration/products/:id/photo', summary: 'Upload a cover or gallery photo to a product' },
          { method: 'GET', path: '/api/v1/integration/trash', summary: 'List deleted products/groups currently in the recycle bin' },
          { method: 'POST', path: '/api/v1/integration/trash/:id/restore', summary: 'Restore a deleted product or group from the recycle bin' }
        ]
      },
      {
        area: 'Promo Codes',
        endpoints: [
          { method: 'GET', path: '/api/v1/integration/promos', summary: 'List all promo codes with usage stats' },
          {
            method: 'POST',
            path: '/api/v1/integration/promos',
            summary: 'Create a new promo code',
            exampleBody: { code: 'XMAS25', type: 'percent', value: 25, active: true, allowWithSale: false, durationValue: 7, durationUnit: 'days' }
          },
          { method: 'PATCH', path: '/api/v1/integration/promos/:id', summary: 'Edit, pause, activate, or extend a promo code' },
          { method: 'DELETE', path: '/api/v1/integration/promos/:id', summary: 'Delete a promo code' }
        ]
      },
      {
        area: 'Customers, Reviews, Reports & Blacklist',
        endpoints: [
          { method: 'GET', path: '/api/v1/integration/customers', summary: 'Search & list registered customers with order counts and online status' },
          { method: 'GET', path: '/api/v1/integration/customer-insights', summary: 'Top spenders, repeat buyers, and district breakdown' },
          { method: 'GET', path: '/api/v1/integration/staff-performance', summary: 'Staff order handling performance metrics' },
          { method: 'GET', path: '/api/v1/integration/feedback', summary: 'List all customer product reviews' },
          { method: 'PATCH', path: '/api/v1/integration/feedback/:id', summary: 'Hide or unhide a customer review ({ hidden: true|false })' },
          { method: 'DELETE', path: '/api/v1/integration/feedback/:id', summary: 'Delete a customer review' },
          { method: 'GET', path: '/api/v1/integration/reports', summary: 'View grouped customer problem reports' },
          { method: 'DELETE', path: '/api/v1/integration/reports/:id', summary: 'Dismiss/resolve a customer problem report' },
          { method: 'GET', path: '/api/v1/integration/blacklist', summary: 'List blacklisted customers, phones, and emails' },
          { method: 'POST', path: '/api/v1/integration/blacklist', summary: 'Blacklist a customer, phone, or email and immediately revoke active sessions' },
          { method: 'DELETE', path: '/api/v1/integration/blacklist', summary: 'Remove a customer, phone, or email from the blacklist' }
        ]
      }
    ];

    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true,
      shopName: String(st.shopName || 'Shop'),
      role: session?.role || 'service',
      fullOwnerHubAccess: isOwner,
      authHeader: 'X-Integration-Key: <your-api-key>',
      basePath: '/api/v1/integration',
      capabilities: isOwner ? [...ownerOnlyCapabilities, ...managerCapabilities] : managerCapabilities,
      saleThemes: SALE_THEMES.map((t) => ({ id: t.id, name: t.name })),
      pageDecorThemes: PAGE_DECOR_THEMES.map((t) => ({
        id: t.id,
        name: t.name,
        category: t.category,
        supportsCustomYear: Boolean(t.supportsCustomYear),
        defaultGreeting: getDefaultHangingBarTitle(t)
      })),
      categories: formatCategoryList().map((c) => ({
        id: c.id,
        name: c.name,
        hidden: c.hidden,
        deleted: c.deleted,
        productCount: c.productCount,
        subcategories: c.subcategories
      })),
      blockedForSecurity: [
        'Changing owner/manager passwords or recovery credentials (/api/auth/*)',
        'Full catalog wipe or raw backup restore (/api/reset, /api/restore/*)',
        'Creating or revoking Integration API keys (/api/v1/integration/tokens)',
        'Reading SECRET_SETTING_KEYS or customer PIN hashes'
      ]
    });
  });

  // =========================================================================
  // 2. FULL OWNER HUB SETTINGS (GET + PATCH)
  // =========================================================================
  app.get('/api/v1/integration/settings', requireRole('owner'), (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true,
      sv: Number(shared.sv) || 0,
      settings: publicSettings(shared.settings)
    });
  });

  app.patch('/api/v1/integration/settings', requireRole('owner'), async (req: any, res: any) => {
    const raw = req.body && typeof req.body === 'object' ? req.body : null;
    if (!raw || Array.isArray(raw)) {
      return res.status(400).json({ ok: false, error: 'Send a JSON object of settings fields to update.' });
    }
    const patch =
      raw.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings)
        ? (raw.settings as Record<string, unknown>)
        : (raw as Record<string, unknown>);
    const keys = Object.keys(patch).filter((k) => !SECRET_SETTING_KEY_SET.has(k));
    if (keys.length === 0) {
      return res.status(400).json({ ok: false, error: 'No updatable settings fields were provided.' });
    }
    const result = await applySettingsPatch(req, patch);
    if (!result.ok) {
      return res.status(result.status).json({ ok: false, error: result.error });
    }
    return res.json({
      ok: true,
      sv: Number(shared.sv) || 0,
      updatedFields: keys,
      settings: publicSettings(shared.settings)
    });
  });

  // =========================================================================
  // 3. FESTIVE & CATEGORY SALES + PAGE DECORATIONS
  // =========================================================================
  const buildSalesState = () => {
    const st: any = shared.settings || {};
    const now = Date.now();
    const cs = st.categorySale || null;
    const decor = sanitizePageDecor(st.pageDecor || DEFAULT_PAGE_DECOR);
    const live = categorySaleLive(cs, now);
    return {
      isCategorySaleLive: live,
      categorySale: cs,
      globalDiscount: {
        active: Boolean(st.isDiscountActive),
        percent: Number(st.discountPercent) || 0
      },
      pageDecor: decor,
      activeDiscountBadge: getActiveDiscountSummaryLabel(st, now)
    };
  };

  app.get('/api/v1/integration/sales', requireRole('owner'), (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true,
      sv: Number(shared.sv) || 0,
      ...buildSalesState(),
      saleThemes: SALE_THEMES.map((t) => ({ id: t.id, name: t.name })),
      pageDecorThemes: PAGE_DECOR_THEMES.map((t) => ({
        id: t.id,
        name: t.name,
        category: t.category,
        tagline: t.tagline,
        supportsCustomYear: Boolean(t.supportsCustomYear),
        defaultGreeting: getDefaultHangingBarTitle(t)
      })),
      categories: formatCategoryList().filter((c) => !c.deleted).map((c) => ({
        id: c.id,
        name: c.name,
        hidden: c.hidden,
        productCount: c.productCount,
        subcategories: c.subcategories
      }))
    });
  });

  app.post('/api/v1/integration/sales/activate', requireRole('owner'), async (req: any, res: any) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const now = Date.now();
    const st: any = shared.settings || {};
    const patch: Record<string, unknown> = {};

    // Optional store-wide global discount
    const hasGlobalDiscount =
      body.globalDiscountPercent !== undefined || body.globalDiscountActive !== undefined;
    if (hasGlobalDiscount) {
      if (body.globalDiscountPercent !== undefined) {
        patch.discountPercent = Number(body.globalDiscountPercent);
      }
      patch.isDiscountActive =
        body.globalDiscountActive !== undefined
          ? Boolean(body.globalDiscountActive)
          : Number(body.globalDiscountPercent ?? st.discountPercent ?? 0) > 0;
    }

    // Category / Festive sale activation (default true unless explicitly set to false)
    const shouldConfigureCategorySale =
      body.activateCategorySale !== false &&
      (body.discountPercent !== undefined ||
        body.percentOff !== undefined ||
        body.salePrice !== undefined ||
        body.categoryIds !== undefined ||
        body.allCategories !== undefined ||
        body.hours !== undefined ||
        body.days !== undefined ||
        body.durationValue !== undefined ||
        body.saleThemeId !== undefined ||
        body.themeId !== undefined ||
        !hasGlobalDiscount);

    if (shouldConfigureCategorySale) {
      const discountPercent =
        body.discountPercent !== undefined
          ? Number(body.discountPercent)
          : body.percentOff !== undefined
            ? Number(body.percentOff)
            : 0;
      const salePrice = body.salePrice !== undefined ? Number(body.salePrice) : 0;

      if (discountPercent <= 0 && salePrice <= 0) {
        return res.status(400).json({
          ok: false,
          error: 'Specify either discountPercent (1-90) or salePrice (flat Rs. amount > 0) to start a sale.'
        });
      }

      const categoryIds: string[] = Array.isArray(body.categoryIds)
        ? body.categoryIds.map((x: unknown) => String(x || '').trim()).filter(Boolean)
        : [];
      const allCategories =
        body.allCategories !== undefined ? Boolean(body.allCategories) : categoryIds.length === 0;

      // Duration calculation
      let timerValue = 0;
      let timerUnit: keyof typeof TIMER_UNIT_MS = 'hours';
      if (body.durationValue !== undefined && Number(body.durationValue) > 0) {
        timerValue = Math.round(Number(body.durationValue));
        if (typeof body.durationUnit === 'string' && body.durationUnit in TIMER_UNIT_MS) {
          timerUnit = body.durationUnit as keyof typeof TIMER_UNIT_MS;
        }
      } else if (body.days !== undefined && Number(body.days) > 0) {
        timerValue = Math.round(Number(body.days));
        timerUnit = 'days';
      } else if (body.hours !== undefined && Number(body.hours) > 0) {
        timerValue = Math.round(Number(body.hours));
        timerUnit = 'hours';
      } else if (body.minutes !== undefined && Number(body.minutes) > 0) {
        timerValue = Math.round(Number(body.minutes));
        timerUnit = 'minutes';
      }

      const startsAt =
        typeof body.startsAt === 'number' && Number.isFinite(body.startsAt) && body.startsAt > 0
          ? Math.round(body.startsAt)
          : typeof body.startsAt === 'string' && Number.isFinite(Date.parse(body.startsAt))
            ? Date.parse(body.startsAt)
            : null;
      const baseStart = startsAt && startsAt > now ? startsAt : now;
      let endsAt: number | null =
        typeof body.endsAt === 'number' && Number.isFinite(body.endsAt) && body.endsAt > 0
          ? Math.round(body.endsAt)
          : typeof body.endsAt === 'string' && Number.isFinite(Date.parse(body.endsAt))
            ? Date.parse(body.endsAt)
            : null;
      if (!endsAt && timerValue > 0) {
        endsAt = baseStart + timerValue * TIMER_UNIT_MS[timerUnit];
      }

      const requestedSaleTheme =
        typeof body.saleThemeId === 'string'
          ? body.saleThemeId.trim()
          : typeof body.themeId === 'string' && SALE_THEMES.some((t) => t.id === body.themeId)
            ? body.themeId.trim()
            : st.categorySale?.themeId || DEFAULT_SALE_THEME;
      const resolvedSaleTheme = saleThemeById(requestedSaleTheme).id;

      const nextCategorySale: CategorySale = {
        active: true,
        allCategories,
        categoryIds: allCategories ? [] : categoryIds,
        ...(body.subcategoryMap && typeof body.subcategoryMap === 'object' ? { subcategoryMap: body.subcategoryMap } : {}),
        ...(Array.isArray(body.excludedProductIds) ? { excludedProductIds: body.excludedProductIds } : {}),
        ...(body.lowStockMap && typeof body.lowStockMap === 'object' ? { lowStockMap: body.lowStockMap } : {}),
        salePrice: salePrice > 0 ? Math.round(salePrice) : 0,
        discountPercent: salePrice > 0 ? 0 : Math.round(discountPercent),
        timerValue,
        timerUnit,
        startsAt,
        startedAt: startsAt && startsAt > now ? null : now,
        endsAt,
        themeId: resolvedSaleTheme,
        notifyOnStart: body.notifyOnStart !== false
      };
      patch.categorySale = nextCategorySale;
    }

    // Optional festive page decoration (e.g., preset: "christmas")
    const rawPreset = body.preset ?? body.decorThemeId ?? body.festival ?? (body.pageDecor && body.pageDecor.themeId);
    const shouldDecorate = body.decoratePage !== false && (rawPreset !== undefined || body.pageDecor !== undefined);
    if (shouldDecorate) {
      const currentDecor = sanitizePageDecor(st.pageDecor || DEFAULT_PAGE_DECOR);
      const decorInput =
        body.pageDecor && typeof body.pageDecor === 'object'
          ? { ...currentDecor, ...body.pageDecor }
          : { ...currentDecor };
      if (rawPreset !== undefined) {
        const resolvedDecorId = resolveDecorThemeId(rawPreset);
        if (!resolvedDecorId) {
          return res.status(400).json({
            ok: false,
            error: `Unknown festive/decor preset "${String(rawPreset)}". Valid theme IDs: ${PAGE_DECOR_THEMES.map((t) => t.id).join(', ')}`
          });
        }
        decorInput.themeId = resolvedDecorId;
      }
      if (body.decorActivationMode === 'always' || body.decorActivationMode === 'with_sale') {
        decorInput.activationMode = body.decorActivationMode;
      } else if (!shouldConfigureCategorySale && !hasGlobalDiscount) {
        decorInput.activationMode = 'always';
      } else if (!decorInput.activationMode) {
        decorInput.activationMode = 'with_sale';
      }
      if (body.decorEffectLevel === 'off' || body.decorEffectLevel === 'subtle' || body.decorEffectLevel === 'festive') {
        decorInput.effectLevel = body.decorEffectLevel;
      } else if (decorInput.themeId !== 'default' && decorInput.effectLevel === 'off') {
        decorInput.effectLevel = 'festive';
      }
      if (body.customTitle !== undefined || body.title !== undefined) {
        decorInput.customTitle = String(body.customTitle ?? body.title ?? '');
      }
      if (body.customYear !== undefined || body.year !== undefined) {
        decorInput.customYear = String(body.customYear ?? body.year ?? '');
      }
      patch.pageDecor = sanitizePageDecor(decorInput);
    }

    if (Object.keys(patch).length === 0) {
      return res.status(400).json({ ok: false, error: 'Nothing to activate. Provide discountPercent, salePrice, globalDiscountPercent, or preset.' });
    }

    const result = await applySettingsPatch(req, patch);
    if (!result.ok) {
      return res.status(result.status).json({ ok: false, error: result.error });
    }
    return res.json({
      ok: true,
      sv: Number(shared.sv) || 0,
      ...buildSalesState()
    });
  });

  app.post('/api/v1/integration/sales/stop', requireRole('owner'), async (req: any, res: any) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const stopCategorySale = body.stopCategorySale !== false;
    const stopGlobalDiscount = body.stopGlobalDiscount !== false;
    const stopPageDecor = body.stopPageDecor !== false;

    const patch: Record<string, unknown> = {};
    if (stopCategorySale) {
      const existing = shared.settings?.categorySale || {};
      patch.categorySale = {
        ...existing,
        active: false,
        startsAt: null,
        startedAt: null,
        endsAt: null
      };
    }
    if (stopGlobalDiscount) {
      patch.isDiscountActive = false;
    }
    if (stopPageDecor) {
      patch.pageDecor = { ...DEFAULT_PAGE_DECOR };
    }
    if (Object.keys(patch).length === 0) {
      return res.status(400).json({ ok: false, error: 'Choose at least one of stopCategorySale, stopGlobalDiscount, or stopPageDecor.' });
    }

    const result = await applySettingsPatch(req, patch);
    if (!result.ok) {
      return res.status(result.status).json({ ok: false, error: result.error });
    }
    return res.json({
      ok: true,
      sv: Number(shared.sv) || 0,
      ...buildSalesState()
    });
  });

  app.patch('/api/v1/integration/page-decor', requireRole('owner'), async (req: any, res: any) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const current = sanitizePageDecor(shared.settings?.pageDecor || DEFAULT_PAGE_DECOR);
    const next: Record<string, unknown> = { ...current };

    const rawTheme = body.themeId ?? body.preset;
    if (rawTheme !== undefined) {
      const resolved = resolveDecorThemeId(rawTheme);
      if (!resolved) {
        return res.status(400).json({
          ok: false,
          error: `Unknown page decor theme "${String(rawTheme)}". Valid themes: ${PAGE_DECOR_THEMES.map((t) => t.id).join(', ')}`
        });
      }
      next.themeId = resolved;
    }
    if (body.activationMode !== undefined) {
      if (body.activationMode !== 'always' && body.activationMode !== 'with_sale') {
        return res.status(400).json({ ok: false, error: 'activationMode must be "always" or "with_sale".' });
      }
      next.activationMode = body.activationMode as PageDecorActivationMode;
    }
    if (body.effectLevel !== undefined) {
      if (body.effectLevel !== 'off' && body.effectLevel !== 'subtle' && body.effectLevel !== 'festive') {
        return res.status(400).json({ ok: false, error: 'effectLevel must be "off", "subtle", or "festive".' });
      }
      next.effectLevel = body.effectLevel as PageDecorEffectLevel;
    }
    if (body.customTitle !== undefined) next.customTitle = String(body.customTitle ?? '');
    if (body.customYear !== undefined) next.customYear = String(body.customYear ?? '');

    const result = await applySettingsPatch(req, { pageDecor: sanitizePageDecor(next) });
    if (!result.ok) {
      return res.status(result.status).json({ ok: false, error: result.error });
    }
    return res.json({
      ok: true,
      sv: Number(shared.sv) || 0,
      pageDecor: sanitizePageDecor(shared.settings?.pageDecor || DEFAULT_PAGE_DECOR)
    });
  });

  // =========================================================================
  // 4. CATEGORIES & SUBCATEGORIES CRUD + REORDER + RESTORE
  // =========================================================================
  const parseSubsInput = (catId: string, rawSubs: unknown): SubcategoryNode[] => {
    if (!Array.isArray(rawSubs)) return [];
    const out: SubcategoryNode[] = [];
    const seenNames = new Set<string>();
    for (const s of rawSubs) {
      if (typeof s === 'string') {
        const name = cleanShortText(s, 40);
        if (!name || seenNames.has(name.toLowerCase())) continue;
        seenNames.add(name.toLowerCase());
        out.push({ id: defaultSubId(catId, name), name });
      } else if (s && typeof s === 'object') {
        const name = cleanShortText((s as any).name, 40);
        if (!name || seenNames.has(name.toLowerCase())) continue;
        seenNames.add(name.toLowerCase());
        const id =
          typeof (s as any).id === 'string' && /^[A-Za-z0-9_:\-]{1,80}$/.test((s as any).id)
            ? (s as any).id
            : newSubcategoryId();
        out.push({
          id,
          name,
          ...(typeof (s as any).imageUrl === 'string' && (s as any).imageUrl.trim()
            ? { imageUrl: (s as any).imageUrl.trim() }
            : {}),
          ...((s as any).hidden ? { hidden: true } : {}),
          ...(Array.isArray((s as any).aliases) && (s as any).aliases.length
            ? { aliases: (s as any).aliases.map((a: unknown) => cleanShortText(a, 40)).filter(Boolean).slice(0, 20) }
            : {})
        });
      }
    }
    return out;
  };

  app.get('/api/v1/integration/categories', requireRole('owner'), (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const categories = formatCategoryList();
    return res.json({
      ok: true,
      sv: Number(shared.sv) || 0,
      total: categories.length,
      visibleCount: categories.filter((c) => !c.hidden && !c.deleted).length,
      categories
    });
  });

  app.post('/api/v1/integration/categories', requireRole('owner'), async (req: any, res: any) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const name = cleanShortText(body.name, 40);
    if (!name) {
      return res.status(400).json({ ok: false, error: 'Category name is required (1 to 40 characters).' });
    }
    const existingTree = categoriesToTree(resolveCategories(shared.settings));
    const id =
      typeof body.id === 'string' && /^[A-Za-z0-9_:\-]{2,60}$/.test(body.id.trim())
        ? body.id.trim()
        : newCategoryId();

    const newNode: CategoryNode = {
      id,
      name,
      ...(typeof body.stickerUrl === 'string' && body.stickerUrl.trim() ? { stickerUrl: body.stickerUrl.trim() } : {}),
      ...(typeof body.emoji === 'string' && body.emoji.trim() ? { emoji: cleanShortText(body.emoji, 8) } : {}),
      ...(typeof body.description === 'string' && body.description.trim()
        ? { description: cleanShortText(body.description, 200) }
        : {}),
      ...(body.hidden ? { hidden: true } : {}),
      subs: parseSubsInput(id, body.subs ?? body.subcategories)
    };

    const nextTree = [...existingTree, newNode];
    const check = sanitizeCategoryTree(nextTree);
    if (!check.ok) {
      return res.status(400).json({ ok: false, error: check.error });
    }
    const result = await applySettingsPatch(req, { categoryTree: check.tree });
    if (!result.ok) {
      return res.status(result.status).json({ ok: false, error: result.error });
    }
    const categories = formatCategoryList();
    const created = categories.find((c) => c.id === id) || null;
    return res.status(201).json({ ok: true, sv: Number(shared.sv) || 0, category: created, categories });
  });

  app.put('/api/v1/integration/categories/reorder', requireRole('owner'), async (req: any, res: any) => {
    const orderedIds = Array.isArray(req.body?.orderedIds)
      ? req.body.orderedIds.map((x: unknown) => String(x || '').trim()).filter(Boolean)
      : null;
    if (!orderedIds || orderedIds.length === 0) {
      return res.status(400).json({ ok: false, error: 'orderedIds must be a non-empty array of category IDs.' });
    }
    const existing = categoriesToTree(resolveCategories(shared.settings));
    const byId = new Map(existing.map((c) => [c.id, c]));
    const reordered: CategoryNode[] = [];
    const seen = new Set<string>();
    for (const id of orderedIds) {
      const node = byId.get(id);
      if (node && !seen.has(id)) {
        seen.add(id);
        reordered.push(node);
      }
    }
    for (const node of existing) {
      if (!seen.has(node.id)) reordered.push(node);
    }
    const check = sanitizeCategoryTree(reordered);
    if (!check.ok) {
      return res.status(400).json({ ok: false, error: check.error });
    }
    const result = await applySettingsPatch(req, { categoryTree: check.tree });
    if (!result.ok) {
      return res.status(result.status).json({ ok: false, error: result.error });
    }
    return res.json({ ok: true, sv: Number(shared.sv) || 0, categories: formatCategoryList() });
  });

  app.patch('/api/v1/integration/categories/:id', requireRole('owner'), async (req: any, res: any) => {
    const id = String(req.params.id || '').trim();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const existing = categoriesToTree(resolveCategories(shared.settings));
    const idx = existing.findIndex((c) => c.id === id);
    if (idx < 0) {
      return res.status(404).json({ ok: false, error: `Category "${id}" was not found.` });
    }
    const cur = { ...existing[idx], subs: [...(existing[idx].subs || [])] };
    if (body.name !== undefined) {
      const n = cleanShortText(body.name, 40);
      if (!n) return res.status(400).json({ ok: false, error: 'Category name cannot be empty.' });
      cur.name = n;
    }
    if (body.description !== undefined) {
      const d = cleanShortText(body.description, 200);
      if (d) cur.description = d;
      else delete cur.description;
    }
    if (body.emoji !== undefined) {
      const e = cleanShortText(body.emoji, 8);
      if (e) cur.emoji = e;
      else delete cur.emoji;
    }
    if (body.stickerUrl !== undefined) {
      const s = String(body.stickerUrl || '').trim();
      if (s) cur.stickerUrl = s;
      else delete cur.stickerUrl;
    }
    if (body.hidden !== undefined) {
      if (body.hidden) cur.hidden = true;
      else delete cur.hidden;
    }
    if (body.deleted !== undefined) {
      if (body.deleted) cur.deleted = true;
      else delete cur.deleted;
    }
    if (body.subs !== undefined || body.subcategories !== undefined) {
      cur.subs = parseSubsInput(id, body.subs ?? body.subcategories);
    } else {
      if (Array.isArray(body.removeSubcategories) && body.removeSubcategories.length > 0) {
        const removeSet = new Set(body.removeSubcategories.map((x: unknown) => String(x || '').trim().toLowerCase()));
        cur.subs = cur.subs.filter(
          (s) => !removeSet.has(s.id.toLowerCase()) && !removeSet.has(s.name.toLowerCase())
        );
      }
      if (Array.isArray(body.addSubcategories) && body.addSubcategories.length > 0) {
        const existingNames = new Set(cur.subs.map((s) => s.name.toLowerCase()));
        const existingIds = new Set(cur.subs.map((s) => s.id));
        for (const rawSub of parseSubsInput(id, body.addSubcategories)) {
          if (existingNames.has(rawSub.name.toLowerCase())) continue;
          let sid = rawSub.id;
          if (existingIds.has(sid)) sid = newSubcategoryId();
          existingIds.add(sid);
          existingNames.add(rawSub.name.toLowerCase());
          cur.subs.push({ ...rawSub, id: sid });
        }
      }
    }

    const nextTree = [...existing];
    nextTree[idx] = cur;
    const check = sanitizeCategoryTree(nextTree);
    if (!check.ok) {
      return res.status(400).json({ ok: false, error: check.error });
    }
    const result = await applySettingsPatch(req, { categoryTree: check.tree });
    if (!result.ok) {
      return res.status(result.status).json({ ok: false, error: result.error });
    }
    const categories = formatCategoryList();
    return res.json({
      ok: true,
      sv: Number(shared.sv) || 0,
      category: categories.find((c) => c.id === id) || null,
      categories
    });
  });

  app.delete('/api/v1/integration/categories/:id', requireRole('owner'), async (req: any, res: any) => {
    const id = String(req.params.id || '').trim();
    const permanent = String(req.query.permanent || '') === '1' || req.body?.permanent === true;
    const resolved = resolveCategories(shared.settings);
    const target = resolved.find((c) => c.id === id);
    if (!target) {
      return res.status(404).json({ ok: false, error: `Category "${id}" was not found.` });
    }
    const tree = categoriesToTree(resolved);
    const productCount = countProductsByCategory().get(id) || 0;
    let nextTree: CategoryNode[];
    if (permanent && target.custom && productCount === 0) {
      nextTree = tree.filter((c) => c.id !== id);
    } else {
      nextTree = tree.map((c) => (c.id === id ? { ...c, deleted: true } : c));
    }
    const check = sanitizeCategoryTree(nextTree);
    if (!check.ok) {
      return res.status(400).json({ ok: false, error: check.error });
    }
    const result = await applySettingsPatch(req, { categoryTree: check.tree });
    if (!result.ok) {
      return res.status(result.status).json({ ok: false, error: result.error });
    }
    return res.json({
      ok: true,
      sv: Number(shared.sv) || 0,
      id,
      permanentlyRemoved: Boolean(permanent && target.custom && productCount === 0),
      categories: formatCategoryList()
    });
  });

  app.post('/api/v1/integration/categories/:id/restore', requireRole('owner'), async (req: any, res: any) => {
    const id = String(req.params.id || '').trim();
    const existing = categoriesToTree(resolveCategories(shared.settings));
    const idx = existing.findIndex((c) => c.id === id);
    if (idx < 0) {
      return res.status(404).json({ ok: false, error: `Category "${id}" was not found.` });
    }
    const nextTree = existing.map((c) => {
      if (c.id !== id) return c;
      const copy = { ...c };
      delete copy.deleted;
      delete copy.hidden;
      return copy;
    });
    const check = sanitizeCategoryTree(nextTree);
    if (!check.ok) {
      return res.status(400).json({ ok: false, error: check.error });
    }
    const result = await applySettingsPatch(req, { categoryTree: check.tree });
    if (!result.ok) {
      return res.status(result.status).json({ ok: false, error: result.error });
    }
    const categories = formatCategoryList();
    return res.json({
      ok: true,
      sv: Number(shared.sv) || 0,
      category: categories.find((c) => c.id === id) || null,
      categories
    });
  });

  // =========================================================================
  // 5. CUSTOMER DIRECT MESSAGES / SUPPORT INBOX
  // =========================================================================
  app.get('/api/v1/integration/messages', requireRole('owner', 'service'), (req: any, res: any) => {
    const session = getSessionFromRequest(req);
    const isOwner = session?.role === 'owner';
    const reqChannel = String(req.query.channel || (isOwner ? 'all' : 'manager')).toLowerCase();
    const unreadOnly = String(req.query.unreadOnly || '') === '1';

    const { threads, removed } = pruneExpiredDirectChats(shared.directChats);
    if (removed > 0) {
      shared.directChats = threads;
      persistShared();
    }

    const visible = threads.filter((t) => {
      const ch = normalizeDirectChatChannel(t.channel);
      if (!isOwner && ch !== 'manager') return false;
      if (reqChannel === 'owner' && ch !== 'owner') return false;
      if (reqChannel === 'manager' && ch !== 'manager') return false;
      if (unreadOnly && (Number(t.unreadForManager) || 0) <= 0) return false;
      return true;
    });

    const totalUnread = visible.reduce((sum, t) => sum + (Number(t.unreadForManager) || 0), 0);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true,
      cv: Number(shared.cv) || 0,
      total: visible.length,
      totalUnread,
      threads: visible.map((t) => ({
        channel: normalizeDirectChatChannel(t.channel),
        customerNumber: t.customerNumber,
        customerName: t.customerName,
        customerPhone: t.customerPhone,
        district: t.district,
        orderNumbers: t.orderNumbers || [],
        unreadCount: Number(t.unreadForManager) || 0,
        messageCount: Array.isArray(t.messages) ? t.messages.length : 0,
        lastMessageAt: t.lastMessageAt,
        lastMessage: Array.isArray(t.messages) && t.messages.length > 0 ? t.messages[t.messages.length - 1] : null,
        expiresAt: t.expiresAt
      }))
    });
  });

  app.get('/api/v1/integration/messages/:customerNumber', requireRole('owner', 'service'), (req: any, res: any) => {
    const session = getSessionFromRequest(req);
    const isOwner = session?.role === 'owner';
    const customerNumber = String(req.params.customerNumber || '').trim();
    if (!customerNumber) {
      return res.status(400).json({ ok: false, error: 'customerNumber is required.' });
    }
    const threads = findCustomerThreads(shared.directChats, customerNumber).filter(
      (t) => isOwner || normalizeDirectChatChannel(t.channel) === 'manager'
    );
    const acct = lookupCustomerByNumber(customerNumber);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true,
      cv: Number(shared.cv) || 0,
      customerNumber,
      customer: acct
        ? {
            customerNumber: String(acct.customerNumber || ''),
            name: String(acct.name || ''),
            phone: String(acct.phone || ''),
            district: String(acct.district || '')
          }
        : null,
      threads
    });
  });

  app.post('/api/v1/integration/messages/:customerNumber/reply', requireRole('owner', 'service'), async (req: any, res: any) => {
    const session = getSessionFromRequest(req);
    const isOwner = session?.role === 'owner';
    const customerNumber = String(req.params.customerNumber || '').trim();
    if (!customerNumber) {
      return res.status(400).json({ ok: false, error: 'customerNumber is required.' });
    }
    const clean = cleanDirectChatText(req.body?.text);
    if (!clean) {
      return res.status(400).json({ ok: false, error: 'Reply text is required.' });
    }

    const acct = lookupCustomerByNumber(customerNumber);
    const existingThreads = findCustomerThreads(shared.directChats, customerNumber);
    const requestedChannel = req.body?.channel
      ? normalizeDirectChatChannel(req.body.channel)
      : existingThreads[0]
        ? normalizeDirectChatChannel(existingThreads[0].channel)
        : isOwner
          ? 'owner'
          : 'manager';
    const effectiveChannel = isOwner ? requestedChannel : 'manager';
    const existingThread = findThreadForCustomer(shared.directChats, customerNumber, Date.now(), effectiveChannel);

    if (!acct && !existingThread) {
      return res.status(404).json({ ok: false, error: 'Customer or conversation thread not found.' });
    }

    const senderRole: 'owner' | 'manager' = isOwner && effectiveChannel === 'owner' ? 'owner' : 'manager';
    const senderLabel =
      cleanShortText(req.body?.senderLabel, 40) ||
      (senderRole === 'owner' ? 'Store Owner' : 'Manager Support');
    const rawOrderNum = req.body?.orderNumber;
    const orderNumber =
      Number.isFinite(Number(rawOrderNum)) && Number(rawOrderNum) > 0 ? Number(rawOrderNum) : undefined;

    const added = appendDirectChatMessage(shared.directChats, {
      channel: effectiveChannel,
      customerNumber,
      customerName: String(acct?.name || existingThread?.customerName || customerNumber),
      customerPhone: String(acct?.phone || existingThread?.customerPhone || ''),
      district: String(acct?.district || existingThread?.district || ''),
      orderNumbers: customerOrderNumbers(shared.orders, customerNumber),
      senderRole,
      senderLabel,
      text: clean,
      orderNumber
    });
    if (!added) {
      return res.status(400).json({ ok: false, error: 'Could not send reply.' });
    }

    const prevThreads = shared.directChats;
    const prevCv = Number(shared.cv) || 0;
    shared.directChats = added.threads;
    shared.cv = prevCv + 1;

    if (!(await saveDiskAsync())) {
      shared.directChats = prevThreads;
      shared.cv = prevCv;
      return res.status(500).json({ ok: false, error: 'Could not save reply right now. Please try again.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await upsertDirectChatMessageInSupabase(added.thread, added.message, shared.cv);
      } catch (err) {
        console.warn('[supabase] integration message reply failed:', sanitizeErr(err));
        shared.directChats = prevThreads;
        shared.cv = prevCv;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save reply right now. Please try again.' });
      }
    }

    broadcastRealtimeSync({
      cv: shared.cv,
      type: 'direct_chat',
      customerNumber,
      channel: effectiveChannel
    });
    void sendCustomerDirectPush({
      customerNumber,
      title: senderRole === 'owner' ? 'Reply from Store Owner' : 'Reply from Manager Support',
      body: clean.length > 140 ? clean.slice(0, 137) + '...' : clean,
      tag: `direct-chat-${effectiveChannel}-${customerNumber}`,
      url: '/?open=messages'
    }).catch(() => {});

    return res.json({
      ok: true,
      cv: shared.cv,
      channel: effectiveChannel,
      message: added.message,
      thread: added.thread
    });
  });

  app.post('/api/v1/integration/messages/:customerNumber/read', requireRole('owner', 'service'), async (req: any, res: any) => {
    const session = getSessionFromRequest(req);
    const isOwner = session?.role === 'owner';
    const customerNumber = String(req.params.customerNumber || '').trim();
    if (!customerNumber) {
      return res.status(400).json({ ok: false, error: 'customerNumber is required.' });
    }
    const reqChannel = String(req.body?.channel || req.query.channel || (isOwner ? 'all' : 'manager')).toLowerCase();
    const channelsToMark: Array<'owner' | 'manager'> = !isOwner
      ? ['manager']
      : reqChannel === 'owner'
        ? ['owner']
        : reqChannel === 'manager'
          ? ['manager']
          : ['owner', 'manager'];

    let anyChanged = false;
    let currentThreads = shared.directChats;
    const prevThreads = shared.directChats;
    const prevCv = Number(shared.cv) || 0;
    const markedChannels: Array<'owner' | 'manager'> = [];

    for (const ch of channelsToMark) {
      const result = markDirectChatThreadRead(currentThreads, customerNumber, 'manager', ch, Date.now());
      if (result.changed) {
        currentThreads = result.threads;
        anyChanged = true;
        markedChannels.push(ch);
      }
    }

    if (anyChanged) {
      shared.directChats = currentThreads;
      shared.cv = prevCv + 1;
      if (!(await saveDiskAsync())) {
        shared.directChats = prevThreads;
        shared.cv = prevCv;
        return res.status(500).json({ ok: false, error: 'Could not mark messages read right now.' });
      }
      if (isSupabaseConfigured()) {
        for (const ch of markedChannels) {
          const updatedThread = findThreadForCustomer(shared.directChats, customerNumber, Date.now(), ch);
          if (updatedThread) {
            enqueueSupabaseWrite(
              `chat_read:${customerNumber}:${ch}`,
              () => markDirectChatReadInSupabase(updatedThread, shared.cv),
              { label: 'agentMarkDirectChatRead' }
            );
          }
        }
      }
      broadcastRealtimeSync({ cv: shared.cv, type: 'direct_chat', customerNumber });
    }

    return res.json({ ok: true, cv: Number(shared.cv) || 0, changed: anyChanged, markedChannels });
  });

  // =========================================================================
  // 6. PRODUCT GROUPS CRUD (POST / PATCH / DELETE alongside existing GET)
  // =========================================================================
  app.post('/api/v1/integration/groups', requireRole('owner'), async (req: any, res: any) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const name = cleanShortText(body.name, 100);
    if (!name) return res.status(400).json({ ok: false, error: 'Group name is required (1 to 100 characters).' });
    const category = cleanShortText(body.category, 80);
    if (!category || category === 'combo') {
      return res.status(400).json({ ok: false, error: 'A valid non-combo category ID is required.' });
    }
    const subcategory = cleanShortText(body.subcategory, 80);
    const gender = body.gender === 'men' || body.gender === 'women' ? body.gender : 'unisex';
    const hidden = Boolean(body.hidden);

    const newGroup: any = {
      id: 'grp_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'),
      name,
      category,
      subcategory,
      gender,
      ...(hidden ? { hidden: true } : {}),
      items: [],
      createdAt: new Date().toISOString()
    };

    const prevGroups = Array.isArray(shared.groups) ? [...shared.groups] : [];
    const prevGv = Number(shared.gv) || 0;
    shared.groups = [newGroup, ...prevGroups];
    shared.gv = prevGv + 1;

    if (!(await saveDiskAsync())) {
      shared.groups = prevGroups;
      shared.gv = prevGv;
      return res.status(500).json({ ok: false, error: 'Could not create group right now.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await syncCatalogToSupabase(shared.groups, shared.gv);
      } catch (err) {
        console.warn('[supabase] integration create group failed:', sanitizeErr(err));
        shared.groups = prevGroups;
        shared.gv = prevGv;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not create group right now.' });
      }
    }
    broadcastRealtimeSync({ gv: shared.gv, type: 'groups' });
    return res.status(201).json({
      ok: true,
      gv: shared.gv,
      group: {
        id: newGroup.id,
        name: newGroup.name,
        category: newGroup.category,
        subcategory: newGroup.subcategory,
        gender: newGroup.gender,
        hidden: Boolean(newGroup.hidden),
        count: 0
      }
    });
  });

  app.patch('/api/v1/integration/groups/:id', requireRole('owner'), async (req: any, res: any) => {
    const id = String(req.params.id || '').trim();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const group: any = (shared.groups || []).find((g: any) => String(g?.id) === id);
    if (!group) return res.status(404).json({ ok: false, error: 'Product group not found.' });

    const prevGroups = JSON.parse(JSON.stringify(shared.groups || []));
    const prevGv = Number(shared.gv) || 0;
    let changed = false;

    if (body.name !== undefined) {
      const n = cleanShortText(body.name, 100);
      if (!n) return res.status(400).json({ ok: false, error: 'Group name cannot be empty.' });
      group.name = n;
      changed = true;
    }
    if (body.category !== undefined) {
      const c = cleanShortText(body.category, 80);
      if (!c) return res.status(400).json({ ok: false, error: 'Category cannot be empty.' });
      group.category = c;
      if (body.propagateToItems !== false) {
        for (const it of group.items || []) if (it) it.category = c;
      }
      changed = true;
    }
    if (body.subcategory !== undefined) {
      const sc = cleanShortText(body.subcategory, 80);
      group.subcategory = sc;
      if (body.propagateToItems !== false) {
        for (const it of group.items || []) if (it) it.subcategory = sc;
      }
      changed = true;
    }
    if (body.gender !== undefined) {
      const g = body.gender === 'men' || body.gender === 'women' ? body.gender : 'unisex';
      group.gender = g;
      if (body.propagateToItems !== false) {
        for (const it of group.items || []) if (it) it.gender = g;
      }
      changed = true;
    }
    if (body.hidden !== undefined) {
      if (body.hidden) group.hidden = true;
      else delete group.hidden;
      changed = true;
    }

    if (!changed) return res.status(400).json({ ok: false, error: 'Nothing to change.' });
    shared.gv = prevGv + 1;
    repriceOpenOrders();

    if (!(await saveDiskAsync())) {
      shared.groups = prevGroups;
      shared.gv = prevGv;
      return res.status(500).json({ ok: false, error: 'Could not update group right now.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await syncCatalogToSupabase(shared.groups, shared.gv);
      } catch (err) {
        console.warn('[supabase] integration patch group failed:', sanitizeErr(err));
        shared.groups = prevGroups;
        shared.gv = prevGv;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not update group right now.' });
      }
    }
    broadcastRealtimeSync({ gv: shared.gv, type: 'groups' });
    return res.json({
      ok: true,
      gv: shared.gv,
      group: {
        id: String(group.id),
        name: String(group.name || ''),
        category: String(group.category || ''),
        subcategory: String(group.subcategory || ''),
        gender: String(group.gender || ''),
        hidden: Boolean(group.hidden),
        count: (group.items || []).length
      }
    });
  });

  app.delete('/api/v1/integration/groups/:id', requireRole('owner'), async (req: any, res: any) => {
    const id = String(req.params.id || '').trim();
    const before = Array.isArray(shared.groups) ? shared.groups : [];
    const target = before.find((g: any) => String(g?.id) === id);
    if (!target) return res.status(404).json({ ok: false, error: 'Product group not found.' });

    for (const it of target.items || []) {
      if (it?.id && waitingFor(shared.orders, String(it.id)).length > 0) {
        return res.status(409).json({
          ok: false,
          error: `Customers are waiting on restock for "${it.name || it.id}". Restock or clear waiting orders first.`
        });
      }
    }

    const prevGv = Number(shared.gv) || 0;
    const after = before.filter((g: any) => String(g?.id) !== id);
    shared.groups = after;
    shared.gv = prevGv + 1;

    if (!(await saveDiskAsync())) {
      shared.groups = before;
      shared.gv = prevGv;
      return res.status(500).json({ ok: false, error: 'Could not delete group right now.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await syncCatalogToSupabase(shared.groups, shared.gv);
      } catch (err) {
        console.warn('[supabase] integration delete group failed:', sanitizeErr(err));
        shared.groups = before;
        shared.gv = prevGv;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not delete group right now.' });
      }
    }
    void trash.add(diffDeleted(before, after, 'owner'));
    broadcastRealtimeSync({ gv: shared.gv, type: 'groups' });
    return res.json({ ok: true, gv: shared.gv, deletedGroupId: id, movedToTrash: (target.items || []).length });
  });

  // =========================================================================
  // 7. PROMO CODES CRUD
  // =========================================================================
  const ensurePromos = (): PromoCode[] => {
    if (!Array.isArray(shared.promos)) shared.promos = [];
    return shared.promos;
  };

  app.get('/api/v1/integration/promos', requireRole('owner'), (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, pv: Number(shared.pv) || 0, promos: ensurePromos() });
  });

  app.post('/api/v1/integration/promos', requireRole('owner'), async (req: any, res: any) => {
    const parsed = validatePromoDraft(req.body);
    if (!parsed.ok) return res.status(400).json({ ok: false, error: parsed.error });
    const list = ensurePromos();
    if (list.some((p) => normalizePromoCode(p.code) === parsed.data.code)) {
      return res.status(409).json({ ok: false, error: `Promo code ${parsed.data.code} already exists.` });
    }
    const nowIso = new Date().toISOString();
    const promo: PromoCode = {
      id: `promo-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      ...parsed.data,
      usedCount: 0,
      usedByCustomers: [],
      usedByAccounts: [],
      redemptions: [],
      createdAt: nowIso,
      updatedAt: nowIso
    };
    const prev = [...list];
    const prevPv = Number(shared.pv) || 0;
    shared.promos = [promo, ...list];
    shared.pv = prevPv + 1;
    if (!(await saveDiskAsync())) {
      shared.promos = prev;
      shared.pv = prevPv;
      return res.status(500).json({ ok: false, error: 'Could not save promo code right now.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await upsertPromoInSupabase(promo, shared.pv);
      } catch (err) {
        console.warn('[supabase] integration create promo failed:', sanitizeErr(err));
        shared.promos = prev;
        shared.pv = prevPv;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save promo code right now.' });
      }
    }
    broadcastRealtimeSync({ type: 'promos' });
    return res.status(201).json({ ok: true, pv: shared.pv, promo });
  });

  app.patch('/api/v1/integration/promos/:id', requireRole('owner'), async (req: any, res: any) => {
    const id = String(req.params.id || '').trim();
    const list = ensurePromos();
    const idx = list.findIndex((p) => p.id === id);
    if (idx === -1) return res.status(404).json({ ok: false, error: 'Promo code not found.' });
    const existing = list[idx];
    const body = req.body && typeof req.body === 'object' ? req.body : {};

    const hasDurationInBody = body.durationValue !== undefined || body.durationUnit !== undefined;
    const reqDurationVal = body.durationValue === '' || body.durationValue === null ? 0 : Number(body.durationValue);
    const reqDurationUnit = body.durationUnit || existing.durationUnit || 'days';
    const sameDuration =
      hasDurationInBody &&
      Number.isFinite(reqDurationVal) &&
      reqDurationVal === Number(existing.durationValue || 0) &&
      reqDurationUnit === (existing.durationUnit || 'days');
    const preserveExpiresAt =
      !body.refreshExpiry &&
      ((!hasDurationInBody && body.expiresAt === undefined) ||
        (sameDuration && Boolean(existing.expiresAt) && !isPromoExpired(existing)));

    const draftInput = {
      ...existing,
      ...body,
      ...(hasDurationInBody && (body.durationValue === '' || body.durationValue === null || reqDurationVal === 0)
        ? { durationValue: 0, expiresAt: null }
        : {}),
      ...(preserveExpiresAt ? { preserveExpiresAt: true, expiresAt: existing.expiresAt ?? null } : {})
    };

    const parsed = validatePromoDraft(draftInput);
    if (!parsed.ok) return res.status(400).json({ ok: false, error: parsed.error });
    if (list.some((p, i) => i !== idx && normalizePromoCode(p.code) === parsed.data.code)) {
      return res.status(409).json({ ok: false, error: `Promo code ${parsed.data.code} already exists.` });
    }
    const updated: PromoCode = {
      ...existing,
      ...parsed.data,
      id: existing.id,
      usedCount: Number(existing.usedCount) || 0,
      usedByCustomers: Array.isArray(existing.usedByCustomers) ? existing.usedByCustomers : [],
      usedByAccounts: Array.isArray(existing.usedByAccounts) ? existing.usedByAccounts : [],
      redemptions: Array.isArray(existing.redemptions) ? existing.redemptions : [],
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString()
    };
    const prev = [...list];
    const prevPv = Number(shared.pv) || 0;
    const next = [...list];
    next[idx] = updated;
    shared.promos = next;
    shared.pv = prevPv + 1;
    if (!(await saveDiskAsync())) {
      shared.promos = prev;
      shared.pv = prevPv;
      return res.status(500).json({ ok: false, error: 'Could not update promo code right now.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await upsertPromoInSupabase(updated, shared.pv);
      } catch (err) {
        console.warn('[supabase] integration patch promo failed:', sanitizeErr(err));
        shared.promos = prev;
        shared.pv = prevPv;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not update promo code right now.' });
      }
    }
    broadcastRealtimeSync({ type: 'promos' });
    return res.json({ ok: true, pv: shared.pv, promo: updated });
  });

  app.delete('/api/v1/integration/promos/:id', requireRole('owner'), async (req: any, res: any) => {
    const id = String(req.params.id || '').trim();
    const list = ensurePromos();
    const idx = list.findIndex((p) => p.id === id);
    if (idx === -1) return res.status(404).json({ ok: false, error: 'Promo code not found.' });
    const prev = [...list];
    const prevPv = Number(shared.pv) || 0;
    shared.promos = list.filter((p) => p.id !== id);
    shared.pv = prevPv + 1;
    if (!(await saveDiskAsync())) {
      shared.promos = prev;
      shared.pv = prevPv;
      return res.status(500).json({ ok: false, error: 'Could not delete promo code right now.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await deletePromoInSupabase(id, shared.pv);
      } catch (err) {
        console.warn('[supabase] integration delete promo failed:', sanitizeErr(err));
        shared.promos = prev;
        shared.pv = prevPv;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not delete promo code right now.' });
      }
    }
    broadcastRealtimeSync({ type: 'promos' });
    return res.json({ ok: true, pv: shared.pv });
  });

  // =========================================================================
  // 8. CUSTOMER REVIEWS / FEEDBACK MODERATION
  // =========================================================================
  app.get('/api/v1/integration/feedback', requireRole('owner'), (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const reviews = ownerList(shared.feedback || [], productNameOf);
    return res.json({ ok: true, total: reviews.length, reviews });
  });

  app.patch('/api/v1/integration/feedback/:id', requireRole('owner'), async (req: any, res: any) => {
    const id = String(req.params.id || '').trim();
    if (typeof req.body?.hidden !== 'boolean') {
      return res.status(400).json({ ok: false, error: 'hidden must be true or false.' });
    }
    const prevFeedback = Array.isArray(shared.feedback) ? shared.feedback.map((f: any) => ({ ...f })) : [];
    if (!setFeedbackHidden(shared.feedback || [], id, req.body.hidden)) {
      return res.status(404).json({ ok: false, error: 'Review not found.' });
    }
    if (!(await saveDiskAsync())) {
      shared.feedback = prevFeedback;
      return res.status(500).json({ ok: false, error: 'Could not update review right now.' });
    }
    const target = (shared.feedback || []).find((f: any) => f.id === id);
    if (isSupabaseConfigured() && target) {
      try {
        await upsertFeedbackInSupabase(target);
      } catch (err) {
        console.warn('[supabase] integration patch feedback failed:', sanitizeErr(err));
        shared.feedback = prevFeedback;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not update review right now.' });
      }
    }
    broadcastRealtimeSync({ type: 'feedback' });
    pushCustomerNow('review visibility updated');
    return res.json({ ok: true, review: target });
  });

  app.delete('/api/v1/integration/feedback/:id', requireRole('owner'), async (req: any, res: any) => {
    const id = String(req.params.id || '').trim();
    const list = shared.feedback || [];
    const prevFeedback = [...list];
    if (!removeFeedbackReview(list, id, { owner: true })) {
      return res.status(404).json({ ok: false, error: 'Review not found.' });
    }
    if (!(await saveDiskAsync())) {
      shared.feedback = prevFeedback;
      return res.status(500).json({ ok: false, error: 'Could not delete review right now.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await deleteFeedbackInSupabase(id);
      } catch (err) {
        console.warn('[supabase] integration delete feedback failed:', sanitizeErr(err));
        shared.feedback = prevFeedback;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not delete review right now.' });
      }
    }
    broadcastRealtimeSync({ type: 'feedback' });
    pushCustomerNow('review deleted');
    return res.json({ ok: true, deletedId: id });
  });

  // =========================================================================
  // 9. CUSTOMER PROBLEM REPORTS
  // =========================================================================
  app.get('/api/v1/integration/reports', requireRole('owner'), (_req: any, res: any) => {
    const list = groupReports(
      (shared.reports || []).map((r: any) => ({ id: r.id, text: r.text, createdAt: r.createdAt })).reverse()
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ok: true, total: list.length, reports: list });
  });

  app.delete('/api/v1/integration/reports/:id', requireRole('owner'), async (req: any, res: any) => {
    const id = String(req.params.id || '').trim();
    const list = Array.isArray(shared.reports) ? shared.reports : [];
    const idx = list.findIndex((r: any) => String(r?.id) === id);
    if (idx < 0) return res.status(404).json({ ok: false, error: 'Problem report not found.' });
    const prev = [...list];
    shared.reports = list.filter((r: any) => String(r?.id) !== id);
    if (!(await saveDiskAsync())) {
      shared.reports = prev;
      return res.status(500).json({ ok: false, error: 'Could not dismiss problem report right now.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await syncReportsInSupabase(shared.reports);
      } catch (err) {
        console.warn('[supabase] integration delete report failed:', sanitizeErr(err));
        shared.reports = prev;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not dismiss problem report right now.' });
      }
    }
    return res.json({ ok: true, deletedId: id });
  });

  // =========================================================================
  // 10. BLACKLIST MANAGEMENT
  // =========================================================================
  app.get('/api/v1/integration/blacklist', requireRole('owner'), (_req: any, res: any) => {
    const customers = (shared.customers || [])
      .filter((c: any) => Boolean(c?.blacklisted || findBlacklistPhoneEntry(c?.phone) || findBlacklistEmailEntry(c?.email)))
      .map((c: any) => ({
        customerNumber: String(c.customerNumber || ''),
        name: String(c.name || ''),
        phone: String(c.phone || ''),
        email: String(c.email || ''),
        blacklistedAt: c.blacklistedAt || null,
        reason: c.blacklistReason || ''
      }));
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true,
      customers,
      phones: Array.isArray(shared.blacklistedPhones) ? shared.blacklistedPhones : [],
      emails: Array.isArray(shared.blacklistedEmails) ? shared.blacklistedEmails : []
    });
  });

  app.post('/api/v1/integration/blacklist', requireRole('owner'), async (req: any, res: any) => {
    const customerNumber = String(req.body?.customerNumber ?? '').trim();
    const rawPhone = String(req.body?.phone ?? '').trim();
    const rawEmail = String(req.body?.email ?? '').trim().toLowerCase();
    const blockPhone = req.body?.blockPhone !== false;
    const blockEmail = req.body?.blockEmail !== false;
    const reason = cleanShortText(req.body?.reason, 240);

    if (!customerNumber && !rawPhone && !rawEmail) {
      return res.status(400).json({ ok: false, error: 'Provide customerNumber, phone, or email.' });
    }

    const now = new Date().toISOString();
    let targetAcct: any = null;
    if (customerNumber) {
      targetAcct = lookupCustomerByNumber(customerNumber);
      if (!targetAcct) return res.status(404).json({ ok: false, error: 'Customer account not found.' });
    } else {
      if (rawPhone) {
        const k = normalizePhoneKey(rawPhone);
        if (!k) return res.status(400).json({ ok: false, error: 'Enter a valid phone number (at least 8 digits).' });
        targetAcct = (shared.customers || []).find((c: any) => normalizePhoneKey(c?.phone) === k) || null;
      }
      if (!targetAcct && rawEmail) {
        const ek = normalizeEmailKey(rawEmail);
        if (!ek) return res.status(400).json({ ok: false, error: 'Enter a valid email address.' });
        targetAcct = (shared.customers || []).find((c: any) => normalizeEmailKey(c?.email) === ek) || null;
      }
    }

    const prevPhones = JSON.parse(JSON.stringify(shared.blacklistedPhones || []));
    const prevEmails = JSON.parse(JSON.stringify(shared.blacklistedEmails || []));
    const prevAcct = targetAcct ? { ...targetAcct } : null;

    if (targetAcct) {
      targetAcct.blacklisted = true;
      targetAcct.blacklistedAt = now;
      if (reason) targetAcct.blacklistReason = reason;
      else delete targetAcct.blacklistReason;
    }

    const phoneToBlock = rawPhone || String(targetAcct?.phone || '').trim();
    const phoneKey = normalizePhoneKey(phoneToBlock);
    if ((blockPhone || !targetAcct) && phoneKey) {
      if (!Array.isArray(shared.blacklistedPhones)) shared.blacklistedPhones = [];
      const existing = shared.blacklistedPhones.find((e: any) => normalizePhoneKey(e?.phone) === phoneKey);
      if (existing) {
        existing.phone = phoneToBlock || existing.phone;
        if (targetAcct?.customerNumber) existing.customerNumber = targetAcct.customerNumber;
        if (targetAcct?.name) existing.name = targetAcct.name;
        if (reason) existing.reason = reason;
        existing.blacklistedAt = now;
      } else {
        shared.blacklistedPhones.push({
          phone: phoneToBlock,
          ...(targetAcct?.customerNumber ? { customerNumber: targetAcct.customerNumber } : {}),
          ...(targetAcct?.name ? { name: targetAcct.name } : {}),
          ...(reason ? { reason } : {}),
          blacklistedAt: now
        });
      }
    }

    const emailToBlock = rawEmail || normalizeEmailKey(targetAcct?.email);
    const emailKey = normalizeEmailKey(emailToBlock);
    if ((blockEmail || !targetAcct) && emailKey) {
      if (!Array.isArray(shared.blacklistedEmails)) shared.blacklistedEmails = [];
      const existingEmail = shared.blacklistedEmails.find((e: any) => normalizeEmailKey(e?.email) === emailKey);
      if (existingEmail) {
        existingEmail.email = emailKey;
        if (targetAcct?.customerNumber) existingEmail.customerNumber = targetAcct.customerNumber;
        if (targetAcct?.name) existingEmail.name = targetAcct.name;
        if (reason) existingEmail.reason = reason;
        existingEmail.blacklistedAt = now;
      } else {
        shared.blacklistedEmails.push({
          email: emailKey,
          ...(targetAcct?.customerNumber ? { customerNumber: targetAcct.customerNumber } : {}),
          ...(targetAcct?.name ? { name: targetAcct.name } : {}),
          ...(reason ? { reason } : {}),
          blacklistedAt: now
        });
      }
    }

    const rollback = () => {
      shared.blacklistedPhones = prevPhones;
      shared.blacklistedEmails = prevEmails;
      if (targetAcct && prevAcct) {
        for (const k of Object.keys(targetAcct)) delete targetAcct[k];
        Object.assign(targetAcct, prevAcct);
      }
    };

    invalidateCustomerIndex?.();
    if (!(await saveDiskAsync())) {
      rollback();
      invalidateCustomerIndex?.();
      return res.status(500).json({ ok: false, error: 'Could not save blacklist change.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await saveBlacklistStateInSupabase(shared, targetAcct ? [targetAcct] : []);
      } catch (err) {
        console.warn('[supabase] integration blacklist failed:', sanitizeErr(err));
        rollback();
        invalidateCustomerIndex?.();
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save blacklist change.' });
      }
    }

    const revokedSessions = revokeCustomerSessions(
      targetAcct?.customerNumber,
      phoneToBlock,
      emailKey || undefined,
      reason
    );
    return res.json({
      ok: true,
      revokedSessions,
      blocked: {
        customerNumber: targetAcct?.customerNumber || null,
        phone: phoneKey ? digitsOf(phoneToBlock) : null,
        email: emailKey || null
      }
    });
  });

  app.delete('/api/v1/integration/blacklist', requireRole('owner'), async (req: any, res: any) => {
    const customerNumber = String(req.body?.customerNumber ?? req.query.customerNumber ?? '').trim();
    const rawPhone = String(req.body?.phone ?? req.query.phone ?? '').trim();
    const rawEmail = String(req.body?.email ?? req.query.email ?? '').trim().toLowerCase();

    if (!customerNumber && !rawPhone && !rawEmail) {
      return res.status(400).json({ ok: false, error: 'Provide customerNumber, phone, or email to unblock.' });
    }

    let targetAcct: any = null;
    if (customerNumber) {
      targetAcct = lookupCustomerByNumber(customerNumber);
    } else {
      if (rawPhone) {
        const k = normalizePhoneKey(rawPhone);
        if (k) targetAcct = (shared.customers || []).find((c: any) => normalizePhoneKey(c?.phone) === k) || null;
      }
      if (!targetAcct && rawEmail) {
        const ek = normalizeEmailKey(rawEmail);
        if (ek) targetAcct = (shared.customers || []).find((c: any) => normalizeEmailKey(c?.email) === ek) || null;
      }
    }

    const phoneKey = normalizePhoneKey(rawPhone || targetAcct?.phone);
    const emailKey = normalizeEmailKey(rawEmail || targetAcct?.email);
    const prevPhones = JSON.parse(JSON.stringify(shared.blacklistedPhones || []));
    const prevEmails = JSON.parse(JSON.stringify(shared.blacklistedEmails || []));
    const prevAcct = targetAcct ? { ...targetAcct } : null;
    let changed = false;

    if (targetAcct && targetAcct.blacklisted) {
      delete targetAcct.blacklisted;
      delete targetAcct.blacklistedAt;
      delete targetAcct.blacklistReason;
      changed = true;
    }
    if (phoneKey && Array.isArray(shared.blacklistedPhones)) {
      const before = shared.blacklistedPhones.length;
      shared.blacklistedPhones = shared.blacklistedPhones.filter((e: any) => normalizePhoneKey(e?.phone) !== phoneKey);
      if (shared.blacklistedPhones.length !== before) changed = true;
    }
    if (emailKey && Array.isArray(shared.blacklistedEmails)) {
      const before = shared.blacklistedEmails.length;
      shared.blacklistedEmails = shared.blacklistedEmails.filter((e: any) => normalizeEmailKey(e?.email) !== emailKey);
      if (shared.blacklistedEmails.length !== before) changed = true;
    }
    if (!changed && !targetAcct && !phoneKey && !emailKey) {
      return res.status(404).json({ ok: false, error: 'Blacklist entry not found.' });
    }

    const rollback = () => {
      shared.blacklistedPhones = prevPhones;
      shared.blacklistedEmails = prevEmails;
      if (targetAcct && prevAcct) {
        for (const k of Object.keys(targetAcct)) delete targetAcct[k];
        Object.assign(targetAcct, prevAcct);
      }
    };

    invalidateCustomerIndex?.();
    if (!(await saveDiskAsync())) {
      rollback();
      invalidateCustomerIndex?.();
      return res.status(500).json({ ok: false, error: 'Could not save unblacklist change.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await saveBlacklistStateInSupabase(shared, targetAcct ? [targetAcct] : []);
      } catch (err) {
        console.warn('[supabase] integration unblacklist failed:', sanitizeErr(err));
        rollback();
        invalidateCustomerIndex?.();
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not save unblacklist change.' });
      }
    }
    return res.json({ ok: true, changed });
  });

  // =========================================================================
  // 11. SALES LEDGER & RECYCLE BIN
  // =========================================================================
  app.get('/api/v1/integration/sales/ledger', requireRole('owner'), (_req: any, res: any) => {
    purgeExpiredOrders();
    const resetAt = shared.settings?.salesResetAt;
    if (pruneSalesLedgerBeforeReset(shared.salesLedger, resetAt)) {
      persistShared();
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ok: true,
      ledger: shared.salesLedger || [],
      summary: summarizeSales(shared.salesLedger || []),
      salesResetAt: resetAt || null
    });
  });

  app.get('/api/v1/integration/trash', requireRole('owner'), (_req: any, res: any) => {
    res.setHeader('Cache-Control', 'no-store');
    const items = trash.summary();
    return res.json({
      ok: true,
      total: items.length,
      recoverable: items.filter((e: any) => e.state === 'deleted').length,
      items
    });
  });

  app.post('/api/v1/integration/trash/:id/restore', requireRole('owner'), async (req: any, res: any) => {
    const id = String(req.params.id || '').trim();
    const entry = trash.get(id);
    if (!entry || entry.state !== 'deleted') {
      return res.status(404).json({ ok: false, error: 'Recoverable trash entry not found.' });
    }
    const prevGroups = shared.groups;
    const prevGv = Number(shared.gv) || 0;
    const { groups: recoveredGroups, added } = applyRecovery(shared.groups || [], entry);
    shared.groups = assignProductSlugs(assignProductCodes(recoveredGroups as any).groups as any).groups as any;
    shared.gv = prevGv + 1;

    if (!(await saveDiskAsync())) {
      shared.groups = prevGroups;
      shared.gv = prevGv;
      return res.status(500).json({ ok: false, error: 'Could not restore trash item right now.' });
    }
    if (isSupabaseConfigured()) {
      try {
        await syncCatalogToSupabase(shared.groups, shared.gv);
      } catch (err) {
        console.warn('[supabase] integration trash restore failed:', sanitizeErr(err));
        shared.groups = prevGroups;
        shared.gv = prevGv;
        await saveDiskAsync();
        return res.status(500).json({ ok: false, error: 'Could not restore trash item right now.' });
      }
    }
    await trash.markRecovered(entry);
    broadcastRealtimeSync({ gv: shared.gv, type: 'groups' });
    return res.json({ ok: true, gv: shared.gv, restoredId: id, addedCount: added });
  });
}
