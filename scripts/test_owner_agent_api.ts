/**
 * Automated verification for Full Owner Hub AI Agent REST API (`/api/v1/integration/*`).
 * Run: npx tsx scripts/test_owner_agent_api.ts
 */
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerOwnerAgentApiRoutes } from '../src/server/routes/ownerAgentApi.ts';
import { SECRET_SETTING_KEYS } from '../src/server/storeHelpers.ts';
import { checkCategorySale, checkDiscountPercent } from '../src/utils/priceSettings.ts';
import { sanitizePageDecor } from '../src/data/pageDecorThemes.ts';
import { sanitizeCategoryTree } from '../src/data/categories.ts';
import { createTrash } from '../src/ops/trash.ts';

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-agent-test-'));
  const trash = createTrash(path.join(tmpDir, 'trash.json'), () => null);

  const shared: any = {
    sv: 1,
    gv: 1,
    pv: 1,
    cv: 1,
    settings: {
      shopName: 'Nepal Fashion House',
      deliveryFee: 100,
      discountPercent: 0,
      isDiscountActive: false,
      hideChatbot: false,
      ownerPasswordHash: 'SUPER_SECRET_HASH_MUST_NEVER_LEAK',
      servicePasswordHash: 'SERVICE_SECRET_HASH'
    },
    groups: [
      {
        id: 'grp_existing',
        name: 'Classic Shirts',
        category: 'men',
        subcategory: 'Shirts',
        gender: 'men',
        items: [{ id: 'p_1', name: 'Oxford Shirt', price: 1500, category: 'men' }]
      }
    ],
    orders: [],
    customers: [
      {
        customerNumber: 'CUST-1001',
        name: 'Aarav Sharma',
        phone: '9800001111',
        email: 'aarav@example.com',
        district: 'Kathmandu',
        loginPinHash: 'HASHED_PIN_SECRET'
      }
    ],
    directChats: [
      {
        id: 'chat_owner_1',
        channel: 'owner',
        customerNumber: 'CUST-1001',
        customerName: 'Aarav Sharma',
        customerPhone: '9800001111',
        district: 'Kathmandu',
        orderNumbers: [101],
        unreadForManager: 1,
        unreadForCustomer: 0,
        lastMessageAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86400_000).toISOString(),
        messages: [
          {
            id: 'm1',
            senderRole: 'customer',
            senderLabel: 'Aarav Sharma',
            text: 'When does the Christmas sale start?',
            createdAt: new Date().toISOString()
          }
        ]
      },
      {
        id: 'chat_mgr_1',
        channel: 'manager',
        customerNumber: 'CUST-1001',
        customerName: 'Aarav Sharma',
        customerPhone: '9800001111',
        district: 'Kathmandu',
        orderNumbers: [101],
        unreadForManager: 1,
        unreadForCustomer: 0,
        lastMessageAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86400_000).toISOString(),
        messages: [
          {
            id: 'm2',
            senderRole: 'customer',
            senderLabel: 'Aarav Sharma',
            text: 'Please check order 101 status',
            createdAt: new Date().toISOString()
          }
        ]
      }
    ],
    promos: [],
    feedback: [
      {
        id: 'fb_1',
        productId: 'p_1',
        customerNumber: 'CUST-1001',
        customerName: 'Aarav Sharma',
        rating: 5,
        comment: 'Great shirt!',
        createdAt: new Date().toISOString(),
        verified: true
      }
    ],
    reports: [
      {
        id: 'rep_1',
        text: 'Checkout spinner was slow on mobile',
        createdAt: new Date().toISOString(),
        by: 'CUST-1001'
      }
    ],
    blacklistedPhones: [],
    blacklistedEmails: [],
    salesLedger: [{ id: 'ord_old', amount: 2500, at: new Date().toISOString() }]
  };

  const sessions = new Map<string, any>([
    ['cust_tok_1', { token: 'cust_tok_1', role: 'customer', customerNumber: 'CUST-1001', expiresAt: Date.now() + 3600_000 }]
  ]);
  const blacklistedTokenInfo = new Map<string, { at: number; reason?: string }>();
  const presence = new Map<string, any>([['CUST-1001', { lastSeen: Date.now() }]]);

  const getSessionFromRequest = (req: any) => {
    const key = req.header('x-integration-key');
    if (key === 'int_owner_test_key') return { token: 'api:owner1', role: 'owner', userId: 'owner', username: 'Owner Key' };
    if (key === 'int_manager_test_key') return { token: 'api:mgr1', role: 'service', userId: 'manager', username: 'Manager Key' };
    return null;
  };

  const requireRole = (...allowed: Array<'owner' | 'service' | 'customer'>) => (req: any, res: any, next: any) => {
    const s = getSessionFromRequest(req);
    if (!s) return res.status(401).json({ ok: false, error: 'Authentication required.' });
    const eff = s.role === 'owner' ? ['owner', 'service'] : [s.role];
    if (!allowed.some((r) => eff.includes(r))) return res.status(403).json({ ok: false, error: 'Access denied.' });
    req.session = s;
    next();
  };

  const secretKeySet = new Set<string>(SECRET_SETTING_KEYS);
  const putSettingsHandler = async (req: any, res: any) => {
    const incoming = req.body?.settings;
    if (!incoming || typeof incoming !== 'object') return res.status(400).json({ ok: false, error: 'Invalid settings.' });
    const sanitized: Record<string, any> = {};
    for (const [k, v] of Object.entries(incoming)) {
      if (secretKeySet.has(k)) continue;
      sanitized[k] = v;
    }
    if (sanitized.discountPercent !== undefined) {
      const d = checkDiscountPercent(sanitized.discountPercent);
      if (!d.ok) return res.status(400).json({ ok: false, error: d.error });
      sanitized.discountPercent = d.value;
    }
    if (sanitized.categorySale !== undefined) {
      const cs = checkCategorySale(sanitized.categorySale);
      if (!cs.ok) return res.status(400).json({ ok: false, error: cs.error });
      sanitized.categorySale = cs.value;
    }
    if (sanitized.pageDecor !== undefined) {
      sanitized.pageDecor = sanitizePageDecor(sanitized.pageDecor);
    }
    if (sanitized.categoryTree !== undefined) {
      const check = sanitizeCategoryTree(sanitized.categoryTree);
      if (!check.ok) return res.status(400).json({ ok: false, error: check.error });
      sanitized.categoryTree = check.tree;
    }
    shared.settings = { ...shared.settings, ...sanitized };
    shared.sv++;
    return res.json({ ok: true, sv: shared.sv });
  };

  const digitsOf = (v: unknown) => String(v ?? '').replace(/\D/g, '');
  const normalizePhoneKey = (v: unknown) => {
    const d = digitsOf(v);
    return d.length >= 8 ? d.slice(-10) : '';
  };
  const normalizeEmailKey = (v: unknown) => {
    const s = String(v ?? '').trim().toLowerCase();
    return s.includes('@') ? s : '';
  };

  const app = express();
  app.use(express.json());
  registerOwnerAgentApiRoutes(app, {
    requireRole,
    getSessionFromRequest,
    shared,
    flushShared: () => true,
    flushSharedAsync: async () => true,
    persistShared: () => {},
    broadcastRealtimeSync: () => {},
    putSettingsHandler,
    repriceOpenOrders: () => {},
    purgeExpiredOrders: () => {},
    trash,
    productNameOf: (pid) => (pid === 'p_1' ? 'Oxford Shirt' : ''),
    pushCustomerNow: () => {},
    findCustomerByNumber: (num) => shared.customers.find((c: any) => c.customerNumber === num) || null,
    invalidateCustomerIndex: () => {},
    normalizePhoneKey,
    normalizeEmailKey,
    findBlacklistPhoneEntry: (p) => shared.blacklistedPhones.find((e: any) => normalizePhoneKey(e.phone) === normalizePhoneKey(p)) || null,
    findBlacklistEmailEntry: (em) => shared.blacklistedEmails.find((e: any) => normalizeEmailKey(e.email) === normalizeEmailKey(em)) || null,
    sessions,
    blacklistedTokenInfo,
    persistSessions: () => {},
    persistBlacklistedTokens: () => {},
    presence,
    prunePresence: () => {},
    digitsOf
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as any;
  const base = `http://127.0.0.1:${port}`;

  const reqJson = async (method: string, urlPath: string, key?: string, body?: any) => {
    const res = await fetch(base + urlPath, {
      method,
      headers: {
        ...(key ? { 'X-Integration-Key': key } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, json };
  };

  let passed = 0;
  const check = (name: string, cond: boolean) => {
    assert.ok(cond, `FAILED: ${name}`);
    passed++;
    console.log(`  ok   ${name}`);
  };

  try {
    // 1. Auth & Capabilities
    const unauth = await reqJson('GET', '/api/v1/integration/agent-capabilities');
    check('Unauthenticated request rejected (401)', unauth.status === 401);

    const ownerCap = await reqJson('GET', '/api/v1/integration/agent-capabilities', 'int_owner_test_key');
    check('Owner gets full capabilities manifest', ownerCap.status === 200 && ownerCap.json.fullOwnerHubAccess === true && ownerCap.json.pageDecorThemes.some((t: any) => t.id === 'christmas'));

    const mgrCap = await reqJson('GET', '/api/v1/integration/agent-capabilities', 'int_manager_test_key');
    check('Manager gets restricted capabilities manifest', mgrCap.status === 200 && mgrCap.json.fullOwnerHubAccess === false);

    const mgrSettings = await reqJson('GET', '/api/v1/integration/settings', 'int_manager_test_key');
    check('Manager blocked from owner-only /settings (403)', mgrSettings.status === 403);

    // 2. Full Owner Hub Settings (secret stripping)
    const getSt = await reqJson('GET', '/api/v1/integration/settings', 'int_owner_test_key');
    check('Owner reads settings without leaking secret hashes', getSt.status === 200 && !('ownerPasswordHash' in getSt.json.settings) && getSt.json.settings.deliveryFee === 100);

    const patchSt = await reqJson('PATCH', '/api/v1/integration/settings', 'int_owner_test_key', {
      deliveryFee: 150,
      hideChatbot: true,
      ownerPasswordHash: 'HACKED'
    });
    check('Owner patches settings and secret keys stay untouched', patchSt.status === 200 && patchSt.json.settings.deliveryFee === 150 && patchSt.json.settings.hideChatbot === true && shared.settings.ownerPasswordHash === 'SUPER_SECRET_HASH_MUST_NEVER_LEAK');

    // 3. Festive Christmas Sale activation + page decor + stop
    const xmas = await reqJson('POST', '/api/v1/integration/sales/activate', 'int_owner_test_key', {
      preset: 'christmas',
      discountPercent: 25,
      allCategories: true,
      hours: 72,
      decoratePage: true,
      decorEffectLevel: 'festive',
      customTitle: 'Merry Christmas Mega Sale'
    });
    check('Christmas sale + snowfall page decor activated in 1 call', xmas.status === 200 && xmas.json.isCategorySaleLive === true && xmas.json.categorySale.discountPercent === 25 && xmas.json.pageDecor.themeId === 'christmas' && xmas.json.pageDecor.effectLevel === 'festive');

    const decorPatch = await reqJson('PATCH', '/api/v1/integration/page-decor', 'int_owner_test_key', {
      preset: 'dashain',
      activationMode: 'always',
      effectLevel: 'subtle'
    });
    check('Page decor updated independently to Dashain', decorPatch.status === 200 && decorPatch.json.pageDecor.themeId === 'dashain' && decorPatch.json.pageDecor.activationMode === 'always');

    const stopSale = await reqJson('POST', '/api/v1/integration/sales/stop', 'int_owner_test_key', {});
    check('Sales and page decor stopped cleanly', stopSale.status === 200 && stopSale.json.isCategorySaleLive === false && stopSale.json.pageDecor.themeId === 'default');

    // 4. Categories CRUD + Reorder + Delete + Restore
    const addCat = await reqJson('POST', '/api/v1/integration/categories', 'int_owner_test_key', {
      name: 'Winter Coats',
      description: 'Warm winter outerwear',
      emoji: '🧥',
      subcategories: ['Parkas', 'Trench Coats']
    });
    const newCatId = addCat.json?.category?.id;
    check('Category created with subcategories', addCat.status === 201 && Boolean(newCatId) && addCat.json.category.subcategories.includes('Parkas'));

    const editCat = await reqJson('PATCH', `/api/v1/integration/categories/${newCatId}`, 'int_owner_test_key', {
      name: 'Winter Outerwear',
      addSubcategories: ['Puffers'],
      removeSubcategories: ['Parkas']
    });
    check('Category renamed & subcategories updated incrementally', editCat.status === 200 && editCat.json.category.name === 'Winter Outerwear' && editCat.json.category.subcategories.includes('Puffers') && !editCat.json.category.subcategories.includes('Parkas'));

    const reorder = await reqJson('PUT', '/api/v1/integration/categories/reorder', 'int_owner_test_key', { orderedIds: [newCatId] });
    check('Categories reordered cleanly', reorder.status === 200 && reorder.json.categories[0].id === newCatId);

    const delCat = await reqJson('DELETE', `/api/v1/integration/categories/${newCatId}`, 'int_owner_test_key');
    check('Category soft-deleted cleanly', delCat.status === 200 && delCat.json.categories.find((c: any) => c.id === newCatId)?.deleted === true);

    const restCat = await reqJson('POST', `/api/v1/integration/categories/${newCatId}/restore`, 'int_owner_test_key');
    check('Category restored cleanly', restCat.status === 200 && restCat.json.category.deleted === false);

    // 5. Customer Messages Inbox & Replies (Owner vs Manager channel isolation)
    const ownerMsgs = await reqJson('GET', '/api/v1/integration/messages', 'int_owner_test_key');
    check('Owner sees both owner & manager inbox threads', ownerMsgs.status === 200 && ownerMsgs.json.total === 2 && ownerMsgs.json.totalUnread === 2);

    const mgrMsgs = await reqJson('GET', '/api/v1/integration/messages?channel=owner', 'int_manager_test_key');
    check('Manager cannot read owner-only inbox threads', mgrMsgs.status === 200 && mgrMsgs.json.total === 0);

    const markRead = await reqJson('POST', '/api/v1/integration/messages/CUST-1001/read', 'int_owner_test_key', { channel: 'all' });
    check('Owner marks customer threads read', markRead.status === 200 && markRead.json.changed === true && markRead.json.markedChannels.length === 2);

    const replyOwner = await reqJson('POST', '/api/v1/integration/messages/CUST-1001/reply', 'int_owner_test_key', {
      channel: 'owner',
      text: 'Our Christmas Sale starts tonight with 25% OFF!'
    });
    check('Owner replies to customer direct chat on owner channel', replyOwner.status === 200 && replyOwner.json.channel === 'owner' && replyOwner.json.message.senderRole === 'owner');

    const replyMgrSpoof = await reqJson('POST', '/api/v1/integration/messages/CUST-1001/reply', 'int_manager_test_key', {
      channel: 'owner',
      text: 'Manager checking in'
    });
    check('Manager reply cannot spoof owner channel (forced to manager)', replyMgrSpoof.status === 200 && replyMgrSpoof.json.channel === 'manager' && replyMgrSpoof.json.message.senderRole === 'manager');

    // 6. Product Groups CRUD + Trash Restore
    const addGrp = await reqJson('POST', '/api/v1/integration/groups', 'int_owner_test_key', {
      name: 'Holiday Hoodies',
      category: 'men',
      subcategory: 'Hoodies',
      gender: 'unisex'
    });
    const grpId = addGrp.json?.group?.id;
    check('Product group created', addGrp.status === 201 && Boolean(grpId));

    const patchGrp = await reqJson('PATCH', `/api/v1/integration/groups/${grpId}`, 'int_owner_test_key', { name: 'Christmas Hoodies' });
    check('Product group updated', patchGrp.status === 200 && patchGrp.json.group.name === 'Christmas Hoodies');

    const delGrp = await reqJson('DELETE', `/api/v1/integration/groups/${grpId}`, 'int_owner_test_key');
    check('Product group deleted to recycle bin', delGrp.status === 200);

    const trashList = await reqJson('GET', '/api/v1/integration/trash', 'int_owner_test_key');
    const trashId = trashList.json?.items?.find((e: any) => e.state === 'deleted')?.id;
    check('Deleted group appears in recycle bin', trashList.status === 200 && Boolean(trashId));

    const trashRestore = await reqJson('POST', `/api/v1/integration/trash/${trashId}/restore`, 'int_owner_test_key');
    check('Deleted group restored from recycle bin', trashRestore.status === 200 && shared.groups.some((g: any) => g.id === grpId));

    // 7. Promos CRUD
    const addPromo = await reqJson('POST', '/api/v1/integration/promos', 'int_owner_test_key', {
      code: 'XMAS25',
      type: 'percent',
      value: 25,
      active: true
    });
    const promoId = addPromo.json?.promo?.id;
    check('Promo code created', addPromo.status === 201 && addPromo.json.promo.code === 'XMAS25');

    const patchPromo = await reqJson('PATCH', `/api/v1/integration/promos/${promoId}`, 'int_owner_test_key', { active: false });
    check('Promo code paused', patchPromo.status === 200 && patchPromo.json.promo.active === false);

    const delPromo = await reqJson('DELETE', `/api/v1/integration/promos/${promoId}`, 'int_owner_test_key');
    check('Promo code deleted', delPromo.status === 200);

    // 8. Feedback moderation
    const hideFb = await reqJson('PATCH', '/api/v1/integration/feedback/fb_1', 'int_owner_test_key', { hidden: true });
    check('Review hidden via moderation API', hideFb.status === 200 && hideFb.json.review.hidden === true);

    const delFb = await reqJson('DELETE', '/api/v1/integration/feedback/fb_1', 'int_owner_test_key');
    check('Review deleted via moderation API', delFb.status === 200);

    // 9. Problem Reports
    const getRep = await reqJson('GET', '/api/v1/integration/reports', 'int_owner_test_key');
    check('Problem reports listed', getRep.status === 200 && getRep.json.total === 1);

    const delRep = await reqJson('DELETE', '/api/v1/integration/reports/rep_1', 'int_owner_test_key');
    check('Problem report dismissed', delRep.status === 200 && shared.reports.length === 0);

    // 10. Blacklist + immediate session revocation
    const blAdd = await reqJson('POST', '/api/v1/integration/blacklist', 'int_owner_test_key', {
      customerNumber: 'CUST-1001',
      reason: 'Fake orders'
    });
    check('Customer blacklisted & active session revoked', blAdd.status === 200 && blAdd.json.revokedSessions === 1 && !sessions.has('cust_tok_1'));

    const blGet = await reqJson('GET', '/api/v1/integration/blacklist', 'int_owner_test_key');
    check('Blacklist directory reflects blocked customer', blGet.status === 200 && blGet.json.customers.length === 1);

    const blDel = await reqJson('DELETE', '/api/v1/integration/blacklist', 'int_owner_test_key', {
      customerNumber: 'CUST-1001'
    });
    check('Customer unblacklisted cleanly', blDel.status === 200 && blDel.json.changed === true);

    // 11. Sales Ledger
    const ledger = await reqJson('GET', '/api/v1/integration/sales/ledger', 'int_owner_test_key');
    check('Sales ledger returned', ledger.status === 200 && ledger.json.ledger.length === 1);

    console.log(`\nALL ${passed} OWNER AGENT API CHECKS PASSED.`);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
